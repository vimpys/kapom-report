import { describe, expect, it } from 'vitest';
import { formatNumber, roundDecimal } from '../../src/format/number-format';
import { nativeNumeric } from '../../src/numeric/numeric-strategy';
import { buildGroupTree } from '../../src/table/group-tree';
import { createSegmentState, resolveAggregateRow, resolveTableContent } from '../../src/table/column-resolver';
import type { Decimalish } from '../../src/numeric/numeric-strategy';
import type { DataColumn, ReportColumn } from '../../src/types/column';
import type { NumberFormat } from '../../src/types/primitives';

interface Row {
  v: Decimalish;
  g?: string;
  t?: string;
}

const rowsOf = (...values: Decimalish[]): Row[] => values.map((v) => ({ v }));
const totalOf = (data: Row[], column: Partial<DataColumn<Row>> = {}): string | undefined =>
  resolveTableContent<Row>(
    { type: 'table', data, columns: [{ type: 'data', key: 'v', header: 'V', aggregate: 'sum', ...column }] },
    nativeNumeric,
  ).foot?.[0];

/** บวกตัวเลขที่พิมพ์แบบเครื่องคิดเลข (จำนวนเต็มของหน่วยเล็กสุด ไม่ผ่าน float) */
const toUnits = (printed: string): bigint => BigInt(printed.replace(/[,.]/g, ''));
const addUp = (printed: string[]): bigint => printed.reduce((sum, text) => sum + toUnits(text), 0n);

/** สุ่มแบบกำหนด seed — รันกี่ครั้งก็ได้ชุดเดิม */
function randomValues(count: number, seed = 1): number[] {
  let state = seed;

  return Array.from({ length: count }, () => {
    state = (state * 48271) % 2147483647;

    return (state % 2000000) / 1000 - 700; // 3 ตำแหน่ง มีติดลบ → ลงครึ่งพอดีบ่อย
  });
}

describe('roundDecimal — จุดปัดเลขจุดเดียว', () => {
  it.each([
    [0.5, '1'],
    [1.5, '2'],
    [2.5, '3'],
    [3.5, '4'],
    [-0.5, '-1'],
    [-2.5, '-3'],
    [2.4999, '2'],
  ])('ปัดครึ่งออกจากศูนย์: %s → %s', (value, expected) => {
    expect(roundDecimal(value, 0, nativeNumeric)).toBe(expected);
    expect(roundDecimal(String(value), 0, nativeNumeric)).toBe(expected);
  });

  it('float noise ไม่ทำให้ปัดผิดข้าง', () => {
    expect(roundDecimal(3 * 1.115, 2, nativeNumeric)).toBe('3.35');
    expect(roundDecimal(1.005, 2, nativeNumeric)).toBe('1.01');
  });

  it('ทศนิยมไม่พอเติมศูนย์ / รูปแบบที่ DB คืนมา', () => {
    expect(['.5', '5.', ' 5 ', '+5', '1e3', '0.004'].map((v) => roundDecimal(v, 2, nativeNumeric))).toEqual([
      '0.50', '5.00', '5.00', '5.00', '1000.00', '0.00',
    ]);
  });

  it('เลขใหญ่กว่าที่ double เก็บได้ไม่เพี้ยน ทั้งตอนปัดและตอนพิมพ์', () => {
    expect(formatNumber('9007199254740993.11', nativeNumeric)).toBe('9,007,199,254,740,993.11');
    expect(roundDecimal(1e21, 2, nativeNumeric)).toBe('1000000000000000000000.00');
  });

  it('ปัดแล้วพิมพ์ = Intl ปัดเอง (เมื่อตัด float noise ออกแล้ว)', () => {
    const intl = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    for (const value of randomValues(2000)) {
      expect(formatNumber(value, nativeNumeric)).toBe(intl.format(Number(value.toFixed(8))));
    }
  });
});

describe('ยอดรวม = ผลบวกของแถวที่พิมพ์', () => {
  it('เคสที่เคยไม่ตรง', () => {
    expect(totalOf(rowsOf(0.7455, 0.7455, 0.7455), { numberFormat: {} })).toBe('2.25');
    expect(totalOf(rowsOf(1.005, 1.005), { numberFormat: {} })).toBe('2.02');
  });

  it.each<[string, NumberFormat]>([
    ['2 ตำแหน่ง', {}],
    ['0 ตำแหน่ง', { fractionDigits: 0 }],
    ['1 ตำแหน่ง', { fractionDigits: 1 }],
  ])('ทุกชั้นของกลุ่ม + ยอดรวมใหญ่ + running total (%s)', (_, numberFormat) => {
    const data = randomValues(3000).map((v, i): Row => ({ v, g: `g${i % 7}`, t: `t${i % 3}` }));
    const columns: ReportColumn<Row>[] = [
      { type: 'data', key: 'v', header: 'data', numberFormat, aggregate: 'sum' },
      { type: 'computed', header: 'computed', compute: (row) => Number(row.v) * 1.07, numberFormat, aggregate: 'sum' },
      { type: 'runningTotal', header: 'running', valueOf: (row) => row.v, numberFormat },
    ];
    const resolver = { by: (row: Row) => row.g ?? '', subGroup: { by: (row: Row) => row.t ?? '' } };
    const tree = buildGroupTree(columns, data, resolver, nativeNumeric, createSegmentState(columns.length));
    const grand = resolveAggregateRow(columns, data, nativeNumeric, 'Total') ?? [];

    for (const col of [0, 1]) {
      for (const group of tree) {
        const subtotals = (group.children ?? []).map((child) => {
          expect(addUp((child.body ?? []).map((row) => row[col] ?? ''))).toBe(toUnits(child.foot?.[col] ?? ''));

          return child.foot?.[col] ?? '';
        });

        expect(addUp(subtotals)).toBe(toUnits(group.foot?.[col] ?? ''));
      }

      expect(addUp(tree.map((group) => group.foot?.[col] ?? ''))).toBe(toUnits(grand[col] ?? ''));
    }

    expect(tree.at(-1)?.children?.at(-1)?.body?.at(-1)?.[2]).toBe(grand[0]);
  });

  it('avg = ผลรวมที่พิมพ์ ÷ จำนวนแถว', () => {
    expect(totalOf(rowsOf(1.005, 1.005), { numberFormat: {}, aggregate: 'avg' })).toBe('1.01');
  });

  it('formatter: ไม่รู้ว่าพิมพ์อะไร จึงรวมค่าดิบ', () => {
    expect(totalOf(rowsOf(0.745, 0.745, 0.745), { numberFormat: {}, formatter: () => '~' })).toBe('2.24');
  });
});

describe('คอลัมน์ที่ไม่ตั้ง numberFormat — ทศนิยมของยอดรวมตามแถว', () => {
  it.each<[string, Decimalish[], string]>([
    ['จำนวนเต็ม', [1000, 234], '1,234'],
    ['ทศนิยมเป็นข้อความจาก DB คงจำนวนตำแหน่ง', ['10.50', '20.50'], '31.00'],
    ['ทศนิยมที่เคยหาย', ['10.50', '20.25'], '30.75'],
    ['ตัวเลข JS ไม่มีศูนย์ท้าย', [10.5, 20.5], '31'],
    ['ตำแหน่งไม่เท่ากันใช้มากสุด', [1.5, 2.125], '3.625'],
    ['float noise ไม่ลามไปยอดรวม', [0.1 + 0.2, 1], '1.3'],
    ['เลขเล็กมากแบบ exponent', [1e-7, 1e-7], '0.0000002'],
    ['ไม่มีแถว', [], '0'],
  ])('%s', (_, values, expected) => {
    expect(totalOf(rowsOf(...values))).toBe(expected);
  });

  it('avg และ custom aggregate มีทศนิยมได้แม้แถวเป็นจำนวนเต็ม', () => {
    expect(totalOf(rowsOf(1, 2), { aggregate: 'avg' })).toBe('1.5');
    expect(totalOf(rowsOf(1, 1, 2), { aggregate: 'avg' })).toBe('1.33');
    expect(totalOf(rowsOf(2, 2), { aggregate: 'avg' })).toBe('2');
    expect(totalOf(rowsOf(1, 2), { aggregate: () => 21.7 })).toBe('21.7');
  });
});
