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

test('the bent outline of a moved object is its old one shifted (kept, not bent again), and its turned box hugs it', async () => {
  const { aabb, bentPts, rotatePoint, boxCenter, localBox } = await import('../../public/shared.js');
  const nodes = [];
  for (let i = 0; i < 40; i++) { const a = (i / 40) * 2 * Math.PI, r = 100 + 30 * Math.sin(5 * a); nodes.push(r * Math.cos(a), r * Math.sin(a), 0, 0, 0, 0); }
  const shapes = [
    { id: 'r1', type: 'rect', x: 10, y: 20, w: 300, h: 200, sf: [0, 0.4, 30, 7, 3, 5] },
    { id: 'e1', type: 'ellipse', x: -40, y: 5, w: 220, h: 140, sf: [1, 0.5, 20, 9, 0, 0], wp: [2, 2, 0, 0, 0.3, 0.1, 0, 0, 0.1, 0.2] },
    { id: 'b1', type: 'bezier', x: 0, y: 0, w: 260, h: 260, nodes, closed: true, sf: [0, 0.3, 25, 3, 40, 12] },
  ];
  for (const o of shapes) {
    const moved = { ...o, x: o.x + 123.4, y: o.y - 56.7 };
    // (a fresh bend at the new place: another stroke color makes it a new entry, with the same outline)
    const fresh = [...bentPts({ ...moved, stroke: '#123456' })];
    bentPts(o);
    const shifted = bentPts(moved);
    assert.equal(shifted.length, fresh.length, o.type);
    let worst = 0;
    for (let i = 0; i < fresh.length; i++) worst = Math.max(worst, Math.abs(fresh[i] - shifted[i]));
    assert.ok(worst < 0.02, `${o.type}: ${worst}`);
    const t = { ...moved, rot: 33 }, c = boxCenter(localBox(t));
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    for (let i = 0; i < fresh.length; i += 2) { const q = rotatePoint({ x: fresh[i], y: fresh[i + 1] }, c, 33); x1 = Math.min(x1, q.x); x2 = Math.max(x2, q.x); y1 = Math.min(y1, q.y); y2 = Math.max(y2, q.y); }
    const b = aabb(t);
    for (const [u, v] of [[b.x, x1], [b.y, y1], [b.x + b.w, x2], [b.y + b.h, y2]]) assert.ok(Math.abs(u - v) < 0.05, `${o.type} turned box ${u} vs ${v}`);
  }
});
