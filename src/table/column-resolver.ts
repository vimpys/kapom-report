import { KapomError } from '../core/errors';
import { normalizeText } from '../core/text-normalizer';
import { formatDate } from '../format/date-format';
import { formatNumber, fractionDigitsOf, roundDecimal } from '../format/number-format';
import { asDecimalish, computeAggregate, isFiniteDecimalish } from './aggregate';
import { withoutFloatNoise } from '../numeric/exact-decimal';
import type { Decimalish, NumericStrategy } from '../numeric/numeric-strategy';
import type { ComputedColumn, DataColumn, ReportColumn, RunningTotalColumn, ResolvedAlign, TableColumn } from '../types/column';
import { DEFAULT_ROW_NUMBER_MODE, flattenColumns, isAggregatableColumn, isColumnVisible, resolveColumnAlign } from '../types/column';
import type { NumberFormat } from '../types/primitives';
import type { TableNode } from '../types/node';

/**
 * default label for the summary row — English so a zero-config table (no font registered) never
 * hits the Thai font guard just from adding an `aggregate` column (2026-07-07 — was 'รวม'; override
 * via `summaryLabel` if a Thai label is wanted, same as any other user-facing text)
 */
export const DEFAULT_SUMMARY_LABEL = 'Total';

/** default text for the No-Data fallback (`data: []`) — same zero-config rationale as DEFAULT_SUMMARY_LABEL */
export const DEFAULT_NO_DATA_TEXT = 'No data';

/**
 * The pure output from the column system — plain strings, ready to hand to AutoTable
 * kept entirely separate from jsPDF so aggregate/format/derived columns can be tested directly
 */
export interface ResolvedTableContent {
  head: string[];
  body: string[][];
  /** undefined when no column declares an aggregate */
  foot: string[] | undefined;
  aligns: ResolvedAlign[];
  widths: (number | undefined)[];
}

/**
 * State that flows across segments (groups) — 'continuous' mode reads/accumulates through this
 * A grouped table builds this once, then passes it into resolveSegmentBody for each group, in render order.
 */
export interface SegmentState {
  /** number of rows already resolved before this segment (the base for continuous rowNumber) */
  rowOffset: number;
  /** running total per column index (continuous runningTotal) */
  runningTotals: (Decimalish | undefined)[];
}

export function createSegmentState(columnCount: number): SegmentState {
  return {
    rowOffset: 0,
    runningTotals: Array.from({ length: columnCount }, () => undefined),
  };
}

/** flattens any groups into leaf columns, filters by visibility + fails fast if none remain */
export function visibleColumns<T>(
  columns: readonly TableColumn<T>[],
): ReportColumn<T>[] {
  const visible = flattenColumns(columns).filter(isColumnVisible);
  if (visible.length === 0) {
    throw new KapomError('table requires at least 1 visible column');
  }

  return visible;
}

/** a value the data source doesn't have — unlike '' or 'N/A', which are text where a number belongs */
function isBlank(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

const isPresent = (value: Decimalish | undefined): value is Decimalish => value !== undefined;

/**
 * A cell's display string. A Date prints as `formatDate`'s YYYY-MM-DD, not JavaScript's own long
 * form. `String(value)` is right for everything else carrying a meaningful text form
 * — numbers, arrays, and the decimal objects a DB driver (or bignumber.js) hands back all
 * define their own toString — but a plain object has only `Object.prototype.toString` and reaches
 * the page as the literal "[object Object]". Nobody means that, and it is the kind of thing only
 * noticed after printing, so it is reported with the column and row like any other bad cell.
 */
export function stringifyCell(value: unknown, context: string): string {
  if (isBlank(value)) return '';

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new KapomError(`${context}: invalid Date — check how the value was parsed, or use null for a missing date`);
    }

    return formatDate(value);
  }

  if (typeof value === 'number') return String(withoutFloatNoise(value));

  // one deliberate default stringification, with the single useless result caught on the next line.
  // no-base-to-string warns about exactly the case being guarded here, and it cannot be satisfied by
  // narrowing: `typeof value !== 'object'` leaves `unknown` as `{}`, which the rule still flags.
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  const text = String(value);
  if (typeof value === 'object' && text.includes('[object Object]')) {
    throw new KapomError(
      `${context}: a plain object has no text form and would print as "[object Object]". ` +
        `Map it to a string in your data, or use the column's \`formatter\`/\`cellRenderer\` to render it.`,
    );
  }

  return text;
}

/**
 * Locator prefix for every numeric-boundary error — the column always, plus the 1-based row when
 * the caller knows it (a bad value in row 400 is otherwise a needle in a haystack). The row number
 * is relative to the segment being resolved, so in a grouped table it counts within that group.
 */
function cellContext(columnHeader: string, rowIndex?: number): string {
  return rowIndex === undefined ? `column '${columnHeader}'` : `column '${columnHeader}' row ${rowIndex + 1}`;
}

/** every value entering arithmetic/formatting goes through the one boundary in aggregate.ts (see asDecimalish) */
function asDecimalishCell(value: unknown, columnHeader: string, rowIndex?: number): Decimalish {
  return asDecimalish(value, cellContext(columnHeader, rowIndex));
}

/** the raw value behind a column that can hold a number — undefined for a rowNumber, which has none */
function sourceValue<T>(col: DataColumn<T> | ComputedColumn<T> | RunningTotalColumn<T>, row: T): unknown {
  if (col.type === 'computed') return col.compute(row);
  if (col.type === 'runningTotal') return col.valueOf(row);

  return row[col.key];
}

/** whether a missing value in this column would be left out of something the reader sees as a number */
function expectsNumbers<T>(col: ReportColumn<T>): col is DataColumn<T> | ComputedColumn<T> | RunningTotalColumn<T> {
  if (col.type === 'rowNumber') return false;
  if (col.type === 'runningTotal') return true;
  if (typeof col.aggregate === 'string' && col.aggregate !== 'count') return true;
  if (col.formatter) return false;

  return col.type === 'computed' || (col.numberFormat !== undefined && !col.cellRenderer);
}

/**
 * The `blankNumbers: 'error'` check: reports the first missing number instead of printing an empty
 * cell. A separate pass, so the default path pays nothing for it.
 */
export function assertNoBlankNumbers<T>(columns: readonly TableColumn<T>[], rows: readonly T[]): void {
  const numberColumns = visibleColumns(columns).filter(expectsNumbers);

  rows.forEach((row, index) => {
    for (const col of numberColumns) {
      const value = sourceValue(col, row);
      if (isBlank(value)) {
        throw new KapomError(
          `${cellContext(col.header, index)}: the number is missing (${String(value)}) and the table sets blankNumbers: 'error'`,
        );
      }
    }
  });
}

/**
 * The number a row's cell stands for on the page. Totals and running totals add these up instead of
 * the raw values, so a reader with a calculator gets the printed total: three rows of 0.745 print
 * 0.75 each and total 2.25, not the 2.24 the raw values round to.
 * A cell that isn't printed through a number format has no rounding to follow: a plain data cell
 * shows its value as is, and a `formatter`/`cellRenderer` can print anything.
 */
function printedValue<T>(
  col: DataColumn<T> | ComputedColumn<T> | RunningTotalColumn<T>,
  value: Decimalish,
  numeric: NumericStrategy,
): Decimalish {
  const isDataColumn = col.type === undefined || col.type === 'data';
  if (col.formatter || (isDataColumn && (col.cellRenderer || !col.numberFormat))) return value;

  return roundDecimal(value, fractionDigitsOf(col.numberFormat), numeric);
}

/**
 * Resolves the body of one segment (the whole table when ungrouped, one group when grouped)
 * mutates state: the per-group accumulator resets at the start of a segment, rowOffset advances at the end
 */
export function resolveSegmentBody<T>(
  columns: readonly ReportColumn<T>[],
  rows: readonly T[],
  numeric: NumericStrategy,
  state: SegmentState,
): string[][] {
  columns.forEach((col, index) => {
    if (col.type === 'runningTotal' && (col.mode ?? DEFAULT_ROW_NUMBER_MODE) === 'per-group') {
      state.runningTotals[index] = undefined;
    }
  });

  const body = rows.map((row, localIndex) =>
    columns.map((col, colIndex) =>
      normalizeText(resolveCell(col, row, localIndex, colIndex, state, numeric)),
    ),
  );

  state.rowOffset += rows.length;

  return body;
}

function resolveCell<T>(
  col: ReportColumn<T>,
  row: T,
  localIndex: number,
  colIndex: number,
  state: SegmentState,
  numeric: NumericStrategy,
): string {
  switch (col.type) {
    // `undefined` = the `type: 'data'` shorthand (columns are normalized before reaching here, but
    // the static type still carries the optional so the switch must cover it) — same branch as 'data'
    case undefined:
    case 'data': {
      const value = row[col.key];
      if (col.cellRenderer) return col.cellRenderer(value, row);
      if (col.formatter) return col.formatter(value, row);
      if (col.numberFormat && !isBlank(value)) {
        return formatNumber(
          asDecimalishCell(value, col.header, localIndex),
          numeric,
          col.numberFormat,
        );
      }

      return stringifyCell(value, cellContext(col.header, localIndex));
    }

    case 'rowNumber': {
      const mode = col.mode ?? DEFAULT_ROW_NUMBER_MODE;
      // 'per-page' can't be resolved here — this step is pure and jsPDF-agnostic, so it has no
      // idea where AutoTable will actually break pages. This produces a placeholder (continuous
      // numbering, same as when unset) purely so column-width measurement has a realistic-looking
      // string to measure; TableBlock overwrites the drawn text per-cell via a willDrawCell hook
      // once AutoTable has decided which page each row really lands on (see perPageRowNumberHook)
      const base = mode === 'per-group' ? 0 : state.rowOffset;
      const n = (col.startAt ?? 1) + base + localIndex;

      return col.formatter ? col.formatter(n) : String(n);
    }

    case 'computed': {
      const value = col.compute(row);
      if (isBlank(value)) return '';
      if (col.formatter) return col.formatter(value, row);

      // computed is numeric by contract (returns Decimalish) → always formatted (default th-TH);
      // the contract is only a type, so the returned value is still checked like any other input
      return formatNumber(asDecimalishCell(value, col.header, localIndex), numeric, col.numberFormat);
    }

    case 'runningTotal': {
      const previous = state.runningTotals[colIndex] ?? 0;
      const raw = col.valueOf(row);
      // a row without a value adds nothing, and the total so far still stands
      const accumulated = isBlank(raw)
        ? previous
        : numeric.add(previous, printedValue(col, asDecimalishCell(raw, col.header, localIndex), numeric));
      state.runningTotals[colIndex] = accumulated;

      return col.formatter
        ? col.formatter(accumulated)
        : formatNumber(accumulated, numeric, col.numberFormat);
    }
  }

  const exhaustive: never = col;

  return exhaustive;
}

/** true when an aggregate row has nothing to put in this column (no aggregate declared, or not a data/computed column) — the exact rule resolveAggregateRow uses to find the label's slot */
function isAggregateLabelSlot<T>(col: ReportColumn<T>): boolean {
  if (!isAggregatableColumn(col)) return true;

  return col.aggregate === undefined;
}

/**
 * Index of the first column an aggregate row's label can land on (see resolveAggregateRow) —
 * -1 if every column has an aggregate, meaning the label gets omitted entirely. Exposed so the
 * render layer can merge that slot with any immediately-following empty columns into one wider
 * display cell (colSpan), without needing resolveAggregateRow to also return this index.
 */
export function firstAggregateLabelIndex<T>(columns: readonly ReportColumn<T>[]): number {
  return columns.findIndex(isAggregateLabelSlot);
}

const MAX_INFERRED_FRACTION_DIGITS = 20;
/** an average (or a custom aggregate) can need decimals its rows don't have: 1 and 2 average 1.5 */
const DERIVED_FRACTION_DIGITS = 2;

/** decimal places visible in a value printed as is — float noise (0.1 + 0.2 = 0.30000000000000004) doesn't count */
function visibleFractionDigits(value: Decimalish): number {
  const text = typeof value === 'number' ? String(withoutFloatNoise(value)) : value.trim();
  const [, fraction = '', exponent = '0'] = /^[^.e]*\.?(\d*)(?:e([+-]?\d+))?$/i.exec(text) ?? [];

  return Math.min(Math.max(0, fraction.length - Number(exponent)), MAX_INFERRED_FRACTION_DIGITS);
}

const mostFractionDigits = (values: readonly Decimalish[]): number =>
  values.reduce<number>((most, value) => Math.max(most, visibleFractionDigits(value)), 0);

/**
 * The format for a total in a 'data' column without a `numberFormat`. Its rows print as they are
 * (`String(value)`), so the total shows as many decimals as they do — any fewer and it wouldn't
 * match them — and whole numbers stay whole. Trailing zeros are kept only when the rows have them,
 * which is when the values are DECIMAL strings ("10.50").
 */
function inferTotalFormat(values: readonly Decimalish[], isDerived: boolean): NumberFormat {
  const shown = mostFractionDigits(values);

  return {
    minimumFractionDigits: mostFractionDigits(values.filter((value) => typeof value === 'string')),
    maximumFractionDigits: isDerived ? Math.max(shown, DERIVED_FRACTION_DIGITS) : shown,
  };
}

/**
 * What a column's total is made of: each row's printed value (undefined where the row has none) and
 * the format the total prints in.
 */
export function totalInputs<T>(
  col: DataColumn<T> | ComputedColumn<T>,
  rows: readonly T[],
  numeric: NumericStrategy,
): { values: (Decimalish | undefined)[]; format: NumberFormat | undefined } {
  const values = rows.map((row, index) => {
    const value = sourceValue(col, row);

    return isBlank(value) ? undefined : printedValue(col, asDecimalishCell(value, col.header, index), numeric);
  });

  // discriminate on the positive 'computed' — a DataColumn's `type` is optional ('data' | undefined)
  if (col.type === 'computed') return { values, format: col.numberFormat };

  return { values, format: col.numberFormat ?? inferTotalFormat(values.filter(isPresent), col.aggregate === 'avg') };
}

/**
 * An aggregate row (group footer / grand total) — the label lands on "the first empty cell"
 * (it used to check only foot[0], so the label went missing silently if the
 * first column had an aggregate); if every cell ends up with a value (every column has an
 * aggregate), the label is omitted — there's nowhere to put it without overwriting a total
 * returns undefined when no column declares an aggregate
 */
export function resolveAggregateRow<T>(
  columns: readonly ReportColumn<T>[],
  rows: readonly T[],
  numeric: NumericStrategy,
  label: string,
): string[] | undefined {
  const hasAggregate = columns.some((col) => isAggregatableColumn(col) && col.aggregate !== undefined);
  if (!hasAggregate) return undefined;

  const foot = columns.map((col) => {
    if (!isAggregatableColumn(col)) return '';
    if (col.aggregate === undefined) return '';

    // 'count' is the one aggregate that never reads the cell values, only how many rows there are
    // (see computeAggregate) — so counting a text column (e.g. product names) is legitimate and
    // must not be forced through the numeric boundary below. It's always a whole number too:
    // formatting it to 2 decimal places would read oddly (e.g. "3.00").
    if (col.aggregate === 'count') return String(rows.length);

    if (typeof col.aggregate === 'function') {
      // a custom aggregate fn only exists on DataColumn (see types/column.ts). This value came
      // from the user's own code rather than their data source, so a non-numeric string is read as
      // a deliberate literal ('n/a', '—' for "no meaningful total") and printed verbatim instead of
      // being rejected — it used to go through Intl and land on the page as "NaN".
      const custom: unknown = col.aggregate(rows);

      if (!isFiniteDecimalish(custom)) return stringifyCell(custom, `${cellContext(col.header)} total`);

      // the column may well hold text here, so only its numbers have a say in the format
      const inferFormat = (): NumberFormat =>
        inferTotalFormat(rows.map((row): unknown => row[col.key]).filter(isFiniteDecimalish), true);

      return formatNumber(custom, numeric, col.numberFormat ?? inferFormat());
    }

    const { values: rowValues, format } = totalInputs(col, rows, numeric);
    const values = rowValues.filter(isPresent);
    // nothing to average or compare: 0 would be a made-up answer (a sum of nothing really is 0)
    if (values.length === 0 && rows.length > 0 && col.aggregate !== 'sum') return '';

    return formatNumber(computeAggregate(col.aggregate, values, numeric), numeric, format);
  });

  const firstEmpty = firstAggregateLabelIndex(columns);
  if (firstEmpty !== -1) foot[firstEmpty] = label;

  return foot.map((cell) => normalizeText(cell));
}

/** an ungrouped table = a single segment — per-group mode is naturally identical to continuous */
export function resolveTableContent<T>(
  node: TableNode<T>,
  numeric: NumericStrategy,
): ResolvedTableContent {
  const columns = visibleColumns(node.columns);
  const state = createSegmentState(columns.length);
  const body = resolveSegmentBody(columns, node.data, numeric, state);
  const foot = resolveAggregateRow(
    columns,
    node.data,
    numeric,
    node.summaryLabel ?? DEFAULT_SUMMARY_LABEL,
  );

  return {
    head: columns.map((col) => normalizeText(col.header)),
    body,
    foot,
    aligns: columns.map(resolveColumnAlign),
    widths: columns.map((col) => col.width),
  };
}
