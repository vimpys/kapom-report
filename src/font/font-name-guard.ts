import type { jsPDF } from 'jspdf';
import { KapomFontError } from '../core/errors';

const guardedDocs = new WeakSet<jsPDF>();

/** the names to suggest — jsPDF lists each built-in font twice (`helvetica`, `Helvetica`), once is enough */
function suggestedNames(registered: readonly string[]): string {
  const capitalized = new Set(registered.filter((name) => name !== name.toLowerCase()).map((name) => name.toLowerCase()));

  return registered.filter((name) => !capitalized.has(name)).join(', ');
}

/**
 * Makes a doc reject a font family it doesn't have. jsPDF only warns on the console and carries on
 * in Times, so a misspelt `fontFamily` came out as the wrong typeface. Every way of picking a font
 * ends in `setFont` — typography, AutoTable, a raw block — so this is the one place to check.
 * A family that lacks just the requested weight is left alone (see supportedFontStyle).
 */
export function guardFontNames(doc: jsPDF): void {
  if (guardedDocs.has(doc)) return;

  guardedDocs.add(doc);
  const setFont = doc.setFont.bind(doc);

  doc.setFont = (fontName: string | undefined, ...style): jsPDF => {
    // undefined = keep the current family, which jsPDF supports even though its types don't say so
    if (fontName !== undefined) {
      const fonts = doc.getFontList();
      // the same two lookups jsPDF does: its built-in fonts are usable in any letter case
      if (!(fontName in fonts) && !(fontName.toLowerCase() in fonts)) {
        throw new KapomFontError(
          `font '${fontName}' is not registered — available: ${suggestedNames(Object.keys(fonts))}. ` +
            `Check the spelling of \`fontFamily\`, or register the font through the report's font config.`,
        );
      }
    }

    return setFont(fontName as string, ...style);
  };
}
