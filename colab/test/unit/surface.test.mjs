// Surface lenses (surface.js): Noise, Dew, Pores. Light pre-deploy detail, like every test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasSurface, isSurface, newSurface, surfaceDeco, surfaceMap, setTextureDetail } from '../../public/surface.js';
import { bentByLens, cleanDoc, spec, toSVG } from '../../public/shared.js';
import { toEPS, toPDF, toTikZ } from '../../public/export.js';

setTextureDetail('lite');
const b = { x: 0, y: 0, w: 200, h: 150 };

test('a surface lens is checked by cleanDoc and only kept when valid', () => {
  assert.ok(isSurface([]) && isSurface([0, 0.3, 20, 5, 0, 0]));
  assert.ok(!isSurface([3, 0.3, 20, 5, 0, 0]) && !isSurface([0, 2, 20, 5, 0, 0]) && !isSurface([0, 0.3, 20, 5.5, 0, 0]));
  const d = cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: {
    a: { id: 'a', type: 'rect', layer: 'base', x: 0, y: 0, w: 10, h: 10, z: 1, sf: [1, 0.5, 10, 3, 0, 0] },
    c: { id: 'c', type: 'rect', layer: 'base', x: 0, y: 0, w: 10, h: 10, z: 2, sf: ['x'] },
  } });
  assert.deepEqual(d.objects.a.sf, [1, 0.5, 10, 3, 0, 0]);
  assert.ok(!d.objects.c || !hasSurface(d.objects.c));
});

test('noise moves points by a bounded amount, the same for the same seed; pores move nothing', () => {
  const sf = newSurface('noise', b, 0, 0, 9), m = surfaceMap(sf, b), m2 = surfaceMap(sf, b);
  let moved = 0;
  for (let i = 0; i < 50; i++) {
    const x = i * 4, y = (i * 7) % 150, [X, Y] = m(x, y);
    assert.deepEqual([X, Y], m2(x, y));
    const d = Math.hypot(X - x, Y - y);
    assert.ok(d <= sf[1] * sf[2] * 0.9 * Math.SQRT2 + 1e-9);
    if (d > 0.01) moved++;
  }
  assert.ok(moved > 25);
  assert.equal(surfaceMap(newSurface('pores', b), b), null);
});

test('dew drops magnify inside and leave their edge and the outside in place', () => {
  const sf = [1, 1, 20, 4, 0, 0], m = surfaceMap(sf, b);
  const deco = surfaceDeco(sf, b);
  assert.ok(deco.length >= 2, 'shadows and highlights');
  // somewhere a point is pushed outward (magnified), and the corners stay
  let pushed = false;
  for (let x = 1; x < 200 && !pushed; x += 1.3) for (let y = 1; y < 150 && !pushed; y += 1.7) { const [X, Y] = m(x, y); if (Math.hypot(X - x, Y - y) > 1) pushed = true; }
  assert.ok(pushed);
  assert.deepEqual(m(0, 0), [0, 0]);
});

test('a group shares one field: two halves side by side bend the same as one whole', () => {
  const whole = { x: 0, y: 0, w: 200, h: 100 }, left = { x: 0, y: 0, w: 100, h: 100 }, right = { x: 100, y: 0, w: 100, h: 100 };
  const sf = newSurface('noise', whole, 0, 0, 3);
  const mw = surfaceMap(sf, whole), ml = surfaceMap([...sf.slice(0, 4), 0, 0], left), mr = surfaceMap([...sf.slice(0, 4), 100, 0], right);
  assert.deepEqual(ml(40, 30), mw(40, 30));
  assert.deepEqual(mr(140, 30), mw(140, 30));
});

test('objects with surface lenses export in every format with no broken numbers', () => {
  const objects = {};
  ['noise', 'dew', 'pores'].forEach((k, i) => ['rect', 'ellipse', 'text'].forEach((type, j) => {
    const o = { id: `${k}${j}`, type, layer: 'base', x: j * 120, y: i * 120, w: 100, h: 100, z: i * 3 + j + 1, stroke: '#1e1e1e', sw: 2, fill: '#ffffff', hatch: 'grid', hcol: '#0b5d3b', hgap: 12, ...(type === 'text' ? { text: 'Zib', size: 40 } : {}) };
    o.sf = newSurface(k, { x: o.x, y: o.y, w: 100, h: 100 }, o.x, o.y, 5);
    objects[o.id] = o;
  }));
  const d = cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects });
  assert.ok(bentByLens(d.objects.noise0) && bentByLens(d.objects.dew1) && !bentByLens(d.objects.pores0));
  assert.ok(spec(d.objects.pores0).els.some((e) => e.deco), 'pores draw their hollows');
  for (const [name, out] of [['svg', toSVG(d)], ['pdf', toPDF(d, { compress: false })], ['eps', toEPS(d)], ['tikz', toTikZ(d, { standalone: true })]]) {
    assert.ok(!/NaN|undefined|Infinity/.test(out), `${name} has no broken numbers`);
    assert.ok(out.length < 3e6, `${name}: ${(out.length / 1e6).toFixed(2)} MB`);
  }
});
