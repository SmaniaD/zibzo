// textures.js — texture patterns (Styles > Pattern): stippling, halftone, hand-drawn hatching, engraving, weave,
// Voronoi cells, craquelure, wood, marble and the organic ones with relief (orange peel, leather, skin, bark,
// coral, lichen).
//
// A texture is not a repeating tile like the hatchings: it is drawn once over the whole shape (a seeded random
// layout, so it never shows a seam or a repeat) as plain vector pieces — paths and dots in a few colors made
// from the pattern color. The pieces go into a single pattern tile as large as the shape, so the screen, SVG,
// PDF, EPS, TikZ and PNG exports, the lens and light and shade all take them like any other pattern tile.
//
// The settings are the pattern's own: spacing (`hgap`, the size of the grain), line width (`hw`), color (`hcol`),
// and a seed (`hsd`, a different layout of the same texture). Light and shade (`hlum`) sets the tone of the
// tonal textures (stippling, halftone, hand-drawn, engraving: more dots, bigger dots, more hatching layers,
// thicker lines where it is darker); the others take the usual light and shade over the pattern.
//
// The number of pieces is capped (file sizes stay bounded): when a shape is big for its grain, the grain grows.
// Tests use the light "pre-deploy" detail (setTextureDetail('lite')), with a much lower cap, so they run fast.
// This file is pure (no import of shared.js): the caller gives the box, the tone and the outline.

export const TEXTURES = ['stipple', 'halftone', 'sketch', 'engrave', 'weave', 'voronoi', 'crackle', 'wood', 'marble', 'orange', 'leather', 'skin', 'bark', 'coral', 'lichen'];
export const isTexture = (k) => TEXTURES.includes(k);
// the textures whose tone follows the light and shade (it changes how many pieces there are, or how big)
export const TONAL = new Set(['stipple', 'halftone', 'sketch', 'engrave']);

// level of detail: 'full' (the app) or 'lite' (tests, pre-deploy checks: about a tenth of the pieces)
let detail = 'full';
export const setTextureDetail = (d) => { detail = d === 'lite' ? 'lite' : 'full'; };
// Draft (the Draft button): the screen shows every texture in the light detail while the drawing is put together;
// the exports (and anything not drawn on the screen) still get the full one. The screen marks what it draws with
// onScreen(f) (render.js, fast-draw.js).
let draft = false, screen = 0, forced = null;
export const setDraft = (on) => { draft = !!on; };
export const isDraft = () => draft;
export const drawingScreen = () => screen > 0;
export function onScreen(f) { screen++; try { return f(); } finally { screen--; } }
export const textureDetail = () => forced || (detail === 'lite' || (draft && screen > 0) ? 'lite' : 'full');
const lite = () => textureDetail() === 'lite';
const budget = () => (lite() ? 700 : 7000);
// in the browser, ?lite in the address (or localStorage zibzo.lite = 1) turns the light detail on everywhere
// (exports too); zibzo.draft = 1 keeps the Draft button on
try {
  if (typeof location !== 'undefined' && /[?&]lite\b/.test(location.search)) detail = 'lite';
  else if (typeof localStorage !== 'undefined' && localStorage.getItem('zibzo.lite') === '1') detail = 'lite';
  if (typeof localStorage !== 'undefined' && localStorage.getItem('zibzo.draft') === '1') draft = true;
} catch { /* no storage */ }

// The tone of a tonal texture (darkness 0..1 at a point) from the light and shade, as plain data (so a Web Worker
// can make the texture too): { r: 1, m, L } radial (m: the gradient's matrix) or { x1, y1, dx, dy, L } linear;
// shift [sx, sy] is added to the point first
export function toneFn(t, shift = [0, 0]) {
  if (!t) return null;
  const [sx, sy] = shift, L = t.L;
  if (t.r) {
    const m = t.m, det = m[0] * m[3] - m[1] * m[2] || 1;
    return (x, y) => {
      const dx = x + sx - m[4], dy = y + sy - m[5], u = (m[3] * dx - m[2] * dy) / det, v = (-m[1] * dx + m[0] * dy) / det;
      return 0.5 + L * (Math.min(1, Math.hypot(u, v)) - 0.5);
    };
  }
  const d2 = t.dx * t.dx + t.dy * t.dy || 1;
  return (x, y) => 0.5 + L * (Math.max(0, Math.min(1, ((x + sx - t.x1) * t.dx + (y + sy - t.y1) * t.dy) / d2)) - 0.5);
}
// a texture from plain data (the same in the page and in the Web Worker, texture-worker.js):
// { kind, opts (textureTree's, without tone), tone (see toneFn), shift }
export const textureFromJob = (j) => textureTree(j.kind, { ...j.opts, tone: toneFn(j.tone, j.shift) });

// ---- random numbers and noise, all from the seed (the same seed always gives the same texture)
export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// a number 0..1 fixed by two integers and the seed
export function hash2(i, j, seed) {
  let h = Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const fade = (t) => t * t * (3 - 2 * t);
// smooth value noise, -1..1
export function noise2(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), u = fade(x - i), v = fade(y - j);
  const a = hash2(i, j, seed), b = hash2(i + 1, j, seed), c = hash2(i, j + 1, seed), d = hash2(i + 1, j + 1, seed);
  return 2 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) - 1;
}
// a few octaves of it (rougher), about -1..1
export function fbm(x, y, seed, oct = 4) {
  let s = 0, amp = 0.5, f = 1, n = 0;
  for (let k = 0; k < oct; k++) { s += amp * noise2(x * f, y * f, seed + k * 101); n += amp; amp *= 0.5; f *= 2.03; }
  return s / n;
}

// ---- colors
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null);
const toHex = (v) => '#' + v.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
// the color taken toward white (k > 0) or black (k < 0), k from -1 to 1
export function tint(c, k) {
  const v = hex(c);
  if (!v) return c;
  return toHex(v.map((x) => (k > 0 ? x + (255 - x) * k : x * (1 + k))));
}

// ---- the pieces, by paint: merged into a few paths (small files, few elements)
const f2 = (v) => +v.toFixed(2);
class Pieces {
  constructor() { this.by = new Map(); this.n = 0; }
  add(paint, d) {
    const key = JSON.stringify(paint);
    let b = this.by.get(key);
    if (!b) this.by.set(key, (b = { paint, d: [] }));
    b.d.push(d);
    this.n++;
  }
  dot(paint, x, y, r) { if (r > 0.05) this.add(paint, `M${f2(x - r)} ${f2(y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`); }
  poly(paint, P, close = true) { if (P.length > 1) this.add(paint, 'M' + P.map((p) => `${f2(p[0])} ${f2(p[1])}`).join('L') + (close ? 'Z' : '')); }
  tree() {
    const out = [];
    for (const { paint, d } of this.by.values()) for (let i = 0; i < d.length; i += 1500) out.push(['path', { ...paint, d: d.slice(i, i + 1500).join('') }, []]);
    return out;
  }
}
const fillP = (c) => ({ fill: c, stroke: 'none' });
const lineP = (c, w) => ({ fill: 'none', stroke: c, 'stroke-width': f2(w), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });

// ---- Voronoi cells of a jittered grid (cell size c over the region [0, W] × [0, H]): each cell's polygon, with the
// neighbor across each edge (an edge is drawn once, from the cell with the lower number)
// Cells are numbered by their place in the grid (not by their order), so a bigger or smaller region keeps the same
// numbers for the same cells (the texture doesn't change when its shape is resized)
const cellId = (i, j) => (j + 4096) * 65536 + (i + 4096);
function voronoi(W, H, c, seed, jit = 0.8) {
  const nx = Math.ceil(W / c) + 2, ny = Math.ceil(H / c) + 2;
  const pt = (i, j) => [(i + 0.5 + jit * (hash2(i, j, seed) - 0.5)) * c, (j + 0.5 + jit * (hash2(i, j, seed + 7) - 0.5)) * c];
  const cells = [];
  for (let j = -1; j < ny - 1; j++) for (let i = -1; i < nx - 1; i++) {
    const p = pt(i, j);
    let poly = [[p[0] - 2 * c, p[1] - 2 * c, -1], [p[0] + 2 * c, p[1] - 2 * c, -1], [p[0] + 2 * c, p[1] + 2 * c, -1], [p[0] - 2 * c, p[1] + 2 * c, -1]];
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      if (!di && !dj) continue;
      const q = pt(i + di, j + dj), mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, nxv = q[0] - p[0], nyv = q[1] - p[1];
      const side = (v) => (v[0] - mx) * nxv + (v[1] - my) * nyv; // > 0: q's side
      const id = cellId(i + di, j + dj), out = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length], sa = side(a), sb = side(b);
        if (sa <= 0) out.push(a);
        if ((sa <= 0) !== (sb <= 0)) {
          const t = sa / (sa - sb);
          // the new point starts the edge along the bisector (when going in) or keeps the old edge's neighbor
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, sa <= 0 ? id : a[2]]);
        }
      }
      poly = out;
      if (poly.length < 3) break;
    }
    if (poly.length >= 3) cells.push({ id: cellId(i, j), i, j, p, poly });
  }
  return cells;
}
// the outer edges' points pulled toward the cell's center by `gap` (leather, lichen: grooves between the cells)
const shrink = (poly, p, gap) => poly.map((v) => {
  const dx = v[0] - p[0], dy = v[1] - p[1], L = Math.hypot(dx, dy) || 1, k = Math.max(0.2, (L - gap) / L);
  return [p[0] + dx * k, p[1] + dy * k];
});
// a cell with relief, lit from the top left: its face in a tint, a light rim on the edges that face the light and a dark one
// on the others
function reliefCell(P, poly, center, gap, color, rnd, spread = 0.12) {
  const s = shrink(poly, center, gap), lw = Math.max(0.4, gap * 0.9);
  const k = Math.round((rnd() - 0.5) * 2 * spread * 10) / 10;
  P.poly(fillP(tint(color, k)), s);
  for (let i = 0; i < s.length; i++) {
    const a = s[i], b = s[(i + 1) % s.length], nx = b[1] - a[1], ny = -(b[0] - a[0]); // outward normal (cells turn clockwise on screen)
    const lit = (-nx - ny) / (Math.hypot(nx, ny) * Math.SQRT2 || 1);
    if (lit > 0.3) P.poly(lineP(tint(color, 0.45), lw), [a, b], false);
    else if (lit < -0.3) P.poly(lineP(tint(color, -0.45), lw), [a, b], false);
  }
}

// ---- marching squares: the lines where f = level, over a grid of cell `c` covering [0, W] × [0, H]; chained into polylines
function isolines(f, W, H, c, level = 0) {
  const nx = Math.ceil(W / c) + 1, ny = Math.ceil(H / c) + 1, v = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = f(i * c, j * c) - level;
  const segs = [];
  const at = (i1, j1, i2, j2) => { const a = v[j1 * nx + i1], b = v[j2 * nx + i2], t = a / (a - b); return [(i1 + (i2 - i1) * t) * c, (j1 + (j2 - j1) * t) * c]; };
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = v[j * nx + i] > 0, b = v[j * nx + i + 1] > 0, cc = v[(j + 1) * nx + i + 1] > 0, d = v[(j + 1) * nx + i] > 0;
    const e = [];
    if (a !== b) e.push(at(i, j, i + 1, j));
    if (b !== cc) e.push(at(i + 1, j, i + 1, j + 1));
    if (cc !== d) e.push(at(i + 1, j + 1, i, j + 1));
    if (d !== a) e.push(at(i, j + 1, i, j));
    if (e.length === 2) segs.push([e[0], e[1]]);
    else if (e.length === 4) { segs.push([e[0], e[1]]); segs.push([e[2], e[3]]); }
  }
  // chain the pieces (their ends meet exactly: same grid edge, same formula)
  const key = (p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`, ends = new Map();
  segs.forEach((s, k) => { for (const p of s) { const q = key(p); if (!ends.has(q)) ends.set(q, []); ends.get(q).push(k); } });
  const used = new Uint8Array(segs.length), lines = [];
  for (let k = 0; k < segs.length; k++) {
    if (used[k]) continue;
    used[k] = 1;
    const line = [segs[k][0], segs[k][1]];
    for (const dir of [1, 0]) {
      for (;;) {
        const tip = dir ? line[line.length - 1] : line[0], nb = (ends.get(key(tip)) || []).find((m) => !used[m]);
        if (nb === undefined) break;
        used[nb] = 1;
        const s = segs[nb], nxt = key(s[0]) === key(tip) ? s[1] : s[0];
        if (dir) line.push(nxt); else line.unshift(nxt);
      }
    }
    lines.push(line);
  }
  return lines;
}

// a point inside a polygon (even-odd) and the distance to its edges: for the engraving
function polyDist(polys) {
  return (x, y) => {
    let inside = false, d = Infinity;
    for (const P of polys) {
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const [xi, yi] = P[i], [xj, yj] = P[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        const dx = xj - xi, dy = yj - yi, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / L)) : 0;
        d = Math.min(d, Math.hypot(x - xi - t * dx, y - yi - t * dy));
      }
    }
    return inside ? d : -d;
  };
}

// a polyline drawn with its width changing along it (engraving, marble): cut into runs of about the same width
function widthRuns(P, pts, color, wOf, levels = 6, wMax = 1) {
  let run = [], lv = -1;
  const flush = () => { if (run.length > 1 && lv > 0) P.poly(lineP(color, (lv / levels) * wMax), run, false); };
  for (const p of pts) {
    const l = Math.round(Math.max(0, Math.min(1, wOf(p))) * levels);
    if (l !== lv) { flush(); run = run.length ? [run[run.length - 1]] : []; lv = l; }
    run.push(p);
  }
  flush();
}

// The texture over a box (w × h, in the shape's own space): { tree, side, x, y } — the pieces in a square tile of
// side `side` whose corner goes at (x, y) in the shape's space.
//   kind: one of TEXTURES; g: spacing (grain size, px); hw: line width (0 = automatic); color: the pattern color
//   seed: integer; tone(x, y): darkness 0..1 at a point of the shape's space (null = 0.5 everywhere)
//   outline: the shape's outline as polygons in its space (engraving; null = the box)
export function textureTree(kind, opts) {
  // too many pieces after all (each texture estimates its count only roughly): once more with a coarser grain
  let t = textureTree0(kind, opts, 1);
  if (t.pieces > budget() * 1.5) t = textureTree0(kind, opts, Math.sqrt(t.pieces / budget()));
  return t;
}
function textureTree0(kind, { box, g: g0 = 10, hw = 0, color = '#000000', seed = 1, tone = null, outline = null }, grow) {
  // Everything is laid out from the region's corner in units of the grain, and every random choice comes from the
  // place (a hash of the cell), never from a running sequence: a shape resized with its pattern (spacing scaled
  // along, see patScale) shows the same texture, stretched; a bigger region only adds pieces at its edges
  const g = g0 * grow;
  const pad = Math.max(2, g);
  const W = Math.max(1, box.w) + 2 * pad, H = Math.max(1, box.h) + 2 * pad, side = Math.max(W, H);
  const x0 = box.x - pad, y0 = box.y - pad;
  const T = tone ? (x, y) => Math.max(0, Math.min(1, tone(x + x0, y + y0))) : () => 0.5;
  const P = new Pieces();
  // the grain grows when the shape needs more pieces than the budget allows
  const fit = (per) => Math.max(g0, Math.sqrt((W * H * per) / budget())) * grow;
  const lw0 = (gg) => (hw > 0 ? hw : Math.max(0.5, gg * 0.12));
  const S = seed * 1013;
  // random numbers of one cell, segment or vein (i, j: its place)
  const cellRng = (i, j, salt) => rng((hash2(i, j, S + salt) * 4294967296) >>> 0 || 1);
  switch (kind) {
    case 'stipple': {
      // stippling: a dot in each small cell, kept with a chance that grows with the darkness
      const c = fit(1) * 0.42, r = hw > 0 ? hw / 2 : Math.max(0.45, c * 0.24);
      for (let j = 0; j * c < H; j++) for (let i = 0; i * c < W; i++) {
        const px = (i + hash2(i, j, S + 1)) * c, py = (j + hash2(i, j, S + 2)) * c;
        if (hash2(i, j, S + 3) < T(px, py) * 1.25) P.dot(fillP(color), px, py, r);
      }
      break;
    }
    case 'halftone': {
      // halftone: dots on a grid turned 45°, bigger where it is darker (area follows the tone)
      // (the grid's lines go through the corner: a = b = 0 there)
      const c = fit(1), q = c * Math.SQRT1_2;
      for (let a = -2; a <= (W + H) / (2 * q) + 2; a++) for (let b = Math.floor(-W / (2 * q)) - 2; b <= H / (2 * q) + 2; b++) {
        const x = (a - b) * q, y = (a + b) * q;
        if (x < -c || y < -c || x > W + c || y > H + c) continue;
        P.dot(fillP(color), x, y, c * 0.62 * Math.sqrt(T(x, y)));
      }
      break;
    }
    case 'sketch': {
      // hand-drawn hatching: short strokes, a little crooked, in layers (/ then \ then —): darker places get more layers
      const c = fit(2.2), lw = lw0(c) * 0.8, L = c * 5;
      const dirs = [[Math.SQRT1_2, -Math.SQRT1_2], [Math.SQRT1_2, Math.SQRT1_2], [1, 0.12]];
      dirs.forEach(([dx, dy], layer) => {
        const nx = -dy, ny = dx, corners = [[0, 0], [W, 0], [0, H], [W, H]];
        const along = corners.map(([x, y]) => x * dx + y * dy), across = corners.map(([x, y]) => x * nx + y * ny);
        for (let k = Math.floor(Math.min(...across) / c) - 1; k * c <= Math.max(...across) + c; k++) {
          const s = k * c;
          for (let m = Math.floor(Math.min(...along) / L) - 2; m * L <= Math.max(...along) + L; m++) {
            const rnd = cellRng(k, m, 40 + layer), t = (m + 0.4 * (rnd() - 0.5)) * L;
            const ax = dx * t + nx * (s + (rnd() - 0.5) * c * 0.5), ay = dy * t + ny * (s + (rnd() - 0.5) * c * 0.5);
            const len = L * (0.6 + 0.35 * rnd()), mx = ax + dx * len / 2, my = ay + dy * len / 2;
            if (mx < -L || my < -L || mx > W + L || my > H + L) continue;
            if (T(mx, my) * 3 < layer + 0.5 + (rnd() - 0.5) * 0.6) continue;
            const bend = (rnd() - 0.5) * c * 0.6;
            P.add(lineP(color, lw * (0.7 + 0.5 * rnd())), `M${f2(ax)} ${f2(ay)}Q${f2(mx + nx * bend)} ${f2(my + ny * bend)} ${f2(ax + dx * len)} ${f2(ay + dy * len)}`);
          }
        }
      });
      break;
    }
    case 'engrave': {
      // engraving: lines that follow the shape's outline (level lines of the distance to it), thicker where darker
      const polys = (outline && outline.length ? outline : [[[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]]])
        .map((Q) => Q.map(([x, y]) => [x - x0, y - y0]));
      const dist = polyDist(polys), gg = Math.max(g, Math.sqrt((W * H) / 40) / 25, fit(0.15)), wMax = hw > 0 ? hw : Math.max(0.8, gg * 0.55);
      const res = Math.max(gg / 3, Math.sqrt((W * H) / (lite() ? 2500 : 30000)));
      const nx = Math.ceil(W / res) + 1, ny = Math.ceil(H / res) + 1, D = new Float64Array(nx * ny);
      let dMax = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const d = dist(i * res, j * res); D[j * nx + i] = d; dMax = Math.max(dMax, d); }
      const field = (x, y) => D[Math.round(y / res) * nx + Math.round(x / res)];
      for (let lvl = gg / 2; lvl < dMax; lvl += gg) {
        for (const line of isolines(field, (nx - 1) * res, (ny - 1) * res, res, lvl)) widthRuns(P, line, color, (p) => 0.15 + 0.85 * T(p[0], p[1]), 6, wMax);
      }
      break;
    }
    case 'weave': {
      // basket weave: squares of threads, horizontal and vertical by turns, each with its thread lines and a shadow
      const c = fit(1.5), lw = Math.max(0.35, c * 0.05), inset = c * 0.06, th = Math.max(3, Math.round(c / Math.max(2.5, lw * 4)));
      for (let j = 0; j * c < H; j++) for (let i = 0; i * c < W; i++) {
        const x = i * c, y = j * c, hor = (i + j) % 2 === 0;
        P.poly(fillP(tint(color, hor ? 0.12 : -0.05)), [[x + inset, y + inset], [x + c - inset, y + inset], [x + c - inset, y + c - inset], [x + inset, y + c - inset]]);
        for (let k = 1; k < th; k++) {
          const t = (k / th) * (c - 2 * inset) + inset;
          P.poly(lineP(tint(color, -0.3), lw), hor ? [[x + inset, y + t], [x + c - inset, y + t]] : [[x + t, y + inset], [x + t, y + c - inset]], false);
        }
        P.poly(lineP(tint(color, -0.55), lw * 1.6), hor ? [[x + inset, y + c - inset], [x + c - inset, y + c - inset]] : [[x + c - inset, y + inset], [x + c - inset, y + c - inset]], false);
      }
      break;
    }
    case 'voronoi':
    case 'crackle': {
      // Voronoi: the cells' outlines (skin, stone, foam); craquelure: the same, crooked, of uneven width, with small side cracks
      const crack = kind === 'crackle', c = fit(crack ? 2.5 : 2), lw = lw0(c) * (crack ? 0.7 : 0.6);
      for (const cell of voronoi(W, H, c, S)) {
        const { poly } = cell;
        for (let k = 0; k < poly.length; k++) {
          const a = poly[k], b = poly[(k + 1) % poly.length], nb = a[2];
          if (nb >= 0 && nb < cell.id) continue; // drawn by the other cell
          if (!crack) { P.poly(lineP(color, lw), [a, b], false); continue; }
          const lo = Math.min(cell.id, nb), hi = Math.max(cell.id, nb), pts = [a];
          const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
          for (let q = 1; q < 4; q++) {
            const off = (hash2(lo, hi * 4 + q, S) - 0.5) * L * 0.18 * (cell.id === lo ? 1 : -1);
            pts.push([a[0] + (dx * q) / 4 - (dy / (L || 1)) * off, a[1] + (dy * q) / 4 + (dx / (L || 1)) * off]);
          }
          pts.push(b);
          P.poly(lineP(color, lw * (0.6 + 0.9 * hash2(lo, hi, S + 3))), pts, false);
        }
        if (crack && hash2(cell.id, 5, S) < 0.35) {
          const v = poly[Math.floor(hash2(cell.id, 9, S) * poly.length)], m = [(v[0] + cell.p[0]) / 2, (v[1] + cell.p[1]) / 2];
          P.poly(lineP(color, lw * 0.5), [v, [m[0] + (hash2(cell.id, 11, S) - 0.5) * c * 0.3, m[1] + (hash2(cell.id, 12, S) - 0.5) * c * 0.3]], false);
        }
      }
      break;
    }
    case 'wood': {
      // wood: grain lines along x, wavy, pushed around a few knots (with their own rings)
      const c = fit(0.6), lw = lw0(c) * 0.7, step = c / 2;
      const knots = [];
      const K = c * Math.sqrt(600); // a knot in each square of side K, somewhere
      for (let j = -1; j * K < H + K; j++) for (let i = -1; i * K < W + K; i++) knots.push([(i + hash2(i, j, S + 21)) * K, (j + hash2(i, j, S + 22)) * K, c * (1.5 + 2 * hash2(i, j, S + 23))]);
      const yOf = (x, y) => {
        let d = c * 1.6 * fbm(x / (c * 14), y / (c * 6), S);
        for (const [kx, ky, R] of knots) { const e = Math.exp(-((x - kx) ** 2 + (y - ky) ** 2) / (2 * R * R)); d += Math.sign(y - ky || 1) * R * 1.3 * e; }
        return y + d;
      };
      for (let n = 0, y = -c * 3; y < H + c * 3; y += c * (0.75 + 0.5 * hash2(n, 1, S)), n++) {
        const pts = [];
        for (let x = -step; x <= W + step; x += step) pts.push([x, yOf(x, y)]);
        P.poly(lineP(color, lw * (0.5 + hash2(n, 2, S))), pts, false);
      }
      for (const [kx, ky, R] of knots) for (let r = R * 0.25; r < R * 0.9; r += c * 0.5) P.add(lineP(color, lw * 0.8), `M${f2(kx - r * 0.6)} ${f2(ky)}a${f2(r * 0.6)} ${f2(r * 0.3)} 0 1 0 ${f2(r * 1.2)} 0a${f2(r * 0.6)} ${f2(r * 0.3)} 0 1 0 ${f2(-r * 1.2)} 0Z`);
      break;
    }
    case 'marble': {
      // marble: veins that wander across the shape, thick and thin, with fine branches
      const c = fit(0.4), wMax = hw > 0 ? hw : Math.max(1, c * 0.4), step = c;
      const vein = (x, y, ang, len, wk, depth, rnd) => {
        const pts = [];
        for (let s = 0; s < len && pts.length < 400; s += step) {
          pts.push([x, y]);
          const a = ang + 1.2 * fbm(x / (c * 5), y / (c * 5), S + depth * 31);
          x += Math.cos(a) * step; y += Math.sin(a) * step;
          if (depth < 1 && rnd() < 0.03) vein(x, y, a + (rnd() < 0.5 ? 0.7 : -0.7), len * 0.35, wk * 0.45, depth + 1, rnd);
        }
        widthRuns(P, pts, color, (p) => wk * (0.35 + 0.65 * Math.abs(fbm(p[0] / (c * 3), p[1] / (c * 3), S + 5))), 4, wMax);
      };
      // a vein starts in each square of side K (also in a ring of squares around the region: they wander in), each
      // 40 grains long
      const K = c * 5, len = c * 40, m = 1;
      for (let j = -m; j * K < H + m * K; j++) for (let i = -m; i * K < W + m * K; i++) {
        const rnd = cellRng(i, j, 60);
        vein((i + rnd()) * K, (j + rnd()) * K, Math.PI / 4 + (rnd() - 0.5) * 0.8 + (rnd() < 0.5 ? Math.PI : 0), len, 0.5 + 0.5 * rnd(), 0, rnd);
      }
      break;
    }
    case 'orange': {
      // orange peel: little pits, each a dark hollow with the light on its lower right wall, over a mottled skin
      const c = fit(1.3);
      for (let j = 0; j * c * 3 < H; j++) for (let i = 0; i * c * 3 < W; i++) { const x = i * c * 3, y = j * c * 3; if (fbm(x / (c * 6), y / (c * 6), S) > 0.15) P.dot(fillP(tint(color, -0.08)), x + c * 1.5, y + c * 1.5, c * 2.2); }
      for (let j = 0; j * c < H; j++) for (let i = 0; i * c < W; i++) {
        const x = i * c, y = j * c, rnd = cellRng(i, j, 70);
        const px = x + c * (0.2 + 0.6 * rnd()), py = y + c * (0.2 + 0.6 * rnd()), r = c * (0.16 + 0.1 * rnd());
        P.dot(fillP(tint(color, 0.45)), px + r * 0.3, py + r * 0.3, r);
        P.dot(fillP(tint(color, -0.4)), px - r * 0.12, py - r * 0.12, r * 0.92);
      }
      break;
    }
    case 'leather':
    case 'lichen': {
      // leather: pebbled cells in relief; lichen: the same cells only in patches (and smaller), as on a stone
      const lichen = kind === 'lichen', c = fit(lichen ? 2.5 : 3.5), gap = c * (lichen ? 0.1 : 0.08);
      for (const cell of voronoi(W, H, c, S, 0.9)) {
        if (lichen && fbm(cell.p[0] / (c * 6), cell.p[1] / (c * 6), S + 9) + 0.25 * (hash2(cell.id, 3, S) - 0.5) < 0.05) continue;
        reliefCell(P, cell.poly, cell.p, gap, color, cellRng(cell.i, cell.j, 80), lichen ? 0.2 : 0.12);
      }
      break;
    }
    case 'skin': {
      // skin: a net of fine furrows, deeper ones around bigger cells; each furrow with a light edge below it
      const c = fit(3), lw = lw0(c) * 0.5;
      for (const [cc, w, sd] of [[c * 2.2, lw * 1.6, S], [c, lw * 0.8, S + 50]]) {
        for (const cell of voronoi(W, H, cc, sd, 0.95)) {
          const { poly } = cell;
          for (let k = 0; k < poly.length; k++) {
            const a = poly[k], b = poly[(k + 1) % poly.length];
            if (a[2] >= 0 && a[2] < cell.id) continue;
            const o = w * 0.7;
            P.poly(lineP(tint(color, 0.5), w), [[a[0] + o, a[1] + o], [b[0] + o, b[1] + o]], false);
            P.poly(lineP(tint(color, -0.35), w), [a, b], false);
          }
        }
      }
      break;
    }
    case 'bark': {
      // tree bark: long vertical fissures, wavy, dark, each with a lit ridge on its right
      const c = fit(1.2), step = c * 0.8;
      for (let n = 0, x = -c; x < W + c; x += c * (0.8 + 0.8 * hash2(n, 4, S)), n++) {
        const rnd = cellRng(n, 0, 90);
        let y = -c * 4 * hash2(n, 5, S);
        while (y < H + c) {
          const len = c * (5 + 12 * rnd()), wd = c * (0.12 + 0.22 * rnd()), L = [], R = [], ridge = [];
          for (let t = 0; t <= len; t += step) {
            const yy = y + t, xx = x + c * 0.9 * fbm(x / (c * 3), yy / (c * 8), S), s = Math.sin((Math.PI * t) / len), half = wd * (0.15 + s);
            L.push([xx - half, yy]); R.push([xx + half, yy]); ridge.push([xx + half + wd * 0.8, yy]);
          }
          P.poly(lineP(tint(color, 0.4), Math.max(0.4, wd * 0.8)), ridge, false);
          P.poly(fillP(tint(color, -0.45)), [...L, ...R.reverse()]);
          y += len + c * (0.5 + 2 * rnd());
        }
      }
      break;
    }
    case 'coral': {
      // brain coral: meandering ridges (level lines of a noise), each with a light edge and a dark furrow
      const c = fit(0.25), lw = lw0(c) * 0.9, res = Math.max(c / 4, Math.sqrt((W * H) / (lite() ? 2500 : 40000)));
      const f = (x, y) => Math.sin(fbm(x / (c * 4), y / (c * 4), S, 3) * Math.PI * 10);
      for (const line of isolines(f, W, H, res, 0)) {
        if (line.length < 3) continue;
        P.poly(lineP(tint(color, 0.45), lw), line.map(([x, y]) => [x - lw * 0.6, y - lw * 0.6]), false);
        P.poly(lineP(tint(color, -0.4), lw), line, false);
      }
      break;
    }
    default:
  }
  return { tree: P.tree(), side, x: x0, y: y0, pieces: P.n };
}

// a small picture of a texture for the buttons (a square of side `size`, its own grain): { tree, side, x, y } like textureTree
export const TEXTURE_PREVIEW_COLORS = { weave: ['#ffffff', '#4263eb'], wood: ['#e9c48f', '#8b5a2b'], marble: ['#f1f3f5', '#495057'], orange: ['#f59f00', '#f08c00'], leather: ['#5c3317', '#8b5a2b'], skin: ['#f4c2a1', '#e8a989'], bark: ['#6b5a45', '#7a6a55'], coral: ['#e8907e', '#e07a6a'], lichen: ['#8a8a8a', '#a9c25a'] };
const previews = new Map();
export function texturePreview(kind, size = 26, color = null) {
  const key = `${kind} ${size} ${color}`;
  if (!previews.has(key)) {
    const c = color || (TEXTURE_PREVIEW_COLORS[kind] || [])[1] || '#1b1b1b';
    const g = { stipple: 2.2, halftone: 3.2, sketch: 2.2, engrave: 2.2, weave: 4, voronoi: 3, crackle: 3, wood: 3, marble: 4, orange: 2.4, leather: 2.4, skin: 2.4, bark: 2.5, coral: 2.5, lichen: 2.2 }[kind] || 3;
    const keep = forced;
    forced = 'full';
    const t = textureTree(kind, { box: { x: 0, y: 0, w: size, h: size }, g, hw: kind === 'engrave' ? 0.7 : 0, color: c, seed: 3, tone: TONAL.has(kind) ? (x, y) => 0.15 + (0.8 * (x + y)) / (2 * size) : null });
    forced = keep;
    previews.set(key, t);
  }
  return previews.get(key);
}
