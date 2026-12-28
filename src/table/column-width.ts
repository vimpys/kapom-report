import type { jsPDF } from 'jspdf';
import { KapomLayoutError } from '../core/errors';
import { sum } from '../core/layout-math';
import { withTextStyle } from '../core/text-metrics';
import type { TextStyle } from '../types/primitives';
import { numbersIn } from './number-text';

/** rows that share a font — a bold header is wider than the same words in the body */
export interface MeasuredRows {
  rows: readonly (readonly string[])[];
  style: TextStyle;
  /** the column whose text is a label drawn across the empty cells after it (a total row), so it doesn't need that column to itself */
  labelIndex?: number;
}

/** trims float noise so an error reads "180" rather than "179.99999999999997" */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Fail fast when the widths a user pinned on their columns cannot fit the content area.
 *
 * Nothing checked this before: the scaling below only stretches or shrinks the *auto* columns, so
 * once the fixed ones alone filled the page there was no room left to give and the table was
 * simply drawn past the right margin — no error from us, none from AutoTable either. Silent
 * overflow is the exact failure mode this library exists to remove, and the fix is always the
 * user's to make (drop a width, widen the page, switch to landscape), so it has to be reported.
 *
 * Fixed widths that exactly fill the content area are fine when every column is fixed, and an
 * error when they are not — an auto column with zero space left cannot render.
 */
export function assertFixedWidthsFit(
  userWidths: readonly (number | undefined)[],
  contentWidth: number,
): void {
  const fixed = userWidths.filter((width): width is number => width !== undefined);
  if (fixed.length === 0) return;

  const fixedSum = sum(fixed);
  const autoCount = userWidths.length - fixed.length;
  const overflows = autoCount > 0 ? fixedSum >= contentWidth : fixedSum > contentWidth;
  if (!overflows) return;

  throw new KapomLayoutError(
    `column widths don't fit: ${fixed.length} fixed width(s) (${fixed.map(round).join(' + ')}) ` +
      `total ${round(fixedSum)} but the content area is only ${round(contentWidth)} wide` +
      (autoCount > 0 ? `, and ${autoCount} auto-width column(s) still need room` : '') +
      `. Reduce the widths, widen the page (or use landscape/wider margins), or leave more columns auto.`,
  );
}

/** left+right cellPadding, approximating AutoTable's default (5pt per side) in the doc's units */
function paddingAllowance(doc: jsPDF): number {
  return (2 * 5) / doc.internal.scaleFactor;
}

const linesOf = (cell: string): string[] => cell.split('\n');

/**
 * The width each column needs for the widest of its `pieces`, in the font they are drawn in: its
 * lines for the width it would like, its numbers for the least it can do with.
 */
function widthsFor(
  doc: jsPDF,
  parts: readonly MeasuredRows[],
  columnCount: number,
  pieces: (cell: string) => readonly string[],
): number[] {
  const pad = paddingAllowance(doc);
  const widths = Array.from({ length: columnCount }, () => pad);
  const labels: { from: number; to: number; width: number }[] = [];

  for (const { rows, style, labelIndex = -1 } of parts) {
    withTextStyle(doc, style, () => {
      for (const row of rows) {
        row.forEach((cell, index) => {
          if (cell === '') return;
          const width = pad + Math.max(0, ...pieces(cell).map((piece) => doc.getTextWidth(piece)));
          if (index !== labelIndex) {
            widths[index] = Math.max(widths[index] ?? 0, width);

            return;
          }

          const next = row.findIndex((text, i) => i > index && text !== '');
          labels.push({ from: index, to: next === -1 ? columnCount : next, width });
        });
      }
    });
  }

  // a label only widens its column by what the cells it spans don't already give it
  for (const { from, to, width } of labels) {
    const missing = width - sum(widths.slice(from, to));
    if (missing > 0) widths[from] = (widths[from] ?? 0) + missing;
  }

  return widths;
}

/**
 * Makes the widths total exactly `target`. Spare room is shared out in proportion; when there isn't
 * enough, only the widest columns give way — a long description wraps, an invoice number doesn't —
 * and none goes below its `least`, unless even those don't fit.
 */
function fitToWidth(widths: readonly number[], target: number, leastWidths: () => readonly number[]): number[] {
  const total = sum(widths);
  if (total <= target) return widths.map((width) => (width * target) / total);

  const least = leastWidths();
  if (sum(least) >= target) return shrinkWidest(widths, target);

  let pinned = new Set<number>();
  for (;;) {
    const isFree = (_: unknown, index: number): boolean => !pinned.has(index);
    const room = target - sum(least.filter((_, index) => pinned.has(index)));
    const shrunk = shrinkWidest(widths.filter(isFree), room);
    const fitted = widths.map((_, index) => (pinned.has(index) ? undefined : shrunk.shift()) ?? least[index] ?? 0);
    const tooNarrow = fitted.flatMap((width, index) => (width < (least[index] ?? 0) ? [index] : []));
    if (tooNarrow.length === 0) return fitted;
    pinned = new Set([...pinned, ...tooNarrow]);
  }
}

/** caps the widest columns at whatever width makes the total exactly `target` */
function shrinkWidest(widths: readonly number[], target: number): number[] {
  let room = target;
  let cap = 0;
  const ascending = [...widths].sort((a, b) => a - b);
  for (const [index, width] of ascending.entries()) {
    cap = room / (ascending.length - index);
    if (width > cap) break;
    room -= width;
  }

  return widths.map((width) => Math.min(width, cap));
}

/**
 * Fixes a single set of column widths up front — necessary for a grouped table, where each
 * group is a separate autoTable (letting each one compute its own auto widths would make
 * columns misalign across groups).
 *
 * No need to distribute widths exactly like AutoTable's internal algorithm does —
 * as long as every segment uses the same set of values, the column lines stay aligned across the whole report;
 * text wider than what was measured, AutoTable wraps on its own (the row gets taller, it doesn't overflow)
 */
export function computeColumnWidths(
  doc: jsPDF,
  parts: readonly MeasuredRows[],
  userWidths: readonly (number | undefined)[],
  contentWidth: number,
): number[] {
  assertFixedWidthsFit(userWidths, contentWidth);

  const isAuto = (_: unknown, index: number): boolean => userWidths[index] === undefined;
  // guaranteed positive when there is an auto column: the assert rejected fixed widths that leave no room
  const room = contentWidth - sum(userWidths.map((width) => width ?? 0));
  const widthsOf = (pieces: (cell: string) => readonly string[]): number[] =>
    widthsFor(doc, parts, userWidths.length, pieces).filter(isAuto);
  const fitted = fitToWidth(widthsOf(linesOf), room, () => widthsOf(numbersIn));

  return userWidths.map((width) => width ?? fitted.shift() ?? 0);
}
