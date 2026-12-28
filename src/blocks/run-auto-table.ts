import { autoTable } from 'jspdf-autotable';
import type { UserOptions } from 'jspdf-autotable';
import type { RenderContext } from '../core/context';
import { defaultFontFamily } from '../core/draw-text';
import { KapomError } from '../core/errors';
import { containsThai, isBuiltinStandardFont, thaiGlyphError } from '../core/font-guard';
import { cellStringContent } from '../table/autotable-styles';

/**
 * Fail fast against silent mojibake in a cell — AutoTable draws cells itself, bypassing the
 * drawText facade (the guard inside drawText can't catch it), so we must scan them ourselves
 * before handing off to autoTable; the font is checked once outside the loop — a user who has
 * registered a font (the normal path) skips the whole scan at no cost.
 */
function assertThaiCellsRenderable(ctx: RenderContext, options: UserOptions): void {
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
export function runAutoTable(ctx: RenderContext, options: UserOptions): void {
  assertThaiCellsRenderable(ctx, options);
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
