// import/fig.js — an xfig drawing (.fig, formats 3.2 and older) as editable zibzo objects.
//
// Polylines, boxes, rounded boxes, polygons, ellipses and circles, arcs (open and pie wedges), splines
// (approximated, interpolated and X-splines), texts and compound objects (-> groups). Colors (the 32
// standard ones and the file's own), fills (shades, tints and patterns -> zibzo hatchings), line styles
// (-> zibzo line types), arrow heads, depth (-> zibzo levels, and the order inside each). Pictures (linked image files) are left out.
// Coordinates: the file's resolution (usually 1200 per inch) -> 96 px per inch, as zibzo's exports.

import { ellipseArc, fontFor, lineSeg, newId, newSub, rgbHex, shapeObjects, textObject } from './common.js';

const STD = ['#000000', '#0000ff', '#00ff00', '#00ffff', '#ff0000', '#ff00ff', '#ffff00', '#ffffff',
  '#000090', '#0000b0', '#0000d0', '#87ceff', '#009000', '#00b000', '#00d000', '#009090', '#00b0b0', '#00d0d0',
  '#900000', '#b00000', '#d00000', '#900090', '#b000b0', '#d000d0', '#803000', '#a04000', '#c06000',
  '#ff8080', '#ffa0a0', '#ffc0c0', '#ffe0e0', '#ffd700'];

// PostScript fonts of xfig, by number (font_flags bit 2 set)
const PS_FONTS = ['Times-Roman', 'Times-Italic', 'Times-Bold', 'Times-BoldItalic', 'AvantGarde-Book', 'AvantGarde-BookOblique',
  'AvantGarde-Demi', 'AvantGarde-DemiOblique', 'Bookman-Light', 'Bookman-LightItalic', 'Bookman-Demi', 'Bookman-DemiItalic',
  'Courier', 'Courier-Oblique', 'Courier-Bold', 'Courier-BoldOblique', 'Helvetica', 'Helvetica-Oblique', 'Helvetica-Bold',
  'Helvetica-BoldOblique', 'Helvetica-Narrow', 'Helvetica-Narrow-Oblique', 'Helvetica-Narrow-Bold', 'Helvetica-Narrow-BoldOblique',
  'NewCenturySchlbk-Roman', 'NewCenturySchlbk-Italic', 'NewCenturySchlbk-Bold', 'NewCenturySchlbk-BoldItalic',
  'Palatino-Roman', 'Palatino-Italic', 'Palatino-Bold', 'Palatino-BoldItalic', 'Symbol', 'ZapfChancery-MediumItalic', 'ZapfDingbats'];
// LaTeX fonts (bit 2 clear): default, roman, bold, italic, sans serif, typewriter
const TEX_FONTS = [{ font: 'lmodern' }, { font: 'lmodern' }, { font: 'lmodern', bold: true }, { font: 'lmodern', italic: true }, { font: 'sans' }, { font: 'mono' }];

// xfig patterns 41-62 -> the nearest zibzo hatching. 41-46: 30° and 45° diagonals and crosshatch; 47/48 bricks;
// 49/50 lines; 51 grid; 52-55 shingles; 56/57 fish scales; 58 circles; 59 hexagons; 60 octagons; 61/62 tire treads
const PATTERNS = {
  41: 'diag2', 42: 'diag1', 43: 'cross', 44: 'diag2', 45: 'diag1', 46: 'cross', 47: 'grid', 48: 'grid', 49: 'horiz', 50: 'vert',
  51: 'grid', 52: 'diag1', 53: 'diag2', 54: 'diag1', 55: 'diag2', 56: 'checker', 57: 'checker', 58: 'dots', 59: 'grid', 60: 'grid',
  61: 'zig', 62: 'zig',
};
// arrow types -> zibzo heads
// at most this many zibzo levels from one file's depths (zibzo allows 40 in all)
const MAX_FIG_LEVELS = 24;
const HEADS = ['open', 'tri', 'tri', 'tri', 'dot', 'dot', 'diamond', 'diamond', 'bar', 'bar', 'bar', 'bar', 'tri', 'tri', 'open'];

export function importFig(text) {
  const src = String(text).replace(/\r\n?/g, '\n');
  if (!/^#FIG\s/.test(src)) throw new Error('not an xfig file');
  const ver = parseFloat(/^#FIG\s+([\d.]+)/.exec(src)?.[1] || '3.2');
  const lines = src.split('\n');
  let li = 1;
  const notes = new Set();
  // header lines (comments start with #)
  const nextLine = () => { while (li < lines.length && (/^\s*#/.test(lines[li]) || !lines[li].trim())) li++; return li < lines.length ? lines[li++] : null; };
  const head = [];
  const nHead = ver >= 3.2 ? 8 : ver >= 3 ? 3 : 1;
  for (let i = 0; i < nHead; i++) head.push(nextLine() || '');
  const resLine = ver >= 3 ? head[nHead - 1] : head[0];
  const res = parseFloat(resLine) || 1200;
  const mag = ver >= 3.2 ? (parseFloat(head[3]) || 100) / 100 : 1;
  const K = (96 / res) * mag; // file units -> px
  const LW = (96 / 80) * mag; // line thickness unit (1/80") -> px

  // numbers read across lines; texts read to their \001
  let toks = [], ti = 0;
  const more = () => { while (ti >= toks.length) { const l = nextLine(); if (l === null) return false; toks = l.trim().split(/\s+/); ti = 0; } return true; };
  const num = () => (more() ? +toks[ti++] : NaN);
  const restOfLine = () => { const r = toks.slice(ti).join(' '); ti = toks.length; return r; };

  const colors = STD.slice();
  const colorOf = (c) => (c >= 0 && colors[c] ? colors[c] : '#000000');
  // the area fill: { fill, hatch? } (null = not filled)
  const fillOf = (fillColor, area, penColor) => {
    if (area < 0) return null;
    const base = fillColor < 0 ? 0 : fillColor;
    const c = colorOf(base);
    const rgb = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const mix = (to, t) => rgbHex(...rgb.map((v, i) => v + (to[i] - v) * t));
    if (area <= 20) {
      if (base === 0) return { fill: rgbHex(...[0, 0, 0].map(() => 255 * (1 - area / 20))) }; // black: white (0) to black (20)
      if (base === 7) return { fill: rgbHex(...[0, 0, 0].map(() => 255 * (area / 20))) }; // white: black (0) to white (20)
      return { fill: mix([0, 0, 0], 1 - area / 20) }; // shades: black (0) to the full color (20)
    }
    if (area <= 40) return { fill: mix([255, 255, 255], (area - 20) / 20) }; // tints: the color (20) to white (40)
    const h = PATTERNS[area];
    if (!h) return { fill: c };
    return { fill: c, hatch: { hatch: h, hcol: colorOf(penColor), hgap: Math.round(10 * mag) } };
  };
  const dashOf = (style, val) => {
    const v = Math.max(0.5, val || 4) * LW;
    switch (style) {
      case 1: return [v, v];
      case 2: return [0, v];
      case 3: return [v, v / 2, 0, v / 2];
      case 4: case 5: return [v, v / 3, 0, v / 3, 0, v / 3];
      default: return null;
    }
  };
  const capOf = (c) => ['butt', 'round', 'square'][c] || 'butt';
  const paintOf = (o) => {
    const p = { op: 1, rule: 'evenodd', cap: o.cap ?? 'butt' };
    if (o.thickness > 0 && o.pen >= -1) { p.stroke = colorOf(o.pen); p.sw = o.thickness * LW; p.dash = dashOf(o.style, o.styleVal); }
    else p.stroke = 'none';
    const f = fillOf(o.fillColor, o.area, o.pen);
    if (f) { p.fill = f.fill; if (f.hatch) p.hatch = f.hatch; } else p.fill = 'none';
    return p;
  };
  const arrowLine = () => { const t = num(); num(); num(); num(); const h = num(); return [HEADS[t] || 'tri', h * K]; };

  const items = []; // { depth, objs }
  const groupStack = [];
  const base = () => (groupStack.length ? { group: groupStack.slice(-15).join('/'), grot: 0, ...(groupStack.length > 1 ? { grots: groupStack.slice(-15).slice(1).map(() => 0) } : {}) } : {});
  const P = (x, y) => [x * K, y * K];
  const add = (depth, subs, paint) => items.push({ depth, objs: shapeObjects(subs, paint, base()) });

  while (more()) {
    const code = num();
    if (!Number.isFinite(code)) { ti = toks.length; continue; }
    if (code === 0) { const n = num(), c = (toks[ti++] || '').trim(); if (/^#[0-9a-f]{6}$/i.test(c)) colors[n] = c.toLowerCase(); continue; }
    if (code === 6) { num(); num(); num(); num(); groupStack.push(newId('g')); continue; }
    if (code === -6) { groupStack.pop(); continue; }
    if (code === 1) { // ellipse
      const o = { sub: num(), style: num(), thickness: num(), pen: num(), fillColor: num(), depth: num() }; num();
      o.area = num(); o.styleVal = num(); num(); const angle = num();
      const cx = num(), cy = num(), rx = num(), ry = num(); num(); num(); num(); num();
      const [x, y] = P(cx, cy), a = Math.abs(rx * K), b = Math.abs(ry * K);
      if (!(a > 0 && b > 0)) continue;
      // (xfig angles turn counterclockwise on the page; the page here is y-down)
      const s = newSub(x + a * Math.cos(-angle), y + a * Math.sin(-angle));
      s.segs.push(...ellipseArc(x, y, a, b, (-angle * 180) / Math.PI, 0, 2 * Math.PI));
      s.closed = true;
      add(o.depth, [s], paintOf(o));
      continue;
    }
    if (code === 2) { // polyline, box, polygon, arc-box, picture
      const o = { sub: num(), style: num(), thickness: num(), pen: num(), fillColor: num(), depth: num() }; num();
      o.area = num(); o.styleVal = num(); num(); o.cap = capOf(num()); const radius = num();
      const fa = num(), ba = num(), n = num();
      const heads = [null, null], hl = [];
      if (fa) { const a = arrowLine(); heads[1] = a[0]; hl.push(a[1]); }
      if (ba) { const a = arrowLine(); heads[0] = a[0]; hl.push(a[1]); }
      if (o.sub === 5) { more(); restOfLine(); notes.add('pictures (linked image files)'); }
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(P(num(), num()));
      if (o.sub === 5 || pts.length < 1) continue;
      const closed = o.sub >= 2;
      const p = paintOf(o);
      if (o.sub === 4 && radius > 0) {
        // rounded box: a zibzo rectangle with round corners
        const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        const x1 = Math.min(...xs), y1 = Math.min(...ys), w = Math.max(...xs) - x1, h = Math.max(...ys) - y1;
        const objs = shapeObjects([rectSub(x1, y1, w, h)], p, base());
        for (const q of objs) if (q.type === 'rect') q.rr = Math.round(Math.min(radius * LW, w / 2, h / 2) * 100) / 100;
        items.push({ depth: o.depth, objs });
        continue;
      }
      if (pts.length === 1) pts.push(pts[0].slice());
      const s = newSub(...pts[0]);
      for (let i = 1; i < pts.length; i++) s.segs.push(lineSeg(...pts[i - 1], ...pts[i]));
      if (closed) s.closed = true;
      if (!closed && (heads[0] || heads[1])) Object.assign(p, { heads, headLen: Math.max(...hl) });
      add(o.depth, [s], p);
      continue;
    }
    if (code === 3) { // spline
      const o = { sub: num(), style: num(), thickness: num(), pen: num(), fillColor: num(), depth: num() }; num();
      o.area = num(); o.styleVal = num(); o.cap = capOf(num());
      const fa = num(), ba = num(), n = num();
      const heads = [null, null], hl = [];
      if (fa) { const a = arrowLine(); heads[1] = a[0]; hl.push(a[1]); }
      if (ba) { const a = arrowLine(); heads[0] = a[0]; hl.push(a[1]); }
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(P(num(), num()));
      const closed = o.sub % 2 === 1;
      let s;
      if (ver >= 3.2) {
        const sh = [];
        for (let i = 0; i < n; i++) sh.push(num());
        s = splineSub(pts, sh, closed);
      } else if (o.sub >= 2) {
        // older formats: interpolated splines carry each point's two control points
        const cp = [];
        for (let i = 0; i < n; i++) cp.push([P(num(), num()), P(num(), num())]);
        s = newSub(...pts[0]);
        for (let i = 1; i < n; i++) s.segs.push([...cp[i - 1][1], ...cp[i][0], ...pts[i]]);
        if (closed) s.closed = true;
      } else s = splineSub(pts, pts.map(() => 1), closed);
      if (!s) continue;
      const p = paintOf(o);
      if (!closed && (heads[0] || heads[1])) Object.assign(p, { heads, headLen: Math.max(...hl) });
      add(o.depth, [s], p);
      continue;
    }
    if (code === 5) { // arc
      const o = { sub: num(), style: num(), thickness: num(), pen: num(), fillColor: num(), depth: num() }; num();
      o.area = num(); o.styleVal = num(); o.cap = capOf(num()); num();
      const fa = num(), ba = num();
      const cx = num(), cy = num(), q = [P(num(), num()), P(num(), num()), P(num(), num())];
      const heads = [null, null], hl = [];
      if (fa) { const a = arrowLine(); heads[1] = a[0]; hl.push(a[1]); }
      if (ba) { const a = arrowLine(); heads[0] = a[0]; hl.push(a[1]); }
      const [x, y] = P(cx, cy), r = Math.hypot(q[0][0] - x, q[0][1] - y);
      if (!(r > 0)) continue;
      const ang = (p) => Math.atan2(p[1] - y, p[0] - x);
      const a1 = ang(q[0]), a2 = ang(q[1]), a3 = ang(q[2]);
      const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      // turn from the first point to the last through the middle one
      let d = norm(a3 - a1);
      if (norm(a2 - a1) > d) d -= 2 * Math.PI;
      const s = newSub(x + r * Math.cos(a1), y + r * Math.sin(a1));
      s.segs.push(...ellipseArc(x, y, r, r, 0, a1, d));
      if (o.sub === 2) { const e = s.segs[s.segs.length - 1].slice(4, 6); s.segs.push(lineSeg(e[0], e[1], x, y), lineSeg(x, y, ...s.pts[0])); s.closed = true; }
      const p = paintOf(o);
      if (o.sub !== 2 && (heads[0] || heads[1])) Object.assign(p, { heads, headLen: Math.max(...hl) });
      add(o.depth, [s], p);
      continue;
    }
    if (code === 4) { // text
      const sub = num(), color = num(), depth = num(); num();
      const font = num(), size = num(), angle = num(), flags = num(); num(); num();
      const x = num(), y = num();
      // the string: the rest of the line up to \001 (it may go on over more lines)
      let str = toks.slice(ti).join(' ');
      ti = toks.length;
      // (keep the spaces as written: read the raw line again)
      const raw = lines[li - 1], at = raw.indexOf(' ', nthSpace(raw, 13));
      if (at >= 0) str = raw.slice(at + 1);
      while (!str.includes('\\001') && !str.includes('\x01') && li < lines.length) str += '\n' + lines[li++];
      str = str.replace(/(\\001|\x01)[\s\S]*$/, '');
      str = str.replace(/\\(\d{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\\\/g, '\\');
      if (flags & 8) continue; // hidden
      const ps = flags & 4;
      const props = ps ? fontFor(PS_FONTS[font] || 'Times-Roman') : { ...(TEX_FONTS[font] || TEX_FONTS[0]) };
      props.stroke = colorOf(color);
      props.fill = 'none';
      const anchor = ['start', 'middle', 'end'][sub] || 'start';
      const o = textObject(str, P(x, y), (-angle * 180) / Math.PI, (size * 96) / 72 * mag, props, base(), anchor);
      if (o && flags & 2) o._tex = 1; // a LaTeX ("special") text: its $...$ can become formulas
      if (o) items.push({ depth, objs: [o] });
      continue;
    }
    // unknown: skip the line
    ti = toks.length;
  }
  // deeper objects first (xfig draws depth 999 at the back, 0 in front); the file's order within a depth
  items.forEach((it, i) => { it.i = i; });
  items.sort((a, b) => b.depth - a.depth || a.i - b.i);
  // depths -> zibzo levels (back to front). Too many depths share levels (neighbouring depths together).
  // A compound that spans several depths is split: each level gets its own part of the group.
  const depths = [...new Set(items.map((it) => it.depth))].sort((a, b) => b - a);
  let levels = null;
  if (depths.length > 1) {
    const n = Math.min(depths.length, MAX_FIG_LEVELS), per = depths.length / n, keyOf = new Map();
    levels = [];
    for (let k = 0; k < n; k++) {
      const ds = depths.slice(Math.round(k * per), Math.round((k + 1) * per));
      const key = 'figd' + ds[0];
      for (const d of ds) keyOf.set(d, key);
      const lo = ds[ds.length - 1], hi = ds[0];
      levels.push({ key, name: lo === hi ? `xfig depth ${hi}` : `xfig depths ${lo}-${hi}` });
    }
    for (const it of items) {
      const key = keyOf.get(it.depth);
      for (const o of it.objs) {
        o.layer = key;
        if (o.group) o.group = o.group.split('/').map((g) => g + key).join('/');
      }
    }
  }
  return { objs: items.flatMap((it) => it.objs), images: {}, notes: [...notes], levels };
}

function nthSpace(s, n) {
  // the index just past the n-th field (fields split by spaces/tabs)
  const re = /\S+/g;
  let m, k = 0;
  while ((m = re.exec(s))) { k++; if (k === n) return m.index + m[0].length; }
  return -1;
}

function rectSub(x, y, w, h) {
  const s = newSub(x, y);
  s.segs.push(lineSeg(x, y, x + w, y), lineSeg(x + w, y, x + w, y + h), lineSeg(x + w, y + h, x, y + h), lineSeg(x, y + h, x, y));
  s.closed = true;
  return s;
}

// An X-spline (xfig 3.2) as cubic pieces. Shape factors: 0 = a corner, > 0 = approximated (the curve passes near
// the point, like a B-spline), < 0 = interpolated (the curve passes through it). Approximated: a uniform cubic B-spline
// with the corners kept; interpolated: a Catmull-Rom curve. Close enough to xfig's own drawing for editing.
function splineSub(pts, sh, closed) {
  const n = pts.length;
  if (n < 2) return null;
  if (n === 2) { const s = newSub(...pts[0]); s.segs.push(lineSeg(...pts[0], ...pts[1])); return s; }
  const at = (i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const approx = sh.filter((v) => v > 0).length >= sh.filter((v) => v < 0).length;
  if (approx) {
    // quadratic B-spline: pieces between the middles of the control polygon, each bent toward its control point
    // (open: the ends stay on the first and last points); a corner point (factor 0) is reached by straight lines
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const quad = (a, c, e) => [a[0] + (2 / 3) * (c[0] - a[0]), a[1] + (2 / 3) * (c[1] - a[1]), e[0] + (2 / 3) * (c[0] - e[0]), e[1] + (2 / 3) * (c[1] - e[1]), e[0], e[1]];
    const ctrl = closed ? [...Array(n).keys()] : [...Array(n - 2).keys()].map((i) => i + 1);
    const from = (i) => (closed ? mid(at(i - 1), at(i)) : i === 1 ? pts[0] : mid(at(i - 1), at(i)));
    const to = (i) => (closed ? mid(at(i), at(i + 1)) : i === n - 2 ? pts[n - 1] : mid(at(i), at(i + 1)));
    const s = newSub(...from(ctrl[0]));
    for (const i of ctrl) {
      const a = from(i), c = at(i), e = to(i);
      if (sh[i] === 0) s.segs.push(lineSeg(...a, ...c), lineSeg(...c, ...e));
      else s.segs.push(quad(a, c, e));
    }
    s.closed = closed;
    return s;
  }
  const s = newSub(...pts[0]);
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const k1 = sh[i] === 0 ? 0 : 1 / 6, k2 = sh[(i + 1) % n] === 0 ? 0 : 1 / 6;
    s.segs.push([p1[0] + (p2[0] - p0[0]) * k1, p1[1] + (p2[1] - p0[1]) * k1, p2[0] - (p3[0] - p1[0]) * k2, p2[1] - (p3[1] - p1[1]) * k2, ...p2]);
  }
  s.closed = closed;
  return s;
}
