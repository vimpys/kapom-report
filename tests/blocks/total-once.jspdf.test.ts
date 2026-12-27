import type { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import { createKapomReport } from '../../src/index';

interface Row {
  region: string;
  team: string;
  name: string;
  qty: number;
}

const rows = (count: number, region = 'North', team = 'A'): Row[] =>
  Array.from({ length: count }, (_, i) => ({ region, team, name: `${region}${team}-${i + 1}.`, qty: 1 }));

const columns = [
  { key: 'name' as const, header: 'Name' },
  { key: 'qty' as const, header: 'Qty', aggregate: 'sum' as const },
];

/** หน้า (เริ่มที่ 1) ที่มีข้อความนี้ — ซ้ำในหน้าเดียวกันนับซ้ำ */
function pagesWith(doc: jsPDF, text: string): number[] {
  const pages = (doc.internal as unknown as { pages: (string[] | undefined)[] }).pages;

  return pages.flatMap((content, page) =>
    (content ?? []).flatMap((operators) => operators.split(`(${text})`).slice(1).map(() => page)),
  );
}

describe('แถวรวมพิมพ์ครั้งเดียว ตรงที่ตาราง/กลุ่มจบ', () => {
  it('ตารางธรรมดาหลายหน้า: ยอดรวมอยู่หน้าสุดท้ายหน้าเดียว ส่วนหัวตารางยังซ้ำทุกหน้า', () => {
    const { doc } = createKapomReport({ columns, data: rows(100) });
    const pageCount = doc.getNumberOfPages();
    expect(pageCount).toBeGreaterThan(2);
    expect(pagesWith(doc, 'Total')).toEqual([pageCount]);
    expect(pagesWith(doc, 'Name')).toHaveLength(pageCount);
  });

  it('กลุ่มที่ข้ามหน้า: ยอดของแต่ละกลุ่มอยู่หน้าเดียวกับแถวสุดท้ายของกลุ่ม', () => {
    const data = [...rows(60), ...rows(70, 'South')];
    const { doc } = createKapomReport({ columns, data, group: 'region' });
    expect(pagesWith(doc, 'Total North')).toEqual(pagesWith(doc, 'NorthA-60.'));
    expect(pagesWith(doc, 'Total South')).toEqual(pagesWith(doc, 'SouthA-70.'));
  });

  it('กลุ่มซ้อน: ทุกชั้นพิมพ์ครั้งเดียว', () => {
    const data = [...rows(60), ...rows(60, 'North', 'B')];
    const { doc } = createKapomReport({ columns, data, group: ['region', 'team'] });
    for (const label of ['Total A', 'Total B', 'Total North']) expect(pagesWith(doc, label)).toHaveLength(1);
  });

  it('ไม่ว่าตารางจะจบตรงไหนของหน้า ยอดรวมไม่หลุดไปอยู่หน้าเดียวลำพัง และไม่มีแถวหาย', () => {
    for (let count = 25; count <= 75; count += 1) {
      const { doc } = createKapomReport({ columns, data: rows(count) });
      expect(pagesWith(doc, 'Total'), `${count} rows`).toEqual(pagesWith(doc, `NorthA-${count}.`));
      for (const { name } of rows(count)) expect(pagesWith(doc, name)).toHaveLength(1);
    }
  });
});
