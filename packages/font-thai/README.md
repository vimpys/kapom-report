# kapom-report-font-thai

[Sarabun](https://github.com/cadsondemak/Sarabun) (regular and bold), ready to use as the Thai font of a [kapom-report](https://www.npmjs.com/package/kapom-report) PDF. No font files to find or load.

```bash
npm install kapom-report-font-thai
```

```ts
import { createKapomReport } from 'kapom-report';
import { sarabun } from 'kapom-report-font-thai';

createKapomReport({
  title: 'รายงานยอดขาย',
  font: sarabun,
  data: [{ สินค้า: 'กาแฟ', จำนวน: 42 }],
}).save();
```

With the fluent builder it is `reportBuilder().font(sarabun)`. Works in Node and in the browser, and adds about 240 KB to a browser bundle. A PDF only embeds the characters it uses.

To use a different font, pass your own files instead: see [Thai text](https://github.com/vimpys/kapom-report#thai-or-any-non-latin-text).

## License

The code is MIT. The Sarabun font is under the [SIL Open Font License 1.1](./OFL.txt), copyright 2018 The Sarabun Project Authors.
