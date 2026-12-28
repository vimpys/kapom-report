import { autoTable } from 'jspdf-autotable';
import type { RowInput, Styles, UserOptions } from 'jspdf-autotable';
import { withoutBookmarks } from '../core/bookmark';
import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { applyTextStyle, defaultFontFamily, drawText } from '../core/draw-text';
import { KapomError } from '../core/errors';
import { containsThai, isBuiltinStandardFont, thaiGlyphError } from '../core/font-guard';
import { sum } from '../core/layout-math';
import { lineHeightOf } from '../core/text-metrics';
import { normalizeText } from '../core/text-normalizer';
import { resolveRowStyle } from '../style/resolve-cell-style';
import {
  cellStringContent,
  cellStyleToAutoTableStyles,
  fitRowToGrid,
  mergeFootLabel,
} from '../table/autotable-styles';
import { isCarriedAggregate, resolveCarriedTotals } from '../table/carry-forward';
import type { ResolvedTableContent } from '../table/column-resolver';
import {
  assertNoBlankNumbers,
  createSegmentState,
  DEFAULT_NO_DATA_TEXT,
  DEFAULT_SUMMARY_LABEL,
  firstAggregateLabelIndex,
  resolveAggregateRow,
  resolveTableContent,
  visibleColumns,
} from '../table/column-resolver';
import { assertFixedWidthsFit, computeColumnWidths } from '../table/column-width';
import type { MeasuredRows } from '../table/column-width';
import { splitGroups } from '../table/group-resolver';
import type { GroupTreeNode } from '../table/group-tree';
import {
  buildGroupTree,
  countGroupBands,
  flattenGroupTreeRows,
} from '../table/group-tree';
import { buildHeadRows } from '../table/head-rows';
import type { ReportColumn, ResolvedAlign, RowNumberColumn } from '../types/column';
import { columnDepth, DEFAULT_ROW_NUMBER_MODE, flattenColumns, isAggregatableColumn, isColumnGroup, resolveColumnAlign } from '../types/column';
import type { GroupResolver, TableNode, TableStyleOptions } from '../types/node';
import { DEFAULT_NESTED_LAYOUT } from '../types/node';
import type { CellStyle, RGB, TextStyle } from '../types/primitives';
import { withCarryForward } from './carry-forward-rows';
import { TableStyleResolver } from './table-style-resolver';

/** row height ≈ line-height + AutoTable's top/bottom cellPadding — an approximate ratio */
const ESTIMATED_ROW_HEIGHT_RATIO = 1.9;
/** group header band height as a ratio of line-height */
const GROUP_BAND_HEIGHT_RATIO = 1.6;

/**
 * Body rows that must fit under a table's header for it to start on the current page. AutoTable only
 * checks that the header itself fits, so without this a header could be left alone at the page
 * bottom; two rows rather than one because heights here are single-line estimates, and the second
 * row is the slack for a first row that wraps.
 */
const MIN_START_ROWS = 2;

/**
 * How deep master-detail tables may nest before it's treated as a mistake. `nested(row)` builds the
 * child table on demand, so a resolver defined in terms of itself (`const node = (rows) => ({ …,
 * nested: (r) => node(r.children) })`) over data that never bottoms out recurses forever — which
 * surfaced as a bare "Maximum call stack size exceeded" from somewhere deep in measure. The limit is
 * far past anything that fits on a page: even three levels of indented sub-tables is a hard read.
 */
const MAX_NESTED_DEPTH = 10;

/**
 * `rowNumber` mode 'per-page' counts per physical PDF page — a page's row 1 has to actually be
 * drawn before we know it landed on a new page, so this state is shared across every AutoTable
 * segment in a single TableBlock.render() call (a flat table's one segment, or every leaf +
 * subtotal segment in a grouped table) and mutated live from a willDrawCell hook (see
 * perPageRowNumberHook). Keyed by column index so more than one 'per-page' rowNumber column
 * (unusual, but not disallowed by the type) counts independently.
 */
interface PerPageRowNumberState {
  page: number;
  counts: Map<number, number>;
}

function createPerPageRowNumberState(): PerPageRowNumberState {
  return { page: -1, counts: new Map() };
}

/** row/band height estimates derived once from the body font's line height — shared by measureHeight and every render path */
interface RowMetrics {
  rowEstimate: number;
  bandHeight: number;
}

function rowMetricsFromLineHeight(lineHeight: number): RowMetrics {
  return {
    rowEstimate: lineHeight * ESTIMATED_ROW_HEIGHT_RATIO,
    bandHeight: lineHeight * GROUP_BAND_HEIGHT_RATIO,
  };
}

/** the fields fixed across every AutoTable segment of one table render — head/columns/styles/aligns/label slot/per-page state */
interface SegmentContext<T> {
  head: RowInput[];
  aligns: readonly ResolvedAlign[];
  columns: readonly ReportColumn<T>[];
  columnStyles: Record<string, Partial<Styles>>;
  labelIndex: number;
  perPage: PerPageRowNumberState;
}

/**
 * Everything one standalone total row needs. Bundled rather than passed positionally because the
 * list ran to seven, three of them adjacent numbers — `labelIndex` and `rowEstimate` swapped places
 * would still compile and would only show up as a wrong-looking page.
 */
interface TotalRowParams {
  foot: readonly string[];
  labelIndex: number;
  columnStyles: Record<string, Partial<Styles>>;
  aligns: readonly ResolvedAlign[];
  /** vertical room to reserve before drawing (the row never splits) */
  rowEstimate: number;
  style: TotalRowStyle;
}

/** the styling of a single-total row (grand total or a non-leaf subtotal) — see renderSingleTotalRow */
interface TotalRowStyle {
  token: TextStyle;
  fillColor: RGB;
  textColor: RGB;
  /** grand totals theme the row like the leaf foot (style.footer); a group-band subtotal passes nothing */
  override?: Partial<CellStyle>;
}

/** a table shape's paired height-estimate + render — selected once by TableBlock.layout() */
interface TableLayout {
  measure(ctx: MeasureContext): number;
  /** room needed to begin — see TableBlock.minStartHeight */
  measureStart(ctx: MeasureContext): number;
  render(ctx: RenderContext): void;
}

export class TableBlock<T> implements MeasurableBlock {
  /** the render-time style layer (Typography tokens + per-table overrides + theme → AutoTable styles) */
  private readonly styles: TableStyleResolver<T>;

  /**
   * `nested(row)` resolved once per row, shared by measureHeight and render. It's the user's own
   * callback and is usually a scan over a bigger array, but measure and render each walk every row,
   * so it used to run twice per row — and twice again per row of every child, compounding down the
   * tree, since each level built a throwaway child TableBlock for measuring and another for
   * rendering. The child blocks are cached alongside for the same reason. Lazy: a table with no
   * `nested` never allocates, and a block that is only measured pays for one pass.
   */
  private nestedChildren: readonly (TableBlock<unknown> | undefined)[] | undefined;

  /** how many master-detail levels sit above this block — see MAX_NESTED_DEPTH */
  private readonly depth: number;

  constructor(private readonly node: TableNode<T>, depth = 0) {
    if (node.nested && node.group) {
      throw new KapomError('nested (master-detail) and group cannot be combined yet — pick one');
    }

    if (depth > MAX_NESTED_DEPTH) {
      throw new KapomError(
        `nested (master-detail) tables are more than ${MAX_NESTED_DEPTH} levels deep — this is ` +
          `almost always a nested() resolver that never bottoms out (it returns a child for every ` +
          `row, including the deepest). Return undefined for a row with no detail.`,
      );
    }

    if (node.carryForward) this.assertCarryForwardSupported();

    if (node.blankNumbers === 'error') assertNoBlankNumbers(node.columns, node.data);

    this.depth = depth;
    this.styles = new TableStyleResolver(node.style);
  }

  private assertCarryForwardSupported(): void {
    if (this.node.nested) {
      throw new KapomError('carryForward is not supported together with nested (master-detail) yet');
    }

    if (!visibleColumns(this.node.columns).some(isCarriedAggregate)) {
      throw new KapomError("carryForward needs a column to add up — set aggregate: 'sum' (or 'count') on at least one visible column");
    }
  }

  /** extra room to start a table that carries totals: AutoTable wants space for both carry rows up front */
  private get carryRows(): number {
    return this.node.carryForward ? 2 : 0;
  }

  /**
   * The nested child of each row, as a ready block — built on first use and reused by both passes.
   * Empty when the table has no `nested` resolver at all.
   */
  private resolveNestedChildren(): readonly (TableBlock<unknown> | undefined)[] {
    if (this.nestedChildren) return this.nestedChildren;
    const nested = this.node.nested;
    const resolved = nested
      ? this.node.data.map((row) => {
          const child = nested(row);

          return child ? new TableBlock(child, this.depth + 1) : undefined;
        })
      : [];
    this.nestedChildren = resolved;

    return resolved;
  }

  /**
   * An estimate, not an exact figure — wrapping within cells and the real style are only known once
   * AutoTable draws. Whether to break before the table is minStartHeight's question, not this one.
   */
  measureHeight(ctx: MeasureContext): number {
    return this.layout().measure(ctx);
  }

  /**
   * A table paginates itself, so it only needs room for its header and first rows. Without this the
   * engine reserved the whole table, and one longer than the space left was pushed to a fresh page —
   * leaving the report title alone on page 1.
   */
  minStartHeight(ctx: MeasureContext): number {
    const layout = this.layout();

    return Math.min(layout.measureStart(ctx), layout.measure(ctx));
  }

  render(ctx: RenderContext): void {
    this.layout().render(ctx);
  }

  /**
   * Picks the measure+render pair for this table's shape — one dispatch point instead of the same
   * four-way branch duplicated across measureHeight and render. The shapes are mutually exclusive
   * (the constructor already forbids nested+group), checked in a fixed priority: empty data first,
   * then nested (master-detail), then grouped, else the plain flat table.
   */
  private layout(): TableLayout {
    if (this.node.data.length === 0) {
      return {
        measure: (ctx) => this.measureNoData(ctx),
        measureStart: (ctx) => this.measureNoData(ctx),
        render: (ctx) => this.renderNoData(ctx),
      };
    }

    if (this.node.nested) {
      return {
        measure: (ctx) => this.measureNested(ctx),
        measureStart: (ctx) => this.measureNestedStart(ctx),
        render: (ctx) => this.renderNested(ctx),
      };
    }

    const group = this.node.group;
    if (group) {
      return {
        measure: (ctx) => this.measureGrouped(ctx, group),
        measureStart: (ctx) => this.measureGroupedStart(ctx, group),
        render: (ctx) => this.renderGrouped(ctx, group),
      };
    }

    return {
      measure: (ctx) => this.measureFlat(ctx),
      measureStart: (ctx) => this.measureFlatStart(ctx),
      render: (ctx) => this.renderFlat(ctx),
    };
  }

  /** the shared height inputs for the measure strategies — all from a single 'X' line-height (measureHeight has no doc, so measureText not lineHeightOf) */
  private measureBasis(ctx: MeasureContext): { rowHeight: number; bandHeight: number; footRows: number; headRows: number } {
    const { rowEstimate: rowHeight, bandHeight } = rowMetricsFromLineHeight(
      ctx.measureText('X', ctx.typography.detailRow.fontSize, ctx.contentWidth),
    );

    return {
      rowHeight,
      bandHeight,
      footRows: this.hasAggregate() ? 1 : 0,
      // a grouped header is multiple rows tall (the deepest column tree) — 1 for a flat header
      headRows: Math.max(1, ...this.node.columns.map(columnDepth)),
    };
  }

  /** No-Data fallback: header + a single message row */
  private measureNoData(ctx: MeasureContext): number {
    const { rowHeight, headRows } = this.measureBasis(ctx);

    return (headRows + 1) * rowHeight;
  }

  /** flat: head + every body row + optional foot */
  private measureFlat(ctx: MeasureContext): number {
    const { rowHeight, footRows, headRows } = this.measureBasis(ctx);

    return (headRows + this.node.data.length + footRows) * rowHeight;
  }

  /** the foot counts too: a table short enough to end on this page needs room for it */
  private measureFlatStart(ctx: MeasureContext): number {
    const { rowHeight, footRows, headRows } = this.measureBasis(ctx);

    return (headRows + MIN_START_ROWS + footRows + this.carryRows) * rowHeight;
  }

  /**
   * grouped: every group at every level has a band + subtotal (if there's an aggregate); a leaf
   * segment has its own head. countGroupBands counts across every level of the subGroup chain.
   */
  private measureGrouped(ctx: MeasureContext, group: GroupResolver<T>): number {
    const { rowHeight, bandHeight, footRows } = this.measureBasis(ctx);
    const groupCount = countGroupBands(group, this.node.data);

    return (
      groupCount * (bandHeight + rowHeight + footRows * rowHeight) +
      this.node.data.length * rowHeight +
      footRows * rowHeight
    );
  }

  /** the first group's bands at every level, then its head and the rows its keepTogether asks for — what requiredSpaceFor reserves at render */
  private measureGroupedStart(ctx: MeasureContext, group: GroupResolver<T>): number {
    const { rowHeight, bandHeight, headRows } = this.measureBasis(ctx);
    let resolver = group;
    let rows = splitGroups(this.node.data, resolver)[0]?.rows ?? [];
    let bands = 1;
    while (resolver.subGroup) {
      resolver = resolver.subGroup;
      rows = splitGroups(rows, resolver)[0]?.rows ?? [];
      bands += 1;
    }

    const bodyRows = Math.min(resolver.keepTogether?.minRowsWithHeader ?? 1, rows.length);

    return bands * bandHeight + (headRows + bodyRows + this.carryRows) * rowHeight;
  }

  /**
   * master-detail (nested): 1 head row + each row's own row-height, plus — for a row whose
   * `nested(row)` returns a child table — that child's own recursive measureHeight. Passing the
   * same MeasureContext straight through to the child is safe even though the child actually
   * renders narrower (indented): this estimate only measures a single 'X' character's line
   * height, which doesn't depend on the available width at all.
   */
  private measureNested(ctx: MeasureContext): number {
    if (!this.node.nested) return 0;
    const { rowHeight, footRows } = this.measureBasis(ctx);
    const children = this.resolveNestedChildren();
    let height = rowHeight;
    for (const child of children) {
      height += rowHeight;
      if (child) height += child.measureHeight(ctx);
    }

    return height + footRows * rowHeight;
  }

  /**
   * 'stacked' puts the master row and its detail rows in one flat table, which has no place for a
   * detail with groups, details or carried totals of its own, nor for a header of several rows on
   * either side. Such a table is drawn 'below' instead, where every detail is a complete table.
   */
  private nestedLayout(): 'stacked' | 'below' {
    const layout = this.node.nestedLayout ?? DEFAULT_NESTED_LAYOUT;
    if (layout === 'below') return layout;

    const isFlat = (child: TableBlock<unknown> | undefined): boolean =>
      !child || !(child.node.group || child.node.nested || child.node.carryForward || child.node.columns.some(isColumnGroup));
    const canStack = !this.node.columns.some(isColumnGroup) && this.resolveNestedChildren().every(isFlat);

    return canStack ? 'stacked' : 'below';
  }

  /** a first row with a detail table keeps that detail's own header and first rows with it */
  private measureNestedStart(ctx: MeasureContext): number {
    const { rowHeight, headRows } = this.measureBasis(ctx);
    const child = this.resolveNestedChildren()[0];
    if (!child) return (headRows + MIN_START_ROWS) * rowHeight;

    if (this.nestedLayout() === 'below') {
      return (headRows + 1) * rowHeight + child.minStartHeight(ctx);
    }

    // stacked: master head + identity + child head reprint as one block — see renderStackedBlock
    return (3 + Math.min(MIN_START_ROWS, child.node.data.length)) * rowHeight;
  }

  // ── No-Data fallback (empty data) ────────────────────────────────────────

  /** header + a single message row, colSpan across the full width — replaces the old silent empty header */
  private renderNoData(ctx: RenderContext): void {
    const columns = visibleColumns(this.node.columns);
    const aligns = columns.map(resolveColumnAlign);
    const text = normalizeText(this.node.noDataText ?? DEFAULT_NO_DATA_TEXT);

    this.runAutoTable(ctx, {
      head: buildHeadRows(this.node.columns),
      body: [[{ content: text, colSpan: columns.length, styles: { halign: 'center' } }]],
      headStyles: this.styles.resolveHeadStyles(ctx),
      bodyStyles: this.styles.resolveTokenStyles(ctx, ctx.typography.detailRow),
      didParseCell: this.alignHook(aligns),
    });
  }

  /**
   * columnStyles per index: halign + fixed width + column-level cellStyle — cellStyle must
   * always come before didParseCell (zebra/conditional apply later, so they can override it per the locked-in precedence)
   */
  private buildColumnStyles(
    aligns: readonly ResolvedAlign[],
    columns: readonly ReportColumn<T>[],
    widthOf: (index: number) => Partial<Styles>,
  ): Record<string, Partial<Styles>> {
    const columnStyles: Record<string, Partial<Styles>> = {};
    aligns.forEach((align, index) => {
      columnStyles[String(index)] = {
        halign: align.data,
        ...widthOf(index),
        ...cellStyleToAutoTableStyles(columns[index]?.cellStyle),
      };
    });

    return columnStyles;
  }

  /** columnStyles with a fixed cellWidth per column (from resolveColumnWidths), 'auto' where unset — used by the grouped + nested paths that fix one width set across every segment */
  private buildFixedColumnStyles(
    aligns: readonly ResolvedAlign[],
    columns: readonly ReportColumn<T>[],
    widths: readonly number[],
  ): Record<string, Partial<Styles>> {
    return this.buildColumnStyles(aligns, columns, (index) => ({ cellWidth: widths[index] ?? 'auto' }));
  }

  /**
   * One fixed set of column widths measured from every row across the whole table — shared by the
   * grouped and nested paths so their column lines stay aligned across the separate AutoTable
   * segments they emit. Each kind of row is measured in the font it's drawn in.
   */
  private resolveColumnWidths(
    ctx: RenderContext,
    columns: readonly ReportColumn<T>[],
    rows: {
      head: readonly string[];
      body: readonly (readonly string[])[];
      subtotals?: readonly (readonly string[])[];
      foot: readonly string[] | undefined;
    },
  ): number[] {
    const { columnHeader, detailRow, groupFooter, summary } = ctx.typography;
    const labelIndex = firstAggregateLabelIndex(columns);
    const parts: MeasuredRows[] = [
      { rows: [rows.head], style: columnHeader },
      { rows: rows.body, style: detailRow },
      { rows: rows.subtotals ?? [], style: groupFooter, labelIndex },
      { rows: rows.foot ? [rows.foot] : [], style: summary, labelIndex },
    ];

    return computeColumnWidths(ctx.doc, parts, columns.map((col) => col.width), ctx.contentWidth);
  }

  /**
   * Shared preamble for both nested (master-detail) layouts: the aggregate-label slot plus one
   * fixed column-width set (and its columnStyles) measured across the whole table, so every
   * segment/stacked block emits identical column lines. `widths` is returned for the 'below' layout
   * to derive the child indent; 'stacked' uses only labelIndex + columnStyles.
   */
  private resolveNestedLayout(
    ctx: RenderContext,
    columns: readonly ReportColumn<T>[],
    content: ResolvedTableContent,
  ): { labelIndex: number; widths: number[]; columnStyles: Record<string, Partial<Styles>> } {
    const labelIndex = firstAggregateLabelIndex(columns);
    const widths = this.resolveColumnWidths(ctx, columns, content);
    const columnStyles = this.buildFixedColumnStyles(content.aligns, columns, widths);

    return { labelIndex, widths, columnStyles };
  }

  /** row/band height estimates for the render paths — the body font's real line height (lineHeightOf needs the doc) */
  private estimateRowMetrics(ctx: RenderContext): RowMetrics {
    return rowMetricsFromLineHeight(lineHeightOf(ctx.doc, ctx.typography.detailRow.fontSize));
  }

  /** the grand total's styling — themed like the leaf foot (theme.primary + optional style.footer); shared by the grouped and nested-trailing grand foots */
  private grandTotalStyle(ctx: RenderContext): TotalRowStyle {
    const footer = this.node.style?.footer;

    return {
      token: ctx.typography.summary,
      fillColor: ctx.theme.primary,
      textColor: ctx.theme.onPrimary,
      ...(footer !== undefined ? { override: footer } : {}),
    };
  }

  // ── flat (ungrouped) ────────────────────────────────────────────────

  private renderFlat(ctx: RenderContext): void {
    const perPage = createPerPageRowNumberState();
    const columns = visibleColumns(this.node.columns);
    const content = resolveTableContent(this.node, ctx.numeric);

    // the flat path hands widths straight to AutoTable instead of going through
    // computeColumnWidths, so it needs the same guard the grouped/nested paths get from there
    assertFixedWidthsFit(content.widths, ctx.contentWidth);

    const columnStyles = this.buildColumnStyles(content.aligns, columns, (index) => {
      const width = content.widths[index];

      return width !== undefined ? { cellWidth: width } : {};
    });

    this.runSegmentTable(ctx, {
      head: buildHeadRows(this.node.columns),
      body: content.body,
      foot: content.foot,
      labelIndex: firstAggregateLabelIndex(columns),
      columnStyles,
      aligns: content.aligns,
      columns,
      rows: this.node.data,
      footToken: ctx.typography.summary,
      perPage,
    });
  }

  // ── master-detail (nested): dispatches to the 'below' or 'stacked' layout ──────

  private renderNested(ctx: RenderContext): void {
    const perPage = createPerPageRowNumberState();
    const columns = visibleColumns(this.node.columns);
    const content = resolveTableContent(this.node, ctx.numeric);
    if (this.nestedLayout() === 'stacked') {
      this.renderFlatWithNestedStacked(ctx, columns, content, perPage);
    } else {
      this.renderFlatWithNested(ctx, columns, content, perPage);
    }
  }

  // ── master-detail (nested): the master AutoTable is split into a segment per run of rows
  // without a child, with each nested row's own child table rendered in between ──────

  /**
   * Shared skeleton for both nested (master-detail) layouts: walk the master rows, and at every row
   * that has a `nested(row)` child, flush the master rows up to that point as one AutoTable segment
   * (never a mid-table foot), then draw the detail via `renderDetail`. Only the trailing content
   * carries the grand foot — the report reads top to bottom and a summary belongs at the end. The
   * two layouts differ in exactly two points: whether the detail row's own values join the preceding
   * master segment (`masterInclusive` — 'below' shows them, 'stacked' promotes them to the detail's
   * identity head) and how the detail itself is drawn (`renderDetail`).
   */
  private renderNestedSegments(
    ctx: RenderContext,
    columns: readonly ReportColumn<T>[],
    content: ResolvedTableContent,
    perPage: PerPageRowNumberState,
    options: {
      labelIndex: number;
      columnStyles: Record<string, Partial<Styles>>;
      masterInclusive: boolean;
      renderDetail: (rowIndex: number, child: TableBlock<unknown>) => void;
    },
  ): void {
    if (!this.node.nested) return;
    const { labelIndex, columnStyles, masterInclusive, renderDetail } = options;
    const rows = this.node.data;
    const children = this.resolveNestedChildren();
    let segmentStart = 0;

    const flush = (end: number, foot: readonly string[] | undefined): void => {
      if (segmentStart >= end) return;
      this.runSegmentTable(ctx, {
        head: buildHeadRows(this.node.columns),
        body: content.body.slice(segmentStart, end),
        foot,
        labelIndex,
        columnStyles,
        aligns: content.aligns,
        columns,
        rows: rows.slice(segmentStart, end),
        footToken: ctx.typography.summary,
        perPage,
      });
    };

    for (let i = 0; i < rows.length; i += 1) {
      const child = children[i];
      if (child === undefined) continue;

      flush(masterInclusive ? i + 1 : i, undefined); // detail row joins the master segment ('below') or is excluded ('stacked')
      renderDetail(i, child);
      segmentStart = i + 1;
    }

    if (segmentStart < rows.length) {
      flush(rows.length, content.foot); // trailing rows carry the grand foot
    } else if (content.foot) {
      // the last row itself had a child, so there are no trailing body rows for a foot to attach
      // to — fall back to the standalone total row the grand total already uses (a foot-only
      // AutoTable call is an edge case the library doesn't guarantee)
      this.renderSingleTotalRow(ctx, {
        foot: content.foot,
        labelIndex,
        columnStyles,
        aligns: content.aligns,
        rowEstimate: this.estimateRowMetrics(ctx).rowEstimate,
        style: this.grandTotalStyle(ctx),
      });
    }
  }

  /**
   * 'below' layout: a row with a child still shows its own values (part of the segment through that
   * row, inclusive), then the child table renders indented right after — a fixed column-width set
   * across every segment makes the child's indent line up with the column grid, like a colSpan
   * across the remaining columns without an actual colSpan cell.
   */
  private renderFlatWithNested(
    ctx: RenderContext,
    columns: readonly ReportColumn<T>[],
    content: ResolvedTableContent,
    perPage: PerPageRowNumberState,
  ): void {
    const indentColumn = this.node.nestedIndentColumn ?? 0;
    if (indentColumn < 0 || indentColumn >= columns.length) {
      throw new KapomError(
        `nestedIndentColumn must be between 0 and ${columns.length - 1} (got ${indentColumn})`,
      );
    }

    const { labelIndex, widths, columnStyles } = this.resolveNestedLayout(ctx, columns, content);
    const indentX = sum(widths.slice(0, indentColumn));
    const childWidth = sum(widths.slice(indentColumn));

    this.renderNestedSegments(ctx, columns, content, perPage, {
      labelIndex,
      columnStyles,
      masterInclusive: true,
      renderDetail: (_i, child) => this.renderNestedChild(ctx, child, indentX, childWidth),
    });
  }

  /**
   * Renders a master-detail child table indented/narrowed to [indentX, indentX + childWidth) —
   * a plain shallow copy of RenderContext with shifted margins is enough, since TableBlock only
   * ever reads ctx.margins/ctx.contentWidth for its own horizontal placement, never ctx.cursor.x
   * directly (see drawGroupBand, which reads ctx.margins.left for the same reason).
   */
  private renderNestedChild(
    ctx: RenderContext,
    child: TableBlock<unknown>,
    indentX: number,
    childWidth: number,
  ): void {
    const childCtx: RenderContext = {
      ...withoutBookmarks(ctx), // one detail table per row — its groups would bury the report's own structure
      margins: {
        ...ctx.margins,
        left: ctx.margins.left + indentX,
        right: ctx.contentWidth + ctx.margins.right - indentX - childWidth,
      },
      contentWidth: childWidth,
    };
    child.render(childCtx);
  }

  // ── master-detail (nested, 'stacked' layout): each master row with a child becomes one
  // self-contained table — master header + identity band + child header + child rows — so the
  // whole stacked head repeats on a page break (see TableNode.nestedLayout) ──────

  /**
   * 'stacked' layout: rows without a child flush as ordinary master segments; each row *with* a
   * child renders as its own block whose repeating head carries the master identity, so a reader
   * landing mid-detail on a later page still sees which master row it belongs to. The detail row is
   * excluded from the preceding segment (masterInclusive: false) — its values become the identity head.
   */
  private renderFlatWithNestedStacked(
    ctx: RenderContext,
    columns: readonly ReportColumn<T>[],
    content: ResolvedTableContent,
    perPage: PerPageRowNumberState,
  ): void {
    const { labelIndex, columnStyles } = this.resolveNestedLayout(ctx, columns, content);

    this.renderNestedSegments(ctx, columns, content, perPage, {
      labelIndex,
      columnStyles,
      masterInclusive: false,
      renderDetail: (i, child) => {
        const identity = content.body[i];
        if (identity) this.renderStackedBlock(ctx, columns, content.head, content.aligns, identity, child);
      },
    });
  }

  /**
   * One detail block as a single AutoTable: [master header · identity band · child header] as a
   * 3-row repeating head, then the child rows as the body. The master (K columns) and child
   * (M columns) share one grid of max(K, M) columns — each row's last cell colSpans to fill (see
   * fitRowToGrid). Because the identity is a head row, it reprints on every page the child spans.
   */
  private renderStackedBlock(
    ctx: RenderContext,
    masterColumns: readonly ReportColumn<T>[],
    masterHead: readonly string[],
    masterAligns: readonly ResolvedAlign[],
    identity: readonly string[],
    childBlock: TableBlock<unknown>,
  ): void {
    // this layout flattens the child into the same AutoTable rather than delegating to its
    // render(), so it reads the child's node directly — reachable here because `node` is private
    // to TableBlock, and this *is* TableBlock (a different type argument is still the same class)
    const child = childBlock.node;
    const childColumns = visibleColumns(child.columns);
    const childContent = resolveTableContent(child, ctx.numeric);
    const gridCols = Math.max(masterColumns.length, childColumns.length);
    const fontName = defaultFontFamily(ctx.doc);
    const bold = this.styles.resolveSupportedFontStyle(ctx.doc, fontName, 'bold');

    const identityStyle: Partial<Styles> = {
      fillColor: [...ctx.theme.nestedIdentityFill],
      textColor: [...ctx.theme.nestedIdentityText],
      fontStyle: bold,
    };
    const childHeadStyle: Partial<Styles> = {
      fillColor: [...ctx.theme.nestedChildFill],
      textColor: [...ctx.theme.nestedChildText],
      fontStyle: bold,
    };

    const head: RowInput[] = [
      fitRowToGrid(masterHead, masterAligns, 'header', gridCols), // row 1: master column labels (uses headStyles)
      fitRowToGrid(identity, masterAligns, 'data', gridCols, identityStyle), // row 2: this master row's values
      fitRowToGrid(childContent.head, childContent.aligns, 'header', gridCols, childHeadStyle), // row 3: child labels
    ];
    const body: RowInput[] =
      child.data.length > 0
        ? childContent.body.map((r) => fitRowToGrid(r, childContent.aligns, 'data', gridCols))
        : [[{ content: normalizeText(child.noDataText ?? DEFAULT_NO_DATA_TEXT), colSpan: gridCols, styles: { halign: 'center' } }]];
    const foot =
      childContent.foot && child.data.length > 0
        ? [fitRowToGrid(childContent.foot, childContent.aligns, 'data', gridCols)]
        : undefined;
    const styleCell = childBlock.cellHook(childContent.aligns, childColumns, child.data, child.style);
    const willDrawCell = childBlock.perPageRowNumberHook(ctx, childColumns, createPerPageRowNumberState());

    this.runAutoTable(ctx, {
      head,
      body,
      ...(foot ? { foot } : {}),
      headStyles: this.styles.resolveHeadStyles(ctx),
      bodyStyles: this.styles.resolveTokenStyles(ctx, ctx.typography.detailRow),
      footStyles: childBlock.styles.resolveFootStyles(ctx, ctx.typography.summary),
      didParseCell: (data) => {
        if (data.section === 'body') {
          Object.assign(data.cell.styles, cellStyleToAutoTableStyles(childColumns[data.column.index]?.cellStyle));
        }

        styleCell(data);
      },
      ...(willDrawCell ? { willDrawCell } : {}),
    });
  }

  // ── grouped (composite: a band + segment per group + grand total; recursive when there's a subGroup) ──────

  private renderGrouped(ctx: RenderContext, resolver: GroupResolver<T>): void {
    const perPage = createPerPageRowNumberState();
    const columns = visibleColumns(this.node.columns);
    const aligns = columns.map(resolveColumnAlign);
    const head = columns.map((col) => normalizeText(col.header));
    const state = createSegmentState(columns.length);

    // a tree covering every level of the subGroup chain — a leaf has a body, a non-leaf has children
    const tree = buildGroupTree(columns, this.node.data, resolver, ctx.numeric, state);
    const grandFoot = resolveAggregateRow(
      columns,
      this.node.data,
      ctx.numeric,
      this.node.summaryLabel ?? DEFAULT_SUMMARY_LABEL,
    );

    // fix a single set of column widths from every group's content at every level — keeps the column lines aligned across segments
    const carried = this.node.carryForward
      ? [resolveCarriedTotals(columns, this.node.data, [], ctx.numeric).longest]
      : [];
    const { body, foots } = flattenGroupTreeRows(tree);
    const widths = this.resolveColumnWidths(ctx, columns, { head, body, subtotals: [...foots, ...carried], foot: grandFoot });
    const columnStyles = this.buildFixedColumnStyles(aligns, columns, widths);

    const { bandHeight, rowEstimate } = this.estimateRowMetrics(ctx);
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
      this.renderSingleTotalRow(ctx, {
        foot: grandFoot,
        labelIndex,
        columnStyles,
        aligns,
        rowEstimate,
        style: this.grandTotalStyle(ctx),
      });
    }
  }

  /** the shared context passed down every level of renderGroupTree (computed once in renderGrouped) — plus the two height estimates the keep-together check needs */
  private renderGroupTree(
    ctx: RenderContext,
    tree: readonly GroupTreeNode<T>[],
    shared: SegmentContext<T> & { bandHeight: number; rowEstimate: number },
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
            this.renderSingleTotalRow(ctx, {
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

        this.runSegmentTable(ctx, {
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

  /**
   * Runs one AutoTable segment (a flat table's only segment, or one leaf's segment in a grouped
   * table) — head/body/optional-foot/columnStyles/didParseCell wiring shared by both callers;
   * only the foot's Typography token differs between them (summary vs groupFooter).
   */
  private runSegmentTable(
    ctx: RenderContext,
    params: SegmentContext<T> & {
      body: string[][];
      foot: readonly string[] | undefined;
      rows: readonly T[];
      footToken: TextStyle;
    },
  ): void {
    const { head, body, foot, labelIndex, columnStyles, aligns, columns, rows, footToken, perPage } = params;
    const willDrawCell = this.perPageRowNumberHook(ctx, columns, perPage);
    const options = {
      head,
      body,
      ...(foot ? { foot: [mergeFootLabel(foot, labelIndex)] } : {}),
      columnStyles,
      headStyles: this.styles.resolveHeadStyles(ctx),
      bodyStyles: this.styles.resolveTokenStyles(ctx, ctx.typography.detailRow),
      footStyles: this.styles.resolveFootStyles(ctx, footToken),
      didParseCell: this.cellHook(aligns, columns, rows, this.styles.effectiveStyle(ctx)),
      ...(willDrawCell ? { willDrawCell } : {}),
    };

    if (!this.node.carryForward || !options.foot) {
      this.runAutoTable(ctx, options);

      return;
    }

    const carry = withCarryForward(
      { ...options, foot: options.foot },
      {
        doc: ctx.doc,
        labels: this.node.carryForward === true ? {} : this.node.carryForward,
        totals: resolveCarriedTotals(columns, rows, body, ctx.numeric),
        aligns,
        labelIndex,
        styles: {
          ...this.styles.resolveTokenStyles(ctx, ctx.typography.groupFooter),
          fillColor: [...ctx.theme.bandFill],
          textColor: [...ctx.theme.onBand],
        },
      },
    );
    this.runAutoTable(ctx, { ...options, ...carry });
  }

  /**
   * `rowNumber` mode 'per-page' can only be resolved once AutoTable has actually decided which
   * page a row lands on — willDrawCell fires per body cell right after that decision (addPage()
   * has already run for this row if needed) and right before it's drawn, so the doc's current page
   * is the real one (`data.pageNumber` isn't: it counts pages of this AutoTable run from 1). Returns undefined (no hook attached) when this segment has no
   * 'per-page' rowNumber column, so the common case pays nothing extra.
   */
  private perPageRowNumberHook(
    ctx: RenderContext,
    columns: readonly ReportColumn<T>[],
    state: PerPageRowNumberState,
  ): NonNullable<UserOptions['willDrawCell']> | undefined {
    const perPageColumns = new Map<number, RowNumberColumn>();
    columns.forEach((col, index) => {
      if (col.type === 'rowNumber' && (col.mode ?? DEFAULT_ROW_NUMBER_MODE) === 'per-page') {
        perPageColumns.set(index, col);
      }
    });
    if (perPageColumns.size === 0) return undefined;

    return (data) => {
      if (data.section !== 'body') return;
      const col = perPageColumns.get(data.column.index);
      if (!col) return;

      // the rest of a row the page break cut in two: its number is on the page where it started
      if (data.row.index < 0) return;

      const page = ctx.doc.getCurrentPageInfo().pageNumber;
      if (state.page !== page) {
        state.page = page;
        state.counts.clear();
      }

      const count = (state.counts.get(data.column.index) ?? 0) + 1;
      state.counts.set(data.column.index, count);

      const n = (col.startAt ?? 1) + count - 1;
      const text = normalizeText(col.formatter ? col.formatter(n) : String(n));

      // AutoTable draws this cell's text itself, bypassing the drawText facade guard entirely —
      // re-check here the same way assertThaiCellsRenderable does, since a user's formatter could return anything
      const fontName = defaultFontFamily(ctx.doc);
      if (isBuiltinStandardFont(fontName) && containsThai(text)) {
        throw thaiGlyphError(fontName, text);
      }

      data.cell.text = [text];
    };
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

    return bandHeight + (1 + Math.min(node.minRowsWithHeader, bodyRows) + this.carryRows) * rowEstimate;
  }

  /**
   * A single, boldly-styled body row for a total that has no AutoTable segment of its own — used
   * by both the grand total and a non-leaf group's subtotal (nested group). theme 'plain' for the
   * same reason in both cases: a foot-only table is an edge case AutoTable doesn't guarantee, and
   * the default theme ('striped') always sets alternateRow.fillColor for even body row indexes
   * (this row is the only one = index 0 = always even), which would silently override fillColor
   * (observed for real on a demo — the background faded to gray instead of the intended color);
   * 'plain' doesn't define alternateRow at all, sidestepping the problem entirely.
   */
  private renderSingleTotalRow(ctx: RenderContext, params: TotalRowParams): void {
    const { foot, labelIndex, columnStyles, aligns, rowEstimate, style } = params;
    ctx.ensureSpace(rowEstimate);
    const base: Partial<Styles> = {
      ...this.styles.resolveTokenStyles(ctx, style.token),
      fillColor: [...style.fillColor],
      textColor: [...style.textColor],
    };
    this.runAutoTable(ctx, {
      theme: 'plain',
      body: [mergeFootLabel(foot, labelIndex)],
      columnStyles,
      bodyStyles: this.styles.applyStyleOverride(ctx, base, style.override),
      didParseCell: this.alignHook(aligns),
    });
  }

  private drawGroupBand(ctx: RenderContext, label: string, bandHeight: number, depth = 0): void {
    const { doc, cursor, contentWidth, margins } = ctx;
    const token = ctx.typography.groupHeader;
    const [r, g, b] = ctx.theme.bandFill;
    doc.setFillColor(r, g, b);
    // margins.left, not cursor.x — cursor.x always equals margins.left in every existing case
    // (both only ever reset together), but only margins.left correctly follows a nested-table
    // child's indent (see renderNestedChild), since that overrides ctx.margins, not the cursor
    doc.rect(margins.left, cursor.y, contentWidth, bandHeight, 'F');

    const fontName = token.fontFamily ?? defaultFontFamily(doc);
    applyTextStyle(doc, {
      ...token,
      fontStyle: this.styles.resolveSupportedFontStyle(doc, fontName, token.fontStyle),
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

  /**
   * columnStyles.halign only affects the body — head/foot need each column's alignment set per cell
   * full precedence: column conditionalStyle > table conditional > zebra > column-level (headerStyle/cellStyle) > row-type (Typography)
   * cellStyle is already merged into columnStyles before this point (see renderFlat/renderGrouped) —
   * this handles headerStyle (head section only, since columnStyles has no effect on head)
   * and zebra/conditional + the per-column conditionalStyle (body section only), which run last so
   * they override cellStyle; the per-column one is applied last as the most specific layer
   */
  private cellHook(
    aligns: readonly ResolvedAlign[],
    columns: readonly ReportColumn<T>[],
    rows: readonly T[],
    styleOptions: TableStyleOptions<T> | undefined,
  ): NonNullable<UserOptions['didParseCell']> {
    return (data) => {
      const align = aligns[data.column.index];

      if (data.section === 'head') {
        // a CellDef head cell (group super-header / rowSpan leaf in a 2-row head) carries its own
        // inline styles — leave it alone (mirrors the foot branch's merged-label guard)
        if (typeof data.cell.raw === 'object') return;
        if (align) data.cell.styles.halign = align.header;
        const column = columns[data.column.index];
        Object.assign(data.cell.styles, cellStyleToAutoTableStyles(column?.headerStyle));

        return;
      }

      if (data.section === 'foot') {
        // a merged label cell (mergeFootLabel) carries its own explicit halign — never override it here
        if (align && typeof data.cell.raw !== 'object') data.cell.styles.halign = align.data;

        return;
      }

      const row = rows[data.row.index];
      if (row === undefined) return;
      const override = resolveRowStyle(styleOptions, row, data.row.index);
      Object.assign(data.cell.styles, cellStyleToAutoTableStyles(override));

      // per-column conditionalStyle — the most specific layer, applied on top of the table-level style
      const column = columns[data.column.index];
      if (column && 'conditionalStyle' in column && column.conditionalStyle) {
        const cellOverride = column.conditionalStyle(row);
        if (cellOverride) Object.assign(data.cell.styles, cellStyleToAutoTableStyles(cellOverride));
      }
    };
  }

  /** alignment only — used for the grand total, which has no typed source row for resolveRowStyle to reference */
  private alignHook(aligns: readonly ResolvedAlign[]): NonNullable<UserOptions['didParseCell']> {
    return (data) => {
      const align = aligns[data.column.index];
      if (!align) return;
      // a CellDef head cell (group super-header) keeps its own inline halign
      if (data.section === 'head' && typeof data.cell.raw !== 'object') data.cell.styles.halign = align.header;
      if (data.section === 'foot') data.cell.styles.halign = align.data;
    };
  }

  /**
   * Fail fast against silent mojibake in a cell — AutoTable draws cells itself, bypassing the
   * drawText facade (the guard inside drawText can't catch it), so we must scan them ourselves
   * before handing off to autoTable; the font is checked once outside the loop — a user who has
   * registered a font (the normal path) skips the whole scan at no cost.
   */
  private assertThaiCellsRenderable(ctx: RenderContext, options: UserOptions): void {
    const fontName = defaultFontFamily(ctx.doc);
    if (!isBuiltinStandardFont(fontName)) return;

    for (const section of [options.head, options.body, options.foot]) {
      if (!section) continue;
      for (const row of section) {
        if (!Array.isArray(row)) continue;
        for (const cell of row) {
          const content = cellStringContent(cell);
          if (content !== undefined && containsThai(content)) {
            throw thaiGlyphError(fontName, content);
          }
        }
      }
    }
  }

  /** calls autoTable at the cursor's position, then syncs the cursor to the doc afterward */
  private runAutoTable(ctx: RenderContext, options: UserOptions): void {
    this.assertThaiCellsRenderable(ctx, options);
    const pageHeight = ctx.doc.internal.pageSize.getHeight();
    autoTable(ctx.doc, {
      startY: ctx.cursor.y,
      // margin.top/bottom must use contentTop/contentBottom (already net of the reserved
      // page header/footer) rather than the raw margins — otherwise, when AutoTable paginates
      // itself, it would draw over the band's zone
      margin: {
        top: ctx.contentTop,
        right: ctx.margins.right,
        bottom: pageHeight - ctx.contentBottom,
        left: ctx.margins.left,
      },
      // AutoTable has its own default font, 'helvetica', and doesn't know the report's —
      // it must be passed explicitly, or a registered Thai font would have no effect on the table at all
      styles: { font: defaultFontFamily(ctx.doc) },
      // AutoTable's default repeats the foot on every page, where a total of the whole table or group
      // reads as that page's own; with 'lastPage' it still keeps the last row together with the foot
      showFoot: 'lastPage',
      ...options,
    });

    const finalY = ctx.doc.lastAutoTable?.finalY;
    if (typeof finalY !== 'number') {
      throw new KapomError(
        'AutoTable did not set lastAutoTable.finalY after render — check the jspdf-autotable version',
      );
    }

    // AutoTable paginates on its own → the doc may now be on a different page than the cursor, so it must be synced back
    const pageIndex = ctx.doc.getCurrentPageInfo().pageNumber - 1;
    ctx.syncCursor(pageIndex, finalY);
  }

  private hasAggregate(): boolean {
    return flattenColumns(this.node.columns).some(
      (col) => isAggregatableColumn(col) && col.aggregate !== undefined,
    );
  }
}
