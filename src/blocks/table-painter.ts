import type { RowInput, Styles } from 'jspdf-autotable';
import type { MeasureContext, RenderContext } from '../core/context';
import { lineHeightOf } from '../core/text-metrics';
import { cellStyleToAutoTableStyles, mergeFootLabel } from '../table/autotable-styles';
import { resolveCarriedTotals } from '../table/carry-forward';
import { firstAggregateLabelIndex } from '../table/column-resolver';
import { computeColumnWidths } from '../table/column-width';
import type { MeasuredRows } from '../table/column-width';
import type { ReportColumn, ResolvedAlign } from '../types/column';
import { columnDepth, flattenColumns, isAggregatableColumn } from '../types/column';
import type { TableNode } from '../types/node';
import type { CellStyle, RGB, TextStyle } from '../types/primitives';
import { withCarryForward } from './carry-forward-rows';
import { runAutoTable } from './run-auto-table';
import { alignHook, cellHook, perPageRowNumberHook } from './table-cell-hooks';
import type { PerPageRowNumberState } from './table-cell-hooks';
import { TableStyleResolver } from './table-style-resolver';

/** AutoTable's top + bottom cellPadding, in points of line height — it stays the same whatever the font size */
const ROW_PADDING_POINTS = 9;

/** group header band height as a ratio of line-height */
const GROUP_BAND_HEIGHT_RATIO = 1.6;

/** row/band height estimates derived once from the body font's line height — shared by measureHeight and every render path */
export interface RowMetrics {
  rowEstimate: number;
  bandHeight: number;
}

function rowMetricsOf(lineHeight: number, fontSize: number): RowMetrics {
  return {
    rowEstimate: lineHeight * (1 + ROW_PADDING_POINTS / fontSize),
    bandHeight: lineHeight * GROUP_BAND_HEIGHT_RATIO,
  };
}

/** the fields fixed across every AutoTable segment of one table render — head/columns/styles/aligns/label slot/per-page state */
export interface SegmentContext<T> {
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

/**
 * The widths and alignment of the table's columns without their `cellStyle`, which is for data cells:
 * AutoTable applies column styles to every body row, and a total drawn as one has a style of its own.
 */
function totalColumnStyles(
  columnStyles: Record<string, Partial<Styles>>,
  aligns: readonly ResolvedAlign[],
): Record<string, Partial<Styles>> {
  return Object.fromEntries(
    aligns.map(({ data }, index) => [String(index), { halign: data, cellWidth: columnStyles[index]?.cellWidth ?? 'auto' }]),
  );
}

/**
 * What every table shape (flat, grouped, nested) draws and measures with: height estimates, column
 * widths and styles, a table segment, a total row. How these are put together is the shape's own business.
 */
export class TablePainter<T> {
  /** the render-time style layer (Typography tokens + per-table overrides + theme → AutoTable styles) */
  readonly styles: TableStyleResolver<T>;

  constructor(private readonly node: TableNode<T>) {
    this.styles = new TableStyleResolver(node.style);
  }

  /** extra room to start a table that carries totals: AutoTable wants space for both carry rows up front */
  get carryRows(): number {
    return this.node.carryForward ? 2 : 0;
  }

  /** the shared height inputs for the measure strategies — all from a single 'X' line-height (measureHeight has no doc, so measureText not lineHeightOf) */
  measureBasis(ctx: MeasureContext): { rowHeight: number; bandHeight: number; footRows: number; headRows: number } {
    const { fontSize } = ctx.typography.detailRow;
    const { rowEstimate: rowHeight, bandHeight } = rowMetricsOf(ctx.measureText('X', fontSize, ctx.contentWidth), fontSize);

    return {
      rowHeight,
      bandHeight,
      footRows: this.hasAggregate() ? 1 : 0,
      // a grouped header is multiple rows tall (the deepest column tree) — 1 for a flat header
      headRows: Math.max(1, ...this.node.columns.map(columnDepth)),
    };
  }

  private hasAggregate(): boolean {
    return flattenColumns(this.node.columns).some(
      (col) => isAggregatableColumn(col) && col.aggregate !== undefined,
    );
  }

  /** row/band height estimates for the render paths — the body font's real line height (lineHeightOf needs the doc) */
  estimateRowMetrics(ctx: RenderContext): RowMetrics {
    const { fontSize } = ctx.typography.detailRow;

    return rowMetricsOf(lineHeightOf(ctx.doc, fontSize), fontSize);
  }

  /**
   * columnStyles per index: halign + fixed width + column-level cellStyle — cellStyle must
   * always come before didParseCell (zebra/conditional apply later, so they can override it per the locked-in precedence)
   */
  buildColumnStyles(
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
  buildFixedColumnStyles(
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
  resolveColumnWidths(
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

  /** the grand total's styling — themed like the leaf foot (theme.primary + optional style.footer); shared by the grouped and nested-trailing grand foots */
  grandTotalStyle(ctx: RenderContext): TotalRowStyle {
    const footer = this.node.style?.footer;

    return {
      token: ctx.typography.summary,
      fillColor: ctx.theme.primary,
      textColor: ctx.theme.onPrimary,
      ...(footer !== undefined ? { override: footer } : {}),
    };
  }

  /**
   * Runs one AutoTable segment (a flat table's only segment, or one leaf's segment in a grouped
   * table) — head/body/optional-foot/columnStyles/didParseCell wiring shared by both callers;
   * only the foot's Typography token differs between them (summary vs groupFooter).
   */
  runSegmentTable(
    ctx: RenderContext,
    params: SegmentContext<T> & {
      body: string[][];
      foot: readonly string[] | undefined;
      rows: readonly T[];
      footToken: TextStyle;
    },
  ): void {
    const { head, body, foot, labelIndex, columnStyles, aligns, columns, rows, footToken, perPage } = params;
    const willDrawCell = perPageRowNumberHook(ctx, columns, perPage);
    const options = {
      head,
      body,
      ...(foot ? { foot: [mergeFootLabel(foot, labelIndex)] } : {}),
      columnStyles,
      headStyles: this.styles.resolveHeadStyles(ctx),
      bodyStyles: this.styles.resolveTokenStyles(ctx, ctx.typography.detailRow),
      footStyles: this.styles.resolveFootStyles(ctx, footToken),
      didParseCell: cellHook(aligns, columns, rows, this.styles.effectiveStyle(ctx)),
      ...(willDrawCell ? { willDrawCell } : {}),
    };

    if (!this.node.carryForward || !options.foot) {
      runAutoTable(ctx, options);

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
    runAutoTable(ctx, { ...options, ...carry });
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
  renderSingleTotalRow(ctx: RenderContext, params: TotalRowParams): void {
    const { foot, labelIndex, columnStyles, aligns, rowEstimate, style } = params;
    ctx.ensureSpace(rowEstimate);
    const base: Partial<Styles> = {
      ...this.styles.resolveTokenStyles(ctx, style.token),
      fillColor: [...style.fillColor],
      textColor: [...style.textColor],
    };
    runAutoTable(ctx, {
      theme: 'plain',
      body: [mergeFootLabel(foot, labelIndex)],
      columnStyles: totalColumnStyles(columnStyles, aligns),
      bodyStyles: this.styles.applyStyleOverride(ctx, base, style.override),
      didParseCell: alignHook(aligns),
    });
  }
}
