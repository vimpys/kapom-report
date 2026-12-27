/**
 * Writes dist/ from the Sarabun files the main library's tests and demos already use, so the repo
 * holds one copy of the fonts. Base64 rather than .ttf files: it loads the same way in Node, a
 * browser bundle or an edge runtime, and it is the form jsPDF wants anyway.
 *
 * Usage: node build.mjs [output folder]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = fileURLToPath(new URL('.', import.meta.url));
const fontsDir = join(packageDir, '../../tests/fixtures/fonts');
const outDir = process.argv[2] ?? join(packageDir, 'dist');

const base64Of = (file) => readFileSync(join(fontsDir, file)).toString('base64');

const sarabun = {
  defaultFamily: 'Sarabun',
  fonts: [
    { family: 'Sarabun', style: 'normal', data: base64Of('Sarabun-Regular.ttf') },
    { family: 'Sarabun', style: 'bold', data: base64Of('Sarabun-Bold.ttf') },
  ],
};

const value = JSON.stringify(sarabun, null, 2);

// spelled out rather than imported from kapom-report, so this package depends on nothing
const types = `/** Sarabun regular and bold, as the \`font\` option of a kapom-report */
export declare const sarabun: {
  defaultFamily: 'Sarabun';
  fonts: [
    { family: 'Sarabun'; style: 'normal'; data: string },
    { family: 'Sarabun'; style: 'bold'; data: string },
  ];
};
`;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'index.js'), `export const sarabun = ${value};\n`);
writeFileSync(join(outDir, 'index.cjs'), `exports.sarabun = ${value};\n`);
writeFileSync(join(outDir, 'index.d.ts'), types);
writeFileSync(join(outDir, 'index.d.cts'), types);
