// The example drawings shipped with the site (public/examples): the index lists real drawing files,
// each one opens as a document, draws, and gets a room name that follows the rules (never "main").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanDoc, toSVG } from '../../public/shared.js';
import { isNewerFile } from '../../public/version.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'examples');
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
// same rule as roomName() in editor/state.js (state.js needs a browser)
const roomName = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

test('the examples index lists every example file, each once, with a title and a line about it', () => {
  const files = index.examples.map((e) => e.file);
  assert.ok(files.length >= 4);
  assert.equal(new Set(files).size, files.length);
  assert.deepEqual([...files].sort(), fs.readdirSync(DIR).filter((f) => f.endsWith('.zibzo')).sort());
  for (const e of index.examples) {
    assert.ok(e.title && e.title.length <= 80, `${e.file} has a title`);
    assert.ok(e.about, `${e.file} says what it shows`);
    const room = roomName(e.title);
    assert.ok(room && room !== 'main', `${e.title} gives a usable room name`);
  }
});

for (const e of index.examples) {
  test(`example ${e.file} is a zibzo drawing that opens and draws`, () => {
    const raw = JSON.parse(fs.readFileSync(path.join(DIR, e.file), 'utf8'));
    assert.equal(raw.format, 'zibzo-drawing');
    assert.equal(isNewerFile(raw), false, 'not saved by a newer zibzo than this one');
    const doc = cleanDoc(raw.doc);
    assert.ok(Object.keys(doc.objects).length > 0, 'has objects');
    const svg = toSVG(doc);
    assert.match(svg, /^<\?xml|^<svg/);
    assert.ok(svg.length > 1000);
  });
}
