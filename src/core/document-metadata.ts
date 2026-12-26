import type { jsPDF } from 'jspdf';
import { toUtf16Bytes } from './pdf-text-string';
import { normalizeText } from './text-normalizer';

/** what a PDF viewer shows under "document properties" — the title is also its window/tab caption */
export interface DocumentMetadata {
  /** default: the report's own `title` */
  title?: string;
  author?: string;
  subject?: string;
  /** comma-separated */
  keywords?: string;
  /** the application that produced the document */
  creator?: string;
}

const METADATA_KEYS = ['title', 'author', 'subject', 'keywords', 'creator'] as const;

export function applyDocumentMetadata(doc: jsPDF, metadata: DocumentMetadata, encrypted: boolean): void {
  const properties: DocumentMetadata = {};
  for (const key of METADATA_KEYS) {
    const text = normalizeText(metadata[key] ?? '').replace(/\s+/g, ' ').trim();
    if (text !== '') properties[key] = encrypted ? toUtf16Bytes(text) : text;
  }

  doc.setProperties(properties);
}
