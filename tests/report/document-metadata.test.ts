import { describe, expect, it } from 'vitest';
import type { jsPDF } from 'jspdf';
import { createKapomReport, reportBuilder } from '../../src/index';

const base = { columns: [{ key: 'n' as const, header: 'N' }], data: [{ n: 1 }] };
const encryption = { userPassword: 'u', ownerPassword: 'o', userPermissions: ['print' as const] };

/** อ่าน property กลับจากไบต์ PDF จริง (ถอดรหัสให้ถ้าเอกสารเข้ารหัส — RC4 สมมาตร) */
function readProperty(doc: jsPDF, key: string): string | undefined {
  const pdf = Buffer.from(doc.output('arraybuffer')).toString('latin1');
  const info = /(\d+) 0 obj\n<<\n\/Producer [\s\S]*?\nendobj/.exec(pdf);
  const raw = new RegExp(`\\/${key} \\(((?:\\\\[\\s\\S]|[^\\\\)])*)\\)`).exec(info?.[0] ?? '')?.[1];
  if (raw === undefined) return undefined;

  const { getEncryptor } = doc.internal as unknown as { getEncryptor: (id: number) => (data: string) => string };
  const escaped = raw.replace(/\\([\s\S])/g, (_m, char: string) => (char === 'r' ? '\r' : char));
  const bytes = Buffer.from(getEncryptor(Number(info?.[1]))(escaped), 'latin1');

  return bytes.length > 1 && bytes.readUInt16BE(0) === 0xfeff
    ? bytes.subarray(2).swap16().toString('utf16le')
    : bytes.toString('latin1');
}

const titleOf = (doc: jsPDF) => readProperty(doc, 'Title');

describe('document metadata', () => {
  it('title ของรายงานเป็น title ของ PDF โดยอัตโนมัติ (object + builder)', () => {
    expect(titleOf(createKapomReport({ ...base, title: 'Sales' }).doc)).toBe('Sales');
    expect(titleOf(reportBuilder().title('Sales').content('x').build().doc)).toBe('Sales');
  });

  it('metadata.title ชนะ title; สตริงว่าง = ไม่ใส่', () => {
    expect(titleOf(createKapomReport({ ...base, title: 'A', metadata: { title: 'B' } }).doc)).toBe('B');
    expect(titleOf(reportBuilder().title('A').metadata({ title: 'B' }).build().doc)).toBe('B');
    expect(titleOf(createKapomReport({ ...base, title: 'A', metadata: { title: '' } }).doc)).toBeUndefined();
  });

  it('field อื่นไม่ทำให้ title เริ่มต้นหาย', () => {
    const { doc } = reportBuilder().title('A').metadata({ author: 'Finance', keywords: 'x, y' }).build();
    expect(titleOf(doc)).toBe('A');
    expect(readProperty(doc, 'Author')).toBe('Finance');
    expect(readProperty(doc, 'Keywords')).toBe('x, y');
  });

  it('blocks ไม่มี title และไม่ตั้ง metadata = ไม่มี /Title', () => {
    expect(createKapomReport({ blocks: ['x'] }).doc.output()).not.toContain('/Title');
  });

  it.each([
    ['ปกติ', {}],
    ['เข้ารหัส', { encryption }],
  ])('ภาษาไทยอ่านกลับได้ตรง — เอกสาร%s', (_name, document) => {
    const title = 'รายงานใหญ่ (ก) \\ 2026';
    const { doc } = createKapomReport({ blocks: ['x'], metadata: { title, author: 'บัญชี' }, document });
    expect(titleOf(doc)).toBe(title);
    expect(readProperty(doc, 'Author')).toBe('บัญชี');
  });
});
