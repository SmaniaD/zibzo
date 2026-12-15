// vectorize/vectorize.js — a picture (RGBA pixels) -> filled outlines or strokes, ready to become zibzo shapes.
// Runs in a Web Worker (vectorize/worker.js) and in the unit tests; no DOM.
//
//   vectorize({ w, h, data }, opts) -> { items, preview, info }
//   items: { kind: 'fill', color, subs } (middle form of import/common.js, holes turned the other way)
//          { kind: 'stroke', color, width, nodes, closed }   — back to front, in the picture's pixels
//   preview: { w, h, data } the picture after the filters (what gets traced), at the working size
//
// opts (all optional):
//   mode 'bw' | 'color' | 'center';  scale (working size, <= 1, for quick previews)
//   brightness, contrast (-100..100), blur (px), smooth (edge-keeping smoothing, px), threshold (0..255, null =
//   automatic), invert
//   colors (2..16; 0 or 1 = as many as the picture needs, up to 16), background (keep the most used color as a
//   shape too), maxWidth (center lines: thicker ink is
//   traced as filled shapes, picture px)
//   turdsize (spots of at most this many pixels are left out), alphamax (0 = all corners .. 1.33 = no corners),
//   opttolerance (how far joined curves may stray, px; 0 = don't join), turnpolicy,
//   color (of bw / center shapes; null = the mean color of the ink in the picture)

import { traceBitmap } from './trace.js';
import { centerlines } from './centerline.js';
import { adjust, blur, grayOf, hexOf, oklab, otsu, posterize, shrink, smoothEdges, threshold } from './filters.js';

export const DEFAULTS = {
  mode: 'bw', scale: 1, brightness: 0, contrast: 0, blur: 0, smooth: 0, threshold: null, invert: false,
  colors: 6, background: false, turdsize: 2, maxWidth: 24, alphamax: 1, opttolerance: 0.2, turnpolicy: 'minority', color: null,
};

// Starting points for the kinds of pictures (the dialog's preset buttons). Each sets every option that matters for its
// mode; the filters go back to neutral.
const NEUTRAL = { brightness: 0, contrast: 0, blur: 0, smooth: 0, threshold: null, invert: false, alphamax: 1 };
export const PRESETS = {
  logo: { ...NEUTRAL, mode: 'bw', turdsize: 2, opttolerance: 0.2 },
  drawing: { ...NEUTRAL, mode: 'color', colors: 0, turdsize: 4, opttolerance: 0.2, background: true },
  photo: { ...NEUTRAL, mode: 'color', colors: 16, smooth: 3, turdsize: 30, opttolerance: 0.4, background: true },
  sketch: { ...NEUTRAL, mode: 'center', blur: 1, turdsize: 8, opttolerance: 0.2 },
};

// Which preset suits a picture: 'photo' when few neighboring pixels are alike (a photo's grain; drawn pictures have
// flat areas), 'logo' when a few grays make almost all of it, else 'drawing'. For a drawing the background (most used
// color) is left out when it is near white or the picture is see-through: that is paper, not part of the drawing.
export function suggest(img) {
  const { w, h, data: d } = img, step = Math.max(1, Math.floor(h / 400)), xs = Math.max(1, Math.floor(w / 400));
  let pairs = 0, flat = 0, clear = 0, all = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x + 1 < w; x++) {
    const i = 4 * (y * w + x);
    if (d[i + 3] < 128 || d[i + 7] < 128) continue;
    pairs++;
    if (Math.abs(d[i] - d[i + 4]) + Math.abs(d[i + 1] - d[i + 5]) + Math.abs(d[i + 2] - d[i + 6]) <= 3) flat++;
  }
  const bins = new Map();
  let chroma = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += xs) {
    const i = 4 * (y * w + x);
    all++;
    if (d[i + 3] < 128) { clear++; continue; }
    const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    bins.set(key, (bins.get(key) || 0) + 1);
    const [, a, b] = oklab(d[i], d[i + 1], d[i + 2]);
    chroma += Math.hypot(a, b);
  }
  const opaque = all - clear;
  if (!opaque) return { preset: 'logo', opts: { ...PRESETS.logo } };
  const counts = [...bins.entries()].sort((p, q) => q[1] - p[1]);
  let n95 = 0;
  for (let s = 0; n95 < counts.length && s < 0.95 * opaque; n95++) s += counts[n95][1];
  if (pairs && flat / pairs < 0.55) return { preset: 'photo', opts: { ...PRESETS.photo } };
  if (n95 <= 60 && chroma / opaque < 4) return { preset: 'logo', opts: { ...PRESETS.logo } };
  const top = counts[0][0], [L] = oklab(((top >> 10) << 3) | 4, (((top >> 5) & 31) << 3) | 4, ((top & 31) << 3) | 4);
  return { preset: 'drawing', opts: { ...PRESETS.drawing, background: !(L > 93 || clear > 0.05 * all) } };
}

// The soft edge between two colors is a mix of them, and the nearest color of the palette is often a third one (a
// green seam around black letters on white paper). A pixel near both colors of a pair (within 2 pixels) whose
// own color is much closer to a mix of the two than to its nearest color (or is itself such a mix) takes the nearer
// of the two.
function unmix(img, L, C) {
  const { w, h, data: d } = img, src = L.slice();
  const d2 = (r, g, b, c) => (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;
  const seen = new Set();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x, own = src[p];
    if (own < 0) continue;
    seen.clear();
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const l = src[yy * w + xx];
      if (l >= 0 && l !== own) seen.add(l);
    }
    if (seen.size < 2) continue;
    const r = d[4 * p], g = d[4 * p + 1], b = d[4 * p + 2], near = d2(r, g, b, C[own]);
    const ls = [...seen];
    let best = -1, bv = Infinity;
    for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
      const A = C[ls[i]], B = C[ls[j]], ex = B[0] - A[0], ey = B[1] - A[1], ez = B[2] - A[2], E = ex * ex + ey * ey + ez * ez;
      if (!E) continue;
      const t = ((r - A[0]) * ex + (g - A[1]) * ey + (b - A[2]) * ez) / E;
      if (t < 0 || t > 1) continue;
      const e = (r - A[0] - t * ex) ** 2 + (g - A[1] - t * ey) ** 2 + (b - A[2] - t * ez) ** 2;
      // (a mix of the two: much nearer to it than to its own palette color, or right on it, as when the soft edge
      // is common enough to have a palette color of its own)
      if (e < bv && (e < 0.25 * near || e < 0.01 * E)) { bv = e; best = t < 0.5 ? ls[i] : ls[j]; }
    }
    if (best >= 0) L[p] = best;
  }
}

// thin lines and specks of a color (one pixel wide): such a pixel takes the color most of its 3 x 3 block has, when
// at least 5 of the 9 agree
function cleanLabels(L, w, h) {
  const src = L.slice(), cnt = new Map();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    cnt.clear();
    let best = -2, bc = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const l = src[(y + dy) * w + x + dx], c = (cnt.get(l) || 0) + 1;
      cnt.set(l, c);
      if (c > bc) { bc = c; best = l; }
    }
    if (bc >= 5 && cnt.get(src[y * w + x]) <= 3) L[y * w + x] = best; // (a corner of a patch has 4 of its own: it stays)
  }
}

// patches of one color of at most `most` pixels take the color of the neighbor they share the longest border with
// (a photo's speckles go into the color around them instead of becoming shapes or holes)
function mergeSpots(L, w, h, most) {
  for (let round = 0; round < 3; round++) {
    const n = w * h, comp = new Int32Array(n).fill(-1), size = [], stack = [];
    let nc = 0;
    for (let p = 0; p < n; p++) {
      if (comp[p] >= 0 || L[p] < 0) continue;
      const l = L[p], c = nc++;
      let s = 0;
      comp[p] = c; stack.push(p);
      while (stack.length) {
        const q = stack.pop(), x = q % w;
        s++;
        for (const r of [q - w, q + w, x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1]) {
          if (r < 0 || r >= n || comp[r] >= 0 || L[r] !== l) continue;
          comp[r] = c; stack.push(r);
        }
      }
      size.push(s);
    }
    const border = new Map(); // small comp -> Map(label -> count)
    for (let p = 0; p < n; p++) {
      const c = comp[p];
      if (c < 0 || size[c] > most) continue;
      const x = p % w;
      for (const r of [p - w, p + w, x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1]) {
        if (r < 0 || r >= n || comp[r] === c || L[r] < 0) continue;
        let m = border.get(c);
        if (!m) border.set(c, (m = new Map()));
        // (a bigger neighbor counts more: a speck sits in the big patch, not in another speck)
        m.set(L[r], (m.get(L[r]) || 0) + (size[comp[r]] > most ? 4 : 1));
      }
    }
    if (!border.size) return;
    const to = new Int16Array(nc).fill(-1);
    for (const [c, m] of border) { let best = -1, bv = 0; for (const [l, v] of m) if (v > bv) { bv = v; best = l; } to[c] = best; }
    for (let p = 0; p < n; p++) { const c = comp[p]; if (c >= 0 && to[c] >= 0) L[p] = to[c]; }
  }
}

// Which color layers each pixel belongs to (bit r = layer of color r; colors are ranked most used first and drawn
// in that order). A patch (connected pixels of one color) sits on the patch of a more used color it shares the
// longest border with, its host: it is in its own layer and in those of its host, its host's host... So a yellow
// disk inside a red ring makes the red shape a full disk under it, while black letters on the paper make no hole
// in a neighbor color.
function stacking(L, w, h) {
  const n = w * h, comp = new Int32Array(n).fill(-1), rank = [], stack = [];
  let nc = 0;
  for (let p = 0; p < n; p++) {
    if (comp[p] >= 0 || L[p] < 0) continue;
    const l = L[p], c = nc++;
    rank.push(l);
    comp[p] = c; stack.push(p);
    while (stack.length) {
      const q = stack.pop(), x = q % w;
      for (const r of [q - w, q + w, x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1]) {
        if (r < 0 || r >= n || comp[r] >= 0 || L[r] !== l) continue;
        comp[r] = c; stack.push(r);
      }
    }
  }
  // border lengths with more used neighbors
  const touch = new Map(); // c * nc + d -> count
  for (let p = 0; p < n; p++) {
    const c = comp[p];
    if (c < 0) continue;
    for (const r of [p % w < w - 1 ? p + 1 : -1, p + w < n ? p + w : -1]) {
      if (r < 0) continue;
      const d = comp[r];
      if (d < 0 || d === c || rank[d] === rank[c]) continue;
      const [hi, lo] = rank[c] > rank[d] ? [c, d] : [d, c];
      const key = hi * nc + lo;
      touch.set(key, (touch.get(key) || 0) + 1);
    }
  }
  const host = new Int32Array(nc).fill(-1), best = new Int32Array(nc);
  for (const [key, v] of touch) {
    const c = Math.floor(key / nc), d = key - c * nc;
    if (v > best[c]) { best[c] = v; host[c] = d; }
  }
  const mask = new Uint16Array(nc);
  const maskOf = (c) => { // (hosts are more used, so this ends)
    if (mask[c]) return mask[c];
    return (mask[c] = (1 << rank[c]) | (host[c] >= 0 ? maskOf(host[c]) : 0));
  };
  const out = new Uint16Array(n);
  for (let p = 0; p < n; p++) if (comp[p] >= 0) out[p] = maskOf(comp[p]);
  return out;
}

export function vectorize(src, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const k = Math.min(1, o.scale > 0 ? o.scale : 1);
  let img = shrink(src, k);
  img = adjust(img, o.brightness, o.contrast);
  img = blur(img, o.blur * k);
  img = smoothEdges(img, o.smooth * k);
  const sx = src.w / img.w, sy = src.h / img.h, back = (sx + sy) / 2; // working pixels -> picture pixels
  const turd = Math.round(o.turdsize * k * k);
  const trace = { turdsize: turd, alphamax: o.alphamax, opticurve: o.opttolerance > 0, opttolerance: o.opttolerance, turnpolicy: o.turnpolicy };
  const scaleSubs = (subs) => subs.map((s) => ({ closed: true, pts: [[s.pts[0][0] * sx, s.pts[0][1] * sy]], segs: s.segs.map((g) => [g[0] * sx, g[1] * sy, g[2] * sx, g[3] * sy, g[4] * sx, g[5] * sy]) }));
  const items = [], info = {};
  let preview;
  if (o.mode === 'color') {
    const q = posterize(img, (o.colors | 0) < 2 ? 0 : Math.min(16, o.colors | 0));
    unmix(img, q.labels, q.colors);
    for (let pass = 0; pass < 2; pass++) cleanLabels(q.labels, img.w, img.h);
    if (turd > 0) mergeSpots(q.labels, img.w, img.h, turd);
    info.colors = q.colors.map(hexOf);
    const P = new Uint8ClampedArray(img.w * img.h * 4);
    for (let p = 0; p < q.labels.length; p++) {
      const l = q.labels[p];
      if (l < 0) continue;
      const c = q.colors[l];
      P[4 * p] = c[0]; P[4 * p + 1] = c[1]; P[4 * p + 2] = c[2]; P[4 * p + 3] = 255;
    }
    preview = { w: img.w, h: img.h, data: P };
    // stacked layers: each patch of color also lies under the patches it holds (see stacking), so the shapes leave
    // no gaps between them and no seams of another color show at their edges
    const masks = stacking(q.labels, img.w, img.h);
    for (let r = o.background ? 0 : 1; r < q.colors.length; r++) {
      const data = new Uint8Array(img.w * img.h), bit = 1 << r;
      for (let p = 0; p < data.length; p++) data[p] = masks[p] & bit ? 1 : 0;
      const color = hexOf(q.colors[r]);
      for (const s of traceBitmap({ w: img.w, h: img.h, data }, trace)) items.push({ kind: 'fill', color, subs: scaleSubs(s.subs) });
    }
  } else {
    const gray = grayOf(img);
    const t = o.threshold == null ? otsu(gray) : o.threshold;
    info.threshold = t;
    const bm = threshold(gray, img.w, img.h, t, o.invert);
    const P = new Uint8ClampedArray(img.w * img.h * 4);
    for (let p = 0; p < bm.data.length; p++) { const v = bm.data[p] ? 0 : 255; P[4 * p] = P[4 * p + 1] = P[4 * p + 2] = v; P[4 * p + 3] = 255; }
    preview = { w: img.w, h: img.h, data: P };
    let color = o.color;
    if (!color) { // the mean color of the ink
      const sum = [0, 0, 0];
      let n = 0;
      for (let p = 0; p < bm.data.length; p++) if (bm.data[p] && img.data[4 * p + 3] > 127) { sum[0] += img.data[4 * p]; sum[1] += img.data[4 * p + 1]; sum[2] += img.data[4 * p + 2]; n++; }
      color = n ? hexOf(sum.map((v) => v / n)) : '#000000';
    }
    info.color = color;
    if (o.mode === 'center') {
      const tol = 1 + 4 * o.opttolerance;
      const strokes = centerlines(bm, { minLen: Math.max(2, Math.sqrt(turd) * 2), tol, maxWidth: o.maxWidth * k });
      // (areas too thick to be lines: filled shapes, under the strokes)
      if (strokes.thick) for (const s of traceBitmap(strokes.thick, trace)) items.push({ kind: 'fill', color, subs: scaleSubs(s.subs) });
      for (const s of strokes) {
        items.push({ kind: 'stroke', color, width: s.width * back, closed: s.closed, nodes: s.nodes.map((v, i) => v * (i % 2 ? sy : sx)) });
      }
    } else {
      for (const s of traceBitmap(bm, trace)) items.push({ kind: 'fill', color, subs: scaleSubs(s.subs) });
    }
  }
  return { items, preview, info };
}
