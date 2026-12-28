import { withoutBookmarks } from '../core/bookmark';
import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { KapomError } from '../core/errors';
import { sum } from '../core/layout-math';
import type { ResolvedTableContent } from '../table/column-resolver';
import { firstAggregateLabelIndex, resolveTableContent, visibleColumns } from '../table/column-resolver';
import { buildHeadRows } from '../table/head-rows';
import { isColumnGroup } from '../types/column';
import type { TableNode } from '../types/node';
import { DEFAULT_NESTED_LAYOUT } from '../types/node';
import { MIN_START_ROWS } from './flat-table';
import { renderStackedDetail } from './stacked-detail';
import { createPerPageRowNumberState } from './table-cell-hooks';
import { TablePainter } from './table-painter';
import type { SegmentContext } from './table-painter';

/** a master row's detail table, and the block that measures and draws it on its own */
interface Detail {
  node: TableNode<unknown>;
  block: Required<MeasurableBlock>;
}

/** everything about the master table that stays the same from its first segment to its last */
interface MasterTable<T> extends SegmentContext<T> {
  content: ResolvedTableContent;
  widths: readonly number[];
}

/** how one layout differs from the other */
interface DetailLayout {
  /** whether a row with a detail is drawn as an ordinary master row too, right above it */
  showsMasterRow: boolean;
  render: (rowIndex: number, detail: Detail) => void;
}

/** 'stacked' has one flat grid to put a detail in, so the detail has to be a flat table itself */
function isFlat({ group, nested, carryForward, columns }: TableNode<unknown>): boolean {
  return !group && !nested && !carryForward && !columns.some(isColumnGroup);
}

/**
 * Master-detail: rows with a table of their own underneath. The master is drawn as one segment per
 * run of rows, with the details in between.
 */
export class NestedTable<T> implements MeasurableBlock {
  private readonly painter: TablePainter<T>;
  private resolvedDetails: readonly (Detail | undefined)[] | undefined;

  constructor(
    private readonly node: TableNode<T>,
    private readonly detailOf: NonNullable<TableNode<T>['nested']>,
    /** builds a detail's block — passed in because that's a TableBlock, which is built from this class */
    private readonly createBlock: (detail: TableNode<unknown>) => Required<MeasurableBlock>,
  ) {
    this.painter = new TablePainter(node);
  }

  /**
   * The detail of each row, resolved once and shared by measuring and drawing. `nested(row)` is the
   * user's own callback, usually a scan over a bigger array, and calling it in both passes would
   * double the work again at every level down the tree.
   */
  private details(): readonly (Detail | undefined)[] {
    this.resolvedDetails ??= this.node.data.map((row) => {
      const node = this.detailOf(row);

      return node && { node, block: this.createBlock(node) };
    });

    return this.resolvedDetails;
  }

  /**
   * 'stacked' puts the master row and its detail rows in one flat table, which has no place for a
   * detail with groups, details or carried totals of its own, nor for a header of several rows on
   * either side. Such a table is drawn 'below' instead, where every detail is a complete table.
   */
  private layout(): 'stacked' | 'below' {
    const layout = this.node.nestedLayout ?? DEFAULT_NESTED_LAYOUT;
    if (layout === 'below') return layout;

    const canStack =
      !this.node.columns.some(isColumnGroup) && this.details().every((detail) => !detail || isFlat(detail.node));

    return canStack ? 'stacked' : 'below';
  }

  /**
   * One header, every row, and every detail's own height. The details are measured at this table's
   * width although they may be drawn narrower: the estimate only uses line height, not width.
   */
  measureHeight(ctx: MeasureContext): number {
    const { rowHeight, footRows } = this.painter.measureBasis(ctx);
    const details = sum(this.details().map((detail) => detail?.block.measureHeight(ctx) ?? 0));

    return (1 + this.node.data.length + footRows) * rowHeight + details;
  }

  /** a first row with a detail table keeps that detail's own header and first rows with it */
  minStartHeight(ctx: MeasureContext): number {
    const { rowHeight, headRows } = this.painter.measureBasis(ctx);
    const detail = this.details()[0];
    if (!detail) return (headRows + MIN_START_ROWS) * rowHeight;

    if (this.layout() === 'below') {
      return (headRows + 1) * rowHeight + detail.block.minStartHeight(ctx);
    }

    // stacked: master head + identity + detail head reprint as one block — see renderStackedDetail
    return (3 + Math.min(MIN_START_ROWS, detail.node.data.length)) * rowHeight;
  }

  render(ctx: RenderContext): void {
    const master = this.resolveMaster(ctx);
    const layout = this.layout() === 'stacked' ? this.stackedLayout(ctx, master) : this.belowLayout(ctx, master);
    this.renderSegments(ctx, master, layout);
  }

  /** one set of column widths for the whole table, so the column lines of every segment line up */
  private resolveMaster(ctx: RenderContext): MasterTable<T> {
    const columns = visibleColumns(this.node.columns);
    const content = resolveTableContent(this.node, ctx.numeric);
    const widths = this.painter.resolveColumnWidths(ctx, columns, content);

    return {
      content,
      widths,
      head: buildHeadRows(this.node.columns),
      aligns: content.aligns,
      columns,
      columnStyles: this.painter.buildFixedColumnStyles(content.aligns, columns, widths),
      labelIndex: firstAggregateLabelIndex(columns),
      perPage: createPerPageRowNumberState(),
    };
  }

  /**
   * Walks the master rows: at every row with a detail, the rows up to it are drawn as one segment,
   * then the detail. The total comes once, at the very end.
   */
  private renderSegments(ctx: RenderContext, master: MasterTable<T>, layout: DetailLayout): void {
    const { content } = master;
    const rows = this.node.data;
    let segmentStart = 0;

    const drawRowsUpTo = (end: number, foot?: readonly string[]): void => {
      if (segmentStart >= end) return;
      this.painter.runSegmentTable(ctx, {
        ...master,
        body: content.body.slice(segmentStart, end),
        foot,
        rows: rows.slice(segmentStart, end),
        footToken: ctx.typography.summary,
      });
    };

    this.details().forEach((detail, index) => {
      if (!detail) return;
      drawRowsUpTo(layout.showsMasterRow ? index + 1 : index);
      layout.render(index, detail);
      segmentStart = index + 1;
    });

    if (segmentStart < rows.length) {
      drawRowsUpTo(rows.length, content.foot);
    } else if (content.foot) {
      // the last row had a detail, so no segment is left for the total to be the foot of
      this.painter.renderSingleTotalRow(ctx, {
        ...master,
        foot: content.foot,
        rowEstimate: this.painter.estimateRowMetrics(ctx).rowEstimate,
        style: this.painter.grandTotalStyle(ctx),
      });
    }
  }

  /**
   * 'below': the master row as usual, then its detail as a complete table, starting at the column
   * `nestedIndentColumn` names and running to the right edge.
   */
  private belowLayout(ctx: RenderContext, { columns, widths }: MasterTable<T>): DetailLayout {
    const indentColumn = this.node.nestedIndentColumn ?? 0;
    if (indentColumn < 0 || indentColumn >= columns.length) {
      throw new KapomError(
        `nestedIndentColumn must be between 0 and ${columns.length - 1} (got ${indentColumn})`,
      );
    }

    const indent = sum(widths.slice(0, indentColumn));
    const contentWidth = sum(widths.slice(indentColumn));
    // shifted margins are enough: a table places itself by ctx.margins/contentWidth, never by cursor.x
    const detailCtx: RenderContext = {
      ...withoutBookmarks(ctx), // one detail table per row — its groups would bury the report's own structure
      margins: {
        ...ctx.margins,
        left: ctx.margins.left + indent,
        right: ctx.contentWidth + ctx.margins.right - indent - contentWidth,
      },
      contentWidth,
    };

    return { showsMasterRow: true, render: (_index, { block }) => block.render(detailCtx) };
  }

  /**
   * 'stacked': the master row becomes part of its detail's repeating head, so a reader landing on a
   * later page of a long detail still sees which row it belongs to.
   */
  private stackedLayout(ctx: RenderContext, { content, aligns }: MasterTable<T>): DetailLayout {
    return {
      showsMasterRow: false,
      render: (index, { node }) =>
        renderStackedDetail(ctx, { head: content.head, aligns, values: content.body[index] ?? [] }, this.painter.styles, node),
    };
  }
}
