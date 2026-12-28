import type { jsPDF } from 'jspdf';
import type { NumericStrategy } from '../numeric/numeric-strategy';
import type { ResolvedTheme } from '../theme/theme';
import type { TextStyle } from '../types/primitives';
import type { Typography } from '../types/typography';
import type { BookmarkTarget } from './bookmark';

export interface PageMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** cursor state — read-only from outside a block */
export interface CursorState {
  readonly x: number;
  readonly y: number;
  readonly pageIndex: number;
}

/** the part of a TextStyle that decides glyph widths, besides the size */
export type FontChoice = Pick<TextStyle, 'fontStyle' | 'fontFamily'>;

/** context during measure — a block reports its height without drawing yet (doesn't touch doc state) */
export interface MeasureContext {
  readonly pageWidth: number;
  readonly contentWidth: number;
  /** height of a full page's content area — lets a block taller than any page plan for it; absent when no page is involved (measuring a band) */
  readonly contentHeight?: number;
  readonly numeric: NumericStrategy;
  readonly typography: Typography;
  /** height of wrapped text, without drawing it; pass `font` unless the text is drawn in the report's normal weight and family */
  readonly measureText: (text: string, fontSize: number, maxWidth: number, font?: FontChoice) => number;
  /** width of the text on one line */
  readonly measureWidth: (text: string, style: TextStyle) => number;
}

/** context during render — a block draws onto the doc; the cursor is managed by the engine */
export interface RenderContext {
  readonly doc: jsPDF;
  readonly cursor: CursorState;
  readonly margins: PageMargins;
  readonly contentWidth: number;
  /** top edge of the content area (below the reserved page-header) — absolute Y; a block that paginates itself (AutoTable) must use this to avoid drawing over a band */
  readonly contentTop: number;
  /** bottom edge of the content area (above the reserved page-footer) — absolute Y */
  readonly contentBottom: number;
  readonly numeric: NumericStrategy;
  readonly typography: Typography;
  /** resolved colour scheme — table blocks read fills/on-fill text from here */
  readonly theme: ResolvedTheme;
  /** the engine handles page-breaks — a block calls this to advance y */
  readonly advanceY: (amount: number) => void;
  readonly ensureSpace: (requiredHeight: number) => void;
  /**
   * for a block that paginates across pages itself (e.g. AutoTable) — tells the engine
   * which page/position the doc ended up at; pageIndex is 0-based and can't go backwards
   */
  readonly syncCursor: (pageIndex: number, y: number) => void;
  /**
   * force a new page regardless of whether there's enough room left (unlike ensureSpace,
   * which only breaks when there isn't enough space) — a no-op if the cursor is already at
   * the top of a page (avoids stacking blank pages); used for the page-break policy between
   * sections of a Composite Report
   */
  readonly forcePageBreak: () => void;
  /**
   * add an entry to the PDF's bookmark outline, pointing at whatever is drawn next; bookmarks added
   * while `renderContent` runs nest under it. When the report has bookmarks turned off this only
   * runs `renderContent`, so a block calls it unconditionally
   */
  readonly bookmark: (target: BookmarkTarget, renderContent?: () => void) => void;
}

/**
 * The shared contract for every block — it must answer two things: how tall, and how to draw.
 * text/image/table/group/report all implement this same interface.
 */
export interface MeasurableBlock {
  /** total height (recursive for composites like group/nested) */
  measureHeight(ctx: MeasureContext): number;
  /**
   * optional — the minimum height needed to *start* rendering, for a block that splits itself
   * across pages (e.g. a breakable box: just its first child + padding). The engine's render
   * loop (and StackBlock's per-child loop) uses this instead of measureHeight for the
   * break-before decision, so such a block can start in the space left on the current page and
   * continue on the next, instead of being pushed whole to a fresh page. Absent = the block
   * needs its full measureHeight up front (every non-splitting block).
   */
  minStartHeight?(ctx: MeasureContext): number;
  /** draw onto the doc; must not compute page-breaks itself — use ctx.ensureSpace */
  render(ctx: RenderContext): void;
}
