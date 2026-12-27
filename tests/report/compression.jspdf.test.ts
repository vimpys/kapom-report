import { inflateSync } from 'node:zlib';
import type { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import { createKapomReport, reportBuilder } from '../../src/index';

const columns = [
  { key: 'id', header: 'ID' },
  { key: 'name', header: 'Name' },
] as const;
const data = Array.from({ length: 200 }, (_, id) => ({ id, name: `Item ${id}` }));

const toText = (doc: jsPDF): string => Buffer.from(doc.output('arraybuffer')).toString('latin1');

/** เนื้อหาของแต่ละหน้าตามลำดับ คลายบีบอัดแล้ว */
function pageContents(pdf: string): string[] {
  return [...pdf.matchAll(/<<([^>]*)>>\nstream\n([\s\S]*?)\nendstream/g)]
    .map(([, dictionary = '', body = '']) =>
      dictionary.includes('/FlateDecode') ? inflateSync(Buffer.from(body, 'latin1')).toString('latin1') : body,
    )
    .filter((content) => content.includes('BT'))
    .map((content) => content.trim());
}

describe('บีบอัด PDF เป็นค่าเริ่มต้น', () => {
  const compressed = toText(createKapomReport({ columns, data }).doc);
  const plain = toText(createKapomReport({ columns, data, document: { compress: false } }).doc);

  it('ไม่ตั้งอะไร → บีบอัด และเล็กกว่าอย่างน้อย 4 เท่า', () => {
    expect(compressed).toContain('/FlateDecode');
    expect(compressed.length * 4).toBeLessThan(plain.length);
  });

  it('เนื้อหาทุกหน้าเหมือนแบบไม่บีบอัดทุกตัวอักษร', () => {
    const pages = pageContents(plain);

    expect(pages.length).toBeGreaterThan(1);
    expect(pageContents(compressed)).toEqual(pages);
  });

  it('compress: false → อ่านข้อความในไฟล์ได้ตรงๆ', () => {
    expect(plain).not.toContain('/FlateDecode');
    expect(plain).toContain('(Item 199) Tj');
  });

  it('ตั้ง option อื่นของ document ไม่ทำให้การบีบอัดหาย', () => {
    const { doc } = createKapomReport({ columns, data, document: { orientation: 'landscape' } });

    expect(toText(doc)).toContain('/FlateDecode');
  });

  it('builder ใช้ค่าเริ่มต้นเดียวกัน และปิดได้ผ่าน pageSetup', () => {
    const build = () => reportBuilder<(typeof data)[number]>().table({ columns: [...columns], data });

    expect(toText(build().build().doc)).toContain('/FlateDecode');
    expect(toText(build().pageSetup({ compress: false }).build().doc)).not.toContain('/FlateDecode');
  });
});
