/**
 * The small part of OpenType layout that Thai needs: `ccmp` substitutions (GSUB) pick the right shape
 * of a mark — raised above a vowel, moved left of a tall consonant — and `mark`/`mkmk` positioning
 * (GPOS) places it. Lookup types Thai fonts don't use for this are skipped, never guessed at.
 */

/** a glyph being shaped — `x`/`y` are where it belongs, in font units from the start of the cluster */
export interface ShapedGlyph {
  glyph: number;
  x: number;
  y: number;
}

export interface LayoutShaper {
  readonly unitsPerEm: number;
  isMark(glyph: number): boolean;
  /** shapes one cluster (a base and its marks) */
  shape(glyphs: readonly number[], advanceOf: (glyph: number) => number): ShapedGlyph[];
}

interface Lookup {
  type: number;
  flag: number;
  /** absolute offsets, extension subtables already followed */
  subtables: number[];
}

type GlyphMap = ReadonlyMap<number, number>;

const GSUB_SINGLE = 1;
const GSUB_CHAINED_CONTEXT = 6;
const GSUB_EXTENSION = 7;
const GPOS_MARK_TO_BASE = 4;
const GPOS_MARK_TO_MARK = 6;
const GPOS_EXTENSION = 9;
const GDEF_MARK_CLASS = 3;
const IGNORE_MARKS = 0x0008;

/** the script whose features apply, in the order a shaping engine falls back */
const SCRIPT_PREFERENCE = ['thai', 'DFLT', 'latn'];

const range = (length: number): number[] => Array.from({ length }, (_, index) => index);

class FontReader {
  private readonly view: DataView;
  private readonly tables = new Map<string, number>();
  private readonly coverages = new Map<number, GlyphMap>();
  private readonly classes = new Map<number, GlyphMap>();

  constructor(font: Uint8Array) {
    this.view = new DataView(font.buffer, font.byteOffset, font.byteLength);
    for (const i of range(this.u16(4))) {
      const record = 12 + 16 * i;
      this.tables.set(this.tag(record), this.view.getUint32(record + 8));
    }
  }

  table(name: string): number | undefined {
    return this.tables.get(name);
  }

  u16(offset: number): number {
    return this.view.getUint16(offset);
  }

  i16(offset: number): number {
    return this.view.getInt16(offset);
  }

  u32(offset: number): number {
    return this.view.getUint32(offset);
  }

  tag(offset: number): string {
    return String.fromCharCode(...range(4).map((i) => this.view.getUint8(offset + i)));
  }

  /** glyph → coverage index */
  coverage(offset: number): GlyphMap {
    return this.cached(this.coverages, offset, (map) => {
      const count = this.u16(offset + 2);
      if (this.u16(offset) === 1) {
        for (const i of range(count)) map.set(this.u16(offset + 4 + 2 * i), i);

        return;
      }

      this.eachRange(offset + 4, count, (glyph, value, start) => map.set(glyph, value + glyph - start));
    });
  }

  /** glyph → class; a glyph that isn't listed is class 0 */
  classDef(offset: number): GlyphMap {
    return this.cached(this.classes, offset, (map) => {
      if (this.u16(offset) === 1) {
        const first = this.u16(offset + 2);
        for (const i of range(this.u16(offset + 4))) map.set(first + i, this.u16(offset + 6 + 2 * i));

        return;
      }

      this.eachRange(offset + 4, this.u16(offset + 2), (glyph, value) => map.set(glyph, value));
    });
  }

  private eachRange(offset: number, count: number, visit: (glyph: number, value: number, start: number) => void): void {
    for (const i of range(count)) {
      const record = offset + 6 * i;
      const start = this.u16(record);
      for (let glyph = start; glyph <= this.u16(record + 2); glyph += 1) visit(glyph, this.u16(record + 4), start);
    }
  }

  private cached(cache: Map<number, GlyphMap>, offset: number, fill: (map: Map<number, number>) => void): GlyphMap {
    const known = cache.get(offset);
    if (known) return known;

    const map = new Map<number, number>();
    fill(map);
    cache.set(offset, map);

    return map;
  }
}

function readLookup(font: FontReader, table: number, index: number, extensionType: number): Lookup {
  const list = table + font.u16(table + 8);
  const lookup = list + font.u16(list + 2 + 2 * index);
  let type = font.u16(lookup);
  const isExtension = type === extensionType;
  const subtables = range(font.u16(lookup + 4)).map((i) => {
    const subtable = lookup + font.u16(lookup + 6 + 2 * i);
    if (!isExtension) return subtable;

    type = font.u16(subtable + 2);

    return subtable + font.u32(subtable + 4);
  });

  return { type, flag: font.u16(lookup + 2), subtables };
}

/** the lookups behind the wanted features, in the order they must run */
function readFeatureLookups(
  font: FontReader,
  table: number | undefined,
  wanted: readonly string[],
  extensionType: number,
): Lookup[] {
  if (table === undefined) return [];

  const scriptList = table + font.u16(table + 4);
  const scripts = new Map(
    range(font.u16(scriptList)).map((i) => {
      const record = scriptList + 2 + 6 * i;

      return [font.tag(record), scriptList + font.u16(record + 4)] as const;
    }),
  );
  const script = SCRIPT_PREFERENCE.map((tag) => scripts.get(tag)).find((offset) => offset !== undefined);
  if (script === undefined || font.u16(script) === 0) return [];

  const language = script + font.u16(script);
  const featureList = table + font.u16(table + 6);
  const indices = new Set<number>();
  for (const i of range(font.u16(language + 4))) {
    const record = featureList + 2 + 6 * font.u16(language + 6 + 2 * i);
    if (!wanted.includes(font.tag(record))) continue;

    const feature = featureList + font.u16(record + 4);
    for (const k of range(font.u16(feature + 2))) indices.add(font.u16(feature + 4 + 2 * k));
  }

  return [...indices].sort((a, b) => a - b).map((index) => readLookup(font, table, index, extensionType));
}

/** undefined when the font carries no mark positioning — there is nothing to improve on then */
export function createLayoutShaper(bytes: Uint8Array): LayoutShaper | undefined {
  const font = new FontReader(bytes);
  const head = font.table('head');
  const gdef = font.table('GDEF');
  const gsub = font.table('GSUB');
  const positioning = readFeatureLookups(font, font.table('GPOS'), ['mark', 'mkmk'], GPOS_EXTENSION);
  if (head === undefined || gdef === undefined || font.u16(gdef + 4) === 0 || positioning.length === 0) return undefined;

  const substitutions = readFeatureLookups(font, gsub, ['ccmp'], GSUB_EXTENSION);
  const glyphClasses = font.classDef(gdef + font.u16(gdef + 4));
  const markClassOffset = font.u16(gdef + 10);
  const markClasses: GlyphMap = markClassOffset === 0 ? new Map() : font.classDef(gdef + markClassOffset);

  const isMark = (glyph: number): boolean => glyphClasses.get(glyph) === GDEF_MARK_CLASS;

  /** a lookup can look past marks — all of them, or those outside the class it is about */
  const ignores = (glyph: number, flag: number): boolean => {
    if (!isMark(glyph)) return false;
    if ((flag & IGNORE_MARKS) !== 0) return true;

    const onlyClass = flag >> 8;

    return onlyClass !== 0 && markClasses.get(glyph) !== onlyClass;
  };

  function substituteSingle(subtable: number, run: number[], index: number): boolean {
    const glyph = run[index] ?? 0;
    const covered = font.coverage(subtable + font.u16(subtable + 2)).get(glyph);
    if (covered === undefined) return false;

    run[index] =
      font.u16(subtable) === 1
        ? (glyph + font.i16(subtable + 4)) & 0xffff
        : font.u16(subtable + 6 + 2 * covered);

    return true;
  }

  /** format 3 only — coverage-based, what font tools emit for contextual Thai marks */
  function substituteInContext(subtable: number, run: number[], index: number): boolean {
    if (gsub === undefined || font.u16(subtable) !== 3) return false;

    let cursor = subtable + 2;
    const readCoverages = (): GlyphMap[] => {
      const count = font.u16(cursor);
      const coverages = range(count).map((i) => font.coverage(subtable + font.u16(cursor + 2 + 2 * i)));
      cursor += 2 + 2 * count;

      return coverages;
    };

    const before = readCoverages();
    const input = readCoverages();
    const after = readCoverages();
    const covers = (coverage: GlyphMap, at: number): boolean => {
      const glyph = run[at];

      return glyph !== undefined && coverage.has(glyph);
    };

    const matches =
      before.every((coverage, i) => covers(coverage, index - 1 - i)) &&
      input.every((coverage, i) => covers(coverage, index + i)) &&
      after.every((coverage, i) => covers(coverage, index + input.length + i));
    if (!matches) return false;

    for (const i of range(font.u16(cursor))) {
      const record = cursor + 2 + 4 * i;
      const nested = readLookup(font, gsub, font.u16(record + 2), GSUB_EXTENSION);
      // Thai contexts only ever swap one glyph for another, which also rules out endless nesting
      if (nested.type === GSUB_SINGLE) {
        nested.subtables.some((single) => substituteSingle(single, run, index + font.u16(record)));
      }
    }

    return true;
  }

  function substitute(run: number[]): void {
    for (const { type, flag, subtables } of substitutions) {
      const apply =
        type === GSUB_SINGLE ? substituteSingle : type === GSUB_CHAINED_CONTEXT ? substituteInContext : undefined;
      if (!apply) continue;

      for (const index of run.keys()) {
        if (!ignores(run[index] ?? 0, flag)) subtables.some((subtable) => apply(subtable, run, index));
      }
    }
  }

  /** the glyph a mark attaches to under this lookup, or -1 */
  function findAnchorGlyph(run: readonly ShapedGlyph[], index: number, lookup: Lookup): number {
    const toMark = lookup.type === GPOS_MARK_TO_MARK;
    let at = index - 1;
    for (let item = run[at]; item; item = run[at]) {
      if (toMark ? !ignores(item.glyph, lookup.flag) : !isMark(item.glyph)) return toMark && !isMark(item.glyph) ? -1 : at;

      at -= 1;
    }

    return -1;
  }

  /** how far the mark sits from the glyph it attaches to */
  function readAttachment(subtable: number, mark: number, target: number): { x: number; y: number } | undefined {
    const markIndex = font.coverage(subtable + font.u16(subtable + 2)).get(mark);
    const targetIndex = font.coverage(subtable + font.u16(subtable + 4)).get(target);
    if (markIndex === undefined || targetIndex === undefined) return undefined;

    const marks = subtable + font.u16(subtable + 8);
    const targets = subtable + font.u16(subtable + 10);
    const markClass = font.u16(marks + 2 + 4 * markIndex);
    const targetAnchor = font.u16(targets + 2 + 2 * (targetIndex * font.u16(subtable + 6) + markClass));
    if (targetAnchor === 0) return undefined;

    const from = marks + font.u16(marks + 4 + 4 * markIndex);
    const to = targets + targetAnchor;

    return { x: font.i16(to + 2) - font.i16(from + 2), y: font.i16(to + 4) - font.i16(from + 4) };
  }

  return {
    unitsPerEm: font.u16(head + 18),
    isMark,
    shape(glyphs, advanceOf) {
      const substituted = [...glyphs];
      substitute(substituted);

      let pen = 0;
      const run = substituted.map((glyph): ShapedGlyph => {
        const x = pen;
        pen += advanceOf(glyph);

        return { glyph, x, y: 0 };
      });

      // a later lookup overrides an earlier one, so attachments are settled before any is applied
      const attachments = new Map<number, { to: number; x: number; y: number }>();
      for (const lookup of positioning) {
        if (lookup.type !== GPOS_MARK_TO_BASE && lookup.type !== GPOS_MARK_TO_MARK) continue;

        for (const [index, { glyph }] of run.entries()) {
          if (!isMark(glyph) || ignores(glyph, lookup.flag)) continue;

          const to = findAnchorGlyph(run, index, lookup);
          const target = run[to];
          if (!target) continue;

          for (const subtable of lookup.subtables) {
            const offset = readAttachment(subtable, glyph, target.glyph);
            if (!offset) continue;

            attachments.set(index, { to, ...offset });
            break;
          }
        }
      }

      // left to right: whatever a mark attaches to always comes before it
      for (const [index, item] of run.entries()) {
        const attachment = attachments.get(index);
        const target = attachment && run[attachment.to];
        if (!target) continue;

        item.x = target.x + attachment.x;
        item.y = target.y + attachment.y;
      }

      return run;
    },
  };
}
