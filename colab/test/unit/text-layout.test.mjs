// Text alignment (al) and wrapping to a width (tw): the lines are computed once, from the
// font metrics, and every export draws the same lines in the same places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDoc, cleanObject, localBox, spec, textLayout, textLines, textWidth, toSVG, wrapParagraph } from '../../public/shared.js';
import { toPDF, toPSfrag, toTikZ } from '../../public/export.js';

const SANS = { family: 'sans' };
const base = { id: 'a', type: 'text', layer: 'base', z: 1, x: 10, y: 20, size: 20, stroke: '#000000', fill: 'none', sw: 1, dash: 'solid', op: 1 };
const doc = (o) => cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { ...base, ...o } } });
const LONG = 'The quick brown fox jumps over the lazy dog';

test('wrapParagraph: breaks at spaces, no line wider than the width, nothing lost', () => {
  const lines = wrapParagraph(LONG, 6, SANS);
  assert.ok(lines.length >= 3, lines.join('|'));
  for (const l of lines) assert.ok(textWidth(l, SANS) <= 6 + 1e-9, `"${l}" is too wide`);
  for (const l of lines) assert.equal(l, l.trim(), 'no space at the ends of a wrapped line');
  assert.equal(lines.join(' '), LONG);
});

test('wrapParagraph: a word wider than the width is broken between letters', () => {
  const lines = wrapParagraph('Supercalifragilistic', 3, SANS);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(''), 'Supercalifragilistic');
  for (const l of lines.slice(0, -1)) assert.ok(textWidth(l, SANS) <= 3 + 1e-9);
});

test('textLines: typed line breaks stay; each paragraph wraps on its own', () => {
  const lines = textLines({ ...base, text: 'short\n' + LONG, tw: 120 });
  assert.equal(lines[0], 'short');
  assert.ok(lines.length > 2);
  assert.deepEqual(textLines({ ...base, text: 'a  \nb' }), ['a  ', 'b'], 'a plain left text keeps its spaces, as before');
});

test('old texts (no al, no tw) are drawn exactly as before', () => {
  const e = spec({ ...base, text: 'one\ntwo' }).els[0];
  assert.equal(e.a['text-anchor'], null);
  assert.deepEqual(e.lines, [{ x: 10, y: 38.4, t: 'one' }, { x: 10, y: 63.4, t: 'two' }]);
});

test('centered and right-aligned lines: anchored at the middle / right side of the box', () => {
  const c = textLayout({ ...base, text: 'ab\nabcdef', al: 'c' });
  assert.equal(c.ax, 10 + c.W / 2);
  assert.ok(Math.abs(c.xs[0] - (10 + (c.W - c.ws[0]) / 2)) < 1e-9);
  assert.equal(c.xs[1], 10, 'the longest line fills the box');
  const e = spec({ ...base, text: 'ab\nabcdef', al: 'r' }).els[0];
  assert.equal(e.a['text-anchor'], 'end');
  assert.equal(e.lines[0].x, +(10 + c.W).toFixed(2));
  assert.equal(e.lines[0].al, 'r');
});

test('a wrapped text: the box is exactly the wrap width, as tall as its lines', () => {
  const o = { ...base, text: LONG, tw: 150 };
  const b = localBox(o), n = textLines(o).length;
  assert.equal(b.x, 10);
  assert.equal(b.w, 150);
  assert.ok(Math.abs(b.h - 20 * ((n - 1) * 1.25 + 1.14)) < 1e-9);
});

test('al and tw are checked like any property', () => {
  assert.ok(cleanObject({ ...base, text: 'x', al: 'c', tw: 100 }));
  assert.equal(cleanObject({ ...base, text: 'x', al: 'middle' }), null);
  assert.equal(cleanObject({ ...base, text: 'x', tw: -5 }), null);
});

test('SVG: one tspan per wrapped line, with text-anchor for centered text', () => {
  const svg = toSVG(doc({ text: LONG, tw: 150, al: 'c' }));
  assert.match(svg, /text-anchor="middle"/);
  assert.equal((svg.match(/<tspan /g) || []).length, textLines({ ...base, text: LONG, tw: 150 }).length);
});

test('PDF: each line of a right-aligned text starts where its width ends at the right side', () => {
  const o = { text: 'ab\nabcdef', al: 'r' }, lay = textLayout({ ...base, ...o });
  const pdf = toPDF(doc(o));
  const s = typeof pdf === 'string' ? pdf : Buffer.from(pdf).toString('latin1');
  // (the page counts from the drawing's corner, with the margin: compare the distance between the lines' starts)
  const xs = [...s.matchAll(/1 0 0 -1 ([\d.]+) [\d.]+ Tm/g)].map((m) => +m[1]);
  assert.equal(xs.length, 2);
  assert.ok(Math.abs((xs[0] - xs[1]) - (lay.xs[0] - lay.xs[1])) < 0.02, xs.join());
});

test('TikZ: one node per line, anchored base / base east, with the line breaks already made', () => {
  const t = toTikZ(doc({ text: LONG, tw: 150, al: 'c' }));
  const n = textLines({ ...base, text: LONG, tw: 150 }).length;
  assert.equal((t.match(/anchor=base,/g) || []).length, n);
  assert.match(toTikZ(doc({ text: 'x\nyy', al: 'r' })), /anchor=base east/);
  assert.match(toTikZ(doc({ text: 'x' })), /anchor=base west/);
});

test('PSfrag: centered / right lines are replaced with [Bc] / [Br]; a styled text stays in the EPS', () => {
  assert.match(toPSfrag(doc({ text: LONG, tw: 150, al: 'c' })).tex, /\\psfrag\{tx1\}\[Bc\]\[Bc\]/);
  assert.match(toPSfrag(doc({ text: 'a\nbb', al: 'r' })).tex, /\\psfrag\{tx2\}\[Br\]\[Br\]/);
  const styled = toPSfrag(doc({ text: LONG, tw: 150, al: 'c', fill: '#ffd43b', ow: 0.05 }));
  assert.doesNotMatch(styled.tex, /\\psfrag\{tx/);
});
