// snap.js — snap to grid and align (smart guides)
// (moved out of app.js; the parts connect through import/export, see app.js)

import { aabb, unionBox } from '../shared.js';
import { el, store } from '../ui.js';
import { S, actionButtons, r2, toScreen } from './state.js';
import { unitOf } from './groups.js';
import { inFocus, layerOf, seenBox } from './render.js';
import { ov } from './selection.js';
import { toast } from './chips.js';

// ---- snap to grid: with the option on, vertices only stop at the crossings of the
// small grid (8) or the large one (80). It is a preference of whoever draws, kept in this browser.

export const GRID = { minor: 8, major: 80 };
export const snapStep = () => GRID[S.snap] || 0;
export const snapN = (v) => { const s = snapStep(); return s ? Math.round(v / s) * s : v; };
export const snapPt = (p) => (snapStep() ? { x: snapN(p.x), y: snapN(p.y) } : p);

// ---- align (smart guides): with the option on, whatever is dragged or created snaps to the
// edges and centers of the other objects and also to equal spacings (in the middle between the
// neighbors, or with the same space that already exists between two other objects). The guides show:
// - a solid line where an edge or center matches another's (at most two per axis, those
//   of the nearest objects; on a tie, those of the same size and the same level);
// - the distance to the visible neighbor on each side (left, right, top, bottom): only what
//   faces it, in the same band, with no other object in between; a zero or very far measure disappears;
//   the farther, the fainter;
// - equal spacings in another color, together with the reference space.
// What counts is the axis-aligned box (a rotated object counts by its bounding box); a whole
// group counts as a single block. The guides belong only to this screen (they don't go into the drawing); the
// preference stays in this browser.
const ALIGN_PX = 6; // attraction distance, in screen pixels
const ALIGN_COLOR = '#d6336c';
const EQUAL_COLOR = '#1098ad'; // equal spacings
const boxXs = (b) => [b.x, b.x + b.w / 2, b.x + b.w];
const boxYs = (b) => [b.y, b.y + b.h / 2, b.y + b.h];

// the boxes of the other visible objects (and of each whole group), except those in `skip`.
// `solid` are the blocks that count for measuring (a whole group instead of its members);
// `pairs`, the spaces that already exist between neighbors; `layer`, the level of what is moving.
export function alignTargets(skip = new Set(), layer = S.layer) {
  if (!S.align) return null;
  const out = [], groups = new Map(), glayer = new Map(), broken = new Set();
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    const u = unitOf(o); // (a whole group: the outer one, or in the isolation tab one level down)
    if (skip.has(id)) { if (u) broken.add(u); continue; }
    if (o.cmp || !layerOf(o.layer)?.visible || !inFocus(o)) continue;
    const b = seenBox(o); // (as it shows: cut down to its mask; a mask itself is no target)
    if (!b || !Number.isFinite(b.x + b.y + b.w + b.h)) continue;
    out.push({ ...b, grp: u, layer: o.layer });
    if (u) { groups.set(u, unionBox(groups.get(u), b)); glayer.set(u, o.layer); }
  }
  for (const t of out) t.inGroup = !!t.grp && !broken.has(t.grp);
  for (const [g, b] of groups) if (!broken.has(g)) out.push({ ...b, layer: glayer.get(g) });
  const list = out.map((b) => ({ ...b, xs: boxXs(b), ys: boxYs(b) }));
  list.layer = layer;
  list.solid = list.filter((t) => !t.inGroup);
  list.pairs = spacingPairs(list.solid);
  return list;
}

// how much the bands of a and c overlap (> 0: one faces the other on that axis)
const overlapX = (a, c) => Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x);
const overlapY = (a, c) => Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y);

// the space between a and c on the given axis: the facing edges (e1 of a, e2 of c), the height of the
// measure line (mid, in the middle of the common band) and how far the extension lines go (s0..s1)
function gapInfo(a, c, axis) {
  const X = axis === 'x';
  const ap = X ? a.x : a.y, as = X ? a.w : a.h, cp = X ? c.x : c.y, cs = X ? c.w : c.h;
  const aq = X ? a.y : a.x, ar = X ? a.h : a.w, cq = X ? c.y : c.x, cr = X ? c.h : c.w;
  const after = cp >= ap + as;
  const e1 = after ? ap + as : ap, e2 = after ? cp : cp + cs;
  const lo = Math.max(aq, cq), hi = Math.min(aq + ar, cq + cr);
  return { axis, e1, e2, gap: Math.abs(e2 - e1), mid: (lo + hi) / 2, s0: Math.min(aq, cq), s1: Math.max(aq + ar, cq + cr) };
}

// is another object crossing the measure's path?
function gapBlocked(s, a, c, solid) {
  const lo = Math.min(s.e1, s.e2), hi = Math.max(s.e1, s.e2);
  return solid.some((u) => u !== a && u !== c && (s.axis === 'x'
    ? u.x < hi && u.x + u.w > lo && u.y < s.mid && u.y + u.h > s.mid
    : u.y < hi && u.y + u.h > lo && u.x < s.mid && u.x + u.w > s.mid));
}

// the visible neighbor on each side of b: in the same band, the nearest, with nobody in between
function sideNeighbors(b, solid) {
  const out = { left: null, right: null, up: null, down: null };
  for (const t of solid) {
    const ox = overlapX(b, t), oy = overlapY(b, t);
    if (ox > 0 && oy > 0) continue;
    let side = null, gap = 0;
    if (oy > 0 && t.x >= b.x + b.w) { side = 'right'; gap = t.x - (b.x + b.w); }
    else if (oy > 0 && t.x + t.w <= b.x) { side = 'left'; gap = b.x - (t.x + t.w); }
    else if (ox > 0 && t.y >= b.y + b.h) { side = 'down'; gap = t.y - (b.y + b.h); }
    else if (ox > 0 && t.y + t.h <= b.y) { side = 'up'; gap = b.y - (t.y + t.h); }
    if (side && (!out[side] || gap < out[side].gap)) out[side] = { t, gap };
  }
  for (const side in out) {
    const n = out[side];
    if (!n) continue;
    const s = gapInfo(b, n.t, side === 'left' || side === 'right' ? 'x' : 'y');
    out[side] = gapBlocked(s, null, n.t, solid) ? null : { ...s, t: n.t, side };
  }
  return out;
}

// the spaces that already exist between neighbors (each object with the one to its right and below)
function spacingPairs(solid) {
  const pairs = [];
  if (solid.length > 300) return pairs; // drawing too crowded: not worth computing
  for (const a of solid) {
    let r = null, d = null;
    for (const c of solid) {
      if (c === a || (overlapX(a, c) > 0 && overlapY(a, c) > 0)) continue;
      if (overlapY(a, c) > 0 && c.x >= a.x + a.w && (!r || c.x < r.x)) r = c;
      if (overlapX(a, c) > 0 && c.y >= a.y + a.h && (!d || c.y < d.y)) d = c;
    }
    for (const [c, axis] of [[r, 'x'], [d, 'y']]) {
      if (!c) continue;
      const s = gapInfo(a, c, axis);
      if (s.gap > 0 && !gapBlocked(s, a, c, solid)) pairs.push({ ...s, a, c });
    }
  }
  return pairs;
}

// how much to move so that one of the `mine` lines falls on one of the targets' lines (or null)
function bestSnap(mine, targets, key, tol) {
  let best = null;
  for (const t of targets) for (const v of t[key]) for (const m of mine) {
    const d = v - m;
    if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best;
}

// how much to move to get equal spaces: in the middle between the neighbors on both sides, or
// with the same space that already exists between two other objects (or null)
function spacingSnap(b, targets, axis, tol) {
  const n = sideNeighbors(b, targets.solid), X = axis === 'x';
  const before = X ? n.left : n.up, after = X ? n.right : n.down;
  const pos = X ? b.x : b.y, size = X ? b.w : b.h;
  const end = (t) => (X ? t.x + t.w : t.y + t.h), start = (t) => (X ? t.x : t.y);
  const cands = [];
  if (before && after) cands.push((end(before.t) + start(after.t) - size) / 2 - pos);
  for (const p of targets.pairs) {
    if (p.axis !== axis) continue;
    if (before) cands.push(end(before.t) + p.gap - pos);
    if (after) cands.push(start(after.t) - p.gap - (pos + size));
  }
  let best = null;
  for (const d of cands) if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  return best;
}

// box `b` (already where you want to put it) → the offset that snaps it; fx/fy: axes that may move
export function alignBox(b, targets, fx = true, fy = true) {
  const tol = ALIGN_PX / S.view.k;
  const pick = (a, c) => (a === null ? c : c === null ? a : Math.abs(c) < Math.abs(a) - 1e-9 ? c : a);
  const dx = fx ? pick(bestSnap(boxXs(b), targets, 'xs', tol), spacingSnap(b, targets, 'x', tol)) : null;
  const bx = { ...b, x: b.x + (dx ?? 0) };
  const dy = fy ? pick(bestSnap(boxYs(b), targets, 'ys', tol), spacingSnap(bx, targets, 'y', tol)) : null;
  return { dx: dx ?? 0, dy: dy ?? 0, sx: dx !== null, sy: dy !== null };
}

// a loose point (the corner of a figure being drawn) snaps to the others' lines
export function alignPoint(p, targets) {
  const tol = ALIGN_PX / S.view.k;
  const dx = bestSnap([p.x], targets, 'xs', tol), dy = bestSnap([p.y], targets, 'ys', tol);
  return { x: p.x + (dx ?? 0), y: p.y + (dy ?? 0), sx: dx !== null, sy: dy !== null };
}

export function clearGuides() { ov.guides.textContent = ''; }

// draws the guides of box `b` (world) in screen coordinates, over any background:
// each stroke has a light outline underneath and the measure goes on a filled label
export function drawGuides(b, targets) {
  clearGuides();
  if (!targets || !b) return;
  const k = S.view.k, eps = 0.5 / k, tick = 4 / k;
  let g = ov.guides, color = ALIGN_COLOR;
  const seg = (a, c, dash = true) => {
    const p = toScreen(a), q = toScreen(c), d = `M${r2(p.x)} ${r2(p.y)}L${r2(q.x)} ${r2(q.y)}`;
    el('path', { d, stroke: 'rgba(255,255,255,0.8)', 'stroke-width': 3.5, fill: 'none', 'stroke-linecap': 'round' }, g);
    el('path', { d, stroke: color, 'stroke-width': 1.5, fill: 'none', 'stroke-dasharray': dash ? '5 4' : null }, g);
  };
  const label = (at, value) => {
    const s = toScreen(at), txt = String(Math.round(value));
    const w = 8 + 7 * txt.length;
    el('rect', { x: r2(s.x - w / 2), y: r2(s.y - 9), width: w, height: 18, rx: 4, fill: color, stroke: 'rgba(255,255,255,0.9)', 'stroke-width': 1 }, g);
    el('text', { x: r2(s.x), y: r2(s.y + 4), 'font-size': 11, 'font-weight': 'bold', fill: 'white', 'text-anchor': 'middle', 'font-family': 'Helvetica, Arial, sans-serif' }, g).textContent = txt;
  };
  // a measure: the line with the little ticks and the value; `ext` = with dashed extension lines
  const measure = (s, ext) => {
    const P = (u, w) => (s.axis === 'x' ? { x: u, y: w } : { x: w, y: u });
    if (ext) { seg(P(s.e1, s.s0), P(s.e1, s.s1)); seg(P(s.e2, s.s0), P(s.e2, s.s1)); }
    seg(P(s.e1, s.mid), P(s.e2, s.mid), false);
    seg(P(s.e1, s.mid - tick), P(s.e1, s.mid + tick), false);
    seg(P(s.e2, s.mid - tick), P(s.e2, s.mid + tick), false);
    const len = String(Math.round(s.gap)).length;
    label(s.axis === 'x' ? { x: (s.e1 + s.e2) / 2, y: s.mid - 14 / k } : { x: s.mid + (14 + 3.5 * len) / k, y: (s.e1 + s.e2) / 2 }, s.gap);
  };

  // 1) alignments: at most two per axis, with the nearest objects (on a position
  // tie, the one of the same size and same level)
  const boxDist = (t) => Math.hypot(Math.max(0, t.x - (b.x + b.w), b.x - (t.x + t.w)), Math.max(0, t.y - (b.y + b.h), b.y - (t.y + t.h)));
  const rank = (t) => (Math.abs(t.w - b.w) < 0.5 && Math.abs(t.h - b.h) < 0.5 ? 2 : 0) + (t.layer === targets.layer ? 1 : 0);
  for (const axis of ['x', 'y']) {
    const hits = [];
    for (const v of axis === 'x' ? boxXs(b) : boxYs(b)) {
      let best = null;
      for (const t of targets) {
        if (!t[axis + 's'].some((u) => Math.abs(u - v) < eps)) continue;
        const c = { v, t, d: boxDist(t), r: rank(t) };
        if (!best || c.d < best.d - eps || (Math.abs(c.d - best.d) <= eps && c.r > best.r)) best = c;
      }
      if (best) hits.push(best);
    }
    hits.sort((p, q) => p.d - q.d || q.r - p.r).slice(0, 2).forEach(({ v, t }) => {
      if (axis === 'x') seg({ x: v, y: Math.min(b.y, t.y) }, { x: v, y: Math.max(b.y + b.h, t.y + t.h) }, false);
      else seg({ x: Math.min(b.x, t.x), y: v }, { x: Math.max(b.x + b.w, t.x + t.w), y: v }, false);
    });
  }

  // 2) distances to the visible neighbor on each side; zero (already aligned) or too far doesn't
  // show. A space equal to the opposite side's or to one that already exists: highlighted, with the reference.
  const n = sideNeighbors(b, targets.solid);
  const far = (0.5 * Math.max(window.innerWidth, window.innerHeight)) / k;
  const opposite = { left: 'right', right: 'left', up: 'down', down: 'up' };
  const same = (a, c) => Math.abs(a - c) < eps;
  const shown = [], refs = new Set();
  for (const side in n) {
    const s = n[side];
    if (!s || s.gap * k < 1 || s.gap > far) continue;
    const opp = n[opposite[side]];
    let ref = null;
    for (const p of targets.pairs) {
      if (p.axis !== s.axis || !same(p.gap, s.gap)) continue;
      const dist = Math.hypot((p.e1 + p.e2) / 2 - (s.e1 + s.e2) / 2, p.mid - s.mid);
      if (!ref || dist < ref.dist) ref = { p, dist };
    }
    const eq = !!(opp && opp.gap * k >= 1 && same(opp.gap, s.gap)) || !!ref;
    if (ref && !(opp && same(opp.gap, s.gap))) refs.add(ref.p);
    shown.push({ ...s, eq });
  }
  const plain = shown.filter((s) => !s.eq).sort((p, q) => p.gap - q.gap);
  for (const s of shown) {
    color = s.eq ? EQUAL_COLOR : ALIGN_COLOR;
    g = el('g', { opacity: s.eq ? 1 : [1, 0.75, 0.55, 0.4][plain.indexOf(s)] }, ov.guides);
    measure(s, true);
  }
  color = EQUAL_COLOR;
  for (const p of refs) { g = el('g', { opacity: 0.9 }, ov.guides); measure(p, false); }
}

export function setAlign(on, say) {
  S.align = !!on;
  store.set('align', S.align);
  actionButtons.align?.setActive(S.align);
  if (!S.align) clearGuides();
  if (say) toast(S.align ? 'Align: snap to other objects, with guides' : 'Align: off');
}
