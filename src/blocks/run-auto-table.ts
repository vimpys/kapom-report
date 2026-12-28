import type { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import type { CellHookData, HookData, UserOptions } from 'jspdf-autotable';
import type { RenderContext } from '../core/context';
import { defaultFontFamily } from '../core/draw-text';
import { KapomError, KapomLayoutError } from '../core/errors';
import { assertRenderable } from '../core/font-guard';
import { sum } from '../core/layout-math';
import { withTextStyle } from '../core/text-metrics';
import { cellStringContent } from '../table/autotable-styles';
import { cutNumber, longestNumber } from '../table/number-text';
import type { FontStyle } from '../types/primitives';

type CellHook = NonNullable<UserOptions['didParseCell']>;

/** a cell's text as given, before any wrapping */
const sourceText = ({ cell }: CellHookData): string => cellStringContent(cell.raw) ?? cell.text.join('\n');

/**
 * Checks every cell for characters its font can't draw — AutoTable draws cells itself, bypassing the
 * drawText facade and its guard — and tells AutoTable not to make a column narrower than the numbers
 * in it, so that when space is short it is the text that wraps.
 */
function cellParser(doc: jsPDF): CellHook {
  const widthOfShape = new Map<string, number>();
  const widest = new Map<number, number>();

  return (data) => {
    const { cell, column } = data;
    const { font, fontSize, fontStyle } = cell.styles;
    assertRenderable(font, cell.text.join(' '));

    if (cell.colSpan > 1 || typeof cell.styles.cellWidth === 'number') return;
    const number = longestNumber(sourceText(data));
    if (number === '') return;

    const widthOf = (text: string): number =>
      withTextStyle(doc, { fontSize, fontStyle: fontStyle as FontStyle, fontFamily: font }, () => doc.getTextWidth(text));
    // digits are as good as equally wide, so numbers of the same shape need measuring only once
    const shape = number.replace(/\d/g, '0');
    const key = `${font}|${fontStyle}|${fontSize}|${shape}`;
    const shapeWidth = widthOfShape.get(key) ?? widthOf(shape);
    widthOfShape.set(key, shapeWidth);
    if (shapeWidth <= (widest.get(column.index) ?? 0)) return;

    widest.set(column.index, shapeWidth);
    cell.styles.minCellWidth = widthOf(number) + cell.padding('horizontal');
  };
}

/** the header above a cell, to name the column in an error — the lowest one, past a carried total in the head */
function columnName({ table, column }: CellHookData): string {
  const headers = table.head.map((row) => row.cells[column.index]?.text.join(' ') ?? '');
  const header = headers.reverse().find((text) => text !== '' && longestNumber(text) === '');

  return header === undefined ? `${column.index + 1}` : `'${header}'`;
}

const MAKE_ROOM =
  'Give the table more room: fewer columns, a smaller font (style: { fontSize: 7 } on the table), a landscape page ' +
  "(document: { orientation: 'landscape' }), a larger `width` if the column sets one, or a `numberFormat` with fewer decimals.";

/** when the numbers alone are wider than the page, AutoTable carries on past the right edge */
function assertFitsPage(ctx: RenderContext, { table }: HookData): void {
  const width = sum(table.columns.map((column) => column.width));
  const tolerance = 1 / ctx.doc.internal.scaleFactor;
  if (width <= ctx.contentWidth + tolerance) return;

  throw new KapomLayoutError(
    `the table's ${table.columns.length} columns need at least ${width.toFixed(1)} to keep their numbers in one piece, ` +
      `but the page has only ${ctx.contentWidth.toFixed(1)}. ${MAKE_ROOM}`,
  );
}

/** a column too narrow even for its numbers prints 1,234,567.89 as "1,234,5" over "67.89" — two wrong numbers */
function assertNumbersIntact(data: CellHookData): void {
  const cut = cutNumber(sourceText(data), data.cell.text);
  if (!cut) return;

  throw new KapomLayoutError(
    `a number doesn't fit in column ${columnName(data)} and would be cut in two ("${cut.join('" / "')}"). ${MAKE_ROOM}`,
  );
}

/** calls autoTable at the cursor's position, then syncs the cursor to the doc afterward */
export function runAutoTable(ctx: RenderContext, options: UserOptions): void {
  const checkCell = cellParser(ctx.doc);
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
    didParseCell: (data) => {
      options.didParseCell?.(data);
      checkCell(data);
    },
    willDrawPage: (data) => {
      assertFitsPage(ctx, data);
      options.willDrawPage?.(data);
    },
    willDrawCell: (data) => {
      const drawn = options.willDrawCell?.(data);
      if (data.cell.text.length > 1) assertNumbersIntact(data);

      return drawn;
    },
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
