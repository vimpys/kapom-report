import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureTextBlockHeight, splitTextLines, lineHeightOf } from '../../src/core/text-metrics';
import type { FontConfig } from '../../src/font/font-config';
import { registerFonts } from '../../src/font/register-fonts';
import { wrapThaiParagraph } from '../../src/font/thai-line-break';
import { createKapomReport } from '../../src/index';

const sarabun = new Uint8Array(
  readFileSync(fileURLToPath(new URL('../fixtures/fonts/Sarabun-Regular.ttf', import.meta.url))),
);
const font: FontConfig = { fonts: [{ family: 'S', data: sarabun }] };
const LONG = 'ประเทศไทยมีการพัฒนาระบบรายงานยอดขายอย่างต่อเนื่องเพื่อให้ผู้บริหารตัดสินใจได้รวดเร็วและแม่นยำยิ่งขึ้น';

/** กว้างตัวละ 1 */
const wrap = (text: string, width: number): string[] => wrapThaiParagraph(text, width, (part) => part.length);

afterEach(() => vi.unstubAllGlobals());

describe('wrapThaiParagraph', () => {
  it('พอดีบรรทัด → คืนข้อความเดิมทุกตัว รวมช่องว่างท้าย', () => {
    expect(wrap('รายงาน  ', 8)).toEqual(['รายงาน  ']);
  });

  it('ตัดระหว่างคำ ไม่ตัดกลางคำ', () => {
    expect(wrap('รายงานยอดขาย', 10)).toEqual(['รายงานยอด', 'ขาย']);
  });

  it('ไม่มีตัวอักษรหายหรือเพิ่ม และไม่เกินความกว้าง ทุกความกว้าง', () => {
    for (let width = 4; width < LONG.length; width += 1) {
      const lines = wrap(LONG, width);

      expect(lines.join('')).toBe(LONG);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(width);
    }
  });

  it('คำที่ยาวกว่าบรรทัด: ตัดได้แต่ไม่แยกสระ/วรรณยุกต์ออกจากพยัญชนะ', () => {
    for (const line of wrap('เครื่องดื่มน้ำปั้น', 4)) {
      expect(line).not.toMatch(/^[\u0e30-\u0e3a\u0e45-\u0e4e]/);
      expect(line).not.toMatch(/[\u0e40-\u0e44]$/);
    }
  });

  it('วงเล็บ เครื่องหมาย ๆ และ ฯ ไม่ถูกทิ้งไว้ผิดบรรทัด', () => {
    for (let width = 9; width < 40; width += 1) {
      for (const line of wrap('สินค้าต่าง ๆ (ราคาส่ง) กรุงเทพฯ มีส่วนลด 50% ทุกวัน', width)) {
        expect(line).not.toMatch(/^[)ๆฯ%]/);
        expect(line).not.toMatch(/\($/);
      }
    }
  });

  it('คำอังกฤษและตัวเลขที่ปนอยู่ไม่ถูกตัดกลาง', () => {
    expect(wrap('รุ่น ABC-1234 ราคา 1,234.50 บาท', 13).join('|')).toMatch(/ABC-1234.*1,234\.50/);
  });

  it('runtime ที่ไม่มี Intl.Segmenter: ยังไม่แยกสระ/วรรณยุกต์', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    const lines = wrap(LONG, 12);

    expect(lines.join('')).toBe(LONG);
    expect(lines.filter((line) => /^[\u0e30-\u0e3a\u0e45-\u0e4e]/.test(line))).toEqual([]);
  });
});

describe('ตัดบรรทัดไทย × jsPDF จริง', () => {
  const makeDoc = (): jsPDF => {
    const doc = new jsPDF();
    doc.setFont(registerFonts(doc, font));

    return doc;
  };

  it('เซลล์ตารางตัดระหว่างคำ', () => {
    const { doc } = createKapomReport({ font, columns: [{ key: 'a', header: 'A', width: 40 }], data: [{ a: LONG }] });
    const table = (doc as unknown as { lastAutoTable: { body: { cells: Record<string, { text: string[] }> }[] } }).lastAutoTable;

    expect(table.body[0]?.cells[0]?.text).toEqual([
      'ประเทศไทยมีการพัฒนา',
      'ระบบรายงานยอดขาย',
      'อย่างต่อเนื่องเพื่อให้ผู้',
      'บริหารตัดสินใจได้รวดเร็ว',
      'และแม่นยำยิ่งขึ้น',
    ]);
  });

  it('text block: ความสูงที่วัดตรงกับจำนวนบรรทัดที่วาด และแต่ละบรรทัดไม่ล้น', () => {
    const doc = makeDoc();
    const lines = splitTextLines(doc, LONG, 14, 50);
    doc.setFontSize(14);

    expect(measureTextBlockHeight(doc, LONG, 14, 50)).toBeCloseTo(lines.length * lineHeightOf(doc, 14));
    for (const line of lines) expect(doc.getTextWidth(line)).toBeLessThanOrEqual(50);
  });

  it('ข้อความที่ไม่มีไทยตัดเหมือน jsPDF เดิมทุกกรณี', () => {
    const plain = new jsPDF();
    const doc = new jsPDF();
    registerFonts(doc, font);
    const text = 'The quick brown fox  jumps\nover Supercalifragilisticexpialidocious dogs';

    for (const width of [10, 25, 60]) {
      expect(doc.splitTextToSize(text, width)).toEqual(plain.splitTextToSize(text, width));
    }
  });

  it('ย่อหน้าหลายบรรทัดคงการขึ้นบรรทัดเดิม รวมบรรทัดว่าง', () => {
    expect(makeDoc().splitTextToSize('ที่นี่\n\nABC', 100)).toEqual(['ที่นี่', '', 'ABC']);
  });
});
