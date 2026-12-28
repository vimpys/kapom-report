import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { normalizeText } from '../core/text-normalizer';
import { DEFAULT_NO_DATA_TEXT, firstAggregateLabelIndex, resolveTableContent, visibleColumns } from '../table/column-resolver';
import { assertFixedWidthsFit } from '../table/column-width';
import { buildHeadRows } from '../table/head-rows';
import { resolveColumnAlign } from '../types/column';
import type { TableNode } from '../types/node';
import { runAutoTable } from './run-auto-table';
import { alignHook, createPerPageRowNumberState } from './table-cell-hooks';
import { TablePainter } from './table-painter';

/**
 * Body rows that must fit under a table's header for it to start on the current page. AutoTable only
 * checks that the header itself fits, so without this a header could be left alone at the page
 * bottom; two rows rather than one because heights here are single-line estimates, and the second
 * row is the slack for a first row that wraps.
 */
export const MIN_START_ROWS = 2;

/** a plain table: one AutoTable segment with an optional total */
export class FlatTable<T> implements MeasurableBlock {
  private readonly painter: TablePainter<T>;

  constructor(private readonly node: TableNode<T>) {
    this.painter = new TablePainter(node);
  }

  /** flat: head + every body row + optional foot */
  measureHeight(ctx: MeasureContext): number {
    const { rowHeight, footRows, headRows } = this.painter.measureBasis(ctx);

    return (headRows + this.node.data.length + footRows) * rowHeight;
  }

  /** the foot counts too: a table short enough to end on this page needs room for it */
  minStartHeight(ctx: MeasureContext): number {
    const { rowHeight, footRows, headRows } = this.painter.measureBasis(ctx);

    return (headRows + MIN_START_ROWS + footRows + this.painter.carryRows) * rowHeight;
  }

  render(ctx: RenderContext): void {
    const perPage = createPerPageRowNumberState();
    const columns = visibleColumns(this.node.columns);
    const content = resolveTableContent(this.node, ctx.numeric);

    // the flat path hands widths straight to AutoTable instead of going through
    // computeColumnWidths, so it needs the same guard the grouped/nested paths get from there
    assertFixedWidthsFit(content.widths, ctx.contentWidth);

    const columnStyles = this.painter.buildColumnStyles(content.aligns, columns, (index) => {
      const width = content.widths[index];

      return width !== undefined ? { cellWidth: width } : {};
    });

    this.painter.runSegmentTable(ctx, {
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
}

/** a table with no rows: its header and a message, so an empty result doesn't look like a broken one */
export class EmptyTable<T> implements MeasurableBlock {
  private readonly painter: TablePainter<T>;

  constructor(private readonly node: TableNode<T>) {
    this.painter = new TablePainter(node);
  }

  measureHeight(ctx: MeasureContext): number {
    const { rowHeight, headRows } = this.painter.measureBasis(ctx);

    return (headRows + 1) * rowHeight;
  }

  minStartHeight(ctx: MeasureContext): number {
    return this.measureHeight(ctx);
  }

  render(ctx: RenderContext): void {
    const columns = visibleColumns(this.node.columns);
    const aligns = columns.map(resolveColumnAlign);
    const text = normalizeText(this.node.noDataText ?? DEFAULT_NO_DATA_TEXT);

    runAutoTable(ctx, {
      head: buildHeadRows(this.node.columns),
      body: [[{ content: text, colSpan: columns.length, styles: { halign: 'center' } }]],
      headStyles: this.painter.styles.resolveHeadStyles(ctx),
      bodyStyles: this.painter.styles.resolveTokenStyles(ctx, ctx.typography.detailRow),
      didParseCell: alignHook(aligns),
    });
  }
}
