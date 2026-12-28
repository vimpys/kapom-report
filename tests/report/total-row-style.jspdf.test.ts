import { describe, expect, it } from 'vitest';
import { createKapomReport } from '../../src/index';

/** [ข้อความ, ขนาดฟอนต์] ของทุกชิ้นที่พิมพ์ */
function sizes(extra: object): [string, number][] {
  const { doc } = createKapomReport({
    document: { compress: false },
    data: [{ g: 'G', h: 'H', a: 'x', n: 7 }],
    columns: [
      { key: 'a', header: 'A' },
      { key: 'n', header: 'N', aggregate: 'sum', cellStyle: { fontSize: 6, textColor: [255, 0, 0] } },
    ],
    typography: { groupFooter: { fontSize: 11 }, summary: { fontSize: 15 } },
    ...extra,
  });
  const page = (doc.internal as unknown as { pages: string[][] }).pages[1]?.join('\n') ?? '';
  let size = 0;

  return [...page.matchAll(/\/F\d+ ([\d.]+) Tf|\(([^)]*)\) Tj/g)].flatMap((match): [string, number][] => {
    if (match[1] === undefined) return [[match[2] ?? '', size]];
    size = Number(match[1]);

    return [];
  });
}

describe('cellStyle ของคอลัมน์มีผลกับช่องข้อมูลเท่านั้น ไม่ลามไปแถวยอดรวม', () => {
  it.each([
    ['ธรรมดา', {}, [6, 15]],
    ['กลุ่มชั้นเดียว', { group: 'g' }, [6, 11, 15]],
    ['กลุ่มซ้อน', { group: ['g', 'h'] }, [6, 11, 11, 15]],
  ])('ตาราง%s', (_name, extra, expected) => {
    expect(sizes(extra).filter(([text]) => text === '7').map(([, size]) => size)).toEqual(expected);
  });
});
