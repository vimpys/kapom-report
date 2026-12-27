import { BigNumber } from 'bignumber.js';
import { describe, expect, it } from 'vitest';
import { formatNumber, roundDecimal } from '../../src/format/number-format';
import { bignumberNumeric } from '../../src/numeric/bignumber';
import { nativeNumeric } from '../../src/numeric/numeric-strategy';
import { resolveTableContent } from '../../src/table/column-resolver';
import { computeAggregate } from '../../src/table/aggregate';

describe('bignumberNumeric', () => {
  it('ทุก method คืน string — ถ้าคืน number ความแม่นหายทันที', () => {
    const n = bignumberNumeric;

    expect([n.add(0.1, 0.2), n.subtract('0.3', 0.1), n.multiply(3, '1.115'), n.divide(1, 4), n.sum([0.1, 0.2, '0.3'])]).toEqual([
      '0.3', '0.2', '3.345', '0.25', '0.6',
    ]);
    expect(n.sum([])).toBe('0');
  });

  it('ไม่ออกเป็นรูป exponent ทั้งใหญ่และเล็ก', () => {
    expect(bignumberNumeric.multiply('1e20', '1e20')).toBe(`1${'0'.repeat(40)}`);
    expect(bignumberNumeric.divide(1, '1e10')).toBe('0.0000000001');
  });

  it('ยอดรวมเกิน 2^53 ถูกทุกหลัก จนถึงตัวที่พิมพ์', () => {
    const { foot, body } = resolveTableContent(
      {
        type: 'table',
        columns: [
          { type: 'data', key: 'v', header: 'V', numberFormat: {}, aggregate: 'sum' },
          { type: 'runningTotal', header: 'R', valueOf: (row: { v: string }) => row.v },
        ],
        data: [{ v: '9007199254740993.11' }, { v: '0.01' }],
      },
      bignumberNumeric,
    );

    expect(foot?.[0]).toBe('9,007,199,254,740,993.12');
    expect(body[1]?.[1]).toBe('9,007,199,254,740,993.12');
  });

  it('min/max แยกค่าที่ต่างกันเกินความละเอียดของ double ได้', () => {
    const values = ['9007199254740993', '9007199254740992'];

    expect(computeAggregate('max', values, bignumberNumeric)).toBe('9007199254740993');
    expect(computeAggregate('min', values, bignumberNumeric)).toBe('9007199254740992');
  });

  it('ค่ากึ่งกลางปัดเหมือน nativeNumeric', () => {
    for (const value of [0.5, 1.5, 2.5, 3.5, -0.5, -2.5, 1.005]) {
      expect(formatNumber(value, bignumberNumeric)).toBe(formatNumber(value, nativeNumeric));
      expect(roundDecimal(value, 0, bignumberNumeric)).toBe(roundDecimal(value, 0, nativeNumeric));
    }
  });

  it('ไม่ถูกกระทบจาก BigNumber.config() ของแอป', () => {
    BigNumber.config({ DECIMAL_PLACES: 0 });
    try {
      expect(bignumberNumeric.divide(1, 4)).toBe('0.25');
    } finally {
      BigNumber.config({ DECIMAL_PLACES: 20 });
    }
  });
});
