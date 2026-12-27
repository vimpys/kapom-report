import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import { describe, expect, it, vi } from 'vitest';
import { cacheFontList } from '../../src/font/font-list-cache';
import { createKapomReport } from '../../src/index';

const sarabun = readFileSync(fileURLToPath(new URL('../fixtures/fonts/Sarabun-Regular.ttf', import.meta.url)));

describe('cacheFontList', () => {
  it('รายการเหมือนของ jsPDF แต่สร้างครั้งเดียว', () => {
    const doc = new jsPDF();
    const build = vi.spyOn(doc, 'getFontList');
    cacheFontList(doc);

    expect(doc.getFontList()).toEqual(new jsPDF().getFontList());
    doc.getFontList();
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('ฟอนต์ที่เพิ่มทีหลังโผล่ในรายการทันที', () => {
    const doc = new jsPDF();
    cacheFontList(doc);
    expect(doc.getFontList()).not.toHaveProperty('S');

    doc.addFileToVFS('S.ttf', sarabun.toString('base64'));
    doc.addFont('S.ttf', 'S', 'normal');
    expect(doc.getFontList()['S']).toEqual(['normal']);

    doc.addFont('S.ttf', 'S', 'bold');
    expect(doc.getFontList()['S']).toEqual(['normal', 'bold']);
  });

  it('แต่ละเอกสารมีรายการของตัวเอง', () => {
    const fonts = [{ family: 'S', data: new Uint8Array(sarabun) }] as const;
    const base = { columns: [{ key: 'a', header: 'A' }], data: [{ a: 1 }] } as const;

    expect(createKapomReport({ ...base, font: { fonts } }).doc.getFontList()).toHaveProperty('S');
    expect(createKapomReport(base).doc.getFontList()).not.toHaveProperty('S');
  });
});
