import type { jsPDF } from 'jspdf';
import type { LayoutShaper } from './opentype-layout';
import { createLayoutShaper } from './opentype-layout';

/** the parts of jsPDF's parsed TrueType font this needs — absent from its type definitions */
interface TrueTypeMetadata {
  rawData: Uint8Array;
  characterToGlyph(charCode: number): number;
  /** in 1/1000 em */
  widthOfGlyph(glyph: number): number;
  glyIdsUsed: number[];
  /** glyph → char code, for copying text back out of the PDF */
  toUnicode: Record<number, number>;
  Unicode: { widths: (number | number[])[] };
}

type TextLine = string | [string, ...unknown[]];

/** what jsPDF hands to a `postProcessText` listener — by then text is glyph ids, 4 hex digits each */
interface TextPayload {
  text: TextLine | TextLine[];
  mutex: {
    isHex?: boolean;
    activeFontKey: string;
    activeFontSize: number;
    fonts: Record<string, { metadata?: Partial<TrueTypeMetadata> } | undefined>;
  };
}

interface TextEvents {
  subscribe(topic: 'postProcessText', listener: (payload: TextPayload) => void): string;
}

/** a glyph as it goes into the PDF — `dx`/`dy` move it off the spot it would land on by itself, in 1/1000 em */
interface PlacedGlyph {
  hex: string;
  dx: number;
  dy: number;
}

const NIKHAHIT = 0x0e4d;
const SARA_AA = 0x0e32;
const SARA_AM = 0x0e33;
const GLYPH_DIGITS = 4;

const toHex = (glyph: number): string => glyph.toString(16).padStart(GLYPH_DIGITS, '0');
const toOperand = (value: number): string => String(Number(value.toFixed(3)));

/**
 * Shapes text set in one registered font. Results are kept per cluster (a consonant with its marks):
 * a report has only a few hundred distinct ones however many rows it has.
 */
class ThaiTextShaper {
  private readonly clusters = new Map<string, readonly PlacedGlyph[]>();
  private readonly saraAm: number;

  constructor(
    private readonly font: TrueTypeMetadata,
    private readonly layout: LayoutShaper,
  ) {
    this.saraAm = font.characterToGlyph(SARA_AM);
  }

  /** `line` and the result are the inside of a PDF hex string — see `encode` */
  shapeLine(line: string, fontSize: number): string {
    const glyphs = (line.match(/[0-9a-f]{4}/gi) ?? []).map((hex) => parseInt(hex, 16));
    if (!glyphs.some((glyph) => this.layout.isMark(glyph))) return line;

    const placed: PlacedGlyph[] = [];
    let cluster: number[] = [];
    const flush = (): void => {
      placed.push(...this.placeCluster(cluster));
      cluster = [];
    };

    for (const glyph of glyphs) {
      const continues = this.layout.isMark(glyph) || (glyph === this.saraAm && cluster.length > 1);
      if (!continues) flush();
      cluster.push(glyph);
    }

    flush();

    return encode(placed, fontSize);
  }

  private placeCluster(source: readonly number[]): readonly PlacedGlyph[] {
    if (source.length < 2) return source.map((glyph) => ({ hex: toHex(glyph), dx: 0, dy: 0 }));

    const key = source.join();
    const known = this.clusters.get(key);
    if (known) return known;

    const placed = this.shapeCluster(source);
    this.clusters.set(key, placed);

    return placed;
  }

  private shapeCluster(source: readonly number[]): PlacedGlyph[] {
    const toFontUnits = this.layout.unitsPerEm / 1000;
    const advanceOf = (glyph: number): number => this.font.widthOfGlyph(glyph) * toFontUnits;
    const endsInSaraAm = source.at(-1) === this.saraAm;
    // Sara am is a ring over the consonant plus a vowel after it, and a tone mark goes above the ring.
    // Fonts only describe that for the two parts, so shape those — but still draw the one glyph, which
    // keeps the text copyable as it was typed.
    const nikhahit = this.font.characterToGlyph(NIKHAHIT);
    const splits = endsInSaraAm && nikhahit !== 0;
    const [base = 0, ...marks] = source;
    const shaped = this.layout.shape(
      splits ? [base, nikhahit, ...marks.slice(0, -1), this.font.characterToGlyph(SARA_AA)] : source,
      advanceOf,
    );
    if (splits) shaped.splice(1, 1);

    let pen = 0;

    return source.map((original, index): PlacedGlyph => {
      const target = shaped[index];
      const keeps = !target || (endsInSaraAm && index === source.length - 1);
      const glyph = keeps ? original : target.glyph;
      if (glyph !== original) this.embed(glyph, original);

      const dx = keeps ? 0 : (target.x - pen) / toFontUnits;
      const dy = keeps ? 0 : target.y / toFontUnits;
      pen += advanceOf(glyph);

      return { hex: toHex(glyph), dx: Math.round(dx), dy: Math.round(dy) };
    });
  }

  /** jsPDF embeds only the glyphs it chose itself, so it has to be told about a substitute */
  private embed(glyph: number, original: number): void {
    const { widths } = this.font.Unicode;
    const charCode = this.font.toUnicode[original];
    if (charCode !== undefined) this.font.toUnicode[glyph] = charCode;
    this.font.glyIdsUsed.push(glyph);
    if (!widths.includes(glyph)) widths.push(glyph, [Math.trunc(this.font.widthOfGlyph(glyph))]);
  }
}

/**
 * jsPDF writes the result as `<…> Tj`. A line with moved glyphs closes that string early, sets them
 * with positioned `TJ` arrays (and `Ts`, text rise, where one also moves vertically), and leaves the
 * unmoved remainder open for jsPDF to finish.
 */
function encode(glyphs: readonly PlacedGlyph[], fontSize: number): string {
  const isMoved = ({ dx, dy }: PlacedGlyph): boolean => dx !== 0 || dy !== 0;
  const join = (items: readonly PlacedGlyph[]): string => items.map(({ hex }) => hex).join('');
  const first = glyphs.findIndex(isMoved);
  if (first === -1) return join(glyphs);

  const afterLast = glyphs.length - [...glyphs].reverse().findIndex(isMoved);
  let operators = '';
  let array = '';
  let text = '';
  let rise = 0;
  let shift = 0;
  const closeText = (): void => {
    if (text !== '') array += `<${text}>`;
    text = '';
  };

  const closeArray = (): void => {
    closeText();
    if (array !== '') operators += ` [${array}] TJ`;
    array = '';
  };

  const moveTo = (dx: number, dy: number): void => {
    if (dy !== rise) {
      closeArray();
      operators += ` ${toOperand((dy * fontSize) / 1000)} Ts`;
      rise = dy;
    }

    if (dx !== shift) {
      closeText();
      array += toOperand(shift - dx); // TJ numbers move the pen left
      shift = dx;
    }
  };

  for (const { hex, dx, dy } of glyphs.slice(first, afterLast)) {
    moveTo(dx, dy);
    text += hex;
  }

  moveTo(0, 0);
  closeArray();

  return `${join(glyphs.slice(0, first))}> Tj${operators} <${join(glyphs.slice(afterLast))}`;
}

function isTrueType(metadata: Partial<TrueTypeMetadata> | undefined): metadata is TrueTypeMetadata {
  return metadata?.rawData instanceof Uint8Array && metadata.Unicode !== undefined;
}

function createShaper(font: TrueTypeMetadata): ThaiTextShaper | undefined {
  try {
    const layout = createLayoutShaper(font.rawData);

    return layout && new ThaiTextShaper(font, layout);
  } catch (error) {
    // an offset past the end of the file: the layout tables are damaged, but the glyphs still draw
    if (error instanceof RangeError) return undefined;

    throw error;
  }
}

const shapedDocs = new WeakSet<jsPDF>();

/**
 * Stops Thai tone marks from being drawn on top of vowels. jsPDF places every glyph by its default
 * position and ignores the font's layout tables, so "ที่" loses its tone mark. Works on everything the
 * doc draws from here on, AutoTable cells included; fonts without the tables are left as they were.
 */
export function enableThaiShaping(doc: jsPDF): void {
  if (shapedDocs.has(doc)) return;

  shapedDocs.add(doc);
  const shapers = new Map<TrueTypeMetadata, ThaiTextShaper | undefined>();
  const { events } = doc.internal as unknown as { events: TextEvents };
  events.subscribe('postProcessText', (payload) => {
    const { isHex, activeFontKey, activeFontSize, fonts } = payload.mutex;
    const metadata = fonts[activeFontKey]?.metadata;
    if (isHex !== true || !isTrueType(metadata)) return;

    if (!shapers.has(metadata)) shapers.set(metadata, createShaper(metadata));
    const shaper = shapers.get(metadata);
    if (!shaper) return;

    const shapeOne = (line: TextLine): TextLine => {
      if (typeof line === 'string') return shaper.shapeLine(line, activeFontSize);

      const [text, ...position] = line;

      return [shaper.shapeLine(text, activeFontSize), ...position];
    };

    payload.text = Array.isArray(payload.text)
      ? (payload.text as TextLine[]).map(shapeOne)
      : shapeOne(payload.text);
  });
}
