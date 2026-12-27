import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createKapomReport, KapomFontError, reportBuilder } from '../../src/index';
import type { KapomReport } from '../../src/index';
import { defaultFilename } from '../../src/report/default-filename';
import { headerFromKey, inferColumns } from '../../src/report/infer-columns';

const plain = { document: { compress: false } } as const;
const printed = (report: KapomReport): string[] =>
  [...report.doc.output().matchAll(/\((.*?)\) Tj/g)].map(([, text = '']) => text);

describe('ไม่ใส่ columns', () => {
  it('{ data } อย่างเดียวได้ตารางครบทุก key ตามลำดับ', () => {
    const data = [{ product: 'Latte', unitPrice: 3.5 }, { product: 'Mocha', unitPrice: 4 }];

    expect(printed(createKapomReport({ data, ...plain }))).toEqual(['Product', 'Unit Price', 'Latte', '3.5', 'Mocha', '4']);
    expect(printed(reportBuilder<(typeof data)[number]>().table({ data }).pageSetup({ compress: false }).build())).toContain('Unit Price');
  });

  it('key ที่มีแค่บางแถวไม่หาย', () => {
    const data: { a: number; note?: string }[] = [{ a: 1 }, { a: 2, note: 'x' }];

    expect(inferColumns(data).map((column) => column.header)).toEqual(['A', 'Note']);
  });

  it('ไม่มีข้อมูลเลย → ยังได้หน้าที่บอกว่า No data', () => {
    expect(printed(createKapomReport({ data: [], ...plain })).filter((text) => text !== '')).toEqual(['No data']);
  });

  it.each([
    ['unitPrice', 'Unit Price'],
    ['unit_price', 'Unit Price'],
    ['unit-price', 'Unit Price'],
    ['orderID', 'Order ID'],
    ['VATRate', 'VAT Rate'],
    ['line2Total', 'Line2 Total'],
    ['ยอดขาย', 'ยอดขาย'],
  ])('%s → %s', (key, header) => {
    expect(headerFromKey(key)).toBe(header);
  });

  it('config ผิดรูปแบบบอกเหตุผลที่อ่านรู้เรื่อง', () => {
    // จำลองผู้เรียกจาก JavaScript ที่ไม่มี type คอยห้าม
    expect(() => createKapomReport({} as { data: object[] })).toThrow(/`data` must be an array of rows/);
    expect(() => createKapomReport({ data: ['a'] })).toThrow(/row 1: expected an object/);
  });
});

describe('save() ไม่ใส่ชื่อไฟล์', () => {
  const home = process.cwd();
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kapom-save-'));
    process.chdir(dir);
  });

  afterEach(() => {
    process.chdir(home);
    rmSync(dir, { recursive: true, force: true });
  });

  it('เขียนไฟล์ตามชื่อรายงาน ทั้งสองแบบของ API', () => {
    const data = [{ a: 1 }];
    createKapomReport({ title: 'Object form', data }).save();
    reportBuilder<{ a: number }>().title('Builder form').table({ data }).save();
    createKapomReport({ data }).save();

    expect(readdirSync(dir).sort()).toEqual(['Builder form.pdf', 'Object form.pdf', 'report.pdf']);
  });

  it.each([
    ['Monthly Sales', 'Monthly Sales.pdf'],
    ['ยอดขาย ก.ค. 2569', 'ยอดขาย ก.ค. 2569.pdf'],
    ['Q1/Q2: "A" <b>?', 'Q1 Q2 A b.pdf'],
    ['../../etc/passwd', 'etc passwd.pdf'],
    ['a\nb', 'a b.pdf'],
    ['CON', 'report.pdf'],
    [' .. ', 'report.pdf'],
    ['', 'report.pdf'],
    [undefined, 'report.pdf'],
  ])('title %j → %s', (title, filename) => {
    expect(defaultFilename(title)).toBe(filename);
  });

  it('title ยาวมากถูกตัดให้ระบบไฟล์รับได้', () => {
    expect(Buffer.byteLength(defaultFilename('ก'.repeat(500)))).toBeLessThan(255);
  });
});

describe('ชื่อฟอนต์ที่ไม่ได้ลงทะเบียน', () => {
  const data = [{ a: 'x' }];

  it('throw พร้อมรายชื่อที่ใช้ได้ ทั้งในตารางและ text', () => {
    const typo = /font 'Helvetika' is not registered — available: Helvetica, Courier, Times, ZapfDingbats, Symbol\./;

    expect(() => createKapomReport({ data, typography: { detailRow: { fontFamily: 'Helvetika' } } })).toThrow(KapomFontError);
    expect(() => createKapomReport({ data, typography: { detailRow: { fontFamily: 'Helvetika' } } })).toThrow(typo);
    expect(() =>
      createKapomReport({ blocks: [{ type: 'text', content: 'x', style: { fontFamily: 'Helvetika' } }] }),
    ).toThrow(typo);
  });

  it('ชื่อฟอนต์ในตัวใช้ตัวพิมพ์ไหนก็ได้ และ setFont(undefined, …) ของ jsPDF ยังใช้ได้', () => {
    const { doc } = createKapomReport({ data, typography: { detailRow: { fontFamily: 'Courier' } } });

    expect(() => doc.setFont(undefined as unknown as string, 'bold')).not.toThrow();
  });
});
