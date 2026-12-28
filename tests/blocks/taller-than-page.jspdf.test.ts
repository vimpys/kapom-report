import { describe, expect, it } from 'vitest';
import { createKapomReport } from '../../src/index';
import type { ReportNodeInput } from '../../src/index';
import { pageTexts } from '../helpers/page-texts';

const CONTENT_BOTTOM = 297 - 15;
const plain = { document: { compress: false } } as const;
const build = (...blocks: ReportNodeInput[]) => createKapomReport({ blocks, ...plain }).doc;
const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('เนื้อหาที่สูงเกินหนึ่งหน้า', () => {
  it.each(['left', 'center', 'right'] as const)('text (%s) ไหลต่อหน้าถัดไป ครบทุกบรรทัด ไม่เลยขอบล่าง', (align) => {
    const pages = pageTexts(build('before', { type: 'text', content: lines.join('\n'), align }, 'after'));

    expect(pages.length).toBeGreaterThan(2);
    expect(pages.flat().map((item) => item.text)).toEqual(['before', ...lines, 'after']);
    expect(Math.max(...pages.flat().map((item) => item.y))).toBeLessThanOrEqual(CONTENT_BOTTOM + 0.01);
    expect(pages[0]?.map((item) => item.text)).toContain('line 0'); // เริ่มต่อจากของเดิม ไม่ทิ้งหน้าแรกว่าง
  });

  it('keyValue ไหลต่อหน้าถัดไป คู่ label/value อยู่บรรทัดเดียวกัน', () => {
    const rows = lines.map((line, i): [string, string] => [line, `value ${i}`]);
    const texts = pageTexts(build({ type: 'keyValue', rows })).flat();

    expect(texts.map((item) => item.text)).toEqual(rows.flat());
    expect(Math.max(...texts.map((item) => item.y))).toBeLessThanOrEqual(CONTENT_BOTTOM + 0.01);
    for (let i = 0; i < texts.length; i += 2) expect(texts[i]?.y).toBe(texts[i + 1]?.y);
  });

  it('text ที่พอดีในหน้าเดียวยังไม่ถูกแบ่ง — ย้ายไปทั้งก้อนเหมือนเดิม', () => {
    const half = lines.slice(0, 40).join('\n');
    const pages = pageTexts(build(half, half));

    expect(pages.map((page) => page.length)).toEqual([40, 40]);
  });

  it('bottomAnchor ที่สูงเกินหน้าไหลเหมือนเนื้อหาปกติ', () => {
    const texts = pageTexts(build({ type: 'bottomAnchor', children: lines })).flat();

    expect(texts).toHaveLength(lines.length);
    expect(Math.max(...texts.map((item) => item.y))).toBeLessThanOrEqual(CONTENT_BOTTOM + 0.01);
  });

  it('รูปสูงเกินหน้าถูกย่อให้พอดี ไม่เสียสัดส่วน', () => {
    const doc = build({ type: 'image', data: PNG, format: 'PNG', width: 100, height: 534 });
    const page = (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n') ?? '';
    const [, width, height] = /([\d.]+) 0 0 ([\d.]+) [\d.]+ [\d.]+ cm/.exec(page) ?? [];

    expect(Number(height) / doc.internal.scaleFactor).toBeCloseTo(267, 1);
    expect(Number(width) / doc.internal.scaleFactor).toBeCloseTo(50, 1);
  });

  it('page header ที่สูงกว่าพื้นที่เนื้อหายังวาดได้ครบเหมือนเดิม', () => {
    const header = lines.slice(0, 38).join('\n');
    const { doc } = createKapomReport({ blocks: ['body'], pageHeader: { children: [header] }, ...plain });

    expect(pageTexts(doc).map((page) => page.length)).toEqual([39]);
  });
});
