// Text alignment (al) and wrapping to a width (tw): the lines are computed once, from the
// font metrics, and every export draws the same lines in the same places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDoc, cleanObject, localBox, mathColor, spec, textLayout, textLines, textParts, textWidth, toSVG, wrapParagraph } from '../../public/shared.js';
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
  const pdf = toPDF(doc(o), { compress: false });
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

// ---- formulas inside a text ($...$)
const MJ = { vb: [0, -750, 1500, 1000], n: [['path', { d: 'M0 0L1000 0L1000 -600L0 -600Z' }, []]] }; // 1.5 em wide
const TALL = { vb: [0, -1400, 900, 2200], n: [['path', { d: 'M0 0L900 0L900 -1300L0 -1300Z' }, []]] };
const rich = (text, more = {}) => ({ ...base, text, tm: [{ s: 'A', mj: MJ }, { s: 'B', mj: TALL }], ...more });

test('textParts: $...$ is a formula, \\$ a dollar sign, $$ and a lone $ stay letters', () => {
  assert.deepEqual(textParts('a $x$ b'), [{ s: 'a ' }, { m: 'x' }, { s: ' b' }]);
  assert.deepEqual(textParts('costs \\$5, $$ and $'), [{ s: 'costs $5, $$ and $' }]);
  assert.deepEqual(textParts('$ $'), [{ s: '$ $' }], 'an empty formula is not a formula');
  assert.deepEqual(textParts('$a\nb$'), [{ s: '$a\nb$' }], 'a formula does not cross a line break');
});

test('a text without tm (every text from before) shows $ as a letter', () => {
  const lay = textLayout({ ...base, text: 'Old text: $x$' });
  assert.equal(lay.rich, undefined);
  assert.equal(spec({ ...base, text: 'Old text: $x$' }).els[0].lines[0].t, 'Old text: $x$');
});

test('rich layout: the formula takes its own width, sits on the baseline and is never broken', () => {
  const lay = textLayout(rich('ab $A$ cd'));
  assert.equal(lay.rich, true);
  const [r0, m, r1] = lay.runs[0];
  assert.equal(r0.s, 'ab ');
  assert.equal(m.m, 'A');
  assert.ok(Math.abs(m.x - (10 + textWidth('ab ', SANS) * 20)) < 1e-9);
  assert.ok(Math.abs(r1.x - (m.x + 30)) < 1e-9, 'the next letters start after the 1.5 em formula');
  // wrapping: "($A$)" is one word, it moves to the next line whole
  const w = textLayout(rich('word word ($A$)', { tw: textWidth('word word ', SANS) * 20 + 5 }));
  assert.deepEqual(w.lines, ['word word', '($A$)']);
});

test('rich layout: a tall formula pushes its line down; plain lines keep the usual spacing', () => {
  const plain = textLayout(rich('x\ny'));
  assert.equal(plain.rich, undefined, 'no formula: laid out as a plain text');
  const lay = textLayout(rich('x\n$B$\ny'));
  assert.ok(lay.ys[1] - lay.ys[0] > 20 * 1.25, 'the line with the tall formula is further down');
  assert.ok(lay.ys[0] === 20 + 0.92 * 20);
  assert.ok(Math.abs(localBox(rich('x\n$B$\ny')).h - lay.h) < 1e-9, 'the box covers all the lines');
});

test('spec: the formulas are drawn as MathJax groups on the baseline, in the text color', () => {
  const s = spec(rich('ab $A$ cd', { stroke: '#1864ab' }));
  const g = s.els.filter((e) => e.math);
  assert.equal(g.length, 1);
  assert.equal(g[0].a.fill, '#1864ab');
  assert.match(g[0].a.transform, /^translate\([\d.]+ 38\.4\) scale\(0\.02\)/);
  assert.equal(s.els[0].lines.length, 2, 'two runs of letters, one on each side');
});

test('spec: a styled text paints its formulas like its letters (gradient, pattern, outline)', () => {
  const o = rich('ab $A$ cd', { fill: '#ffd43b', grad: 'linear', fill2: '#1864ab', ow: 0.05, stroke: '#000000' });
  const s = spec(o);
  const f = s.els.filter((e) => e.math);
  assert.equal(f.length, 1);
  assert.equal(f[0].tag, 'path', 'one path in the text space, no MathJax group');
  assert.equal(f[0].a.fill, s.els.find((e) => e.lines).a.fill, 'the same paint as the letters');
  assert.equal(f[0].a.stroke, '#000000');
  assert.equal(f[0].a['stroke-width'], 1, 'the outline as thick as the letters');
  const x = textLayout(o).runs[0][1].x;
  assert.match(f[0].a.d, new RegExp(`^M${+x.toFixed(2)} 38\\.4L`), 'on the baseline, where the layout put it');
  // background + pattern: every part gets its background first
  const p = spec(rich('ab $A$ cd', { fill: '#ffd43b', hatch: 'dots', hcol: '#1864ab' }));
  assert.equal(p.els.filter((e) => e.under).length, 2);
  assert.ok(p.els.findIndex((e) => e.under && e.math) < p.els.findIndex((e) => e.lines && !e.under));
  // and the exports draw it (PSfrag keeps it in the EPS)
  assert.match(toSVG(doc(o)), /<path d="M[^"]+" fill="url\(#g-a\)"/);
  assert.ok(toPDF(doc(o)).length > 0);
  assert.doesNotMatch(toPSfrag(doc(o)).tex, /\\psfrag\{tx/);
});

test('mathColor: a light fill with a dark outline gives the outline color', () => {
  assert.equal(mathColor({ ...base, fill: '#ffd43b', ow: 0.04, stroke: '#000000' }), '#000000');
  assert.equal(mathColor({ ...base, fill: '#1864ab', stroke: '#000000' }), '#1864ab');
});

test('tm is checked: formulas must be valid drawings', () => {
  assert.ok(cleanObject(rich('a $A$')));
  assert.ok(cleanObject({ ...base, text: 'a', tm: 0 }), '0 = an ordinary text (used by undo)');
  assert.equal(cleanObject({ ...base, text: 'a', tm: [{ s: 'A', mj: { vb: [0, 0, 0, 0], n: [] } }] }), null);
});

test('TikZ and PSfrag: each line of a text with formulas is LaTeX text with $...$', () => {
  const d = doc(rich('The area is $A$ here', { al: 'c' }));
  assert.match(toTikZ(d), /anchor=base,[^\n]*\{The area is \$A\$~here\}/);
  const p = toPSfrag(d);
  assert.match(p.tex, /\\psfrag\{tx1\}\[Bc\]\[Bc\]\{[^\n]*\\sffamily The area is \$A\$~here\}/);
  assert.match(p.eps, /\(tx1\)/);
  // with a fill or outline it stays drawn in the EPS
  assert.doesNotMatch(toPSfrag(doc(rich('The area is $A$', { fill: '#ffd43b', ow: 0.05 }))).tex, /\\psfrag\{tx/);
});

test('a text that reads formulas but has none shows \\$ as a dollar sign', () => {
  assert.deepEqual(textLines({ ...base, text: 'costs \\$5', tm: [] }), ['costs $5']);
  assert.deepEqual(textLines({ ...base, text: 'costs \\$5' }), ['costs \\$5'], 'an ordinary text keeps the backslash');
});
