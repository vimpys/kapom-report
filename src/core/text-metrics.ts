import type { jsPDF } from 'jspdf';
import type { TextStyle } from '../types/primitives';
import { applyTextStyle } from './draw-text';

/**
 * Wraps lines using real jsPDF (splitTextToSize reads the doc's current fontSize)
 * always sets/restores fontSize around the call — must never leave a side effect on the doc
 */
export function splitTextLines(
  doc: jsPDF,
  text: string,
  fontSize: number,
  maxWidth: number,
): string[] {
  const previousSize = doc.getFontSize();
  doc.setFontSize(fontSize);
  // jspdf declares the return type as any → accept as unknown, then narrow
  const split: unknown = doc.splitTextToSize(text, maxWidth);
  doc.setFontSize(previousSize);

  return Array.isArray(split) ? (split as string[]) : [text];
}

/** runs `measure` with the doc in the given font, then puts the doc's own font back */
export function withTextStyle<R>(doc: jsPDF, { fontSize, fontStyle, fontFamily }: TextStyle, measure: () => R): R {
  const previousSize = doc.getFontSize();
  const previousFont = doc.getFont();
  applyTextStyle(doc, { fontSize, ...(fontStyle ? { fontStyle } : {}), ...(fontFamily ? { fontFamily } : {}) });
  const result = measure();
  doc.setFontSize(previousSize);
  doc.setFont(previousFont.fontName, previousFont.fontStyle);

  return result;
}

/** height per line in the doc's units — fontSize is always in pt, must divide by scaleFactor to convert units */
export function lineHeightOf(doc: jsPDF, fontSize: number): number {
  return (fontSize * doc.getLineHeightFactor()) / doc.internal.scaleFactor;
}

/** total height of a text block — single source of truth used by both measure and render */
export function measureTextBlockHeight(
  doc: jsPDF,
  text: string,
  fontSize: number,
  maxWidth: number,
): number {
  const lines = splitTextLines(doc, text, fontSize, maxWidth);

  return lines.length * lineHeightOf(doc, fontSize);
}
