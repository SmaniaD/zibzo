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
  for (const out of [text(toPDF(doc, { compress: false })), toEPS(doc)]) {
    assert.ok(out.includes('/C0 [1 0.831 0.231]'), 'first color');
    assert.ok(out.includes('/C1 [0.878 0.192 0.192]'), 'second color');
  }
});

test('a motif with a pattern: the PDF cell can find it (its resources are the page\'s)', () => {
  const pdf = text(toPDF(tiled({ fill: '#fff3bf', hatch: 'cross', hgap: 6, hcol: '#1864ab' }), { compress: false }));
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

test('PDF streams are compressed: much smaller, and they unpack to the same drawing', async () => {
  const { inflateSync } = await import('node:zlib');
  const doc = tiled({ fill: '#ffd43b', grad: 'linear', fill2: '#e03131', gang: 0 });
  Object.assign(doc.objects.r1, { w: 1200, h: 900, hts: 0.2 });
  // (light and shade no longer makes a big PDF: it is one soft mask now; many shapes make the page stream big)
  for (let i = 0; i < 400; i++) doc.objects[`s${i}`] = { ...base, id: `s${i}`, type: 'rect', z: 3 + i, x: (i % 20) * 50, y: Math.floor(i / 20) * 40, w: 30, h: 20, fill: '#74c0fc' };
  const raw = text(toPDF(doc, { compress: false })), z = text(toPDF(doc));
  assert.ok(z.length * 4 < raw.length, `${z.length} vs ${raw.length}`);
  assert.ok(/^[\x00-\x7f]*$/.test(z), 'the file stays ASCII');
  // ASCII85 back to bytes
  const a85 = (s) => {
    const out = [];
    let g = [];
    for (const c of s.replace(/\s/g, '').replace(/~>$/, '')) {
      if (c === 'z' && !g.length) { out.push(0, 0, 0, 0); continue; }
      g.push(c.charCodeAt(0) - 33);
      if (g.length === 5) { let v = 0; for (const d of g) v = v * 85 + d; out.push(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); g = []; }
    }
    if (g.length) { const n = g.length; while (g.length < 5) g.push(84); let v = 0; for (const d of g) v = v * 85 + d; out.push(...[v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].slice(0, n - 1)); }
    return Buffer.from(out);
  };
  const streams = (pdf) => [...pdf.matchAll(/<< ([^\n]*?)\/Length (\d+) >>\nstream\n/g)].map((m) => {
    const data = pdf.substr(m.index + m[0].length, +m[2]);
    return m[1].includes('/FlateDecode') && !m[1].includes('/Image') ? inflateSync(a85(data)).toString('latin1') : data;
  });
  assert.deepEqual(streams(z), streams(raw));
});

test('EPS: a translucent pattern over a gradient background mixes with the gradient\'s middle color, not the paper', () => {
  const o = { ...base, id: 'e2', type: 'rect', x: 0, y: 0, w: 200, h: 160, fill: '#ffd43b', grad: 'linear', fill2: '#e03131', hatch: 'horiz', hgap: 20, hw: 6, hcol: '#000000', pa: 0.5 };
  const eps = toEPS({ layers: L, objects: { e2: o } });
  // middle of #ffd43b and #e03131: 0.939 0.512 0.212; half black over it: 0.47 0.256 0.106 (over white it was 0.5 0.5 0.5)
  assert.ok(eps.includes('0.47 0.256 0.106 rg'), 'line color mixed with the gradient');
  assert.ok(!eps.includes('0.5 0.5 0.5 rg'));
});

test('a shape whose tiling is gone has no pattern: no light-and-shade line, and Fill opacity applies', async () => {
  const { fillLayers, withTileDoc, spec } = await import('../../public/shared.js');
  const doc = tiled({});
  doc.objects.r1 = { ...doc.objects.r1, hlum: 1, fa: 0.4 };
  assert.equal(withTileDoc(doc, () => fillLayers(doc.objects.r1)).pat, 'tile');
  const lost = { ...doc, objects: { ...doc.objects, r1: { ...doc.objects.r1, htl: 'gone' } } };
  assert.equal(withTileDoc(lost, () => fillLayers(lost.objects.r1)).pat, '');
  const fillEl = withTileDoc(lost, () => spec(lost.objects.r1)).els.find((e) => e.tag === 'rect');
  assert.equal(fillEl.a['fill-opacity'], 0.4);
});

test('a translucent motif shape over the rest of the motif stays translucent in PDF, TikZ and EPS (it hid the motif)', async () => {
  const { toTikZ } = await import('../../public/export.js');
  // the "stained glass": an orange square, then a green glass at 44% over it, both in the motif; the shape has no
  // background, so the glass can't be mixed with it
  const doc = tiled({ fill: '#f08c00', stroke: 'none' });
  doc.objects.m2 = { ...base, id: 'm2', type: 'rect', tl: 't1', z: 2, x: 0, y: 0, w: 80, h: 80, stroke: 'none', fill: '#2f9e44', fa: 0.44 };
  doc.objects.r1.fill = 'none';
  const pdf = text(toPDF(doc, { compress: false }));
  assert.match(pdf, /\/ExtGState \/ca 0\.44 \/CA 0\.44/, 'PDF: the glass at 44%');
  const tex = toTikZ(doc, { standalone: true });
  assert.match(tex, /transparency group, opacity=0\.44/, 'TikZ: the glass at 44%');
  assert.match(tex, /\\begin\{scope\}\\clip /, 'TikZ: each cell clipped to its square (else the glass is painted twice where cells overlap)');
  const eps = toEPS(doc);
  // EPS: the glass over the paper (white): 1 - 0.44 * (1 - 0.184) = 0.641 ...; the orange under it again, tinted by
  // the glass: 0.941 * 0.56 + 0.184 * 0.44 = 0.608, 0.549 * 0.56 + 0.62 * 0.44 = 0.58, 0 * 0.56 + 0.267 * 0.44 = 0.117
  assert.ok(eps.includes('0.641 0.833 0.677 rg fill'), 'EPS: the glass mixed with the paper');
  assert.ok(eps.includes('0.608 0.58 0.117 rg'), 'EPS: the orange seen through the glass');
  assert.ok(eps.includes('0.941 0.549 0 rg'), 'EPS: the orange outside the glass keeps its color');
});

test('over the shape\'s own background, translucent motif shapes are mixed with it: same colors, no transparency', async () => {
  const { toTikZ } = await import('../../public/export.js');
  // a dark background (#1e1e1e = 0.118) and the green glass at 44% over an orange square
  const doc = tiled({ fill: '#f08c00', stroke: 'none' });
  doc.objects.m2 = { ...base, id: 'm2', type: 'rect', tl: 't1', z: 2, x: 0, y: 0, w: 80, h: 80, stroke: 'none', fill: '#2f9e44', fa: 0.44 };
  doc.objects.r1.fill = '#1e1e1e';
  const pdf = text(toPDF(doc, { compress: false }));
  assert.doesNotMatch(pdf, /\/ca 0\.44/, 'PDF: no transparency left');
  assert.doesNotMatch(toTikZ(doc, { standalone: true }), /opacity=0\.44/, 'TikZ: no transparency left');
  // glass over the background: 0.184 * 0.44 + 0.118 * 0.56 = 0.147, 0.62 * 0.44 + 0.118 * 0.56 = 0.339, 0.267 * 0.44 + 0.118 * 0.56 = 0.183
  // orange seen through the glass: 0.608 0.58 0.117 (as above)
  for (const [out, op] of [[pdf, 'rg'], [toEPS(doc), 'rg']]) {
    assert.ok(out.includes(`0.147 0.339 0.183 ${op}`), 'the glass mixed with the background');
    assert.ok(out.includes(`0.608 0.58 0.117 ${op}`), 'the orange seen through the glass');
  }
});
