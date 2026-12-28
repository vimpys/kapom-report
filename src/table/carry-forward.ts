import { normalizeText } from '../core/text-normalizer';
import { formatNumber } from '../format/number-format';
import type { Decimalish, NumericStrategy } from '../numeric/numeric-strategy';
import type { ComputedColumn, DataColumn, ReportColumn } from '../types/column';
import { isAggregatableColumn } from '../types/column';
import { totalInputs } from './column-resolver';

export const DEFAULT_CARRIED_LABEL = 'Carried forward';
export const DEFAULT_BROUGHT_LABEL = 'Brought forward';

/** a table's totals part-way through, as printed — one string per column, '' where nothing is carried */
export interface CarriedTotals {
  /** the totals of the first `rowCount` rows */
  after(rowCount: number): string[];
  /** the longest text each column can carry, for sizing the cells before the page breaks are known */
  readonly longest: readonly string[];
}

interface CarriedColumn {
  after(rowCount: number): string;
  readonly longest: string;
}

const longer = (a: string, b: string): string => (b.length > a.length ? b : a);

const NOTHING_CARRIED: CarriedColumn = { after: () => '', longest: '' };

/** a total so far only makes sense for amounts that add up — an average or a maximum "so far" doesn't */
export function isCarriedAggregate<T>(col: ReportColumn<T>): col is DataColumn<T> | ComputedColumn<T> {
  return isAggregatableColumn(col) && (col.aggregate === 'sum' || col.aggregate === 'count');
}

function carriedSum<T>(
  col: DataColumn<T> | ComputedColumn<T>,
  rows: readonly T[],
  numeric: NumericStrategy,
): CarriedColumn {
  const { values, format } = totalInputs(col, rows, numeric);
  let total: Decimalish = 0;
  const totals = [total, ...values.map((value) => (total = value === undefined ? total : numeric.add(total, value)))];

  const print = (value: Decimalish): string => normalizeText(formatNumber(value, numeric, format));
  const amounts = totals.map((value) => numeric.toNumber(value));
  const indexOf = (pick: (a: number, b: number) => number): number => amounts.indexOf(amounts.reduce((a, b) => pick(a, b)));
  // mixed signs can make a total along the way longer than the final one, in either direction
  const [highest, lowest] = [indexOf(Math.max), indexOf(Math.min)].map((index) => print(totals[index] ?? 0));

  return {
    after: (rowCount) => print(totals[rowCount] ?? total),
    longest: longer(highest ?? '', lowest ?? ''),
  };
}

/** `body` is the rows' resolved cell text — a running total already holds its own amount so far, so it is read from there */
export function resolveCarriedTotals<T>(
  columns: readonly ReportColumn<T>[],
  rows: readonly T[],
  body: readonly (readonly string[])[],
  numeric: NumericStrategy,
): CarriedTotals {
  const carried = columns.map((col, index): CarriedColumn => {
    if (col.type === 'runningTotal') {
      const totals = body.map((row) => row[index] ?? '');

      return { after: (rowCount) => totals[rowCount - 1] ?? '', longest: totals.reduce(longer, '') };
    }

    if (!isCarriedAggregate(col)) return NOTHING_CARRIED;
    if (col.aggregate === 'count') return { after: String, longest: String(rows.length) };

    return carriedSum(col, rows, numeric);
  });

  return {
    after: (rowCount) => carried.map((col) => col.after(rowCount)),
    longest: carried.map((col) => col.longest),
  };
}
