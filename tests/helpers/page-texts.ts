import type { jsPDF } from 'jspdf';

export interface PageText {
  text: string;
  /** ระยะจากขอบบนของหน้า (mm) */
  y: number;
}

/** ข้อความที่วาดจริงในแต่ละหน้า เรียงตามลำดับที่วาด — ใช้กับ doc หน่วย mm และฟอนต์ในตัว */
export function pageTexts(doc: jsPDF): PageText[][] {
  const pages = (doc.internal as unknown as { pages: (string[] | null)[] }).pages.slice(1);
  const { scaleFactor, pageSize } = doc.internal;

  return pages.map((page) => {
    const texts: PageText[] = [];
    let y = 0;
    let leading = 0;
    for (const line of (page ?? []).join('\n').split('\n')) {
      const lead = /^([\d.]+) TL$/.exec(line);
      if (lead) leading = Number(lead[1]);
      const move = /^[\d.-]+ ([\d.-]+) Td$/.exec(line);
      if (move) y = pageSize.getHeight() - Number(move[1]) / scaleFactor;
      const show = /^(T\* )?\((.*)\) Tj$/.exec(line);
      if (!show) continue;
      if (show[1]) y += leading / scaleFactor;
      texts.push({ text: (show[2] ?? '').replace(/\\([()\\])/g, '$1'), y });
    }

    return texts;
  });
}
