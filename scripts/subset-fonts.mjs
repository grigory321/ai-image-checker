import { readFile, writeFile } from 'node:fs/promises';
import subsetFont from 'subset-font';

const [japanese, latin, out] = process.argv.slice(2);

if (!japanese || !latin || !out) {
  console.error('usage: node scripts/subset-fonts.mjs <ZenMaruGothic.ttf> <Nunito.ttf> <outDir>');
  process.exit(1);
}

const JAPANESE = [
  'index.html',
  'src/i18n/ja.ts',
  'src/canvaskeys.ts',
  'src/core/dwtdct.ts',
  'src/core/provider.ts',
  'src/core/vaetiledata.ts',
];
const LATIN = ['index.html', 'src/i18n/en.ts', 'src/i18n/ru.ts'];

const range = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));

const ASCII = range(0x20, 0x7e);
const KANA = range(0x3041, 0x30ff);
const CYRILLIC = [...range(0x0410, 0x044f), 'Ё', 'ё'];
const MARKS = '、。「」『』（）｜：？！・ー〜…—–·°×→←';
const QUOTES = '«»„“”‘’…—–·°×№';

const read = async (paths) =>
  (await Promise.all(paths.map((path) => readFile(path, 'utf8')))).join('');
const unique = (...parts) => [...new Set(parts.flatMap((part) => [...part]))].join('');

const jobs = [
  [japanese, unique(await read(JAPANESE), KANA, ASCII, MARKS), 'zen-maru-gothic-900.woff2'],
  [latin, unique(await read(LATIN), ASCII, CYRILLIC, QUOTES), 'nunito-900.woff2'],
];

for (const [source, text, name] of jobs) {
  const subset = await subsetFont(await readFile(source), text, { targetFormat: 'woff2' });
  await writeFile(`${out}/${name}`, subset);
  console.log(name, `${(subset.length / 1024).toFixed(1)} KB`, `${[...text].length} characters`);
}
