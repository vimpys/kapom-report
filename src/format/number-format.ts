import { EXACT_DOUBLE_DIGITS } from '../numeric/exact-decimal';
import type { Decimalish, NumericStrategy } from '../numeric/numeric-strategy';
import type { NumberFormat } from '../types/primitives';

/** default per decision: th-TH, 2 decimal places — overridable at the report → column level */
export const DEFAULT_NUMBER_FORMAT: Required<Omit<NumberFormat, 'fractionDigits'>> = {
  locale: 'th-TH',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

interface ResolvedNumberFormat {
  locale: string;
  minimumFractionDigits: number;
  maximumFractionDigits: number;
}

function resolveNumberFormat(format?: NumberFormat): ResolvedNumberFormat {
  const min = format?.minimumFractionDigits ?? format?.fractionDigits;
  const max = format?.maximumFractionDigits ?? format?.fractionDigits;

  // with only one end set, the default for the other gives way: `maximumFractionDigits: 0` means 0, not "2 to 0"
  return {
    locale: format?.locale ?? DEFAULT_NUMBER_FORMAT.locale,
    minimumFractionDigits: min ?? Math.min(DEFAULT_NUMBER_FORMAT.minimumFractionDigits, max ?? Infinity),
    maximumFractionDigits: max ?? Math.max(DEFAULT_NUMBER_FORMAT.maximumFractionDigits, min ?? 0),
  };
}

/** Intl.NumberFormat is expensive to construct — cached per config, since a 100+ page report formats hundreds of thousands of times */
const formatterCache = new Map<string, Intl.NumberFormat>();

function formatterFor(resolved: ResolvedNumberFormat): Intl.NumberFormat {
  const key = `${resolved.locale}|${resolved.minimumFractionDigits}|${resolved.maximumFractionDigits}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(resolved.locale, {
      minimumFractionDigits: resolved.minimumFractionDigits,
      maximumFractionDigits: resolved.maximumFractionDigits,
    });
    formatterCache.set(key, formatter);
  }

  return formatter;
}

export function getNumberFormatter(format?: NumberFormat): Intl.NumberFormat {
  return formatterFor(resolveNumberFormat(format));
}

/** a number written out in full, no exponent — what DB drivers and decimal libraries hand back */
const PLAIN_DECIMAL = /^([+-]?)(\d*)\.?(\d*)$/;

/**
 * How many decimal places past the ones actually shown are kept when snapping off float noise.
 * Six is far more than any rounding decision needs and far less than where a double starts
 * inventing digits, so the snap can only ever move a value that was already wrong.
 */
const FLOAT_NOISE_GUARD_DIGITS = 6;

/** above this, `toFixed` switches to an exponent; every double that large is a whole number */
const TO_FIXED_LIMIT = 1e21;

/**
 * Writes a double out as a plain decimal, without its float noise.
 *
 * Binary floating point lands a hair below the value a person computes by hand: `3 × 1.115` is
 * 3.3449999999999998 rather than 3.345, so it would round to "3.34" while every hand calculation
 * and every spreadsheet says "3.35". Keeping a few more decimal places than will be displayed
 * absorbs that, and cannot touch a digit the caller asked to see.
 *
 * Deliberately by decimal places and not by significant digits: significant digits would eat the
 * *integer* part of a large value — a real amount like 12,345,678,901.23 came back as
 * 12,345,678,901.20 when tried that way, which is far worse than the problem being fixed.
 */
function doubleToDecimal(value: number, fractionDigits: number): string {
  if (Math.abs(value) >= TO_FIXED_LIMIT) return BigInt(value).toString();

  return value.toFixed(Math.min(100, fractionDigits + FLOAT_NOISE_GUARD_DIGITS));
}

/**
 * The one place a value gets rounded — half away from zero, as on an invoice (2.5 → 3, -2.5 → -3).
 * What a cell shows and what a total adds up both come from here, so they can't disagree. Works on
 * decimal digits rather than a double, so a DECIMAL string longer than a double can hold stays exact.
 * Returns a plain decimal string; `value` must be finite.
 */
export function roundDecimal(value: Decimalish, fractionDigits: number, numeric: NumericStrategy): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  const text = PLAIN_DECIMAL.test(trimmed) && trimmed !== ''
    ? trimmed
    : doubleToDecimal(numeric.toNumber(value), fractionDigits);
  const [, sign = '', whole = '', fraction = ''] = PLAIN_DECIMAL.exec(text) ?? [];

  const kept = BigInt(`0${whole}${fraction.slice(0, fractionDigits).padEnd(fractionDigits, '0')}`);
  const roundsUp = fraction.charAt(fractionDigits) >= '5';
  const digits = (roundsUp ? kept + 1n : kept).toString().padStart(fractionDigits + 1, '0');
  const point = digits.length - fractionDigits;
  // -0.004 rounds to 0.00: a minus sign on a zero reads as a mistake
  const minus = sign === '-' && /[1-9]/.test(digits) ? '-' : '';

  return fractionDigits === 0 ? `${minus}${digits}` : `${minus}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/** Intl takes a decimal string as is (ES2023) — only needed where a double would lose digits */
function toIntlInput(decimal: string): number {
  return decimal.length <= EXACT_DOUBLE_DIGITS ? Number(decimal) : (decimal as unknown as number);
}

/** decimal places a value is rounded to under this format */
export function fractionDigitsOf(format?: NumberFormat): number {
  return resolveNumberFormat(format).maximumFractionDigits;
}

/**
 * Display rounding is separate from calculation — it happens only at the final point
 * before display, trimming float artifacts (7.7000...1) on the report page even while still using nativeNumeric
 */
export function formatNumber(
  value: Decimalish,
  numeric: NumericStrategy,
  format?: NumberFormat,
): string {
  const resolved = resolveNumberFormat(format);
  const formatter = formatterFor(resolved);
  const asNumber = numeric.toNumber(value);
  if (!Number.isFinite(asNumber)) return formatter.format(asNumber);

  const text = formatter.format(toIntlInput(roundDecimal(value, resolved.maximumFractionDigits, numeric)));

  // Swedish, Norwegian and a few others use a typographic minus, which jsPDF's built-in fonts can't draw
  return text.replace('\u2212', '-');
}
