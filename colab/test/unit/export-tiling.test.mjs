// Exports of tilings whose motif has its own gradient or pattern, and translucent patterns in EPS
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toEPS, toPDF } from '../../public/export.js';

const L = [{ id: 'L', name: 'L', visible: true }];
const base = { layer: 'L', z: 1, stroke: '#1e1e1e', sw: 2, dash: 'solid', op: 1 };
const tiled = (motif) => ({
  layers: L,
  t_t1: { g: 'p4m', a: 200 },
  objects: {
    m1: { ...base, id: 'm1', type: 'rect', tl: 't1', x: 10, y: 10, w: 40, h: 30, ...motif },
    r1: { ...base, id: 'r1', type: 'rect', z: 2, x: 0, y: 0, w: 300, h: 200, fill: '#ffffff', hatch: 'tile', htl: 't1', hts: 0.5 },
  },
});
const text = (out) => (typeof out === 'string' ? out : new TextDecoder('latin1').decode(out));

test('a motif with a gradient keeps its colors in PDF and EPS (it went black)', () => {
  const doc = tiled({ fill: '#ffd43b', grad: 'linear', fill2: '#e03131', gang: 0 });
  // the gradient's ends: 1 0.831 0.231 (#ffd43b) and 0.878 0.192 0.192 (#e03131)
  for (const out of [text(toPDF(doc)), toEPS(doc)]) {
    assert.ok(out.includes('/C0 [1 0.831 0.231]'), 'first color');
    assert.ok(out.includes('/C1 [0.878 0.192 0.192]'), 'second color');
  }
});

test('a motif with a pattern: the PDF cell can find it (its resources are the page\'s)', () => {
  const pdf = text(toPDF(tiled({ fill: '#fff3bf', hatch: 'cross', hgap: 6, hcol: '#1864ab' })));
  assert.ok(!pdf.includes('/Resources << >>'), 'no empty resources in a pattern');
  const cells = pdf.match(/\/PatternType 1 [^\n]*/g) || [];
  assert.ok(cells.length >= 2, 'the tiling and the motif\'s hatching');
  assert.ok(cells.every((c) => / \/Resources \d+ 0 R/.test(c)));
});

test('EPS: a translucent pattern mixes with the shape\'s own background, not with the paper', () => {
  const o = { ...base, id: 'e1', type: 'ellipse', x: 0, y: 0, w: 200, h: 160, fill: '#ffe3e3', hatch: 'horiz', hgap: 20, hw: 6, hcol: '#c92a2a', pa: 0.5 };
  const eps = toEPS({ layers: L, bg: '#000000', objects: { e1: o } });
  // #c92a2a half over #ffe3e3: (0.788 + 1) / 2 = 0.894 (over the black paper it was 0.394)
  assert.ok(eps.includes('0.894 0.527 0.527 rg'), 'line color mixed with the pink background');
});

test('a TikZ picture too big for pdflatex says to compile with lualatex', async () => {
  const { toTikZ, BIG_TIKZ } = await import('../../public/export.js');
  const small = tiled({ fill: '#1971c2' });
  assert.ok(!toTikZ(small, { standalone: true }).includes('BIG DRAWING'));
  assert.match(toTikZ(small, { standalone: true }), /Compile with pdflatex/);
  const big = { ...small, objects: { ...small.objects, r1: { ...small.objects.r1, w: 900, h: 700, hts: 0.1, hlum: 1 } } };
  const tex = toTikZ(big, { standalone: true });
  assert.ok(tex.length > BIG_TIKZ, `big enough to test (${tex.length})`);
  assert.match(tex, /Compile with lualatex/);
  assert.match(tex, /BIG DRAWING/);
  assert.match(toTikZ(big), /BIG DRAWING/);
});
