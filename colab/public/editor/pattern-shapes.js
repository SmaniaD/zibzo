// ---- Pattern -> shapes: the pattern of the selected shapes (hatching, dots, checkerboard...) becomes
// ordinary shapes, as few as possible: the pattern's pieces inside the shape are merged into a few closed
// curves (one outline per piece), in one new group with the shape (which keeps its background and loses
// the pattern) and, on top, its outline. The light and shade of the pattern (hlum) stays as it was:
// linear, each half of it is an exact gradient; radial, the pieces go in bands of the same tint.
// Also the light and shade for Tiling to shapes (shadePiece): each piece takes its part of the gradient.
import { HATCHES, aabb, boxCenter, fillLayers, gParts, gPatch, gRots, hatchDot, hatchWidth, localBox, lumGeom, lumKind, rotatePoint } from '../shared.js';
import { S, uid } from './state.js';
import { clone, exec } from './ops.js';
import { select, selected } from './selection.js';
import { nodesPatch } from './bezier.js';
import { hexToRgb, rgbToHex } from './color-math.js';
import { canCombine, loadPaper, regionItem } from '../boolean.js';
import { textShapeOps } from './shape-options.js';
import { toast } from './chips.js';

const PRIM_MAX = 60000; // pieces of pattern looked at, at most (a finer pattern: make the spacing larger)
const NODES_MAX = 1900; // nodes (and outlines) in one shape made (a drawing accepts up to 2000)
const BATCH = 300; // pieces cut at the shape's edge at once

export const canExplodePattern = (o) => !!o && !!o.hatch && o.hatch !== 'solid' && o.hatch !== 'tile' && HATCHES.includes(o.hatch) && o.type !== 'tex' && (o.type === 'text' || canCombine(o));

// ---- light and shade (o.hlum): where a point of the drawing falls in it (t, 0..1) and the tint it gives
// to a color there (as the pattern's mask does: white fading to nothing in the middle, then black)
export function lumOf(o) {
  if (!(o.hlum > 0)) return null;
  const g = lumGeom(o), L = o.hlum, radial = lumKind(o) === 'radial';
  const lb = localBox(o), c = boxCenter(lb), rot = o.rot || 0;
  const dx = (g.x2 ?? 0) - (g.x1 ?? 0), dy = (g.y2 ?? 0) - (g.y1 ?? 0), dd = dx * dx + dy * dy || 1;
  // (in the shape's own space: before its rotation)
  const local = radial ? (x, y) => Math.hypot((x - g.m[4]) / (g.m[0] || 1), (y - g.m[5]) / (g.m[3] || 1)) : (x, y) => ((x - g.x1) * dx + (y - g.y1) * dy) / dd;
  // t of a point of the drawing (unclamped)
  const raw = (x, y) => { if (!rot) return local(x, y); const q = rotatePoint({ x, y }, c, -rot); return local(q.x, q.y); };
  const color = (hex, t) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return hex;
    t = Math.min(1, Math.max(0, t));
    const to = t < 0.5 ? 255 : 0, f = L * Math.abs(1 - 2 * t);
    return rgbToHex({ r: rgb.r + (to - rgb.r) * f, g: rgb.g + (to - rgb.g) * f, b: rgb.b + (to - rgb.b) * f });
  };
  return { radial, raw, local, color, g, c, rot, L };
}

// a piece (in the drawing, its points baked or a box with rot) gets the light and shade where it lies:
// a plain filled piece, its part of the gradient (a linear gradient along the light's direction, its ends
// held where the light stops changing); the rest, the tint of its middle
export function shadePiece(nw, lum) {
  const b = aabb(nw), m = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const flat = () => {
    const t = lum.raw(m.x, m.y);
    for (const key of ['stroke', 'fill', 'fill2', 'hcol']) if (hexToRgb(nw[key])) nw[key] = lum.color(nw[key], t);
  };
  const plain = nw.fill && nw.fill !== 'none' && hexToRgb(nw.fill) && (!nw.grad || nw.grad === 'none') && (!nw.hatch || nw.hatch === 'solid');
  if (!plain) return flat();
  const e = Math.max(0.5, Math.hypot(b.w, b.h) / 100);
  const gx = (lum.raw(m.x + e, m.y) - lum.raw(m.x - e, m.y)) / (2 * e), gy = (lum.raw(m.x, m.y + e) - lum.raw(m.x, m.y - e)) / (2 * e);
  const gl = Math.hypot(gx, gy), d = Math.hypot(b.w, b.h) / 2;
  if (!(gl > 1e-9) || !(d > 0.5)) return flat();
  const ux = gx / gl, uy = gy / gl, t0 = lum.raw(m.x, m.y);
  // along the direction, t goes from t0 - gl*d to t0 + gl*d; the ends stop where it leaves 0..1 (past
  // them the gradient keeps its end color, as the light does)
  let sa = -d, sb = d;
  const tAt = (s) => t0 + gl * s;
  if (tAt(sa) < 0) sa = -t0 / gl;
  if (tAt(sb) > 1) sb = (1 - t0) / gl;
  if (sb - sa < 0.5) return flat();
  const pa = [m.x + ux * sa, m.y + uy * sa], pb = [m.x + ux * sb, m.y + uy * sb];
  // the gradient's ends as fractions of the piece's own box (before its rotation)
  const lb = localBox(nw), lc = boxCenter(lb), un = ([x, y]) => { const q = rotatePoint({ x, y }, lc, -(nw.rot || 0)); return [(q.x - lb.x) / Math.max(lb.w, 1e-6), (q.y - lb.y) / Math.max(lb.h, 1e-6)]; };
  const gp = [...un(pa), ...un(pb)].map((v) => Math.round(v * 1e4) / 1e4);
  if (gp.some((v) => !Number.isFinite(v) || Math.abs(v) > 50)) return flat();
  const base = nw.fill;
  nw.fill = lum.color(base, tAt(sa));
  nw.fill2 = lum.color(base, tAt(sb));
  nw.grad = 'linear';
  nw.gpts = gp;
  delete nw.gang;
}

// ---- the pattern's pieces, in the shape's own space (before its rotation): polygons [[x, y], ...] and
// circles { cx, cy, r }, each with where its middle is (mx, my); line patterns are long bands
function primitives(o, box, cut) {
  const g = o.hgap || 10, w = hatchWidth(g, o.hw), q = g / 4;
  const ox = (o.x ?? Math.min(o.x1, o.x2)) + (o.hox || 0), oy = (o.y ?? Math.min(o.y1, o.y2)) + (o.hoy || 0);
  const out = [];
  const x0 = box.x - g, x1 = box.x + box.w + g, y0 = box.y - g, y1 = box.y + box.h + g;
  const i0 = Math.floor((x0 - ox) / g), i1 = Math.ceil((x1 - ox) / g), j0 = Math.floor((y0 - oy) / g), j1 = Math.ceil((y1 - oy) / g);
  const count = () => { if (out.length > PRIM_MAX) throw new Error('fine'); };
  // a straight band of width w from a to b (square ends, as the pattern's lines), maybe cut into pieces
  const band = (ax, ay, bx, by, ext = w / 2) => {
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) return;
    const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy * (w / 2), ny = ux * (w / 2);
    for (const [s, e, key] of cut(ax, ay, bx, by, len)) {
      const sx = ax + ux * (s - (s <= 0 ? ext : 0.15)), sy = ay + uy * (s - (s <= 0 ? ext : 0.15));
      const ex = ax + ux * (e + (e >= len ? ext : 0.15)), ey = ay + uy * (e + (e >= len ? ext : 0.15));
      out.push({ poly: [[sx + nx, sy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [sx - nx, sy - ny]], mx: (sx + ex) / 2, my: (sy + ey) / 2, key });
    }
    count();
  };
  const kind = o.hatch;
  if (kind === 'horiz' || kind === 'grid') for (let j = j0; j <= j1; j++) band(x0, oy + j * g + g / 2, x1, oy + j * g + g / 2, 0);
  if (kind === 'vert' || kind === 'grid') for (let i = i0; i <= i1; i++) band(ox + i * g + g / 2, y0, ox + i * g + g / 2, y1, 0);
  // diagonals: the lines x + y = const (╱) and x - y = const (╲) through the tiles' corners
  if (kind === 'diag1' || kind === 'cross') {
    for (let k = Math.floor((x0 + y0 - ox - oy) / g) - 1; k <= Math.ceil((x1 + y1 - ox - oy) / g) + 1; k++) {
      const s = ox + oy + k * g; // x + y = s, from the left/top edge to the right/bottom one
      const ax = Math.max(x0, s - y1), bx = Math.min(x1, s - y0);
      if (bx > ax) band(ax, s - ax, bx, s - bx, 0);
    }
  }
  if (kind === 'diag2' || kind === 'cross') {
    for (let k = Math.floor((x0 - y1 - ox + oy) / g) - 1; k <= Math.ceil((x1 - y0 - ox + oy) / g) + 1; k++) {
      const s = ox - oy + k * g; // x - y = s
      const ax = Math.max(x0, s + y0), bx = Math.min(x1, s + y1);
      if (bx > ax) band(ax, ax - s, bx, bx - s, 0);
    }
  }
  if (kind === 'zig') {
    for (let j = j0; j <= j1; j++) {
      const y = oy + j * g;
      for (let i = i0; i <= i1; i++) {
        const x = ox + i * g;
        band(x, y + 3 * q, x + g / 2, y + q);
        band(x + g / 2, y + q, x + g, y + 3 * q);
      }
    }
  }
  if (kind === 'dots') {
    const r = hatchDot(g, o.hw);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { out.push({ circle: { cx: ox + i * g + g / 2, cy: oy + j * g + g / 2, r }, mx: ox + i * g + g / 2, my: oy + j * g + g / 2 }); count(); }
  }
  if (kind === 'checker') {
    const sq = (x, y) => out.push({ poly: [[x, y], [x + g / 2, y], [x + g / 2, y + g / 2], [x, y + g / 2]], mx: x + g / 4, my: y + g / 4 });
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { sq(ox + i * g, oy + j * g); sq(ox + i * g + g / 2, oy + j * g + g / 2); count(); }
  }
  return out;
}

// the closed curves of a Paper result, as lists of nodes
function rings(P, res) {
  if (typeof res.reorient === 'function') res.reorient(false, true);
  const paths = res instanceof P.CompoundPath ? res.children : [res];
  const out = [];
  for (const p of paths) {
    if (!p.segments || p.segments.length < 2 || Math.abs(p.area) < 0.01) continue;
    const n = [];
    for (const sg of p.segments) { const { x, y } = sg.point; n.push(x, y, x + sg.handleIn.x, y + sg.handleIn.y, x + sg.handleOut.x, y + sg.handleOut.y); }
    out.push(n);
  }
  return out;
}

// the ops that turn the pattern of `o` into shapes; a string = why it can't
export function patternOps(o, P, letters = null) {
  const fl = fillLayers(o);
  if (!fl.pat || fl.pcol === 'none') return 'This shape has no pattern to convert';
  const edge = letters?.length ? letters.map((q) => regionItem(P, q)).reduce((u, it) => u.unite(it, { insert: false })) : regionItem(P, o);
  const lb = localBox(o), c = boxCenter(lb), rot = o.rot || 0;
  const lum = lumOf(o);
  // how the pieces are split for the light and shade: linear, at its middle (each half is then one exact
  // gradient); radial, in short pieces that go in bands of the same tint
  const g = o.hgap || 10;
  const seg = lum?.radial ? Math.max(g, Math.min(lb.w, lb.h) / 40) : 0;
  // the color group of a place: none (0), the light's half (-1, 1) or, radial, 40 × its tint (+ white, - black)
  const keyAt = (x, y) => {
    if (!lum) return 0;
    const t = Math.min(1, Math.max(0, lum.local(x, y)));
    return lum.radial ? Math.round(40 * lum.L * (1 - 2 * t)) : t < 0.5 ? -1 : 1;
  };
  const cut = (ax, ay, bx, by, len) => {
    if (!lum) return [[0, len]];
    if (lum.radial) {
      // short steps, and the steps in a row with the same tint as one piece (pieces of one line that
      // touch end to end in the same shape are hard on the cutting)
      const n = Math.max(1, Math.ceil(len / seg)), out = [];
      for (let i = 0; i < n; i++) {
        const s = (len * i) / n, e = (len * (i + 1)) / n, f = (s + e) / 2 / len, key = keyAt(ax + (bx - ax) * f, ay + (by - ay) * f);
        if (out.length && out[out.length - 1][2] === key) out[out.length - 1][1] = e;
        else out.push([s, e, key]);
      }
      return out;
    }
    const ta = lum.local(ax, ay), tb = lum.local(bx, by);
    if ((ta - 0.5) * (tb - 0.5) >= 0 || Math.abs(tb - ta) < 1e-9) return [[0, len]];
    const s = (len * (0.5 - ta)) / (tb - ta);
    return [[0, s], [s, len]];
  };
  let prims;
  try { prims = primitives(o, lb, cut); } catch { return 'This pattern is too fine to convert: make the spacing larger first (Pattern spacing)'; }
  // the groups of pieces that share a color: none (one group), the two halves (linear) or a tint (radial)
  const groups = new Map();
  for (const p of prims) {
    const key = p.key ?? keyAt(p.mx, p.my);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const gid = uid(), base = gParts(o.group), baseRots = gRots(o), gp = gPatch([...base, gid], [...baseRots, rot]);
  const old = fl.base === 'none' && !o.hcol; // old format: the pattern was in the fill color, no background
  const ops = [{ k: 'set', id: o.id, p: { hatch: 'solid', hlum: 0, ...(old ? { fill: 'none' } : {}), ...gp } }];
  const ids = [o.id];
  const made = [];
  for (const [key, list] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    let cur = [], nodesN = 0;
    const flush = () => {
      if (!cur.length) return;
      const parts = cur.map((n) => n.length / 6);
      made.push({ key, o: { type: 'bezier', closed: true, ...nodesPatch(cur.flat(), true, parts.length > 1 ? parts : undefined) } });
      cur = []; nodesN = 0;
    };
    for (let i = 0; i < list.length; i += BATCH) {
      const kids = list.slice(i, i + BATCH).map((p) => (p.circle ? new P.Path.Circle({ center: new P.Point(p.circle.cx, p.circle.cy), radius: p.circle.r, insert: false }) : new P.Path({ segments: p.poly.map(([x, y]) => new P.Point(x, y)), closed: true, insert: false })));
      const item = new P.CompoundPath({ children: kids, insert: false });
      if (rot) item.rotate(rot, new P.Point(c.x, c.y));
      if (!item.bounds.intersects(edge.bounds)) continue;
      for (const r of rings(P, item.intersect(edge, { insert: false }))) {
        if (cur.length && (nodesN + r.length / 6 > NODES_MAX || cur.length >= NODES_MAX)) flush();
        if (r.length / 6 > NODES_MAX) continue; // (one piece that big can't be: the pattern's pieces are small)
        cur.push(r); nodesN += r.length / 6;
      }
    }
    flush();
  }
  if (!made.length) return 'Nothing of the pattern is inside this shape';
  const pa = o.pa ?? 1;
  for (const { key, o: q } of made) {
    const nw = Object.assign(q, { id: uid(), layer: o.layer, stroke: 'none', sw: 1, fill: fl.pcol, dash: 'solid', op: o.op ?? 1, hatch: 'solid', ...gp });
    if (pa < 1) nw.fa = pa;
    if (lum) {
      if (lum.radial) {
        nw.fill = lum.color(fl.pcol, 0.5 - key / (80 * lum.L)); // the band's tint (key = 40 × its strength, + white, - black)
      } else linearHalf(nw, lum, fl.pcol, key < 0);
    }
    ops.push({ k: 'add', o: nw });
    ids.push(nw.id);
  }
  // the shape's outline goes back on top of the pattern (the pattern was drawn under it)
  const lined = o.stroke !== 'none' && (o.type === 'text' ? o.ow > 0 : o.sw > 0 && o.type !== 'line');
  if (lined) {
    const top = { ...clone(o), id: uid(), fill: 'none', hatch: 'solid', hlum: 0, grad: 'none', ...gp };
    for (const key of ['hgap', 'hw', 'hcol', 'hox', 'hoy', 'hlk', 'hlpts', 'hlang', 'pa', 'fill2', 'gang', 'gpts', 'lock']) delete top[key];
    ops.push({ k: 'add', o: top });
    ids.push(top.id);
  }
  // in the stack, all of it sits between the shape and what was above it
  const adds = ops.filter((op) => op.k === 'add');
  adds.forEach((op, i) => { op.o.z = o.z + ((i + 1) * 0.9) / (adds.length + 1); });
  return { ops, ids, n: made.length };
}
// a half of a linear light and shade on a piece: a gradient between the places where the light is at its
// end (t = 0 or 1) and in the middle (t = 0.5), held at its end colors past them (exact)
function linearHalf(nw, lum, col, first) {
  const { g, c, rot } = lum, at = (t) => { const p = rotatePoint({ x: g.x1 + (g.x2 - g.x1) * t, y: g.y1 + (g.y2 - g.y1) * t }, c, rot); return [p.x, p.y]; };
  const [ta, tb] = first ? [0, 0.5] : [0.5, 1];
  const lb = localBox(nw), u = ([x, y]) => [(x - lb.x) / Math.max(lb.w, 1e-6), (y - lb.y) / Math.max(lb.h, 1e-6)];
  const gp = [...u(at(ta)), ...u(at(tb))].map((v) => Math.round(v * 1e4) / 1e4);
  if (gp.some((v) => !Number.isFinite(v) || Math.abs(v) > 50)) {
    // (a piece far smaller than the light: the gradient's ends would be too far away) its own part of it
    nw.fill = col;
    return shadePiece(nw, lum);
  }
  Object.assign(nw, { fill: lum.color(col, ta), fill2: lum.color(col, tb), grad: 'linear', gpts: gp });
}

let busy = false;
export async function explodePattern() {
  const list = selected().filter(canExplodePattern);
  if (!list.length) return toast('Select a shape filled with a pattern');
  if (busy) return;
  busy = true;
  try {
    let P;
    try { P = await loadPaper(); } catch { return toast('Could not load the shape tools'); }
    const ops = [], ids = [];
    for (const o of list) {
      let letters = null;
      if (o.type === 'text') {
        try { letters = ((await textShapeOps(o)) || []).filter((op) => op.k === 'add').map((op) => op.o); } catch { letters = null; }
        if (!letters?.length) continue;
      }
      const r = patternOps(o, P, letters);
      if (typeof r === 'string') return toast(r);
      ops.push(...r.ops); ids.push(...r.ids);
    }
    if (!ops.length || !exec(ops)) return;
    select(ids);
    toast('The pattern is now shapes, in a group with the shape: double-click to pick them');
  } finally { busy = false; }
}
