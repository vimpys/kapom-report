import { warnUnknownOptions } from '../core/option-check';
import type { KnownOptions, OptionHints } from '../core/option-check';
import type { ColumnGroup, ComputedColumn, DataColumn, RowNumberColumn, RunningTotalColumn, TableColumn } from './column';
import type { GroupResolver, KeyValueNode, ReportNode, TableNode, TableStyleOptions } from './node';
import type { CellStyle, NumberFormat, TextStyle } from './primitives';
import type { Typography } from './typography';
import { DEFAULT_TYPOGRAPHY } from './typography';

const TEXT_STYLE: KnownOptions<TextStyle> = { fontSize: true, fontStyle: true, color: true, fontFamily: true };
const TEXT_STYLE_HINTS: OptionHints = { textColor: "use 'color' for text", font: "use 'fontFamily'" };

const CELL_STYLE: KnownOptions<CellStyle> = { textColor: true, fillColor: true, fontStyle: true, fontSize: true, halign: true };
const CELL_STYLE_HINTS: OptionHints = {
  fontFamily: 'a table takes its fonts from `typography` (detailRow, columnHeader, summary, …)',
  color: "use 'textColor' for a cell",
  align: "use 'halign'",
};

const NUMBER_FORMAT: KnownOptions<NumberFormat> = {
  locale: true,
  fractionDigits: true,
  minimumFractionDigits: true,
  maximumFractionDigits: true,
};

const COLUMN_BASE = { type: true, header: true, headerAlign: true } as const;
const LEAF_COLUMN = { ...COLUMN_BASE, align: true, width: true, headerStyle: true, cellStyle: true, visible: true } as const;
const VALUE_COLUMN = { ...LEAF_COLUMN, conditionalStyle: true, numberFormat: true, formatter: true } as const;

const DATA_COLUMN: KnownOptions<DataColumn<never>> = { ...VALUE_COLUMN, key: true, aggregate: true, cellRenderer: true };
const COMPUTED_COLUMN: KnownOptions<ComputedColumn<never>> = { ...VALUE_COLUMN, compute: true, aggregate: true };
const RUNNING_TOTAL_COLUMN: KnownOptions<RunningTotalColumn<never>> = { ...VALUE_COLUMN, valueOf: true, mode: true };
const ROW_NUMBER_COLUMN: KnownOptions<RowNumberColumn> = { ...LEAF_COLUMN, startAt: true, mode: true, formatter: true };
const COLUMN_GROUP: KnownOptions<ColumnGroup<never>> = { ...COLUMN_BASE, columns: true };

const COLUMNS = {
  data: DATA_COLUMN,
  computed: COMPUTED_COLUMN,
  runningTotal: RUNNING_TOTAL_COLUMN,
  rowNumber: ROW_NUMBER_COLUMN,
  group: COLUMN_GROUP,
} as const;

const TABLE_STYLE: KnownOptions<TableStyleOptions<never>> = { fontSize: true, zebra: true, conditional: true, header: true, footer: true };
const ZEBRA = { even: true, odd: true } as const;

const GROUP: KnownOptions<GroupResolver<never>> = {
  by: true,
  headerLabel: true,
  footerLabel: true,
  sortGroups: true,
  keepTogether: true,
  subGroup: true,
};

const TABLE: KnownOptions<TableNode<never>> = {
  type: true,
  columns: true,
  data: true,
  group: true,
  nested: true,
  nestedLayout: true,
  nestedIndentColumn: true,
  summaryLabel: true,
  noDataText: true,
  blankNumbers: true,
  carryForward: true,
  style: true,
};

type NodeOf<K extends ReportNode['type']> = Extract<ReportNode<never>, { type: K }>;

const NODES: { readonly [K in Exclude<ReportNode['type'], 'table'>]: KnownOptions<NodeOf<K>> } = {
  text: { type: true, content: true, role: true, style: true, align: true },
  spacer: { type: true, height: true },
  divider: { type: true, thickness: true, color: true },
  pageBreak: { type: true },
  image: { type: true, data: true, format: true, width: true, height: true },
  signature: { type: true, slots: true, signHeight: true, labelGap: true, slotGap: true, style: true },
  raw: { type: true, measure: true, draw: true },
  stack: { type: true, children: true },
  section: { type: true, name: true, children: true, breakBefore: true, bookmark: true },
  row: { type: true, columns: true, gap: true },
  keyValue: { type: true, rows: true, labelWidth: true, labelStyle: true, valueStyle: true, valueAlign: true },
  box: {
    type: true,
    children: true,
    background: true,
    borderColor: true,
    borderWidth: true,
    padding: true,
    radius: true,
    keepTogether: true,
  },
  bottomAnchor: { type: true, children: true },
};

const checkTextStyle = (where: string, style: unknown): void => warnUnknownOptions(where, style, TEXT_STYLE, TEXT_STYLE_HINTS);
const checkCellStyle = (where: string, style: unknown): void => warnUnknownOptions(where, style, CELL_STYLE, CELL_STYLE_HINTS);

function checkColumn<T>(column: TableColumn<T>): void {
  const where = `column '${column.header}'`;
  // an unknown `type` from plain JavaScript has no list to check against
  warnUnknownOptions(where, column, COLUMNS[column.type ?? 'data'] ?? column);
  if (column.type === 'group') {
    column.columns.forEach(checkColumn);

    return;
  }

  checkCellStyle(`${where} cellStyle`, column.cellStyle);
  checkCellStyle(`${where} headerStyle`, column.headerStyle);
  if (column.type !== 'rowNumber') warnUnknownOptions(`${where} numberFormat`, column.numberFormat, NUMBER_FORMAT);
}

/** warns about options a table, its columns or their styles don't have */
export function checkTableOptions<T>({ columns, group, style, ...table }: TableNode<T>): void {
  warnUnknownOptions('a table', table, TABLE);
  columns.forEach(checkColumn);
  warnUnknownOptions('table style', style, TABLE_STYLE);
  warnUnknownOptions('style.zebra', style?.zebra, ZEBRA);
  checkCellStyle('style.header', style?.header);
  checkCellStyle('style.footer', style?.footer);
  for (let level = group; level; level = level.subGroup) warnUnknownOptions('group', level, GROUP);
}

/** the same for every other built-in block; a block type of the user's own is theirs to check */
export function checkNodeOptions(node: ReportNode): void {
  if (node.type === 'table' || !Object.hasOwn(NODES, node.type)) return;

  warnUnknownOptions(`a ${node.type} block`, node, NODES[node.type]);
  if (node.type === 'text' || node.type === 'signature') checkTextStyle(`${node.type} style`, node.style);
  if (node.type === 'keyValue') checkKeyValueStyles(node);
}

function checkKeyValueStyles({ labelStyle, valueStyle }: KeyValueNode): void {
  checkTextStyle('labelStyle', labelStyle);
  checkTextStyle('valueStyle', valueStyle);
}

export function checkTypographyOptions(typography: Readonly<Partial<Record<keyof Typography, unknown>>> | undefined): void {
  warnUnknownOptions('typography', typography, Object.fromEntries(Object.keys(DEFAULT_TYPOGRAPHY).map((name) => [name, true])));
  for (const [name, style] of Object.entries(typography ?? {})) checkTextStyle(`typography.${name}`, style);
}
