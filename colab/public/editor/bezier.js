// bezier.js — Bézier curve: create, edit the points and the point buttons in Info
// (moved out of app.js; the parts connect through import/export, see app.js)

import { bezBox, bezierNodes, bezierPath, bezierRings, bezierSegRefs, bezierSegments, boxCenter, cubicAt, gIn, localBox, pathPoints, rotatePoint, spec } from '../shared.js';
import { el } from '../ui.js';
import { snapAngle } from './theme.js';
import { simplifyNodes, strokeToNodes } from '../fit.js';
import { hasWarp } from '../warp.js';
import { refreshStyles } from './styles-panel.js';
import { BLUE, G, S, focus, isPointTool, panels, r2, toScreen, toWorld, uid } from './state.js';
import { addNew, newProps, setLevel } from './render.js';
import { beginTx, curveOps, exec, isLive, isPoly, openShapeTab, pick, transient } from './ops.js';
import { net } from './net.js';
import { ov, queueOverlay, select, selectionChanged } from './selection.js';
import { activeLayerOK, draftOp, styleFor } from './commands.js';
import { toast } from './chips.js';
import { showInfo } from './shape-options.js';
import { snapN, snapPt, snapStep } from './snap.js';

// ----------------------------------------------------------- Bézier curve
// Drawing: each tap places a point; dragging while placing it pulls the handles (smooth point).
// Tapping the last point again finishes; tapping the first one closes the curve.

// (S.ui.bez: see the state, up above)

let bezHint = false;

export function drawBezier() {
  const n = S.ui.bez.nodes, count = n.length / 6;
  let d = count ? bezierPath(n, false) : '';
  if (count && S.ui.bez.hover && !S.ui.action) {
    const i = 6 * (count - 1);
    d += `C${n[i + 4]} ${n[i + 5]} ${r2(S.ui.bez.hover.x)} ${r2(S.ui.bez.hover.y)} ${r2(S.ui.bez.hover.x)} ${r2(S.ui.bez.hover.y)}`;
  }
  S.ui.bez.path.setAttribute('d', d);
  queueOverlay();
  if (count >= 2) net.draft({ type: 'bezier', ...styleFor('path'), nodes: n.slice(), closed: false, ...bezBox(n.slice(), false) });
}

function nodeMark(parent, p, key, { round = false, on = false, big = false } = {}) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-n': key }, parent);
  el('circle', { r: 15, fill: 'transparent' }, g); // touch area
  if (round) el('circle', { r: 5, fill: on ? BLUE : 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
  else el('rect', { x: -5, y: -5, width: 10, height: 10, fill: on ? BLUE : 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
  if (big) el('circle', { r: 11, fill: 'none', stroke: BLUE, 'stroke-width': 2 }, g);
}

function handleLines(W, i) {
  const a = toScreen({ x: W[i], y: W[i + 1] });
  for (const k of [2, 4]) {
    const h = toScreen({ x: W[i + k], y: W[i + k + 1] });
    el('line', { x1: a.x, y1: a.y, x2: h.x, y2: h.y, stroke: BLUE, 'stroke-width': 1.3, class: 'nohit' }, ov.sel);
  }
}

// on-screen marks: of the curve being built, or of the points of a curve being edited
export function drawBezierMarks() {
  if (S.ui.bez) {
    const n = S.ui.bez.nodes, count = n.length / 6, g = el('g', { class: 'nohit' }, ov.sel);
    if (count) {
      const last = 6 * (count - 1);
      handleLines(n, last);
      for (const k of [2, 4]) nodeMark(g, toScreen({ x: n[last + k], y: n[last + k + 1] }), 'x', { round: true });
    }
    for (let i = 0; i < count; i++) nodeMark(g, toScreen({ x: n[6 * i], y: n[6 * i + 1] }), 'x', { on: i === count - 1, big: i === 0 && count >= 2 });
  }
  if (!S.ui.nodeEdit) return;
  const o = S.doc.objects[S.ui.nodeEdit.id];
  if (!o || o.type !== 'bezier') { S.ui.nodeEdit = null; return; }
  const W = bezierWorld(o), count = W.length / 6;
  el('path', {
    d: bezierSegments(W, o.closed, o.parts).map((s) => { const p = [0, 2, 4, 6].map((k) => toScreen({ x: s[k], y: s[k + 1] })); return `M${r2(p[0].x)} ${r2(p[0].y)}C${r2(p[1].x)} ${r2(p[1].y)} ${r2(p[2].x)} ${r2(p[2].y)} ${r2(p[3].x)} ${r2(p[3].y)}`; }).join(''),
    fill: 'none', stroke: BLUE, 'stroke-width': 1, class: 'nohit',
  }, ov.sel);
  const act = S.ui.nodeEdit.active;
  if (act !== null && act < count) {
    handleLines(W, 6 * act);
    nodeMark(ov.sel, toScreen({ x: W[6 * act + 2], y: W[6 * act + 3] }), 'i' + act, { round: true });
    nodeMark(ov.sel, toScreen({ x: W[6 * act + 4], y: W[6 * act + 5] }), 'o' + act, { round: true });
  }
  for (let i = 0; i < count; i++) nodeMark(ov.sel, toScreen({ x: W[6 * i], y: W[6 * i + 1] }), 'a' + i, { on: i === act });
  if (act !== null && act < count) {
    // next to the highlighted point, the red dot with "−": tapping it removes the point.
    // It sits on the outside of the curve (away from the neighbors), where it doesn't cover the handles.
    const P = (j) => toScreen({ x: W[6 * j], y: W[6 * j + 1] });
    const rg = ringOf(o, act), shut = !!o.closed, j = act - rg.s;
    const p = P(act), prev = j > 0 ? P(act - 1) : shut ? P(rg.s + rg.c - 1) : null, next = j < rg.c - 1 ? P(act + 1) : shut ? P(rg.s) : null;
    const un = (a) => { const l = Math.hypot(p.x - a.x, p.y - a.y); return l > 0.5 ? { x: (p.x - a.x) / l, y: (p.y - a.y) / l } : { x: 0, y: 0 }; };
    const a = prev ? un(prev) : { x: 0, y: 0 }, b = next ? un(next) : { x: 0, y: 0 };
    let dx = a.x + b.x, dy = a.y + b.y;
    if (Math.hypot(dx, dy) < 0.35) { // neighbors on opposite sides (point in the middle of a straight or smooth stretch): go sideways
      const t = prev && next ? { x: next.x - prev.x, y: next.y - prev.y } : { x: 1, y: 1 };
      dx = t.y; dy = -t.x;
      if (dy > 0) { dx = -dx; dy = -dy; } // preferably upward
    }
    const l = Math.hypot(dx, dy) || 1;
    const g = el('g', { transform: `translate(${r2(p.x + (dx / l) * 26)} ${r2(p.y + (dy / l) * 26)})`, 'data-n': 'd' + act }, ov.sel);
    el('title', null, g).textContent = 'Remove this point';
    el('circle', { r: 14, fill: 'transparent' }, g); // touch area
    el('circle', { r: 9, fill: '#e03131', stroke: 'white', 'stroke-width': 1.5 }, g);
    el('path', { d: 'M-4.5 0 H4.5', stroke: 'white', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, g);
  }
}

export function bezierAction(e) {
  if (!S.ui.bez) {
    if (!activeLayerOK()) return null;
    // the curve before it (left selected) lets go: Styles now sets the new one, with Fill and Pattern for when it closes
    if (S.sel.size) select([]);
    S.ui.bez = { nodes: [], hover: null, g: el('g', null, G.drafts), tool: isPointTool(S.tool) ? S.tool : 'bezier' };
    const st = styleFor('path');
    S.ui.bez.path = el('path', { ...spec({ id: 'x', type: 'line', x1: 0, y1: 0, x2: 0, y2: 0, layer: 'x', z: 0, ...st, op: 1 }).els[0].a, d: '' }, S.ui.bez.g);
    if (draftOp(st) < 1) S.ui.bez.g.setAttribute('opacity', draftOp(st));
    if (!bezHint) { bezHint = true; toast('Tap the last point again to finish; tap the first one to close'); }
    showInfo(); // the Info panel gets the finish buttons (a tablet has no Enter)
  }
  const corners = S.ui.bez.tool !== 'bezier';
  const n = S.ui.bez.nodes, count = n.length / 6;
  const near = (i) => { const p = toScreen({ x: n[6 * i], y: n[6 * i + 1] }); return Math.hypot(p.x - e.clientX, p.y - e.clientY) < 14; };
  const idle = (up) => ({ move() {}, up, cancel() {} });
  if (count >= 2 && near(0)) return idle(() => finishBezier(true));
  if (count >= 1 && near(count - 1)) return idle(() => finishBezier(false));
  // where the point lands: on the grid, if on; with Shift on a polyline, at 15° angles from the previous one
  const spot = (ev) => {
    const q = toWorld(ev.clientX, ev.clientY);
    return corners && ev.shiftKey && i >= 6 ? snapAngle({ x: n[i - 6], y: n[i - 5] }, q) : snapPt(q);
  };
  const i = n.length, p = spot(e), x = r2(p.x), y = r2(p.y);
  n.push(x, y, x, y, x, y);
  S.ui.bez.hover = null;
  drawBezier();
  return {
    move(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      if (corners) { // corner: dragging only adjusts where the point goes
        const q = spot(ev), qx = r2(q.x), qy = r2(q.y);
        for (let k = 0; k < 6; k += 2) { n[i + k] = qx; n[i + k + 1] = qy; }
        return drawBezier();
      }
      const q = toWorld(ev.clientX, ev.clientY);
      n[i + 4] = r2(q.x); n[i + 5] = r2(q.y); // outgoing handle follows the finger
      n[i + 2] = r2(2 * x - q.x); n[i + 3] = r2(2 * y - q.y); // the incoming one mirrors
      drawBezier();
    },
    up() { drawBezier(); },
    cancel() { n.length = i; if (n.length) drawBezier(); else cancelBezier(); },
  };
}

export function cancelBezier() {
  if (!S.ui.bez) return;
  S.ui.bez.g.remove();
  S.ui.bez = null;
  net.draft(null);
  queueOverlay();
  showInfo();
}

export function popBezier() {
  S.ui.bez.nodes.length = Math.max(0, S.ui.bez.nodes.length - 6);
  if (S.ui.bez.nodes.length) drawBezier(); else cancelBezier();
}

export function finishBezier(closed) {
  if (!S.ui.bez) return;
  const nodes = S.ui.bez.nodes.slice();
  if (nodes.length < 18) closed = false; // with two points there is nothing to close
  cancelBezier();
  if (nodes.length < 12) return; // a single point is not a curve
  const J = !closed && joinEnds(nodes, JOIN_PX / S.view.k);
  if (J) { nodes.length = 0; nodes.push(...J); closed = true; } // (the last point placed on the first one)
  const st = styleFor(closed ? 'rect' : 'path');
  const o = { id: uid(), type: 'bezier', ...newProps(), ...st, nodes, closed, ...bezBox(nodes, closed) };
  if (addNew([o])) select([o.id]); // the new curve stays selected, with its data in Info
}

// ---- editing the points (double tap on a curve, with the arrow)

// (S.ui.nodeEdit: see the state, up above)
let lastNodeTap = { t: 0, key: '' };

// objects that have points to edit: curves and polylines ("bezier") and pen strokes
export const hasPoints = (o) => !!o && (o.type === 'bezier' || (o.type === 'path' && o.pts.length >= 4));

// A pen stroke has hundreds of points; to edit it, it becomes a curve with few
// (Schneider fit, with a tolerance of 1.5 px on screen). It looks almost the same, and it is one undo step.
function strokeToCurve(o) {
  const W = pathPoints(o);
  if (o.rot) {
    const c = boxCenter(localBox(o));
    for (let i = 0; i < W.length; i += 2) { const p = rotatePoint({ x: W[i], y: W[i + 1] }, c, o.rot); W[i] = p.x; W[i + 1] = p.y; }
  }
  const nodes = strokeToNodes(W, 1.5 / S.view.k);
  if (!nodes || nodes.length > 11994) return false;
  const next = { id: o.id, type: 'bezier', closed: false, ...pick(o, ['layer', 'z', 'stroke', 'sw', 'dash', 'dl', 'dg', 'op', 'so']), fill: 'none', ...nodesPatch(nodes, false) };
  if (o.group) Object.assign(next, pick(o, ['group', 'grot', 'grots', 'slock']));
  if (o.tl) next.tl = o.tl; // a motif's stroke stays in its tiling
  return exec([{ k: 'del', id: o.id }, { k: 'add', o: next }]) && S.doc.objects[o.id]?.type === 'bezier';
}

export function enterNodeEdit(id) {
  const o = S.doc.objects[id];
  if (!hasPoints(o)) return;
  if (isLive(o) && focus?.shape) return setLevel(id); // already in the shapes tab: open that level right here
  if (isLive(o)) return openShapeTab(id); // combined shape: its shapes are edited in their own tab
  let converted = false;
  if (o.type === 'path') {
    if (!strokeToCurve(o)) return toast('This stroke cannot be turned into an editable curve');
    converted = true;
  }
  if (isPoly(o)) exec(curveOps(o)); // touching the points undoes "regular": becomes an ordinary curve
  // the points of a shape in the masked group being edited: the mask edit goes on (the mask, a piece)
  const em = S.ui.maskEdit && S.doc.objects[S.ui.maskEdit];
  if (em && gIn(o.group, em.group)) { S.ui.nodeEdit = null; S.ui.drill = em.group; } else select([]);
  S.ui.nodeEdit = { id, active: null };
  S.sel = new Set([id]); // only it, even if it belongs to a group
  selectionChanged();
  toast(converted ? 'The pen stroke is now a curve with few points: drag them, add or remove' : 'Drag the points; the Info panel adds and removes them');
}

export function leaveNodeEdit() {
  if (!S.ui.nodeEdit) return;
  const id = S.ui.nodeEdit.id;
  S.ui.nodeEdit = null;
  select(S.doc.objects[id] ? [id] : []);
}

// the nodes in drawing coordinates, with size and rotation already applied
function bezierWorld(o) {
  const n = bezierNodes(o);
  if (!o.rot) return n;
  const c = boxCenter(localBox(o));
  for (let i = 0; i < n.length; i += 2) {
    const p = rotatePoint({ x: n[i], y: n[i + 1] }, c, o.rot);
    n[i] = p.x; n[i + 1] = p.y;
  }
  return n;
}

// saves new nodes: the box is recomputed and the rotation is baked into the points
// An open curve whose last point lies on its first one looks closed but isn't (no fill): the two points
// become one and the curve closes (the joined point keeps the first one's outgoing and the last one's incoming handle).
// Returns the joined nodes, or null when the ends are apart (tol in drawing units).
export function joinEnds(W, tol) {
  const m = W.length / 6, L = W.length - 6;
  if (m < 4 || Math.hypot(W[L] - W[0], W[L + 1] - W[1]) > tol) return null;
  const J = W.slice(0, L);
  J[2] = W[L + 2]; J[3] = W[L + 3];
  return J;
}
const JOIN_PX = 6; // ends this close on screen are one point

export const nodesPatch = (W, closed, parts) => {
  const nodes = W.map(r2);
  return { nodes, ...(parts ? { parts } : {}), ...bezBox(nodes, closed, parts), rot: 0 };
};
const NODE_KEYS = (o) => (o.parts ? ['nodes', 'parts', 'x', 'y', 'w', 'h', 'rot'] : ['nodes', 'x', 'y', 'w', 'h', 'rot']);
// the outline ({ s: first node, c: how many }) that node i belongs to
const ringOf = (o, i) => bezierRings(o.nodes.length / 6, o.parts).find((r) => i >= r.s && i < r.s + r.c) || { s: 0, c: o.nodes.length / 6 };

// straight ↔ curved
function toggleSmooth(W, i, closed, parts) {
  const a = 6 * i, x = W[a], y = W[a + 1];
  const corner = Math.hypot(W[a + 2] - x, W[a + 3] - y) < 0.01 && Math.hypot(W[a + 4] - x, W[a + 5] - y) < 0.01;
  if (!corner) { W[a + 2] = W[a + 4] = x; W[a + 3] = W[a + 5] = y; return; }
  // neighbors within the same outline
  const rg = bezierRings(W.length / 6, parts).find((r) => i >= r.s && i < r.s + r.c), count = rg.c, li = i - rg.s;
  const at = (j) => (closed ? ((j % count) + count) % count : j);
  const pi = at(li - 1), ni = at(li + 1);
  const prev = pi >= 0 && pi < count && pi !== li ? { x: W[6 * (rg.s + pi)], y: W[6 * (rg.s + pi) + 1] } : null;
  const next = ni >= 0 && ni < count && ni !== li ? { x: W[6 * (rg.s + ni)], y: W[6 * (rg.s + ni) + 1] } : null;
  const from = prev || { x, y }, to = next || { x, y };
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1, ux = (to.x - from.x) / len, uy = (to.y - from.y) / len;
  const hi = prev ? Math.hypot(x - prev.x, y - prev.y) / 3 : 0, lo = next ? Math.hypot(next.x - x, next.y - y) / 3 : 0;
  W[a + 2] = x - ux * hi; W[a + 3] = y - uy * hi;
  W[a + 4] = x + ux * lo; W[a + 5] = y + uy * lo;
}

export function nodeAction(kind, i, e) {
  const o = S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return null;
  const tx = beginTx([o.id], NODE_KEYS);
  const W0 = bezierWorld(o), a = 6 * i, start = toWorld(e.clientX, e.clientY);
  S.ui.nodeEdit.active = i;
  queueOverlay();
  let moved = false;
  return {
    move(ev) {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      moved = true;
      const p = toWorld(ev.clientX, ev.clientY);
      let dx = p.x - start.x, dy = p.y - start.y;
      const W = W0.slice();
      if (kind === 'a') {
        if (snapStep()) { dx = snapN(W0[a] + dx) - W0[a]; dy = snapN(W0[a + 1] + dy) - W0[a + 1]; } // the anchor snaps to the grid
        for (let k = 0; k < 6; k += 2) { W[a + k] += dx; W[a + k + 1] += dy; }
      } else {
        const me = kind === 'i' ? 2 : 4, other = kind === 'i' ? 4 : 2;
        W[a + me] += dx; W[a + me + 1] += dy;
        // the opposite handle stays aligned (smooth point), keeping its own length; Alt breaks it
        const ol = Math.hypot(W0[a + other] - W0[a], W0[a + other + 1] - W0[a + 1]);
        const ml = Math.hypot(W[a + me] - W[a], W[a + me + 1] - W[a + 1]);
        if (!ev.altKey && ol > 0.01 && ml > 0.01) {
          W[a + other] = W[a] - ((W[a + me] - W[a]) / ml) * ol;
          W[a + other + 1] = W[a + 1] - ((W[a + me + 1] - W[a + 1]) / ml) * ol;
        }
      }
      if (S.doc.objects[o.id]) transient([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
    },
    up() {
      if (moved) {
        // an end point dropped on the other end: the curve closes there
        const cur = S.doc.objects[o.id], last = W0.length / 6 - 1;
        const J = kind === 'a' && cur && !cur.closed && !cur.parts && (i === 0 || i === last) && joinEnds(bezierWorld(cur), JOIN_PX / S.view.k);
        if (J) {
          exec([{ k: 'set', id: o.id, p: { closed: true, ...nodesPatch(J, true) } }], { undoable: false });
          S.ui.nodeEdit.active = Math.min(i, J.length / 6 - 1);
          tx.before.get(o.id).closed = false; // (one undo step: the drag and the closing)
          tx.commit();
          panels.info.refresh();
          return refreshStyles();
        }
        return tx.commit();
      }
      const now = performance.now(), key = kind + i;
      if (kind === 'a' && lastNodeTap.key === key && now - lastNodeTap.t < 450) {
        lastNodeTap = { t: 0, key: '' };
        const W = W0.slice();
        toggleSmooth(W, i, o.closed, o.parts);
        exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
      } else lastNodeTap = { t: now, key };
    },
    cancel() { tx.revert(); },
  };
}

// tap on the curve being edited: a double tap creates a point there
export function curveTapAction(e) {
  return {
    move() {},
    up(ev) {
      const now = performance.now();
      if (lastNodeTap.key !== 'curve' || now - lastNodeTap.t > 450) { lastNodeTap = { t: now, key: 'curve' }; return; }
      lastNodeTap = { t: 0, key: '' };
      const o = S.doc.objects[S.ui.nodeEdit.id];
      if (!o || o.nodes.length >= 11994) return;
      const W = bezierWorld(o), p = toWorld(ev.clientX, ev.clientY), segs = bezierSegments(W, o.closed, o.parts);
      let best = { d: Infinity, s: 0, t: 0.5 };
      segs.forEach((s, si) => {
        for (let k = 1; k < 40; k++) {
          const t = k / 40, d = Math.hypot(cubicAt(s[0], s[2], s[4], s[6], t) - p.x, cubicAt(s[1], s[3], s[5], s[7], t) - p.y);
          if (d < best.d) best = { d, s: si, t };
        }
      });
      splitSegment(o, W, segs, best.s, best.t);
    },
    cancel() {},
  };
}

// inserts a new point in segment `si`, at position t, without changing the shape (de Casteljau)
function splitSegment(o, W, segs, si, t) {
  const s = segs[si], L = (u, v) => u + (v - u) * t;
  const ax = L(s[0], s[2]), ay = L(s[1], s[3]), bx = L(s[2], s[4]), by = L(s[3], s[5]), cx = L(s[4], s[6]), cy = L(s[5], s[7]);
  const dx = L(ax, bx), dy = L(ay, by), ex = L(bx, cx), ey = L(by, cy), fx = L(dx, ex), fy = L(dy, ey);
  const ref = bezierSegRefs(W.length / 6, o.closed, o.parts)[si], i0 = 6 * ref.a, i1 = 6 * ref.b;
  W[i0 + 4] = ax; W[i0 + 5] = ay;
  W[i1 + 2] = cx; W[i1 + 3] = cy;
  W.splice(i0 + 6, 0, fx, fy, dx, dy, ex, ey); // the new point goes right after ref.a, in the same outline
  S.ui.nodeEdit.active = ref.a + 1;
  const parts = o.parts && o.parts.map((n, k) => (k === ref.r ? n + 1 : n));
  exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, parts) }]);
}

// ---- the Info panel buttons for the points (a tablet has no delete key and no easy double click)

// new point in the middle of the segment leaving the highlighted point (no highlight: in the longest segment)
export function addNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (o.nodes.length >= 11994) return toast('This curve already has too many points');
  const W = bezierWorld(o), segs = bezierSegments(W, o.closed, o.parts), act = S.ui.nodeEdit.active;
  if (!segs.length) return;
  const refs = bezierSegRefs(W.length / 6, o.closed, o.parts);
  let si = 0;
  if (act !== null) { si = refs.findIndex((r) => r.a === act); if (si < 0) si = Math.max(0, refs.findIndex((r) => r.b === act)); }
  if (act === null) {
    let best = -1;
    segs.forEach((s, i) => { const d = Math.hypot(s[6] - s[0], s[7] - s[1]); if (d > best) { best = d; si = i; } });
  }
  splitSegment(o, W, segs, si, 0.5);
}

// removes node i. In a multi-outline curve, an outline that would be left with fewer than three
// points goes entirely (a hole disappears, for example). Returns the patch, or null if not possible.
function dropNode(o, i) {
  const W = bezierWorld(o), rings = bezierRings(W.length / 6, o.parts);
  if (rings.length > 1) {
    const k = rings.findIndex((r) => i >= r.s && i < r.s + r.c), r = rings[k], parts = o.parts.slice();
    if (r.c <= 3) { W.splice(6 * r.s, 6 * r.c); parts.splice(k, 1); toast('That outline was removed'); }
    else { W.splice(6 * i, 6); parts[k]--; }
    return nodesPatch(W, o.closed, parts);
  }
  if (W.length / 6 <= (o.closed ? 3 : 2)) { toast(o.closed ? 'A closed shape needs at least three points' : 'A line needs at least two points'); return null; }
  W.splice(6 * i, 6);
  return nodesPatch(W, o.closed, o.parts);
}

export function removeNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null) return toast('Tap a point first, then remove it');
  const p = dropNode(o, S.ui.nodeEdit.active);
  if (!p) return;
  S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id: o.id, p }]);
}

export function smoothNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null) return toast('Tap a point first');
  const W = bezierWorld(o);
  toggleSmooth(W, S.ui.nodeEdit.active, o.closed, o.parts);
  exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
}

// open ↔ close the shape (closed, it accepts a fill)
export function toggleClosed() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (bezierRings(o.nodes.length / 6, o.parts).length > 1) return toast('A shape with holes or several pieces stays closed');
  if (!o.closed && o.nodes.length < 18) return toast('A closed shape needs at least three points');
  const W = bezierWorld(o), J = !o.closed && !o.parts && joinEnds(W, JOIN_PX / S.view.k); // (ends on top of each other: one point)
  if (J) S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id: o.id, p: { closed: !o.closed, ...nodesPatch(J || W, !o.closed) } }]);
  panels.info.refresh();
  refreshStyles();
}

export function deleteNode() {
  const o = S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null || o.nodes.length <= 12) { exec([{ k: 'del', id: o.id }]); return select([]); } // no highlighted point (or only 2 points): delete the curve
  const p = dropNode(o, S.ui.nodeEdit.active);
  if (!p) return;
  S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id: o.id, p }]);
}

// ---- Simplify: fewer points, same shape (only plain curves: not a combined shape, a regular
// polygon or a shape bent by a lens). The new curve stays within 0.75 px on screen of the old one;
// the points left don't move and corners stay sharp. One undo step.
export const canSimplify = (o) => !!o && o.type === 'bezier' && !isLive(o) && !isPoly(o) && !hasWarp(o) && o.nodes.length >= 18;

export function simplifyCurve(id) {
  const o = S.doc.objects[id];
  if (!canSimplify(o)) return toast('Simplify works on plain curves only');
  const W = bezierWorld(o), before = W.length / 6;
  const r = simplifyNodes(W, o.closed, o.parts, 0.75 / S.view.k);
  if (!r.removed) return toast('No point can go without changing the shape');
  if (S.ui.nodeEdit && S.ui.nodeEdit.id === id) S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id, p: nodesPatch(r.nodes, o.closed, r.parts) }]);
  showInfo();
  toast(`Simplified: ${before} → ${before - r.removed} points`);
}
