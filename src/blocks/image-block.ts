import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { KapomLayoutError } from '../core/errors';
import type { ImageNode } from '../types/node';

/** wider than the content area or taller than a page → scales down to fit, keeping its proportions */
function resolveImageSize(
  node: ImageNode,
  contentWidth: number,
  contentHeight = Infinity,
): { width: number; height: number } {
  const scale = Math.min(1, contentWidth / node.width, contentHeight / node.height);

  return { width: node.width * scale, height: node.height * scale };
}

export class ImageBlock implements MeasurableBlock {
  constructor(private readonly node: ImageNode) {
    if (!Number.isFinite(node.width) || node.width <= 0) {
      throw new KapomLayoutError(`ImageNode.width must be > 0 (got ${node.width})`);
    }

    if (!Number.isFinite(node.height) || node.height <= 0) {
      throw new KapomLayoutError(`ImageNode.height must be > 0 (got ${node.height})`);
    }
  }

  measureHeight(ctx: MeasureContext): number {
    return resolveImageSize(this.node, ctx.contentWidth, ctx.contentHeight).height;
  }

  render(ctx: RenderContext): void {
    const { doc, cursor, contentWidth } = ctx;
    const { width, height } = resolveImageSize(this.node, contentWidth, ctx.contentBottom - ctx.contentTop);

    doc.addImage(this.node.data, this.node.format, cursor.x, cursor.y, width, height);

    ctx.advanceY(height);
  }
}
