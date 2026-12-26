import { describe, expect, it } from 'vitest';
import type { jsPDF } from 'jspdf';
import { createKapomReport } from '../../src/index';
import type { KapomTableInput, ReportNodeInput } from '../../src/index';
import { resolveTableNode } from '../../src/advanced';

interface Row {
  g: string;
  h: string;
  n: string;
}

const rows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ g: `g${i % 3}`, h: `h${i % 2}`, n: `n${i}` }));

/** ข้อความที่วาดจริงบนแต่ละหน้า (font มาตรฐาน = อ่านจาก content stream ได้ตรงๆ) */
function textsByPage(doc: jsPDF): string[][] {
  const pages = (doc.internal as unknown as { pages: (string[] | null)[] }).pages;

  return pages.slice(1).map((page) => [...(page ?? []).join('\n').matchAll(/\((.*?)\) Tj/g)].map((m) => m[1] ?? ''));
}

const base = { columns: [{ key: 'g', header: 'G' }, { key: 'n', header: 'N' }] } satisfies Partial<KapomTableInput<Row>>;
const detail = () => ({ type: 'table', columns: [{ type: 'data', key: 'n', header: 'CHILD' }], data: rows(4) }) as never;

const table = (count: number): ReportNodeInput<Row> => ({
  type: 'table',
  columns: [{ type: 'data', key: 'g', header: 'G' }, { type: 'data', key: 'n', header: 'N' }],
  data: rows(count),
});

const text = (count: number): ReportNodeInput<Row>[] => Array.from({ length: count }, (_, i) => `line${i}`);

describe('ตารางยาวเริ่มในที่ว่างของหน้าปัจจุบัน ไม่ถูกดันทั้งตารางไปหน้าใหม่', () => {
  it.each<[string, KapomTableInput<Row>]>([
    ['flat', { ...base, data: rows(100) }],
    ['group', { ...base, data: rows(100), group: 'g' }],
    ['nested group', { ...base, data: rows(100), group: ['g', 'h'] }],
    ['master-detail stacked', { ...base, data: rows(30), nested: detail }],
    ['master-detail below', { ...base, data: rows(30), nested: detail, nestedLayout: 'below' }],
  ])('%s: ข้อมูลแถวแรกอยู่หน้าเดียวกับชื่อรายงาน', (_name, config) => {
    const { doc } = createKapomReport<Row>({ title: 'TITLE', ...config });
    const [first] = textsByPage(doc);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(first).toContain('TITLE');
    expect(first).toContain('n0');
  });

  it('ตารางใน section/stack ก็เริ่มต่อจากหัวข้อ', () => {
    const { doc } = createKapomReport<Row>({
      blocks: ['INTRO', { type: 'section', name: 's', children: ['HEADING', { type: 'stack', children: [table(100)] }] }],
    });
    expect(textsByPage(doc)[0]).toEqual(expect.arrayContaining(['INTRO', 'HEADING', 'n0']));
  });

  it.each([
    ['flat', {}],
    ['group', { group: 'g' as const }],
    ['aggregate', { columns: [{ key: 'g' as const, header: 'G' }, { key: 'n' as const, header: 'N', aggregate: 'count' as const }] }],
  ])('%s: ไม่มีหัวตารางค้างท้ายหน้าโดยไม่มีแถวข้อมูล ไม่ว่าจะเริ่มตรงไหนของหน้า', (_name, extra) => {
    for (let height = 200; height <= 266; height += 1) {
      const { doc } = createKapomReport<Row>({
        blocks: [{ type: 'spacer', height }, { type: 'section', name: 's', children: [tableFrom({ ...base, data: rows(40), ...extra })] }],
      });
      const [first] = textsByPage(doc);
      if (first?.includes('N')) expect(first, `spacer ${height}`).toContain('n0');
    }
  });

  it('หัวข้อใน section ไม่ถูกทิ้งไว้ท้ายหน้าคนเดียว', () => {
    for (let height = 200; height <= 266; height += 1) {
      const { doc } = createKapomReport<Row>({
        blocks: [{ type: 'spacer', height }, { type: 'section', name: 's', children: ['HEADING', table(100)] }],
      });
      const page = textsByPage(doc).find((texts) => texts.includes('HEADING'));
      expect(page, `spacer ${height}`).toContain('n0');
    }
  });

  it('section ที่ไม่มีบล็อกแบ่งหน้าเองยังอยู่ด้วยกันทั้งก้อน', () => {
    const { doc } = createKapomReport<Row>({
      blocks: [{ type: 'spacer', height: 250 }, { type: 'section', name: 's', children: text(6) }],
    });
    expect(textsByPage(doc)[1]).toEqual(text(6));
  });
});

/** facade shorthand → TableNode เพื่อวางใน blocks tree */
function tableFrom(config: KapomTableInput<Row>): ReportNodeInput<Row> {
  return resolveTableNode(config);
}
