import type { MeasurableBlock, MeasureContext, RenderContext } from './context';
import { measureTextBlockHeight } from './text-metrics';

/**
 * Total natural height of a list of blocks — the "composite measure" every composite shares
 * (stack/section/box/row column/bottomAnchor, plus the engine measuring a band's blocks).
 * Sums each block's own measureHeight against the same context.
 */
export function measureBlocksHeight(
  blocks: readonly MeasurableBlock[],
  ctx: MeasureContext,
): number {
  return blocks.reduce((total, block) => total + block.measureHeight(ctx), 0);
}

/**
 * The room a sequence of blocks needs before its first page break — the sequence version of
 * MeasurableBlock.minStartHeight. Everything up to the first child that can split itself has to fit
 * (so a heading stays with the table under it), plus what that child needs to start. With no such
 * child this is the full height: a short group of text still moves to the next page as one piece.
 */
export function measureBlocksStartHeight(
  blocks: readonly MeasurableBlock[],
  ctx: MeasureContext,
): number {
  let height = 0;
  for (const block of blocks) {
    const full = block.measureHeight(ctx);
    const start = block.minStartHeight?.(ctx) ?? full;
    height += start;
    if (start < full) break;
  }

  return height;
}

/**
 * Builds a MeasureContext from an existing RenderContext — used by composite blocks
 * (stack/section) that need to measure each child "in the middle of" rendering, to do
 * per-child ensureSpace the same way the engine's render loop does for top-level blocks
 * (keeps a child that overflows the remaining space from spilling off the page without breaking)
 */
export function deriveMeasureContext(ctx: RenderContext): MeasureContext {
  return {
    pageWidth: ctx.doc.internal.pageSize.getWidth(),
    contentWidth: ctx.contentWidth,
    contentHeight: ctx.contentBottom - ctx.contentTop,
    numeric: ctx.numeric,
    typography: ctx.typography,
    measureText: (text, fontSize, maxWidth) =>
      measureTextBlockHeight(ctx.doc, text, fontSize, maxWidth),
  };
}
