// ---- Pattern -> shapes: the pattern of the selected shapes (hatching, dots, checkerboard...) becomes
// ordinary shapes, one per line, dot or square (a dot stays a circle and a square or a line a rectangle,
// unless the shape's edge cuts it), all in one new group with the shape (which keeps its background and
// loses the pattern) and, on top, its outline: delete or change any of them. The light and shade of the
// pattern (hlum) stays as it was: each element takes its part of it as a gradient of its own.
// Also the light and shade for Tiling to shapes (shadePiece).
import { HATCHES, isTexture, aabb, boxCenter, fillLayers, lensCarry, gParts, gPatch, gRots, hatchDot, hatchWidth, localBox, lumGeom, lumKind, patNoiseGrain, rotatePoint } from '../shared.js';
import { surfaceMap } from '../surface.js';
import { S, uid } from './state.js';
import { clone, exec } from './ops.js';
import { select, selected } from './selection.js';
import { nodesPatch } from './bezier.js';
import { hexToRgb, rgbToHex } from './color-math.js';
import { canCombine, loadPaper, regionItem } from '../boolean.js';
import { textShapeOps } from './shape-options.js';
import { toast } from './chips.js';

const PRIM_MAX = 60000; // pieces of pattern looked at, at most (a finer pattern: make the spacing larger)
const NODES_MAX = 1900; // nodes in one shape made (a drawing accepts up to 2000)
const EXPLODE_MAX = 10000; // shapes made at once

export const canExplodePattern = (o) => !!o && !!o.hatch && o.hatch !== 'solid' && o.hatch !== 'tile' && !isTexture(o.hatch) && HATCHES.includes(o.hatch) && o.type !== 'tex' && (o.type === 'text' || canCombine(o));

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
  // its outline can't take a gradient: the tint of its middle, as the lines' (it was left untouched)
  if (hexToRgb(nw.stroke)) nw.stroke = lum.color(nw.stroke, t0);
  const base = nw.fill;
  nw.fill = lum.color(base, tAt(sa));
  nw.fill2 = lum.color(base, tAt(sb));
  nw.grad = 'linear';
  nw.gpts = gp;
  delete nw.gang;
}

// ---- the pattern's elements, in the shape's own space (before its rotation): every line, dot and square
// is one element. Each has its outline (poly: [[x, y], ...], or circle { cx, cy, r }), where its middle is
// (mx, my) and, when it is a plain box, the box (rect { cx, cy, w, h, ang }: it can stay a rectangle)
function primitives(o, box, cut) {
  const g = o.hgap || 10, w = hatchWidth(g, o.hw), q = g / 4;
  const ox = (o.x ?? Math.min(o.x1, o.x2)) + (o.hox || 0), oy = (o.y ?? Math.min(o.y1, o.y2)) + (o.hoy || 0);
  const out = [];
  const x0 = box.x - g, x1 = box.x + box.w + g, y0 = box.y - g, y1 = box.y + box.h + g;
  const i0 = Math.floor((x0 - ox) / g), i1 = Math.ceil((x1 - ox) / g), j0 = Math.floor((y0 - oy) / g), j1 = Math.ceil((y1 - oy) / g);
  const count = () => { if (out.length > PRIM_MAX) throw new Error('fine'); };
  // a straight line of width w from a to b (cut where the light and shade needs it: the pieces overlap a hair)
  const band = (ax, ay, bx, by) => {
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) return;
    const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy * (w / 2), ny = ux * (w / 2);
    for (const [s, e] of cut(ax, ay, bx, by, len)) {
      const s1 = s - (s > 0 ? 0.15 : 0), e1 = e + (e < len ? 0.15 : 0);
      const sx = ax + ux * s1, sy = ay + uy * s1, ex = ax + ux * e1, ey = ay + uy * e1;
      out.push({ poly: [[sx + nx, sy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [sx - nx, sy - ny]], mx: (sx + ex) / 2, my: (sy + ey) / 2, line: [[sx, sy], [ex, ey]], lw: w,
        rect: { cx: (sx + ex) / 2, cy: (sy + ey) / 2, w: e1 - s1, h: w, ang: (Math.atan2(uy, ux) * 180) / Math.PI } });
    }
    count();
  };
  const kind = o.hatch;
  if (kind === 'horiz' || kind === 'grid') for (let j = j0; j <= j1; j++) band(x0, oy + j * g + g / 2, x1, oy + j * g + g / 2);
  if (kind === 'vert' || kind === 'grid') for (let i = i0; i <= i1; i++) band(ox + i * g + g / 2, y0, ox + i * g + g / 2, y1);
  // diagonals: the lines x + y = const (╱) and x - y = const (╲) through the tiles' corners
  if (kind === 'diag1' || kind === 'cross') {
    for (let k = Math.floor((x0 + y0 - ox - oy) / g) - 1; k <= Math.ceil((x1 + y1 - ox - oy) / g) + 1; k++) {
      const s = ox + oy + k * g; // x + y = s, from the left/top edge to the right/bottom one
      const ax = Math.max(x0, s - y1), bx = Math.min(x1, s - y0);
      if (bx > ax) band(ax, s - ax, bx, s - bx);
    }
  }
  if (kind === 'diag2' || kind === 'cross') {
    for (let k = Math.floor((x0 - y1 - ox + oy) / g) - 1; k <= Math.ceil((x1 - y0 - ox + oy) / g) + 1; k++) {
      const s = ox - oy + k * g; // x - y = s
      const ax = Math.max(x0, s + y0), bx = Math.min(x1, s + y1);
      if (bx > ax) band(ax, ax - s, bx, bx - s);
    }
  }
  if (kind === 'zig') {
    // a whole zigzag row is one line: its outline is the middle line moved up and down (the corners are
    // square, mitred, as the pattern draws them)
    const k0 = 2 * i0, k1 = 2 * i1 + 2, d = (w / 2) * Math.SQRT2;
    for (let j = j0; j <= j1; j++) {
      const y = oy + j * g, yAt = (x) => { const u = (x - ox) / (g / 2), k = Math.floor(u), f = u - k, ya = y + (k % 2 === 0 ? 3 * q : q), yb = y + (k % 2 === 0 ? q : 3 * q); return ya + (yb - ya) * f; };
      const xa = ox + k0 * (g / 2), xb = ox + k1 * (g / 2);
      for (const [s, e] of cut(xa, y + g / 2, xb, y + g / 2, xb - xa)) {
        const sa = xa + s - (s > 0 ? 0.15 : 0), sb = xa + e + (e < xb - xa ? 0.15 : 0);
        const mid = [[sa, yAt(sa)]];
        for (let k = Math.ceil((sa - ox) / (g / 2)); ox + k * (g / 2) < sb; k++) if (ox + k * (g / 2) > sa) mid.push([ox + k * (g / 2), y + (k % 2 === 0 ? 3 * q : q)]);
        mid.push([sb, yAt(sb)]);
        out.push({ poly: [...mid.map(([x, yy]) => [x, yy - d]), ...[...mid].reverse().map(([x, yy]) => [x, yy + d])], mx: (sa + sb) / 2, my: y + g / 2, line: mid, lw: w });
        count();
      }
    }
  }
  if (kind === 'dots') {
    const r = hatchDot(g, o.hw);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { out.push({ circle: { cx: ox + i * g + g / 2, cy: oy + j * g + g / 2, r }, mx: ox + i * g + g / 2, my: oy + j * g + g / 2 }); count(); }
  }
  if (kind === 'checker') {
    const sq = (x, y) => out.push({ poly: [[x, y], [x + g / 2, y], [x + g / 2, y + g / 2], [x, y + g / 2]], mx: x + g / 4, my: y + g / 4, rect: { cx: x + g / 4, cy: y + g / 4, w: g / 2, h: g / 2, ang: 0 } });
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

const r2 = (v) => Math.round(v * 100) / 100;
const norm = (a) => Math.round(((((a + 180) % 360) + 360) % 360 - 180) * 100) / 100;

// the ops that turn the pattern of `o` into shapes, one per line, dot or square; a string = why it can't
export function patternOps(o, P, letters = null) {
  const fl = fillLayers(o);
  if (!fl.pat || fl.pcol === 'none') return 'This shape has no pattern to convert';
  const edge = letters?.length ? letters.map((q) => regionItem(P, q)).reduce((u, it) => u.unite(it, { insert: false })) : regionItem(P, o);
  const lb = localBox(o), c = boxCenter(lb), rot = o.rot || 0;
  const lum = lumOf(o);
  // with light and shade, a line is cut where the light passes its middle (t = 0.5: white turns to black),
  // so that each piece's own gradient follows it exactly (linear) or closely (radial)
  const seg = Math.max(2 * (o.hgap || 10), Math.min(lb.w, lb.h) / 12);
  const cut = (ax, ay, bx, by, len) => {
    if (!lum) return [[0, len]];
    const n = lum.radial ? 64 : 1, tAt = (f) => lum.local(ax + (bx - ax) * f, ay + (by - ay) * f) - 0.5, at = [0];
    for (let i = 0; i < n; i++) {
      const fa = i / n, fb = (i + 1) / n, ta = tAt(fa), tb = tAt(fb);
      if (ta * tb < 0) at.push(len * (fa + ((fb - fa) * ta) / (ta - tb)));
    }
    at.push(len);
    const out = at.slice(1).map((e, i) => [at[i], e]).filter(([s, e]) => e - s > 0.01);
    // radial: a piece's own gradient is straight, so long lines also go in short pieces (the light turns
    // along them)
    if (!lum.radial) return out;
    return out.flatMap(([s, e]) => { const k = Math.max(1, Math.ceil((e - s) / seg)); return Array.from({ length: k }, (_, i) => [s + ((e - s) * i) / k, s + ((e - s) * (i + 1)) / k]); });
  };
  // The pattern's noise (pnz) goes into the pieces' outlines: each one cut fine and moved by the same noise as on the
  // screen (in the shape's own space, before its outline cuts it and before the lenses). The noise of a surface lens
  // goes on each piece as its own surface lens, the same field continued from piece to piece; for that (and for the
  // pattern's noise) every piece is a curve in the shape's own frame, turned with it. Dew and pores stay on the
  // shape alone (their drops would be laid again on each piece).
  const grain = patNoiseGrain(o), reach = o.pnz > 0 ? o.pnz * grain * 0.9 + 1 : 0;
  const nmap = o.pnz > 0 ? surfaceMap([0, o.pnz, grain, ((o.hsd || 1) * 31 + 7) % 1e6, 0, 0], lb) : null;
  const sfn = Array.isArray(o.sf) && o.sf.length && o.sf[0] === 0 ? o.sf : null;
  const curves = !!(nmap || sfn);
  const noisy = (poly) => {
    let per = 0;
    poly.forEach(([x, y], i) => { const [x2, y2] = poly[(i + 1) % poly.length]; per += Math.hypot(x2 - x, y2 - y); });
    const step = Math.max(grain / 4, per / 500, 0.5), out = [];
    poly.forEach(([x, y], i) => {
      const [x2, y2] = poly[(i + 1) % poly.length], k = Math.max(1, Math.ceil(Math.hypot(x2 - x, y2 - y) / step));
      for (let q = 0; q < k; q++) out.push(nmap(x + ((x2 - x) * q) / k, y + ((y2 - y) * q) / k));
    });
    return out;
  };
  // a line of the pattern (a hatching's, a zigzag's): its middle line cut fine and moved by the noise, then its width
  // put back around it (as on the screen: the line bends, its width stays)
  const noisyLine = (line, w) => {
    let len = 0;
    for (let i = 0; i + 1 < line.length; i++) len += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    const step = Math.max(grain / 4, len / 250, 0.5), mid = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const [x, y] = line[i], [x2, y2] = line[i + 1], k = Math.max(1, Math.ceil(Math.hypot(x2 - x, y2 - y) / step));
      for (let q = 0; q < k; q++) mid.push(nmap(x + ((x2 - x) * q) / k, y + ((y2 - y) * q) / k));
    }
    mid.push(nmap(...line[line.length - 1]));
    const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
    const up = [], down = [];
    mid.forEach((pt, i) => {
      const n1 = nrm(mid[Math.max(0, i - 1)], mid[Math.max(1, i)]), n2 = nrm(mid[Math.min(i, mid.length - 2)], mid[Math.min(i + 1, mid.length - 1)]);
      let mx = n1[0] + n2[0], my = n1[1] + n2[1];
      const l = Math.hypot(mx, my) || 1;
      mx /= l; my /= l;
      const r = w / 2 / Math.max(0.35, mx * n1[0] + my * n1[1]); // (a corner: mitred, within reason)
      up.push([pt[0] + mx * r, pt[1] + my * r]);
      down.push([pt[0] - mx * r, pt[1] - my * r]);
    });
    return [...up, ...down.reverse()];
  };
  let prims;
  try { prims = primitives(o, reach ? { x: lb.x - reach, y: lb.y - reach, w: lb.w + 2 * reach, h: lb.h + 2 * reach } : lb, cut); } catch { return 'This pattern is too fine to convert: make the spacing larger first (Spacing, in Styles > Pattern)'; }
  const gid = uid(), base = gParts(o.group), baseRots = gRots(o), gp = gPatch([...base, gid], [...baseRots, rot]);
  const old = fl.base === 'none' && !o.hcol; // old format: the pattern was in the fill color, no background
  const lens = lensCarry(o);
  const ops = [{ k: 'set', id: o.id, p: { hatch: 'solid', hlum: 0, ...(o.pnz > 0 ? { pnz: 0 } : {}), ...(old ? { fill: 'none' } : {}), ...gp, ...(lens ? lens.self : {}) } }];
  const ids = [o.id];
  const pa = o.pa ?? 1;
  const paint = { stroke: 'none', sw: 1, fill: fl.pcol, dash: 'solid', op: o.op ?? 1, hatch: 'solid', ...(pa < 1 ? { fa: pa } : {}) };
  const turn = (x, y) => (rot ? rotatePoint({ x, y }, c, rot) : { x, y });
  let n = 0;
  const add = (nw) => {
    Object.assign(nw, { id: uid(), layer: o.layer, ...paint, ...gp });
    if (lum) shadePiece(nw, lum);
    if (lens) nw.gw = lens.put(nw); // bent like the pattern was
    if (nw.sfAt) { nw.sf = [0, sfn[1], sfn[2], sfn[3], r2(sfn[4] + nw.sfAt.x - lb.x), r2(sfn[5] + nw.sfAt.y - lb.y)]; delete nw.sfAt; }
    ops.push({ k: 'add', o: nw });
    ids.push(nw.id);
    n++;
  };
  // a curve made in the page (nodes: x, y pairs) as one in the shape's own frame, turned with the shape: its nodes
  // turned back around the shape's center, then moved to where its own center lands, with the shape's angle
  const framed = (np) => {
    if (!rot) return { ...np, sfAt: { x: np.x, y: np.y } };
    const back = np.nodes.map((v, i, a) => (i % 2 ? rotatePoint({ x: a[i - 1], y: v }, c, -rot).y : rotatePoint({ x: v, y: a[i + 1] }, c, -rot).x));
    const q = nodesPatch(back, true, np.parts), b = localBox({ type: 'bezier', closed: true, ...q }), cp = boxCenter(b), to = rotatePoint(cp, c, rot);
    const dx = to.x - cp.x, dy = to.y - cp.y;
    return { ...nodesPatch(back.map((v, i) => v + (i % 2 ? dy : dx)), true, np.parts), rot, sfAt: { x: b.x, y: b.y } };
  };
  for (const p of prims) {
    const pts = nmap && p.line ? noisyLine(p.line, p.lw) : nmap ? noisy(p.circle ? Array.from({ length: 16 }, (_, k) => [p.circle.cx + p.circle.r * Math.cos((k * Math.PI) / 8), p.circle.cy + p.circle.r * Math.sin((k * Math.PI) / 8)]) : p.poly) : p.poly;
    const item = p.circle && !nmap ? new P.Path.Circle({ center: new P.Point(p.circle.cx, p.circle.cy), radius: p.circle.r, insert: false }) : new P.Path({ segments: pts.map(([x, y]) => new P.Point(x, y)), closed: true, insert: false });
    if (nmap && p.circle) item.smooth({ type: 'continuous' });
    let whole = item;
    // (a line's outline folds over itself inside its corners: made one plain outline, or the folds would be holes)
    if (nmap && p.line) { item.fillRule = 'nonzero'; try { whole = item.unite(undefined, { insert: false }); } catch { whole = item; } }
    if (rot) whole.rotate(rot, new P.Point(c.x, c.y));
    if (!whole.bounds.intersects(edge.bounds)) continue;
    const crosses = whole.getIntersections(edge).length > 0;
    if (!crosses && !curves) {
      if (!edge.contains(whole.firstSegment.point)) continue; // all outside
      // all inside: it stays a plain dot (ellipse) or box (rectangle) when it is one
      if (p.circle) {
        const q = turn(p.circle.cx, p.circle.cy), r = p.circle.r;
        add({ type: 'ellipse', x: r2(q.x - r), y: r2(q.y - r), w: r2(2 * r), h: r2(2 * r) });
        continue;
      }
      if (p.rect && p.rect.w >= 1 && p.rect.h >= 1) {
        const q = turn(p.rect.cx, p.rect.cy), { w, h } = p.rect, a = norm(p.rect.ang + rot);
        add({ type: 'rect', x: r2(q.x - w / 2), y: r2(q.y - h / 2), w: r2(w), h: r2(h), ...(a ? { rot: a } : {}) });
        continue;
      }
    }
    if (!crosses && !edge.contains(whole.firstSegment.point)) continue; // all outside
    const rs = crosses ? rings(P, whole.intersect(edge, { insert: false })) : rings(P, whole);
    if (!rs.length || rs.some((r) => r.length / 6 > NODES_MAX)) continue;
    const np = nodesPatch(rs.flat(), true, rs.length > 1 ? rs.map((r) => r.length / 6) : undefined);
    const piece = { type: 'bezier', closed: true, ...(sfn ? framed(np) : np) };
    if (!sfn) delete piece.sfAt;
    add(piece);
  }
  if (!n) return 'Nothing of the pattern is inside this shape';
  if (n > EXPLODE_MAX) return `Too many shapes: the pattern would make ${n} (at most ${EXPLODE_MAX}). Make the spacing larger first (Spacing, in Styles > Pattern)`;
  // the shape's outline goes back on top of the pattern (the pattern was drawn under it)
  const lined = o.stroke !== 'none' && (o.type === 'text' ? o.ow > 0 : o.sw > 0 && o.type !== 'line');
  if (lined) {
    const top = { ...clone(o), id: uid(), fill: 'none', hatch: 'solid', hlum: 0, grad: 'none', ...gp, ...(lens ? lens.self : {}) };
    for (const key of ['hgap', 'hw', 'hcol', 'pfix', 'hox', 'hoy', 'hlk', 'hlpts', 'hlang', 'pa', 'fill2', 'gang', 'gpts', 'lock']) delete top[key];
    ops.push({ k: 'add', o: top });
    ids.push(top.id);
  }
  // in the stack, all of it sits between the shape and what was above it
  const adds = ops.filter((op) => op.k === 'add');
  adds.forEach((op, i) => { op.o.z = o.z + ((i + 1) * 0.9) / (adds.length + 1); });
  return { ops, ids, n };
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
    toast('Each line, dot or square of the pattern is now a shape, in a group with the shape: double-click to pick one');
  } finally { busy = false; }
}
