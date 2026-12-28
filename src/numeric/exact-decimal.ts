import type { Decimalish } from './numeric-strategy';

/** a decimal number held exactly: `units / 10^scale`, so 12.50 is 1250 at scale 2 */
interface Decimal {
  units: bigint;
  scale: number;
}

/** a number of up to this many digits survives the trip through a double unchanged */
export const EXACT_DOUBLE_DIGITS = 15;

/** how many decimals a division that doesn't end (10 / 3) is worked out to — far past any that print */
const DIVISION_DIGITS = 30;

/** far outside what a double can reach, and big enough to take minutes to write out */
const MAX_EXPONENT = 400;

const DECIMAL_TEXT = /^([+-]?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i;

/**
 * A double carries noise past its 15th digit (0.1 + 0.2 is 0.30000000000000004), which nobody means
 * as part of the amount. A whole number has none as long as it is a safe integer.
 */
export function withoutFloatNoise(value: number): number {
  return Number.isInteger(value) ? value : Number(value.toPrecision(EXACT_DOUBLE_DIGITS));
}

const textOf = (value: Decimalish): string =>
  typeof value === 'string' ? value.trim() : String(withoutFloatNoise(value));

/** undefined for anything that isn't a plain decimal number (NaN, Infinity, '', '0x10') */
function parse(value: Decimalish): Decimal | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return { units: BigInt(value), scale: 0 };

  const [, sign = '', whole = '', fraction = '', exponent = '0'] = DECIMAL_TEXT.exec(textOf(value)) ?? [];
  if ((whole === '' && fraction === '') || Math.abs(Number(exponent)) > MAX_EXPONENT) return undefined;

  const digits = BigInt(whole + fraction);
  const units = sign === '-' ? -digits : digits;
  const scale = fraction.length - Number(exponent);

  return scale >= 0 ? { units, scale } : { units: units * 10n ** BigInt(-scale), scale: 0 };
}

const unitsAt = ({ units, scale }: Decimal, target: number): bigint => units * 10n ** BigInt(target - scale);

/** a number when a double holds the result exactly, as it nearly always does; a decimal string when it can't */
function toDecimalish({ units, scale }: Decimal): Decimalish {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, '');
  const text = `${units < 0n ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;

  return (whole + fraction).replace(/^0+/, '').length <= EXACT_DOUBLE_DIGITS ? Number(text) : text;
}

/** undefined when a value isn't a plain decimal number, leaving the caller to say what that means */
export function exactSum(values: readonly Decimalish[]): Decimalish | undefined {
  let total: Decimal = { units: 0n, scale: 0 };
  for (const value of values) {
    const next = parse(value);
    if (!next) return undefined;

    const scale = Math.max(total.scale, next.scale);
    total = { units: unitsAt(total, scale) + unitsAt(next, scale), scale };
  }

  return toDecimalish(total);
}

export function exactDifference(a: Decimalish, b: Decimalish): Decimalish | undefined {
  const [from, subtracted] = [parse(a), parse(b)];
  if (!from || !subtracted) return undefined;

  const scale = Math.max(from.scale, subtracted.scale);

  return toDecimalish({ units: unitsAt(from, scale) - unitsAt(subtracted, scale), scale });
}

export function exactProduct(a: Decimalish, b: Decimalish): Decimalish | undefined {
  const [x, y] = [parse(a), parse(b)];

  return x && y && toDecimalish({ units: x.units * y.units, scale: x.scale + y.scale });
}

/** undefined when dividing by zero as well */
export function exactQuotient(a: Decimalish, b: Decimalish): Decimalish | undefined {
  const [dividend, divisor] = [parse(a), parse(b)];
  if (!dividend || !divisor || divisor.units === 0n) return undefined;

  const units = unitsAt(dividend, dividend.scale + divisor.scale + DIVISION_DIGITS) / divisor.units;

  return toDecimalish({ units, scale: dividend.scale + DIVISION_DIGITS });
}
