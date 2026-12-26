import type { jsPDF } from 'jspdf';
import type { CursorState, RenderContext } from './context';
import { KapomError } from './errors';
import { normalizeText } from './text-normalizer';

/** PDF bookmarks — the clickable outline a viewer shows in its sidebar, built from the report's own structure */
export interface BookmarkOptions {
  /** how many group levels get a bookmark: 1 = outermost only, 0 = sections only — omit for every level */
  groupDepth?: number;
}

/** the config the engine/facade accepts — `true` for sections + every group level, `false`/omitted to disable, or a full object */
export type BookmarkInput = boolean | BookmarkOptions;

export interface BookmarkTarget {
  /** a blank title adds no entry; anything nested inside it moves up one level */
  title: string;
  /** 0-based depth of the group this entry stands for (compared against `groupDepth`) — omit for anything that isn't a group */
  groupLevel?: number;
}

interface BookmarkEntry {
  readonly title: string;
  readonly children: BookmarkEntry[];
  /** undefined until the first content after the entry is drawn — see BookmarkCollector.settle */
  position: { readonly pageIndex: number; readonly y: number } | undefined;
}

export function resolveBookmarks(input: BookmarkInput | undefined): BookmarkOptions | undefined {
  if (input === undefined || input === false) return undefined;
  if (input === true) return {};

  const { groupDepth } = input;
  if (groupDepth !== undefined && (!Number.isInteger(groupDepth) || groupDepth < 0)) {
    throw new KapomError(`bookmarks.groupDepth must be a whole number >= 0 (got ${groupDepth})`);
  }

  return input;
}

/** a context whose blocks still render but add no bookmarks — page bands repeat per page, detail tables repeat per row */
export function withoutBookmarks(ctx: RenderContext): RenderContext {
  return { ...ctx, bookmark: (_target, renderContent) => renderContent?.() };
}

/**
 * Gathers entries while blocks render, nested the way the render calls nest.
 *
 * An entry's position is deliberately not read when it is added: a section doesn't know whether its
 * first child will be pushed to the next page, so reading the cursor there would point the bookmark
 * at the bottom of the page before. It stays pending until something is about to move the cursor
 * past drawn content, and takes the position from just before that move.
 */
export class BookmarkCollector {
  private readonly roots: BookmarkEntry[] = [];
  private siblings: BookmarkEntry[] = this.roots;
  private pending: BookmarkEntry[] = [];

  constructor(
    private readonly options: BookmarkOptions,
    private readonly cursor: CursorState,
  ) {}

  add(target: BookmarkTarget, renderContent?: () => void): void {
    const title = normalizeText(target.title).replace(/\s+/g, ' ').trim();
    const tooDeep = (target.groupLevel ?? -1) >= (this.options.groupDepth ?? Infinity);
    if (title === '' || tooDeep) {
      renderContent?.();

      return;
    }

    const entry: BookmarkEntry = { title, children: [], position: undefined };
    this.siblings.push(entry);
    this.pending.push(entry);
    if (!renderContent) return;

    const outer = this.siblings;
    this.siblings = entry.children;
    renderContent();
    this.siblings = outer;
  }

  /** pin every pending entry to the current cursor — the engine calls this right before the cursor moves past drawn content */
  settle(): void {
    if (this.pending.length === 0) return;

    const position = { pageIndex: this.cursor.pageIndex, y: this.cursor.y };
    for (const entry of this.pending) entry.position = position;
    this.pending = [];
  }

  writeTo(doc: jsPDF): void {
    this.settle(); // an entry with nothing drawn after it (an empty last section)
    if (this.roots.length > 0) writeOutline(doc, this.roots);
  }
}

/** the parts of jsPDF's outline plugin and internals that its typings leave out */
interface OutlineInternals {
  add(parent: object | null, title: string, options: { pageNumber: number }): object;
  objStart(node: { id: number }): void;
  line(text: string): void;
  makeString(text: string): string;
}

interface PdfInternals {
  getVerticalCoordinateString(y: number): string;
  /** returns the identity function when the document isn't encrypted */
  getEncryptor(objectId: number): (data: string) => string;
}

/** a PDF text string as UTF-16BE bytes, one char per byte (what jsPDF's encryptor takes) */
function toUtf16Bytes(text: string): string {
  let bytes = '\u00fe\u00ff';
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    bytes += String.fromCharCode(unit >> 8, unit & 0xff);
  }

  return bytes;
}

function toHexString(bytes: string): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes.charCodeAt(i).toString(16).padStart(2, '0');

  return `<${hex}>`;
}

/**
 * Hands the entries to jsPDF's outline plugin, working around two of its gaps on this one document:
 *
 *   1. every destination is hard-coded to the top of the page, so two groups sharing a page would
 *      both jump to the same place — the y is swapped for the recorded one;
 *   2. titles are written unencrypted into an encrypted document, so a viewer decrypts plain text
 *      and shows garbage — they go through the document's encryptor like every other string.
 *
 * This is the only place that touches those internals; the tests read the finished PDF back, so a
 * jsPDF release that changes them fails there.
 */
function writeOutline(doc: jsPDF, roots: readonly BookmarkEntry[]): void {
  const outline = doc.outline as unknown as OutlineInternals;
  const internals = doc.internal as unknown as PdfInternals;
  const yByItem = new Map<object, number>();

  const addAll = (entries: readonly BookmarkEntry[], parent: object | null): void => {
    for (const { title, children, position } of entries) {
      const item = outline.add(parent, title, { pageNumber: (position?.pageIndex ?? 0) + 1 });
      if (position) yByItem.set(item, position.y);
      addAll(children, item);
    }
  };

  addAll(roots, null);

  const objStart = outline.objStart.bind(outline);
  const line = outline.line.bind(outline);
  let current: { id: number } | undefined;

  outline.objStart = (node) => {
    current = node;
    objStart(node);
  };

  outline.line = (text) => {
    // an item the caller added through doc.outline has no recorded y and keeps jsPDF's own behaviour
    const y = current && yByItem.get(current);
    const isDestination = text.startsWith('/Dest ');
    line(
      isDestination && y !== undefined
        ? text.replace(/\/XYZ 0 \S+ 0\]/, `/XYZ 0 ${internals.getVerticalCoordinateString(y)} 0]`)
        : text,
    );
  };

  outline.makeString = (text) => {
    const bytes = toUtf16Bytes(text);

    return toHexString(current ? internals.getEncryptor(current.id)(bytes) : bytes);
  };
}
