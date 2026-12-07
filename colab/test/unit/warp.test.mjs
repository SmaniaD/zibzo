// The deformation lens (warp.js): the grid, the mapping, the presets, and that every export bends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aabb, boxCenter, cleanObject, flipPatch, lensCarry, lensOf, localBox, rotatePoint, setTextOutliner, spec, toSVG } from '../../public/shared.js';
import { toEPS, toPDF, toTikZ } from '../../public/export.js';
import { WARP_PRESETS, flipGWarp, flipWarp, gwMap, gwWorld, isGPiece, isGWarp, isWarp, makeGWarp, presetWarp, restWarp, warpBox, warpMap } from '../../public/warp.js';
import { sampleDoc } from './fixtures.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('isWarp accepts [] and well-formed grids only', () => {
  assert.ok(isWarp([]));
  assert.ok(isWarp(restWarp(2)));
  assert.ok(isWarp(restWarp(4, 3)));
  assert.ok(!isWarp([5, 5, ...new Array(50).fill(0)]));
  assert.ok(!isWarp([2, 2, 0, 0, 0]));
  assert.ok(!isWarp([2, 2, 0, 0, 0, 0, 0, 0, 0, 99]));
});

test('a lens at rest is the identity, at every grid size', () => {
  const b = { x: 10, y: 20, w: 200, h: 80 };
  for (const n of [2, 3, 4]) {
    const m = warpMap(restWarp(n), b);
    for (const [x, y] of [[10, 20], [57, 33], [210, 100], [-40, 300]]) {
      const [X, Y] = m(x, y);
      near(X, x); near(Y, y);
    }
  }
});

test('the corners of the box follow the corner control points', () => {
  const wp = restWarp(3);
  wp[2] = 0.1; wp[3] = -0.2; // top-left point: right 10% and up 20%
  const [X, Y] = warpMap(wp, { x: 0, y: 0, w: 100, h: 50 })(0, 0);
  near(X, 10); near(Y, -10);
});

test('warpBox gives a straight line some height', () => {
  const b = warpBox({ x: 0, y: 5, w: 100, h: 0 });
  assert.ok(b.h > 0);
  near(b.y + b.h / 2, 5);
});

test('flipWarp twice gives the same lens back', () => {
  for (const k of WARP_PRESETS) {
    const wp = presetWarp(k, 4, 3);
    assert.deepEqual(flipWarp(flipWarp(wp, 0), 0), wp);
    assert.deepEqual(flipWarp(flipWarp(wp, 1), 1), wp);
    assert.ok(isWarp(wp), k);
  }
});

test('a rectangle with a lens is drawn as one bent path', () => {
  const o = cleanObject({ id: 'a', type: 'rect', layer: 'L', x: 0, y: 0, w: 200, h: 100, fill: '#ff0000', wp: presetWarp('arc') });
  const els = spec(o).els.filter((e) => !e.defs);
  assert.equal(els.length, 1);
  assert.equal(els[0].tag, 'path');
  assert.match(els[0].a.d, /^M0 0C/);
  assert.equal(els[0].a.x, undefined);
  // the arc lifts the middle of the top edge: the box grows upward
  assert.ok(aabb(o).y < -10);
});

test('text without an outliner (Node) stays straight; with one, it bends as a path', () => {
  const t = sampleDoc().objects.t1;
  const a = spec(t);
  assert.deepEqual(spec({ ...t, wp: presetWarp('wave') }), a);
  setTextOutliner(() => 'M30 200L60 200L60 220L30 220Z');
  try {
    const els = spec({ ...t, wp: presetWarp('wave') }).els.filter((e) => !e.defs);
    assert.equal(els.length, 1);
    assert.equal(els[0].tag, 'path');
    assert.equal(els[0].a.fill, '#e03131');
  } finally { setTextOutliner(null); }
});

const info = (o) => { const box = localBox(o); return { box, c: boxCenter(box), rot: o.rot || 0 }; };

test('a group lens: members that touch stay touching, and each one carries the same frame', () => {
  const A = cleanObject({ id: 'a', type: 'rect', layer: 'L', x: 0, y: 0, w: 100, h: 50 });
  const B = cleanObject({ id: 'b', type: 'rect', layer: 'L', x: 100, y: 0, w: 60, h: 80, rot: 30 });
  const F = { c: { x: 90, y: 40 }, w: 200, h: 120, rot: 10 }, wp = presetWarp('bulge');
  A.gw = makeGWarp(F, info(A), wp);
  B.gw = makeGWarp(F, info(B), wp);
  assert.ok(isGPiece(A.gw) && isGPiece(B.gw));
  assert.ok(isGWarp([[7, ...A.gw], [9, ...B.gw]]) && !isGWarp([A.gw]));
  for (const o of [A, B]) { const W = gwWorld(o.gw, info(o)); near(W.c.x, 90, 1e-3); near(W.c.y, 40, 1e-3); near(W.rot, 10, 1e-6); }
  // the same drawing point, seen from A (unrotated) and from B (rotated 30°), goes to the same place
  const p = { x: 100, y: 20 }, ma = gwMap(A.gw, info(A).box), mb = gwMap(B.gw, info(B).box);
  const qa = ma(p.x, p.y);
  const r = (q, c, d) => { const t = (d * Math.PI) / 180, dx = q.x - c.x, dy = q.y - c.y; return { x: c.x + dx * Math.cos(t) - dy * Math.sin(t), y: c.y + dx * Math.sin(t) + dy * Math.cos(t) }; };
  const cb = info(B).c, pb = r(p, cb, -30), qb = mb(pb.x, pb.y), wb = r({ x: qb[0], y: qb[1] }, cb, 30);
  near(qa[0], wb.x, 1e-3); near(qa[1], wb.y, 1e-3);
  // moving a member moves its piece of the lens along
  const moved = { ...A, x: A.x + 40 };
  near(gwWorld(moved.gw, info(moved)).c.x, 130, 1e-3);
  assert.deepEqual(flipGWarp(flipGWarp(A.gw, 0), 0), A.gw);
});

test('a pattern bends with its object (laid out as shapes inside one big tile)', () => {
  const o = cleanObject({ id: 'p', type: 'rect', layer: 'L', x: 0, y: 0, w: 120, h: 80, fill: '#ffffff', hatch: 'diag1', hcol: '#000000', hgap: 10, wp: presetWarp('wave') });
  const pat = spec(o).els.find((e) => e.tag === 'pattern');
  assert.ok(pat.bent);
  assert.ok(+pat.a.width >= 120);
  const svg = toSVG({ v: 1, layers: [{ id: 'L', name: 'L', visible: true, locked: false }], objects: { p: o } });
  assert.match(svg, /<pattern[^>]*><g transform="translate\(/);
});

test('flipping an object flips its lens', () => {
  const o = cleanObject({ id: 'a', type: 'ellipse', layer: 'L', x: 0, y: 0, w: 100, h: 100, wp: presetWarp('shear', 2, 2) });
  const p = flipPatch(o, 'x', { x: 50, y: 50 });
  assert.deepEqual(p.wp, flipWarp(o.wp, 0));
});

test('every export bends the shapes with a lens', () => {
  const d = sampleDoc();
  for (const id of ['r1', 'e1', 'l1', 'p1', 'b1']) d.objects[id].wp = presetWarp('bulge');
  const plain = sampleDoc();
  for (const f of [toSVG, toPDF, toEPS, toTikZ]) {
    const a = f(plain), b = f(d);
    assert.ok(typeof b === 'string' || b instanceof Uint8Array);
    assert.notDeepEqual(b, a, f.name);
  }
  // the SVG has no rect or ellipse left (they became paths)
  assert.doesNotMatch(toSVG(d), /<rect[^>]*fill="#ffd43b"|<ellipse/);
});

test('lenses stack: a group lens on top of members that have their own and an inner group lens', () => {
  const o = cleanObject({ id: 'a', type: 'rect', layer: 'L', x: 0, y: 0, w: 100, h: 50, wp: presetWarp('arc') });
  const plain = spec(o).els.find((e) => e.tag === 'path').a.d;
  const F1 = { c: { x: 60, y: 25 }, w: 140, h: 60, rot: 0 }, F2 = { c: { x: 80, y: 40 }, w: 220, h: 120, rot: 0 };
  const one = { ...o, gw: [[11, ...makeGWarp(F1, info(o), presetWarp('wave'))]] };
  const two = { ...one, gw: [...one.gw, [12, ...makeGWarp(F2, info(o), presetWarp('bulge'))]] };
  assert.ok(isGWarp(two.gw));
  const d1 = spec(one).els.find((e) => e.tag === 'path').a.d, d2 = spec(two).els.find((e) => e.tag === 'path').a.d;
  assert.notEqual(d1, plain);
  assert.notEqual(d2, d1);
  // flipping keeps each lens's key and flips each piece
  const p = flipPatch(two, 'x', { x: 50, y: 25 });
  assert.deepEqual(p.gw.map((e) => e[0]), [11, 12]);
});

test('a gradient goes on after the lens: straight, over the bent shape', () => {
  const o = cleanObject({ id: 'g', type: 'rect', layer: 'L', x: 0, y: 0, w: 200, h: 100, fill: '#ff0000', fill2: '#0000ff', grad: 'linear', gang: 90, wp: presetWarp('arc') });
  const g = spec(o).els.find((e) => e.tag === 'linearGradient');
  // the arc lifts the top: the gradient starts above the old box, where the bent shape now begins
  assert.ok(+g.a.y1 < -10, g.a.y1);
  assert.ok(+g.a.y1 >= aabb(o).y - 1e-6);
  const flat = spec({ ...o, wp: [] }).els.find((e) => e.tag === 'linearGradient');
  near(+flat.a.y1, 0, 1e-6);
});

test('light and shade on a bent pattern: the EPS (like PDF and TikZ) shades each piece smoothly, by the shape\'s gradient', () => {
  const o = cleanObject({ id: 'h', type: 'rect', layer: 'L', x: 0, y: 0, w: 200, h: 120, fill: '#ffffff', hatch: 'dots', hcol: '#1971c2', hgap: 12, hlum: 1, hlk: 'linear', wp: presetWarp('arc') });
  const txt = toEPS({ v: 1, layers: [{ id: 'L', name: 'L', visible: true, locked: false }], objects: { h: o } });
  // the shape's space kept once, each piece painted with the gradient set back in it (white -> color -> black)
  assert.equal((txt.match(/\/zL0 matrix currentmatrix def/g) || []).length, 1);
  const pieces = (txt.match(/zL0 setmatrix [^\n]* shfill/g) || []).length;
  assert.ok(pieces >= 8, `only ${pieces} shaded pieces`);
  assert.match(txt, /\/FunctionType 3 \/Domain \[0 1\] \/Functions \[<< \/FunctionType 2 \/Domain \[0 1\] \/C0 \[1 1 1\]/);
});

test('a small tiling bends too (thousands of copies), each copy still cut to its domain', async () => {
  const { withTileDoc } = await import('../../public/shared.js');
  const L = [{ id: 'L', name: 'L', visible: true }], base = { layer: 'L', z: 1, stroke: '#1e1e1e', sw: 2, dash: 'solid', op: 1 };
  const doc = { layers: L, t_t1: { g: 'p4m', a: 200 }, objects: {
    m1: { ...base, id: 'm1', type: 'rect', tl: 't1', x: 10, y: 10, w: 40, h: 30, fill: '#ffd43b' },
    r1: { ...base, id: 'r1', type: 'rect', z: 2, x: 0, y: 0, w: 600, h: 400, fill: '#ffffff', hatch: 'tile', htl: 't1', hts: 0.05, wp: presetWarp('bulge') } } };
  const pat = withTileDoc(doc, () => spec(doc.objects.r1)).els.find((e) => e.tag === 'pattern');
  assert.ok(pat.bent, 'bent (it used to stay straight past 20000 pieces × cells)');
  const json = JSON.stringify(pat.tree);
  assert.ok((json.match(/"path"/g) || []).length > 10000);
  assert.ok((json.match(/"data-clip"/g) || []).length > 1000, 'the copies keep their clip to the domain');
  const pdf = toPDF(doc, { compress: false });
  assert.ok(pdf.length > 100000);
});

test('a fine hatching through a lens becomes a few merged paths, not one per line', () => {
  const o = cleanObject({ id: 'p', type: 'rect', layer: 'L', x: 0, y: 0, w: 600, h: 400, fill: '#ffffff', hatch: 'diag1', hcol: '#000000', hgap: 3, wp: presetWarp('wave') });
  const pat = spec(o).els.find((e) => e.tag === 'pattern');
  assert.ok(pat.bent);
  const n = (JSON.stringify(pat.tree).match(/"path"/g) || []).length;
  assert.ok(n > 0 && n < 200, `${n} paths`);
});

test('a bent hatching\'s lines run on from cell to cell (one path across many cells, not a piece per cell)', () => {
  for (const hatch of ['horiz', 'zig', 'diag1']) {
    const o = cleanObject({ id: 'p', type: 'rect', layer: 'L', x: 0, y: 0, w: 400, h: 100, fill: '#ffffff', hatch, hcol: '#000000', hgap: 8, wp: presetWarp('bulge') });
    const pat = spec(o).els.find((e) => e.tag === 'pattern');
    assert.ok(pat.bent);
    const ds = JSON.stringify(pat.tree).match(/"d":"[^"]*"/g) || [];
    const subpaths = ds.reduce((t, d) => t + (d.match(/M/g) || []).length, 0);
    const cells = (400 / 8) * (100 / 8);
    // a piece per cell would be ~cells subpaths (diag1: 3 per cell); joined, a line is cut only between blocks
    assert.ok(subpaths > 0 && subpaths < cells / 2, `${hatch}: ${subpaths} subpaths for ~${cells} cells`);
  }
});

test('wide stripes under a strong lens are cut at the box (the folded space outside doesn\'t come back in)', () => {
  // (Daniel's drawing: wide diagonal stripes, a lens that folds the space around the box's lower left corner)
  const wp = [4, 4, -0.4339, -0.237, 0.0866, -0.4928, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -0.7906, 1.0734, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const o = cleanObject({ id: 'p', type: 'rect', layer: 'L', x: 276.16, y: -73.99, w: 325.44, h: 317.21, fill: '#ffffff', hatch: 'diag1', hcol: '#1971c2', hgap: 113.91, hw: 33.58, wp });
  const pat = spec(o).els.find((e) => e.tag === 'pattern');
  assert.ok(pat.bent);
  // the lines far outside the box went through the lens too, landing hundreds of px away or folded back over
  // the object (stray stripes and stubs); now the lines are cut at the box (plus what a line's width still reaches)
  const ds = (JSON.stringify(pat.tree).match(/"d":"[^"]*"/g) || []).join(' ');
  // (the tile's paths are relative to the object's box corner: brought back to the page here)
  const pts = ds.match(/-?\d+(\.\d+)?/g).map(Number).map((v, k) => v + (k % 2 ? o.y : o.x));
  const far = [];
  for (let k = 0; k + 1 < pts.length; k += 2) if (pts[k] < -500 || pts[k] > 1200 || pts[k + 1] < -600 || pts[k + 1] > 800) far.push([pts[k], pts[k + 1]]);
  assert.equal(far.length, 0, `bent far away: ${JSON.stringify(far.slice(0, 3))}`);
});

test('a bent pattern\'s tile covers the whole bent object (no copy of the tile shows inside it)', () => {
  // (Daniel's drawing: few wide stripes; where none reached the outline, the tile was smaller than the object and
  // its next copy put a stray bit of stripe in the corner)
  const wp = [4, 4, -0.3067, -0.3335, 0.0939, -0.3579, 0.2816, -0.6041, 0.4572, -0.9127, -0.0349, 0.0422, -0.0746, 0.0421, 0.1076, -0.1797, 0.221, -0.3391, -0.7906, 1.0734, 0.1337, 0.1193, 0.0096, -0.2306, -0.0032, 0.0007, -0.1078, 0.7035, 0.3057, 0.5367, 0.6421, 0.1488, 0.7406, -0.0493];
  const o = cleanObject({ id: 'p', type: 'rect', layer: 'L', x: 368.86, y: -215.13, w: 375.14, h: 355.07, fill: '#ffffff', hatch: 'horiz', hcol: '#1971c2', hgap: 108, hw: 18.5, wp });
  const pat = spec(o).els.find((e) => e.tag === 'pattern');
  assert.ok(pat.bent);
  const [ox, oy] = pat.a.patternTransform.match(/-?[\d.]+/g).map(Number), S = +pat.a.width;
  const L = lensOf(o), lb = localBox(o);
  for (let k = 0; k <= 20; k++) for (const [x, y] of [[lb.x + (lb.w * k) / 20, lb.y], [lb.x + (lb.w * k) / 20, lb.y + lb.h], [lb.x, lb.y + (lb.h * k) / 20], [lb.x + lb.w, lb.y + (lb.h * k) / 20]]) {
    const [X, Y] = L.map(x, y);
    assert.ok(X >= ox && X <= ox + S && Y >= oy && Y <= oy + S, `outline point ${X.toFixed(0)},${Y.toFixed(0)} outside the tile`);
  }
});

test('a wide zigzag under a strong lens has no loose bits along the outline', () => {
  // (Daniel's drawing: the zigzag's lines were cut into bits at the box's edge and where they cross into the next
  // block; bent, the bits' square ends stuck out as stubs. Now the parts have butt ends and lie over each other,
  // and a line runs on past the box as one piece: no loose end inside the object)
  const wp = [4, 4, -1.0264, -0.4556, 0.0939, -0.3579, 0.2816, -0.6041, 0.3153, -0.6712, -0.0349, 0.0422, -0.0746, 0.0421, 0.1076, -0.1797, 0.221, -0.3391, -0.235, 0.2795, 0.1337, 0.1193, 0.0096, -0.2306, -0.0032, 0.0007, 0.1695, 1.3507, 1.0584, 1.3186, 0.6421, 0.1488, 0.7926, 0.479];
  const o = cleanObject({ id: 'p', type: 'rect', layer: 'L', x: 344.6, y: -299.53, w: 375.14, h: 355.07, fill: '#ffffff', hatch: 'zig', hcol: '#1971c2', hgap: 108, hw: 72.5, wp });
  const pat = spec(o).els.find((e) => e.tag === 'pattern');
  assert.ok(pat.bent);
  // (the tile's paths are relative to the object's box corner: the tile's offset is undone by a group inside it)
  const L = lensOf(o), lb = localBox(o), ring = [];
  for (let k = 0; k < 40; k++) ring.push(L.map(lb.x + (lb.w * k) / 40, lb.y));
  for (let k = 0; k < 40; k++) ring.push(L.map(lb.x + lb.w, lb.y + (lb.h * k) / 40));
  for (let k = 40; k > 0; k--) ring.push(L.map(lb.x + (lb.w * k) / 40, lb.y + lb.h));
  for (let k = 40; k > 0; k--) ring.push(L.map(lb.x, lb.y + (lb.h * k) / 40));
  const inside = (X, Y) => { let r = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > Y !== yj > Y && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi) r = !r; } return r; };
  // every bit of line: butt ends, and an end inside the object lies on another bit (where a line was cut in two)
  const subs = [];
  const walk = (n) => {
    if (n[0] === 'path') {
      assert.equal(n[1]['stroke-linecap'], 'butt');
      for (const sub of n[1].d.split('M').slice(1)) {
        const v = sub.match(/-?[\d.]+/g).map(Number), pts = [];
        for (let k = 0; k + 1 < v.length; k += 2) pts.push([v[k] + lb.x, v[k + 1] + lb.y]);
        subs.push(pts);
      }
    }
    (n[2] || []).forEach(walk);
  };
  pat.tree.forEach(walk);
  assert.ok(subs.length > 4);
  for (const pts of subs) for (const [X, Y] of [pts[0], pts[pts.length - 1]]) {
    if (!inside(X, Y)) continue;
    assert.ok(subs.some((q) => q !== pts && q.some(([x, y]) => Math.hypot(x - X, y - Y) < 18)), `a loose end at ${X.toFixed(0)},${Y.toFixed(0)}`);
  }
});

test('a thick arrow\'s bent pattern covers its whole body, not only the strip around its middle line', () => {
  const o = cleanObject({ id: 'a', type: 'line', layer: 'L', x1: 0, y1: 0, x2: 400, y2: 0, thick: 80, h2: 'tri', sw: 2, fill: '#ffffff', hatch: 'horiz', hgap: 10, hcol: '#1971c2', wp: presetWarp('shear', 4, 4, 0.02) });
  const p = spec(o).els.find((e) => e.tag === 'pattern');
  assert.ok(p.bent, 'the pattern is bent'); // (barely: the tile's size is then the area the lines cover)
  // the lines (10 apart) span the body, 80 thick and more at the head, not only the box of the middle line (0 high)
  const ys = [];
  const walk = (n) => { if (n[0] === 'path') for (const m of n[1].d.matchAll(/M([-\d.]+) ([-\d.]+)/g)) ys.push(+m[2]); (n[2] || []).forEach(walk); };
  p.tree.forEach(walk);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 80, `lines from ${Math.min(...ys)} to ${Math.max(...ys)}`);
});

test('shapes made from a bent shape (Pattern/Tiling/Text to shapes) carry its lens and bend exactly the same', () => {
  const lb0 = { x: 0, y: 0, w: 300, h: 200 };
  const own = presetWarp('bulge', 4, 4, 0.8);
  const o = cleanObject({ id: 'o', type: 'rect', layer: 'L', ...lb0, rot: 25, fill: '#ffffff', wp: own });
  // with a group lens on top too
  const F = { c: { x: 180, y: 90 }, w: 500, h: 300, rot: -10 }, box = localBox(o);
  o.gw = [[77, ...makeGWarp(F, { box, c: boxCenter(box), rot: 25 }, presetWarp('arc', 4, 4, 0.5))]];
  const L = lensCarry(o);
  const q = cleanObject({ id: 'q', type: 'rect', layer: 'L', x: 60, y: 40, w: 50, h: 30, rot: 10, fill: '#000000' });
  q.gw = L.put(q);
  assert.equal(q.gw.length, 2);
  assert.equal(q.gw[1][0], 77, 'the group lens keeps its key');
  // a point of the drawing (x, y) taken through obj's lenses, as it is drawn (into its space, bent, turned back)
  const world = (obj, x, y) => {
    const b = localBox(obj), c = boxCenter(b), r = obj.rot || 0, m = lensOf(obj).map;
    const pl = rotatePoint({ x, y }, c, -r), [X, Y] = m(pl.x, pl.y);
    return rotatePoint({ x: X, y: Y }, c, r);
  };
  const qc = boxCenter(localBox(q));
  for (const [x, y] of [[60, 40], [110, 40], [85, 55], [60, 70], [110, 70]]) {
    const pw = rotatePoint({ x, y }, qc, 10); // a point of q, in the drawing
    const viaO = world(o, pw.x, pw.y), viaQ = world(q, pw.x, pw.y);
    near(viaO.x, viaQ.x, 0.01); near(viaO.y, viaQ.y, 0.01);
  }
  // the shape itself: its own lens becomes the first piece, and it looks the same
  const o2 = { ...o, ...L.self };
  assert.deepEqual(o2.wp, []);
  for (const [x, y] of [[0, 0], [150, 100], [300, 200]]) { const a = world(o, x, y), b = world(o2, x, y); near(a.x, b.x, 0.01); near(a.y, b.y, 0.01); }
});
