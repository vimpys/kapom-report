import { describe, expect, it } from 'vitest';
import { createKapomReport } from '../../src/index';
import type { KapomReportInput, TableNode } from '../../src/index';
import { pageTexts } from '../helpers/page-texts';

/** บั๊กที่เจอตอนรีวิวหลัง 0.7 — ทุกข้อเคยทำให้ข้อมูลหาย เลขผิด หรือหน้าตาเพี้ยน โดยไม่มี error */

const docOf = <T>(config: KapomReportInput<T>) => createKapomReport({ ...config, document: { compress: false } }).doc;
const pagesOf = <T>(config: KapomReportInput<T>): string[][] => pageTexts(docOf(config)).map((page) => page.map((item) => item.text));
const textsOf = <T>(config: KapomReportInput<T>): string[] => pagesOf(config).flat();

interface Detail { name: string; value: number; kind: string }
const details: Detail[] = [
  { name: 'd1', value: 5, kind: 'K1' },
  { name: 'd2', value: 7, kind: 'K2' },
];

const withDetail = (detail: Partial<TableNode<Detail>>): string[] =>
  textsOf({
    data: [{ id: 'm1' }],
    columns: [{ key: 'id', header: 'ID' }],
    nested: () =>
      ({
        type: 'table',
        data: details,
        columns: [{ key: 'name', header: 'Name' }, { key: 'value', header: 'Value', aggregate: 'sum' }],
        ...detail,
      }) satisfies TableNode<Detail> as unknown as TableNode<unknown>,
  });

describe('ตารางย่อยแบบ stacked (ค่าเริ่มต้น) ไม่ทิ้งส่วนใดของตารางย่อย', () => {
  it('ยอดรวม', () => {
    expect(withDetail({})).toEqual(['ID', 'm1', 'Name', 'Value', 'd1', '5', 'd2', '7', 'Total', '12']);
  });

  it('กลุ่มและยอดย่อย', () => {
    const texts = withDetail({ group: { by: 'kind' } });
    for (const text of ['K1', 'Total K1', 'K2', 'Total K2', 'Total', '12']) expect(texts).toContain(text);
  });

  it('ตารางชั้นหลาน', () => {
    const grandchild: TableNode<{ z: string }> = { type: 'table', data: [{ z: 'deep' }], columns: [{ key: 'z', header: 'Z' }] };

    expect(withDetail({ nested: () => grandchild as unknown as TableNode<unknown> }).filter((text) => text === 'deep')).toHaveLength(2);
  });

  it('หัวตารางหลายชั้น', () => {
    expect(withDetail({ columns: [{ type: 'group', header: 'Super', columns: [{ key: 'name', header: 'Name' }] }] })).toContain('Super');
  });

  it('ข้อความเมื่อไม่มีข้อมูล', () => {
    expect(withDetail({ data: [] })).toEqual(['ID', 'm1', 'Name', 'Value', 'No data']);
  });

  it('cellStyle ของคอลัมน์', () => {
    const doc = docOf({
      data: [{ id: 'm1' }],
      columns: [{ key: 'id', header: 'ID' }],
      nested: () =>
        ({
          type: 'table',
          data: details,
          columns: [{ key: 'name', header: 'Name', cellStyle: { fontSize: 6.5 } }],
        }) satisfies TableNode<Detail> as unknown as TableNode<unknown>,
    });

    expect((doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n')).toMatch(/\/F\d+ 6\.5 Tf/);
  });

  it('สีตามเงื่อนไข', () => {
    const doc = docOf({
      data: [{ id: 'm1' }],
      columns: [{ key: 'id', header: 'ID' }],
      nested: () =>
        ({
          type: 'table',
          data: details,
          columns: [{ key: 'value', header: 'V', conditionalStyle: (row) => (row.value > 5 ? { fillColor: [1, 2, 3] } : undefined) }],
        }) satisfies TableNode<Detail> as unknown as TableNode<unknown>,
    });
    const page = (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n') ?? '';

    expect(page).toMatch(/^0\.\d* 0\.01 0\.01 rg$/m);
  });
});

describe('เลขแถวแบบ per-page', () => {
  const numbered = { type: 'rowNumber', header: '#', mode: 'per-page' } as const;

  it('หลายกลุ่มในหน้าเดียวกันนับต่อกัน และเริ่มใหม่เมื่อขึ้นหน้าจริง', () => {
    const data = Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, g: i < 10 ? 'A' : i < 45 ? 'B' : 'C' }));
    for (const page of pagesOf({ data, group: 'g', columns: [numbered, { key: 'id', header: 'ID' }] })) {
      const numbers = page.filter((text) => /^\d+$/.test(text)).map(Number);
      expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    }
  });

  it('แถวที่ถูกหน้าตัดกลางไม่ถูกนับสองครั้ง', () => {
    const data = Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, text: 'a\nb\nc' }));
    const texts = textsOf({ data, columns: [numbered, { key: 'id', header: 'ID' }, { key: 'text', header: 'T' }] });

    expect(texts.filter((text) => /^\d+$/.test(text))).toHaveLength(40);
  });
});

describe('ตัวเลข', () => {
  const cell = (value: number, numberFormat: object): string | undefined =>
    textsOf({ data: [{ value }], columns: [{ key: 'value', header: 'V', numberFormat }] })[1];

  it('ตั้งทศนิยมแค่ด้านเดียวได้', () => {
    expect(cell(1234.5, { maximumFractionDigits: 0 })).toBe('1,235');
    expect(cell(1.5, { minimumFractionDigits: 3 })).toBe('1.500');
  });

  it('ค่าติดลบที่ปัดเป็นศูนย์ไม่มีเครื่องหมายลบ', () => {
    expect(cell(-0.004, {})).toBe('0.00');
    expect(cell(-0.005, {})).toBe('-0.01');
  });

  it('custom aggregate ที่ไม่คืนค่า → ช่องว่าง ไม่ใช่คำว่า undefined', () => {
    const aggregate = (() => undefined) as unknown as () => number;

    expect(textsOf({ data: [{ a: 'x', b: 1 }], columns: [{ key: 'a', header: 'A' }, { key: 'b', header: 'B', aggregate }] })).not.toContain('undefined');
  });

  it('by ที่เป็นฟังก์ชันคืน null → กลุ่ม (unspecified) เหมือนระบุด้วยชื่อ key', () => {
    const data: { a: string; g: string | null }[] = [{ a: 'x', g: null }];

    expect(textsOf({ data, group: { by: (row) => row.g as string }, columns: [{ key: 'a', header: 'A' }] })).toContain('(unspecified)');
  });
});

describe('การแสดงผล', () => {
  it('หัวคอลัมน์อยู่กลาง และ headerAlign เปลี่ยนได้', () => {
    const xOf = (text: string, headerAlign?: 'left' | 'right'): number => {
      const doc = docOf({
        data: [{ n: 5 }],
        columns: [{ key: 'n', header: '8', align: 'right', ...(headerAlign ? { headerAlign } : {}) }],
        typography: { columnHeader: { fontStyle: 'normal' } },
      });
      const page = (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n') ?? '';

      return Number(new RegExp(`([\\d.]+) [\\d.]+ Td\\n\\(${text}\\) Tj`).exec(page)?.[1]);
    };

    // เลขหนึ่งหลักกว้างเท่ากัน ชิดขวาเหมือนกันจึงเริ่มที่จุดเดียวกัน
    expect(xOf('8', 'right')).toBeCloseTo(xOf('5'), 5);
    expect(xOf('8')).toBeCloseTo((xOf('8', 'left') + xOf('8', 'right')) / 2, 5);
  });

  it('fontFamily ของบล็อกหนึ่งไม่ติดไปบล็อกถัดไป ตาราง หรือเลขหน้า', () => {
    const table: TableNode<{ a: string }> = { type: 'table', data: [{ a: 'cell' }], columns: [{ key: 'a', header: 'H' }] };
    const plain = docOf({ pageNumber: true, blocks: ['x', 'after', table as unknown as TableNode<unknown>] });
    const styled = docOf({
      pageNumber: true,
      blocks: [{ type: 'text', content: 'x', style: { fontFamily: 'courier' } }, 'after', table as unknown as TableNode<unknown>],
    });
    const fontsOf = (doc: typeof plain): string[] =>
      (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n').match(/\/F\d+ [\d.]+ Tf/g) ?? [];

    expect(fontsOf(styled).slice(1)).toEqual(fontsOf(plain).slice(1));
    expect(fontsOf(styled)[0]).not.toBe(fontsOf(plain)[0]);
  });

  it('ความกว้างคอลัมน์ของตารางกลุ่มไม่ขึ้นกับบล็อกก่อนหน้า และรหัสสั้นไม่ถูกตัด', () => {
    const data = Array.from({ length: 70 }, (_, i) => ({
      id: `INV-${1000 + i}`,
      note: 'A longer note that wraps on to several lines so that the row is taller, and then some more of it',
      group: 'North',
      amount: 1234.5,
    }));
    const columns = [
      { type: 'rowNumber', header: '#' },
      { key: 'id', header: 'Invoice' },
      { key: 'note', header: 'Note' },
      { key: 'amount', header: 'Amount', numberFormat: {}, aggregate: 'sum' },
    ] as const;

    expect(textsOf({ title: 'Ledger', data, group: 'group', columns })).toEqual(expect.arrayContaining(data.map((row) => row.id)));
  });

  it('keyValue: ค่าที่ยาวเกินคอลัมน์ขึ้นบรรทัดใหม่ ไม่หายไปนอกหน้า และแถวถัดไปไม่ทับ', () => {
    const value = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const texts = pageTexts(docOf({ blocks: [{ type: 'keyValue', rows: [['Address', value], ['Next', 'n']] }, 'after'] })).flat();
    const next = texts.findIndex((item) => item.text === 'Next');
    const lines = texts.slice(1, next).filter((item) => item.text !== '');

    expect(lines.length).toBeGreaterThan(2);
    expect(lines.map((item) => item.text).join(' ')).toBe(value);
    expect(texts[next]?.y).toBeGreaterThan(lines.at(-1)?.y ?? 0);
    expect(texts.at(-1)?.y).toBeGreaterThan(texts[next]?.y ?? 0);
  });

  it('วัดข้อความหนาด้วยฟอนต์หนา: ความสูงที่วัดเท่ากับที่วาด', () => {
    const doc = docOf({
      blocks: ['x', { type: 'box', borderColor: [0, 0, 0], children: [{ type: 'text', content: 'wide words meaning nothing '.repeat(55), style: { fontStyle: 'bold' } }] }],
    });
    const page = (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n') ?? '';
    const [, height] = / ([\d.-]+) re$/m.exec(page) ?? [];
    const drawn = pageTexts(doc).flat().length - 1;
    const lineHeight = (10 * doc.getLineHeightFactor()) / doc.internal.scaleFactor;

    expect(Math.abs(Number(height)) / doc.internal.scaleFactor).toBeCloseTo(drawn * lineHeight + 4, 1);
  });
});
