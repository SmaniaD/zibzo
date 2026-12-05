// actions.js — gestures on the drawing: tap, move, stretch, rotate and the selection frame
// (moved out of app.js; the parts connect through import/export, see app.js)

import { refreshCursor, setCursor } from './cursor.js';
import { enterNodeEdit, hasPoints } from './bezier.js';
import { editTex, editText } from './textbox.js';
import { alignBox, alignTargets, clearGuides, drawGuides, snapN, snapPt, snapStep } from './snap.js';
import { LINE_HEIGHT, aabb, boxCenter, isMask, corners, shownBox, gDepth, gTurn, lineCurve, lineFrame, localBox, rotatePoint, scaleLine, textLines, unionBox } from '../shared.js';
import { baseDepth, selUnit, unitRot } from './groups.js';
import { clamp } from '../ui.js';
import { snapAngle } from './theme.js';
import { G, S, panels, r2, setView, toWorld } from './state.js';
import { cuttingMasks, isTexty, maskPts, maskViewed, seenBox } from './render.js';
import { beginTx, pick, transient } from './ops.js';
import { LINE_KEYS, framePad, geoKeys, normDeg, queueOverlay, scaleLocked, select, selectAt, selected, withGroups } from './selection.js';
import { adoptPatScale, mapPatch, movePatch, patScale, patScaleKeys, patScaleSnap, shownCenter, turnPatch } from './commands.js';

// ------------------------------------------------------ canvas actions
// Each gesture becomes an object { move(e), up(e), cancel() }.

export const objectAt = (target) => {
  const g = target?.closest?.('[data-id]');
  return g && G.layers.contains(g) ? g.getAttribute('data-id') : null;
};

export function panAction(e) {
  const v0 = S.view, x0 = e.clientX, y0 = e.clientY;
  setCursor('grabbing');
  const done = () => refreshCursor();
  return {
    move(ev) { setView({ k: v0.k, x: v0.x + ev.clientX - x0, y: v0.y + ev.clientY - y0 }); },
    up: done,
    cancel: done,
  };
}

let lastTap = { t: 0, id: null };

// the object under the pointer, ignoring the selection frame if it is on top
export function objectUnder(ev) {
  for (const t of document.elementsFromPoint(ev.clientX, ev.clientY)) {
    const id = objectAt(t);
    if (id) return id;
  }
  return null;
}

// tap without dragging: selects what is underneath (ignoring the selection frame)
export function tapSelect(ev) {
  const id = objectUnder(ev);
  const now = performance.now();
  if (id && S.doc.objects[id]?.lock) { lastTap = { t: 0, id: null }; return select([id]); }
  // Double tap on a selected group: one level deeper (the group inside it that holds the object, or
  // the object itself when it sits loose in that group). Each double tap goes down one more level;
  // at the object, the usual double tap (edit text or points) applies.
  const double = id && lastTap.id === id && now - lastTap.t < 450;
  const unit = double && S.sel.has(id) ? selUnit(selected()) : '';
  if (unit && !ev.shiftKey) {
    lastTap = { t: now, id };
    S.ui.drill = unit;
    return select([id], true, true);
  }
  if (id && lastTap.id === id && now - lastTap.t < 450 && isTexty(S.doc.objects[id])) {
    lastTap = { t: 0, id: null };
    return S.doc.objects[id].type === 'tex' ? editTex(S.doc.objects[id]) : editText(S.doc.objects[id]);
  }
  if (id && lastTap.id === id && now - lastTap.t < 450 && hasPoints(S.doc.objects[id])) {
    lastTap = { t: 0, id: null };
    return enterNodeEdit(id); // double tap on a curve, polyline or pen stroke: edit the points
  }
  lastTap = { t: now, id };
  if (ev.shiftKey && id) {
    const s = new Set(S.sel), mates = withGroups([id]);
    for (const m of mates) if (S.sel.has(id)) s.delete(m); else s.add(m);
    return select(s, true, true);
  }
  // a tap on what is already selected inside an entered group keeps it (the first tap of the next double tap)
  if (id && S.ui.drill && S.sel.has(id)) return;
  selectAt(id);
}

export function moveAction(e) {
  const tx = beginTx([...S.sel]);
  let moved = false;
  // with the grid on, what snaps is the first vertex: the start of the line, or the top-left
  // corner of the selection
  const objs = selected();
  let ref = null;
  if (objs.length === 1 && objs[0].type === 'line') ref = { x: objs[0].x1, y: objs[0].y1 };
  else { let b = null; for (const o of objs) b = unionBox(b, aabb(o)); ref = b || { x: 0, y: 0 }; }
  // align: the box of everything being moved, as it shows (a rotated object counts by its bounding box; a masked one,
  // cut down to its mask)
  let box0 = null;
  for (const o of objs) box0 = unionBox(box0, seenBox(o));
  if (!box0) for (const o of objs) box0 = unionBox(box0, aabb(o));
  const targets = box0 && alignTargets(new Set(tx.before.keys()), objs[0]?.layer);
  return {
    move(ev) {
      let dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      let fx = true, fy = true; // free axes (with Shift, only one)
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) { dy = 0; fy = false; } else { dx = 0; fx = false; } }
      dx /= S.view.k;
      dy /= S.view.k;
      const rx = dx, ry = dy;
      if (snapStep()) { if (dx) dx = snapN(ref.x + dx) - ref.x; if (dy) dy = snapN(ref.y + dy) - ref.y; }
      // near an edge or center of another object, alignment wins over the grid
      if (targets) {
        const a = alignBox({ ...box0, x: box0.x + rx, y: box0.y + ry }, targets, fx, fy);
        if (a.sx) dx = rx + a.dx;
        if (a.sy) dy = ry + a.dy;
        drawGuides({ ...box0, x: box0.x + dx, y: box0.y + dy }, targets);
      }
      const ops = [];
      for (const [id, b] of tx.before) {
        const o = S.doc.objects[id];
        if (o) ops.push({ k: 'set', id, p: movePatch(o.type, b, dx, dy) });
      }
      transient(ops);
    },
    up(ev) { clearGuides(); if (moved) tx.commit(); else tapSelect(ev); },
    cancel() { clearGuides(); tx.revert(); },
  };
}

export function resizeAction(h, e) {
  const objs = selected();
  if (!objs.length) return null;
  const single = objs.length === 1;
  if (single && objs[0].type === 'line') return lineResizeAction(h, objs[0]);
  // (with what the pattern needs to scale along: see patScale)
  const snap = objs.map((o) => ({ ...pick(o, ['id', 'type', 'text', ...(o.type === 'text' ? ['font', 'bold', 'italic', 'al'] : []), ...geoKeys(o)]), mj: o.mj, ...patScaleSnap(o) }));
  const tx = beginTx(objs.map((o) => o.id), (o) => [...geoKeys(o), ...patScaleKeys(o)]);
  // One object: its box, at its angle. Several: the frame of the set (tilted, if
  // it is a rotated group), described in its own frame, around the same center.
  const F = single ? null : selFrame(objs);
  const rot = single ? objs[0].rot || 0 : F.rot;
  // (one object with a lens: the frame is the box of the bent drawing, shownBox, which may sit off the
  // object's center; c0 stays the center the object turns around)
  const b0 = single ? shownBox(objs[0]) : { x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h };
  const c0 = single ? boxCenter(localBox(objs[0])) : boxCenter(b0), bc = boxCenter(b0);
  const x1 = b0.x, y1 = b0.y, x2 = b0.x + b0.w, y2 = b0.y + b0.h;
  const W = h.includes('w'), E = h.includes('e'), N = h.includes('n'), So = h.includes('s');
  // text, formula and sets with something rotated only stretch uniformly (otherwise the rotated one would skew)
  // (the tilted frame of a set too: uniform stretching is the same at any angle)
  // (and with the scale padlock closed)
  const hasText = objs.some(isTexty) || scaleLocked(objs) || (!single && (rot || objs.some((o) => o.rot)));
  // a text's side handle: sets the wrap width (tw), the letters keep their size
  const wrap = single && objs[0].type === 'text' && (h === 'w' || h === 'e');
  return {
    move(ev) {
      let p = rotatePoint(toWorld(ev.clientX, ev.clientY), c0, -rot); // pointer in the object's frame
      if (!rot) p = snapPt(p); // the side being pulled stops on a grid line (a rotated object can't)
      if (wrap) { const lb = localBox(objs[0]); transient([{ k: 'set', id: snap[0].id, p: wrapPatch(snap[0], lb, c0, rot, E ? p.x - lb.x : lb.x + lb.w - p.x, E) }]); return; }
      const MIN = 2 / S.view.k;
      let nx1 = x1, ny1 = y1, nx2 = x2, ny2 = y2;
      if (W) nx1 = Math.min(p.x, x2 - MIN);
      if (E) nx2 = Math.max(p.x, x1 + MIN);
      if (N) ny1 = Math.min(p.y, y2 - MIN);
      if (So) ny2 = Math.max(p.y, y1 + MIN);
      if (b0.w === 0) { nx1 = x1; nx2 = x2; }
      if (b0.h === 0) { ny1 = y1; ny2 = y2; }
      if ((ev.shiftKey || hasText) && b0.w > 0 && b0.h > 0) {
        // keeps the proportions (always, when there is text)
        const f = (W || E) && (N || So) ? Math.max((nx2 - nx1) / b0.w, (ny2 - ny1) / b0.h) : W || E ? (nx2 - nx1) / b0.w : (ny2 - ny1) / b0.h;
        const w = b0.w * f, hh = b0.h * f;
        if (W) nx1 = nx2 - w; else if (E) nx2 = nx1 + w; else { nx1 = bc.x - w / 2; nx2 = bc.x + w / 2; }
        if (N) ny1 = ny2 - hh; else if (So) ny2 = ny1 + hh; else { ny1 = bc.y - hh / 2; ny2 = bc.y + hh / 2; }
      }
      // the new box in the rotated frame; moved so the opposite corner stays put: the turning center (c0) goes
      // where the stretch takes it (k), and the object turns around it at its new place
      const w = nx2 - nx1, hh = ny2 - ny1;
      const k = { x: nx1 + (c0.x - x1) * (b0.w > 0 ? w / b0.w : 1), y: ny1 + (c0.y - y1) * (b0.h > 0 ? hh / b0.h : 1) };
      const c = rotatePoint(k, c0, rot);
      const b1 = { x: nx1 + c.x - k.x, y: ny1 + c.y - k.y, w, h: hh };
      transient(snap.filter((o) => S.doc.objects[o.id]).map((o) => ({ k: 'set', id: o.id, p: mapPatch(o, b0, b1) })));
    },
    up() { tx.commit(); adoptPatScale(); },
    cancel() { tx.revert(); },
  };
}

// New wrap width w for a text (o = the text as it was, b0 its box, c0 the box center, rot its angle),
// keeping the opposite side in place (E: the right side is being pulled, the left one stays).
// The text may get more or fewer lines, and so a new center: the fixed corner is kept where it was.
export function wrapPatch(o, b0, c0, rot, w, E) {
  const tw = r2(Math.max(o.size, w));
  const x = E ? b0.x : b0.x + b0.w - tw;
  // the new box: same top, `tw` wide, taller or shorter by the lines gained or lost
  const h = b0.h + (textLines({ ...o, tw }).length - textLines(o).length) * o.size * LINE_HEIGHT;
  const c1 = { x: x + tw / 2, y: b0.y + h / 2 };
  const P0 = rotatePoint({ x: E ? b0.x : b0.x + b0.w, y: b0.y }, c0, rot);
  const Q = rotatePoint({ x: E ? x : x + tw, y: b0.y }, c1, rot);
  return { tw, x: r2(x + P0.x - Q.x), y: r2(o.y + P0.y - Q.y) };
}

// Stretch a line/arrow by its frame. The frame lies along the arrow, so
// "width" is the length and "height" is the thick body and the curvature. Since the frame has
// padding and the head doesn't grow by the same amount, the factors are searched (bisection) until the
// new frame has the requested size; the side opposite the one being pulled stays put.
function fitLine(base, pad, w1, h1, { uniform, useX, useY }) {
  const dim = (fx, fy, k) => lineFrame({ ...base, ...scaleLine(base, fx, fy) }, pad)[k];
  const find = (g, target) => {
    let lo = Math.log(0.02), hi = Math.log(50);
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (g(Math.exp(m)) < target) lo = m; else hi = m; }
    return Math.exp((lo + hi) / 2);
  };
  if (uniform) {
    const f = useX ? find((v) => dim(v, v, 'w'), w1) : useY ? find((v) => dim(v, v, 'h'), h1) : 1;
    return [f, f];
  }
  let fx = 1, fy = 1;
  for (let i = 0; i < 3; i++) {
    if (useX) fx = find((v) => dim(v, fy, 'w'), w1);
    if (useY) fy = find((v) => dim(fx, v, 'h'), h1);
  }
  return [fx, fy];
}

function lineResizeAction(h, o) {
  const id = o.id, base = { ...o }, pad = framePad();
  const F0 = lineFrame(base, pad), rot = F0.rot, c0 = F0.c;
  const x1 = c0.x - F0.w / 2, y1 = c0.y - F0.h / 2, x2 = c0.x + F0.w / 2, y2 = c0.y + F0.h / 2;
  const W = h.includes('w'), E = h.includes('e'), N = h.includes('n'), So = h.includes('s');
  const canX = Math.hypot(base.x2 - base.x1, base.y2 - base.y1) > 1e-6, canY = base.thick > 0 || !!base.bend;
  const tx = beginTx([id], (o) => [...LINE_KEYS, ...patScaleKeys(o)]);
  return {
    move(ev) {
      if (!S.doc.objects[id]) return;
      const p = rotatePoint(toWorld(ev.clientX, ev.clientY), c0, -rot); // pointer in the arrow's frame
      const MIN = 2 * pad + 2 / S.view.k;
      const w1 = W ? Math.max(x2 - p.x, MIN) : E ? Math.max(p.x - x1, MIN) : F0.w;
      const h1 = N ? Math.max(y2 - p.y, MIN) : So ? Math.max(p.y - y1, MIN) : F0.h;
      const [fx, fy] = fitLine(base, pad, w1, h1, { uniform: ev.shiftKey || !!base.slock, useX: canX && (W || E), useY: canY && (N || So) });
      const sc = scaleLine(base, fx, fy), F1 = lineFrame({ ...base, ...sc }, pad);
      // the side opposite the one being pulled stays put; on the axis nothing is pulled on, the chord stays in place
      const l1 = rotatePoint(F1.c, c0, -rot);
      const c1 = rotatePoint({
        x: W ? x2 - F1.w / 2 : E ? x1 + F1.w / 2 : l1.x,
        y: N ? y2 - F1.h / 2 : So ? y1 + F1.h / 2 : l1.y,
      }, c0, rot);
      const dx = c1.x - F1.c.x, dy = c1.y - F1.c.y;
      const patch = { x1: r2(sc.x1 + dx), y1: r2(sc.y1 + dy), x2: r2(sc.x2 + dx), y2: r2(sc.y2 + dy) };
      if ('bend' in sc) patch.bend = Math.round(sc.bend * 1000) / 1000;
      if ('thick' in sc) patch.thick = r2(sc.thick);
      // a thick arrow's pattern grows along with it (fx, fy are along the arrow and across it, not on the page's
      // axes: the offset takes the mean factor too)
      const ps = Math.sqrt(fx * fy);
      Object.assign(patch, patScale(base, ps, ps));
      transient([{ k: 'set', id, p: patch }]);
    },
    up() {
      tx.commit();
      adoptPatScale();
      const cur = S.doc.objects[id];
      if (!cur) return;
      // the Info panel follows (body width, curvature)
      S.arrow.bend = cur.bend || 0;
      if (cur.thick > 0) S.arrow.tw = cur.thick;
      panels.info?.refresh();
    },
    cancel() { tx.revert(); },
  };
}

// ---- frame of several objects / of a group

// Frame angle: the group's (`grot`, or `grots` for an inner level), when the selection is a
// single group; otherwise, straight.
export const selRot = (objs) => unitRot(objs);

// points around the object (for the selection box at any angle)
function outline(o) {
  if (o.type !== 'line') return corners(o);
  if (!o.bend) return [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }];
  const cv = lineCurve(o), pts = [];
  for (let i = 0; i <= 32; i++) pts.push(cv.at((cv.len * i) / 32));
  return pts;
}

// the box around all of them, in the frame's rotated reference: { c, w, h, rot }
export function selFrame(objs, rot = selRot(objs)) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const O = { x: 0, y: 0 };
  const boxOf = (pts) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of pts) { const q = rotatePoint(p, O, -rot); if (q.x < a) a = q.x; if (q.x > c) c = q.x; if (q.y < b) b = q.y; if (q.y > d) d = q.y; }
    return { a, b, c, d };
  };
  // as it shows: a masked object only as far as its positive masks let it be seen; the masks themselves are not
  // seen (unless edited or looked at, or selected on their own)
  const masks = new Map(), allMasks = objs.every(isMask);
  for (const o of objs) {
    if (!allMasks && isMask(o) && S.ui.maskEdit !== o.id && !maskViewed(o)) continue;
    let r = boxOf(outline(o));
    for (const m of allMasks ? [] : cuttingMasks(o)) {
      if (!masks.has(m.id)) masks.set(m.id, boxOf(maskPts(m)));
      const k = masks.get(m.id);
      if (!(k.c >= k.a)) continue;
      r = { a: Math.max(r.a, k.a), b: Math.max(r.b, k.b), c: Math.min(r.c, k.c), d: Math.min(r.d, k.d) };
    }
    if (r.c < r.a || r.d < r.b) continue; // (none of it shows)
    if (r.a < x1) x1 = r.a; if (r.c > x2) x2 = r.c; if (r.b < y1) y1 = r.b; if (r.d > y2) y2 = r.d;
  }
  if (!(x2 >= x1)) { // nothing shows: the plain box
    for (const o of objs) { const r = boxOf(outline(o)); if (r.a < x1) x1 = r.a; if (r.c > x2) x2 = r.c; if (r.b < y1) y1 = r.b; if (r.d > y2) y2 = r.d; }
  }
  return { c: rotatePoint({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, O, rot), w: x2 - x1, h: y2 - y1, rot };
}


// Rotate several objects / a group, the way a rectangle rotates: each member rotates around the
// frame center (its center moves to the new place and the angle adds to its `rot`;
// a line/arrow rotates both ends). The frames of the groups that turn along (the selected ones and
// the ones inside them) keep their angle in `grot`/`grots`.
function groupRotateAction(e, objs) {
  const F0 = selFrame(objs), c = F0.c, base = baseDepth();
  const snap = objs.map((o) => ({ ...o }));
  const tx = beginTx(objs.map((o) => o.id), (o) => (gDepth(o.group) > base ? [...geoKeys(o), 'grot', 'grots'] : geoKeys(o)));
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  const done = () => { S.ui.liveFrame = null; queueOverlay(); };
  return {
    move(ev) {
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F0.rot + d) / 15) * 15 - F0.rot;
      const ops = [];
      for (const o of snap) {
        if (!S.doc.objects[o.id]) continue;
        let p;
        if (o.type === 'line') {
          const a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
          p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) };
        } else {
          const oc = boxCenter(localBox(o)), nc = rotatePoint(oc, c, d);
          p = { x: r2(o.x + nc.x - oc.x), y: r2(o.y + nc.y - oc.y), rot: Math.round(normDeg((o.rot || 0) + d) * 100) / 100 };
        }
        Object.assign(p, gTurn(o, base, d));
        ops.push({ k: 'set', id: o.id, p });
      }
      S.ui.liveFrame = { ...F0, rot: F0.rot + d };
      transient(ops);
    },
    up() { tx.commit(); done(); },
    cancel() { tx.revert(); done(); },
  };
}

// rotate a line/arrow: both ends rotate around the frame center
function lineRotateAction(e, o) {
  const id = o.id, a = { x: o.x1, y: o.y1 }, b = { x: o.x2, y: o.y2 }, F = lineFrame(o), c = F.c;
  const tx = beginTx([id]);
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  return {
    move(ev) {
      if (!S.doc.objects[id]) return;
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F.rot + d) / 15) * 15 - F.rot;
      const p = rotatePoint(a, c, d), q = rotatePoint(b, c, d);
      transient([{ k: 'set', id, p: { x1: r2(p.x), y1: r2(p.y), x2: r2(q.x), y2: r2(q.y) } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

export function rotateAction(e) {
  const objs = selected();
  if (objs.length > 1) return groupRotateAction(e, objs);
  const o = objs[0];
  if (!o) return null;
  if (o.type === 'line') return lineRotateAction(e, o);
  const tx = beginTx([o.id]);
  // it turns around the middle of its frame as seen (with a lens, the bent drawing's box)
  const b0 = { ...o }, c = shownCenter(o), rot0 = o.rot || 0;
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  return {
    move(ev) {
      let r = rot0 + ang(ev) - a0;
      if (ev.shiftKey) r = Math.round(r / 15) * 15;
      r = ((((r + 180) % 360) + 360) % 360) - 180;
      if (S.doc.objects[o.id]) transient([{ k: 'set', id: o.id, p: turnPatch(b0, Math.round(r * 10) / 10) }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

// pull the middle of a line/arrow: it becomes an arc through the pointer
export function bendAction() {
  const o = selected()[0];
  if (!o) return null;
  const tx = beginTx([o.id], () => ['bend']);
  return {
    move(ev) {
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      const p = toWorld(ev.clientX, ev.clientY), c = Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) || 1;
      const nx = -(cur.y2 - cur.y1) / c, ny = (cur.x2 - cur.x1) / c;
      let bend = ((p.x - (cur.x1 + cur.x2) / 2) * nx + (p.y - (cur.y1 + cur.y2) / 2) * ny) / c;
      if (Math.abs(bend) < 0.04) bend = 0; // near straight, snaps to straight
      transient([{ k: 'set', id: o.id, p: { bend: clamp(Math.round(bend * 1000) / 1000, -4, 4) } }]);
    },
    up() { tx.commit(); S.arrow.bend = S.doc.objects[o.id]?.bend || 0; panels.info?.refresh(); },
    cancel() { tx.revert(); },
  };
}

export function endpointAction(which) {
  const o = selected()[0];
  if (!o) return null;
  const tx = beginTx([o.id]);
  const c = which === 'p1' ? 'c1' : 'c2';
  return {
    move(ev) {
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      let p = toWorld(ev.clientX, ev.clientY);
      const other = which === 'p1' ? { x: cur.x2, y: cur.y2 } : { x: cur.x1, y: cur.y1 };
      p = ev.shiftKey ? snapAngle(other, p) : snapPt(p);
      // linked end: stays linked to the same object, with the new distance (relinkMoved)
      transient([{ k: 'set', id: o.id, p: which === 'p1' ? { x1: r2(p.x), y1: r2(p.y) } : { x2: r2(p.x), y2: r2(p.y) } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}
