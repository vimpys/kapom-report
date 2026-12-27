import type { jsPDF } from 'jspdf';

/**
 * Thai has no spaces between words, and jsPDF only knows to break at spaces — it cuts a long Thai
 * phrase wherever the width runs out, even between a consonant and its vowel. This breaks between
 * words instead, and never separates a consonant from its vowels and tone marks.
 */

const THAI = /[\u0e00-\u0e7f]/;
/** a leading vowel, a letter, and the vowels/tone marks after it — the smallest piece that still reads */
const CLUSTER = /[\u0e40-\u0e44]?[^](?:\p{M}|[\u0e30\u0e32\u0e33\u0e45])*/gu;
/** can't be the last character of a line: opening brackets, quotes, currency signs, leading vowels */
const NEVER_LAST = /[\p{Ps}\p{Pi}\p{Sc}"'\u0e40-\u0e44]$/u;
/** can't be the first character of a line: closing punctuation, currency signs, ฯ, ๆ, vowels, marks */
const NEVER_FIRST = /^[\p{Pe}\p{Pf}\p{Po}\p{Pd}\p{Sc}\p{M}\u0e2f-\u0e3a\u0e45-\u0e4e]/u;
const REPETITION_MARK = /^\u0e46/;

let segmenter: Intl.Segmenter | undefined;

/** a runtime without Intl.Segmenter gets the text back whole, so it breaks between clusters instead */
function splitWords(text: string): string[] {
  if (typeof Intl.Segmenter !== 'function') return text.split(/(\s+)/).filter((part) => part !== '');

  segmenter ??= new Intl.Segmenter('th', { granularity: 'word' });

  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

function canBreakBetween(before: string, after: string): boolean {
  if (/^\s/.test(after)) return false; // spaces stay with the word before them
  if (/\s$/.test(before)) return !REPETITION_MARK.test(after);
  if (!THAI.test(before.slice(-1)) && !THAI.test(after.charAt(0))) return false;

  return !NEVER_LAST.test(before) && !NEVER_FIRST.test(after);
}

/** the pieces a line may break between, each with its trailing spaces */
function breakablePieces(text: string): string[] {
  const pieces: string[] = [];
  let piece = '';
  for (const word of splitWords(text)) {
    if (piece !== '' && canBreakBetween(piece, word)) {
      pieces.push(piece);
      piece = '';
    }

    piece += word;
  }

  return piece === '' ? pieces : [...pieces, piece];
}

/** wraps one paragraph (no newlines) — `measure` and `maxWidth` share a unit */
export function wrapThaiParagraph(
  text: string,
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  if (measure(text) <= maxWidth) return [text];

  const lines: string[] = [];
  let line = '';
  const add = (piece: string): void => {
    if (line.trim() !== '' && measure((line + piece).trimEnd()) > maxWidth) {
      lines.push(line.trimEnd());
      line = '';
    }

    line += piece;
  };

  for (const piece of breakablePieces(text)) {
    const fits = measure(piece.trimEnd()) <= maxWidth;
    if (fits) add(piece);
    else (piece.match(CLUSTER) ?? []).forEach(add);
  }

  return [...lines, line.trimEnd()];
}

type SplitTextToSize = jsPDF['splitTextToSize'];

const patchedDocs = new WeakSet<jsPDF>();

/**
 * Makes everything that wraps text on this doc — text blocks and AutoTable cells both end up in
 * `splitTextToSize` — break Thai between words. Text without Thai still goes to jsPDF untouched.
 */
export function enableThaiLineBreaks(doc: jsPDF): void {
  if (patchedDocs.has(doc)) return;

  patchedDocs.add(doc);
  const original: SplitTextToSize = doc.splitTextToSize.bind(doc);
  const split: SplitTextToSize = (text: string | string[], maxWidth: number, options?: unknown): unknown => {
    const { fontSize = doc.getFontSize(), ...others } = (options ?? {}) as { fontSize?: number };
    const paragraphs = Array.isArray(text) ? text : String(text).split(/\r?\n/);
    // indents and a font other than the current one are jsPDF's own features — leave those to it
    if (!paragraphs.some((line) => THAI.test(line)) || Object.keys(others).length > 0) {
      return original(text as string, maxWidth, options);
    }

    const measure = (line: string): number => (doc.getStringUnitWidth(line) * fontSize) / doc.internal.scaleFactor;

    return paragraphs.flatMap((line): string[] =>
      THAI.test(line) ? wrapThaiParagraph(line, maxWidth, measure) : (original(line, maxWidth, { fontSize }) as string[]),
    );
  };

  doc.splitTextToSize = split;
}
