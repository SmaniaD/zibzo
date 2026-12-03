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
// Limits: cells looked at × pieces per tile (each a quick box test), and pieces actually bent (each one cut
// into short curves and written). Far above what a tiling or hatching needs (a tiny tiling over a big shape
// makes tens of thousands of pieces); past them the pattern stays straight.
const PAT_TESTS = 4e6, PAT_PIECES = 150000;
const PAINT = ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-rule'];
const MERGE_MAX = 3000; // pieces per merged path

// Pieces painted the same can be one path (a hatching becomes a handful of paths instead of thousands),
// when that can't change the picture: opaque, a plain color, nonzero, and fill or stroke but not both
// (with both, one piece's stroke would come out over its neighbor's fill).
const paintOn = (v) => v !== undefined && v !== null && v !== 'none';
const plainColor = (v) => !paintOn(v) || (typeof v === 'string' && !/^url\(|rgba|hsla|transparent|^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(v.trim()));
function mergeKey(p) {
  for (const k of ['opacity', 'fill-opacity', 'stroke-opacity']) if (p[k] !== undefined && p[k] !== null && +p[k] !== 1) return null;
  if (p['fill-rule'] === 'evenodd' || !plainColor(p.fill) || !plainColor(p.stroke)) return null;
  const fill = p.fill === undefined || p.fill === null || p.fill !== 'none'; // (no fill attribute: black)
  const stroke = paintOn(p.stroke) && +(p['stroke-width'] ?? 1) > 0;
  if (fill && stroke) return null;
  return JSON.stringify(PAINT.map((k) => p[k] ?? null));
}
// signed area of the outline through its end points (enough for its turning direction)
function segsArea(segs) {
  let a = 0, x0 = 0, y0 = 0, px = 0, py = 0;
  for (const s of segs) {
    if (s[0] === 'M') { a += px * y0 - x0 * py; x0 = px = s[1]; y0 = py = s[2]; continue; }
    if (s[0] === 'Z') { a += px * y0 - x0 * py; px = x0; py = y0; continue; }
    const x = s[s.length - 2], y = s[s.length - 1];
    a += px * y - x * py; px = x; py = y;
  }
  return (a + px * y0 - x0 * py) / 2;
}
// the same outline drawn the other way round (subpaths in order, each one reversed)
function reverseSegs(segs) {
  const out = [];
  let sub = null;
  const flush = () => {
    if (!sub || (sub.pts.length < 2 && !sub.closed)) { sub = null; return; }
    const { pts, cs, closed } = sub;
    if (closed && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) > 1e-9) { pts.push(pts[0]); cs.push(null); }
    const n = pts.length - 1;
    out.push(['M', ...pts[n]]);
    for (let k = n; k > 0; k--) out.push(cs[k - 1] ? ['C', ...cs[k - 1][1], ...cs[k - 1][0], ...pts[k - 1]] : ['L', ...pts[k - 1]]);
    if (closed) out.push(['Z']);
    sub = null;
  };
  for (const s of segs) {
    if (s[0] === 'M') { flush(); sub = { pts: [[s[1], s[2]]], cs: [], closed: false }; continue; }
    if (!sub) continue;
    if (s[0] === 'Z') { sub.closed = true; const st = sub.pts[0]; flush(); sub = { pts: [st], cs: [], closed: false }; continue; }
    if (s[0] === 'C') { sub.pts.push([s[5], s[6]]); sub.cs.push([[s[1], s[2]], [s[3], s[4]]]); } else { sub.pts.push([s[1], s[2]]); sub.cs.push(null); }
  }
  if (sub && sub.pts.length > 1) flush();
  return out;
}
// is every point at least `m` inside the convex polygon P (either turning direction)? null: P isn't convex
function insideConvex(P, pts, m) {
  let sgn = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], c = P[(i + 2) % P.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-12) continue;
    if (sgn && Math.sign(z) !== sgn) return null;
    sgn = Math.sign(z);
  }
  if (!sgn) return null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(L > 0)) continue;
    for (const p of pts) if ((sgn * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]))) / L < m) return false;
  }
  return true;
}

// A pattern made only of open lines: each cell's lines would end where the next cell's begin, and bent, the two
// square ends meet at an angle (notches, a zigzag's corners cut, stripes that look broken). So the lines of
// neighboring cells are joined end to end first (in the pattern's straight space) into long lines, which then
// bend as one path each (real joins). A long line is cut where it crosses into the next block (`blk` across), in
// the middle of a segment (where it runs straight on, the two square ends overlap and don't show), so each part stays compact
// (light and shade in the exports paints each one in steps across its own extent).
// Returns [{segs, key, paint, blk}] in the object's straight space, in order (`blk`: the part's block, for merging).
function chainLines(pieces, i1, i2, j1, j2, cellMap, offIn, blk) {
  const units = [];
  for (let i = i1; i < i2; i++) for (let j = j1; j < j2; j++) {
    const P = cellMap(i, j);
    for (const pc of pieces) {
      if (offIn(pc, P)) continue;
      let u = null;
      for (const s of pc.segs) {
        if (s[0] === 'M') { u = { key: pc.key, paint: pc.paint, start: P(s[1], s[2]), segs: [] }; units.push(u); continue; }
        if (!u) continue;
        u.segs.push(s[0] === 'C' ? ['C', ...P(s[1], s[2]), ...P(s[3], s[4]), ...P(s[5], s[6])] : ['L', ...P(s[1], s[2])]);
      }
    }
  }
  const ptKey = (k, x, y) => `${k}|${Math.round(x * 1000)}|${Math.round(y * 1000)}`;
  const endOf = (u) => { const s = u.segs[u.segs.length - 1]; return s ? [s[s.length - 2], s[s.length - 1]] : u.start; };
  const live = units.filter((u) => u.segs.length);
  const byStart = new Map();
  for (const u of live) {
    const k = ptKey(u.key, ...u.start);
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k).push(u);
  }
  const taken = new Set(), hasPrev = new Set(), into = new Map();
  for (const u of live) for (const v of byStart.get(ptKey(u.key, ...endOf(u))) || []) if (v !== u) { hasPrev.add(v); into.set(ptKey(u.key, ...endOf(u)), [u, v]); }
  const next = (u) => (byStart.get(ptKey(u.key, ...endOf(u))) || []).find((v) => !taken.has(v));
  // a short straight line lying across a joint of a longer one is drawn by it already (a diagonal hatching's tile
  // has such bits at its corners, only for the straight pattern's sake): left out
  const along = (s, x0, y0, x, y) => s[0] === 'L' && Math.abs((s[1] - x0) * (y - y0) - (s[2] - y0) * (x - x0)) < 1e-6 * Math.hypot(s[1] - x0, s[2] - y0) * (1 + Math.hypot(x - x0, y - y0));
  for (const u of live) {
    if (u.segs.length !== 1 || u.segs[0][0] !== 'L' || hasPrev.has(u) || next(u)) continue;
    const [x0, y0] = u.start, [x1, y1] = endOf(u), jn = into.get(ptKey(u.key, (x0 + x1) / 2, (y0 + y1) / 2));
    if (!jn) continue;
    const [a, c] = jn, sa = a.segs[a.segs.length - 1], sc = c.segs[0], ja = a.segs.length > 1 ? a.segs[a.segs.length - 2] : ['L', ...a.start];
    const ax = ja[ja.length - 2], ay = ja[ja.length - 1];
    const lenU = Math.hypot(x1 - x0, y1 - y0) / 2;
    if (along(sa, ax, ay, x0, y0) && along(sa, ax, ay, x1, y1) && along(sc, (x0 + x1) / 2, (y0 + y1) / 2, x0, y0) && along(sc, (x0 + x1) / 2, (y0 + y1) / 2, x1, y1)
      && Math.hypot(sa[1] - ax, sa[2] - ay) >= lenU - 1e-6 && Math.hypot(sc[1] - (x0 + x1) / 2, sc[2] - (y0 + y1) / 2) >= lenU - 1e-6) taken.add(u);
  }
  const chains = [];
  // first the lines from their real beginning, then whatever is left (closed loops)
  for (const pass of [true, false]) for (const u of live) {
    if (taken.has(u) || (pass && hasPrev.has(u))) continue;
    const c = { key: u.key, paint: u.paint, start: u.start, segs: [] };
    for (let v = u; v; v = next(v)) { taken.add(v); c.segs.push(...v.segs); }
    chains.push(c);
  }
  const half = (x, y, s) => {
    if (s[0] === 'L') { const m = [(x + s[1]) / 2, (y + s[2]) / 2]; return [['L', ...m], ['L', s[1], s[2]]]; }
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const p0 = [x, y], p1 = [s[1], s[2]], p2 = [s[3], s[4]], p3 = [s[5], s[6]];
    const a = mid(p0, p1), bb = mid(p1, p2), c = mid(p2, p3), d = mid(a, bb), e = mid(bb, c), f = mid(d, e);
    return [['C', ...a, ...d, ...f], ['C', ...e, ...c, ...p3]];
  };
  // cut where a line crosses into the next block (blk × blk squares), in the middle of that segment
  // (with a margin of a quarter block: a zigzag running along a block's edge isn't cut at every turn)
  const out = [], blkOf = (x, y) => [Math.floor(x / blk), Math.floor(y / blk)];
  const inBlk = (bk, x, y) => x >= (bk[0] - 0.25) * blk && x <= (bk[0] + 1.25) * blk && y >= (bk[1] - 0.25) * blk && y <= (bk[1] + 1.25) * blk;
  for (const c of chains) {
    let x = c.start[0], y = c.start[1], part = null;
    for (const s of c.segs) {
      const ex = s[s.length - 2], ey = s[s.length - 1];
      if (!part) { part = { key: c.key, paint: c.paint, segs: [['M', x, y], s], blk: blkOf(ex, ey) }; out.push(part); }
      else if (inBlk(part.blk, ex, ey)) part.segs.push(s);
      else {
        const [s1, s2] = half(x, y, s);
        part.segs.push(s1);
        part = { key: c.key, paint: c.paint, segs: [['M', s1[s1.length - 2], s1[s1.length - 1]], s2], blk: blkOf(ex, ey) };
        out.push(part);
      }
      x = ex; y = ey;
    }
  }
  // the parts grouped by block (merged paths stay compact)
  const order = new Map();
  for (const p of out) { p.blk = p.blk.join(','); if (!order.has(p.blk)) order.set(p.blk, order.size); }
  return out.map((p, k) => ({ p, k })).sort((A, B) => order.get(A.p.blk) - order.get(B.p.blk) || A.k - B.k).map(({ p }) => p);
}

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
  const cells = (i2 - i1) * (j2 - j1);
  // the tile's pieces, flattened (with the paint they inherit, already in tile space, and the clip of a tiling's
  // copy, the fundamental domain); defs (gradients) stay as they are, the copies' clipPaths are made again bent
  const pieces = [], keep = [], clips = [];
  const T = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const walk = (node, m, paint, clip) => {
    const [tag, at, kids] = node;
    if (/^clippath$/i.test(tag)) return;
    if (/gradient|pattern|mask|defs/i.test(tag)) { keep.push(node); return; }
    const p = { ...paint };
    for (const k of PAINT) if (at[k] !== undefined && at[k] !== null) p[k] = at[k];
    const mm = at.transform ? mul(m, parseMatrix(at.transform)) : m;
    if (tag === 'g') {
      let c = clip;
      if (at['data-clip']) {
        const P = String(at['data-clip']).trim().split(/\s+/).map((q) => q.split(',').map(Number));
        if (P.length > 2 && P.every((q) => q.length === 2 && q.every(Number.isFinite))) { c = clips.length; clips.push(P.map(([x, y]) => T(mm, x, y))); }
      }
      if (Array.isArray(kids)) for (const k of kids) walk(k, mm, p, c);
      return;
    }
    if (!SHAPES.has(tag)) return;
    let segs = shapeSegs(tag, at).map((s) => (s[0] === 'Z' ? s : s[0] === 'C' ? ['C', ...T(mm, s[1], s[2]), ...T(mm, s[3], s[4]), ...T(mm, s[5], s[6])] : [s[0], ...T(mm, s[1], s[2])]));
    if (!segs.length) return;
    if (tag === 'line' || tag === 'polyline') p.fill = 'none';
    // a line's width follows the tile's scale (the hatching's lines keep their look)
    const scale = Math.sqrt(Math.abs(det * (mm[0] * mm[3] - mm[1] * mm[2])));
    const half = paintOn(p.stroke) ? (+(p['stroke-width'] ?? 1) * Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2]))) / 2 : 0;
    if (p['stroke-width'] !== undefined) p['stroke-width'] = +(+p['stroke-width'] * scale).toFixed(3);
    const key = mergeKey(p);
    // merged fills all turn the same way (nonzero: a piece turning the other way would cut a hole in its neighbor)
    if (key && p.fill !== 'none' && segsArea(segs) * det < 0) segs = reverseSegs(segs);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const pts = [];
    for (const s of segs) for (let k = 1; k < s.length; k += 2) { pts.push([s[k], s[k + 1]]); x1 = Math.min(x1, s[k]); x2 = Math.max(x2, s[k]); y1 = Math.min(y1, s[k + 1]); y2 = Math.max(y2, s[k + 1]); }
    // inside its domain by half its line or more: the clip can't cut it
    const cut = clip !== undefined && insideConvex(clips[clip], pts, half) !== true;
    pieces.push({ segs, box: [x1, y1, x2, y2], paint: p, key, clip: cut ? clip : undefined, open: !!key && p.fill === 'none' && !cut && !segs.some((q) => q[0] === 'Z') });
  };
  for (const node of tree) walk(node, [1, 0, 0, 1, 0, 0], {}, undefined);
  if (!pieces.length || pieces.length * cells > PAT_TESTS) return null;
  const out = [];
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, made = 0, nclip = 0, run = null;
  const pad = Math.max(lb.w, lb.h) * 0.02;
  const off = (X1, Y1, X2, Y2) => X2 < lb.x - pad || X1 > lb.x + lb.w + pad || Y2 < lb.y - pad || Y1 > lb.y + lb.h + pad;
  // where each piece lands in a cell (its box's corners), and whether that is wholly outside the object
  const offIn = (pc, P) => {
    const [bx1, by1, bx2, by2] = pc.box, cs = [P(bx1, by1), P(bx2, by1), P(bx1, by2), P(bx2, by2)];
    return off(Math.min(cs[0][0], cs[1][0], cs[2][0], cs[3][0]), Math.min(cs[0][1], cs[1][1], cs[2][1], cs[3][1]), Math.max(cs[0][0], cs[1][0], cs[2][0], cs[3][0]), Math.max(cs[0][1], cs[1][1], cs[2][1], cs[3][1]));
  };
  const cellMap = (i, j) => { const C = mul(M, [1, 0, 0, 1, i * TW, j * TH]); return (x, y) => [C[0] * x + C[2] * y + C[4], C[1] * x + C[3] * y + C[5]]; };
  // too many pieces: found out by counting first (bending them is what takes time)
  let count = 0;
  for (let i = i1; i < i2; i++) for (let j = j1; j < j2; j++) {
    const P = cellMap(i, j);
    for (const pc of pieces) if (!offIn(pc, P) && ++count > PAT_PIECES) return null;
  }
  const grow = (ws) => { for (const s of ws) for (let k = 1; k < s.length; k += 2) { x1 = Math.min(x1, s[k]); x2 = Math.max(x2, s[k]); y1 = Math.min(y1, s[k + 1]); y2 = Math.max(y2, s[k + 1]); } };
  const end = () => { if (run) { run.into.push(['path', { ...run.paint, d: run.d.join('') }, []]); run = null; } };
  // the cells go block by block (about an eighth of the object across), and a merged path stays inside its
  // block: compact paths (light and shade in the exports paints each one in steps across its own extent)
  const K = Math.max(1, Math.floor(Math.max(lb.w, lb.h) / 8 / (Math.sqrt(Math.abs(det)) * Math.max(TW, TH))));
  if (pieces.every((pc) => pc.open && pc.key === pieces[0].key)) {
    // only open lines, all painted the same (a hatching, a zigzag, a tiling of lines): see chainLines (the order
    // of lines painted the same doesn't show)
    for (const ln of chainLines(pieces, i1, i2, j1, j2, cellMap, offIn, Math.max(lb.w, lb.h) / 8)) {
      made++;
      const ws = warpSegs(ln.segs, map, b, n, n);
      grow(ws);
      const d = segsPath(ws);
      if (run && run.key === ln.key && run.blk === ln.blk && run.d.length < MERGE_MAX) { run.d.push(d); continue; }
      end();
      run = { key: ln.key, blk: ln.blk, into: out, paint: ln.paint, d: [d] };
    }
  } else for (let bi = i1; bi < i2; bi += K) for (let bj = j1; bj < j2; bj += K) {
    end();
    for (let i = bi; i < Math.min(bi + K, i2); i++) for (let j = bj; j < Math.min(bj + K, j2); j++) {
      const P = cellMap(i, j);
      // this cell's clipped copies: their domain, bent (null: wholly off the object)
      const cellClips = new Map();
      const clipOf = (c) => {
        if (cellClips.has(c)) return cellClips.get(c);
        const poly = clips[c].map(([x, y]) => P(x, y));
        let r = null;
        if (!off(Math.min(...poly.map((q) => q[0])), Math.min(...poly.map((q) => q[1])), Math.max(...poly.map((q) => q[0])), Math.max(...poly.map((q) => q[1])))) {
          // the domain's edges, bent, as a polygon fine enough to follow the curve
          const bent = [];
          poly.forEach(([xa, ya], k) => {
            const [xb, yb] = poly[(k + 1) % poly.length];
            const k8 = Math.max(1, Math.min(8, Math.ceil(Math.hypot((xb - xa) / b.w, (yb - ya) / b.h) * 6 * n)));
            for (let s = 0; s < k8; s++) bent.push(map(xa + ((xb - xa) * s) / k8, ya + ((yb - ya) * s) / k8));
          });
          const r2 = (v) => Math.round(v * 100) / 100, pts = bent.map((q) => `${r2(q[0])},${r2(q[1])}`).join(' '), id = `${a.id}-k${nclip++}`;
          end();
          out.push(['clipPath', { id, clipPathUnits: 'userSpaceOnUse' }, [['polygon', { points: pts }, []]]]);
          r = { 'clip-path': `url(#${id})`, 'data-clip': pts };
        }
        cellClips.set(c, r);
        return r;
      };
      for (const pc of pieces) {
        // pieces wholly outside the object are left out
        if (offIn(pc, P)) continue;
        // a clipped piece goes in its copy's group: the last one written, or a new one with the same clip (so
        // the pieces keep their order)
        let into = out;
        if (pc.clip !== undefined) {
          const ca = clipOf(pc.clip);
          if (!ca) continue;
          const last = out[out.length - 1];
          if (last && last[1] === ca) into = last[2];
          else { end(); into = []; out.push(['g', ca, into]); }
        }
        made++;
        const segs = pc.segs.map((s) => (s[0] === 'Z' ? s : s[0] === 'C' ? ['C', ...P(s[1], s[2]), ...P(s[3], s[4]), ...P(s[5], s[6])] : [s[0], ...P(s[1], s[2])]));
        const ws = warpSegs(segs, map, b, n, n);
        grow(ws);
        const d = segsPath(ws);
        if (pc.key && run && run.key === pc.key && run.into === into && run.d.length < MERGE_MAX) { run.d.push(d); continue; }
        end();
        if (pc.key) run = { key: pc.key, into, paint: pc.paint, d: [d] };
        else into.push(['path', { ...pc.paint, d }, []]);
      }
    }
  }
  end();
  if (!made) return null;
  // one tile, square (the exports read the side from `width`), from the corner of what was made
  const S = Math.ceil(Math.max(x2 - x1, y2 - y1) + 2), ox = Math.floor(x1) - 1, oy = Math.floor(y1) - 1;
  return {
    a: { id: a.id, patternUnits: 'userSpaceOnUse', width: S, height: S, patternTransform: `translate(${ox} ${oy})` },
    tree: [...keep, ['g', { transform: `translate(${-ox} ${-oy})` }, out]],
  };
}
