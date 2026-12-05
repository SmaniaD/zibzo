// Exports (shared.js toSVG, export.js): the sample drawing exported in each format is
// compared with a copy saved in snapshots/. If a change alters the output on purpose,
// save the copies again with:  npm run test:update   (and check the diff in git before committing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawingBox, toSVG } from '../../public/shared.js';
import { fontFiles, toEPS, toPDF, toPSfrag, toTikZ } from '../../public/export.js';
import { sampleDoc } from './fixtures.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'snapshots');
const UPDATE = process.env.UPDATE_SNAPSHOTS === '1';

function snapshot(name, text) {
  const file = path.join(DIR, name);
  if (UPDATE || !fs.existsSync(file)) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file, text);
    return;
  }
  const want = fs.readFileSync(file, 'utf8');
  if (text !== want) {
    const a = text.split('\n'), b = want.split('\n');
    const i = a.findIndex((l, k) => l !== b[k]);
    assert.fail(`${name} changed (line ${i + 1}):\n  now: ${a[i]}\n  before: ${b[i]}\nIf it was on purpose: npm run test:update`);
  }
}

const doc = sampleDoc();
const box = drawingBox(doc);

test('SVG', () => {
  const s = toSVG(doc);
  assert.match(s, new RegExp(`viewBox="${box.x} ${box.y} ${box.w} ${box.h}"`));
  assert.equal((s.match(/inkscape:groupmode="layer"/g) || []).length, doc.layers.length);
  snapshot('sample.svg', s);
});

test('PDF', () => {
  const s = toPDF(doc, { compress: false }); // (the snapshot shows the drawing operators as they are)
  assert.ok(s.startsWith('%PDF-'));
  assert.match(s, /%%EOF\s*$/);
  snapshot('sample.pdf', s);
});

test('PDF embeds Helvetica, Times, Courier and Symbol when their files come (print shops ask for every font inside)', () => {
  const FONTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/fonts');
  const d = { v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: {
    a: { id: 'a', type: 'text', layer: 'base', x: 0, y: 0, size: 20, text: 'Hello \u03b1', font: 'sans', z: 1 },
    b: { id: 'b', type: 'text', layer: 'base', x: 0, y: 40, size: 20, text: 'Times', font: 'serif', bold: true, z: 2 },
    c: { id: 'c', type: 'text', layer: 'base', x: 0, y: 80, size: 20, text: 'Mono', font: 'mono', italic: true, z: 3 },
  } };
  const files = fontFiles(d, '.otf');
  assert.deepEqual(files.sort(), ['outline-mono-i.otf', 'outline-sans-r.otf', 'outline-serif-b.otf', 'symbol.otf']);
  const fonts = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(FONTS_DIR, f))]));
  const s = toPDF(d, { compress: false, fonts });
  const names = [...s.matchAll(/\/BaseFont \/(\S+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(names, ['StandardSymbolsPS', 'TeXGyreCursor-Italic', 'TeXGyreHeros-Regular', 'TeXGyreTermes-Bold']);
  assert.equal((s.match(/\/FontFile3/g) || []).length, 4);
  assert.match(s, /\/Differences \[32 \/space \/exclam \/universal/);
});

test('EPS', () => {
  const s = toEPS(doc);
  assert.ok(s.startsWith('%!PS-Adobe-3.0 EPSF-3.0'));
  // in points (1 px = 0.75 pt), rounded up
  assert.match(s, new RegExp(`%%BoundingBox: 0 0 ${Math.ceil(box.w * 0.75)} ${Math.ceil(box.h * 0.75)}`));
  snapshot('sample.eps', s);
});

test('TikZ (standalone)', () => {
  const s = toTikZ(doc, { standalone: true });
  assert.match(s, /\\begin\{tikzpicture\}/);
  assert.match(s, /\\end\{document\}/);
  snapshot('sample.tex', s);
});

test('LaTeX + PSfrag', () => {
  const r = toPSfrag(doc);
  assert.ok(r.eps.startsWith('%!PS-Adobe'));
  snapshot('sample-psfrag.eps', r.eps);
  snapshot('sample-psfrag.tex', r.tex);
});

test('exporting does not change the drawing', () => {
  const d = sampleDoc(), before = JSON.stringify(d);
  toSVG(d); toPDF(d); toEPS(d); toTikZ(d); toPSfrag(d);
  assert.equal(JSON.stringify(d), before);
});
