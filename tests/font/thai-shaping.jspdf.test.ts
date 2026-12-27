import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import { drawText } from '../../src/core/draw-text';
import { createLayoutShaper } from '../../src/font/opentype-layout';
import { registerFonts } from '../../src/font/register-fonts';
import { createKapomReport } from '../../src/index';

const fontsDir = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/fonts');
const sarabun = new Uint8Array(readFileSync(join(fontsDir, 'Sarabun-Regular.ttf')));
const sarabunBold = new Uint8Array(readFileSync(join(fontsDir, 'Sarabun-Bold.ttf')));

/** เปลี่ยนชื่อ/ชี้ offset ของตารางในฟอนต์ เพื่อจำลองฟอนต์ที่ไม่มีหรือเสีย */
function patchTable(tag: string, patch: (view: DataView, record: number) => void) {
  const font = sarabun.slice();
  const view = new DataView(font.buffer);
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const record = 12 + 16 * i;
    if (String.fromCharCode(...font.subarray(record, record + 4)) === tag) patch(view, record);
  }

  return font;
}

function draw(text: string, data: Uint8Array<ArrayBuffer> = sarabun, register = true): string {
  const doc = new jsPDF({ unit: 'pt' });
  if (register) {
    registerFonts(doc, { fonts: [{ family: 'S', data }] });
  } else {
    doc.addFileToVFS('s.ttf', Buffer.from(data).toString('base64'));
    doc.addFont('s.ttf', 'S', 'normal');
  }

  doc.setFont('S');
  doc.setFontSize(10);
  drawText(doc, text, 20, 40);

  return /Td\n([\s\S]*?)ET/.exec(doc.output())?.[1]?.trim() ?? '';
}

/**
 * ค่าที่คาดหวังเทียบกับ HarfBuzz ไว้แล้ว (ผ่าน MuPDF, ทุกพยัญชนะ × สระ × วรรณยุกต์ ของ Sarabun ทั้งสองน้ำหนัก)
 * glyph ของ Sarabun: 02df = ไม้เอก, 02e0 = ไม้เอกตัวสูง, 02f2 = สระอี, 02e2/02e3/02e4 = ไม้โท ปกติ/สูง/หลบหาง ป
 */
describe('Thai shaping — ข้อความที่เขียนลง PDF', () => {
  it('jsPDF เปล่าวางไม้เอกตัวต่ำทับสระ (บั๊กที่แก้ — ถ้าเทสต์นี้พัง jsPDF อาจแก้เองแล้ว)', () => {
    expect(draw('ที่', sarabun, false)).toBe('<01cc02f202df> Tj');
  });

  it('สระบน + วรรณยุกต์: เปลี่ยนเป็นตัวสูงและขยับเข้าที่ แล้วคืนตำแหน่งให้ตัวถัดไป', () => {
    expect(draw('ที่')).toBe('<01cc> Tj [10<02f2>1<02e0>-11] TJ <> Tj');
    expect(draw('ที่นี่ A')).toBe('<01cc> Tj [10<02f2>1<02e0>-11<01ce02f2>1<02e0>-1] TJ <00030004> Tj');
  });

  it('สระอำ + วรรณยุกต์: วรรณยุกต์อยู่เหนือวงกลม และสระอำยังเป็น glyph เดียว', () => {
    expect(draw('น้ำ')).toBe('<01ce> Tj -0.56 Ts [15<02e3>] TJ 0 Ts [-15] TJ <01e9> Tj');
  });

  it('พยัญชนะหางสูง: วรรณยุกต์หลบหาง', () => {
    expect(draw('ป้า')).toBe('<01d002e401e8> Tj');
  });

  it('ข้อความที่ไม่ต้องขยับเหมือน jsPDF ทุกไบต์', () => {
    for (const text of ['Total 1,234.00', 'ราคา', 'น้']) {
      expect(draw(text)).toBe(draw(text, sarabun, false));
    }
  });

  it('ฟอนต์ที่ไม่มี GPOS หรือตารางเสีย = วาดแบบเดิม ไม่ throw', () => {
    const missing = patchTable('GPOS', (view, record) => view.setUint8(record, 0x58));
    const damaged = patchTable('GPOS', (view, record) => view.setUint32(record + 8, sarabun.length - 2));
    expect(draw('ที่', missing)).toBe('<01cc02f202df> Tj');
    expect(draw('ที่', damaged)).toBe('<01cc02f202df> Tj');
  });

  it('ลงทะเบียนฟอนต์ซ้ำบน doc เดิมไม่ขยับซ้ำสอง', () => {
    const doc = new jsPDF({ unit: 'pt' });
    registerFonts(doc, { fonts: [{ family: 'A', data: sarabun }] });
    registerFonts(doc, { fonts: [{ family: 'B', data: sarabun }] });
    doc.setFont('B');
    drawText(doc, 'ที่', 20, 40);
    expect(doc.output().match(/TJ/g)).toHaveLength(1);
  });

  it('ตัวสูงถูกฝังในไฟล์และ copy ออกมาเป็นไม้เอกเดิม', () => {
    const doc = new jsPDF();
    registerFonts(doc, { fonts: [{ family: 'S', data: sarabun }] });
    doc.setFont('S');
    drawText(doc, 'ที่', 20, 40);
    expect(doc.output()).toContain('<02e0><0e48>');
  });

  it('ใช้กับทุกอย่างที่รายงานวาด: หัวเรื่อง เซลล์ตาราง หัวกลุ่ม เลขหน้า ลายน้ำ', () => {
    const { doc } = createKapomReport({
      document: { compress: false }, // เทสต์นี้อ่านข้อความในหน้าตรงๆ
      font: { fonts: [{ family: 'S', data: sarabun }, { family: 'S', data: sarabunBold, style: 'bold' }] },
      title: 'ที่',
      columns: [{ key: 'name', header: 'ที่' }],
      data: [{ name: 'ที่', group: 'ที่' }],
      group: 'group',
      pageNumber: { format: 'ที่ {pageNumber}' },
      watermark: { text: 'ที่', showOnFirstPage: true },
    });
    const pdf = doc.output();
    expect(pdf).not.toContain('02f202df');
    // title, group band, head, cell, watermark, page number
    expect(pdf.match(/02e0>-?\d/g)).toHaveLength(6);
  });
});

describe('createLayoutShaper', () => {
  it('ฟอนต์ที่ไม่มี GPOS หรือ GDEF = undefined', () => {
    for (const tag of ['GPOS', 'GDEF']) {
      expect(createLayoutShaper(patchTable(tag, (view, record) => view.setUint8(record, 0x58)))).toBeUndefined();
    }
  });
});
