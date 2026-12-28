import type { jsPDF } from 'jspdf';
import { anchorX } from '../core/anchor';
import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { applyTextStyle, drawText } from '../core/draw-text';
import { KapomError, KapomLayoutError } from '../core/errors';
import { drawFlowingLines, linesStartHeight } from '../core/flow-lines';
import { sum } from '../core/layout-math';
import { textMeasures } from '../core/measure-context';
import { lineHeightOf, splitTextLines, withTextStyle } from '../core/text-metrics';
import { normalizeText } from '../core/text-normalizer';
import type { KeyValueNode } from '../types/node';
import type { TextStyle } from '../types/primitives';
import { DEFAULT_TEXT_STYLE } from './text-block';

/** gap between the widest label and the value column when labelWidth is auto (mm) */
const AUTO_LABEL_GAP = 3;
/** the most of the width labels may take */
const MAX_LABEL_SHARE = 0.8;
/** so text that exactly fits isn't wrapped by float noise */
const WRAP_TOLERANCE = 0.01;

/**
 * label + value pairs as aligned rows — labels bold by default, both styles merged over
 * DEFAULT_TEXT_STYLE (3-layer merge, same color-bleed guard as TextBlock: a style that doesn't
 * set `color` must still fall back to black, not inherit whatever the previous block left).
 * A label or value too wide for its column wraps on to lines of its own.
 */
export class KeyValueBlock implements MeasurableBlock {
  private readonly rows: ReadonlyArray<readonly [string, string]>;
  private readonly labelStyle: TextStyle;
  private readonly valueStyle: TextStyle;

  constructor(private readonly node: KeyValueNode) {
    if (node.rows.length === 0) {
      throw new KapomError('keyValue: rows must not be empty');
    }

    if (
      node.labelWidth !== undefined &&
      (!Number.isFinite(node.labelWidth) || node.labelWidth <= 0)
    ) {
      throw new KapomLayoutError(`keyValue: labelWidth must be > 0 (got ${node.labelWidth})`);
    }

    // normalize once at creation, same as TextBlock — measure/render always see the same strings
    this.rows = node.rows.map(([label, value]) => [normalizeText(label), normalizeText(value)]);
    this.labelStyle = { ...DEFAULT_TEXT_STYLE, fontStyle: 'bold', ...node.labelStyle };
    this.valueStyle = { ...DEFAULT_TEXT_STYLE, ...node.valueStyle };
  }

  /** the label column's width — the widest label plus a gap unless set, and never so wide that values have nowhere to go */
  private labelWidth(contentWidth: number, measureWidth: MeasureContext['measureWidth']): number {
    const width =
      this.node.labelWidth ??
      Math.max(...this.rows.map(([label]) => measureWidth(label, this.labelStyle))) + AUTO_LABEL_GAP;

    return Math.min(width, contentWidth * MAX_LABEL_SHARE);
  }

  /** the height of one line: labels and values share a baseline, so the larger font sets it */
  private measureLine(ctx: MeasureContext): number {
    return Math.max(
      ctx.measureText('X', this.labelStyle.fontSize, ctx.contentWidth),
      ctx.measureText('X', this.valueStyle.fontSize, ctx.contentWidth),
    );
  }

  measureHeight(ctx: MeasureContext): number {
    const labelWidth = this.labelWidth(ctx.contentWidth, ctx.measureWidth);
    const linesOf = (text: string, style: TextStyle, width: number): number =>
      Math.round(
        ctx.measureText(text, style.fontSize, width + WRAP_TOLERANCE, style) /
          ctx.measureText('X', style.fontSize, ctx.contentWidth),
      );
    const lineCounts = this.rows.map(([label, value]) =>
      Math.max(
        linesOf(label, this.labelStyle, labelWidth),
        linesOf(value, this.valueStyle, ctx.contentWidth - labelWidth),
      ),
    );

    return sum(lineCounts) * this.measureLine(ctx);
  }

  minStartHeight(ctx: MeasureContext): number {
    return linesStartHeight(ctx, this.measureHeight(ctx), this.measureLine(ctx));
  }

  render(ctx: RenderContext): void {
    const { doc, cursor, contentWidth } = ctx;
    const pitch = Math.max(
      lineHeightOf(doc, this.labelStyle.fontSize),
      lineHeightOf(doc, this.valueStyle.fontSize),
    );
    const labelWidth = this.labelWidth(contentWidth, textMeasures(doc).measureWidth);
    const valueWidth = contentWidth - labelWidth;

    drawFlowingLines(ctx, this.wrapRows(doc, labelWidth, valueWidth), pitch, (lines) => {
      lines.forEach(({ label, value }, i) => {
        // cursor.y is the box's top edge; jsPDF wants the baseline — shift down one pitch (like TextBlock)
        const baseline = cursor.y + (i + 1) * pitch;

        applyTextStyle(doc, this.labelStyle);
        drawText(doc, label, cursor.x, baseline);

        applyTextStyle(doc, this.valueStyle);
        const x = anchorX(this.node.valueAlign ?? 'left', cursor.x + labelWidth, valueWidth, doc.getTextWidth(value));
        drawText(doc, value, x, baseline);
      });
    });
  }

  /** every printed line; a label or value too wide for its column wraps on to lines of its own */
  private wrapRows(doc: jsPDF, labelWidth: number, valueWidth: number): { label: string; value: string }[] {
    const wrap = (text: string, style: TextStyle, width: number): string[] =>
      withTextStyle(doc, style, () => splitTextLines(doc, text, style.fontSize, width + WRAP_TOLERANCE));

    return this.rows.flatMap(([label, value]) => {
      const labelLines = wrap(label, this.labelStyle, labelWidth);
      const valueLines = wrap(value, this.valueStyle, valueWidth);

      return Array.from({ length: Math.max(labelLines.length, valueLines.length) }, (_, i) => ({
        label: labelLines[i] ?? '',
        value: valueLines[i] ?? '',
      }));
    });
  }
}
