import type { jsPDF } from 'jspdf';

export interface OutlineItem {
  title: string;
  /** 1-based */
  page: number;
  /** ระยะจากขอบบนของหน้า หน่วยเดียวกับ doc */
  y: number;
  children: OutlineItem[];
}

function decodeTitle(hex: string, objectId: number, doc: jsPDF): string {
  // RC4 สมมาตร — เข้ารหัสซ้ำด้วย key เดิม = ถอดรหัส; เอกสารไม่เข้ารหัสได้ identity กลับมา
  const { getEncryptor } = doc.internal as unknown as { getEncryptor: (id: number) => (data: string) => string };
  const bytes = Buffer.from(getEncryptor(objectId)(Buffer.from(hex, 'hex').toString('latin1')), 'latin1');
  if (bytes.readUInt16BE(0) !== 0xfeff) throw new Error('outline title is not UTF-16BE');

  return bytes.subarray(2).swap16().toString('utf16le');
}

/** อ่าน outline กลับจากไบต์ PDF จริง (ไม่ใช่จาก doc.outline) — จับได้ถ้า jsPDF เปลี่ยนวิธีเขียน */
export function readOutline(doc: jsPDF): OutlineItem[] {
  const pdf = Buffer.from(doc.output('arraybuffer')).toString('latin1');
  const objects = new Map<number, string>();
  for (const match of pdf.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g)) objects.set(Number(match[1]), match[2] ?? '');

  const rootId = /\/Outlines (\d+) 0 R/.exec(pdf)?.[1];
  if (rootId === undefined) return [];

  const pageIds = Array.from(
    { length: doc.getNumberOfPages() },
    (_, i) => (doc.getPageInfo(i + 1) as unknown as { objId: number }).objId,
  );
  const pageHeight = doc.internal.pageSize.getHeight();

  const ref = (body: string, key: string): number | undefined => {
    const id = new RegExp(`/${key} (\\d+) 0 R`).exec(body)?.[1];

    return id === undefined ? undefined : Number(id);
  };

  const childrenOf = (parentId: number): OutlineItem[] => {
    const items: OutlineItem[] = [];
    let id = ref(objects.get(parentId) ?? '', 'First');
    while (id !== undefined) {
      const body = objects.get(id) ?? '';
      const title = /\/Title <([0-9a-f]*)>/.exec(body)?.[1] ?? '';
      const dest = /\/Dest \[(\d+) 0 R \/XYZ 0 (\S+) 0\]/.exec(body);
      items.push({
        title: decodeTitle(title, id, doc),
        page: pageIds.indexOf(Number(dest?.[1])) + 1,
        y: pageHeight - Number(dest?.[2]) / doc.internal.scaleFactor,
        children: childrenOf(id),
      });
      id = ref(body, 'Next');
    }

    return items;
  };

  return childrenOf(Number(rootId));
}

/** ชื่ออย่างเดียวแบบย่อหน้า — เทียบโครงสร้างได้ในบรรทัดเดียวต่อรายการ */
export function outlineTitles(items: readonly OutlineItem[], depth = 0): string[] {
  return items.flatMap((item) => ['  '.repeat(depth) + item.title, ...outlineTitles(item.children, depth + 1)]);
}
