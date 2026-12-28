import type { UserOptions } from 'jspdf-autotable';
import type { RenderContext } from '../core/context';
import { defaultFontFamily } from '../core/draw-text';
import { containsThai, isBuiltinStandardFont, thaiGlyphError } from '../core/font-guard';
import { normalizeText } from '../core/text-normalizer';
import { resolveRowStyle } from '../style/resolve-cell-style';
import { cellStyleToAutoTableStyles } from '../table/autotable-styles';
import type { ReportColumn, ResolvedAlign, RowNumberColumn } from '../types/column';
import { DEFAULT_ROW_NUMBER_MODE } from '../types/column';
import type { TableStyleOptions } from '../types/node';

/**
 * `rowNumber` mode 'per-page' counts per physical PDF page — a page's row 1 has to actually be
 * drawn before we know it landed on a new page, so this state is shared across every AutoTable
 * segment of a single table render (a flat table's one segment, or every leaf +
 * subtotal segment in a grouped table) and mutated live from a willDrawCell hook (see
 * perPageRowNumberHook). Keyed by column index so more than one 'per-page' rowNumber column
 * (unusual, but not disallowed by the type) counts independently.
 */
export interface PerPageRowNumberState {
  page: number;
  counts: Map<number, number>;
}

export function createPerPageRowNumberState(): PerPageRowNumberState {
  return { page: -1, counts: new Map() };
}

/**
 * `rowNumber` mode 'per-page' can only be resolved once AutoTable has actually decided which
 * page a row lands on — willDrawCell fires per body cell right after that decision (addPage()
 * has already run for this row if needed) and right before it's drawn, so the doc's current page
 * is the real one (`data.pageNumber` isn't: it counts pages of this AutoTable run from 1).
 * Returns undefined (no hook attached) when this segment has no 'per-page' rowNumber column, so
 * the common case pays nothing extra.
 */
export function perPageRowNumberHook<T>(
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

/**
 * columnStyles.halign only affects the body — head/foot need each column's alignment set per cell
 * full precedence: column conditionalStyle > table conditional > zebra > column-level (headerStyle/cellStyle) > row-type (Typography)
 * cellStyle is already merged into columnStyles before this point (see TablePainter.buildColumnStyles) —
 * this handles headerStyle (head section only, since columnStyles has no effect on head)
 * and zebra/conditional + the per-column conditionalStyle (body section only), which run last so
 * they override cellStyle; the per-column one is applied last as the most specific layer
 */
export function cellHook<T>(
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
export function alignHook(aligns: readonly ResolvedAlign[]): NonNullable<UserOptions['didParseCell']> {
  return (data) => {
    const align = aligns[data.column.index];
    if (!align) return;
    // a CellDef head cell (group super-header) keeps its own inline halign
    if (data.section === 'head' && typeof data.cell.raw !== 'object') data.cell.styles.halign = align.header;
    if (data.section === 'foot') data.cell.styles.halign = align.data;
  };
}
