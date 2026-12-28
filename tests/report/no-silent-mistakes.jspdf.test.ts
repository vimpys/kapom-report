import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KapomFontError, KapomLayoutError } from '../../src/core/errors';
import type { FontConfig } from '../../src/font/font-config';
import { registerFonts } from '../../src/font/register-fonts';
import { createKapomReport, reportBuilder } from '../../src/index';
import { nativeNumeric } from '../../src/numeric/numeric-strategy';
import { jsPDF } from 'jspdf';

const sarabun = new Uint8Array(readFileSync(join(__dirname, '../fixtures/fonts/Sarabun-Regular.ttf')));
const font: FontConfig = { fonts: [{ family: 'Sarabun', data: sarabun, style: 'normal' }] };
const document = { compress: false };

/** ข้อความทุกชิ้นที่พิมพ์ลง PDF ตามลำดับ (ฟอนต์ในตัวเท่านั้น) */
const printed = ({ doc }: { doc: jsPDF }): string[] =>
  (doc.internal as unknown as { pages: string[][] }).pages
    .slice(1)
    .flatMap((page) => [...page.join('\n').matchAll(/\(((?:\\.|[^)])*)\) Tj/g)].map((match) => match[1] ?? ''));

const money = { fractionDigits: 2 };

describe('ยอดรวมแม่นทุกหลักโดยไม่ต้องตั้งค่าอะไร', () => {
  it('ยอดยาวเกินที่ number เก็บได้ ถูกทั้งยอดรวม ยอดสะสม และค่าเฉลี่ย', () => {
    const texts = printed(
      createKapomReport({
        document,
        data: [{ v: '9007199254740993.11' }, { v: '0.01' }],
        columns: [
          { key: 'v', header: 'V', numberFormat: money, aggregate: 'sum' },
          { type: 'runningTotal', header: 'R', valueOf: (row) => row.v },
          { type: 'computed', header: 'C', compute: (row) => row.v, aggregate: 'avg' },
        ],
      }),
    );

    expect(texts.filter((text) => text === '9,007,199,254,740,993.12')).toHaveLength(2);
    expect(texts).toContain('4,503,599,627,370,496.56');
  });

  it('แถวสั้นแต่รวมแล้วยาว ก็ยังถูก', () => {
    expect(nativeNumeric.sum(Array.from({ length: 1000 }, () => '999999999999.99'))).toBe(999999999999990);
    expect(nativeNumeric.sum(Array.from({ length: 1001 }, () => '9999999999999.99'))).toBe('10009999999999989.99');
  });

  it('ผลที่ number เก็บได้พอดียังคืนเป็น number', () => {
    expect([nativeNumeric.add(0.1, 0.2), nativeNumeric.subtract(0.3, 0.1), nativeNumeric.multiply(1.1, 1.1), nativeNumeric.divide(1, 3)]).toEqual([
      0.3, 0.2, 1.21, 1 / 3,
    ]);
    expect(nativeNumeric.divide('10000000000000000.5', '0.5')).toBe('20000000000000001');
    expect(nativeNumeric.add('1e3', -0.5)).toBe(999.5);
  });

  it('ค่าที่ไม่ใช่เลขปกติทำตาม JavaScript และ exponent มหาศาลไม่ทำให้ค้าง', () => {
    expect(nativeNumeric.add(Number.NaN, 1)).toBeNaN();
    expect(nativeNumeric.divide(1, 0)).toBe(Infinity);
    expect(nativeNumeric.add('1e-99999999', 1)).toBe(1);
  });

  it('number ที่ใหญ่จนเพี้ยนมาก่อนแล้ว → error บอกให้ส่งเป็น string', () => {
    const report = (v: number) => () =>
      createKapomReport({ data: [{ v }], columns: [{ key: 'v', header: 'Amount', numberFormat: money }] });

    expect(report(Number.MAX_SAFE_INTEGER)).not.toThrow();
    expect(report(2 ** 70)).toThrow(/column 'Amount' row 1.*too large.*string/s);
  });

  it('เศษจากการคำนวณไม่หลุดลงหน้ากระดาษ', () => {
    expect(printed(createKapomReport({ document, data: [{ v: 0.1 + 0.2 }] }))).toContain('0.3');
  });
});

describe('ตัวอักษรที่ฟอนต์ในตัวไม่มี', () => {
  const text = (content: string) => () => createKapomReport({ blocks: [content] });

  it.each([['中文', '中'], ['Привет', 'П'], ['a → b', '→'], ['Ω', 'Ω'], ['ok 👍', '👍']])('%s → error บอกตัวที่ผิด', (content, character) => {
    expect(text(content)).toThrow(KapomFontError);
    expect(text(content)).toThrow(`contains '${character}'`);
  });

  it('ในตารางก็จับได้ ทั้งหัว แถว และยอดรวม', () => {
    const table = (row: string, header = 'H', summaryLabel = 'Total') => () =>
      createKapomReport({ data: [{ a: row, n: 1 }], columns: [{ key: 'a', header }, { key: 'n', header: 'N', aggregate: 'sum' }], summaryLabel });

    expect(table('ok')).not.toThrow();
    expect(table('中')).toThrow(KapomFontError);
    expect(table('ok', '中')).toThrow(KapomFontError);
    expect(table('ok', 'H', '合')).toThrow(KapomFontError);
  });

  it('ข้อความจาก formatter ของเลขแถวก็ตรวจ', () => {
    const report = (prefix: string) => () =>
      createKapomReport({
        data: [{ a: 1 }],
        columns: [{ type: 'rowNumber', header: '#', mode: 'per-page', formatter: (n: number) => `${prefix}${n}` }, { key: 'a', header: 'A' }],
      });

    expect(report('No. ')).not.toThrow();
    expect(report('ลำดับ')).toThrow(KapomFontError);
  });

  it('ตัวอักษรยุโรปตะวันตกและเครื่องหมายที่ใช้บ่อยยังพิมพ์ได้', () => {
    expect(text('Café Müller – “10 €” • ½ £5 ™ …\nsecond line')).not.toThrow();
  });

  it('ตารางตรวจตามฟอนต์ที่แต่ละส่วนใช้จริง ไม่ใช่ฟอนต์หลักของรายงาน', () => {
    const table = (family: string) => () =>
      createKapomReport({ font, typography: { detailRow: { fontFamily: family } }, data: [{ a: 'ไทย' }] });

    expect(table('Sarabun')).not.toThrow();
    expect(table('helvetica')).toThrow(/Thai text/);
  });

  it('เครื่องหมายลบของ locale ที่ใช้ตัวพิเศษ พิมพ์เป็นขีดธรรมดา', () => {
    const numberFormat = { locale: 'sv-SE', fractionDigits: 1 };

    expect(printed(createKapomReport({ document, data: [{ v: -1.5 }], columns: [{ key: 'v', header: 'V', numberFormat }] }))).toContain('-1,5');
  });
});

describe('ตัวเลขถูกหักกลาง', () => {
  const wide = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ type: 'computed' as const, header: `M${i + 1}`, compute: () => '1234567.89' }));

  it('คอลัมน์เยอะเกินหน้า → error บอกคอลัมน์และทางแก้', () => {
    const report = () => createKapomReport({ data: [{}], columns: wide(16) });

    expect(report).toThrow(KapomLayoutError);
    expect(report).toThrow(/16 columns need at least.*landscape/s);
    expect(() => createKapomReport({ data: [{ g: 'A' }], group: 'g', columns: wide(16) })).toThrow(/column 'M1'.*cut in two.*landscape/s);
    expect(() => createKapomReport({ data: [{}], columns: wide(7) })).not.toThrow();
  });

  it.each([['ธรรมดา', {}], ['กลุ่ม', { group: 'g' as const }]])('ตาราง%s: ที่ไม่พอให้ข้อความหด ตัวเลขอยู่ครบ', (_name, extra) => {
    const texts = printed(
      createKapomReport({
        document,
        data: [{ g: 'A', url: 'x'.repeat(200), note: 'some words that wrap '.repeat(5) }],
        columns: [{ key: 'url', header: 'URL' }, { key: 'note', header: 'Note' }, ...wide(6)],
        ...extra,
      }),
    );

    expect(texts.filter((text) => text === '1,234,567.89')).toHaveLength(6);
  });

  it('ตัวเลขหลายตัวที่เว้นวรรคกัน ขึ้นบรรทัดใหม่ตรงช่องว่างได้', () => {
    const report = () => createKapomReport({ data: [{ a: '1,000.00 2,000.00 3,000.00', b: 'x' }], columns: [{ key: 'a', header: 'A', width: 25 }, { key: 'b', header: 'B' }] });

    expect(report).not.toThrow();
  });

  // แถวตัวเล็ก ยอดยกไปตัวใหญ่ และหมายเหตุยาวจนคอลัมน์ยอดสะสมไม่มีที่เหลือ
  const carried = (width?: number) => () =>
    createKapomReport({
      data: Array.from({ length: 60 }, () => ({ g: 'A', note: 'long text '.repeat(40), v: '99999.99' })),
      group: 'g',
      carryForward: true,
      typography: { detailRow: { fontSize: 6 }, groupFooter: { fontSize: 14 } },
      columns: [
        { key: 'note', header: 'Note' },
        { key: 'v', header: 'V', numberFormat: money, aggregate: 'count' },
        { type: 'runningTotal', header: 'R', valueOf: (row) => row.v, ...(width === undefined ? {} : { width }) },
      ],
    });

  it('ยอดยกไปในตารางกลุ่มนับตอนคิดความกว้างด้วย', () => {
    expect(carried()).not.toThrow();
  });

  it('ยอดยกไปที่ถูกหักในคอลัมน์ที่ผู้ใช้ล็อกความกว้าง → error', () => {
    expect(carried(18)).toThrow(/column 'R'.*cut in two/s);
  });
});

describe('ตัวเลือกที่ไม่มีใครอ่าน → เตือน', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const messages = () => warn.mock.calls.map(([message]) => String(message));
  afterEach(() => warn.mockClear());

  // ตัวเลือกผิดมาจาก JavaScript ธรรมดา ที่ไม่มี type คอยห้าม
  const js = (config: unknown) => createKapomReport(config as Parameters<typeof createKapomReport>[0]);

  it('บอกที่ที่ถูกต้องของตัวเลือกที่ใส่ผิดที่ และเดาคำที่สะกดผิด', () => {
    js({
      data: [{ a: 1 }],
      compress: false,
      sumaryLabel: 'x',
      typography: { detailRow: { fontsize: 8 } },
      columns: [{ key: 'a', header: 'A', cellStyle: { fontFamily: 'x' }, numberFormat: { digits: 2 } }],
    });

    expect(messages()).toEqual([
      expect.stringMatching(/'fontsize'.*typography\.detailRow.*did you mean 'fontSize'/),
      expect.stringMatching(/'compress'.*the report.*document/),
      expect.stringMatching(/'sumaryLabel'.*did you mean 'summaryLabel'/),
      expect.stringMatching(/'fontFamily'.*column 'A' cellStyle.*typography/),
      expect.stringMatching(/'digits'.*column 'A' numberFormat/),
    ]);
  });

  it('เตือนข้อความเดิมครั้งเดียว และครอบคลุมบล็อกกับ builder', () => {
    const blocks = { title: 'T', blocks: [{ type: 'text', content: 'x', colour: 'red' }] };
    js(blocks);
    js(blocks);
    reportBuilder<{ a: number }>().table({ data: [{ a: 1 }], ...{ zebra: true } }).build();

    expect(messages()).toEqual([
      expect.stringMatching(/'title'.*made of `blocks`/),
      expect.stringMatching(/'colour'.*a text block/),
      expect.stringMatching(/'zebra'.*\.table\(\)/),
    ]);
  });

  it('config ที่ถูกต้องและค่า undefined ไม่เตือน', () => {
    js({ data: [{ a: 1 }], title: undefined, extra: undefined, style: { zebra: { even: [1, 2, 3] } }, columns: [{ key: 'a', header: 'A', aggregate: 'sum' }] });

    expect(messages()).toEqual([]);
  });
});

describe('แปลงฟอนต์เป็น base64', () => {
  const encoded = (data: Uint8Array): unknown => {
    const doc = new jsPDF();
    const add = vi.spyOn(doc, 'addFileToVFS');
    registerFonts(doc, { fonts: [{ family: 'S', data }] });

    return add.mock.calls[0]?.[1];
  };

  it('ทุกวิธีให้ผลเดียวกัน รวมถึง array ที่เป็นส่วนหนึ่งของ buffer ใหญ่', () => {
    const expected = Buffer.from(sarabun).toString('base64');
    const padded = new Uint8Array(sarabun.length + 10);
    padded.set(sarabun, 7);

    expect(encoded(sarabun)).toBe(expected);
    expect(encoded(padded.subarray(7, 7 + sarabun.length))).toBe(expected);

    vi.stubGlobal('Buffer', undefined);
    try {
      expect(encoded(sarabun) === expected).toBe(true);
      expect(encoded(Object.assign(sarabun.slice(), { toBase64: undefined })) === expected).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

