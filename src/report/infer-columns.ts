import { KapomError } from '../core/errors';
import type { ReportColumn } from '../types/column';

/** `unitPrice` / `unit_price` / `unit-price` → `Unit Price`; an acronym stays whole (`orderID` → `Order ID`) */
export function headerFromKey(key: string): string {
  return key
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[\s_-]+/)
    .filter((word) => word !== '')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** a table needs a column to hang its "No data" row on; this one has nothing to say in the header */
const PLACEHOLDER_COLUMN = { type: 'rowNumber', header: '' } as const;

/**
 * The columns of a table that didn't declare any: one per key, in the order the keys first appear.
 * Every row is looked at, because a key missing from the first row (an optional field) would
 * otherwise drop its column without a word. Only the names are read, never the values — whether a
 * column holds quantities or codes isn't something to guess, so nothing is aligned or formatted.
 */
export function inferColumns<T>(data: readonly T[]): ReportColumn<T>[] {
  const keys = new Set<string>();
  data.forEach((row, index) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new KapomError(
        `row ${index + 1}: expected an object to read the columns from — pass \`columns\`, or make each row an object`,
      );
    }

    for (const key of Object.keys(row)) keys.add(key);
  });

  if (keys.size === 0) return [PLACEHOLDER_COLUMN];

  return [...keys].map((key) => ({ type: 'data', key: key as keyof T, header: headerFromKey(key) }));
}
