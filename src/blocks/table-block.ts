import type { MeasurableBlock, MeasureContext, RenderContext } from '../core/context';
import { KapomError } from '../core/errors';
import { isCarriedAggregate } from '../table/carry-forward';
import { assertNoBlankNumbers, visibleColumns } from '../table/column-resolver';
import { checkTableOptions } from '../types/check-options';
import type { TableNode } from '../types/node';
import { EmptyTable, FlatTable } from './flat-table';
import { GroupedTable } from './grouped-table';
import { NestedTable } from './nested-table';
import { withTableFontSize } from './table-font-size';

/**
 * How deep master-detail tables may nest before it's treated as a mistake. `nested(row)` builds the
 * child table on demand, so a resolver defined in terms of itself (`const node = (rows) => ({ …,
 * nested: (r) => node(r.children) })`) over data that never bottoms out recurses forever — which
 * surfaced as a bare "Maximum call stack size exceeded" from somewhere deep in measure. The limit is
 * far past anything that fits on a page: even three levels of indented sub-tables is a hard read.
 */
const MAX_NESTED_DEPTH = 10;

function assertTableNodeValid<T>(node: TableNode<T>): void {
  if (node.nested && node.group) {
    throw new KapomError('nested (master-detail) and group cannot be combined yet — pick one');
  }

  if (node.carryForward && node.nested) {
    throw new KapomError('carryForward is not supported together with nested (master-detail) yet');
  }

  if (node.carryForward && !visibleColumns(node.columns).some(isCarriedAggregate)) {
    throw new KapomError("carryForward needs a column to add up — set aggregate: 'sum' (or 'count') on at least one visible column");
  }

  const fontSize = node.style?.fontSize;
  if (fontSize !== undefined && !(Number.isFinite(fontSize) && fontSize > 0)) {
    throw new KapomError(`table style.fontSize must be a number above 0 (got ${fontSize})`);
  }

  if (node.blankNumbers === 'error') assertNoBlankNumbers(node.columns, node.data);
}

/** checks a table and hands it to the class that draws its shape: empty, nested, grouped or flat */
export class TableBlock<T> implements MeasurableBlock {
  private readonly shape: Required<MeasurableBlock>;

  /** @param depth how many master-detail levels sit above this table — see MAX_NESTED_DEPTH */
  constructor(private readonly node: TableNode<T>, depth = 0) {
    if (depth > MAX_NESTED_DEPTH) {
      throw new KapomError(
        `nested (master-detail) tables are more than ${MAX_NESTED_DEPTH} levels deep — this is ` +
          `almost always a nested() resolver that never bottoms out (it returns a child for every ` +
          `row, including the deepest). Return undefined for a row with no detail.`,
      );
    }

    assertTableNodeValid(node);
    checkTableOptions(node);
    this.shape = TableBlock.shapeOf(node, depth);
  }

  private static shapeOf<T>(node: TableNode<T>, depth: number): Required<MeasurableBlock> {
    if (node.data.length === 0) return new EmptyTable(node);
    if (node.nested) return new NestedTable(node, node.nested, (detail) => new TableBlock(detail, depth + 1));
    if (node.group) return new GroupedTable(node, node.group);

    return new FlatTable(node);
  }

  /**
   * An estimate, not an exact figure — wrapping within cells and the real style are only known once
   * AutoTable draws. Whether to break before the table is minStartHeight's question, not this one.
   */
  measureHeight(ctx: MeasureContext): number {
    return this.shape.measureHeight(withTableFontSize(ctx, this.node.style));
  }

  /**
   * A table paginates itself, so it only needs room for its header and first rows. Without this the
   * engine reserved the whole table, and one longer than the space left was pushed to a fresh page —
   * leaving the report title alone on page 1.
   */
  minStartHeight(ctx: MeasureContext): number {
    const sized = withTableFontSize(ctx, this.node.style);

    return Math.min(this.shape.minStartHeight(sized), this.shape.measureHeight(sized));
  }

  render(ctx: RenderContext): void {
    this.shape.render(withTableFontSize(ctx, this.node.style));
  }
}
