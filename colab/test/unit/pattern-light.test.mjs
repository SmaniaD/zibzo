// Light and shade over a pattern (hlum, hlk, hlpts): any pattern, linear or radial
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanObject, flipPatch, lumPts, spec } from '../../public/shared.js';
import { toPDF } from '../../public/export.js';

const rect = (p) => ({ id: 'r1', type: 'rect', layer: 'L', z: 1, x: 0, y: 0, w: 200, h: 100, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, dash: 'solid', op: 1, hatch: 'dots', hgap: 10, hcol: '#e03131', ...p });

test('a hatching with light and shade gets the white mask pattern and the gradient layer', () => {
  const s = spec(rect({ hlum: 0.8 }));
  const tags = s.els.map((e) => e.tag + (e.a?.id ? '#' + e.a.id : ''));
  assert.ok(tags.includes('pattern#hm-r1'), 'white pattern for the mask');
  assert.ok(tags.includes('linearGradient#hl-r1'), 'linear light and shade');
  assert.ok(tags.includes('mask#m-r1'), 'mask');
  assert.ok(s.els.some((e) => e.lum === true), 'gradient layer above the pattern');
});

test('radial light and shade: a radialGradient centered at the middle by default', () => {
  const o = rect({ hlum: 1, hlk: 'radial' });
  const g = spec(o).els.find((e) => e.a?.id === 'hl-r1');
  assert.equal(g.tag, 'radialGradient');
  assert.deepEqual(lumPts(o).slice(0, 2), [0.5, 0.5]);
});

test('without hlum nothing changes', () => {
  assert.ok(!spec(rect({})).els.some((e) => e.a?.id === 'hl-r1' || e.lum));
});

test('hlk and hlpts are kept by cleanObject; bad values are dropped', () => {
  const ok = cleanObject(rect({ hlum: 0.5, hlk: 'radial', hlpts: [0.2, 0.3, 0.9, 0.3] }));
  assert.equal(ok.hlk, 'radial');
  assert.deepEqual(ok.hlpts, [0.2, 0.3, 0.9, 0.3]);
  const bad = cleanObject(rect({ hlum: 0.5, hlk: 'spiral', hlpts: [1, 2] }));
  assert.equal(bad?.hlk, undefined);
  assert.equal(bad?.hlpts, undefined);
});

test('PDF export paints the light and shade as smooth gradients, with no soft mask (no steps)', () => {
  const doc = { layers: [{ id: 'L', name: 'L', visible: true }], objects: { r1: rect({ hlum: 0.8, hlk: 'radial' }) } };
  const out = toPDF(doc, { compress: false }), pdf = typeof out === 'string' ? out : new TextDecoder('latin1').decode(out);
  assert.ok(/W n/.test(pdf), 'clip path');
  assert.ok(!/\/SMask/.test(pdf), 'no soft mask');
  assert.ok(/W n\n[-0-9. ]+ cm\n\/S\d+ sh/.test(pdf), 'each dot is filled with its own gradient (clip, then sh)');
  // a hatching: its color (#e03131) toward white, then toward black, in one shading of two halves
  assert.match(pdf, /\/FunctionType 3 .*\/Functions \[<< \/FunctionType 2 \/Domain \[0 1\] \/C0 \[0\.976 0\.838 0\.838\] \/C1 \[0\.878 0\.192 0\.192\]/);
});

test('PDF export: a tiling with light and shade paints each color of the motif toward white and black, with no soft mask', () => {
  const doc = {
    layers: [{ id: 'L', name: 'L', visible: true }], t_t1: { g: 'p4m', a: 200 },
    objects: {
      m1: { id: 'm1', type: 'rect', layer: 'L', z: 1, tl: 't1', x: 10, y: 10, w: 40, h: 30, stroke: '#1e1e1e', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1 },
      r1: rect({ hatch: 'tile', htl: 't1', hts: 0.5, hlum: 1, z: 2 }),
    },
  };
  const out = toPDF(doc, { compress: false }), pdf = typeof out === 'string' ? out : new TextDecoder('latin1').decode(out);
  assert.ok(!/\/SMask/.test(pdf), 'no soft mask');
  // the motif's yellow (#ffd43b) is the middle of its gradient: white..yellow, then yellow..black
  assert.match(pdf, /\/C1 \[1 0\.831 0\.231\] \/N 1 >> << \/FunctionType 2 \/Domain \[0 1\] \/C0 \[1 0\.831 0\.231\] \/C1 \[0 0 0\]/);
});

test('flipping mirrors the light and shade ends', () => {
  const o = rect({ hlum: 0.5, hlpts: [0.1, 0.5, 0.9, 0.5] });
  const p = flipPatch(o, 'x', 100);
  assert.deepEqual(p.hlpts, [0.9, 0.5, 0.1, 0.5]);
});

test('a tiling is clipped to its fundamental domain by default; free: true turns it off', async () => {
  const { tilePattern, cleanDoc } = await import('../../public/shared.js');
  const motif = { id: 'm1', type: 'rect', layer: 'L', z: 1, tl: 't1', x: -50, y: -50, w: 300, h: 300, stroke: 'none', fill: '#ff0000', sw: 1, dash: 'solid', op: 1 };
  const doc = (free) => ({ layers: [{ id: 'L', name: 'L', visible: true }], objects: { m1: motif }, t_t1: { g: 'p4m', a: 200, ...(free ? { free: true } : {}) } });
  const flat = (t) => JSON.stringify(t);
  const on = tilePattern('t1', doc(false)), off = tilePattern('t1', doc(true));
  assert.ok(flat(on.tree).includes('clip-path'), 'clipped copies');
  assert.ok(flat(on.tree).includes('data-clip'), 'polygon for the exporters');
  assert.ok(!flat(off.tree).includes('clip-path'), 'not clipped when free');
  assert.equal(cleanDoc(doc(true)).t_t1.free, true, 'the switch is kept');
});

test('the pattern offset (hox, hoy) moves where the pattern starts, not the shape', () => {
  const a = spec(rect({ hatch: 'horiz' })).els.find((e) => e.a?.id === 'h-r1');
  const b = spec(rect({ hatch: 'horiz', hox: 12, hoy: -7 })).els.find((e) => e.a?.id === 'h-r1');
  assert.equal(a.a.patternTransform, 'translate(0 0)');
  assert.equal(b.a.patternTransform, 'translate(12 -7)');
  assert.equal(cleanObject(rect({ hox: 12, hoy: -7 })).hox, 12);
});
