import type { CellDef, RowInput, Styles } from 'jspdf-autotable';
import type { RenderContext } from '../core/context';
import { defaultFontFamily } from '../core/draw-text';
import { normalizeText } from '../core/text-normalizer';
import { cellStyleToAutoTableStyles, fitRowToGrid } from '../table/autotable-styles';
import { DEFAULT_NO_DATA_TEXT, resolveTableContent, visibleColumns } from '../table/column-resolver';
import type { ResolvedAlign } from '../types/column';
import type { TableNode } from '../types/node';
import { runAutoTable } from './run-auto-table';
import { cellHook, createPerPageRowNumberState, perPageRowNumberHook } from './table-cell-hooks';
import { withTableFontSize } from './table-font-size';
import { TableStyleResolver } from './table-style-resolver';

/** the master row a detail belongs to, with the header above it — all as printed */
export interface MasterRow {
  head: readonly string[];
  aligns: readonly ResolvedAlign[];
  values: readonly string[];
}

/**
 * One master row and its detail as a single AutoTable: [master header · identity band · detail header]
 * as a 3-row repeating head, then the detail rows as the body. The master (K columns) and detail
 * (M columns) share one grid of max(K, M) columns — each row's last cell colSpans to fill (see
 * fitRowToGrid). Because the identity is a head row, it reprints on every page the detail spans.
 * Only for a flat detail: NestedTable draws any other one 'below'.
 */
export function renderStackedDetail(
  ctx: RenderContext,
  master: MasterRow,
  masterStyles: TableStyleResolver<never>,
  detail: TableNode<unknown>,
): void {
  const columns = visibleColumns(detail.columns);
  const content = resolveTableContent(detail, ctx.numeric);
  const styles = new TableStyleResolver(detail.style);
  const detailCtx = withTableFontSize(ctx, detail.style);
  const hasRows = detail.data.length > 0;

  const gridCols = Math.max(master.head.length, columns.length);
  const detailRow = (values: readonly string[]): CellDef[] => fitRowToGrid(values, content.aligns, 'data', gridCols);

  const fontStyle = masterStyles.resolveSupportedFontStyle(ctx.doc, defaultFontFamily(ctx.doc), 'bold');
  const identityStyle: Partial<Styles> = {
    fillColor: [...ctx.theme.nestedIdentityFill],
    textColor: [...ctx.theme.nestedIdentityText],
    fontStyle,
  };
  const detailHeadStyle: Partial<Styles> = {
    fillColor: [...ctx.theme.nestedChildFill],
    textColor: [...ctx.theme.nestedChildText],
    fontStyle,
    ...(detail.style?.fontSize !== undefined ? { fontSize: detail.style.fontSize } : {}),
  };

  const head: RowInput[] = [
    fitRowToGrid(master.head, master.aligns, 'header', gridCols), // uses headStyles
    fitRowToGrid(master.values, master.aligns, 'data', gridCols, identityStyle),
    fitRowToGrid(content.head, content.aligns, 'header', gridCols, detailHeadStyle),
  ];
  const noData = normalizeText(detail.noDataText ?? DEFAULT_NO_DATA_TEXT);
  const body: RowInput[] = hasRows
    ? content.body.map(detailRow)
    : [[{ content: noData, colSpan: gridCols, styles: { halign: 'center' } }]];

  const styleCell = cellHook(content.aligns, columns, detail.data, detail.style);
  const willDrawCell = perPageRowNumberHook(ctx, columns, createPerPageRowNumberState());

  runAutoTable(ctx, {
    head,
    body,
    ...(content.foot && hasRows ? { foot: [detailRow(content.foot)] } : {}),
    headStyles: masterStyles.resolveHeadStyles(ctx),
    bodyStyles: masterStyles.resolveTokenStyles(ctx, detailCtx.typography.detailRow),
    footStyles: styles.resolveFootStyles(ctx, detailCtx.typography.summary),
    didParseCell: (data) => {
      if (data.section === 'body') {
        Object.assign(data.cell.styles, cellStyleToAutoTableStyles(columns[data.column.index]?.cellStyle));
      }

      styleCell(data);
    },
    ...(willDrawCell ? { willDrawCell } : {}),
  });
}
