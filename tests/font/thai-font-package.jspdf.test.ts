import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKapomReport } from '../../src/index';
import type { FontConfig } from '../../src/index';

interface FontPackage {
  sarabun: FontConfig;
}

describe('แพ็กเกจ kapom-report-font-thai', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'kapom-font-thai-'));
    execFileSync(process.execPath, ['packages/font-thai/build.mjs', dir]);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('ส่งเข้า font ได้ตรงๆ แล้วพิมพ์ไทยได้ทั้งตัวปกติและตัวหนา', async () => {
    const { sarabun } = (await import(pathToFileURL(join(dir, 'index.js')).href)) as FontPackage;
    const { doc } = createKapomReport({ title: 'รายงานยอดขาย', font: sarabun, data: [{ สินค้า: 'น้ำปั่น' }] });

    expect(doc.getFontList()['Sarabun']).toEqual(['normal', 'bold']);
    expect(doc.getFont().fontName).toBe('Sarabun');
  });

  it('ไฟล์ CommonJS ได้ค่าเดียวกัน', async () => {
    const esm = (await import(pathToFileURL(join(dir, 'index.js')).href)) as FontPackage;
    const cjs = createRequire(import.meta.url)(join(dir, 'index.cjs')) as FontPackage;

    expect(cjs.sarabun).toEqual(esm.sarabun);
  });
});
