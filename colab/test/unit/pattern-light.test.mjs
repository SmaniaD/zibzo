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

test('PDF export draws the shaded pattern cell by cell inside a clip', () => {
  const doc = { layers: [{ id: 'L', name: 'L', visible: true }], objects: { r1: rect({ hlum: 0.8, hlk: 'radial' }) } };
  const out = toPDF(doc), pdf = typeof out === 'string' ? out : new TextDecoder('latin1').decode(out);
  assert.ok(/ W n/.test(pdf), 'clip path');
});

test('flipping mirrors the light and shade ends', () => {
  const o = rect({ hlum: 0.5, hlpts: [0.1, 0.5, 0.9, 0.5] });
  const p = flipPatch(o, 'x', 100);
  assert.deepEqual(p.hlpts, [0.9, 0.5, 0.1, 0.5]);
});
