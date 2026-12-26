import { describe, expect, it } from 'vitest';
import { createKapomReport, KapomError, reportBuilder } from '../../src/index';
import type { BookmarkInput, ReportNodeInput } from '../../src/index';
import { registerBlockType } from '../../src/advanced';
import type { MeasurableBlock } from '../../src/advanced';
import { outlineTitles, readOutline } from '../helpers/read-outline';

interface Sale {
  region: string;
  category: string;
  amount: number;
}

const sales: Sale[] = [
  { region: 'North', category: 'Drink', amount: 1 },
  { region: 'North', category: 'Food', amount: 2 },
  { region: 'South', category: 'Drink', amount: 3 },
];

const grouped = (bookmarks: BookmarkInput | undefined, data = sales) =>
  createKapomReport<Sale>({
    columns: [{ key: 'category', header: 'Category' }, { key: 'amount', header: 'Amount', aggregate: 'sum' }],
    data,
    group: ['region', 'category'],
    ...(bookmarks !== undefined ? { bookmarks } : {}),
  }).doc;

const blocks = (nodes: ReportNodeInput[]) => createKapomReport({ blocks: nodes, bookmarks: true }).doc;

describe('bookmarks', () => {
  it('ไม่ตั้ง หรือ false = ไม่มี outline ใน PDF', () => {
    expect(readOutline(grouped(undefined))).toEqual([]);
    expect(readOutline(grouped(false))).toEqual([]);
  });

  it('true = group ทุกระดับ ซ้อนตามโครงสร้าง', () => {
    expect(outlineTitles(readOutline(grouped(true)))).toEqual([
      'North',
      '  Drink',
      '  Food',
      'South',
      '  Drink',
    ]);
  });

  it('groupDepth จำกัดจำนวนระดับ', () => {
    expect(outlineTitles(readOutline(grouped({ groupDepth: 1 })))).toEqual(['North', 'South']);
    expect(readOutline(grouped({ groupDepth: 0 }))).toEqual([]);
  });

  it.each([-1, 1.5, NaN])('groupDepth %s ไม่ถูกต้อง → throw', (groupDepth) => {
    expect(() => grouped({ groupDepth })).toThrow(KapomError);
  });

  it('group ที่อยู่หน้าเดียวกันชี้คนละตำแหน่ง ไม่ใช่หัวหน้ากระดาษ', () => {
    const [north, south] = readOutline(grouped(true));
    expect(north?.page).toBe(1);
    expect(south?.page).toBe(1);
    expect(north?.y).toBeCloseTo(15, 1); // margin บน — band แรกของรายงาน
    expect(south?.y).toBeGreaterThan((north?.y ?? 0) + 20);
  });

  it('group ที่ข้ามหน้าชี้หน้าที่ band ถูกวาดจริง', () => {
    const data = ['A', 'B', 'C'].flatMap((region) =>
      Array.from({ length: 60 }, (_, i) => ({ region, category: 'x', amount: i })),
    );
    const doc = grouped({ groupDepth: 1 }, data);
    const items = readOutline(doc);
    expect(items.map((item) => item.title)).toEqual(['A', 'B', 'C']);

    // หาหน้าจริงจาก content stream ของแต่ละหน้า (font มาตรฐาน = ข้อความอ่านได้ตรงๆ)
    const pages = (doc.internal as unknown as { pages: (string[] | null)[] }).pages;
    for (const item of items) {
      expect(pages[item.page]?.join('\n')).toContain(`(${item.title}) Tj`);
    }

    expect(items[2]?.page).toBeGreaterThan(1);
  });

  it('section ใช้ name เป็นค่าเริ่มต้น, bookmark ตั้งเองได้, false = ข้ามแต่ลูกยังอยู่', () => {
    const child = (name: string): ReportNodeInput => ({ type: 'section', name, children: ['x'] });
    const doc = blocks([
      { type: 'section', name: 'sales', children: ['x', child('inner')] },
      { type: 'section', name: 'exp', bookmark: 'ค่าใช้จ่าย (รวม) \\', children: ['x'] },
      { type: 'section', name: 'cover', bookmark: false, children: [child('promoted')] },
    ]);
    expect(outlineTitles(readOutline(doc))).toEqual(['sales', '  inner', 'ค่าใช้จ่าย (รวม) \\', 'promoted']);
  });

  it('เนื้อหาแรกของ section ถูกดันไปหน้าใหม่ → bookmark ตามไปด้วย', () => {
    const doc = blocks([
      { type: 'spacer', height: 200 },
      // ลูกแรกเตี้ย (ไม่ดัน) แต่เป็น section ซ้อนที่ขึ้นหน้าใหม่เอง
      { type: 'section', name: 'outer', children: [{ type: 'section', name: 'inner', breakBefore: true, children: ['x'] }] },
    ]);
    const [outer] = readOutline(doc);
    expect(outer?.page).toBe(2);
    expect(outer?.y).toBeCloseTo(15, 1);
    expect(outer?.children[0]).toMatchObject({ page: 2 });
  });

  it('section ที่เริ่มด้วยตารางยาวชี้จุดเริ่มตาราง ไม่ใช่จุดจบ', () => {
    const doc = blocks([
      'intro',
      {
        type: 'section',
        name: 'long',
        children: [
          {
            type: 'table',
            columns: [{ type: 'data', key: 'n' as never, header: 'N' }],
            data: Array.from({ length: 200 }, (_, n) => ({ n })),
          },
        ],
      },
      { type: 'section', name: 'empty', children: [] },
    ]);
    const [long, empty] = readOutline(doc);
    expect(doc.getNumberOfPages()).toBeGreaterThan(3);
    expect(long?.page).toBeLessThanOrEqual(2);
    expect(empty?.page).toBe(doc.getNumberOfPages());
  });

  it.each([
    ['แถวบรรทัดเดียว', 'first'],
    ['แถวแรกสูงหลายบรรทัด', 'first\n2\n3\n4\n5\n6\n7\n8'],
  ])('ตารางเริ่มตรงไหนของหน้าก็ตาม bookmark ชี้หน้าที่มีหัวตาราง (%s)', (_name, firstCell) => {
    for (let height = 180; height <= 266; height += 2) {
      const doc = blocks([
        { type: 'spacer', height },
        {
          type: 'section',
          name: 's',
          children: [
            {
              type: 'table',
              columns: [{ type: 'data', key: 'n' as never, header: 'HEAD', aggregate: 'count' }],
              data: Array.from({ length: 60 }, (_, i) => ({ n: i === 0 ? firstCell : `r${i}` })),
            },
          ],
        },
      ]);
      const pages = (doc.internal as unknown as { pages: (string[] | null)[] }).pages;
      const firstHead = pages.findIndex((page) => page?.join('\n').includes('(HEAD) Tj'));
      expect(readOutline(doc)[0]?.page, `spacer ${height}`).toBe(firstHead);
    }
  });

  it('เอกสารเข้ารหัส: ชื่อถูกเข้ารหัสด้วย key ของเอกสาร', () => {
    const doc = createKapomReport({
      blocks: [{ type: 'section', name: 'ยอดขาย', children: ['x'] }],
      bookmarks: true,
      document: { encryption: { userPassword: 'u', ownerPassword: 'o', userPermissions: ['print'] } },
    }).doc;
    expect(outlineTitles(readOutline(doc))).toEqual(['ยอดขาย']);
    // ต้องไม่มีชื่อแบบไม่เข้ารหัสหลุดอยู่ในไฟล์
    expect(Buffer.from(doc.output('arraybuffer')).toString('latin1')).not.toContain('<feff');
  });

  it('รายการที่ผู้ใช้เพิ่มผ่าน doc.outline เองยังใช้ได้ และชี้หัวหน้ากระดาษตามเดิม', () => {
    const doc = grouped({ groupDepth: 1 });
    doc.outline.add(null, 'mine', { pageNumber: 1 });
    const items = readOutline(doc);
    expect(items.map((item) => item.title)).toEqual(['North', 'South', 'mine']);
    expect(items[2]?.y).toBeCloseTo(0, 1);
  });

  it('ตารางลูกของ master-detail ไม่เพิ่ม bookmark', () => {
    const doc = createKapomReport({
      columns: [{ key: 'id', header: 'ID' }],
      data: [{ id: 1 }, { id: 2 }],
      nestedLayout: 'below',
      nested: () => ({
        type: 'table' as const,
        columns: [{ key: 'amount', header: 'Amount' }],
        data: sales,
        group: { by: 'region' },
      }) as never,
      bookmarks: true,
    }).doc;
    expect(readOutline(doc)).toEqual([]);
  });

  it('custom block เพิ่ม bookmark เองได้; อยู่ใน page band ไม่ซ้ำทุกหน้า', () => {
    const block: MeasurableBlock = {
      measureHeight: () => 5,
      render: (ctx) => {
        ctx.bookmark({ title: ' custom\n title ' });
        ctx.advanceY(5);
      },
    };
    registerBlockType('bookmark-test', () => block);
    const node = { type: 'bookmark-test' } as unknown as ReportNodeInput;

    const report = reportBuilder().bookmarks().content(node, { type: 'pageBreak' }, 'page 2');
    report.pageHeader.addBlock(node);
    expect(outlineTitles(readOutline(report.build().doc))).toEqual(['custom title']);
  });
});
