import type { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import { KapomError } from '../../src/core/errors';
import { createKapomReport } from '../../src/index';
import { pageTexts } from '../helpers/page-texts';

// ตารางหลายชนิดข้อมูลปนกัน — เทสต์นี้สนแค่ขนาดฟอนต์ ไม่ใช่ type ของแถว
const build = (config: unknown) => createKapomReport(config as Parameters<typeof createKapomReport>[0]);

/** ขนาดฟอนต์ของข้อความแต่ละชิ้นที่พิมพ์ */
function sizes({ doc }: { doc: jsPDF }): Record<string, number> {
  const page = (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n') ?? '';
  const result: Record<string, number> = {};
  let size = 0;
  for (const match of page.matchAll(/\/F\d+ ([\d.]+) Tf|\(([^)]*)\) Tj/g)) {
    if (match[1] === undefined) result[match[2] ?? ''] = size;
    else size = Number(match[1]);
  }

  return result;
}

const document = { compress: false };
const table = {
  data: [{ g: 'G1', a: 'row', n: 7 }],
  columns: [
    { key: 'a' as const, header: 'Head' },
    { key: 'n' as const, header: 'N', aggregate: 'sum' as const },
  ],
  summaryLabel: 'Grand',
};

describe('style.fontSize — ขนาดเดียวทั้งตาราง', () => {
  it('มีผลกับทุกส่วนของตารางกลุ่ม ทับ typography แต่ไม่แตะชื่อรายงาน', () => {
    const report = createKapomReport({
      ...table,
      document,
      title: 'Title',
      group: 'g',
      typography: { reportTitle: { fontSize: 20 }, summary: { fontSize: 15 } },
      style: { fontSize: 7 },
    });

    expect(sizes(report)).toMatchObject({ Title: 20, G1: 7, Head: 7, row: 7, 'Total G1': 7, Grand: 7 });
  });

  it('style.header / style.footer และ cellStyle ของคอลัมน์ทับได้', () => {
    const report = createKapomReport({
      ...table,
      document,
      columns: [{ key: 'a', header: 'Head', cellStyle: { fontSize: 5 } }, table.columns[1] as { key: 'n'; header: string; aggregate: 'sum' }],
      style: { fontSize: 7, header: { fontSize: 9 }, footer: { fontSize: 11 } },
    });

    expect(sizes(report)).toMatchObject({ Head: 9, row: 5, '7': 11, Grand: 11 });
  });

  it('มีผลเฉพาะตารางที่ตั้ง และใช้กับตารางว่างได้', () => {
    const small = { type: 'table' as const, data: [{ a: 'small' }], columns: [{ key: 'a' as const, header: 'S' }], style: { fontSize: 6 } };
    const normal = { type: 'table' as const, data: [{ a: 'normal' }], columns: [{ key: 'a' as const, header: 'L' }] };
    const empty = { ...small, data: [], columns: [{ key: 'a' as const, header: 'E' }], noDataText: 'none' };

    expect(sizes(build({ document, blocks: [small, normal, empty] }))).toMatchObject({
      S: 6, small: 6, L: 10, normal: 10, E: 6, none: 6,
    });
  });

  it.each(['stacked', 'below'] as const)('ตารางย่อย (%s) ใช้ขนาดเดียวกับตารางหลัก เว้นแต่ตั้งเอง', (nestedLayout) => {
    const report = (style?: { fontSize: number }) =>
      sizes(
        build({
          ...table,
          document,
          nestedLayout,
          nested: () => ({
            type: 'table',
            data: [{ d: 'detail', q: 3 }],
            columns: [{ key: 'd', header: 'DHead' }, { key: 'q', header: 'Q', aggregate: 'sum' }],
            summaryLabel: 'DTotal',
            ...(style ? { style } : {}),
          }),
          style: { fontSize: 8 },
        }),
      );

    expect(report()).toMatchObject({ Head: 8, row: 8, DHead: 8, detail: 8, DTotal: 8, Grand: 8 });
    expect(report({ fontSize: 6 })).toMatchObject({ Head: 8, row: 8, DHead: 6, detail: 6, DTotal: 6, Grand: 8 });
  });

  it('ทำให้ตารางที่กว้างเกินหน้าใส่ได้ และ error ก็แนะนำทางนี้', () => {
    const wide = (style?: { fontSize: number }) => () =>
      createKapomReport({
        data: Array.from({ length: 30 }, () => ({ v: '98765.43' })),
        columns: Array.from({ length: 10 }, (_, i) => ({
          type: 'computed' as const, header: `M${i}`, compute: (row: { v: string }) => row.v, aggregate: 'sum' as const,
        })),
        ...(style ? { style } : {}),
      });

    expect(wide()).toThrow(/style: \{ fontSize: 7 \}/);
    expect(wide({ fontSize: 6 })).not.toThrow();
  });

  it('ความสูงที่ประเมินไว้ใช้ขนาดนี้ด้วย: ตารางที่ตรึงก้นหน้าจบใกล้ขอบล่าง', () => {
    const bottomOf = (style?: { fontSize: number }): { pages: number; y: number } => {
      const rows = Array.from({ length: 20 }, (_, i) => ({ a: `r${i}` }));
      const pinned = { type: 'table', data: rows, columns: [{ key: 'a', header: 'A' }], ...(style ? { style } : {}) };
      const { doc } = build({ document, blocks: ['x', { type: 'bottomAnchor', children: [pinned] }] });

      return { pages: doc.getNumberOfPages(), y: pageTexts(doc).flat().at(-1)?.y ?? 0 };
    };

    for (const style of [undefined, { fontSize: 5 }, { fontSize: 14 }]) {
      const { pages, y } = bottomOf(style);
      expect(pages).toBe(1); // เคยประเมินแถวตัวเล็กเตี้ยไป จนแถวท้ายล้นไปหน้า 2
      expect(y).toBeGreaterThan(297 - 15 - 12);
    }
  });

  it.each([0, -1, Number.NaN])('ขนาด %s → error', (fontSize) => {
    expect(() => createKapomReport({ ...table, style: { fontSize } })).toThrow(KapomError);
  });
});
