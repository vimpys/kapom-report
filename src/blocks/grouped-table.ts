import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { applyTextStyle, defaultFontFamily, drawText } from '../core/draw-text';
import { lineHeightOf } from '../core/text-metrics';
import { normalizeText } from '../core/text-normalizer';
import { resolveCarriedTotals } from '../table/carry-forward';
import {
  createSegmentState,
  DEFAULT_SUMMARY_LABEL,
  firstAggregateLabelIndex,
  resolveAggregateRow,
  visibleColumns,
} from '../table/column-resolver';
import { splitGroups } from '../table/group-resolver';
import type { GroupTreeNode } from '../table/group-tree';
import { buildGroupTree, countGroupBands, flattenGroupTreeRows } from '../table/group-tree';
import { buildHeadRows } from '../table/head-rows';
import { resolveColumnAlign } from '../types/column';
import type { GroupResolver, TableNode } from '../types/node';
import { createPerPageRowNumberState } from './table-cell-hooks';
import { TablePainter } from './table-painter';
import type { RowMetrics, SegmentContext } from './table-painter';

/** rows in groups, to any depth: a band, a segment and a subtotal per group, then the grand total */
export class GroupedTable<T> implements MeasurableBlock {
  private readonly painter: TablePainter<T>;

  constructor(private readonly node: TableNode<T>, private readonly group: GroupResolver<T>) {
    this.painter = new TablePainter(node);
  }

  /**
   * grouped: every group at every level has a band + subtotal (if there's an aggregate); a leaf
   * segment has its own head. countGroupBands counts across every level of the subGroup chain.
   */
  measureHeight(ctx: MeasureContext): number {
    const { rowHeight, bandHeight, footRows } = this.painter.measureBasis(ctx);
    const groupCount = countGroupBands(this.group, this.node.data);

    return (
      groupCount * (bandHeight + rowHeight + footRows * rowHeight) +
      this.node.data.length * rowHeight +
      footRows * rowHeight
    );
  }

  /** the first group's bands at every level, then its head and the rows its keepTogether asks for — what requiredSpaceFor reserves at render */
  minStartHeight(ctx: MeasureContext): number {
    const { rowHeight, bandHeight, headRows } = this.painter.measureBasis(ctx);
    let resolver = this.group;
    let rows = splitGroups(this.node.data, resolver)[0]?.rows ?? [];
    let bands = 1;
    while (resolver.subGroup) {
      resolver = resolver.subGroup;
      rows = splitGroups(rows, resolver)[0]?.rows ?? [];
      bands += 1;
    }

    const bodyRows = Math.min(resolver.keepTogether?.minRowsWithHeader ?? 1, rows.length);

    return bands * bandHeight + (headRows + bodyRows + this.painter.carryRows) * rowHeight;
  }

  render(ctx: RenderContext): void {
    const perPage = createPerPageRowNumberState();
    const columns = visibleColumns(this.node.columns);
    const aligns = columns.map(resolveColumnAlign);
    const head = columns.map((col) => normalizeText(col.header));
    const state = createSegmentState(columns.length);

    // a tree covering every level of the subGroup chain — a leaf has a body, a non-leaf has children
    const tree = buildGroupTree(columns, this.node.data, this.group, ctx.numeric, state);
    const grandFoot = resolveAggregateRow(
      columns,
      this.node.data,
      ctx.numeric,
      this.node.summaryLabel ?? DEFAULT_SUMMARY_LABEL,
    );

    // fix a single set of column widths from every group's content at every level — keeps the column lines aligned across segments
    const { body, foots } = flattenGroupTreeRows(tree);
    const carried = this.node.carryForward
      ? [resolveCarriedTotals(columns, this.node.data, body, ctx.numeric).longest]
      : [];
    const widths = this.painter.resolveColumnWidths(ctx, columns, { head, body, subtotals: [...foots, ...carried], foot: grandFoot });
    const columnStyles = this.painter.buildFixedColumnStyles(aligns, columns, widths);

    const { bandHeight, rowEstimate } = this.painter.estimateRowMetrics(ctx);
    const labelIndex = firstAggregateLabelIndex(columns);

    this.renderGroupTree(ctx, tree, {
      head: buildHeadRows(this.node.columns),
      aligns,
      columns,
      columnStyles,
      bandHeight,
      rowEstimate,
      labelIndex,
      perPage,
    });

    if (grandFoot) {
      // the grand total is a single, boldly-styled body row — not AutoTable's own foot, because
      // a table with only a foot and no body is an edge case the library doesn't guarantee (same
      // reasoning as a non-leaf group's subtotal — see renderSingleTotalRow)
      this.painter.renderSingleTotalRow(ctx, {
        foot: grandFoot,
        labelIndex,
        columnStyles,
        aligns,
        rowEstimate,
        style: this.painter.grandTotalStyle(ctx),
      });
    }
  }

  /** draws one level of groups; `shared` is computed once in render and is the same at every level */
  private renderGroupTree(
    ctx: RenderContext,
    tree: readonly GroupTreeNode<T>[],
    shared: SegmentContext<T> & RowMetrics,
  ): void {
    for (const node of tree) {
      // keep-together: the band (+ any child bands nested below it) + head + the first N rows must all land on the same page
      ctx.ensureSpace(this.requiredSpaceFor(node, shared.bandHeight, shared.rowEstimate));
      ctx.bookmark({ title: node.label, groupLevel: node.depth }, () => {
        this.drawGroupBand(ctx, node.label, shared.bandHeight, node.depth);

        if (node.children) {
          this.renderGroupTree(ctx, node.children, shared);
          // a non-leaf subtotal has no segment to attach a foot to — drawn as a separate single row instead
          if (node.foot) {
            this.painter.renderSingleTotalRow(ctx, {
              foot: node.foot,
              labelIndex: shared.labelIndex,
              columnStyles: shared.columnStyles,
              aligns: shared.aligns,
              rowEstimate: shared.rowEstimate,
              style: {
                token: ctx.typography.groupFooter,
                fillColor: ctx.theme.bandFill,
                textColor: ctx.theme.onBand,
              },
            });
          }

          return;
        }

        this.painter.runSegmentTable(ctx, {
          head: shared.head,
          body: node.body ?? [],
          foot: node.foot,
          labelIndex: shared.labelIndex,
          columnStyles: shared.columnStyles,
          aligns: shared.aligns,
          columns: shared.columns,
          rows: node.rows,
          footToken: ctx.typography.groupFooter,
          perPage: shared.perPage,
        });
      });
    }
  }

  /** minimum space needed before drawing this node's band — a non-leaf must account for the child bands nested down to the first leaf */
  private requiredSpaceFor(
    node: GroupTreeNode<T>,
    bandHeight: number,
    rowEstimate: number,
  ): number {
    const firstChild = node.children?.[0];
    if (firstChild) {
      return bandHeight + this.requiredSpaceFor(firstChild, bandHeight, rowEstimate);
    }

    const bodyRows = node.body?.length ?? 0;

    return bandHeight + (1 + Math.min(node.minRowsWithHeader, bodyRows) + this.painter.carryRows) * rowEstimate;
  }

  private drawGroupBand(ctx: RenderContext, label: string, bandHeight: number, depth = 0): void {
    const { doc, cursor, contentWidth, margins } = ctx;
    const token = ctx.typography.groupHeader;
    const [r, g, b] = ctx.theme.bandFill;
    doc.setFillColor(r, g, b);
    // margins.left, not cursor.x — cursor.x always equals margins.left in every existing case
    // (both only ever reset together), but only margins.left correctly follows a nested-table
    // child's indent (see NestedTable.belowLayout), since that overrides ctx.margins, not the cursor
    doc.rect(margins.left, cursor.y, contentWidth, bandHeight, 'F');

    const fontName = token.fontFamily ?? defaultFontFamily(doc);
    applyTextStyle(doc, {
      ...token,
      fontStyle: this.painter.styles.resolveSupportedFontStyle(doc, fontName, token.fontStyle),
      // the theme's on-band colour — a band must always set a colour explicitly, never inherit from the previous block
      color: token.color ?? ctx.theme.onBand,
    });

    const inset = 5 / doc.internal.scaleFactor; // mirrors AutoTable's cellPadding
    // nested group: indent the label according to depth, to make the hierarchy visible (bands are the same full width at every level)
    const indent = inset * 2 * depth;
    const lineHeight = lineHeightOf(doc, token.fontSize);
    drawText(doc, label, margins.left + inset + indent, cursor.y + lineHeight * 1.15);

    ctx.advanceY(bandHeight);
  }
}
