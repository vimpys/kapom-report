# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.8.1] - 2026-12-28

### Added

- `style: { fontSize: 7 }` on a table sets one size for its header, rows, group bands and totals, to make a wide table fit. On portrait A4 that takes 9 money columns instead of 7. Shrinking `typography.detailRow` alone doesn't help when there is a total, which is usually the widest text.

### Fixed

- A table in a small font pinned to the bottom of the page (`bottomAnchor`, `.summary()`) no longer runs over on to the next one: its height was estimated too low.
- The error for a table that is too wide suggests `style.fontSize`, which works, instead of `typography.detailRow.fontSize`.
- In a grouped table, the grand total and the subtotals of outer groups no longer take on a column's `cellStyle` (font size, colours), which is meant for its data cells. They follow `typography.summary` and `typography.groupFooter`, as other totals already did.

## [0.8.0] - 2026-12-28

A mistake that used to print wrongly without a word is now fixed or reported. The way you call the library hasn't changed, but a report that was already coming out wrong can start to throw.

### Changed

- **Totals are exact at any length, with nothing to install.** `9007199254740993.11` + `0.01` used to total `…994.00`. Pass long amounts as strings; a number too large for JavaScript to hold exactly now throws, because its last digits are already lost. `bignumberNumeric` still works but is no longer needed.
- **Text a built-in font can't draw throws `KapomFontError`**, naming the character. Chinese, Russian, Greek, emoji and symbols such as `→` used to print as other letters. Register a font that has them. Thai already did this.
- **A table too wide for its numbers throws `KapomLayoutError`** with ways to make room, instead of cutting `1,234,567.89` into two lines or running off the page. When space is short, text columns now give way first, so fewer tables get there.
- Unknown or misplaced options log a warning, once each, with a suggestion: `compress` outside `document`, `fontFamily` in a `cellStyle`, a misspelt `sumaryLabel`.
- A one-page report with a font takes about half the time to build.

### Fixed

- Carried totals count towards the column widths of a grouped table, so a running total is no longer cut in two.
- A number such as `0.1 + 0.2` in a column without a `numberFormat` prints `0.3`, not `0.30000000000000004`.
- Number formats that use a typographic minus, such as Swedish, print `-` instead of a wrong character.
- A table whose text uses a different font from the report's own is checked against the font it is drawn in.

## [0.7.1] - 2026-12-28

### Fixed

- **Detail tables in the default `stacked` layout lost content without an error.** Their total row, "No data" message and per-column styles are now printed. A detail with groups, details of its own, carried totals or a multi-row header can't be stacked, so its table is drawn in the `below` layout instead.
- A `fontFamily` set on one block no longer carries over to every block, table and page number after it.
- `rowNumber` in `per-page` mode counts by the real page when several groups or detail tables share one, and no longer counts a row twice when a page break splits it.
- Column widths in grouped and nested tables no longer depend on the block before the table. When space is short only the widest columns wrap, so short codes like `INV-1000` stay on one line, and a total's label no longer widens the first column.
- A `keyValue` label or value too wide for its column wraps instead of running off the page.
- Bold text and text in another font is measured in that font, so its reserved height matches what is drawn.
- `numberFormat` with only `maximumFractionDigits` or only `minimumFractionDigits` works (`{ maximumFractionDigits: 0 }` used to throw a `RangeError`).
- A small negative that rounds to zero prints `0.00`, not `-0.00`.
- A custom `aggregate` that returns nothing leaves the cell empty instead of printing "undefined".
- A group `by` function that returns null puts the row in "(unspecified)", as a key does, instead of crashing.

### Changed

- `kapom-report/advanced`: `computeColumnWidths` takes the rows in parts, each with the text style it is drawn in; `MeasureContext` has a new `measureWidth`, and `measureText` takes an optional font.

## [0.7.0] - 2026-12-28

### Added

- **Carried and brought forward totals.** `carryForward: true` on a table prints the total so far at the foot of every page it continues from, and again at the head of the next. Works for `sum` and `count` columns and running totals, in plain and grouped tables. Set your own wording with `{ carriedLabel, broughtLabel }`.

### Fixed

- Text and key-value blocks longer than a page continue on the next one. Everything past the first page used to be lost without an error.
- An image taller than a page is scaled down to fit, keeping its proportions, instead of running off the bottom.
- A `bottomAnchor` group taller than a page flows on to the next pages instead of running off the bottom.

## [0.6.0] - 2026-12-28

### Added

- **`columns` is optional.** `createKapomReport({ data }).save()` prints one column per key, headed by the key's name (`unitPrice` → "Unit Price").
- `save()` works without a filename: it uses the report's title, or `report.pdf`.
- [`kapom-report-font-thai`](https://www.npmjs.com/package/kapom-report-font-thai), a separate package with the Sarabun font ready to pass as `font: sarabun`, so Thai reports need no font files.
- `blankNumbers: 'error'` on a table brings back the error for missing numbers (see below).

### Changed

- **A missing number (`null`/`undefined`) no longer fails the report.** The cell is left empty and stays out of sums, averages, min and max; `count` still counts rows. A `computed` or `runningTotal` column may return `null` too. Text that isn't a number, such as `'N/A'` or `''`, still throws.
- **A `Date` prints as `2026-12-28`** instead of JavaScript's `Mon Dec 28 2026 02:03:14 GMT+0700…`, in the server's time zone. Use a `formatter` for another format. An invalid `Date` now throws, naming the column and row.
- Grouping by a `Date` column groups by day, where each different time used to start its own group.
- **A `fontFamily` that isn't registered throws `KapomFontError`** and lists the fonts you can use. jsPDF used to switch to Times with only a console warning, so a report with a misspelt font name will now fail until the name is fixed.
- A cell holding an array of plain objects throws, as a single object already did, instead of printing `[object Object],[object Object]`.

## [0.5.0] - 2026-12-28

### Added

- `kapom-report/numeric-bignumber`: exact decimal totals through [bignumber.js](https://www.npmjs.com/package/bignumber.js), an optional peer dependency. Pass `numeric: bignumberNumeric`.

### Changed

- **Totals add up the numbers as printed.** Subtotals, grand totals and running totals now sum each row's rounded value, so they match what a reader gets with a calculator. Before, three rows printing 0.75 could total 2.24. **Totals in existing reports can change in the last digit.** Columns with a `formatter`/`cellRenderer` and custom aggregate functions still use raw values.
- Reports build about 15–20% faster than 0.4.0 (measured on 5,000 rows, both compressed): jsPDF's font list is no longer rebuilt for every table cell.
- **PDFs are compressed by default.** They look the same and are about 12× smaller for a long report (5,000 rows: 4,650 KB → 380 KB), for roughly 10% more build time. Large PNGs gain the most. Code that searches the raw output for page text, such as a test, needs `document: { compress: false }`.

### Fixed

- **Long Thai text now wraps between words.** jsPDF only breaks at spaces, which Thai doesn't put between words, so a long phrase was cut mid-word and a line could even start with a vowel or tone mark that belonged to the line above. Applies to text blocks and table cells; line breaks in existing Thai reports will move, and some cells may take one more line. A single word too long for its column is still split, but never between a consonant and its marks.
- Totals in a column without a `numberFormat` no longer lose their decimals: 10.50 + 20.25 printed 31, and the average of 1 and 2 printed 2. They now show as many decimals as the rows do; whole-number columns are unchanged.
- Numbers too long for a JavaScript number, such as `'9007199254740993.11'` from a `DECIMAL` column, print every digit instead of being rounded.

## [0.4.0] - 2026-12-27

### Changed

- **Totals print once, where the table or group ends.** A table or group running over several pages used to repeat its total row at the bottom of each one, showing the full total as if it belonged to that page. The total now appears only after the last row, and always on the same page as that row. Reports with long tables may come out slightly shorter.

## [0.3.2] - 2026-12-27

### Fixed

- A title, text block or group band asking for bold (as titles do by default) with a font registered only in its regular weight now uses the regular weight, the way tables already did. Before, jsPDF switched to Times: Thai text failed with an error naming a font you never chose, and Latin text silently came out in the wrong typeface.

## [0.3.1] - 2026-12-27

### Fixed

- **Thai tone marks no longer collide with vowels.** jsPDF draws every mark at one fixed height, so words such as ที่, เครื่องดื่ม and น้ำ lost their tone mark or had it printed over the vowel. Marks are now shaped and placed using the font's own layout tables, everywhere a report draws text, table cells included. There is nothing to turn on, and text still copies out of the PDF as it was typed. It needs a font with those tables, such as Sarabun, Leelawadee or Tahoma; other fonts render as before. A Thai-heavy 4,000-row report takes about 0.2 s longer to build and is about 12% larger.

## [0.3.0] - 2026-12-27

### Added

- **PDF bookmarks** — `bookmarks: true` (or `.bookmarks()` on the builder) turns sections and group bands into a nested, clickable outline in the PDF viewer's sidebar, each entry jumping to the exact spot on its page. `{ groupDepth }` limits how many group levels are listed, and a section's `bookmark` sets its title or leaves it out. Off by default. Works with Thai titles and with encrypted documents.
- **Document properties** — `metadata: { title, author, subject, keywords, creator }` (or `.metadata()` on the builder). Non-Latin text also reads correctly in password-protected documents, where jsPDF on its own garbles it.
- `ctx.bookmark(target, renderContent?)` on `RenderContext`, so a custom block can add its own entries. Code that builds a `RenderContext` by hand needs to supply it.

### Changed

- The report's `title` is now also written as the PDF's own title, which viewers show in the window or tab. Override it with `metadata.title`, or pass an empty string to leave it out.

### Docs

- README covers `document: { compress: true }`, which was always available: about 10× smaller for a long text report.

## [0.2.0] - 2026-12-26

### Breaking

- **Low-level exports moved to `kapom-report/advanced`.** The main entry now holds only what authoring a report needs: `createKapomReport` / `reportBuilder`, the node tree, columns, theme, fonts, page frame, formatting and errors. The render engine and cursor, block classes, table pipeline, config resolvers and plugin API moved; nothing was removed or renamed. If you only use the facade, there is nothing to change. Otherwise update the import path:

  ```ts
  // before
  import { registerBlockType, type MeasurableBlock, type RenderContext } from 'kapom-report';
  // after
  import { registerBlockType, type MeasurableBlock, type RenderContext } from 'kapom-report/advanced';
  ```

- **Some input that used to render now throws**: non-numeric values in numeric columns, plain objects in a data column, fixed column widths wider than the page, and invalid theme colours. Each one previously produced a wrong PDF without any error. Details below.

### Fixed

- **A long table starts right where it is, instead of on the next page.** The engine reserved room for the whole table before starting it, so one longer than the space left was pushed to a fresh page: a title followed by a long table left page 1 empty except for the title. A table now needs room only for its header and first rows. The same goes for a table inside a section or stack, and a heading there stays with the table below it. **Existing reports may paginate differently**, usually with fewer pages.
- **Plugin blocks are visible across copies of the package.** The block registry lived in module scope, so a type registered through one copy was unknown to another: two installed versions, or the ESM and CJS builds mixed in one process, failed with `Block type '…' is not registered`. The registry is now shared across every copy in the process.
- **A bad numeric value no longer prints as `NaN`.** `Decimalish` accepts strings (mysql2/pg return `DECIMAL` columns as strings), and the boundary only checked the type — so `'N/A'`, `'-'` or a pre-formatted `'1,234.00'` reached the page as a literal `NaN` inside a total, and `''` silently counted as a real `0`. Every value entering arithmetic or number formatting is now validated, including the `computed` / `runningTotal` paths that previously bypassed the check entirely.
- A custom `aggregate` function returning a non-numeric string (`() => 'n/a'`) used to render as `NaN`; it is now printed verbatim, as the deliberate placeholder it reads as.
- **Column `width`s that don't fit no longer overflow the page silently.** Only auto-width columns are ever scaled, so once the fixed widths alone filled the content area the table was simply drawn past the right margin, with no error from this library or from AutoTable.
- **`nested(row)` runs once per row instead of twice.** Measure and render both walked every master row, and each level built a throwaway child table for measuring and another for rendering — so a resolver's cost doubled again at every level down the tree.
- A `nested` resolver that never bottoms out used to fail as a bare `Maximum call stack size exceeded` from deep inside measure; it now throws a `KapomError` naming the cause once nesting passes 10 levels.
- Two stale error messages: the Thai font guard pointed at `summaryLabel`/`footerLabel` defaults that became English in 0.1.x, and an unregistered block type pointed at a file that isn't published. The latter now lists the types that *are* registered.
- **Float noise no longer shows up as an off-by-one-cent.** `3 × 1.115` is 3.3449999999999998 in binary floating point, so an amount column printed `3.34` where every hand calculation and spreadsheet says `3.35`. Values are now snapped a few decimal places past what's displayed before formatting, which removes the artifact without touching any digit you asked to see (and without touching stored values or anything a `NumericStrategy` computed). Exact decimal arithmetic remains available by supplying your own `numeric` strategy.
- A plain object in a data column printed the literal `[object Object]`; it now throws a `KapomError` naming the column and row. Values with their own text form (dates, arrays, decimal objects) render as before.
- Theme colours are validated and copied. An out-of-range or non-numeric channel was silently clamped by jsPDF (a wrong-coloured report you only notice in print), and a resolved theme held onto the caller's array, so mutating it later changed the report's colours mid-flight.

### Changed

- **Columns declared as numeric are right-aligned by default**: `rowNumber`, `computed`, `runningTotal`, and data columns that set `numberFormat`. An explicit `align` still wins, so set `align: 'left'` to keep the old look.
- A value that cannot be parsed as a finite number now throws a `KapomError` naming the column and row instead of rendering. If your data legitimately contains blanks or placeholders in a numeric column, map them before passing the data in (`price: row.price ?? 0`), or use a `formatter` on that column to control the display yourself. `aggregate: 'count'` is unaffected — it never reads the values, so counting a text column still works.
- Fixed column widths that exceed the content area now throw a `KapomLayoutError` reporting the totals. Widths that exactly fill it are still fine when *every* column is fixed, and an error when an auto-width column is left with no room.
- `GroupResolver.keepTogether` is the exported `KeepTogetherPolicy` interface rather than an inline anonymous type, so callers can name it. Structurally identical — no change to how it's written.

### Added

- `KeepTogetherPolicy` type, exported from the main entry.
- `hasBlockType(type)` and `isFiniteDecimalish(value)`, exported from `kapom-report/advanced` — check a block-type name before registering it (instead of catching the duplicate-name throw), and test a value against the numeric boundary without throwing.
- `kapom-report/advanced` now exports the composite block classes (`BoxBlock`, `RowBlock`, `KeyValueBlock`, `BottomAnchorBlock`) with their constructor option types, plus what authoring a composite block actually requires: `deriveMeasureContext`, `measureBlocksHeight`, `buildConfinedContext`, `applyTextStyle`, `lineHeightOf`, `splitTextLines`, `measureTextBlockHeight`, `measureBlocksStartHeight`, and `assertFixedWidthsFit`.

## [0.1.2] - 2026-07-21

Metadata and documentation only — no code changes, nothing to migrate.

### Changed

- npm keywords reworked for discoverability (`report-generator`, `report-builder`, `server-side`, `serverless`, `backend`, `nodejs`).
- `homepage` now points at the published API reference rather than the repo.

### Docs

- README examples use the `col.data()` column constructors.
- The Thai-font README example is English-only, so it renders without a Thai font registered.

## [0.1.1] - 2026-07-19

### Fixed

- `.summary()` / `bottomAnchor` — a summary pinned to the page bottom (a signature, a report footer) no longer breaks onto a spurious extra page at the exact bottom edge (a floating-point rounding). It now pins reliably to the bottom of its page, including when it lands on a fresh page after a page break.

### Docs

- README examples now lead with the `reportBuilder()` fluent API (the object-form `createKapomReport` is noted as the alternative).
- Published a TypeDoc API reference: https://vimpys.github.io/kapom-report/

## [0.1.0] - 2026-07-19

### Added

- **Declarative report tree** — `ReportNode` as single source of truth; fluent chain optional wrapper
- **Core blocks**: text, spacer, divider, image, table (flat + grouped + nested master-detail)
- **Composite layouts**: stack, section, row (side-by-side columns with fixed/flexible widths, keep-together), keyValue (aligned label:value rows), box (painted background/border container that splits across pages clone-style), bottomAnchor (pins children to the page bottom — a signature / report footer), signature (multi-slot), raw escape hatch for custom drawing
- **Text alignment**: `align: 'left' | 'center' | 'right'` on text blocks (per line, after wrapping)
- **Node shorthand constructors**: `spacer(4)` / `spacer()` and `divider({ ... })` / `divider()` in place of the full node objects; both zero-config (a spacer omitting `height` uses a default gap, a divider a default line)
- **`pageBreak()` block**: forces the flow onto a new page (a standalone counterpart to a section's `breakBefore`); no-op when already at the top of a page
- **`col<T>()` column constructors** (Zod-style): `const c = col<Row>()` then `c.data(key, header, extra?)` / `c.computed(header, compute, extra?)` / `c.runningTotal(header, valueOf, extra?)` / `c.rowNumber(extra?)` / `c.group(header, columns, extra?)` — a shorter alternative to column object literals; composes with `.map()` for grouped headers. Object literals still work everywhere.
- **Table features**: 
  - Data columns are the default kind — `type: 'data'` may be omitted (write `{ key, header }`); only non-data columns (`rowNumber`/`computed`/`runningTotal`/`group`) need an explicit `type`
  - Row numbers (continuous/per-group/per-page)
  - Computed columns, running totals
  - Aggregates (sum/avg/count/min/max/custom function)
  - Nested group (N-level recursive, band + subtotals + keep-together per level)
  - Nested table (master-detail; row can expand to show child table with different columns) — `nestedLayout: 'stacked'` (default) keeps the master header + that row's identity with the detail when a long child breaks across pages; `'below'` indents the child under its row instead (only the child's own header repeats on a break)
  - Zebra striping, conditional row styles, column-level style overrides, table-level header style override (brand fill/text color); header cells default to centered (horizontal + vertical)
  - Column groups (`type: 'group'`) — a spanning super-header over several columns; nests to any depth (groups within groups) for multi-level headers, spans (colSpan/rowSpan) derived automatically
  - No-data fallback message
- **Page composition**: repeating page header/footer bands (raw render callback or a declarative block tree), page-number annotation (margin-only, non-reserved), system field placeholders (`{pageNumber}`, `{totalPages}`, `{date}`, `{time}`, `{dateTime}`), watermarks
- **Multi-section reports**: `ReportRegistry` to compose sections by name with shared context, `breakBefore` policy for section page breaks
- **Typography system**: 9 semantic tokens (reportTitle, reportSubtitle, sectionHeading, columnHeader, detailRow, groupHeader, groupFooter, summary, pageHeaderFooter)
- **Font registration**: non-standard script support (e.g., Thai) with fail-fast Thai-font guard; base64/Uint8Array input
- **Text normalization**: tab→spaces, CRLF→LF, zero-width/bidi/control strip, NBSP→space
- **Two ways to build a report**: `createKapomReport({ ... })` (object config) and `reportBuilder()` (fluent builder — section names follow the report anatomy; page header/footer are `BandBuilder` sub-builders with `.addBlock()` and auto-measured height; `title`/`content`/`summary`/`pageNumber`/`pageSetup`/… are chainable methods); both emit the same tree
- **Auto-measured band height**: a declarative page header/footer with no explicit `height` is measured from its blocks by the engine (no magic number)
- **Progressive disclosure**: zero-config sensible defaults → shorthand syntax → full declarative tree (pattern applied consistently across all config)
- **Strict TypeScript**: no `any`, `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` enforced
- **Block registry pattern**: extensible type system; built-in blocks self-register (Open/Closed Principle)
- **Universal delivery**: Node + browser (bundler-friendly; Node I/O isolated to `node-io.ts`, no static `node:` imports in core)
- **Cursor engine**: pure x/y tracking + page-break logic; `PdfCursor` separate from jsPDF
- **Numeric strategy**: arithmetic boundary; supports Decimalish (number|string) with `NumericStrategy` contract
- **Number formatting**: Intl.NumberFormat with locale (default th-TH, 2 decimals) + column-level override
- **Date formatting**: Intl.DateTimeFormat with Buddhist calendar opt-in (default en-CA)
- **18 runnable examples** covering: facade zero-config, text/image blocks, save/preview, flat table, styled table, grouped table, nested group, nested table (master-detail), report header/section, composite multi-section report, page header/footer, page number, system fields + anchor, signature + watermark, raw escape hatch, quotation (real-world branded document composed from row/keyValue/align), field service report (a data-filled form composed from box/row/divider — split into data / template / runner), modular report (a multi-page paginated sales report with a repeating logo/metadata header and page numbers, split into raw data / reusable template / runner)

### Technical

- ESM + CJS + .d.ts distribution via tsup
- peerDependencies: jsPDF 4.x, jspdf-autotable 5.x (not bundled)
- Node.js >=22.3 (for `process.getBuiltinModule` in Node I/O)
- jspdf-autotable module augmentation (lastAutoTable type) via side-effect import in index.ts
- Apache 2.0 / MIT dual-licensed

### Project Structure

- `src/core/` — cursor, engine, context, page-band, watermark, system-field, anchor, page-number, errors, text metrics/normalizer/draw
- `src/blocks/` — text, spacer, divider, image, table, signature, stack, section, row, keyValue, raw, block registry
- `src/table/` — column resolver, group resolver, group tree (recursive), column width computation, aggregates
- `src/format/` — number format, date format
- `src/font/` — font config, register fonts
- `src/report/` — report registry, report config resolver, node-io, createKapomReport facade
- `src/types/` — primitives, column, node, typography, jspdf-autotable augmentation
- `src/style/` — resolve cell style
- `examples/` — 15 demos (01-facade through 15-raw-escape-hatch, ordered basic→advanced)
- `tests/` — 374 tests, 45 test files (vitest)

### Notes

- All error messages in English (2026-07-07 decision, reversed Thai-default for zero-config UX)
- All code comments and examples in English
- "Page number" is a distinct concept from "page footer" — reserved-height band vs. margin-only annotation
- Master-detail (nested table) v1 scope: single-level nesting, no expand/collapse, no keep-together between master row and child
- "Nested group" (recursive GroupResolver.subGroup) is separate from "nested table" (TableNode.nested callback)
