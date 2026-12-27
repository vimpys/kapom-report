import { describe, expect, it } from 'vitest';
import { createKapomReport } from '../../src/index';
import { nativeNumeric } from '../../src/numeric/numeric-strategy';
import { splitGroups } from '../../src/table/group-resolver';
import { resolveTableContent } from '../../src/table/column-resolver';
import type { Decimalish } from '../../src/numeric/numeric-strategy';
import type { ReportColumn } from '../../src/types/column';

interface Row {
  v: Decimalish | null | undefined;
}

const rows = (...values: Row['v'][]): Row[] => values.map((v) => ({ v }));
const resolve = (column: ReportColumn<Row>, data: Row[]) =>
  resolveTableContent<Row>({ type: 'table', columns: [column], data }, nativeNumeric);
const V = { key: 'v', header: 'V' } as const;

describe('ตัวเลขที่ไม่มีค่า (null/undefined)', () => {
  it.each([
    ['sum', '3.00'],
    ['avg', '1.50'],
    ['min', '1.00'],
    ['max', '2.00'],
    ['count', '4'], // นับแถว ไม่ได้นับค่า — เหมือนเดิม
  ] as const)('%s ข้ามช่องว่าง และช่องพิมพ์ว่าง', (aggregate, total) => {
    const { body, foot } = resolve({ ...V, numberFormat: {}, aggregate }, rows(1, null, 2, undefined));

    expect(body).toEqual([['1.00'], [''], ['2.00'], ['']]);
    expect(foot).toEqual([total]);
  });

  it('ว่างทุกแถว: sum เป็น 0 ส่วน avg/min/max ไม่มีคำตอบ', () => {
    const totalOf = (aggregate: 'sum' | 'avg' | 'min' | 'max') => resolve({ ...V, aggregate }, rows(null, null)).foot;

    expect(totalOf('sum')).toEqual(['0']);
    for (const aggregate of ['avg', 'min', 'max'] as const) expect(totalOf(aggregate)).toEqual(['']);
  });

  it('computed ที่คืน null เว้นว่างและไม่เข้ายอดรวม', () => {
    const { body, foot } = resolve(
      { type: 'computed', header: 'C', compute: (row) => (row.v === null ? null : Number(row.v) * 2), aggregate: 'avg' },
      rows(1, null, 3),
    );

    expect(body).toEqual([['2.00'], [''], ['6.00']]);
    expect(foot).toEqual(['4.00']);
  });

  it('runningTotal: แถวที่ไม่มีค่ายังแสดงยอดสะสมเดิม', () => {
    expect(resolve({ type: 'runningTotal', header: 'R', valueOf: (row) => row.v }, rows(1, null, 2)).body).toEqual([
      ['1.00'],
      ['1.00'],
      ['3.00'],
    ]);
  });

  it('formatter/cellRenderer ยังได้รับ null ไปจัดการเอง', () => {
    expect(resolve({ ...V, formatter: (value) => (value === null ? '-' : 'x') }, rows(null)).body).toEqual([['-']]);
  });

  it.each(['N/A', '', '1,234.00'])('ข้อความ %j ยัง throw เหมือนเดิม', (bad) => {
    expect(() => resolve({ ...V, aggregate: 'sum' }, rows(1, bad))).toThrow(/column 'V' row 2/);
  });

  it("blankNumbers: 'error' → throw พร้อมชื่อคอลัมน์และแถว", () => {
    const build = (column: ReportColumn<Row>, data: Row[]) => () =>
      createKapomReport<Row>({ columns: [column], data, blankNumbers: 'error' });

    expect(build({ ...V, aggregate: 'sum' }, rows(1, null))).toThrow(/column 'V' row 2: the number is missing \(null\)/);
    expect(build({ ...V, numberFormat: {} }, rows(undefined))).toThrow(/row 1/);
    expect(build({ type: 'runningTotal', header: 'R', valueOf: (row) => row.v }, rows(null))).toThrow(/'R' row 1/);
    expect(build(V, rows(null))).not.toThrow(); // ไม่ได้ประกาศว่าเป็นตัวเลข
    expect(build({ ...V, aggregate: 'count' }, rows(null))).not.toThrow();
  });
});

describe('Date ในตาราง', () => {
  const at = (hour: number, day = 28) => new Date(2026, 11, day, hour);
  const cell = (value: unknown) =>
    resolveTableContent({ type: 'table', columns: [{ key: 'd', header: 'D' }], data: [{ d: value }] }, nativeNumeric).body[0]?.[0];

  it('พิมพ์เป็น YYYY-MM-DD ตามเวลาเครื่อง', () => {
    expect(cell(at(0))).toBe('2026-12-28');
    expect(cell(at(23))).toBe('2026-12-28');
  });

  it('Date ที่ parse ไม่ผ่าน → throw บอกคอลัมน์และแถว', () => {
    expect(() => cell(new Date('x'))).toThrow(/column 'D' row 1: invalid Date/);
  });

  it('จัดกลุ่มตามวันที่พิมพ์ ไม่ใช่ตามเวลา', () => {
    const groups = splitGroups([{ d: at(1) }, { d: at(9) }, { d: at(1, 29) }], { by: 'd' });

    expect(groups.map((group) => [group.key, group.rows.length])).toEqual([['2026-12-28', 2], ['2026-12-29', 1]]);
  });

  it('array ของ object → throw แทนการพิมพ์ [object Object],[object Object]', () => {
    expect(() => cell([{ a: 1 }, { a: 2 }])).toThrow(/a plain object has no text form/);
    expect(cell(['a', 'b'])).toBe('a,b');
  });
});
