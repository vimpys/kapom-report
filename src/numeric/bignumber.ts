import { BigNumber } from 'bignumber.js';
import type { Decimalish, NumericStrategy } from './numeric-strategy';

// a private copy, so neither this nor the app's own BigNumber.config() can affect the other
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 30, ROUNDING_MODE: BigNumber.ROUND_HALF_UP });

/** results leave as plain decimal strings: a `number` here would drop the digits this exists to keep */
const toText = (value: BigNumber): string => value.toFixed();

/**
 * Exact decimal arithmetic for totals, backed by bignumber.js (an optional peer dependency —
 * install it to use this). `createKapomReport({ columns, data, numeric: bignumberNumeric })`
 */
export const bignumberNumeric: NumericStrategy = {
  add: (a, b) => toText(new Decimal(a).plus(b)),
  subtract: (a, b) => toText(new Decimal(a).minus(b)),
  multiply: (a, b) => toText(new Decimal(a).times(b)),
  divide: (a, b) => toText(new Decimal(a).div(b)),
  sum: (values) => toText(values.reduce<BigNumber>((total, value) => total.plus(value), new Decimal(0))),
  toNumber: (value: Decimalish) => Number(value),
};
