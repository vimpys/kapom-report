import type { MeasureContext } from '../core/context';
import type { TableStyleOptions } from '../types/node';

/** the context a table is measured and drawn in: every table part at `style.fontSize`, when that is set */
export function withTableFontSize<C extends Pick<MeasureContext, 'typography'>>(ctx: C, style: Pick<TableStyleOptions<never>, 'fontSize'> | undefined): C {
  const fontSize = style?.fontSize;
  if (fontSize === undefined) return ctx;

  const { columnHeader, detailRow, groupHeader, groupFooter, summary } = ctx.typography;

  return {
    ...ctx,
    typography: {
      ...ctx.typography,
      columnHeader: { ...columnHeader, fontSize },
      detailRow: { ...detailRow, fontSize },
      groupHeader: { ...groupHeader, fontSize },
      groupFooter: { ...groupFooter, fontSize },
      summary: { ...summary, fontSize },
    },
  };
}
