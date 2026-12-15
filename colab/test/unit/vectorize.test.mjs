// Vectorizing images (public/vectorize/): the tracer, the filters, the three modes and the shapes put over the image.
//
// The fixtures in test/unit/vectorize/ are black-and-white bitmaps (PBM) and, for each, the outlines made by the real
// Potrace 1.16 (`potrace -s file.pbm`), kept as SVG. The tracer must match the bitmap as well as Potrace does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanDoc } from '../../public/shared.js';
import { LAYER, parsePathData, transformSubs } from '../../public/import/common.js';
import { decompose, reverseSub, traceBitmap } from '../../public/vectorize/trace.js';
import { adjust, blur, grayOf, otsu, posterize, smoothEdges, threshold } from '../../public/vectorize/filters.js';
import { centerlines } from '../../public/vectorize/centerline.js';
import { PRESETS, suggest, vectorize } from '../../public/vectorize/vectorize.js';
import { imageMatrix, vectorObjects } from '../../public/vectorize/objects.js';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const fixture = (n) => fs.readFileSync(path.join(HERE, 'vectorize', n));

// ---- helpers

// a P4 (binary) PBM -> bitmap
function readPBM(buf) {
  let pos = 0;
  const tok = () => {
    for (;;) {
      while (/\s/.test(String.fromCharCode(buf[pos]))) pos++;
      if (buf[pos] !== 35) break;
      while (buf[pos] !== 10) pos++;
    }
    let s = '';
    while (!/\s/.test(String.fromCharCode(buf[pos]))) s += String.fromCharCode(buf[pos++]);
    return s;
  };
  assert.equal(tok(), 'P4');
  const w = +tok(), h = +tok();
  pos++;
  const data = new Uint8Array(w * h), row = (w + 7) >> 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = (buf[pos + y * row + (x >> 3)] >> (7 - (x & 7))) & 1;
  return { w, h, data };
}

// bitmap from a function of the pixel
const bitmap = (w, h, f) => { const data = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = f(x + 0.5, y + 0.5) ? 1 : 0; return { w, h, data }; };

// fills sub-paths (non-zero rule) at the pixel centers: the Béziers become short straight pieces
function rasterize(subsList, w, h) {
  const edges = []; // [x0, y0, x1, y1]
  for (const subs of subsList) for (const s of subs) {
    let [px, py] = s.pts[0];
    const start = [px, py];
    for (const g of s.segs) {
      // (enough straight pieces that the chord error stays far below a pixel)
      const n = Math.max(8, Math.ceil(Math.hypot(g[0] - px, g[1] - py) + Math.hypot(g[2] - g[0], g[3] - g[1]) + Math.hypot(g[4] - g[2], g[5] - g[3])));
      for (let k = 1; k <= n; k++) {
        const t = k / n, u = 1 - t;
        const x = u * u * u * px + 3 * u * u * t * g[0] + 3 * u * t * t * g[2] + t * t * t * g[4];
        const y = u * u * u * py + 3 * u * u * t * g[1] + 3 * u * t * t * g[3] + t * t * t * g[5];
        edges.push([k === 1 ? px : edges[edges.length - 1][2], k === 1 ? py : edges[edges.length - 1][3], x, y]);
      }
      [px, py] = [g[4], g[5]];
    }
    edges.push([px, py, start[0], start[1]]);
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5, xs = [];
    for (const [x0, y0, x1, y1] of edges) {
      if ((y0 <= cy) === (y1 <= cy)) continue;
      xs.push([x0 + ((cy - y0) * (x1 - x0)) / (y1 - y0), y1 > y0 ? 1 : -1]);
    }
    xs.sort((a, b) => a[0] - b[0]);
    let wind = 0, from = null;
    for (const [x, d] of xs) {
      const before = wind;
      wind += d;
      if (before === 0 && wind !== 0) from = x;
      else if (before !== 0 && wind === 0) for (let px = Math.max(0, Math.ceil(from - 0.5)); px < Math.min(w, Math.ceil(x - 0.5)); px++) out[y * w + px] = 1;
    }
  }
  return out;
}
const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
const shapesSubs = (shapes) => shapes.map((s) => s.subs);

// Potrace's SVG -> sub-paths in pixels (it draws in tenths of a point, upside down)
function potraceSubs(svg, h) {
  const m = [0.1, 0, 0, -0.1, 0, h];
  return [...svg.matchAll(/<path d="([^"]+)"/g)].map((r) => transformSubs(parsePathData(r[1].replace(/\s+/g, ' ')), m));
}
const segCount = (subsList) => subsList.reduce((n, subs) => n + subs.reduce((k, s) => k + s.segs.length, 0), 0);

// ---- the tracer

test('decompose: a ring and the island in its hole are three paths of alternating sign; small spots are dropped', () => {
  const bm = bitmap(60, 60, (x, y) => {
    const r = Math.hypot(x - 30, y - 30);
    return (r < 25 && r > 15) || r < 6 || (x > 58 && y > 58); // ring, island, and a 4-pixel spot
  });
  const all = decompose(bm, { turdsize: 0 });
  assert.deepEqual(all.map((p) => p.sign), [1, -1, 1, 1]);
  const kept = decompose(bm, { turdsize: 5 });
  assert.equal(kept.length, 3);
  const shapes = traceBitmap(bm, { turdsize: 5 });
  assert.equal(shapes.length, 2, 'the ring (with its hole) and the island');
  assert.equal(shapes[0].subs.length, 2);
  assert.equal(shapes[1].subs.length, 1);
  // the hole runs the other way (non-zero fill): rasterized, it matches the bitmap except along the edges
  const back = rasterize(shapesSubs(shapes), 60, 60);
  const want = Uint8Array.from(bm.data);
  for (let y = 58; y < 60; y++) for (let x = 58; x < 60; x++) want[y * 60 + x] = 0; // (the spot is gone)
  assert.ok(differ(back, want) < 120, `${differ(back, want)} pixels differ`);
});

test('a rectangle comes out as four straight sides with sharp corners', () => {
  const bm = bitmap(80, 60, (x, y) => x > 10 && x < 70 && y > 15 && y < 45);
  const [s] = traceBitmap(bm);
  const sub = s.subs[0];
  assert.equal(sub.segs.length, 4, JSON.stringify(sub));
  const P = [sub.pts[0], ...sub.segs.map((g) => g.slice(4, 6))].map(([x, y]) => `${Math.round(x)},${Math.round(y)}`);
  for (const c of ['10,15', '70,15', '70,45', '10,45']) assert.ok(P.includes(c), `${c} in ${P}`);
});

test('a disk comes out smooth, with few pieces and the right area', () => {
  const R = 40, bm = bitmap(100, 100, (x, y) => Math.hypot(x - 50, y - 50) < R);
  const [s] = traceBitmap(bm);
  assert.equal(s.subs.length, 1);
  assert.ok(s.subs[0].segs.length >= 4 && s.subs[0].segs.length <= 12, `${s.subs[0].segs.length} pieces`);
  const back = rasterize([s.subs], 100, 100);
  const area = back.reduce((a, v) => a + v, 0), pixels = bm.data.reduce((a, v) => a + v, 0);
  assert.ok(Math.abs(area - pixels) < 0.02 * pixels, `area ${area} for ${pixels} pixels`);
  // without joining, more pieces; with corners everywhere, a polygon (straight pieces only)
  const [raw] = traceBitmap(bm, { opticurve: false });
  assert.ok(raw.subs[0].segs.length > s.subs[0].segs.length);
  const [poly] = traceBitmap(bm, { alphamax: 0 });
  const straight = poly.subs[0].segs.every((g, i, a) => {
    const p = i ? a[i - 1].slice(4, 6) : poly.subs[0].pts[0];
    const cross = (q) => (g[4] - p[0]) * (q[1] - p[1]) - (g[5] - p[1]) * (q[0] - p[0]);
    return Math.abs(cross(g.slice(0, 2))) < 1e-6 && Math.abs(cross(g.slice(2, 4))) < 1e-6;
  });
  assert.ok(straight, 'alphamax 0: all corners');
});

test('reverseSub turns a closed sub-path around', () => {
  const s = { pts: [[0, 0]], segs: [[1, 0, 2, 0, 3, 0], [3, 1, 3, 2, 3, 3], [2, 2, 1, 1, 0, 0]], closed: true };
  const r = reverseSub(s);
  assert.deepEqual(r.pts[0], [0, 0]);
  assert.deepEqual(r.segs[0], [1, 1, 2, 2, 3, 3]);
  assert.deepEqual(r.segs.at(-1), [2, 0, 1, 0, 0, 0]);
});

for (const name of ['text', 'shapes', 'noisy']) {
  test(`as good as the real Potrace on ${name}.pbm`, () => {
    const bm = readPBM(fixture(`${name}.pbm`));
    const ours = shapesSubs(traceBitmap(bm));
    const theirs = potraceSubs(fixture(`${name}.potrace.svg`).toString(), bm.h);
    const dOurs = differ(rasterize(ours, bm.w, bm.h), bm.data), dTheirs = differ(rasterize(theirs, bm.w, bm.h), bm.data);
    const ink = bm.data.reduce((a, v) => a + v, 0);
    // the outlines stray from the pixels about as much as Potrace's (both smooth the staircase edges) ...
    assert.ok(dOurs <= dTheirs * 1.25 + 20, `${name}: ${dOurs} pixels off (Potrace ${dTheirs}, ink ${ink})`);
    assert.ok(dOurs < ink * 0.1, `${name}: ${dOurs} of ${ink}`);
    // ... and use no more pieces
    assert.ok(segCount(ours) <= segCount(theirs) * 1.1, `${name}: ${segCount(ours)} pieces (Potrace ${segCount(theirs)})`);
    // and the two outlines agree with each other
    const between = differ(rasterize(ours, bm.w, bm.h), rasterize(theirs, bm.w, bm.h));
    assert.ok(between < ink * 0.04, `${name}: ${between} pixels between us and Potrace`);
  });
}

// ---- filters

test('filters: brightness, contrast, blur, gray, Otsu threshold', () => {
  const img = { w: 4, h: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255, 200, 200, 200, 255, 0, 0, 0, 0]) };
  assert.equal(adjust(img, 0, 0), img);
  const b = adjust(img, 20, 0);
  assert.equal(b.data[4], 151);
  const c = adjust(img, 0, 50);
  assert.ok(c.data[4] < 100 && c.data[8] > 200, 'more contrast spreads the grays');
  const g = grayOf(img);
  assert.deepEqual([...g], [0, 100, 200, 255], 'transparent = white paper');
  const bl = blur({ w: 5, h: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]) }, 1);
  assert.ok(bl.data[8] < 255 && bl.data[4] > 0, 'blur spreads');
  const two = new Uint8Array(100).map((_, i) => (i < 60 ? 30 : 220));
  const t = otsu(two);
  assert.ok(t > 30 && t <= 220, `threshold ${t}`);
  assert.equal(threshold(two, 10, 10, t).data.reduce((a, v) => a + v, 0), 60);
  assert.equal(threshold(two, 10, 10, t, true).data.reduce((a, v) => a + v, 0), 40);
});

test('posterize: the main colors, most used first, the same every time', () => {
  const w = 30, h = 10, data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const x = p % w, c = x < 15 ? [250, 250, 245] : x < 25 ? [200, 30, 30] : [20, 40, 200];
    const n = (p * 7) % 5 - 2; // a little noise
    data.set([c[0] + n, c[1] + n, c[2] + n, 255], 4 * p);
  }
  const q = posterize({ w, h, data }, 3);
  assert.equal(q.colors.length, 3);
  assert.deepEqual(q.counts, [150, 100, 50]);
  assert.ok(q.colors[1][0] > 180 && q.colors[2][2] > 180, JSON.stringify(q.colors));
  assert.deepEqual(posterize({ w, h, data }, 3).colors, q.colors);
});

test('posterize with no color count: as many colors as the picture needs, a small patch of its own color included', () => {
  // cream paper, a red disk holding a small yellow one (2% of the picture), a dark bar; soft (mixed) edges
  const w = 100, h = 100, data = new Uint8ClampedArray(w * h * 4);
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const r = Math.hypot(x + 0.5 - 40, y + 0.5 - 40);
    let c = [248, 244, 232];
    c = mix(c, [220, 40, 40], Math.max(0, Math.min(1, 30 - r)));
    c = mix(c, [250, 210, 30], Math.max(0, Math.min(1, 8 - r)));
    if (y > 85 && x > 10 && x < 90) c = [30, 30, 30];
    data.set([...c, 255], 4 * (y * w + x));
  }
  const q = posterize({ w, h, data }, 0);
  assert.ok(q.colors.length >= 4 && q.colors.length <= 6, `${q.colors.length} colors`);
  assert.ok(q.colors.some(([r, g, b]) => r > 230 && g > 190 && b < 80), 'the yellow disk has its own color');
  // a flat two-color picture needs two
  const flat = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) flat.set(p % w < 50 ? [255, 255, 255, 255] : [0, 0, 128, 255], 4 * p);
  assert.equal(posterize({ w, h, data: flat }, 0).colors.length, 2);
});

test('smoothing keeps edges: noise goes, a sharp edge between two colors stays sharp', () => {
  const w = 40, h = 20, data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const n = ((p * 37) % 11) - 5, v = p % w < 20 ? 60 : 200;
    data.set([v + n, v + n, v + n, 255], 4 * p);
  }
  const out = smoothEdges({ w, h, data }, 3).data;
  const spread = (x0, x1) => { let lo = 255, hi = 0; for (let y = 3; y < h - 3; y++) for (let x = x0; x < x1; x++) { const v = out[4 * (y * w + x)]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
  assert.ok(spread(2, 16) < 6 && spread(24, 38) < 6, 'flat areas smoothed');
  for (let y = 0; y < h; y++) assert.ok(out[4 * (y * w + 19)] < 75 && out[4 * (y * w + 20)] > 185, 'the edge stays where it was');
});

test('suggest: photo, logo or drawing; a drawing on white paper leaves the paper out', () => {
  const make = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], 4 * (y * w + x)); return { w, h, data }; };
  // grain everywhere: a photo
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const photo = make(120, 90, (x, y) => [100 + x / 2 + rnd() * 20, 120 + rnd() * 20, 90 + y / 2 + rnd() * 20]);
  assert.equal(suggest(photo).preset, 'photo');
  // black letters on white: a logo (black and white)
  const ink = make(120, 90, (x, y) => ((x % 20 < 6 && y > 20 && y < 70) ? [20, 20, 20] : [255, 255, 255]));
  assert.equal(suggest(ink).preset, 'logo');
  // flat colors on white paper: a drawing, paper left out; on a dark background: kept
  const shapes = (bg) => make(120, 90, (x, y) => (Math.hypot(x - 40, y - 45) < 25 ? [220, 40, 40] : x > 80 && y > 20 && y < 70 ? [30, 90, 200] : bg));
  const onWhite = suggest(shapes([255, 255, 255])), onDark = suggest(shapes([30, 30, 30]));
  assert.deepEqual([onWhite.preset, onWhite.opts.background], ['drawing', false]);
  assert.deepEqual([onDark.preset, onDark.opts.background], ['drawing', true]);
  assert.equal(PRESETS.drawing.colors, 0, 'drawings take as many colors as they need');
});

// ---- the three modes

test('colors: stacked layers leave no gaps and no seams of a third color', () => {
  // white paper, a red disk holding a yellow disk, black letters-like bars with soft edges
  const w = 120, h = 80, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const r = Math.hypot(x + 0.5 - 40, y + 0.5 - 40);
    let c = [250, 250, 250];
    if (r < 30) c = [220, 40, 40];
    if (r < 14) c = [250, 210, 30];
    if (x >= 80 && x < 110 && y >= 20 && y < 60) c = [20, 20, 20];
    if ((x === 79 || x === 110) && y >= 20 && y < 60) c = [100, 100, 100]; // a soft edge (a mix of black and paper)
    data.set([...c, 255], 4 * (y * w + x));
  }
  const r = vectorize({ w, h, data }, { mode: 'color', colors: 5 });
  const colors = r.items.map((i) => i.color);
  assert.equal(new Set(colors).size, 3, `three colors drawn (paper left out): ${colors}`);
  // the red shape is a whole disk under the yellow one (no hole), the black bar is drawn over the paper only
  const red = r.items.find((i) => i.color === r.info.colors.find((c) => c.startsWith('#d') || c.startsWith('#dc')));
  assert.ok(red && red.subs.length === 1, 'red disk without a hole');
  assert.ok(!r.items.some((i) => i.color === '#646464'), 'no gray seam');
  // painted in order, the shapes cover every pixel that isn't paper
  const paint = new Int16Array(w * h).fill(-1);
  r.items.forEach((it, k) => { const m = rasterize([it.subs], w, h); for (let p = 0; p < m.length; p++) if (m[p]) paint[p] = k; });
  let gaps = 0, ink = 0;
  for (let p = 0; p < w * h; p++) if (data[4 * p] < 240) { ink++; if (paint[p] < 0) gaps++; }
  assert.ok(gaps < 0.04 * ink, `${gaps} of ${ink} pixels left uncovered`); // (only along the round edges, as with Potrace)
  // the soft edge went to the black bar: its sides are straight
  const bar = r.items.find((i) => i.color === '#141414');
  assert.ok(bar.subs[0].segs.length === 4, `${bar.subs[0].segs.length} sides`);
  // with the background kept, the paper is a shape too
  assert.equal(vectorize({ w, h, data }, { mode: 'color', colors: 5, background: true }).items.length, r.items.length + 1);
});

test('black and white: the ink color, the threshold and invert', () => {
  const w = 60, h = 40, data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) { const x = p % w; data.set(x > 20 && x < 40 ? [10, 30, 90, 255] : [240, 240, 240, 255], 4 * p); }
  const r = vectorize({ w, h, data });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].color, '#0a1e5a', 'the mean color of the ink');
  assert.ok(r.info.threshold > 30 && r.info.threshold < 240);
  const inv = vectorize({ w, h, data }, { invert: true });
  assert.equal(inv.items.length, 2, 'inverted: the paper on both sides');
  assert.equal(vectorize({ w, h, data }, { threshold: 5 }).items.length, 0);
  // a preview on a smaller copy gives the same shape, in the same pixels
  const small = vectorize({ w, h, data }, { scale: 0.5 });
  const xs = small.items[0].subs[0].segs.map((g) => g[4]);
  assert.ok(Math.min(...xs) > 18 && Math.max(...xs) < 42, `${Math.min(...xs)}..${Math.max(...xs)}`);
});

test('center lines: one stroke per line, as wide as the ink', () => {
  const bm = bitmap(200, 120, (x, y) => (Math.abs(y - 30) < 3 && x > 20 && x < 180) || Math.abs(Math.hypot(x - 100, y - 80) - 25) < 2);
  const s = centerlines(bm, { minLen: 6, tol: 1.5 });
  assert.equal(s.length, 2, JSON.stringify(s.map((l) => ({ n: l.nodes.length / 6, closed: l.closed }))));
  const line = s.find((l) => !l.closed), ring = s.find((l) => l.closed);
  assert.ok(line && ring, 'an open line and a closed loop');
  assert.ok(Math.abs(line.width - 6) < 1.5 && Math.abs(ring.width - 4) < 1.5, `widths ${line.width} ${ring.width}`);
  assert.ok(line.nodes.length / 6 <= 4, 'a straight line needs few points');
  const ys = line.nodes.filter((_, i) => i % 6 === 1);
  assert.ok(ys.every((y) => Math.abs(y - 30) < 1), `on the middle: ${ys}`);
  // through vectorize(), with the picture's color
  const data = new Uint8ClampedArray(200 * 120 * 4);
  for (let p = 0; p < bm.data.length; p++) data.set(bm.data[p] ? [60, 60, 60, 255] : [255, 255, 255, 255], 4 * p);
  const r = vectorize({ w: 200, h: 120, data }, { mode: 'center' });
  assert.equal(r.items.length, 2);
  assert.ok(r.items.every((i) => i.kind === 'stroke' && i.color === '#3c3c3c'));
  // ink much thicker than maxWidth (a filled blob on a thin line) is a filled shape under the strokes
  const blob = bitmap(200, 120, (x, y) => (Math.abs(y - 30) < 2 && x > 20 && x < 180) || Math.hypot(x - 100, y - 80) < 25);
  const bd = new Uint8ClampedArray(200 * 120 * 4);
  for (let p = 0; p < blob.data.length; p++) bd.set(blob.data[p] ? [0, 0, 0, 255] : [255, 255, 255, 255], 4 * p);
  const rb = vectorize({ w: 200, h: 120, data: bd }, { mode: 'center', maxWidth: 12 });
  const fills = rb.items.filter((i) => i.kind === 'fill'), strokes = rb.items.filter((i) => i.kind === 'stroke');
  assert.equal(fills.length, 1, 'the blob is one filled shape');
  assert.ok(strokes.length >= 1 && strokes.every((i) => i.width < 12), 'the line stays a stroke');
  assert.ok(rb.items.indexOf(fills[0]) < rb.items.indexOf(strokes[0]), 'fills come first (under the strokes)');
});

// ---- into the drawing

test('the shapes lie over the image: its box, rotation and mirror', () => {
  const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const box = { x: 100, y: 50, w: 200, h: 100 };
  assert.deepEqual(at(imageMatrix(box, 400, 200), 400, 200), [300, 150]);
  assert.deepEqual(at(imageMatrix({ ...box, flip: true }, 400, 200), 0, 0), [300, 50]);
  const c = at(imageMatrix({ ...box, rot: 90 }, 400, 200), 200, 100); // the middle stays
  assert.ok(Math.abs(c[0] - 200) < 1e-9 && Math.abs(c[1] - 100) < 1e-9);
  const p = at(imageMatrix({ ...box, rot: 90 }, 400, 200), 0, 0); // top-left corner turned a quarter (clockwise on screen)
  assert.ok(Math.abs(p[0] - 250) < 1e-9 && Math.abs(p[1] - 0) < 1e-9, `${p}`);

  const w = 60, h = 40, data = new Uint8ClampedArray(w * h * 4);
  for (let p2 = 0; p2 < w * h; p2++) { const x = p2 % w, y = (p2 - x) / w; data.set((x > 5 && x < 25) || Math.hypot(x - 45, y - 20) < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255], 4 * p2); }
  const r = vectorize({ w, h, data });
  const objs = vectorObjects(r.items, { x: 10, y: 10, w: 120, h: 80, rot: 30 }, w, h);
  assert.equal(objs.length, 2);
  assert.deepEqual(objs.map((o) => o.type).sort(), ['bezier', 'rect']);
  assert.equal(new Set(objs.map((o) => o.group)).size, 1, 'one group');
  assert.ok(objs.every((o) => o.grot === 30), 'the group turns with the image');
  const doc = cleanDoc({ v: 1, layers: [{ id: LAYER, name: 'L', visible: true, locked: false }], objects: Object.fromEntries(objs.map((o) => [o.id, o])) });
  assert.equal(Object.keys(doc.objects).length, 2, 'valid zibzo objects');
  const strokes = vectorObjects([{ kind: 'stroke', color: '#333333', width: 4, closed: false, nodes: [0, 0, 0, 0, 10, 0, 30, 10, 20, 10, 30, 10] }], { x: 0, y: 0, w: 120, h: 80 }, 60, 40);
  assert.equal(strokes[0].sw, 8, 'the width scales with the image');
  assert.equal(strokes[0].fill, 'none');
});
