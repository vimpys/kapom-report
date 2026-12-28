import { KapomFontError } from './errors';

/** the standard 14 fonts built into jsPDF — definitely have no Thai glyphs */
const BUILTIN_STANDARD_FONTS = new Set(['helvetica', 'courier', 'times', 'symbol', 'zapfdingbats']);

/** Thai block U+0E00-U+0E7F — covers consonants/vowels/tone marks/Thai digits */
const THAI_CHAR = /[\u0E00-\u0E7F]/;

export function containsThai(text: string): boolean {
  return THAI_CHAR.test(text);
}

/** what jsPDF can write with a built-in font: the Windows-1252 characters — anything else comes out as other letters */
const BUILTIN_FONT_GAP = /[^\n\u0020-\u00FF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201A\u201C-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]/u;

/** a font that ships with jsPDF itself (as opposed to a font the user registered via addFont) */
export function isBuiltinStandardFont(fontName: string): boolean {
  return BUILTIN_STANDARD_FONTS.has(fontName.toLowerCase());
}

const preview = (text: string): string => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

function thaiGlyphError(fontName: string, text: string): KapomFontError {
  return new KapomFontError(
    `Thai text ("${preview(text)}") is about to be rendered with '${fontName}', a jsPDF built-in font ` +
      `with no Thai glyphs — the output would be garbled without any error from jsPDF itself. ` +
      `Register a Thai font through the report's \`font\` config: \`npm install kapom-report-font-thai\` ` +
      `gives you a ready-made one (\`font: sarabun\`), or supply your own .ttf.`,
  );
}

function missingGlyphError(fontName: string, text: string, character: string): KapomFontError {
  const code = (character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');

  return new KapomFontError(
    `"${preview(text)}" contains '${character}' (U+${code}), which '${fontName}' can't draw — jsPDF's built-in fonts only ` +
      `cover Western European text, and anything else prints as the wrong characters. Register a font that ` +
      `has it through the report's \`font\` config, or replace the character.`,
  );
}

/**
 * Fail fast against silent mojibake: a jsPDF built-in font writes any character it doesn't have as
 * some other one, with no error. A font the user registered is assumed to cover their text — a
 * missing glyph there shows up as an empty box rather than as wrong letters.
 */
export function assertRenderable(fontName: string, text: string): void {
  if (!isBuiltinStandardFont(fontName)) return;

  const [character] = BUILTIN_FONT_GAP.exec(text) ?? [];
  if (character === undefined) return;

  throw containsThai(text) ? thaiGlyphError(fontName, text) : missingGlyphError(fontName, text, character);
}
