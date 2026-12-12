// import/common.js — shared pieces of the vector importers (SVG, PDF, xfig).
//
// Every importer reads its format into the same middle form, then this module turns it into zibzo
// objects:
//   shape = { subs: [sub...], paint }      sub = { pts: [[x, y]...], segs: [seg...], closed }
//   seg   = [c1x, c1y, c2x, c2y, x, y]     a cubic from the previous point (lines are cubics
//                                           whose handles sit on their ends)
//   paint = { stroke, sw, fill, rule ('nonzero' | 'evenodd'), dash: [on, off, ...] in px | null,
//             cap ('butt' | 'round' | 'square'), op, so, fa, grad?, hatch?, heads? }
// Coordinates are already in drawing pixels (the importer applies every transform). The output
// objects carry a placeholder level id (addCopies puts them on the current level) and the z order
// of the file.

import { DASHES, FONTS, bezBox, boxCenter, cleanObject, localBox, rotatePoint } from '../shared.js';

export const LAYER = 'import0'; // placeholder level (replaced when pasted)
const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// ---- 2D affine matrices [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f
export const ID = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [ // m after n (n applied first)
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 0;
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
// rotation angle (degrees) of the matrix's x axis, and whether it mirrors
export const angleOf = (m) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;
export const mirrors = (m) => m[0] * m[3] - m[1] * m[2] < 0;
// a rotation plus scaling with no shear (circles stay circles, rectangles stay rectangles)?
export function isConformal(m, tol = 1e-3) {
  const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
  if (!sx || !sy) return false;
  return Math.abs((m[0] * m[2] + m[1] * m[3]) / (sx * sy)) < tol;
}

// ---- paths
export function newSub(x, y) { return { pts: [[x, y]], segs: [], closed: false }; }
export const lineSeg = (x0, y0, x, y) => [x0 + (x - x0) / 3, y0 + (y - y0) / 3, x0 + (2 * (x - x0)) / 3, y0 + (2 * (y - y0)) / 3, x, y];
export const quadSeg = (x0, y0, qx, qy, x, y) => [x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y];
export const isLineSeg = (x0, y0, s, tol = 0.01) => {
  // handles on the chord
  const dx = s[4] - x0, dy = s[5] - y0, L = Math.hypot(dx, dy);
  const off = (px, py) => (L ? Math.abs((px - x0) * dy - (py - y0) * dx) / L : Math.hypot(px - x0, py - y0));
  return off(s[0], s[1]) < tol && off(s[2], s[3]) < tol;
};

// the end point of a sub-path
export const lastPt = (sub) => (sub.segs.length ? sub.segs[sub.segs.length - 1].slice(4, 6) : sub.pts[0]);

// SVG elliptical arc (endpoint form) as cubic segments
export function arcSegs(x0, y0, rx, ry, phi, large, sweep, x, y) {
  if (x0 === x && y0 === y) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [lineSeg(x0, y0, x, y)];
  const p = (phi * Math.PI) / 180, cp = Math.cos(p), sp = Math.sin(p);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let co = Math.sqrt(Math.max(0, num / den));
  if (!!large === !!sweep) co = -co;
  const cx1 = (co * rx * y1) / ry, cy1 = (-co * ry * x1) / rx;
  const cx = cp * cx1 - sp * cy1 + (x0 + x) / 2, cy = sp * cx1 + cp * cy1 + (y0 + y) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  return ellipseArc(cx, cy, rx, ry, phi, t1, dt);
}
// the part of an ellipse from angle t1 turning by dt (radians), as cubics (the first point is not included)
export function ellipseArc(cx, cy, rx, ry, phiDeg, t1, dt) {
  const p = (phiDeg * Math.PI) / 180, cp = Math.cos(p), sp = Math.sin(p);
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), d = dt / n;
  const k = (4 / 3) * Math.tan(d / 4), out = [];
  const pt = (t) => [cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp];
  const dv = (t) => [-rx * Math.sin(t) * cp - ry * Math.cos(t) * sp, -rx * Math.sin(t) * sp + ry * Math.cos(t) * cp];
  for (let i = 0; i < n; i++) {
    const a = t1 + i * d, b = a + d, A = pt(a), B = pt(b), da = dv(a), db = dv(b);
    out.push([A[0] + k * da[0], A[1] + k * da[1], B[0] - k * db[0], B[1] - k * db[1], B[0], B[1]]);
  }
  return out;
}

// SVG path data -> sub-paths (in the path's own coordinates)
export function parsePathData(d) {
  const toks = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const subs = [];
  let i = 0, cmd = '', cur = null, x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null;
  const num = () => { const v = parseFloat(toks[i++]); return Number.isFinite(v) ? v : 0; };
  const isNum = () => i < toks.length && !/^[A-Za-z]$/.test(toks[i]);
  // arc flags may be written together ("a1 1 0 00 1 1"): the tokenizer splits them as numbers like "00"
  const flag = () => {
    const t = toks[i];
    if (t && /^[01]{2,}/.test(t)) { toks[i] = t.slice(1); return +t[0]; }
    i++;
    return +t ? 1 : 0;
  };
  const start = () => { if (!cur) { cur = newSub(x, y); subs.push(cur); } };
  while (i < toks.length) {
    if (/^[A-Za-z]$/.test(toks[i])) cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') {
      if (cur) { cur.closed = true; x = sx; y = sy; }
      cur = null; lc = lq = null;
      continue;
    }
    if (!isNum()) { cmd = ''; continue; }
    switch (C) {
      case 'M':
        x = ox + num(); y = oy + num();
        cur = newSub(x, y); subs.push(cur); sx = x; sy = y;
        cmd = rel ? 'l' : 'L'; lc = lq = null;
        break;
      case 'L': { start(); const nx = ox + num(), ny = oy + num(); cur.segs.push(lineSeg(x, y, nx, ny)); x = nx; y = ny; lc = lq = null; break; }
      case 'H': { start(); const nx = (rel ? x : 0) + num(); cur.segs.push(lineSeg(x, y, nx, y)); x = nx; lc = lq = null; break; }
      case 'V': { start(); const ny = (rel ? y : 0) + num(); cur.segs.push(lineSeg(x, y, x, ny)); y = ny; lc = lq = null; break; }
      case 'C': {
        start();
        const s = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()];
        cur.segs.push(s); x = s[4]; y = s[5]; lc = [s[2], s[3]]; lq = null;
        break;
      }
      case 'S': {
        start();
        const c1 = lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y];
        const s = [c1[0], c1[1], ox + num(), oy + num(), ox + num(), oy + num()];
        cur.segs.push(s); x = s[4]; y = s[5]; lc = [s[2], s[3]]; lq = null;
        break;
      }
      case 'Q': {
        start();
        const qx = ox + num(), qy = oy + num(), nx = ox + num(), ny = oy + num();
        cur.segs.push(quadSeg(x, y, qx, qy, nx, ny)); x = nx; y = ny; lq = [qx, qy]; lc = null;
        break;
      }
      case 'T': {
        start();
        const q = lq ? [2 * x - lq[0], 2 * y - lq[1]] : [x, y], nx = ox + num(), ny = oy + num();
        cur.segs.push(quadSeg(x, y, q[0], q[1], nx, ny)); x = nx; y = ny; lq = q; lc = null;
        break;
      }
      case 'A': {
        start();
        const rx = num(), ry = num(), phi = num(), large = flag(), sweep = flag(), nx = ox + num(), ny = oy + num();
        cur.segs.push(...arcSegs(x, y, rx, ry, phi, large, sweep, nx, ny)); x = nx; y = ny; lc = lq = null;
        break;
      }
      default: i++;
    }
  }
  return subs;
}

export function transformSubs(subs, m) {
  return subs.map((s) => ({
    closed: s.closed,
    pts: [apply(m, s.pts[0][0], s.pts[0][1])],
    segs: s.segs.map((g) => [...apply(m, g[0], g[1]), ...apply(m, g[2], g[3]), ...apply(m, g[4], g[5])]),
  }));
}

// signed area (shoelace over the segment ends and handles: good enough for the orientation)
function subArea(s) {
  let a = 0, [px, py] = s.pts[0];
  for (const g of s.segs) for (const k of [0, 2, 4]) { a += px * g[k + 1] - g[k] * py; px = g[k]; py = g[k + 1]; }
  a += px * s.pts[0][1] - s.pts[0][0] * py;
  return a / 2;
}
function reverseSub(s) {
  const P = [s.pts[0], ...s.segs.map((g) => g.slice(4, 6))];
  const segs = [];
  for (let i = s.segs.length - 1; i >= 0; i--) { const g = s.segs[i], p = P[i]; segs.push([g[2], g[3], g[0], g[1], p[0], p[1]]); }
  return { closed: s.closed, pts: [P[P.length - 1].slice()], segs };
}
// is point (x, y) inside the closed sub-path (even-odd, on its polygon of ends and handles)?
function insideSub(s, x, y) {
  const P = [s.pts[0], ...s.segs.flatMap((g) => [g.slice(0, 2), g.slice(2, 4), g.slice(4, 6)])];
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// zibzo fills with the non-zero rule: an even-odd file's holes are turned to run against the outline around them
export function orientForEvenOdd(subs) {
  if (subs.length < 2) return subs;
  return subs.map((s, i) => {
    const [x, y] = s.segs.length ? s.segs[0].slice(4, 6).map((v, k) => (v + s.pts[0][k]) / 2) : s.pts[0];
    let depth = 0;
    subs.forEach((o, j) => { if (j !== i && insideSub(o, x, y)) depth++; });
    const ccw = subArea(s) > 0, want = depth % 2 === 0;
    return ccw === want ? s : reverseSub(s);
  });
}

// sub-paths -> a zibzo curve's nodes ({ nodes, parts? }); `closed` for all of them
export function subsToNodes(subs, closed) {
  const nodes = [], parts = [];
  for (const s of subs) {
    const P = [s.pts[0], ...s.segs.map((g) => g.slice(4, 6))];
    const n = P.map((p) => [p[0], p[1], p[0], p[1], p[0], p[1]]);
    s.segs.forEach((g, i) => { n[i][4] = g[0]; n[i][5] = g[1]; n[i + 1][2] = g[2]; n[i + 1][3] = g[3]; });
    if (closed && n.length > 1) {
      const a = n[0], b = n[n.length - 1];
      // the last point back on the first: one node (it keeps the incoming handle)
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) { a[2] = b[2]; a[3] = b[3]; n.pop(); }
    }
    if (n.length < 2) {
      if (!n.length) continue;
      n.push(n[0].slice()); // a lone point: a tiny dot
    }
    parts.push(n.length);
    for (const q of n) nodes.push(...q.map(r2));
  }
  return { nodes, parts: parts.length > 1 ? parts : undefined };
}

// ---- fonts that come in as outlines (PDF, SVG fonts)
// letters outside the scripts zibzo's text fonts cover (Latin, Greek, Cyrillic, punctuation and symbols)
export const FOREIGN = /[^\u0000-\u052f\u1e00-\u1fff\u2000-\u2bff\ufb00-\ufb06]/u;
// fonts whose glyphs are math: their text becomes outlines
export const MATH_FONT = /^(?:[A-Z]{6}\+)?(?:CMMI|CMSY|CMEX|CMBSY|CMMIB|MSAM|MSBM|EUFM|EUSM|EUEX|RSFS|STMARY|WASY|ESINT|LASY|LMMATH|LMMI|LMSY|LMEX|TXSY|TXEX|TXMI|PXSY|PXEX|PXMI|MTMI|MTSY|MTEX|STIXMath|STIXGeneral-?Italic|CambriaMath|Cambria-Math|LatinModernMath|XITSMath|TeXGyre\w*Math|Asana|Symbol|Mathematica|MT-?Extra|Euclid|NewCM\w*Math)/i;

// ---- colors
// The 148 CSS named colors.
const NAMED = {
  aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4', azure: '#f0ffff', beige: '#f5f5dc',
  bisque: '#ffe4c4', black: '#000000', blanchedalmond: '#ffebcd', blue: '#0000ff', blueviolet: '#8a2be2', brown: '#a52a2a',
  burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00', chocolate: '#d2691e', coral: '#ff7f50',
  cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c', cyan: '#00ffff', darkblue: '#00008b', darkcyan: '#008b8b',
  darkgoldenrod: '#b8860b', darkgray: '#a9a9a9', darkgreen: '#006400', darkgrey: '#a9a9a9', darkkhaki: '#bdb76b',
  darkmagenta: '#8b008b', darkolivegreen: '#556b2f', darkorange: '#ff8c00', darkorchid: '#9932cc', darkred: '#8b0000',
  darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b', darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f',
  darkturquoise: '#00ced1', darkviolet: '#9400d3', deeppink: '#ff1493', deepskyblue: '#00bfff', dimgray: '#696969',
  dimgrey: '#696969', dodgerblue: '#1e90ff', firebrick: '#b22222', floralwhite: '#fffaf0', forestgreen: '#228b22',
  fuchsia: '#ff00ff', gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700', goldenrod: '#daa520', gray: '#808080',
  grey: '#808080', green: '#008000', greenyellow: '#adff2f', honeydew: '#f0fff0', hotpink: '#ff69b4', indianred: '#cd5c5c',
  indigo: '#4b0082', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa', lavenderblush: '#fff0f5', lawngreen: '#7cfc00',
  lemonchiffon: '#fffacd', lightblue: '#add8e6', lightcoral: '#f08080', lightcyan: '#e0ffff', lightgoldenrodyellow: '#fafad2',
  lightgray: '#d3d3d3', lightgreen: '#90ee90', lightgrey: '#d3d3d3', lightpink: '#ffb6c1', lightsalmon: '#ffa07a',
  lightseagreen: '#20b2aa', lightskyblue: '#87cefa', lightslategray: '#778899', lightslategrey: '#778899',
  lightsteelblue: '#b0c4de', lightyellow: '#ffffe0', lime: '#00ff00', limegreen: '#32cd32', linen: '#faf0e6', magenta: '#ff00ff',
  maroon: '#800000', mediumaquamarine: '#66cdaa', mediumblue: '#0000cd', mediumorchid: '#ba55d3', mediumpurple: '#9370db',
  mediumseagreen: '#3cb371', mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a', mediumturquoise: '#48d1cc',
  mediumvioletred: '#c71585', midnightblue: '#191970', mintcream: '#f5fffa', mistyrose: '#ffe4e1', moccasin: '#ffe4b5',
  navajowhite: '#ffdead', navy: '#000080', oldlace: '#fdf5e6', olive: '#808000', olivedrab: '#6b8e23', orange: '#ffa500',
  orangered: '#ff4500', orchid: '#da70d6', palegoldenrod: '#eee8aa', palegreen: '#98fb98', paleturquoise: '#afeeee',
  palevioletred: '#db7093', papayawhip: '#ffefd5', peachpuff: '#ffdab9', peru: '#cd853f', pink: '#ffc0cb', plum: '#dda0dd',
  powderblue: '#b0e0e6', purple: '#800080', rebeccapurple: '#663399', red: '#ff0000', rosybrown: '#bc8f8f', royalblue: '#4169e1',
  saddlebrown: '#8b4513', salmon: '#fa8072', sandybrown: '#f4a460', seagreen: '#2e8b57', seashell: '#fff5ee', sienna: '#a0522d',
  silver: '#c0c0c0', skyblue: '#87ceeb', slateblue: '#6a5acd', slategray: '#708090', slategrey: '#708090', snow: '#fffafa',
  springgreen: '#00ff7f', steelblue: '#4682b4', tan: '#d2b48c', teal: '#008080', thistle: '#d8bfd8', tomato: '#ff6347',
  turquoise: '#40e0d0', violet: '#ee82ee', wheat: '#f5deb3', white: '#ffffff', whitesmoke: '#f5f5f5', yellow: '#ffff00',
  yellowgreen: '#9acd32',
};
const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
export const rgbHex = (r, g, b) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
// CSS color -> { c: '#rrggbb' | 'none', a: alpha } (null: not a color)
export function parseColor(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  if (s === 'none' || s === 'transparent') return { c: 'none', a: 1 };
  let m;
  if ((m = /^#([0-9a-f]{3,8})$/.exec(s))) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return { c: '#' + h.slice(0, 6), a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  if ((m = /^rgba?\(([^)]*)\)$/.exec(s))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (t) => (t.endsWith('%') ? (parseFloat(t) * 255) / 100 : parseFloat(t));
    const a = p[3] !== undefined ? (p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3])) : 1;
    return { c: rgbHex(ch(p[0]), ch(p[1]), ch(p[2])), a: Number.isFinite(a) ? a : 1 };
  }
  if ((m = /^hsla?\(([^)]*)\)$/.exec(s))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const h = ((parseFloat(p[0]) % 360) + 360) % 360, sat = parseFloat(p[1]) / 100, l = parseFloat(p[2]) / 100;
    const k = (n) => (n + h / 30) % 12, A = sat * Math.min(l, 1 - l);
    const f = (n) => l - A * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    const a = p[3] !== undefined ? parseFloat(p[3]) / (p[3].endsWith('%') ? 100 : 1) : 1;
    return { c: rgbHex(f(0) * 255, f(8) * 255, f(4) * 255), a };
  }
  if (Object.hasOwn(NAMED, s)) return { c: NAMED[s], a: 1 };
  return null;
}

// ---- line types: the dash pattern (px, butt ends unless `cap` says otherwise) -> zibzo's nearest
// line type plus its dash/gap factors (dl/dg; see dashArray in shared.js: zibzo's dashes have round ends)
export function dashFor(arr, sw, cap = 'butt') {
  if (!arr || !arr.length || !(sw > 0)) return {};
  let a = arr.map((v) => Math.max(0, +v || 0));
  if (a.length % 2) a = [...a, ...a];
  if (a.every((v) => v === 0)) return {};
  const capAdd = cap === 'round' || cap === 'square' ? sw : 0;
  // what is seen, in widths
  const seen = a.map((v, i) => (i % 2 ? Math.max(0.05, (v - capAdd) / sw) : (v + capAdd) / sw));
  let best = null;
  for (const [name, d] of Object.entries(DASHES)) {
    if (d.length !== seen.length) continue;
    // a dot (0) must meet a short dash; a dash a longer one
    let ok = true, dls = [], dgs = [];
    d.forEach((v, i) => {
      if (i % 2) dgs.push(seen[i] / Math.max(0.2, v - 1));
      else if (v === 0) { if (seen[i] > 1.6) ok = false; }
      else { if (seen[i] <= 1.3) ok = false; dls.push(seen[i] / (v + 1)); }
    });
    if (!ok) continue;
    const avg = (l) => (l.length ? l.reduce((s, v) => s + Math.log(v), 0) / l.length : 0);
    const dl = Math.exp(avg(dls)), dg = Math.exp(avg(dgs));
    const cost = Math.abs(Math.log(dl)) + Math.abs(Math.log(dg)) + (dl < 0.2 || dl > 5 ? 10 : 0) + (dg < 0.2 || dg > 5 ? 10 : 0);
    if (!best || cost < best.cost) best = { cost, name, dl, dg };
  }
  if (!best) return { dash: a.length > 2 ? 'dashdot' : 'dash' };
  const out = { dash: best.name };
  const clamp = (v) => Math.round(Math.min(5, Math.max(0.2, v)) * 100) / 100;
  if (Math.abs(best.dl - 1) > 0.05 && DASHES[best.name].some((v, i) => !(i % 2) && v > 0)) out.dl = clamp(best.dl);
  if (Math.abs(best.dg - 1) > 0.05) out.dg = clamp(best.dg);
  return out;
}

// ---- fonts: a family name (CSS list, PostScript or PDF font name) -> zibzo font + bold/italic
export function fontFor(name, weight, style) {
  const s = String(name || '').toLowerCase().replace(/^[a-z]{6}\+/, '');
  let font = 'sans';
  if (/symbol|cmsy|cmmi|msam|msbm|cmex/.test(s)) font = /symbol/.test(s) ? 'symbol' : 'lmodern';
  else if (/dingbat/.test(s)) font = 'dingbats';
  else if (/palatino|pagella|palladio|pplr|pplb|ppli/.test(s)) font = 'palatino';
  else if (/bookman|bonum|pbkl|pbkd/.test(s)) font = 'bookman';
  else if (/schoolbook|schola|century|pncr|pncb|pnci/.test(s)) font = 'schoolbook';
  else if (/avant|adventor|pagk|pagd/.test(s)) font = 'avantgarde';
  else if (/chancery|chorus|pzcmi/.test(s)) font = 'chancery';
  else if (/courier|mono|typewriter|consol|menlo|^cmtt|^cmvtt|nimbusmon|lmtt|^ectt|^tctt/.test(s)) font = 'mono';
  else if (/^cmss|^lmss|lmsans|^ecss|^sfss/.test(s)) font = 'sans'; // (TeX's sans serif)
  else if (/latin ?modern|lmroman|lmr|^cm[a-z]*\d|computer modern|^sfrm|^ec[a-z]{2}\d/.test(s)) font = 'lmodern';
  else if (/times|serif|roman|georgia|garamond|minion|cambria|nimbusrom|termes|ptmr|utopia|charter|libertine/.test(s) && !/sans/.test(s)) font = 'serif';
  const bold = /bold|black|heavy|semibold|demi|cmbx|bx\d|-b$|,b$|ptmb|phvb/.test(s) || (weight != null && (/bold|bolder/.test(String(weight)) || +weight >= 600));
  const italic = /italic|oblique|cmti|cmsl|cmmi|-i$|-it$|ptmri|phvro/.test(s) || /italic|oblique/.test(String(style || ''));
  const o = { font };
  if (bold && FONTS[font].faces > 1) o.bold = true;
  if (italic && FONTS[font].faces > 1) o.italic = true;
  return o;
}

// ---- objects
let seq = 0;
export const newId = (p = 'i') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// a gradient (in drawing coordinates) as zibzo fill props, for an object with local box `b` and rotation `rot`
export function gradProps(grad, b, rot) {
  if (!grad || !grad.stops?.length) return {};
  const c0 = grad.stops[0].c, c1 = grad.stops[grad.stops.length - 1].c;
  if (c0 === c1 || grad.stops.length === 1) return { fill: c0 };
  const c = boxCenter(b);
  const local = (p) => { const q = rotatePoint({ x: p[0], y: p[1] }, c, -(rot || 0)); return [b.w ? (q.x - b.x) / b.w : 0.5, b.h ? (q.y - b.y) / b.h : 0.5]; };
  const ok = (v) => Math.max(-50, Math.min(50, r4(v)));
  // zibzo gradients have two colors: take them where the object begins and ends along the gradient, so a big
  // shading seen through a small shape (TikZ's ball) keeps the colors that show
  const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => { const q = rotatePoint({ x, y }, c, rot || 0); return [q.x, q.y]; });
  if (grad.kind === 'radial') {
    // (to the middles of the sides: exact for a circle, and a rectangle's corners just keep the last color)
    const mids = corners.map((q, i) => { const n = corners[[1, 3, 0, 2][i]]; return [(q[0] + n[0]) / 2, (q[1] + n[1]) / 2]; });
    const t1 = grad.r > 0 ? Math.min(1, Math.max(...mids.map((q) => Math.hypot(q[0] - grad.c[0], q[1] - grad.c[1]))) / grad.r) : 1;
    const p = local(grad.c), e = local([grad.c[0] + grad.r * t1, grad.c[1]]);
    return { fill: c0, fill2: t1 < 0.98 ? stopColor(grad.stops, t1) : c1, grad: 'radial', gpts: [p[0], p[1], e[0], e[1]].map(ok) };
  }
  const dx = grad.p2[0] - grad.p1[0], dy = grad.p2[1] - grad.p1[1], L2 = dx * dx + dy * dy;
  const ts = L2 > 0 ? corners.map((q) => ((q[0] - grad.p1[0]) * dx + (q[1] - grad.p1[1]) * dy) / L2) : [0, 1];
  const t0 = Math.max(0, Math.min(...ts)), t1 = Math.min(1, Math.max(...ts));
  if (!(t1 > t0)) return { fill: stopColor(grad.stops, Math.max(0, Math.min(1, t0))) };
  const p = local([grad.p1[0] + dx * t0, grad.p1[1] + dy * t0]), q = local([grad.p1[0] + dx * t1, grad.p1[1] + dy * t1]);
  return { fill: t0 > 0.02 ? stopColor(grad.stops, t0) : c0, fill2: t1 < 0.98 ? stopColor(grad.stops, t1) : c1, grad: 'linear', gpts: [p[0], p[1], q[0], q[1]].map(ok) };
}
// the color of a gradient at t (0..1) between its stops ('#rrggbb' colors)
function stopColor(stops, t) {
  if (stops.some((s) => !Number.isFinite(s.o))) stops = stops.map((s, i) => ({ ...s, o: stops.length > 1 ? i / (stops.length - 1) : 0 }));
  let i = 0;
  while (i < stops.length - 1 && stops[i + 1].o < t) i++;
  const a = stops[i], z = stops[Math.min(i + 1, stops.length - 1)];
  if (!z || z === a || !(z.o > a.o)) return a.c;
  const u = Math.max(0, Math.min(1, (t - a.o) / (z.o - a.o))), A = parseInt(a.c.slice(1), 16), Z = parseInt(z.c.slice(1), 16);
  const ch = (k) => Math.round(((A >> k) & 255) * (1 - u) + ((Z >> k) & 255) * u);
  return '#' + ((1 << 24) + (ch(16) << 16) + (ch(8) << 8) + ch(0)).toString(16).slice(1);
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
// the paint part of a zibzo object
function paintProps(p, closed) {
  const o = {};
  const stroke = p.stroke && p.stroke !== 'none' && p.sw > 0 ? p.stroke : 'none';
  o.stroke = stroke;
  o.sw = Math.max(0.1, Math.min(500, r2(p.sw > 0 ? p.sw : 1)));
  o.fill = closed && p.fill && p.fill !== 'none' ? p.fill : 'none';
  if (stroke !== 'none' && p.dash) Object.assign(o, dashFor(p.dash, o.sw, p.cap));
  if (!o.dash) o.dash = 'solid';
  const op = p.op == null ? 1 : clamp01(p.op);
  o.op = Math.max(0.02, r2(op));
  if (p.so != null && p.so < 1) o.so = r2(clamp01(p.so));
  if (p.fa != null && p.fa < 1 && o.fill !== 'none') o.fa = r2(clamp01(p.fa));
  if (closed && p.hatch) Object.assign(o, p.hatch);
  return o;
}

// the box of sub-paths (all their points, handles included: a little larger than the curve at most)
export function subsBox(subs) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const sb of subs) {
    for (const p of [sb.pts[0], ...sb.segs]) for (let k = 0; k + 1 < p.length; k += 2) { x1 = Math.min(x1, p[k]); y1 = Math.min(y1, p[k + 1]); x2 = Math.max(x2, p[k]); y2 = Math.max(y2, p[k + 1]); }
  }
  return [x1, y1, x2, y2];
}

// ---- clipping to a box or a convex polygon (zibzo has no clip paths: a plot's lines, cut at its frame, are cut here for good)
// a sub-path as points (curves in short straight pieces)
function flatten(sb) {
  const out = [sb.pts[0].slice()];
  let [px, py] = sb.pts[0];
  for (const q of sb.segs) {
    const straight = Math.abs((q[0] - px) * (q[5] - py) - (q[1] - py) * (q[4] - px)) < 1e-6 && Math.abs((q[2] - px) * (q[5] - py) - (q[3] - py) * (q[4] - px)) < 1e-6;
    const n = straight ? 1 : 16;
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push(straight ? [q[4], q[5]] : [u * u * u * px + 3 * u * u * t * q[0] + 3 * u * t * t * q[2] + t * t * t * q[4], u * u * u * py + 3 * u * u * t * q[1] + 3 * u * t * t * q[3] + t * t * t * q[5]]);
    }
    [px, py] = [q[4], q[5]];
  }
  if (sb.closed && (out[0][0] !== px || out[0][1] !== py)) out.push(out[0].slice());
  return out;
}
const polySub = (pts, closed) => { const s = newSub(...pts[0]); for (let i = 1; i < pts.length; i++) s.segs.push(lineSeg(...pts[i - 1], ...pts[i])); if (closed) s.closed = true; return s; };
// A clip region: a box [x1, y1, x2, y2], optionally with box.poly = a convex polygon inside it (a slanted face of a
// TikZ cube, a parallelogram from a PDF), counterclockwise or clockwise.
const ccw = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a > 0; };
// side of the polygon's edge i that is inside: > 0
const edgeSide = (P, i, s, p) => { const a = P[i], b = P[(i + 1) % P.length]; return s * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])); };
function polyEdges(P) {
  const s = ccw(P) ? 1 : -1;
  return P.map((_, i) => [(p) => edgeSide(P, i, s, p) >= 0, (a, b) => { const da = edgeSide(P, i, s, a), db = edgeSide(P, i, s, b), t = da / (da - db); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }]);
}
// is the point inside the clip region?
export function inClip(p, box, eps = 0.01) {
  if (p[0] < box[0] - eps || p[0] > box[2] + eps || p[1] < box[1] - eps || p[1] > box[3] + eps) return false;
  if (!box.poly) return true;
  const P = box.poly, s = ccw(P) ? 1 : -1;
  return P.every((_, i) => edgeSide(P, i, s, p) / Math.hypot(P[(i + 1) % P.length][0] - P[i][0], P[(i + 1) % P.length][1] - P[i][1]) >= -eps);
}
// a convex polygon as a clip region (its box + the polygon)
export function polyClip(P) {
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  box.poly = P;
  return box;
}
// the outline of a clip region
const clipPoly = (box) => box.poly || [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
// two clip regions together: what both show (null = no clip)
export function meetClips(a, b) {
  if (!a) return b;
  if (!b) return a;
  const box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  if (!a.poly && !b.poly) return box;
  const P = clipArea(clipPoly(a), b);
  if (!P) return [box[0], box[1], box[0], box[1]]; // (nothing shows)
  return polyClip(P);
}
// is the sub-path list a convex polygon of straight sides? its points, or null
export function convexPolygon(subs) {
  subs = subs.filter((sb) => sb.segs.length); // (dvisvgm ends its clip paths with a lone moveto)
  if (subs.length !== 1) return null;
  const sb = subs[0], P = [sb.pts[0].slice()];
  for (const q of sb.segs) {
    const a = P[P.length - 1];
    // a straight piece has its handles on the line
    const off = (x, y) => Math.abs((q[4] - a[0]) * (y - a[1]) - (q[5] - a[1]) * (x - a[0])) > 1e-3 * (1 + Math.hypot(q[4] - a[0], q[5] - a[1]));
    if (off(q[0], q[1]) || off(q[2], q[3])) return null;
    if (Math.hypot(q[4] - a[0], q[5] - a[1]) > 1e-6) P.push([q[4], q[5]]);
  }
  if (P.length > 1 && Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) < 1e-6) P.pop();
  if (P.length < 3) return null;
  let sign = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], c = P[(i + 2) % P.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    if (sign && Math.sign(z) !== sign) return null;
    sign = Math.sign(z);
  }
  return sign ? P : null;
}
// an area cut to the clip region (Sutherland-Hodgman, one edge at a time)
function clipArea(pts, box) {
  const [x1, y1, x2, y2] = box;
  const edges = box.poly ? polyEdges(box.poly) : [[(p) => p[0] >= x1, (a, b) => [x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0])]],
    [(p) => p[0] <= x2, (a, b) => [x2, a[1] + (b[1] - a[1]) * (x2 - a[0]) / (b[0] - a[0])]],
    [(p) => p[1] >= y1, (a, b) => [a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1]],
    [(p) => p[1] <= y2, (a, b) => [a[0] + (b[0] - a[0]) * (y2 - a[1]) / (b[1] - a[1]), y2]]];
  let poly = pts;
  for (const [inside, cross] of edges) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (inside(b)) { if (!inside(a)) out.push(cross(a, b)); out.push(b); } else if (inside(a)) out.push(cross(a, b));
    }
    poly = out;
    if (poly.length < 3) return null;
  }
  return poly;
}
// a line cut to the clip region (Liang-Barsky / Cyrus-Beck on each piece): the runs inside
function clipLine(pts, box) {
  const [x1, y1, x2, y2] = box;
  const runs = [];
  if (box.poly) {
    const P = box.poly, s = ccw(P) ? 1 : -1;
    let run = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      let t0 = 0, t1 = 1, ok = true;
      for (let e = 0; e < P.length && ok; e++) {
        const da = edgeSide(P, e, s, a), db = edgeSide(P, e, s, b);
        if (da < 0 && db < 0) ok = false;
        else if (da < 0) t0 = Math.max(t0, da / (da - db));
        else if (db < 0) t1 = Math.min(t1, da / (da - db));
      }
      if (!ok || t0 >= t1) { run = null; continue; }
      const A = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0], B = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      if (!run || t0 > 0) { run = [A]; runs.push(run); }
      run.push(B);
      if (t1 < 1) run = null;
    }
    return runs.filter((r) => r.length > 1);
  }
  let run = null;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, ax - x1], [dx, x2 - ax], [-dy, ay - y1], [dy, y2 - ay]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { run = null; continue; }
    const A = [ax + dx * t0, ay + dy * t0], B = [ax + dx * t1, ay + dy * t1];
    if (!run || t0 > 0) { run = [A]; runs.push(run); }
    run.push(B);
    if (t1 < 1) run = null;
  }
  return runs.filter((r) => r.length > 1);
}
// zibzo objects for a shape seen only inside `box` (null = no clip): left whole when inside, dropped when outside,
// cut otherwise (the area and its line apart, so the line doesn't follow the cut)
export function clippedShapes(subs, paint, base, box) {
  if (!box) return shapeObjects(subs, paint, base);
  // a fill alone (a TikZ or PDF shading) over a region that holds the whole clip shape: the clip shape with that fill
  const fillOnly = (paint.fill && paint.fill !== 'none' || !!paint.grad || !!paint.hatch) && !(paint.stroke && paint.stroke !== 'none' && paint.sw > 0);
  if (box.subs && fillOnly) {
    const P = convexPolygon(subs) || convexPolygon(subs.filter((sb) => sb.segs.length).map((sb) => polySub(flatten(sb).slice(0, -1), true)));
    if (P && box.subs.every((sb) => flatten(sb).every((p) => inClip(p, polyClip(P))))) return shapeObjects(box.subs.filter((sb) => sb.segs.length), { ...paint, heads: null }, base);
  }
  const b = subsBox(subs), pad = paint.stroke && paint.stroke !== 'none' ? (paint.sw || 0) / 2 : 0;
  if (b[0] - pad > box[2] || b[2] + pad < box[0] || b[1] - pad > box[3] || b[3] + pad < box[1]) return [];
  if (b[0] >= box[0] - 0.01 && b[2] <= box[2] + 0.01 && b[1] >= box[1] - 0.01 && b[3] <= box[3] + 0.01 &&
    (!box.poly || subs.every((sb) => flatten(sb).every((p) => inClip(p, box))))) return shapeObjects(subs, paint, base);
  if (box[2] <= box[0] || box[3] <= box[1]) return [];
  const hasFill = paint.fill && paint.fill !== 'none' || !!paint.grad || !!paint.hatch, hasStroke = paint.stroke && paint.stroke !== 'none' && paint.sw > 0;
  const out = [];
  if (hasFill) {
    const area = subs.map((sb) => clipArea(flatten({ ...sb, closed: true }).slice(0, -1), box)).filter(Boolean).map((p) => polySub(p, true));
    if (area.length) out.push(...shapeObjects(area, { ...paint, stroke: 'none', heads: null }, base));
  }
  if (hasStroke) {
    const lines = subs.flatMap((sb) => clipLine(flatten(sb), box).map((r) => polySub(r, false)));
    if (lines.length) out.push(...shapeObjects(lines, { ...paint, fill: 'none', grad: null, hatch: null, heads: null }, base));
  }
  return out;
}

// one shape (sub-paths + paint) -> zibzo objects (rect, ellipse, line or curve). `base` = shared props (group, z...)
export function shapeObjects(subs, paint, base) {
  // (a lone point, or a piece that never leaves its start, draws nothing)
  subs = subs.filter((s) => s.segs.some((g) => g.some((v, k) => Math.abs(v - s.pts[0][k % 2]) > 1e-6)));
  if (!subs.length) return [];
  const hasFill = paint.fill && paint.fill !== 'none' || !!paint.grad || !!paint.hatch;
  const hasStroke = paint.stroke && paint.stroke !== 'none' && paint.sw > 0;
  if (!hasFill && !hasStroke) return [];
  const out = [];
  // a filled shape fills its open pieces as if closed; with only a stroke, open and closed pieces part ways
  const groups = hasFill ? [{ subs, closed: true, fillOpen: subs.some((s) => !s.closed) }] : [
    { subs: subs.filter((s) => s.closed), closed: true },
    { subs: subs.filter((s) => !s.closed), closed: false },
  ].filter((g) => g.subs.length);
  for (const g of groups) {
    let list = g.subs;
    // a filled shape with open pieces and a stroke: the outline would show the closing edges; keep the stroke on a
    // separate open curve
    let p = paint;
    if (g.fillOpen && hasStroke) {
      out.push(...shapeObjects(list.filter((s) => !s.closed), { ...paint, fill: 'none', grad: null, hatch: null }, base));
      p = { ...paint, stroke: 'none' };
      list = list.map((s) => ({ ...s, closed: true }));
    }
    if (p.rule === 'evenodd' && g.closed) list = orientForEvenOdd(list);
    out.push(...oneShape(list, p, g.closed, base));
  }
  return out;
}

function oneShape(subs, p, closed, base) {
  const simple = subs.length === 1 ? subs[0] : null;
  // a lone straight segment: a line (arrow heads go on it)
  if (simple && !closed && simple.segs.length === 1 && isLineSeg(simple.pts[0][0], simple.pts[0][1], simple.segs[0])) {
    const [x1, y1] = simple.pts[0], [x2, y2] = simple.segs[0].slice(4, 6);
    const o = { ...base, type: 'line', x1: r2(x1), y1: r2(y1), x2: r2(x2), y2: r2(y2), ...paintProps({ ...p, fill: 'none' }, false) };
    if (p.heads) { if (p.heads[0]) o.h1 = p.heads[0]; if (p.heads[1]) o.h2 = p.heads[1]; const hs = headScale(p, o.sw); if (hs) o.hs = hs; }
    return [o];
  }
  if (simple && closed) {
    const r = asRect(simple) || asEllipse(simple);
    if (r) {
      const o = { ...base, ...r, ...paintProps(p, true) };
      if (p.grad) Object.assign(o, gradProps(p.grad, localBox(o), o.rot));
      return [o];
    }
  }
  const { nodes, parts } = subsToNodes(subs, closed);
  if (nodes.length < 12) return [];
  const o = { ...base, type: 'bezier', nodes, closed, ...(parts ? { parts } : {}), ...bezBox(nodes, closed, parts), ...paintProps(p, closed) };
  for (const k of ['x', 'y', 'w', 'h']) o[k] = r2(o[k]);
  if (p.grad && closed) Object.assign(o, gradProps(p.grad, localBox(o), 0));
  const out = [o];
  // zibzo curves have no arrow heads: a short line along each end's last piece carries them
  if (p.heads && !closed && simple) out.push(...endHeads(simple, p, base));
  return out;
}
// zibzo's head size is 1 for max(12, 4 widths): a file's own head length (px) as that factor
function headScale(p, sw) {
  if (!(p.headLen > 0)) return 0;
  const k = p.headLen / Math.max(12, Math.max(0.1, sw) * 4);
  return Math.abs(k - 1) < 0.05 ? 0 : Math.round(Math.min(5, Math.max(0.2, k)) * 100) / 100;
}
function endHeads(s, p, base) {
  const out = [], P0 = s.pts[0], g0 = s.segs[0], gl = s.segs[s.segs.length - 1];
  const before = s.segs.length > 1 ? s.segs[s.segs.length - 2].slice(4, 6) : P0;
  const sw = Math.max(0.1, p.sw || 1), hl = p.headLen > 0 ? p.headLen : Math.max(12, sw * 4), L = hl * 1.12, hs = headScale(p, sw);
  const tip = (end, ref) => { // a stub of length L ending at `end`, pointing away from `ref`
    const dx = end[0] - ref[0], dy = end[1] - ref[1], n = Math.hypot(dx, dy) || 1;
    return [end[0] - (dx / n) * L, end[1] - (dy / n) * L];
  };
  const pick = (a, b) => (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6 ? a : null);
  const stroke = { ...paintProps({ ...p, fill: 'none', dash: null }, false), ...(hs ? { hs } : {}) };
  if (p.heads[0]) {
    const ref = pick(g0.slice(0, 2), P0) || pick(g0.slice(2, 4), P0) || g0.slice(4, 6), a = tip(P0, ref);
    out.push({ ...base, type: 'line', x1: r2(a[0]), y1: r2(a[1]), x2: r2(P0[0]), y2: r2(P0[1]), ...stroke, h2: p.heads[0] });
  }
  if (p.heads[1]) {
    const E = gl.slice(4, 6), ref = pick(gl.slice(2, 4), E) || pick(gl.slice(0, 2), E) || before, a = tip(E, ref);
    out.push({ ...base, type: 'line', x1: r2(a[0]), y1: r2(a[1]), x2: r2(E[0]), y2: r2(E[1]), ...stroke, h2: p.heads[1] });
  }
  return out;
}

// four straight sides at right angles -> a rectangle (with its rotation)
function asRect(s) {
  let P = [s.pts[0], ...s.segs.map((g) => g.slice(4, 6))];
  if (P.length === 5 && Math.hypot(P[4][0] - P[0][0], P[4][1] - P[0][1]) < 1e-6) P = P.slice(0, 4);
  if (P.length !== 4 || s.segs.length < 3) return null;
  for (let i = 0; i < s.segs.length; i++) { const a = i ? s.segs[i - 1].slice(4, 6) : s.pts[0]; if (!isLineSeg(a[0], a[1], s.segs[i])) return null; }
  const v = (i) => [P[(i + 1) % 4][0] - P[i][0], P[(i + 1) % 4][1] - P[i][1]];
  const L = [0, 1, 2, 3].map((i) => Math.hypot(...v(i)));
  if (L.some((l) => l < 1e-6)) return null;
  for (let i = 0; i < 4; i++) { const a = v(i), b = v((i + 1) % 4); if (Math.abs(a[0] * b[0] + a[1] * b[1]) / (L[i] * L[(i + 1) % 4]) > 1e-3) return null; }
  if (Math.abs(L[0] - L[2]) > 1e-3 * L[0] || Math.abs(L[1] - L[3]) > 1e-3 * L[1]) return null;
  let rot = (Math.atan2(v(0)[1], v(0)[0]) * 180) / Math.PI, w = L[0], h = L[1];
  // keep the angle small: a quarter turn swaps width and height
  while (rot > 45) { rot -= 90; [w, h] = [h, w]; }
  while (rot <= -45) { rot += 90; [w, h] = [h, w]; }
  const cx = (P[0][0] + P[2][0]) / 2, cy = (P[0][1] + P[2][1]) / 2;
  const o = { type: 'rect', x: r2(cx - w / 2), y: r2(cy - h / 2), w: r2(w), h: r2(h) };
  if (Math.abs(rot) > 0.01) o.rot = r2(rot);
  return o;
}
// four quarter arcs of an ellipse (as drawn by every program: handles at 0.5523 of the radius) -> an ellipse
function asEllipse(s) {
  if (s.segs.length !== 4) return null;
  const P = [s.pts[0], ...s.segs.map((g) => g.slice(4, 6))];
  if (Math.hypot(P[4][0] - P[0][0], P[4][1] - P[0][1]) > 1e-3) return null;
  const cx = (P[0][0] + P[2][0]) / 2, cy = (P[0][1] + P[2][1]) / 2;
  if (Math.hypot((P[1][0] + P[3][0]) / 2 - cx, (P[1][1] + P[3][1]) / 2 - cy) > 1e-2) return null;
  const a = [P[0][0] - cx, P[0][1] - cy], b = [P[1][0] - cx, P[1][1] - cy];
  const ra = Math.hypot(...a), rb = Math.hypot(...b);
  if (ra < 1e-6 || rb < 1e-6 || Math.abs(a[0] * b[0] + a[1] * b[1]) / (ra * rb) > 1e-3) return null;
  // the middle of each quarter must sit on the ellipse
  for (let i = 0; i < 4; i++) {
    const g = s.segs[i], p0 = P[i];
    const mx = 0.125 * (p0[0] + 3 * g[0] + 3 * g[2] + g[4]), my = 0.125 * (p0[1] + 3 * g[1] + 3 * g[3] + g[5]);
    const u = [mx - cx, my - cy], ca = (u[0] * a[0] + u[1] * a[1]) / (ra * ra), cb = (u[0] * b[0] + u[1] * b[1]) / (rb * rb);
    if (Math.abs(ca * ca + cb * cb - 1) > 0.01) return null;
  }
  let rot = (Math.atan2(a[1], a[0]) * 180) / Math.PI, w = 2 * ra, h = 2 * rb;
  while (rot > 45) { rot -= 90; [w, h] = [h, w]; }
  while (rot <= -45) { rot += 90; [w, h] = [h, w]; }
  const o = { type: 'ellipse', x: r2(cx - w / 2), y: r2(cy - h / 2), w: r2(w), h: r2(h) };
  if (Math.abs(rot) > 0.01) o.rot = r2(rot);
  return o;
}

// a text: its baseline start (drawing coordinates), angle and size -> a zibzo text object (top-left corner, rotated
// about its box's middle, the way the editor draws it)
export function textObject(str, at, rot, size, props, base, anchor = 'start') {
  const o = { ...base, type: 'text', x: 0, y: 0, size: Math.max(1, Math.min(5000, r2(size))), text: String(str).slice(0, 5000), ...props };
  if (!o.text.trim()) return null;
  const b = localBox(o); // at x = y = 0
  // the point on the baseline that `at` names, inside the box (before rotation)
  const ax = anchor === 'middle' ? b.w / 2 : anchor === 'end' ? b.w : 0;
  const d = { x: ax - b.w / 2, y: 0.92 * o.size - (b.y + b.h / 2) };
  const a = ((rot || 0) * Math.PI) / 180, R = { x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) };
  const c = { x: at[0] - R.x, y: at[1] - R.y };
  o.x = r2(c.x - b.w / 2 - b.x);
  o.y = r2(c.y - b.h / 2 - b.y);
  if (Math.abs(rot || 0) > 0.01) o.rot = r2(((((rot + 180) % 360) + 360) % 360) - 180);
  return o;
}

// the finished import: valid objects only, in z order, with the file's groups; all in one group when there are several
export function finish(objs, { wrap = true } = {}) {
  const out = [];
  let z = 1;
  for (const o of objs) {
    const c = cleanObject({ id: newId(), layer: LAYER, ...o, z: z });
    if (c) { out.push(c); z++; }
  }
  if (wrap && out.length > 1) {
    const g = newId('g');
    for (const o of out) {
      const parts = o.group ? o.group.split('/') : [];
      if (parts.length >= 15) continue;
      o.group = [g, ...parts].join('/');
      o.grot = 0;
      if (parts.length) o.grots = parts.map(() => 0);
    }
  }
  return out;
}
