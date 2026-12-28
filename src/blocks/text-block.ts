import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { applyTextStyle, drawText } from '../core/draw-text';
import { drawFlowingLines, linesStartHeight } from '../core/flow-lines';
import { splitTextLines, lineHeightOf } from '../core/text-metrics';
import { normalizeText } from '../core/text-normalizer';
import type { TextStyle } from '../types/primitives';
import type { TextNode } from '../types/node';
import type { Typography } from '../types/typography';

export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontSize: 10,
  fontStyle: 'normal',
  color: [0, 0, 0],
};

/**
 * `role` selects a Typography token as the base instead of DEFAULT_TEXT_STYLE; node.style always
 * overrides one property at a time. DEFAULT_TEXT_STYLE is always the innermost fallback layer
 * (not just when role is undefined) — some tokens (e.g. sectionHeading/detailRow/groupHeader/
 * groupFooter/reportTitle) don't define `color`; without this fallback, TextBlock would skip
 * doc.setTextColor() and be left with whatever color the previous block left behind (observed
 * for real in a demo: sectionHeading rendered gray because it inherited the color from the
 * preceding reportSubtitle)
 */
function resolveTextStyle(
  typography: Typography,
  role: keyof Typography | undefined,
  override?: Partial<TextStyle>,
): TextStyle {
  const base = role ? typography[role] : DEFAULT_TEXT_STYLE;

  return { ...DEFAULT_TEXT_STYLE, ...base, ...override };
}

export class TextBlock implements MeasurableBlock {
  /** normalize once at creation — measure/render always use the same value, avoiding width drift across the two steps */
  private readonly content: string;

  constructor(private readonly node: TextNode) {
    this.content = normalizeText(node.content);
  }

  measureHeight(ctx: MeasureContext): number {
    const style = resolveTextStyle(ctx.typography, this.node.role, this.node.style);

    return ctx.measureText(this.content, style.fontSize, ctx.contentWidth, style);
  }

  /** text longer than a page starts where it is and flows on; anything shorter stays in one piece */
  minStartHeight(ctx: MeasureContext): number {
    const { fontSize } = resolveTextStyle(ctx.typography, this.node.role, this.node.style);

    return linesStartHeight(ctx, this.measureHeight(ctx), ctx.measureText('X', fontSize, ctx.contentWidth));
  }

  render(ctx: RenderContext): void {
    const style = resolveTextStyle(ctx.typography, this.node.role, this.node.style);
    const { doc, cursor, contentWidth } = ctx;
    const align = this.node.align ?? 'left';

    applyTextStyle(doc, style);

    const lines = splitTextLines(doc, this.content, style.fontSize, contentWidth);
    const singleLineHeight = lineHeightOf(doc, style.fontSize);

    drawFlowingLines(ctx, lines, singleLineHeight, (linesOnPage) => {
      // jsPDF treats y as the first line's baseline, not the top edge — shift down by 1
      // line-height to match cursor.y's meaning, which the whole engine treats as a box's top edge
      const firstBaseline = cursor.y + singleLineHeight;

      if (align === 'left') {
        drawText(doc, [...linesOnPage], cursor.x, firstBaseline);

        return;
      }

      // center/right positions vary per line — draw each line at its own x
      // (getTextWidth reads the fontSize applyTextStyle already set on the doc)
      linesOnPage.forEach((line, i) => {
        const free = contentWidth - doc.getTextWidth(line);
        const x = align === 'center' ? cursor.x + free / 2 : cursor.x + free;
        drawText(doc, line, x, firstBaseline + i * singleLineHeight);
      });
    });
  }
}
