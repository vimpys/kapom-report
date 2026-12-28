import type { MeasureContext, RenderContext } from './context';

/** lines that must fit before a block taller than a page starts on the page it's on, rather than on a fresh one */
const MIN_START_LINES = 3;

/** room for float noise, so a line that exactly fits isn't pushed to the next page */
const EPSILON = 1e-6;

/** `minStartHeight` of a block made of equal lines: all of it, unless no page could hold it */
export function linesStartHeight(ctx: MeasureContext, height: number, lineHeight: number): number {
  return height > (ctx.contentHeight ?? Infinity) + EPSILON ? MIN_START_LINES * lineHeight : height;
}

/**
 * Draws equal-height lines from the cursor down. A block that fits on one page is drawn whole (its
 * room is already reserved); one that no page could hold continues on the next pages instead of
 * running off the bottom of the first.
 */
export function drawFlowingLines<L>(
  ctx: RenderContext,
  lines: readonly L[],
  lineHeight: number,
  draw: (linesOnPage: readonly L[]) => void,
): void {
  const fitsOnePage = lines.length * lineHeight <= ctx.contentBottom - ctx.contentTop + EPSILON;
  if (fitsOnePage) {
    draw(lines);
    ctx.advanceY(lines.length * lineHeight);

    return;
  }

  for (let drawn = 0; drawn < lines.length; ) {
    if (drawn > 0) ctx.forcePageBreak();
    const room = Math.floor((ctx.contentBottom - ctx.cursor.y + EPSILON) / lineHeight);
    const onPage = lines.slice(drawn, drawn + Math.max(1, room));
    draw(onPage);
    ctx.advanceY(onPage.length * lineHeight);
    drawn += onPage.length;
  }
}
