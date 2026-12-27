import type { jsPDF } from 'jspdf';

const cachedDocs = new WeakSet<jsPDF>();

/**
 * Keeps a doc's font list instead of letting jsPDF rebuild it on every `getFontList()` call —
 * AutoTable asks for it several times per cell, which came to over a tenth of a long report's build
 * time. `addFont` is the only way the list can change after the doc is created, so that clears it.
 */
export function cacheFontList(doc: jsPDF): void {
  if (cachedDocs.has(doc)) return;

  cachedDocs.add(doc);
  const getFontList = doc.getFontList.bind(doc);
  const addFont = doc.addFont.bind(doc) as (...args: unknown[]) => string;
  let list: ReturnType<jsPDF['getFontList']> | undefined;

  doc.getFontList = () => (list ??= getFontList());
  doc.addFont = (...args: unknown[]): string => {
    const id = addFont(...args);
    list = undefined;

    return id;
  };
}
