# kapom-report

[![npm version](https://img.shields.io/npm/v/kapom-report.svg)](https://www.npmjs.com/package/kapom-report)
[![CI](https://github.com/vimpys/kapom-report/actions/workflows/ci.yml/badge.svg)](https://github.com/vimpys/kapom-report/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-online-4c9bd6)](https://vimpys.github.io/kapom-report/)
[![minzipped size](https://img.shields.io/bundlephobia/minzip/kapom-report)](https://bundlephobia.com/package/kapom-report)
[![types](https://img.shields.io/npm/types/kapom-report.svg)](https://www.npmjs.com/package/kapom-report)
[![license](https://img.shields.io/npm/l/kapom-report.svg)](./LICENSE)

**Kapom Report** is the easy way to build [jsPDF](https://github.com/parallax/jsPDF) 4.x + [jspdf-autotable](https://github.com/simonbengtsson/jsPDF-AutoTable) 5.x reports — grouped tables, subtotals, and multi-page layouts in a few declarative lines, in Node or the browser. No manual x/y cursor math, strict TypeScript, Thai-ready.

It solves the usual pain points of hand-rolled jsPDF reports: manual x/y cursor tracking, page-break bookkeeping, and re-deriving the same table/group/subtotal logic on every report. Multi-page (100+ pages) reports are a first-class case, not an afterthought.

**Where it runs — the same API everywhere.** kapom-report is framework-agnostic: use it from a **Node.js backend / API / serverless** function to stream a PDF in an HTTP response, or from **any frontend framework** — **Vue**, React, Angular, Svelte, or plain HTML — via a bundler. It's not tied to any one framework; the core builds the PDF, and you decide what to do with the bytes.

**[API reference →](https://vimpys.github.io/kapom-report/)** · **[What changed in each version →](https://github.com/vimpys/kapom-report/blob/main/CHANGELOG.md)**

## Install

```bash
npm install kapom-report jspdf jspdf-autotable
```

`jspdf`/`jspdf-autotable` are peer dependencies — kapom-report doesn't bundle them.

### Runtime support

The **core** (building a PDF and reading its bytes with `doc.output(...)`) runs anywhere — Node, the browser via a bundler, and edge/worker runtimes.

The `save()` / `preview()` **convenience** methods do file I/O, so they need one of:

- **Node.js ≥ 22.3** — they rely on `process.getBuiltinModule`, added in that release. On an older Node they throw a clear, actionable error instead of crashing.
- **A browser** — `save()` triggers a download, `preview()` opens a new tab.

On any other runtime (an older Node, Deno, Bun, React Native, an edge runtime), skip `save()`/`preview()` and write the bytes yourself — it's one line and works everywhere:

```ts
import { writeFileSync } from 'node:fs';
const report = createKapomReport({ columns, data });
writeFileSync('report.pdf', Buffer.from(report.doc.output('arraybuffer')));
```

The same `doc.output('arraybuffer')` is all you need to serve a PDF from an API — e.g. an Express/Fastify route:

```ts
app.get('/report.pdf', (_req, res) => {
  const report = createKapomReport({ columns, data });
  const bytes = Buffer.from(report.doc.output('arraybuffer'));
  res.setHeader('Content-Type', 'application/pdf').send(bytes);
});
```

## Quick start

```ts
import { col, reportBuilder } from 'kapom-report';

interface Sale {
  product: string;
  qty: number;
}
const c = col<Sale>(); // column constructors bound to the row type

reportBuilder<Sale>()
  .title('Monthly Sales Report')
  .table({
    columns: [
      c.data('product', 'Product'),
      c.data('qty', 'Qty', { align: 'right', aggregate: 'sum' }),
    ],
    data: [
      { product: 'Widget', qty: 12 },
      { product: 'Gadget', qty: 7 },
    ],
  })
  .save('report.pdf');
```

No font setup, no jsPDF/AutoTable knowledge required — this renders a titled table with a summed "Total" row out of the box. Prefer an object config? The same report is `createKapomReport({ title, columns, data }).save('report.pdf')`.

In a hurry? `createKapomReport({ data }).save()` works too: one column per key, headed by the key's name (`unitPrice` → "Unit Price"), saved under the report's title or as `report.pdf`. Add `columns` when you want to choose, align or total them.

New to the layout? **[Report anatomy](https://github.com/vimpys/kapom-report/tree/main/examples/00-report-anatomy)** maps every region of a report to the `reportBuilder()` method that produces it.

### Grouping and subtotals

```ts
// Sale = { product: string; category: string; qty: number }; sales: Sale[]; c = col<Sale>()
reportBuilder<Sale>()
  .table({
    columns: [
      c.data('product', 'Product'),
      c.data('qty', 'Qty', { align: 'right', aggregate: 'sum' }),
    ],
    data: sales,
    group: 'category', // shorthand — or ['region', 'category'] for nested groups
  })
  .save('sales.pdf');
```

Each group gets a header band and a subtotal row; the whole table gets a grand total. Groups can nest to any depth via `GroupResolver.subGroup`, and keep-together rules stop a group's header from ever being stranded alone at the bottom of a page.

### Wide tables and font sizes

When a table has more columns than the page has room for, make all of its text smaller, turn the page, or both:

```ts
createKapomReport({ columns, data, style: { fontSize: 7 }, document: { orientation: 'landscape' } });
```

`style.fontSize` covers the table's header, rows, group bands and totals. To size each kind of text on its own, across the whole report, use `typography`:

```ts
createKapomReport({
  title: 'Sales',
  columns,
  data,
  typography: { reportTitle: { fontSize: 24 }, columnHeader: { fontSize: 12 }, detailRow: { fontSize: 9 }, summary: { fontSize: 11 } },
});
```

### Thai (or any non-Latin) text

Standard PDF fonts (helvetica, times, etc.) have no Thai glyphs — kapom-report fails fast with a clear error instead of silently producing mojibake. For Thai, the quickest way is the companion package, which has Sarabun ready to use in Node and the browser:

```bash
npm install kapom-report-font-thai
```

```ts
import { sarabun } from 'kapom-report-font-thai';

createKapomReport({ font: sarabun, columns, data });
```

To use another font, or another script, register your own files:

```ts
import { readFileSync } from 'node:fs';
import { col, reportBuilder } from 'kapom-report';

interface Person {
  name: string;
}
const c = col<Person>();

reportBuilder<Person>()
  .font({
    // register any TTF — Sarabun here covers Thai; use a CJK / Arabic / etc. font for those scripts
    fonts: [{ family: 'Sarabun', data: new Uint8Array(readFileSync('Sarabun-Regular.ttf')), style: 'normal' }],
  })
  .table({
    columns: [c.data('name', 'Name')],
    data: [{ name: 'Preecha' }], // renders any Unicode the registered font supports
  })
  .save('report.pdf');
```

Register the bold file too (`style: 'bold'`) to get bold titles, headers and totals; without it they use the regular weight.

Thai tone marks and vowels are placed using the font's own layout tables, so words like ที่ and น้ำ come out right — plain jsPDF prints the two on top of each other. Sarabun, Leelawadee and Tahoma all have the tables.

### PDF bookmarks

Long reports are easier to move around with an outline in the PDF viewer's sidebar. Turn it on and every section and group band becomes an entry, nested the way the report is:

```ts
createKapomReport({ columns, data, group: ['region', 'category'], bookmarks: true });

reportBuilder().bookmarks({ groupDepth: 1 }); // outermost groups only (0 = sections only)
```

A section's entry is titled by its `name`; set `bookmark: 'Sales'` on the section to change it, or `bookmark: false` to leave it out. Groups use their band text. Detail tables in a master-detail report add no entries.

### Document properties

A viewer shows the report's `title` as the PDF's own title. Set the rest, or a different title, with `metadata`:

```ts
createKapomReport({ title: 'Sales', columns, data, metadata: { author: 'Finance', subject: 'July 2026' } });
```

### Totals

A total adds up the numbers **as printed**, so anyone checking the PDF with a calculator gets the same answer: three rows of 0.745 print 0.75 each and total 2.25. Subtotals, grand totals and running totals all agree with each other the same way. Columns with their own `formatter` or `cellRenderer`, and custom aggregate functions, work from the raw values instead.

A missing number (`null`/`undefined`) leaves its cell empty and stays out of sums, averages, min and max. Set `blankNumbers: 'error'` on the table to be told about it instead. Text that isn't a number, such as `'N/A'`, always throws, naming the column and row.

For a table that runs over several pages, `carryForward: true` prints the total so far at the foot of each page and again at the head of the next:

```ts
createKapomReport({ columns, data, carryForward: true });
// or with your own wording
createKapomReport({ columns, data, carryForward: { carriedLabel: 'ยอดยกไป', broughtLabel: 'ยอดยกมา' } });
```

It covers `sum` and `count` columns and running totals, and needs at least one `sum` or `count` column. In a grouped table it is the total of the group being split. It can't be combined with `nested` yet.

Totals are exact however long the amounts are, as long as those come in as strings (`'9007199254740993.11'`, the way most database drivers return `DECIMAL`). A number too large for JavaScript to hold exactly throws. To do the arithmetic your own way, pass a `numeric` strategy.

### Dates

A `Date` prints as `2026-12-28`, in the time zone of the machine building the PDF. For anything else, format it yourself:

```ts
import { formatDate } from 'kapom-report';

c.data('paidAt', 'Paid', {
  formatter: (_, row) => formatDate(row.paidAt, { locale: 'th-TH', dateStyle: 'medium' }), // 28 ธ.ค. 2569
});
```

### File size

PDFs are compressed by default. A 148-page, 5,000-row report with an embedded Thai font is about 380 KB instead of 4,650 KB, for roughly 0.15 s more on a 1.5 s build. Turn it off to read the PDF's contents as plain text, in a test for example:

```ts
createKapomReport({ columns, data, document: { compress: false } });
reportBuilder().pageSetup({ compress: false });
```

Images are compressed too, but a very large one still takes time to process, so scale it down to the size it prints at first.

`document` takes any jsPDF constructor option, including `encryption` for a password-protected PDF.

## Upgrading from 0.2

The main API is the same: the 14 examples that shipped with 0.2.0 compile and run on 0.8 without edits, with the same page counts. What can differ is the output of some reports:

**Looks different**

- Totals add up the numbers as printed, so the last digit of a total can change ([Totals](#totals)).
- A total prints once, where its table or group ends, instead of on every page.
- A `Date` without a `formatter` prints as `2026-12-28` ([Dates](#dates)).
- `null` and `undefined` in a number column leave the cell empty instead of throwing. Set `blankNumbers: 'error'` on the table to keep the error.
- Long Thai text wraps between words, so its line breaks move.
- PDFs are compressed. A test that searches the raw file for text needs `document: { compress: false }`.

**Now throws, where it used to print something wrong**

- A `fontFamily` that isn't registered (it silently became Times).
- An invalid `Date`, or a cell holding an array of plain objects.
- Characters the built-in fonts don't have, such as Chinese, Russian or `→`. Register a font that covers them.
- A table with too many columns to keep its numbers in one piece.
- A number beyond `Number.MAX_SAFE_INTEGER`. Pass it as a string.

**Only if you import from `kapom-report/advanced`**

- `computeColumnWidths` takes different arguments, and a `RenderContext` or `MeasureContext` you build by hand needs a few new members.

The [changelog](https://github.com/vimpys/kapom-report/blob/main/CHANGELOG.md) has the full list.

## Design

The library follows **progressive disclosure** everywhere a config exists:

1. **Zero-config** — a sensible default that works without touching it (e.g. no `numberFormat` → 2 decimal places; no `font` → works fine for Latin scripts).
2. **Shorthand** — the common case in one line (`group: 'category'`, `{ key, header }` instead of a full column object, `title: '...'` instead of a manual text block).
3. **Full object** — every shorthand is sugar over a plain declarative tree (`ReportNode`); drop down to the full shape any time you need more control.

Everything ultimately compiles to the same `ReportNode` tree, which is the single source of truth the render engine walks — the fluent/shorthand API never diverges from what you could write by hand.

## What's included

- **Blocks**: text, spacer, divider, image, table (flat + grouped + nested groups), signature, stack/section (composite layout), a raw escape hatch for custom drawing
- **Table features**: row numbers, computed columns, running totals, aggregates (sum/avg/count/min/max/custom), per-group or grand-total subtotals, carried/brought forward totals, ready-made colour themes (9 presets + custom palette), zebra striping, conditional row styles, column-level style overrides
- **Page composition**: repeating page header/footer bands, anchored system fields (`{pageNumber}`, `{totalPages}`, `{date}`, ...), watermarks, a `ReportRegistry` for composing multi-section reports
- **PDF bookmarks**: `bookmarks: true` turns sections and groups into a clickable outline in the viewer's sidebar
- **Universal**: the core renders in Node and the browser (bundler-friendly, no static `node:` imports outside the Node I/O boundary)
- **Strict TypeScript**: no `any`, `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` clean

See [`examples/`](https://github.com/vimpys/kapom-report/tree/main/examples) for 14 runnable demos (numbered basic → advanced) covering every feature above — run any of them directly with `npx tsx examples/<name>/index.ts`, or `npm run demo` to generate all of them at once into `examples/output/`.

## Scripts

```bash
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
npm test           # vitest run
npm run build      # tsup → dist/ (ESM + CJS + .d.ts)
npm run demo       # generate every example PDF into examples/output/
```

## License

MIT
