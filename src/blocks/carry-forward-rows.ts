import type { jsPDF } from 'jspdf';
import type { CellDef, CellHookData, HookData, Row, Styles, UserOptions } from 'jspdf-autotable';
import { splitTextLines } from '../core/text-metrics';
import { normalizeText } from '../core/text-normalizer';
import { DEFAULT_BROUGHT_LABEL, DEFAULT_CARRIED_LABEL } from '../table/carry-forward';
import type { CarriedTotals } from '../table/carry-forward';
import type { ResolvedAlign } from '../types/column';
import type { CarryForwardLabels } from '../types/node';

export interface CarryForwardParams {
  doc: jsPDF;
  labels: CarryForwardLabels;
  totals: CarriedTotals;
  aligns: readonly ResolvedAlign[];
  /** the column the total row's label sits in, -1 for none */
  labelIndex: number;
  styles: Partial<Styles>;
}

type PageOptions = Pick<UserOptions, 'head' | 'foot' | 'showFoot' | 'willDrawPage' | 'willDrawCell'>;

/** one carry row: the label merged over the empty columns after it, then an amount per carried column */
function carryRow(label: string, { totals, aligns, labelIndex, styles }: CarryForwardParams): CellDef[] {
  const amounts = totals.longest;
  let labelSpan = 1;
  while (labelIndex !== -1 && labelIndex + labelSpan < amounts.length && amounts[labelIndex + labelSpan] === '') labelSpan += 1;

  return amounts.flatMap((amount, index): CellDef[] => {
    if (index === labelIndex) return [{ content: label, colSpan: labelSpan, styles: { ...styles, halign: 'left' } }];
    if (labelIndex !== -1 && index > labelIndex && index < labelIndex + labelSpan) return [];

    return [{ content: amount, styles: { ...styles, halign: aligns[index]?.data ?? 'left' } }];
  });
}

const linesIn = (cell: { text: string[] }): number => cell.text.length;

function setHeight(row: Row, height: number): void {
  row.height = height;
  for (const cell of Object.values(row.cells)) cell.height = height;
}

/**
 * Prints the totals so far around each page break inside one AutoTable run.
 *
 * AutoTable only repeats a fixed head and foot, so both carry rows are handed to it as part of them
 * — it parses, styles and sizes them like any other row — and are then moved in and out while it
 * draws: the brought-forward row joins the head from the second page on, and the foot is the
 * carried-forward row until the last body row is finished, when the real total takes its place.
 */
export function withCarryForward(
  options: UserOptions & { head: readonly unknown[]; body: readonly unknown[]; foot: readonly unknown[] },
  params: CarryForwardParams,
): PageOptions {
  const { doc, labels, totals, labelIndex } = params;
  let brought: Row | undefined;
  let carried: Row | undefined;
  let total: Row | undefined;
  /** rows started so far — a row split by the break prints its amounts on the first page, so it counts there */
  let rowsPrinted = 0;
  let lastRowLines = new Map<number, number>();

  const willDrawPage = ({ table }: HookData): void => {
    if (brought) {
      if (rowsPrinted > 0 && !table.head.includes(brought)) table.head.push(brought);

      return;
    }

    // first page: AutoTable has just sized everything, and nothing is drawn yet
    brought = table.head.pop();
    [carried, total] = table.foot.splice(0);
    if (!carried || !total) return;

    // both take the same room, so swapping them can't push anything off the page
    const height = Math.max(carried.height, total.height);
    setHeight(carried, height);
    setHeight(total, height);
    table.foot.push(carried);

    const lastRow = table.body.at(-1);
    lastRowLines = new Map(Object.entries(lastRow?.cells ?? {}).map(([index, cell]) => [Number(index), linesIn(cell)]));
  };

  /** a row too tall for the page is drawn in pieces, which share its `raw` — it's done once every line is out */
  const trackBody = ({ table, row, column, cell }: CellHookData): void => {
    if (row.index >= 0) rowsPrinted = Math.max(rowsPrinted, row.index + 1);
    if (rowsPrinted < options.body.length) return;

    lastRowLines.set(column.index, (lastRowLines.get(column.index) ?? 0) - linesIn(cell));
    const isFinished = [...lastRowLines.values()].every((lines) => lines <= 0);
    if (isFinished && total) table.foot.splice(0, table.foot.length, total);
  };

  const willDrawCell = (data: CellHookData): boolean | void => {
    const { row, column, cell } = data;
    if (data.section === 'body') {
      trackBody(data);
    } else if (row === carried && rowsPrinted === 0) {
      return false; // the page broke before the first row: nothing to carry yet
    } else if ((row === carried || row === brought) && column.index !== labelIndex) {
      const amount = totals.after(rowsPrinted)[column.index] ?? '';
      const tolerance = 1 / doc.internal.scaleFactor; // the same one AutoTable wraps with
      cell.raw = amount;
      cell.text = splitTextLines(doc, amount, cell.styles.fontSize, cell.width - cell.padding('horizontal') + tolerance);
    }

    return options.willDrawCell?.(data);
  };

  return {
    head: [...options.head, carryRow(normalizeText(labels.broughtLabel ?? DEFAULT_BROUGHT_LABEL), params)] as NonNullable<UserOptions['head']>,
    foot: [carryRow(normalizeText(labels.carriedLabel ?? DEFAULT_CARRIED_LABEL), params), ...options.foot] as NonNullable<UserOptions['foot']>,
    showFoot: 'everyPage',
    willDrawPage,
    willDrawCell,
  };
}
