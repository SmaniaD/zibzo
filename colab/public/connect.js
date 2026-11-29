// connect.js — connectors: the ends of a line/arrow attached to another object.
//
// On the line, `c1` (start) and `c2` (end) say what each end is attached to:
//   ''            loose (the usual format)
//   [id]          attached to the object, "floating": the end sits on its border, where
//                 the line coming from its middle toward the other end crosses it
//   [id, u, v]    attached to a fixed point of the object: u, v = fractions of its box, before
//                 rotation (0 to 1 = from one edge to the other); rotates and stretches with it
//   [id, u, v, dx, dy]  linked by the magnet (the on-screen way to link): the point (u, v) of the border
//                 nearest the end and the distance to it (dx, dy, in the object's rotated frame).
//                 The end stays where it was; afterwards it follows the object keeping that distance.
// x1, y1, x2, y2 are still really stored (the exports and anything that doesn't know connectors
// see an ordinary line); whoever changes an object recomputes the lines attached to it (app.js, derived).

import { bezierNodes, bezierSegments, boxCenter, cubicAt, lineCurve, localBox, pathPoints, rectRadius, rotatePoint } from './shared.js';

const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// can it receive an end? (any object except another line)
export const canHold = (o) => !!o && o.type !== 'line';
export const attachedTo = (l, id) => (Array.isArray(l.c1) && l.c1[0] === id) || (Array.isArray(l.c2) && l.c2[0] === id);
export const isConnector = (o) => !!o && o.type === 'line' && (Array.isArray(o.c1) || Array.isArray(o.c2));
// Objects copied with new ids (opening a file inside the drawing): attached ends move
// to the new ids (newId: Map old id -> new); ends attached to something left out come loose
export function remapHolds(o, newId) {
  for (const e of ['c1', 'c2']) if (Array.isArray(o[e])) o[e] = newId.has(o[e][0]) ? [newId.get(o[e][0]), ...o[e].slice(1)] : '';
  return o;
}

// The outline in the object's frame (without rotation): points [x, y, ...], closed.
// Rectangle (with rounded corners), ellipse, curve and pen stroke follow the drawing;
// text, formula and image use the box.
function localOutline(o) {
  const b = localBox(o), out = [];
  if (o.type === 'ellipse') {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    for (let i = 0; i < 72; i++) { const a = (i / 72) * 2 * Math.PI; out.push(cx + (b.w / 2) * Math.cos(a), cy + (b.h / 2) * Math.sin(a)); }
    return { pts: out, closed: true };
  }
  if (o.type === 'rect' && rectRadius(o) > 0) {
    const r = rectRadius(o), C = [[b.x + b.w - r, b.y + r, -90], [b.x + b.w - r, b.y + b.h - r, 0], [b.x + r, b.y + b.h - r, 90], [b.x + r, b.y + r, 180]];
    for (const [cx, cy, a0] of C) for (let i = 0; i <= 8; i++) { const a = ((a0 + (i * 90) / 8) * Math.PI) / 180; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    return { pts: out, closed: true };
  }
  if (o.type === 'bezier') {
    const n = bezierNodes(o);
    for (const s of bezierSegments(n, o.closed, o.parts)) {
      if (!out.length || out[out.length - 2] !== s[0] || out[out.length - 1] !== s[1]) { if (out.length) out.push(NaN, NaN); out.push(s[0], s[1]); }
      const straight = s[2] === s[0] && s[3] === s[1] && s[4] === s[6] && s[5] === s[7];
      const N = straight ? 1 : 16;
      for (let i = 1; i <= N; i++) { const t = i / N; out.push(cubicAt(s[0], s[2], s[4], s[6], t), cubicAt(s[1], s[3], s[5], s[7], t)); }
    }
    return { pts: out, closed: !!o.closed || (o.parts?.length > 1) };
  }
  if (o.type === 'path' && o.pts.length >= 4) return { pts: pathPoints(o), closed: false };
  out.push(b.x, b.y, b.x + b.w, b.y, b.x + b.w, b.y + b.h, b.x, b.y + b.h);
  return { pts: out, closed: true };
}

// The outline in the drawing, as segments [ax, ay, bx, by] (the holes and pieces of a combined curve
// are separated by NaN), plus what is used most: box, center, angle.
export function outlineOf(o) {
  const { pts, closed } = localOutline(o), b = localBox(o), c = boxCenter(b), rot = o.rot || 0;
  const W = [];
  for (let i = 0; i < pts.length; i += 2) {
    if (Number.isNaN(pts[i])) { W.push(NaN, NaN); continue; }
    const p = rotatePoint({ x: pts[i], y: pts[i + 1] }, c, rot);
    W.push(p.x, p.y);
  }
  const segs = [];
  let start = 0;
  const flush = (end) => {
    for (let i = start; i + 3 < end; i += 2) segs.push([W[i], W[i + 1], W[i + 2], W[i + 3]]);
    if (closed && end - start >= 6) segs.push([W[end - 2], W[end - 1], W[start], W[start + 1]]);
  };
  for (let i = 0; i <= W.length; i += 2) if (i === W.length || Number.isNaN(W[i])) { flush(i); start = i + 2; }
  return { segs, closed, b, c, rot };
}

// the fixed point [id, u, v] in the drawing
function fixedPoint(o, u, v) {
  const b = localBox(o), c = boxCenter(b);
  return rotatePoint({ x: b.x + u * b.w, y: b.y + v * b.h }, c, o.rot || 0);
}

// Where the ray starting at `from` in direction `dir` leaves the shape (the last crossing
// with the outline up to distance `far`); null if it doesn't cross.
function exitPoint(ol, from, dir, far) {
  let best = -1;
  for (const [ax, ay, bx, by] of ol.segs) {
    const ex = bx - ax, ey = by - ay, den = dir.x * ey - dir.y * ex;
    if (Math.abs(den) < 1e-12) continue;
    const wx = ax - from.x, wy = ay - from.y;
    const t = (wx * ey - wy * ex) / den, s = (wx * dir.y - wy * dir.x) / den;
    if (s >= -1e-9 && s <= 1 + 1e-9 && t > 1e-9 && t <= far && t > best) best = t;
  }
  return best < 0 ? null : best;
}

// the gap between the end and the shape: half its stroke width (the end touches the stroke)
const edgePad = (o) => (o.stroke !== 'none' && o.type !== 'text' && o.type !== 'tex' ? (o.sw || 0) / 2 : 0);

// Where the two ends of line `l` are now, given what they hold on to. Returns
// { x1, y1, x2, y2 } (only with the ends attached to something that exists).
export function connectorEnds(doc, l) {
  const tgt = (c) => (Array.isArray(c) && canHold(doc.objects[c[0]]) && c[0] !== l.id ? doc.objects[c[0]] : null);
  const o1 = tgt(l.c1), o2 = tgt(l.c2);
  if (!o1 && !o2) return null;
  // the "anchor" of each end: the fixed point, the middle of the object (floating) or the loose end itself
  const anchor = (o, c, x, y) => {
    if (!o) return { p: { x, y }, float: false };
    if (c.length === 3) return { p: fixedPoint(o, c[1], c[2]), float: false };
    if (c.length === 5) { const q = fixedPoint(o, c[1], c[2]), d = rotatePoint({ x: c[3], y: c[4] }, { x: 0, y: 0 }, o.rot || 0); return { p: { x: q.x + d.x, y: q.y + d.y }, float: false }; }
    return { p: boxCenter(localBox(o)), float: true, o };
  };
  const A = anchor(o1, l.c1, l.x1, l.y1), B = anchor(o2, l.c2, l.x2, l.y2);
  // both ends floating on the same object: they would land in the same place; the end one uses the middle
  if (A.float && B.float && A.o === B.o) B.float = false;
  let p1 = A.p, p2 = B.p;
  if (A.float || B.float) {
    // the direction the line leaves each anchor (on an arc, the tangent, not the chord)
    const cv = lineCurve({ x1: A.p.x, y1: A.p.y, x2: B.p.x, y2: B.p.y, bend: l.bend || 0 });
    const len = cv.len;
    if (len > 1e-6) {
      const e = Math.min(len / 100, 1);
      const dir = (p, q) => { const d = Math.hypot(q.x - p.x, q.y - p.y) || 1; return { x: (q.x - p.x) / d, y: (q.y - p.y) / d }; };
      const clip = (an, toward) => {
        const ol = outlineOf(an.o), d = dir(an.p, toward);
        const t = exitPoint(ol, an.p, d, len * 4 + 1e4);
        if (t === null) return an.p;
        const tt = t + edgePad(an.o);
        return { x: an.p.x + d.x * tt, y: an.p.y + d.y * tt };
      };
      if (A.float) p1 = clip(A, cv.at(e));
      if (B.float) p2 = clip(B, cv.at(len - e));
    }
  }
  const out = {};
  if (o1) { out.x1 = r2(p1.x); out.y1 = r2(p1.y); }
  if (o2) { out.x2 = r2(p2.x); out.y2 = r2(p2.y); }
  return out;
}

// the changes to x1..y2 the line needs to follow what it holds (null = nothing changes)
export function connectorPatch(doc, l) {
  const e = connectorEnds(doc, l);
  if (!e) return null;
  const p = {};
  for (const k in e) if (Math.abs(e[k] - l[k]) > 0.005) p[k] = e[k];
  return Object.keys(p).length ? p : null;
}

// the border point the end is linked to (floating: the middle of the object)
export const holdPoint = (o, c) => (c.length >= 3 ? fixedPoint(o, c[1], c[2]) : boxCenter(localBox(o)));

// ---- magnet: link the end at `p` to object o, without moving the end
export function holdFor(o, p) {
  const b = localBox(o), ol = outlineOf(o), n = nearestOnOutline(ol, p);
  const q = n.q || boxCenter(b), l = rotatePoint(q, ol.c, -ol.rot);
  const u = b.w > 0 ? r4((l.x - b.x) / b.w) : 0.5, v = b.h > 0 ? r4((l.y - b.y) / b.h) : 0.5;
  const a = fixedPoint(o, u, v), d = rotatePoint({ x: p.x - a.x, y: p.y - a.y }, { x: 0, y: 0 }, -(o.rot || 0));
  return [o.id, u, v, r2(d.x), r2(d.y)];
}

// the object that receives the magnet dropped at `p`: the topmost one with `p` inside or within tol of the border
export function objectAtPoint(objs, p, tol) {
  for (const o of objs) {
    if (!canHold(o)) continue;
    const ol = outlineOf(o), n = nearestOnOutline(ol, p);
    if ((n.q && n.d <= tol) || inside(o, ol, p)) return o;
  }
  return null;
}

// ---- attach: where the end dragged to `p` would attach

// points that "pull" the end: corners and side midpoints; on a curve, the nodes
export function sitesOf(o) {
  const b = localBox(o), c = boxCenter(b), rot = o.rot || 0, out = [];
  const at = (x, y) => out.push(rotatePoint({ x, y }, c, rot));
  if (o.type === 'bezier') {
    const n = bezierNodes(o);
    if (n.length / 6 <= 60) for (let i = 0; i < n.length; i += 6) at(n[i], n[i + 1]);
  } else if (o.type === 'path') {
    const p = pathPoints(o);
    at(p[0], p[1]); at(p[p.length - 2], p[p.length - 1]);
  } else if (o.type === 'ellipse') {
    at(b.x + b.w / 2, b.y); at(b.x + b.w, b.y + b.h / 2); at(b.x + b.w / 2, b.y + b.h); at(b.x, b.y + b.h / 2);
  } else {
    const r = o.type === 'rect' ? rectRadius(o) : 0;
    at(b.x + b.w / 2, b.y); at(b.x + b.w, b.y + b.h / 2); at(b.x + b.w / 2, b.y + b.h); at(b.x, b.y + b.h / 2);
    if (!r) { at(b.x, b.y); at(b.x + b.w, b.y); at(b.x + b.w, b.y + b.h); at(b.x, b.y + b.h); }
  }
  return out;
}

function nearestOnOutline(ol, p) {
  let best = null, bd = Infinity;
  for (const [ax, ay, bx, by] of ol.segs) {
    const ex = bx - ax, ey = by - ay, L = ex * ex + ey * ey;
    const t = L > 0 ? Math.max(0, Math.min(1, ((p.x - ax) * ex + (p.y - ay) * ey) / L)) : 0;
    const q = { x: ax + ex * t, y: ay + ey * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) { bd = d; best = q; }
  }
  return { q: best, d: bd };
}

function inside(o, ol, p) {
  if (!ol.closed) { // open stroke: use the box
    const q = rotatePoint(p, ol.c, -ol.rot);
    return q.x >= ol.b.x && q.x <= ol.b.x + ol.b.w && q.y >= ol.b.y && q.y <= ol.b.y + ol.b.h;
  }
  let n = 0;
  for (const [ax, ay, bx, by] of ol.segs) {
    if ((ay > p.y) !== (by > p.y) && p.x < ax + ((p.y - ay) * (bx - ax)) / (by - ay)) n++;
  }
  return n % 2 === 1;
}

// Looks for where to attach the end at `p`, among `objs` (topmost first). `tol` is the
// distance (in the drawing) that still counts as "on the border". Near a corner/side midpoint,
// the end goes to it; near the border, it takes the border point (fixed point); inside the shape,
// it floats. Returns { o, c (the c1/c2 value), p (where the end goes), float } or null.
export function findHold(objs, p, tol) {
  for (const o of objs) {
    if (!canHold(o)) continue;
    const b = localBox(o);
    if (!(b.w >= 0 && b.h >= 0)) continue;
    const ol = outlineOf(o);
    let q = null;
    let sd = tol;
    for (const s of sitesOf(o)) { const d = Math.hypot(s.x - p.x, s.y - p.y); if (d <= sd) { sd = d; q = s; } }
    if (!q) { const n = nearestOnOutline(ol, p); if (n.q && n.d <= tol) q = n.q; }
    if (q) {
      const l = rotatePoint(q, ol.c, -ol.rot);
      const u = b.w > 0 ? r4((l.x - b.x) / b.w) : 0.5, v = b.h > 0 ? r4((l.y - b.y) / b.h) : 0.5;
      return { o, c: [o.id, u, v], p: fixedPoint(o, u, v), float: false };
    }
    if (inside(o, ol, p)) return { o, c: [o.id], p: boxCenter(b), float: true };
  }
  return null;
}
