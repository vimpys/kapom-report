import { describe, expect, it } from 'vitest';
import { bignumberNumeric } from '../../src/numeric/bignumber';
import { createKapomReport } from '../../src/index';
import type { KapomColumnInput, KapomTableInput } from '../../src/index';
import type { PageText } from '../helpers/page-texts';
import { pageTexts } from '../helpers/page-texts';

interface Row {
  id: string;
  note: string;
  amount: number | null;
  group?: string;
}

const CONTENT_BOTTOM = 297 - 15;

const columns: KapomColumnInput<Row>[] = [
  { key: 'id', header: 'ID', width: 30 },
  { key: 'note', header: 'Note', width: 50 },
  { key: 'amount', header: 'Amount', numberFormat: {}, aggregate: 'sum' },
];

/** สุ่มแบบกำหนด seed — บางแถวหลายบรรทัด บางแถวไม่มีค่า มีติดลบ */
function makeRows(count: number, seed: number): Row[] {
  let state = seed;
  const next = (limit: number): number => {
    state = (state * 48271) % 2147483647;

    return state % limit;
  };

  return Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    note: Array.from({ length: 1 + (next(4) === 0 ? next(9) : 0) }, (_, line) => `n${line}`).join('\n'),
    amount: next(12) === 0 ? null : (next(2000000) - 700000) / 1000,
  }));
}

const build = (data: Row[], config: Partial<KapomTableInput<Row>> = {}) =>
  createKapomReport<Row>({ columns, data, carryForward: true, document: { compress: false }, ...config }).doc;

const cents = (text: string): bigint => BigInt(text.replace(/[,.]/g, ''));
/** ข้อความที่วาดถัดจาก label = ยอดในแถวนั้น */
const amountAfter = (page: PageText[], label: string): string | undefined =>
  page[page.findIndex((item) => item.text === label) + 1]?.text;
const has = (page: PageText[] | undefined, label: string): boolean => page?.some((item) => item.text === label) ?? false;

/** เดินทีละหน้าแบบคนถือเครื่องคิดเลข: บวกยอดที่พิมพ์ แล้วเทียบกับยอดยกไป ยกมา และยอดรวม */
function checkPages(pages: PageText[][], rowCount: number): void {
  let running = 0n;
  let seen = 0;
  pages.forEach((page, index) => {
    const isLast = index === pages.length - 1;
    expect(has(page, 'Brought forward')).toBe(index > 0);
    expect(has(page, 'Carried forward')).toBe(!isLast);
    expect(has(page, 'Total')).toBe(isLast);
    if (index > 0) expect(cents(amountAfter(page, 'Brought forward') ?? '')).toBe(running);

    const printed = page.map((item) => item.text);
    printed.forEach((text, at) => {
      if (!/^r\d+$/.test(text)) return;
      expect(text).toBe(`r${seen}`);
      seen += 1;
      const amount = printed.slice(at + 1).find((item) => !/^n\d+$/.test(item));
      if (amount !== undefined && /^-?[\d,]+\.\d\d$/.test(amount)) running += cents(amount);
    });

    if (!isLast) expect(cents(amountAfter(page, 'Carried forward') ?? '')).toBe(running);
    expect(Math.max(...page.map((item) => item.y))).toBeLessThanOrEqual(CONTENT_BOTTOM + 0.01);
  });

  expect(seen).toBe(rowCount);
  expect(cents(amountAfter(pages.at(-1) ?? [], 'Total') ?? '')).toBe(running);
}

describe('carryForward', () => {
  it.each(Array.from({ length: 24 }, (_, i) => [i + 1, 60 + i * 7] as const))('สุ่มชุดที่ %i (%i แถว): ยอดทุกหน้าตรงกับที่บวกเอง', (seed, count) => {
    const pages = pageTexts(build(makeRows(count, seed)));

    expect(pages.length).toBeGreaterThan(1);
    checkPages(pages, count);
  });

  it('จำนวนแถวไล่ทีละแถวรอบจุดขึ้นหน้าใหม่ → ยอดรวมไม่หลุดไปอยู่หน้าว่าง และไม่หาย', () => {
    for (let count = 28; count <= 40; count += 1) {
      const pages = pageTexts(build(makeRows(count, 3).map((row) => ({ ...row, note: 'n0' }))));
      checkPages(pages, count);
      expect(has(pages.at(-1), `r${count - 1}`)).toBe(true);
    }
  });

  it.each([60, 130])('แถวสุดท้ายสูงข้ามหลายหน้า (%i บรรทัด) → ยอดรวมมาหลังบรรทัดสุดท้ายเท่านั้น', (tall) => {
    const data = makeRows(5, 7);
    data.push({ id: 'r5', note: Array.from({ length: tall }, (_, i) => `n${i}`).join('\n'), amount: 1 });
    const pages = pageTexts(build(data));

    checkPages(pages, 6);
    expect(has(pages.at(-1), `n${tall - 1}`)).toBe(true);
  });

  it('จบในหน้าเดียว → ไม่มีแถวยอดยก และเหมือนไม่ได้เปิด', () => {
    const data = makeRows(5, 1);

    expect(pageTexts(build(data))).toEqual(pageTexts(build(data, { carryForward: false })));
  });

  it('ตั้ง label เองได้ และยอดสะสมกับ count ยกไปด้วย ส่วน avg ไม่ยก', () => {
    const data = Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, note: 'n', amount: 2 }));
    const pages = pageTexts(
      build(data, {
        carryForward: { carriedLabel: 'To next page', broughtLabel: 'From previous page' },
        columns: [
          { key: 'note', header: 'Note' },
          { key: 'id', header: 'ID', aggregate: 'count' },
          { key: 'amount', header: 'Amount', aggregate: 'sum' },
          { key: 'amount', header: 'Average', aggregate: 'avg' },
          { type: 'runningTotal', header: 'Balance', valueOf: (row) => row.amount },
        ],
      }),
    );
    const onFirstPage = pages[0]?.filter((item) => item.text === 'n').length ?? 0;
    const after = (page: PageText[] | undefined, label: string) => {
      const texts = (page ?? []).map((item) => item.text);

      return texts.slice(texts.indexOf(label) + 1, texts.indexOf(label) + 5).filter((text) => text !== '');
    };

    expect(after(pages[0], 'To next page').slice(0, 3)).toEqual([String(onFirstPage), String(onFirstPage * 2), `${onFirstPage * 2}.00`]);
    expect(after(pages[1], 'From previous page').slice(0, 3)).toEqual([String(onFirstPage), String(onFirstPage * 2), `${onFirstPage * 2}.00`]);
  });

  it('ตารางจัดกลุ่ม: ยกยอดของกลุ่มที่ถูกตัด และทุกกลุ่มลงตัวกับยอดย่อย', () => {
    const data = [...makeRows(45, 5).map((row) => ({ ...row, group: 'A' })), ...makeRows(50, 6).map((row) => ({ ...row, group: 'B' }))];
    const texts = pageTexts(build(data, { group: 'group' }));
    let running = 0n;
    let carriedRows = 0;
    for (const page of texts) {
      page.forEach(({ text }, at) => {
        const next = page[at + 1]?.text ?? '';
        if (text === 'A' || text === 'B') running = 0n;
        if (text === 'Brought forward' || text === 'Carried forward' || /^Total [AB]$/.test(text)) {
          expect(cents(next)).toBe(running);
          carriedRows += 1;
        }

        if (!/^r\d+$/.test(text)) return;
        const amount = page.slice(at + 1).find((item) => !/^n\d+$/.test(item.text))?.text ?? '';
        if (/^-?[\d,]+\.\d\d$/.test(amount)) running += cents(amount);
      });
    }

    expect(carriedRows).toBeGreaterThanOrEqual(6);
  });

  it('bignumber: ยอดยกไปละเอียดครบทุกหลัก', () => {
    const data = Array.from({ length: 60 }, () => ({ id: 'x', v: '9007199254740993.11' }));
    const { doc } = createKapomReport({
      columns: [{ key: 'id', header: 'ID' }, { key: 'v', header: 'V', numberFormat: {}, aggregate: 'sum' }],
      data,
      carryForward: true,
      numeric: bignumberNumeric,
      document: { compress: false },
    });
    const [first = []] = pageTexts(doc);
    const rows = first.filter((item) => item.text === 'x').length;

    expect(cents(amountAfter(first, 'Carried forward') ?? '')).toBe(900719925474099311n * BigInt(rows));
  });

  it('ใช้ไม่ได้ → บอกเหตุผล', () => {
    const data = makeRows(1, 1);

    expect(() => build(data, { columns: [{ key: 'id', header: 'ID' }] })).toThrow(/carryForward needs a column to add up/);
    expect(() => build(data, { columns: [{ key: 'amount', header: 'A', aggregate: 'avg' }] })).toThrow(/needs a column to add up/);
    expect(() => build(data, { nested: () => undefined })).toThrow(/not supported together with nested/);
  });
});
