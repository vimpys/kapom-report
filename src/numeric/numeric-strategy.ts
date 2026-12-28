import { exactDifference, exactProduct, exactQuotient, exactSum, EXACT_DOUBLE_DIGITS } from './exact-decimal';

/**
 * The value type accepted by the calculation system — a number or a string (from a DB's
 * DECIMAL column). mysql2/pg return DECIMAL as a string to preserve precision → accepted as-is, never converted to number.
 */
export type Decimalish = number | string;

/**
 * The boundary for all arithmetic in Kapom Report.
 * Never write `a + b` directly in aggregate/computed/runningTotal — it must go through this strategy.
 * The default is nativeNumeric; bring your own to do the arithmetic some other way.
 */
export interface NumericStrategy {
  add(a: Decimalish, b: Decimalish): Decimalish;
  subtract(a: Decimalish, b: Decimalish): Decimalish;
  multiply(a: Decimalish, b: Decimalish): Decimalish;
  divide(a: Decimalish, b: Decimalish): Decimalish;
  sum(values: readonly Decimalish[]): Decimalish;
  /** converts to a number, for jsPDF/Intl.NumberFormat at the very last point */
  toNumber(value: Decimalish): number;
}

const toNum = (value: Decimalish): number =>
  typeof value === 'number' ? value : Number(value);

/** a decimal string with more digits than a double holds */
const isLong = (value: Decimalish): boolean => typeof value === 'string' && value.length > EXACT_DOUBLE_DIGITS;

/**
 * Adds, subtracts and multiplies decimals exactly, at any length. Results are plain numbers, except
 * for one with more digits than a number can hold, which is a decimal string. Values that aren't
 * decimal numbers (NaN, Infinity) follow JavaScript's own arithmetic.
 */
export const nativeNumeric: NumericStrategy = {
  add: (a, b) => exactSum([a, b]) ?? toNum(a) + toNum(b),
  subtract: (a, b) => exactDifference(a, b) ?? toNum(a) - toNum(b),
  multiply: (a, b) => exactProduct(a, b) ?? toNum(a) * toNum(b),
  divide: (a, b) => (isLong(a) || isLong(b) ? exactQuotient(a, b) : undefined) ?? toNum(a) / toNum(b),
  sum: (values) => exactSum(values) ?? values.reduce<number>((acc, v) => acc + toNum(v), 0),
  toNumber: toNum,
} as const;
