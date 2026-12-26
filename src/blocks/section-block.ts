import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { StackBlock } from './stack-block';

/**
 * Identical to StackBlock in every way (renders children in order) but keeps a `name` around —
 * the Report Registry selects a section by it, and it titles the section's bookmark by default
 */
export class SectionBlock implements MeasurableBlock {
  private readonly stack: StackBlock;

  constructor(
    readonly name: string,
    children: readonly MeasurableBlock[],
    private readonly breakBefore: boolean = false,
    /** bookmark title — `false` adds no entry for this section */
    private readonly bookmark: string | false = name,
  ) {
    this.stack = new StackBlock(children);
  }

  measureHeight(ctx: MeasureContext): number {
    return this.stack.measureHeight(ctx);
  }

  minStartHeight(ctx: MeasureContext): number {
    return this.stack.minStartHeight(ctx);
  }

  render(ctx: RenderContext): void {
    if (this.breakBefore) {
      ctx.forcePageBreak();
    }

    ctx.bookmark({ title: this.bookmark || '' }, () => {
      this.stack.render(ctx);
    });
  }
}
