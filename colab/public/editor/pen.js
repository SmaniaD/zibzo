// pen.js — pen (tips, smoothing, recognized shapes) and eraser
// (moved out of app.js; the parts connect through import/export, see app.js)

import { el, store } from '../ui.js';
import { rdpKeep, simplify } from './theme.js';
import { bezBox, ptsBox, spec } from '../shared.js';
import { G, S, focus, r2, toWorld, uid } from './state.js';
import { addNew, drawObject, newProps, nodes } from './render.js';
import { exec } from './ops.js';
import { net } from './net.js';
import { withGroups } from './selection.js';
import { activeLayerOK, draftOp, nextZ, samples, styleFor } from './commands.js';
import { objectAt } from './actions.js';
import { lineStyle } from './shape-options.js';
import { clearGuides } from './snap.js';

// ---- pen: the tip, the smoothing and the recognized shapes (Styles panel, Pen section)
// nib: the tip of new strokes; nang: the nib angle (fountain pen); smooth: 0 (true to the hand) to 1 (very
// smooth); shapes: holding still at the end of the stroke swaps the scribble for the perfect shape;
// mem: the width (and color) of each tip, to go back to it when switching tips

export const savePen = () => store.set('pen', S.pen);
export const NIB_NAMES = [['round', 'Round pen'], ['fountain', 'Fountain pen'], ['brush', 'Brush'], ['marker', 'Marker'], ['pencil', 'Pencil'], ['hl', 'Highlighter']];
export const NIB_PRESET = { round: 4, fountain: 8, brush: 8, marker: 10, pencil: 1.5, hl: 18 };
export const HL_OP = 0.4, HL_COLOR = '#ffd43b';
const penPressure = (ev) => Math.round(Math.min(1, Math.max(0, ev.pressure || 0.5)) * 100);

// Finished stroke: resampled every 2 screen px, smoothed (average with the neighbors, as many times
// as the smoothing asks; the ends stay) and simplified (fewer points, with a bigger tolerance
// the smoother it is). The pressure follows the points.
function cleanStroke(pts, pw, level, k) {
  const pick = (p, w, keep) => {
    const o = [], ow = w ? [] : null;
    for (let i = 0; i < keep.length; i++) if (keep[i]) { o.push(r2(p[2 * i]), r2(p[2 * i + 1])); if (ow) ow.push(Math.round(w[i])); }
    return { pts: o, pw: ow };
  };
  const n = pts.length / 2;
  if (n < 3 || level < 0.01) return pick(pts, pw, rdpKeep(pts, 0.3 / k));
  const sp = 2 / k, xs = [pts[0]], ys = [pts[1]], ws = pw ? [pw[0]] : null;
  let carry = 0;
  for (let i = 1; i < n; i++) {
    const ax = pts[2 * i - 2], ay = pts[2 * i - 1], bx = pts[2 * i], by = pts[2 * i + 1];
    const L = Math.hypot(bx - ax, by - ay);
    let t = sp - carry;
    while (t <= L) {
      const f = t / L;
      xs.push(ax + (bx - ax) * f); ys.push(ay + (by - ay) * f);
      if (ws) ws.push(pw[i - 1] + (pw[i] - pw[i - 1]) * f);
      t += sp;
    }
    carry = L - (t - sp);
  }
  xs.push(pts[2 * n - 2]); ys.push(pts[2 * n - 1]);
  if (ws) ws.push(pw[n - 1]);
  const m = xs.length, it = Math.max(1, Math.round(60 * level * level));
  for (const arr of ws ? [xs, ys, ws] : [xs, ys]) {
    const tmp = new Float64Array(m);
    for (let r = 0; r < it; r++) {
      for (let i = 1; i < m - 1; i++) tmp[i] = (arr[i - 1] + 2 * arr[i] + arr[i + 1]) / 4;
      for (let i = 1; i < m - 1; i++) arr[i] = tmp[i];
    }
  }
  const flat = new Array(2 * m);
  for (let i = 0; i < m; i++) { flat[2 * i] = xs[i]; flat[2 * i + 1] = ys[i]; }
  return pick(flat, ws, rdpKeep(flat, (0.3 + 2.2 * level) / k));
}

// Shape recognition: the scribble becomes a line, circle/ellipse, rectangle or triangle.
// Returns the new object's properties (without id/level) or null.
function recognizeShape(pts, k) {
  const n = pts.length / 2;
  if (n < 3) return null;
  let L = 0, minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i], y = pts[2 * i + 1];
    if (i) L += Math.hypot(x - pts[2 * i - 2], y - pts[2 * i - 1]);
    minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
  }
  const diag = Math.hypot(maxx - minx, maxy - miny);
  if (diag * k < 16) return null;
  const x0 = pts[0], y0 = pts[1], x1 = pts[2 * n - 2], y1 = pts[2 * n - 1], chord = Math.hypot(x1 - x0, y1 - y0);
  const rd = (v) => Math.round(v * 100) / 100;
  // line: all points near the straight line between the ends
  if (chord > 0.8 * diag) {
    let dev = 0;
    for (let i = 0; i < n; i++) dev = Math.max(dev, Math.abs((pts[2 * i] - x0) * (y1 - y0) - (pts[2 * i + 1] - y0) * (x1 - x0)) / chord);
    if (dev < Math.max(0.05 * chord, 3 / k) && L < 1.15 * chord) {
      let ex = x1, ey = y1;
      // almost horizontal/vertical: becomes straight for good
      const ang = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
      const near = Math.round(ang / 45) * 45;
      if (Math.abs(ang - near) < 4) { const a = (near * Math.PI) / 180; ex = x0 + chord * Math.cos(a); ey = y0 + chord * Math.sin(a); }
      return { type: 'line', ...lineStyle('line', 'line'), x1: rd(x0), y1: rd(y0), x2: rd(ex), y2: rd(ey), h1: 'none', h2: 'none', bend: 0, thick: 0 };
    }
    return null;
  }
  // the other shapes are closed: the end comes back near the start
  if (chord > 0.25 * diag) return null;
  const st = styleFor('rect');
  // corners: strong simplification of the outline, split at the point farthest from the start
  let far = 0, fd = -1;
  for (let i = 0; i < n; i++) { const d = Math.hypot(pts[2 * i] - x0, pts[2 * i + 1] - y0); if (d > fd) { fd = d; far = i; } }
  const eps = 0.07 * diag;
  const a = simplify(pts.slice(0, 2 * far + 2), eps), b = simplify(pts.slice(2 * far), eps);
  const ring = a.concat(b.slice(2));
  const V = [];
  for (let i = 0; i < ring.length / 2; i++) V.push({ x: ring[2 * i], y: ring[2 * i + 1] });
  // the end and the start (together) are a single point
  if (V.length > 1 && Math.hypot(V[0].x - V[V.length - 1].x, V[0].y - V[V.length - 1].y) < 0.2 * diag) {
    const p = V.pop();
    V[0] = { x: (V[0].x + p.x) / 2, y: (V[0].y + p.y) / 2 };
  }
  // removes the almost straight corners (three almost aligned points)
  for (let changed = true; changed && V.length > 3;) {
    changed = false;
    for (let i = 0; i < V.length; i++) {
      const p = V[(i + V.length - 1) % V.length], q = V[i], r = V[(i + 1) % V.length];
      const u = Math.atan2(q.y - p.y, q.x - p.x), v = Math.atan2(r.y - q.y, r.x - q.x);
      let t = Math.abs(v - u); if (t > Math.PI) t = 2 * Math.PI - t;
      if (t < 0.35) { V.splice(i, 1); changed = true; break; }
    }
  }
  // best-fitting ellipse (by moments), and the mean relative error
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += pts[2 * i]; cy += pts[2 * i + 1]; }
  cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = pts[2 * i] - cx, dy = pts[2 * i + 1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  sxx /= n; syy /= n; sxy /= n;
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), tr = (sxx + syy) / 2, det = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  let ea = Math.sqrt(2 * (tr + det)), eb = Math.sqrt(2 * Math.max(1e-9, tr - det));
  let err = 0;
  const c = Math.cos(th), s = Math.sin(th);
  for (let i = 0; i < n; i++) {
    const dx = pts[2 * i] - cx, dy = pts[2 * i + 1] - cy, u = dx * c + dy * s, v = -dx * s + dy * c;
    err += Math.abs(Math.hypot(u / ea, v / eb) - 1);
  }
  err /= n;
  const deg = (r) => rd(((((r * 180) / Math.PI) + 540) % 360) - 180);
  const snapRot = (r) => { let d = deg(r); for (const q of [-180, -90, 0, 90, 180]) if (Math.abs(d - q) < 6) d = q; return d === 180 || d === -180 ? 0 : d; };
  if (V.length === 4) {
    // rectangle: corners near 90°
    let ok = true;
    for (let i = 0; i < 4 && ok; i++) {
      const p = V[(i + 3) % 4], q = V[i], r = V[(i + 1) % 4];
      const d1 = Math.atan2(p.y - q.y, p.x - q.x), d2 = Math.atan2(r.y - q.y, r.x - q.x);
      let t = Math.abs(d1 - d2); if (t > Math.PI) t = 2 * Math.PI - t;
      if (Math.abs(t - Math.PI / 2) > 0.38) ok = false;
    }
    if (ok) {
      // direction: that of the longest side; width and height: the average of opposite sides
      const side = (i) => ({ dx: V[(i + 1) % 4].x - V[i].x, dy: V[(i + 1) % 4].y - V[i].y });
      const l = [0, 1, 2, 3].map((i) => Math.hypot(side(i).dx, side(i).dy));
      const i0 = l[0] + l[2] >= l[1] + l[3] ? 0 : 1, sd = side(i0);
      let rot = snapRot(Math.atan2(sd.dy, sd.dx));
      let w = (l[i0] + l[i0 + 2]) / 2, h = (l[1 - i0] + l[3 - i0]) / 2;
      if (rot === 90 || rot === -90) { [w, h] = [h, w]; rot = 0; }
      const mx = V.reduce((t, p) => t + p.x, 0) / 4, my = V.reduce((t, p) => t + p.y, 0) / 4;
      return { type: 'rect', ...st, x: rd(mx - w / 2), y: rd(my - h / 2), w: rd(w), h: rd(h), rot };
    }
  }
  if (V.length === 3 && err > 0.06) {
    // triangle: a closed curve with straight sides (handles on top of the corners)
    const nodes = [];
    for (const p of V) nodes.push(rd(p.x), rd(p.y), rd(p.x), rd(p.y), rd(p.x), rd(p.y));
    return { type: 'bezier', ...st, nodes, closed: true, ...bezBox(nodes, true) };
  }
  if (err < 0.11 && V.length !== 3) {
    // circle when the axes are almost equal
    let rot = snapRot(th);
    if (ea / eb < 1.12) { ea = eb = (ea + eb) / 2; rot = 0; }
    if (rot === 90 || rot === -90) { [ea, eb] = [eb, ea]; rot = 0; }
    return { type: 'ellipse', ...st, x: rd(cx - ea), y: rd(cy - eb), w: rd(2 * ea), h: rd(2 * eb), rot };
  }
  return null;
}

// the very back (the highlighter is born behind the other objects)
export function bottomZ() {
  let zmin = Infinity;
  for (const id in S.doc.objects) zmin = Math.min(zmin, S.doc.objects[id].z);
  return zmin === Infinity ? nextZ() : zmin - 1;
}

export function penAction(e, start) {
  if (!activeLayerOK()) return null;
  const st = styleFor('path'), nib = S.pen.nib, usePw = e.pointerType === 'pen';
  const pts = [r2(start.x), r2(start.y)], pw = usePw ? [penPressure(e)] : null;
  const base = { type: 'path', ...st };
  if (nib !== 'round') base.nib = nib;
  if (nib === 'fountain') base.nang = S.pen.nang;
  if (nib === 'hl') base.op = Math.min(st.op, HL_OP);
  const g = el('g', { opacity: draftOp(base) < 1 ? draftOp(base) : null }, G.drafts);
  let path = null, head = '', frame = 0, dg = null;
  const draftObj = () => ({ ...base, id: 'pen-draft', op: 1, pts, ...(pw ? { pw } : {}), ...ptsBox(pts) });
  if (nib === 'round') {
    const d0 = spec({ ...base, id: 'x', pts, x: pts[0], y: pts[1], w: 0, h: 0, op: 1 }).els[0].a;
    path = el('path', { ...d0 }, g);
    // the "d" grows one segment per point (it isn't rebuilt on every move)
    head = `M${pts[0]} ${pts[1]}`;
  } else {
    // with a tip, the whole stroke outline is rebuilt (once per frame)
    dg = el('g', null, g);
    drawObject(draftObj(), dg);
  }
  net.draft({ ...base, pts: pts.slice(), x: pts[0], y: pts[1], w: 0, h: 0 });
  // recognized shape (holding still at the end): shown in place of the scribble
  let snap = null, snapG = null, holdT = 0, holdAt = null, lastEv = e;
  const unsnap = () => {
    snap = null; snapG?.remove(); snapG = null; g.style.display = '';
    net.draft({ ...base, pts: pts.slice(), ...ptsBox(pts) });
  };
  const tryShape = () => {
    holdT = 0;
    const sh = recognizeShape(pts, S.view.k);
    if (!sh) return;
    snap = sh;
    holdAt = { x: lastEv.clientX, y: lastEv.clientY };
    g.style.display = 'none';
    snapG = el('g', { opacity: draftOp(sh) < 1 ? draftOp(sh) : null }, G.drafts);
    drawObject({ ...sh, id: 'pen-shape', op: 1, so: 1 }, snapG);
    navigator.vibrate?.(12);
    net.draft(sh);
  };
  const arm = () => {
    clearTimeout(holdT);
    holdT = S.pen.shapes ? setTimeout(tryShape, 550) : 0;
  };
  arm();
  const add = (ev) => {
    lastEv = ev;
    if (snap) {
      // moved away: goes back to being a scribble
      if (Math.hypot(ev.clientX - holdAt.x, ev.clientY - holdAt.y) < 10) return;
      unsnap();
    }
    const fresh = [];
    for (const c of samples(ev)) {
      const p = toWorld(c.clientX, c.clientY);
      const n = pts.length, lx = pts[n - 2], ly = pts[n - 1];
      if (Math.hypot(p.x - lx, p.y - ly) * S.view.k < 1.5) continue;
      const x = r2(p.x), y = r2(p.y);
      if (path && n >= 4) head += `Q${lx} ${ly} ${r2((lx + x) / 2)} ${r2((ly + y) / 2)}`;
      pts.push(x, y);
      if (pw) pw.push(penPressure(c));
      fresh.push(x, y);
    }
    if (!fresh.length) return;
    arm();
    const n = pts.length;
    if (path) path.setAttribute('d', `${head}L${pts[n - 2]} ${pts[n - 1]}`);
    else if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawObject(draftObj(), dg); });
    net.draftPoints(fresh);
  };
  const done = () => { clearTimeout(holdT); cancelAnimationFrame(frame); g.remove(); snapG?.remove(); };
  return {
    move: add,
    up(ev) {
      if (!snap) add(ev);
      done();
      if (snap) {
        addNew([{ id: uid(), ...newProps(), ...snap }]);
      } else {
        const res = cleanStroke(pts, pw, S.pen.smooth, S.view.k);
        const final = res.pts.slice(0, 40000);
        const o = { id: uid(), ...newProps(), ...base, pts: final, ...ptsBox(final) };
        // pressure: only when it varied (the mouse and some touches always give the same)
        if (res.pw && Math.max(...res.pw) - Math.min(...res.pw) > 3) o.pw = res.pw.slice(0, final.length / 2);
        if (nib === 'hl' && !focus) o.z = bottomZ();
        addNew([o]);
      }
      net.draft(null);
    },
    cancel() { done(); clearGuides(); net.draft(null); },
  };
}

export function eraserAction(e) {
  const hitIds = new Set();
  const sweep = (ev) => {
    const id = objectAt(document.elementFromPoint(ev.clientX, ev.clientY));
    if (!id || hitIds.has(id) || S.doc.objects[id]?.lock) return; // locked: the eraser passes over it
    for (const m of withGroups([id])) { hitIds.add(m); nodes.get(m)?.setAttribute('opacity', 0.2); } // the whole group goes
  };
  sweep(e);
  return {
    move(ev) { for (const c of samples(ev)) sweep(c); },
    up() { if (hitIds.size) exec([...hitIds].map((id) => ({ k: 'del', id }))); },
    cancel() { for (const id of hitIds) if (S.doc.objects[id]) drawObject(S.doc.objects[id], nodes.get(id)); },
  };
}

// Eraser resting on an object (before the click): it, and the whole group, is
// faded, the same as what disappears when the eraser passes. Only in this tab; it doesn't go into the document.
let eraseHover = new Set();
export function setEraseHover(ids) {
  for (const id of eraseHover) if (!ids.has(id)) nodes.get(id)?.classList.remove('erase-hover');
  for (const id of ids) nodes.get(id)?.classList.add('erase-hover');
  eraseHover = ids;
}
export function updateEraseHover(e) {
  const on = e && !S.ui.action && !S.ui.pinch && !S.ui.spaceDown && e.pointerType !== 'touch' &&
    (S.tool === 'eraser' || (e.pointerType === 'pen' && e.buttons & 32)); // or the pen's eraser end
  const id = on ? objectAt(document.elementFromPoint(e.clientX, e.clientY)) : null;
  setEraseHover(id ? withGroups([id]) : new Set());
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initPen() {
  S.pen = { nib: 'round', nang: 45, smooth: 0.35, shapes: true, mem: {}, ...store.get('pen', null) };
}
