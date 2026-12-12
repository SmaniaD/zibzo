// import/svg.js — an SVG file as editable zibzo objects (not a picture).
//
// Reads paths, rectangles, circles, ellipses, lines, polylines, polygons, texts and <use> (with their
// transforms, CSS classes and inline styles), linear and radial gradients (first and last stop: zibzo
// gradients have two colors), dashes, opacities, fill rules and arrow markers (as zibzo arrow heads).
// Groups become zibzo groups. Embedded images (data: URLs) become image objects. Clip paths, masks,
// filters and patterns are left out (the shapes come in without them).
// Pure JavaScript (its own small XML reader), so it runs in the browser and in the tests alike.

import { FOREIGN, MATH_FONT, ID, apply, angleOf, clippedShapes, convexPolygon, meetClips, polyClip, subsBox, fontFor, isConformal, mirrors, mul, newId, parseColor, parsePathData, scaleOf, shapeObjects, textObject, transformSubs, newSub, lineSeg, ellipseArc } from './common.js';

// ---- a small XML reader: { name, attrs, kids, text }
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unent = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return Object.hasOwn(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m;
});
export function parseXML(src) {
  const root = { name: '#root', attrs: {}, kids: [] }, stack = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i) { const t = src.slice(i, textEnd); if (t) stack[stack.length - 1].kids.push({ name: '#text', text: unent(t) }); }
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt + 9); stack[stack.length - 1].kids.push({ name: '#text', text: src.slice(lt + 9, e < 0 ? n : e) }); i = e < 0 ? n : e + 3; continue; }
    if (src[lt + 1] === '?' ) { const e = src.indexOf('?>', lt + 2); i = e < 0 ? n : e + 2; continue; }
    if (src[lt + 1] === '!') {
      // DOCTYPE (possibly with an internal subset in brackets)
      let j = lt + 2, depth = 0;
      while (j < n && !(src[j] === '>' && depth === 0)) { if (src[j] === '[') depth++; else if (src[j] === ']') depth--; j++; }
      i = j + 1;
      continue;
    }
    if (src[lt + 1] === '/') {
      const e = src.indexOf('>', lt);
      const name = src.slice(lt + 2, e < 0 ? n : e).trim();
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].name === name) { stack.length = k; break; }
      i = e < 0 ? n : e + 1;
      continue;
    }
    // a start tag: name, attributes, maybe self-closing
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(src[j])) j++;
    const el = { name: src.slice(lt + 1, j), attrs: {}, kids: [] };
    for (;;) {
      while (j < n && /\s/.test(src[j])) j++;
      if (j >= n || src[j] === '>' || src[j] === '/') break;
      let k = j;
      while (k < n && !/[\s=/>]/.test(src[k])) k++;
      const an = src.slice(j, k);
      j = k;
      while (j < n && /\s/.test(src[j])) j++;
      let val = '';
      if (src[j] === '=') {
        j++;
        while (j < n && /\s/.test(src[j])) j++;
        const q = src[j];
        if (q === '"' || q === "'") { const e = src.indexOf(q, j + 1); val = src.slice(j + 1, e < 0 ? n : e); j = e < 0 ? n : e + 1; }
        else { let e = j; while (e < n && !/[\s>]/.test(src[e])) e++; val = src.slice(j, e); j = e; }
      }
      if (an) el.attrs[an] = unent(val);
    }
    const selfClose = src[j] === '/';
    const e = src.indexOf('>', j);
    i = e < 0 ? n : e + 1;
    stack[stack.length - 1].kids.push(el);
    if (!selfClose) stack.push(el);
  }
  return root;
}
const local = (name) => name.replace(/^.*:/, '');
const kids = (el) => el.kids.filter((k) => k.name !== '#text');
const textOf = (el) => el.kids.map((k) => (k.name === '#text' ? k.text : textOf(k))).join('');

// ---- CSS: simple selectors (tag, .class, #id, tag.class, lists, the last part of a descendant chain)
function parseCSS(text) {
  const rules = [];
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{;]+;/g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m, order = 0;
  while ((m = re.exec(src))) {
    const decl = parseDecl(m[2]);
    for (const sel of m[1].split(',')) {
      const last = sel.trim().split(/[\s>+~]+/).pop();
      if (!last || /[:[]/.test(last)) continue;
      const tm = /^([a-zA-Z][\w-]*|\*)?((?:[.#][\w-]+)*)$/.exec(last);
      if (!tm) continue;
      const parts = tm[2].match(/[.#][\w-]+/g) || [];
      rules.push({ tag: tm[1] && tm[1] !== '*' ? tm[1] : null, cls: parts.filter((p) => p[0] === '.').map((p) => p.slice(1)), id: (parts.find((p) => p[0] === '#') || '').slice(1) || null, decl, spec: (tm[1] ? 1 : 0) + parts.length * 10 + (parts.some((p) => p[0] === '#') ? 90 : 0), order: order++ });
    }
  }
  return rules.sort((a, b) => a.spec - b.spec || a.order - b.order);
}
function parseDecl(s) {
  const out = {};
  for (const d of String(s || '').split(';')) {
    const c = d.indexOf(':');
    if (c < 0) continue;
    const k = d.slice(0, c).trim().toLowerCase(), v = d.slice(c + 1).replace(/!important/i, '').trim();
    if (k) out[k] = v;
  }
  return out;
}

const STYLE_KEYS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'opacity',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'display', 'visibility', 'color', 'stop-color', 'stop-opacity', 'marker-start', 'marker-end', 'marker', 'font'];
const INHERITED = new Set(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'fill-rule', 'fill-opacity', 'stroke-opacity',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'visibility', 'color', 'marker-start', 'marker-end']);

const UNITS = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, '': 1 };
function length(v, ref = 0, font = 16) {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|ex|%)?\s*$/i.exec(v == null ? '' : String(v));
  if (!m) return null;
  const x = parseFloat(m[1]), u = (m[2] || '').toLowerCase();
  if (u === '%') return (x * ref) / 100;
  if (u === 'em') return x * font;
  if (u === 'ex') return x * font * 0.5;
  return x * UNITS[u];
}
// a list of lengths (x="10 20%"), percentages of ref
const lens = (v, ref) => {
  const out = String(v ?? '').trim().split(/[\s,]+/).filter(Boolean).map((t) => length(t, ref));
  return out.every(Number.isFinite) ? out : nums(v);
};
const nums = (v) => (String(v || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || []).map(Number);

export function parseTransform(t) {
  let m = ID;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let k;
  while ((k = re.exec(String(t || '')))) {
    const a = nums(k[2]);
    let n = ID;
    switch (k[1]) {
      case 'matrix': if (a.length === 6) n = a; break;
      case 'translate': n = [1, 0, 0, 1, a[0] || 0, a[1] || 0]; break;
      case 'scale': n = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0]; break;
      case 'rotate': {
        const r = ((a[0] || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
        n = [c, s, -s, c, 0, 0];
        if (a.length >= 3) n = mul(mul([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX': n = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
    }
    m = mul(m, n);
  }
  return m;
}

// ---- the importer
// text: the SVG source -> { objects, images, w, h, notes: [what was left out] }
export function importSVG(text) {
  const doc = parseXML(String(text));
  const svg = kids(doc).find((k) => local(k.name) === 'svg');
  if (!svg) throw new Error('not an SVG file');
  const byId = new Map(), css = [];
  const index = (el) => {
    if (el.attrs?.id) byId.set(el.attrs.id, el);
    if (local(el.name) === 'style') css.push(...parseCSS(textOf(el)));
    for (const k of kids(el)) index(k);
  };
  index(svg);
  const notes = new Set(), images = {}, objs = [];
  // SVG fonts (<font> with <glyph d> outlines; dvisvgm writes TeX fonts this way): family -> { upm, adv, glyphs }
  const svgFonts = new Map();
  const findFonts = (f) => {
    if (local(f.name) !== 'font') { for (const k of kids(f)) findFonts(k); return; }
    const face = kids(f).find((k) => local(k.name) === 'font-face'), glyphs = new Map();
    const upm = +(face?.attrs['units-per-em']) || 1000, adv = +f.attrs['horiz-adv-x'] || 0;
    for (const g of kids(f)) if (local(g.name) === 'glyph' && g.attrs.unicode != null) glyphs.set(String(g.attrs.unicode), { d: g.attrs.d || '', adv: g.attrs['horiz-adv-x'] != null ? +g.attrs['horiz-adv-x'] : adv });
    for (const name of [face?.attrs['font-family'], f.attrs.id]) if (name) svgFonts.set(String(name).trim().replace(/^['"]|['"]$/g, ''), { upm, glyphs });
  };
  findFonts(svg);

  // the drawing's size and the viewBox -> pixels
  const vb = nums(svg.attrs.viewBox);
  const hasVb = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  let W = length(svg.attrs.width, hasVb ? vb[2] : 300), H = length(svg.attrs.height, hasVb ? vb[3] : 150);
  if (!(W > 0) && !(H > 0)) [W, H] = hasVb ? [vb[2], vb[3]] : [300, 150];
  else if (!(W > 0)) W = hasVb ? (H * vb[2]) / vb[3] : H;
  else if (!(H > 0)) H = hasVb ? (W * vb[3]) / vb[2] : W;
  let root = ID;
  // percentages in the drawing's own units (the viewBox when there is one)
  const VW = hasVb ? vb[2] : W, VH = hasVb ? vb[3] : H;
  if (hasVb) {
    const par = String(svg.attrs.preserveAspectRatio || 'xMidYMid meet');
    let sx = W / vb[2], sy = H / vb[3];
    let tx = -vb[0] * sx, ty = -vb[1] * sy;
    if (!/none/.test(par)) {
      const s = /slice/.test(par) ? Math.max(sx, sy) : Math.min(sx, sy);
      const ax = /xMin/.test(par) ? 0 : /xMax/.test(par) ? 1 : 0.5, ay = /YMin/.test(par) ? 0 : /YMax/.test(par) ? 1 : 0.5;
      tx = -vb[0] * s + (W - vb[2] * s) * ax; ty = -vb[1] * s + (H - vb[3] * s) * ay;
      sx = sy = s;
    }
    root = [sx, 0, 0, sy, tx, ty];
  }

  // computed style of an element, given its parent's
  const styleOf = (el, parent) => {
    const own = {};
    for (const k of STYLE_KEYS) if (el.attrs[k] != null) own[k] = el.attrs[k];
    const cls = String(el.attrs.class || '').split(/\s+/).filter(Boolean), tag = local(el.name);
    for (const r of css) {
      if (r.tag && r.tag !== tag) continue;
      if (r.id && r.id !== el.attrs.id) continue;
      if (r.cls.some((c) => !cls.includes(c))) continue;
      Object.assign(own, r.decl);
    }
    Object.assign(own, parseDecl(el.attrs.style));
    if (own.font) { // the shorthand: "italic bold 12px Arial"
      const f = own.font;
      const m = /(?:(italic|oblique)\s+)?(?:(bold|bolder|[1-9]00)\s+)?([\d.]+\w*)(?:\/[\d.]+\w*)?\s+(.+)$/.exec(f);
      if (m) { if (m[1]) own['font-style'] ??= m[1]; if (m[2]) own['font-weight'] ??= m[2]; own['font-size'] ??= m[3]; own['font-family'] ??= m[4]; }
    }
    const st = {};
    for (const k of INHERITED) if (parent[k] !== undefined) st[k] = parent[k];
    for (const [k, v] of Object.entries(own)) if (v !== 'inherit') st[k] = v;
    st.opacity = own.opacity;
    st.display = own.display;
    return st;
  };
  const rootStyle = { fill: 'black', 'font-size': '16px', 'font-family': 'sans-serif' };

  // paint (fill or stroke value): a color, none, or a gradient url(#id)
  const gradient = (id, m) => {
    let el = byId.get(id);
    if (!el) return null;
    const kind = local(el.name) === 'radialGradient' ? 'radial' : local(el.name) === 'linearGradient' ? 'linear' : null;
    if (!kind) { if (local(el.name) === 'pattern') notes.add('patterns'); return null; }
    // attributes and stops may come from the gradient it refers to (href)
    const chain = [];
    for (let g = el, n = 0; g && n < 10; n++) { chain.push(g); const h = g.attrs.href || g.attrs['xlink:href']; g = h && h[0] === '#' ? byId.get(h.slice(1)) : null; }
    const attr = (k) => { for (const g of chain) if (g.attrs[k] != null) return g.attrs[k]; return null; };
    const stopsEl = chain.find((g) => kids(g).some((k) => local(k.name) === 'stop'));
    const stops = stopsEl ? kids(stopsEl).filter((k) => local(k.name) === 'stop').map((s) => {
      const st = styleOf(s, {});
      const c = parseColor(st['stop-color'] || 'black');
      const off = String(s.attrs.offset ?? '0').trim(), o = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
      return { c: c && c.c !== 'none' ? c.c : '#000000', a: (c ? c.a : 1) * (st['stop-opacity'] != null ? +st['stop-opacity'] : 1), o: Number.isFinite(o) ? Math.max(0, Math.min(1, o)) : 0 };
    }) : [];
    for (let i = 1; i < stops.length; i++) stops[i].o = Math.max(stops[i].o, stops[i - 1].o); // (offsets never go back)
    if (!stops.length) return null;
    return { kind, stops, units: attr('gradientUnits') === 'userSpaceOnUse' ? 'user' : 'box', gt: parseTransform(attr('gradientTransform')), m,
      x1: attr('x1'), y1: attr('y1'), x2: attr('x2'), y2: attr('y2'), cx: attr('cx'), cy: attr('cy'), r: attr('r') };
  };
  // the gradient's ends in drawing coordinates, once the shape's box (in its own coordinates) is known
  const placeGrad = (g, subsLocal) => {
    let bx = 0, by = 0, bw = 1, bh = 1;
    if (g.units === 'box') {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const s of subsLocal) for (const p of [s.pts[0], ...s.segs.flatMap((q) => [q.slice(4, 6)])]) { x1 = Math.min(x1, p[0]); x2 = Math.max(x2, p[0]); y1 = Math.min(y1, p[1]); y2 = Math.max(y2, p[1]); }
      bx = x1; by = y1; bw = x2 - x1 || 1; bh = y2 - y1 || 1;
    }
    const L = (v, d, ref) => { if (v == null) return d; const s = String(v).trim(); return s.endsWith('%') ? (parseFloat(s) / 100) * (g.units === 'box' ? 1 : ref) : g.units === 'box' ? parseFloat(s) : length(s, ref) ?? d; };
    const M = mul(g.m, mul(g.units === 'box' ? [bw, 0, 0, bh, bx, by] : ID, g.gt));
    const P = (x, y) => apply(M, x, y);
    const solid = g.stops.map((s) => ({ c: s.c }));
    if (g.kind === 'radial') {
      const cx = L(g.cx, g.units === 'box' ? 0.5 : W / 2, W), cy = L(g.cy, g.units === 'box' ? 0.5 : H / 2, H), r = L(g.r, g.units === 'box' ? 0.5 : Math.hypot(W, H) / Math.SQRT2 / 2, Math.hypot(W, H) / Math.SQRT2);
      const c = P(cx, cy), e = P(cx + r, cy);
      return { kind: 'radial', stops: solid, c, r: Math.hypot(e[0] - c[0], e[1] - c[1]) };
    }
    const x1 = L(g.x1, 0, W), y1 = L(g.y1, 0, H), x2 = L(g.x2, g.units === 'box' ? 1 : W, W), y2 = L(g.y2, 0, H);
    return { kind: 'linear', stops: solid, p1: P(x1, y1), p2: P(x2, y2) };
  };
  const paintOf = (v, st) => {
    if (v == null) return { c: 'none', a: 1 };
    const s = String(v).trim();
    const u = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)\s*(.*)$/.exec(s);
    if (u) return { ref: u[1], fallback: u[2] ? parseColor(u[2]) : null };
    if (s === 'currentColor' || s === 'currentcolor') return parseColor(st.color || 'black') || { c: '#000000', a: 1 };
    return parseColor(s) || { c: 'none', a: 1 };
  };

  const markerHead = (v) => {
    if (!v || v === 'none') return null;
    const u = /#([^'")]+)/.exec(v);
    const el = u && byId.get(u[1]);
    if (!el) return null;
    // a guess from what the marker draws: a closed triangle, a circle, or an open "V"
    const inner = kids(el);
    const tag = inner.length ? local(inner[0].name) : '';
    if (tag === 'circle' || tag === 'ellipse') return 'dot';
    if (/diamond/i.test(u[1])) return 'diamond';
    const st = inner[0] ? styleOf(inner[0], {}) : {};
    if (tag === 'path' || tag === 'polygon' || tag === 'polyline') {
      const d = tag === 'path' ? inner[0].attrs.d || '' : '';
      const closed = tag === 'polygon' || /z/i.test(d);
      const filled = st.fill !== 'none' && (inner[0].attrs.fill !== 'none');
      return closed && filled ? 'tri' : 'open';
    }
    return 'tri';
  };

  // group ids: a <g> with several drawn things inside becomes a zibzo group
  const drawable = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'use', 'image', 'g', 'a', 'switch']);
  const countDrawn = (el, depth = 0) => (depth > 30 ? 0 : kids(el).reduce((n, k) => n + (local(k.name) === 'g' || local(k.name) === 'a' || local(k.name) === 'switch' ? countDrawn(k, depth + 1) : drawable.has(local(k.name)) ? 1 : 0), 0));

  // a clip-path (url(#id)) -> the box it lets through, in drawing coordinates (null: none or not understood).
  // Only a box is kept: a rectangle (plots, cropped pictures) clips exactly; other shapes by their box (noted).
  const clipBox = (ref, M) => {
    const id = /url\(\s*['"]?#([^'")\s]+)/.exec(ref || '')?.[1], cp = id && byId.get(id);
    if (!cp || local(cp.name) !== 'clipPath' || cp.attrs.clipPathUnits === 'objectBoundingBox') { notes.add('clipping'); return null; }
    const CM = mul(M, parseTransform(cp.attrs.transform));
    let box = null, exact = true, n = 0, poly = null, one = null;
    const add = (el, m2, d) => {
      const tag = local(el.name);
      if (d > 8) return;
      if (tag === 'use') { const h = el.attrs.href || el.attrs['xlink:href'], r = h && h[0] === '#' ? byId.get(h.slice(1)) : null; if (r) add(r, mul(mul(m2, parseTransform(el.attrs.transform)), [1, 0, 0, 1, length(el.attrs.x, W) || 0, length(el.attrs.y, H) || 0]), d + 1); return; }
      if (tag === 'g') { for (const k of kids(el)) add(k, mul(m2, parseTransform(el.attrs.transform)), d + 1); return; }
      const subs = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline'].includes(tag) ? shapeSubs(el, tag) : null;
      if (!subs || !subs.length) { if (tag === 'text') exact = false; return; }
      const w = transformSubs(subs, mul(m2, parseTransform(el.attrs.transform))), b = subsBox(w);
      n++;
      poly = convexPolygon(w);
      one = w;
      // exact only for one axis-aligned rectangle
      if (!(subs.length === 1 && w[0].segs.length <= 5 && w[0].segs.every((q, i) => { const a = i ? w[0].segs[i - 1].slice(4, 6) : w[0].pts[0]; return Math.abs(q[4] - a[0]) < 1e-6 || Math.abs(q[5] - a[1]) < 1e-6; }))) exact = false;
      box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
    };
    for (const k of kids(cp)) add(k, CM, 0);
    if (!box) return null;
    if (n === 1 && poly) { const r = polyClip(poly); r.subs = one; return r; } // one convex polygon: cut exactly to it
    if (n === 1) box.subs = one; // (a shading filling a circle comes in as the circle: see clippedShapes)
    if (!exact || n > 1) notes.add('clipping (cut to its box)');
    return box;
  };

  const visit = (el, m, parentSt, groups, opMul, depth, useDepth = 0, clip = null) => {
    if (depth > 60) return;
    const tag = local(el.name);
    if (['defs', 'style', 'title', 'desc', 'metadata', 'symbol', 'marker', 'clipPath', 'mask', 'pattern', 'linearGradient', 'radialGradient', 'filter', 'script', 'foreignObject'].includes(tag) && !(tag === 'symbol' && useDepth)) {
      if (tag === 'foreignObject') notes.add('HTML inside the SVG');
      return;
    }
    if (el.attrs['sodipodi:type'] === 'inkscape:offset') { /* still a path: read normally */ }
    const st = styleOf(el, parentSt);
    if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse') return;
    const inStyle = (k) => new RegExp(`(^|;)\\s*${k}\\s*:\\s*url`).test(String(el.attrs.style || ''));
    if (el.attrs.mask || inStyle('mask')) notes.add('masks');
    if ((el.attrs.filter && el.attrs.filter !== 'none') || inStyle('filter')) notes.add('filters (blur, shadows, color changes)');
    const M = mul(m, parseTransform(el.attrs.transform));
    const cref = el.attrs['clip-path'] || st['clip-path'];
    if (cref && cref !== 'none') {
      clip = meetClips(clip, clipBox(cref, M));
      if (clip && (clip[2] <= clip[0] || clip[3] <= clip[1])) return; // nothing shows
    }
    const op = opMul * (st.opacity != null && Number.isFinite(+st.opacity) ? +st.opacity : 1);
    if (tag === 'svg' || tag === 'g' || tag === 'a' || tag === 'switch' || tag === 'symbol') {
      let MM = M;
      if (tag === 'svg' && depth > 0) { // a nested <svg>: its x/y and viewBox
        const x = length(el.attrs.x, W) || 0, y = length(el.attrs.y, H) || 0, v = nums(el.attrs.viewBox);
        MM = mul(M, [1, 0, 0, 1, x, y]);
        const w = length(el.attrs.width, W), h = length(el.attrs.height, H);
        if (v.length === 4 && v[2] > 0 && v[3] > 0 && w > 0 && h > 0) { const s = Math.min(w / v[2], h / v[3]); MM = mul(MM, [s, 0, 0, s, -v[0] * s, -v[1] * s]); }
      }
      const g = tag !== 'svg' && countDrawn(el) > 1 && groups.length < 14 ? [...groups, newId('g')] : groups;
      // <switch>: the first child that can be drawn (draw.io puts its HTML labels first, then a plain <text> for others);
      // requiredFeatures is ignored, as browsers do (SVG 2)
      const list = tag === 'switch' ? kids(el).filter((k) => !['foreignObject', 'desc', 'title'].includes(local(k.name)) && !k.attrs.requiredExtensions).slice(0, 1) : kids(el);
      for (const k of list) visit(k, MM, st, g, op, depth + 1, useDepth, clip);
      return;
    }
    if (tag === 'use') {
      const h = el.attrs.href || el.attrs['xlink:href'];
      const ref = h && h[0] === '#' ? byId.get(h.slice(1)) : null;
      if (!ref || useDepth > 8) return;
      const x = length(el.attrs.x, W) || 0, y = length(el.attrs.y, H) || 0;
      const MM = mul(M, [1, 0, 0, 1, x, y]);
      visit(ref, MM, st, groups, op, depth + 1, useDepth + 1, clip);
      return;
    }
    const base = groups.length ? { group: groups.join('/'), grot: 0, ...(groups.length > 1 ? { grots: groups.slice(1).map(() => 0) } : {}) } : {};
    if (tag === 'image') return image(el, M, op, base, clip);
    if (tag === 'text') return textEl(el, M, st, op, base, clip);
    // a rectangle with round corners (the same radius both ways), not slanted: a zibzo rectangle with `rr`
    let rr = 0;
    if (tag === 'rect') {
      const rx = length(el.attrs.rx ?? el.attrs.ry, W), ry = length(el.attrs.ry ?? el.attrs.rx, H);
      const sx = Math.hypot(M[0], M[1]), sy = Math.hypot(M[2], M[3]);
      if (rx > 0 && Math.abs(rx - ry) < 1e-6 && isConformal(M) && Math.abs(sx - sy) < 1e-6 * sx) rr = rx * sx;
    }
    const subs = rr ? shapeSubs({ attrs: { ...el.attrs, rx: '0', ry: '0' } }, 'rect') : shapeSubs(el, tag);
    if (!subs || !subs.length) return;
    const world = transformSubs(subs, M);
    const k = scaleOf(M);
    const fillP = paintOf(st.fill ?? 'black', st), strokeP = paintOf(st.stroke ?? 'none', st);
    const paint = { rule: st['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero', cap: st['stroke-linecap'] || 'butt', op };
    // fill
    if (fillP.ref) {
      const g = gradient(fillP.ref, M);
      if (g) { const pg = placeGrad(g, subs); paint.grad = pg; paint.fill = pg.stops[0].c; paint.fa = Math.max(...g.stops.map((s) => s.a)); }
      else { paint.fill = fillP.fallback && fillP.fallback.c !== 'none' ? fillP.fallback.c : '#808080'; }
    } else { paint.fill = fillP.c; paint.fa = fillP.a; }
    const fo = st['fill-opacity'] != null ? +st['fill-opacity'] : 1;
    paint.fa = (paint.fa ?? 1) * (Number.isFinite(fo) ? fo : 1);
    // stroke
    if (strokeP.ref) {
      const g = gradient(strokeP.ref, M);
      paint.stroke = g ? g.stops[0].c : strokeP.fallback?.c || '#808080';
      if (g) notes.add('gradient strokes (made solid)');
      paint.so = 1;
    } else { paint.stroke = strokeP.c; paint.so = strokeP.a; }
    const sop = st['stroke-opacity'] != null ? +st['stroke-opacity'] : 1;
    paint.so *= Number.isFinite(sop) ? sop : 1;
    const swl = length(st['stroke-width'] ?? '1', Math.hypot(W, H) / Math.SQRT2);
    paint.sw = (swl == null ? 1 : swl) * k;
    if (paint.stroke !== 'none' && paint.sw <= 0) paint.stroke = 'none';
    if (paint.stroke !== 'none' && paint.sw > 0 && paint.sw < 0.1) paint.sw = 0.1;
    const da = st['stroke-dasharray'];
    if (da && da !== 'none') paint.dash = nums(da).map((v) => v * k);
    // a shape with both fill and stroke opacities the same: one object opacity is enough
    if (paint.fa < 1 && (paint.stroke === 'none' || Math.abs(paint.so - paint.fa) < 1e-3)) { paint.op *= paint.fa; paint.so = paint.so / paint.fa; paint.fa = 1; }
    else if (paint.so < 1 && (paint.fill === 'none' && !paint.grad)) { paint.op *= paint.so; paint.so = 1; }
    if (paint.so > 1) paint.so = 1;
    const h1 = markerHead(st['marker-start'] || st.marker), h2 = markerHead(st['marker-end'] || st.marker);
    if (h1 || h2) paint.heads = [h1, h2];
    const made = clippedShapes(world, paint, base, clip);
    if (rr) for (const o of made) if (o.type === 'rect') o.rr = Math.round(Math.min(rr, o.w / 2, o.h / 2) * 100) / 100;
    objs.push(...made);
  };

  // the outline of a basic shape, in its own coordinates
  const shapeSubs = (el, tag) => {
    const a = el.attrs, L = (v, ref) => length(v, ref) ?? 0;
    switch (tag) {
      case 'path': return parsePathData(a.d);
      case 'rect': {
        const x = L(a.x, W), y = L(a.y, H), w = L(a.width, W), h = L(a.height, H);
        if (!(w > 0 && h > 0)) return null;
        let rx = length(a.rx, W), ry = length(a.ry, H);
        if (rx == null && ry != null) rx = ry; if (ry == null && rx != null) ry = rx;
        rx = Math.min(Math.max(0, rx || 0), w / 2); ry = Math.min(Math.max(0, ry || 0), h / 2);
        if (!rx || !ry) {
          const s = newSub(x, y);
          s.segs.push(lineSeg(x, y, x + w, y), lineSeg(x + w, y, x + w, y + h), lineSeg(x + w, y + h, x, y + h), lineSeg(x, y + h, x, y));
          s.closed = true;
          return [s];
        }
        const s = newSub(x + rx, y), H2 = Math.PI / 2;
        s.segs.push(lineSeg(x + rx, y, x + w - rx, y), ...ellipseArc(x + w - rx, y + ry, rx, ry, 0, -H2, H2),
          lineSeg(x + w, y + ry, x + w, y + h - ry), ...ellipseArc(x + w - rx, y + h - ry, rx, ry, 0, 0, H2),
          lineSeg(x + w - rx, y + h, x + rx, y + h), ...ellipseArc(x + rx, y + h - ry, rx, ry, 0, H2, H2),
          lineSeg(x, y + h - ry, x, y + ry), ...ellipseArc(x + rx, y + ry, rx, ry, 0, Math.PI, H2));
        s.closed = true;
        return [s];
      }
      case 'circle': case 'ellipse': {
        const cx = L(a.cx, W), cy = L(a.cy, H);
        const rx = tag === 'circle' ? L(a.r, Math.hypot(W, H) / Math.SQRT2) : L(a.rx, W), ry = tag === 'circle' ? rx : L(a.ry, H);
        if (!(rx > 0 && ry > 0)) return null;
        const s = newSub(cx + rx, cy);
        s.segs.push(...ellipseArc(cx, cy, rx, ry, 0, 0, 2 * Math.PI));
        s.closed = true;
        return [s];
      }
      case 'line': {
        const x1 = L(a.x1, W), y1 = L(a.y1, H), x2 = L(a.x2, W), y2 = L(a.y2, H);
        const s = newSub(x1, y1);
        s.segs.push(lineSeg(x1, y1, x2, y2));
        return [s];
      }
      case 'polyline': case 'polygon': {
        const p = nums(a.points);
        if (p.length < 4) return null;
        const s = newSub(p[0], p[1]);
        for (let i = 2; i + 1 < p.length; i += 2) s.segs.push(lineSeg(p[i - 2], p[i - 1], p[i], p[i + 1]));
        s.closed = tag === 'polygon';
        return [s];
      }
    }
    return null;
  };

  const outside = (b, clip) => !!clip && (b[0] > clip[2] || b[2] < clip[0] || b[1] > clip[3] || b[3] < clip[1]);
  const image = (el, M, op, base, clip) => {
    const href = el.attrs.href || el.attrs['xlink:href'] || '';
    const m = /^data:image\/(png|jpe?g);base64,/i.exec(href);
    if (!m) { notes.add(href ? 'linked images (only embedded ones come in)' : 'empty images'); return; }
    const x = length(el.attrs.x, W) || 0, y = length(el.attrs.y, H) || 0, w = length(el.attrs.width, W), h = length(el.attrs.height, H);
    if (!(w > 0 && h > 0)) return;
    const IM = mul(M, [w, 0, 0, h, x, y]), c = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => apply(IM, u, v));
    if (outside([Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1])), Math.max(...c.map((q) => q[0])), Math.max(...c.map((q) => q[1]))], clip)) return;
    objs.push({ ...base, type: '#image', href, M: IM, op });
  };

  const textEl = (el, M, st, op, base, clip) => {
    // each run with its own x/y starts a new text object; runs without continue the line
    const runs = [];
    let cx = 0, cy = 0;
    const walk = (node, pst, first) => {
      const s = node === el ? st : styleOf(node, pst);
      if (s.display === 'none') return;
      const xs = lens(node.attrs.x, VW), ys = lens(node.attrs.y, VH), dx = lens(node.attrs.dx, VW), dy = lens(node.attrs.dy, VH);
      if (xs.length || ys.length || first) {
        if (xs.length) cx = xs[0];
        if (ys.length) cy = ys[0];
        runs.push({ x: cx, y: cy, st: s, str: '', noX: !xs.length && !first }); // (noX: goes on after the text before)
      }
      if (dx.length || dy.length) { cx += dx[0] || 0; cy += dy[0] || 0; runs.push({ x: cx, y: cy, st: s, str: '' }); }
      for (const k of node.kids) {
        if (k.name === '#text') { const r = runs[runs.length - 1]; if (r.st !== s && r.str) runs.push({ x: null, y: null, st: s, str: '', cont: true }); runs[runs.length - 1].str += k.text; runs[runs.length - 1].st = s; }
        else if (local(k.name) === 'tspan' || local(k.name) === 'a') walk(k, s, false);
        else if (local(k.name) === 'textPath') { notes.add('text on a path (made straight)'); walk(k, s, false); }
      }
    };
    walk(el, st, true);
    // runs that continue a line join the previous run (zibzo texts have one style)
    const lines = [];
    for (const r of runs) {
      const str = r.str.replace(/\s+/g, ' ');
      if (r.cont && lines.length) { lines[lines.length - 1].str += str; continue; }
      if (r.x == null) continue;
      lines.push({ ...r, str });
    }
    const ang = angleOf(M), flip = mirrors(M), plain = isConformal(M);
    let pen = null; // where the last outlines ended (a <tspan y> without x goes on from there)
    for (const r of lines) {
      const s = r.st, str = r.str.trim();
      if (!str) continue;
      const size = (length(s['font-size'] || '16px', 16) || 16) * scaleOf(M);
      const col = paintOf(s.fill ?? 'black', s);
      const color = col.ref ? (gradient(col.ref, M)?.stops[0].c || '#000000') : col.c === 'none' ? (paintOf(s.stroke, s).c || '#000000') : col.c;
      // text in an SVG font (dvisvgm) comes as its glyphs' outlines when it is slanted or stretched, or math, as from
      // a PDF: math fonts, letters zibzo can't show, and short runs in TeX's small sizes (exponents, indices)
      const fam = String(s['font-family'] || '').split(',')[0].trim().replace(/^['"]|['"]$/g, ''), sf = svgFonts.get(fam);
      const asOutlines = sf && (!plain || MATH_FONT.test(fam) || FOREIGN.test(str) || (/^cm\w*?[5-9]$/i.test(fam) && str.length <= 4));
      if (asOutlines && [...r.str].every((c) => sf.glyphs.has(c) || c === ' ') && (s['text-anchor'] || 'start') === 'start') {
        const fs = length(s['font-size'] || '16px', 16) || 16, k = fs / sf.upm, subs = [];
        let x = r.noX && pen != null ? pen : r.x;
        for (const c of r.str.replace(/^\s+/, '')) {
          const g = sf.glyphs.get(c);
          if (g?.d) subs.push(...transformSubs(parsePathData(g.d), mul(M, [k, 0, 0, -k, x, r.y])));
          x += (g ? g.adv : sf.upm / 3) * k;
        }
        pen = x;
        if (subs.length) {
          const a = (col.a ?? 1) * (s['fill-opacity'] != null ? +s['fill-opacity'] : 1);
          objs.push(...clippedShapes(subs, { fill: color === 'none' ? '#000000' : color, stroke: 'none', sw: 0, rule: 'nonzero', op: op * (Number.isFinite(a) ? a : 1) }, base, clip));
          continue;
        }
      }
      pen = null;
      if (!plain) notes.add('slanted or stretched text (made plain)');
      const props = { ...fontFor(s['font-family'], s['font-weight'], s['font-style']), stroke: color === 'none' ? '#000000' : color, fill: 'none' };
      const at = apply(M, r.x, r.y);
      if (outside([at[0] - size * 0.1, at[1] - size, at[0] + size * 0.1, at[1] + size * 0.3], clip) && outside([at[0] - size * str.length * 0.6, at[1] - size, at[0] + size * str.length * 0.6, at[1] + size * 0.3], clip)) continue; // (wholly outside the clip)
      const o = textObject(str, at, flip ? ang + 180 : ang, size, props, base, s['text-anchor'] || 'start');
      if (o) { const a = (col.a ?? 1) * (s['fill-opacity'] != null ? +s['fill-opacity'] : 1); o.op = op * (Number.isFinite(a) ? a : 1); objs.push(o); }
    }
  };

  visit(svg, root, rootStyle, [], 1, 0);
  return { objs, images, W, H, notes: [...notes] };
}
