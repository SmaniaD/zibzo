// warp.js — the deformation lens: a grid of control points over an object's box bends the object,
// without changing the object itself (like Illustrator's Envelope Mesh or Inkscape's Lattice Deformation).
//
// The lens is the object's `wp` property: [nx, ny, du, dv, du, dv, ...]. nx × ny control points (2 to 4
// on each side), row by row from the top-left; each pair is that point's offset from its resting place,
// as fractions of the box (so the lens follows when the object moves, stretches, rotates). All offsets 0 =
// no deformation. The deformation is a tensor-product Bézier patch: a point at (u, v) in the box
// (0 to 1 on each side) goes to Σ Bi(u)·Bj(v)·P[j][i]; at rest the grid is even, and the patch is the identity.
//
// For drawing and exporting, every outline is split into short cubic pieces and their points are mapped
// (warpSegs): the result is an ordinary path, so SVG, PDF, EPS, TikZ and PNG need nothing new.
// This file is pure (no import of shared.js): it receives the box already computed.

import { shapeSegs } from './pathsegs.js';

export const WARP_MIN = 2, WARP_MAX = 4;

// valid `wp`: [] (no lens) or the grid with its offsets (|offset| up to 50 boxes, like gpts)
export const isWarp = (v) => Array.isArray(v) && (v.length === 0 || (
  Number.isInteger(v[0]) && Number.isInteger(v[1]) && v[0] >= WARP_MIN && v[0] <= WARP_MAX && v[1] >= WARP_MIN && v[1] <= WARP_MAX &&
  v.length === 2 + 2 * v[0] * v[1] && v.every((n, i) => i < 2 || (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 50))));
export const hasWarp = (o) => Array.isArray(o.wp) && o.wp.length > 2;
const flat = (wp) => wp.every((n, i) => i < 2 || n === 0);
export const isFlat = (wp) => !Array.isArray(wp) || wp.length <= 2 || flat(wp);

// a new lens: nx × ny, no deformation
export const restWarp = (nx = 4, ny = nx) => [nx, ny, ...new Array(2 * nx * ny).fill(0)];

// The box the lens works on: the object's box, with a minimum thickness (a straight horizontal line has
// height 0, and a lens needs both sides to bend in both directions)
export function warpBox(b) {
  const m = Math.max(b.w, b.h, 1) * 0.2;
  const w = Math.max(b.w, m), h = Math.max(b.h, m);
  return { x: b.x - (w - b.w) / 2, y: b.y - (h - b.h) / 2, w, h };
}

// the control points in the object's own space (before rotation): rows of {x, y}
export function warpGrid(wp, b) {
  const [nx, ny] = wp, rows = [];
  for (let j = 0; j < ny; j++) {
    const row = [];
    for (let i = 0; i < nx; i++) {
      const k = 2 + 2 * (j * nx + i);
      row.push({ x: b.x + (i / (nx - 1) + wp[k]) * b.w, y: b.y + (j / (ny - 1) + wp[k + 1]) * b.h });
    }
    rows.push(row);
  }
  return rows;
}

const BIN = [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1], [1, 4, 6, 4, 1]];
function bern(n, t, out) {
  // Bernstein polynomials of degree n at t (outside 0..1 too: they extend the patch smoothly)
  const s = 1 - t;
  for (let i = 0; i <= n; i++) out[i] = BIN[n][i] * t ** i * s ** (n - i);
  return out;
}

// the mapping of the patch: (x, y) in the object's space -> where the lens takes it
export function warpMap(wp, b) {
  const nx = wp[0], ny = wp[1], G = warpGrid(wp, b), bu = new Array(nx), bv = new Array(ny);
  return (x, y) => {
    bern(nx - 1, (x - b.x) / b.w, bu);
    bern(ny - 1, (y - b.y) / b.h, bv);
    let X = 0, Y = 0;
    for (let j = 0; j < ny; j++) {
      const row = G[j];
      for (let i = 0; i < nx; i++) { const k = bu[i] * bv[j]; X += k * row[i].x; Y += k * row[i].y; }
    }
    return [X, Y];
  };
}

// a 2D affine transform from an SVG `transform` attribute (translate, scale, rotate, matrix; what spec writes)
export function parseMatrix(str) {
  let m = [1, 0, 0, 1, 0, 0];
  const mul = (a, n) => [a[0] * n[0] + a[2] * n[1], a[1] * n[0] + a[3] * n[1], a[0] * n[2] + a[2] * n[3], a[1] * n[2] + a[3] * n[3], a[0] * n[4] + a[2] * n[5] + a[4], a[1] * n[4] + a[3] * n[5] + a[5]];
  const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(String(str || '')))) {
    const v = t[2].trim().split(/[\s,]+/).map(Number);
    if (t[1] === 'matrix' && v.length === 6) m = mul(m, v);
    else if (t[1] === 'translate') m = mul(m, [1, 0, 0, 1, v[0] || 0, v[1] || 0]);
    else if (t[1] === 'scale') m = mul(m, [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0]);
    else if (t[1] === 'rotate') {
      const r = ((v[0] || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), cx = v[1] || 0, cy = v[2] || 0;
      m = mul(m, [1, 0, 0, 1, cx, cy]);
      m = mul(m, [c, s, -s, c, 0, 0]);
      m = mul(m, [1, 0, 0, 1, -cx, -cy]);
    }
  }
  return m;
}

// Path segments (M, L, C, Z, in the object's space) through the lens. Each segment becomes a cubic,
// is cut into pieces short next to the lens's grid cells, and each piece's four points are mapped
// (accurate to a fraction of a pixel at normal sizes). Straight lines bend too.
export function warpSegs(segs, map, b, nx, ny) {
  const out = [];
  const fine = 6 * Math.max(nx, ny); // pieces per box width
  let x = 0, y = 0, sx = 0, sy = 0;
  const cubic = (x0, y0, x1, y1, x2, y2, x3, y3) => {
    const len = Math.hypot((x1 - x0) / b.w, (y1 - y0) / b.h) + Math.hypot((x2 - x1) / b.w, (y2 - y1) / b.h) + Math.hypot((x3 - x2) / b.w, (y3 - y2) / b.h);
    const n = Math.max(1, Math.min(64, Math.ceil(len * fine)));
    for (let k = 0; k < n; k++) {
      // the piece between t0 and t1 (de Casteljau)
      const t0 = k / n, t1 = (k + 1) / n;
      const P = (t) => {
        const s = 1 - t;
        return [s * s * s * x0 + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * x3, s * s * s * y0 + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * y3];
      };
      const D = (t) => {
        const s = 1 - t;
        return [3 * (s * s * (x1 - x0) + 2 * s * t * (x2 - x1) + t * t * (x3 - x2)), 3 * (s * s * (y1 - y0) + 2 * s * t * (y2 - y1) + t * t * (y3 - y2))];
      };
      const a = P(t0), d = P(t1), da = D(t0), dd = D(t1), h = (t1 - t0) / 3;
      const c1 = map(a[0] + da[0] * h, a[1] + da[1] * h), c2 = map(d[0] - dd[0] * h, d[1] - dd[1] * h), e = map(d[0], d[1]);
      out.push(['C', c1[0], c1[1], c2[0], c2[1], e[0], e[1]]);
    }
  };
  for (const s of segs) {
    switch (s[0]) {
      case 'M': { x = sx = s[1]; y = sy = s[2]; const p = map(x, y); out.push(['M', p[0], p[1]]); break; }
      case 'L': cubic(x, y, x + (s[1] - x) / 3, y + (s[2] - y) / 3, x + (2 * (s[1] - x)) / 3, y + (2 * (s[2] - y)) / 3, s[1], s[2]); x = s[1]; y = s[2]; break;
      case 'C': cubic(x, y, s[1], s[2], s[3], s[4], s[5], s[6]); x = s[5]; y = s[6]; break;
      case 'Z':
        // the closing line bends too
        if (Math.hypot(x - sx, y - sy) > 1e-9) cubic(x, y, x + (sx - x) / 3, y + (sy - y) / 3, x + (2 * (sx - x)) / 3, y + (2 * (sy - y)) / 3, sx, sy);
        out.push(['Z']); x = sx; y = sy;
        break;
    }
  }
  return out;
}

const f2 = (v) => +v.toFixed(2);
export const segsPath = (segs) => segs.map((s) => s[0] + s.slice(1).map(f2).join(' ')).join('');

// the attributes that only say where a shape is (they go away when the shape becomes a path)
const PLACE = ['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'points', 'x1', 'y1', 'x2', 'y2', 'transform'];
const SHAPES = new Set(['path', 'rect', 'ellipse', 'circle', 'line', 'polygon', 'polyline']);

// The elements of spec(o) through the lens: every shape becomes a warped path (an own `transform`, as
// the styled formula's, goes into the points first). Gradient, pattern (defs) and the rest stay as they
// are: they paint inside the bent outline.
// map: the whole bending ((x, y) -> [x, y], see objectLens); b, n: the box and grid size that set how finely
// the outlines are cut
export function warpEls(els, map, b, n) {
  for (const e of els) {
    if (e.defs || e.lines || e.tree || e.box || !SHAPES.has(e.tag)) continue;
    let segs = shapeSegs(e.tag, e.a);
    if (e.a.transform) {
      const m = parseMatrix(e.a.transform), T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      segs = segs.map((s) => (s[0] === 'Z' ? s : s[0] === 'C' ? ['C', ...T(s[1], s[2]), ...T(s[3], s[4]), ...T(s[5], s[6])] : [s[0], ...T(s[1], s[2])]));
    }
    const a = { ...e.a };
    for (const k of PLACE) delete a[k];
    a.d = segsPath(warpSegs(segs, map, b, n, n));
    if (e.tag === 'line' || e.tag === 'polyline') a.fill = 'none';
    e.tag = 'path';
    e.a = a;
    e.geo = ['d'];
  }
  return els;
}

// ---- ready-made lenses (the Lens menu). Each one fills the offsets of an nx × ny grid; `amount` 0 to 1.
// Arc: the top and bottom rows bend up along an arc; Bulge: swells out from the middle; Squeeze: pinches
// in; Wave: a flag; Perspective: the top edge narrows; Shear: the top slides right.
export const WARP_PRESETS = ['arc', 'bulge', 'squeeze', 'wave', 'perspective', 'shear'];
export function presetWarp(kind, nx = 4, ny = 4, a = 0.5) {
  const wp = restWarp(nx, ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const u = i / (nx - 1), v = j / (ny - 1), k = 2 + 2 * (j * nx + i), cu = 2 * u - 1, cv = 2 * v - 1;
      let du = 0, dv = 0;
      switch (kind) {
        case 'arc': dv = -a * 0.6 * (1 - cu * cu); break;
        case 'bulge': du = a * 0.35 * cu * (1 - cv * cv); dv = a * 0.35 * cv * (1 - cu * cu); break;
        case 'squeeze': du = -a * 0.3 * cu * (1 - cv * cv); dv = -a * 0.3 * cv * (1 - cu * cu); break;
        case 'wave': dv = a * 0.25 * Math.sin(Math.PI * 2 * u); break;
        case 'perspective': du = -a * 0.35 * cu * (1 - v); break;
        case 'shear': du = a * 0.4 * (1 - v); break;
      }
      wp[k] = +du.toFixed(4) || 0; // (never -0)
      wp[k + 1] = +dv.toFixed(4) || 0;
    }
  }
  return wp;
}

// the lens mirrored with its object (k: 0 = left and right swap, 1 = top and bottom swap)
export function flipWarp(wp, k) {
  const [nx, ny] = wp, out = [nx, ny];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const s = 2 + 2 * (k ? (ny - 1 - j) * nx + i : j * nx + (nx - 1 - i));
      out.push(k ? wp[s] : -wp[s] || 0, k ? -wp[s + 1] || 0 : wp[s + 1]);
    }
  }
  return out;
}

// the same lens on a grid of another size (nx × ny): each new control point goes where the old lens takes its
// resting place (exact for a flat lens; close for a bent one)
export function resizeWarp(wp, nx, ny = nx) {
  if (!Array.isArray(wp) || wp.length <= 2) return restWarp(nx, ny);
  const map = warpMap(wp, { x: 0, y: 0, w: 1, h: 1 }), out = [nx, ny];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const u = i / (nx - 1), v = j / (ny - 1), [x, y] = map(u, v);
      out.push(Math.round((x - u) * 1e4) / 1e4 || 0, Math.round((y - v) * 1e4) / 1e4 || 0);
    }
  }
  return out;
}

// ---- one lens over several objects (a group, or a selection): each object carries its piece of it:
// [cx, cy, fw, fh, frot, nx, ny, du, dv, ...]. The first five place the lens frame in the object's own space,
// in units of its box (warpBox): center (cx, cy), size (fw, fh) and angle frot relative to the object. So when
// the group moves, stretches or turns, each member carries the lens along, and they all keep fitting together.
// The rest is a lens like `wp`, the same in every member.
// Lenses stack: a group whose members already have lenses can get one more on top (grouped again, or not). The
// object's `gw` is the list of the pieces it carries, inner first, each one [key, ...piece]: `key` (a whole number)
// tells which lens it is, the same in every member of that lens. [] or absent = none.
export const isGPiece = (v) => Array.isArray(v) && v.length > 7 && v.slice(0, 5).every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6) &&
  v[2] > 0 && v[3] > 0 && Math.abs(v[4]) <= 360 && isWarp(v.slice(5));
export const MAX_LENSES = 8;
export const isGWarp = (v) => Array.isArray(v) && v.length <= MAX_LENSES &&
  v.every((e) => Array.isArray(e) && Number.isInteger(e[0]) && e[0] > 0 && e[0] < 2 ** 31 && isGPiece(e.slice(1)));
export const hasGWarp = (o) => Array.isArray(o.gw) && o.gw.length > 0;
export const newLensKey = () => 1 + Math.floor(Math.random() * (2 ** 31 - 2));
export const gwLens = (gw) => gw.slice(5); // the lens part (nx, ny, offsets)

const rot = (p, c, deg) => {
  const r = (deg * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r), dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * co - dy * si, y: c.y + dx * si + dy * co };
};

// The lens frame of an object's `gw`, in the object's own space (before its rotation): {c, w, h, rot} and the box
// (unrotated around c) that warpMap works on. lb: the object's box (localBox).
export function gwFrame(gw, lb) {
  const b = warpBox(lb), c = { x: b.x + gw[0] * b.w, y: b.y + gw[1] * b.h }, w = gw[2] * b.w, h = gw[3] * b.h;
  return { c, w, h, rot: gw[4], box: { x: c.x - w / 2, y: c.y - h / 2, w, h } };
}
// its mapping, in the object's own space
export function gwMap(gw, lb) {
  const F = gwFrame(gw, lb), m = warpMap(gwLens(gw), F.box);
  if (!F.rot) return m;
  return (x, y) => {
    const q = rot({ x, y }, F.c, -F.rot), [X, Y] = m(q.x, q.y), r = rot({ x: X, y: Y }, F.c, F.rot);
    return [r.x, r.y];
  };
}
// The control points of that lens, in the object's own space (rows of {x, y})
export function gwGrid(gw, lb) {
  const F = gwFrame(gw, lb);
  return warpGrid(gwLens(gw), F.box).map((row) => row.map((p) => rot(p, F.c, F.rot)));
}

// An object's piece of a lens whose frame is F = {c, w, h, rot} in the drawing. o: {box: localBox, c: its center,
// rot: its angle}. wp: the lens (nx, ny, offsets).
export function makeGWarp(F, o, wp) {
  const b = warpBox(o.box), c = rot(F.c, o.c, -o.rot), r4 = (v) => Math.round(v * 1e6) / 1e6;
  const fw = Math.max(F.w, F.h * 0.2, 1), fh = Math.max(F.h, F.w * 0.2, 1); // (a flat group still gets some height)
  let fr = F.rot - o.rot;
  fr = ((((fr + 180) % 360) + 360) % 360) - 180;
  return [r4((c.x - b.x) / b.w), r4((c.y - b.y) / b.h), r4(fw / b.w), r4(fh / b.h), r4(fr), ...wp];
}
// the frame of a member's lens in the drawing (to draw the grid): center, size, angle
export function gwWorld(gw, o) {
  const F = gwFrame(gw, o.box);
  return { c: rot(F.c, o.c, o.rot), w: F.w, h: F.h, rot: F.rot + o.rot };
}

// mirrored with its object (k as in flipWarp): the frame center mirrors inside the box, its angle turns back
export function flipGWarp(gw, k) {
  const out = gw.slice(0, 5);
  if (k) out[1] = 1 - gw[1]; else out[0] = 1 - gw[0];
  out[4] = -gw[4] || 0;
  return [...out, ...flipWarp(gwLens(gw), k)];
}

// ---- patterns through the lens: a pattern (hatching or tiling) is a tile repeated forever, which no lens can
// bend. So, for a bent object, its tiles are laid out over the object for real (each line, dot or motif shape
// in each cell), every piece goes through the lens, and the result becomes one big tile that covers the whole
// object once (the shape's outline still cuts it, as with any pattern). The exports see an ordinary pattern.
// a: the <pattern>'s attributes (width/height: the tile; patternTransform: tile space -> the object's space);
// tree: its content; map/b/n: the lens (see warpEls); lb: where the object is (its box, unrotated).
// Returns {a, tree} for the new pattern, or null when there would be too many pieces (it stays straight).
const PAT_CELLS = 5000, PAT_PIECES = 20000;
const PAINT = ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-rule'];
export function bendPattern(a, tree, map, b, n, lb) {
  const TW = +a.width, TH = +a.height || TW, M = parseMatrix(a.patternTransform);
  if (!(TW > 0) || !(TH > 0)) return null;
  const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
  const det = M[0] * M[3] - M[1] * M[2];
  if (!det) return null;
  // the cells that cover the object's box (and a cell more around it)
  const inv = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det, (M[2] * M[5] - M[3] * M[4]) / det, (M[1] * M[4] - M[0] * M[5]) / det];
  let u1 = Infinity, v1 = Infinity, u2 = -Infinity, v2 = -Infinity;
  for (const [x, y] of [[lb.x, lb.y], [lb.x + lb.w, lb.y], [lb.x, lb.y + lb.h], [lb.x + lb.w, lb.y + lb.h]]) {
    const u = inv[0] * x + inv[2] * y + inv[4], v = inv[1] * x + inv[3] * y + inv[5];
    u1 = Math.min(u1, u); u2 = Math.max(u2, u); v1 = Math.min(v1, v); v2 = Math.max(v2, v);
  }
  const i1 = Math.floor(u1 / TW) - 1, i2 = Math.ceil(u2 / TW), j1 = Math.floor(v1 / TH) - 1, j2 = Math.ceil(v2 / TH);
  if ((i2 - i1) * (j2 - j1) > PAT_CELLS) return null;
  // the tile's pieces, flattened (with the paint they inherit and their own transform); defs (gradients) stay as they are
  const pieces = [], keep = [];
  const walk = (node, m, paint) => {
    const [tag, at, kids] = node;
    if (/gradient|pattern|mask|clippath|defs/i.test(tag)) { keep.push(node); return; }
    const p = { ...paint };
    for (const k of PAINT) if (at[k] !== undefined && at[k] !== null) p[k] = at[k];
    const mm = at.transform ? mul(m, parseMatrix(at.transform)) : m;
    if (tag === 'g') { if (Array.isArray(kids)) for (const c of kids) walk(c, mm, p); return; }
    if (SHAPES.has(tag)) pieces.push({ tag, at, m: mm, paint: p });
  };
  for (const node of tree) walk(node, [1, 0, 0, 1, 0, 0], {});
  if (!pieces.length || pieces.length * (i2 - i1) * (j2 - j1) > PAT_PIECES) return null;
  const out = [];
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const pad = Math.max(lb.w, lb.h) * 0.02;
  for (let i = i1; i < i2; i++) {
    for (let j = j1; j < j2; j++) {
      const C = mul(M, [1, 0, 0, 1, i * TW, j * TH]);
      for (const pc of pieces) {
        const T = mul(C, pc.m), P = (x, y) => [T[0] * x + T[2] * y + T[4], T[1] * x + T[3] * y + T[5]];
        const segs = shapeSegs(pc.tag, pc.at).map((s) => (s[0] === 'Z' ? s : s[0] === 'C' ? ['C', ...P(s[1], s[2]), ...P(s[3], s[4]), ...P(s[5], s[6])] : [s[0], ...P(s[1], s[2])]));
        // pieces wholly outside the object are left out
        let px1 = Infinity, py1 = Infinity, px2 = -Infinity, py2 = -Infinity;
        for (const s of segs) for (let k = 1; k < s.length; k += 2) { px1 = Math.min(px1, s[k]); px2 = Math.max(px2, s[k]); py1 = Math.min(py1, s[k + 1]); py2 = Math.max(py2, s[k + 1]); }
        if (!segs.length || px2 < lb.x - pad || px1 > lb.x + lb.w + pad || py2 < lb.y - pad || py1 > lb.y + lb.h + pad) continue;
        const ws = warpSegs(segs, map, b, n, n);
        for (const s of ws) for (let k = 1; k < s.length; k += 2) { x1 = Math.min(x1, s[k]); x2 = Math.max(x2, s[k]); y1 = Math.min(y1, s[k + 1]); y2 = Math.max(y2, s[k + 1]); }
        const pa = { ...pc.paint };
        // a line's width follows the tile's scale (the hatching's lines keep their look)
        if (pa['stroke-width'] !== undefined) pa['stroke-width'] = +(+pa['stroke-width'] * Math.sqrt(Math.abs(T[0] * T[3] - T[1] * T[2]))).toFixed(3);
        if (pc.tag === 'line' || pc.tag === 'polyline') pa.fill = 'none';
        out.push(['path', { ...pa, d: segsPath(ws) }, []]);
      }
    }
  }
  if (!out.length) return null;
  // one tile, square (the exports read the side from `width`), from the corner of what was made
  const S = Math.ceil(Math.max(x2 - x1, y2 - y1) + 2), ox = Math.floor(x1) - 1, oy = Math.floor(y1) - 1;
  return {
    a: { id: a.id, patternUnits: 'userSpaceOnUse', width: S, height: S, patternTransform: `translate(${ox} ${oy})` },
    tree: [...keep, ['g', { transform: `translate(${-ox} ${-oy})` }, out]],
  };
}
