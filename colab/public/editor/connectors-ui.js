// connectors-ui.js — connectors: lines attached to objects (magnets), on screen
// (moved out of app.js; the parts connect through import/export, see app.js)

import { el, setAttrs } from '../ui.js';
import { aabb, bezBox, lineCurve, localBox, sortedObjects } from '../shared.js';
import { canHold, connectorPatch, holdFor, holdPoint, isConnector, objectAtPoint, outlineOf } from '../connect.js';
import { curveTapAction, enterNodeEdit, nodeAction, removeNode } from './bezier.js';
import { lockSelection } from './lock-help.js';
import { closeEditor, editTex, editText } from './textbox.js';
import { setCursor, setTool } from './cursor.js';
import { polyProps } from './theme.js';
import { renderTex } from '../tex.js';
import { BLUE, G, S, editor, focus, isPointTool, r2, toScreen, toWorld, uid } from './state.js';
import { addNew, dimmed, drawObject, inFocus, layerOf, newProps, pickable, usable } from './render.js';
import { exec } from './ops.js';
import { net } from './net.js';
import { gradAction, patternMoveAction, ov, queueOverlay, select, selectAt, selected, toggleScaleLock } from './selection.js';
import { activeLayerOK } from './commands.js';
import { lensAction } from './lens.js';
import { bendAction, endpointAction, moveAction, objectAt, objectUnder, resizeAction, rotateAction, tapSelect } from './actions.js';
import { toast } from './chips.js';
import { lineStyle, textStyleNew } from './shape-options.js';
import { alignBox, alignTargets, clearGuides, drawGuides, snapN, snapStep } from './snap.js';

// ---------------------------------------------------------------- conectores
// The ends of a line/arrow can be linked to another object (`c1`, `c2`; see connect.js).
// Nothing links on its own: the selected line shows a magnet beyond each end, and dragging the magnet
// onto an object links that end to it without moving the line. From then on the end follows the
// object (move, rotate, stretch) keeping the distance to the border. Dropping the magnet on empty space, or
// tapping it, unlinks. Whoever changes an object recomputes the lines linked to it (in derived, like
// combined shapes): this doesn't go into undo, which only repeats the change and derives the rest.

let linkG; // valid after initConnectorsUI()

const LINK_COLOR = '#2f9e44';

// the objects that can receive an end, topmost first
function linkCandidates(skip) {
  const out = [];
  for (const [lid, list] of sortedObjects(S.doc, !!focus?.shape)) {
    const l = layerOf(lid);
    if (!l || !l.visible || dimmed(lid)) continue;
    for (const o of list) if (o.id !== skip && canHold(o) && inFocus(o)) out.push(o);
  }
  return out.reverse();
}

// outline of an object in green (the magnet's target)
function drawLinkHint(o) {
  linkG.textContent = '';
  if (!o) return;
  let d = '';
  for (const [ax, ay, bx, by] of outlineOf(o).segs) {
    const a = toScreen({ x: ax, y: ay }), b = toScreen({ x: bx, y: by });
    d += `M${r2(a.x)} ${r2(a.y)}L${r2(b.x)} ${r2(b.y)}`;
  }
  el('path', { d, fill: 'none', stroke: 'rgba(255,255,255,0.85)', 'stroke-width': 5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, linkG);
  el('path', { d, fill: 'rgba(47,158,68,0.08)', stroke: LINK_COLOR, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, linkG);
}

// where an end's magnet goes (on screen): a little beyond it, in the direction the line leaves
// Loose: beyond the end, in the direction the line leaves, facing outward. Linked: on the path from the
// end to the border point it is linked to, facing the object; `to` = that point.
function magnetSpot(o, which) {
  const a = toScreen(which === 'm1' ? { x: o.x1, y: o.y1 } : { x: o.x2, y: o.y2 });
  const cv = lineCurve(o), e = Math.min(cv.len / 4, 8 / S.view.k);
  const b = toScreen(cv.len > 1e-6 ? cv.at(which === 'm1' ? e : cv.len - e) : { x: o.x1 - 1, y: o.y1 });
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  let ux = (a.x - b.x) / d, uy = (a.y - b.y) / d, dist = 50; // beyond the line's frame
  const c = o[which === 'm1' ? 'c1' : 'c2'], t = Array.isArray(c) && S.doc.objects[c[0]];
  let to = null;
  if (canHold(t)) {
    to = toScreen(holdPoint(t, c));
    const g = Math.hypot(to.x - a.x, to.y - a.y);
    if (g > 1) { ux = (to.x - a.x) / g; uy = (to.y - a.y) / g; dist = Math.max(g / 2, 46); } // halfway (or beyond the border, if the gap is short)
  }
  return { x: a.x + ux * dist, y: a.y + uy * dist, end: a, to, ang: (Math.atan2(uy, ux) * 180) / Math.PI };
}

// `ang` = where the magnet's legs point (degrees, on screen)
function magnetIcon(parent, ang, on) {
  el('circle', { r: 16, fill: 'transparent' }, parent); // touch area
  el('circle', { r: 11, fill: on ? LINK_COLOR : 'white', stroke: on ? 'white' : '#1b1b1b', 'stroke-width': 1.5 }, parent);
  parent = el('g', { transform: `rotate(${r2((ang ?? -90) + 90)})` }, parent);
  // horseshoe: the arc at the bottom, the two legs up, with light tips
  el('path', { d: 'M-4.5 -5.5V0.5A4.5 4.5 0 0 0 4.5 0.5V-5.5', fill: 'none', stroke: on ? 'white' : '#e03131', 'stroke-width': 3 }, parent);
  el('path', { d: 'M-4.5 -6V-3.5M4.5 -6V-3.5', fill: 'none', stroke: on ? '#d3f9d8' : '#adb5bd', 'stroke-width': 3 }, parent);
  // linked: with the mouse over it, a diagonal slash says a click cuts the link
  if (on) el('path', { class: 'magcut', d: 'M-9 9L9 -9', stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, parent);
}

// the two magnets of the selected line (green = that end is linked)
// the shortcut chips (see editChips in selection.js)
async function chipTap(kind, at) {
  if (kind === 'lens') {
    const L = await import('./lens.js');
    if (S.ui.lens) { (await import('./palettes.js')).closePopup(); return L.setLens(false); }
    return L.openLens(at);
  }
  const M = await import('./mask.js'), m = M.maskOfSel();
  if (!m) return;
  if (kind === 'minv') return M.invertMask(m.id);
  if (kind === 'mdel') return M.deleteMask(m.id);
  if (kind === 'mlens') {
    // the mask's own lens: the mask alone (Edit mask), with its lens open; tapped again: the lens closes
    const L = await import('./lens.js');
    if (S.ui.lens && S.ui.maskEdit === m.id) { (await import('./palettes.js')).closePopup(); return L.setLens(false); }
    if (S.ui.lens) L.setLens(false);
    if (!(S.sel.size === 1 && S.sel.has(m.id))) M.editMask(m.id); // (the lens of the mask itself)
    return L.openLens(at);
  }
  if (S.ui.maskEdit === m.id) M.doneMask(m.id); else M.editMask(m.id);
}

export function magnets(o) {
  for (const [m, c] of [['m1', 'c1'], ['m2', 'c2']]) {
    const on = Array.isArray(o[c]) && canHold(S.doc.objects[o[c][0]]);
    const s = magnetSpot(o, m);
    // linked: a discreet dashed line from the end, through the magnet, to the object's point
    if (on) {
      const far = Math.hypot(s.to.x - s.end.x, s.to.y - s.end.y) >= Math.hypot(s.x - s.end.x, s.y - s.end.y) ? s.to : s;
      el('line', { x1: r2(s.end.x), y1: r2(s.end.y), x2: r2(far.x), y2: r2(far.y), stroke: LINK_COLOR, 'stroke-width': 1.2, 'stroke-dasharray': '3 3', opacity: 0.8, class: 'nohit' }, ov.sel);
      el('circle', { cx: r2(s.to.x), cy: r2(s.to.y), r: 2.5, fill: LINK_COLOR, class: 'nohit' }, ov.sel);
    }
    const g = el('g', { transform: `translate(${r2(s.x)} ${r2(s.y)})`, 'data-h': m }, ov.sel);
    el('title', null, g).textContent = on ? 'Linked: click to cut the link, or drag to another object' : 'Drag onto an object to link this end to it';
    magnetIcon(g, s.ang, on);
  }
}

// Dragging the magnet: the ghost goes with the finger; dropped on an object, it links the end to it
// (the line doesn't move); dropped on empty space, or just tapped, it unlinks.
function magnetAction(which, e) {
  const o = selected()[0];
  if (!o || o.type !== 'line') return null;
  const c = which === 'm1' ? 'c1' : 'c2';
  const end = which === 'm1' ? { x: o.x1, y: o.y1 } : { x: o.x2, y: o.y2 };
  const g = el('g', { class: 'nohit' }, linkG.parentNode);
  let moved = false, target = null;
  const show = (ev) => {
    g.textContent = '';
    const a = toScreen(end);
    el('line', { x1: r2(a.x), y1: r2(a.y), x2: ev.clientX, y2: ev.clientY, stroke: LINK_COLOR, 'stroke-width': 2, 'stroke-dasharray': '5 4' }, g);
    magnetIcon(el('g', { transform: `translate(${ev.clientX} ${ev.clientY})` }, g), (Math.atan2(ev.clientY - a.y, ev.clientX - a.x) * 180) / Math.PI, !!target);
  };
  const done = () => { g.remove(); drawLinkHint(null); };
  return {
    move(ev) {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
      moved = true;
      target = objectAtPoint(linkCandidates(o.id), toWorld(ev.clientX, ev.clientY), 8 / S.view.k);
      drawLinkHint(target);
      show(ev);
    },
    up() {
      done();
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      if (target && S.doc.objects[target.id]) {
        if (exec([{ k: 'set', id: o.id, p: { [c]: holdFor(S.doc.objects[target.id], end) } }])) toast('Linked: this end now follows the object');
      } else if (Array.isArray(cur[c])) {
        if (exec([{ k: 'set', id: o.id, p: { [c]: '' } }])) toast('Unlinked');
      } else if (!moved) toast('Drag the magnet onto an object to link this end to it');
      queueOverlay();
    },
    cancel() { done(); },
  };
}

// the lines that need to follow: those that changed and those linked to something that changed
export function linkOps(touched) {
  if (!touched.size) return [];
  const out = [];
  for (const id in S.doc.objects) {
    const l = S.doc.objects[id];
    if (!isConnector(l)) continue;
    if (!touched.has(id) && !(Array.isArray(l.c1) && touched.has(l.c1[0])) && !(Array.isArray(l.c2) && touched.has(l.c2[0]))) continue;
    const p = connectorPatch(S.doc, l);
    if (p) out.push({ k: 'set', id, p });
  }
  return out;
}

// Moving/rotating/stretching the line (or dragging an end) without the object linked to it: the end
// stays linked, with the new distance to it. If the object goes along, the link doesn't change.
export function relinkMoved(ops) {
  const ids = new Set(ops.map((op) => op.id ?? op.o?.id));
  let changed = false;
  const out = ops.map((op) => {
    if (op.k !== 'set') return op;
    const o = S.doc.objects[op.id];
    if (!isConnector(o)) return op;
    let p = null;
    for (const [c, x, y] of [['c1', 'x1', 'y1'], ['c2', 'x2', 'y2']]) {
      if (!Array.isArray(o[c]) || c in op.p || ids.has(o[c][0])) continue;
      const t = S.doc.objects[o[c][0]];
      if (!canHold(t)) continue;
      const nx = x in op.p ? op.p[x] : o[x], ny = y in op.p ? op.p[y] : o[y];
      if (Math.abs(nx - o[x]) <= 0.01 && Math.abs(ny - o[y]) <= 0.01) continue;
      p = p || { ...op.p };
      p[c] = holdFor(t, { x: nx, y: ny });
    }
    if (!p) return op;
    changed = true;
    return { ...op, p };
  });
  return changed ? out : ops;
}

// copies: the copied line stays attached only to what was copied along with it (to its copy)
export function linkCopies(srcs, list) {
  const map = new Map(srcs.map((src, i) => [src.id, list[i].id]));
  for (const o of list) {
    for (const c of ['c1', 'c2']) {
      if (!Array.isArray(o[c])) continue;
      const n = map.get(o[c][0]);
      if (n) o[c] = [n, ...o[c].slice(1)];
      else delete o[c];
    }
  }
}

function marqueeAction(e) {
  const rect = el('rect', { fill: 'rgba(6,103,194,0.10)', stroke: BLUE, 'stroke-width': 1, 'stroke-dasharray': '4 3' }, ov.marquee);
  const add = e.shiftKey ? new Set(S.sel) : new Set();
  let moved = false;
  return {
    move(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4) moved = true;
      setAttrs(rect, {
        x: Math.min(e.clientX, ev.clientX), y: Math.min(e.clientY, ev.clientY),
        width: Math.abs(ev.clientX - e.clientX), height: Math.abs(ev.clientY - e.clientY),
      });
    },
    up(ev) {
      rect.remove();
      if (!moved) return tapSelect(ev);
      const a = toWorld(Math.min(e.clientX, ev.clientX), Math.min(e.clientY, ev.clientY));
      const b = toWorld(Math.max(e.clientX, ev.clientX), Math.max(e.clientY, ev.clientY));
      for (const id in S.doc.objects) {
        const o = S.doc.objects[id], l = layerOf(o.layer);
        if (!usable(l) || !pickable(o)) continue;
        const bb = aabb(o);
        if (bb.x <= b.x && bb.x + bb.w >= a.x && bb.y <= b.y && bb.y + bb.h >= a.y) add.add(id);
      }
      select(add);
    },
    cancel() { rect.remove(); },
  };
}

export function selectAction(e) {
  const t = document.elementFromPoint(e.clientX, e.clientY);
  const n = t?.closest?.('[data-n]')?.getAttribute('data-n');
  if (n && S.ui.nodeEdit && n[0] === 'd') { // the "−" dot next to the highlighted point
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) removeNode(); }, cancel() {} };
  }
  if (n && S.ui.nodeEdit) return nodeAction(n[0], +n.slice(1), e);
  if (S.ui.nodeEdit && objectAt(t) === S.ui.nodeEdit.id) return curveTapAction(e);
  const h = t?.closest?.('[data-h]')?.getAttribute('data-h');
  if (h === 'rot') return rotateAction(e);
  if (h === 'unlock') {
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) lockSelection(); }, cancel() {} };
  }
  if (h === 'chip-lens' || h === 'chip-mlens' || h === 'chip-mask' || h === 'chip-minv' || h === 'chip-mdel') {
    // the Lens / Mask shortcut beside the frame: a tap opens that lens or mask (tapped while editing: done)
    const at = t.closest('[data-h]').getBoundingClientRect();
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) chipTap(h.slice(5), at); }, cancel() {} };
  }
  if (h === 'lock') {
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) toggleScaleLock(); }, cancel() {} };
  }
  if (h === 'p1' || h === 'p2') return endpointAction(h);
  if (h === 'm1' || h === 'm2') return magnetAction(h, e);
  if (h === 'g1' || h === 'g2' || h === 'l1' || h === 'l2' || h === 'f1' || h === 'f2') return gradAction(h, e);
  if (h === 'po') return patternMoveAction(e);
  if (h === 'pm') return bendAction();
  if (h && /^wp\d+$/.test(h)) return lensAction(+h.slice(2), e);
  if (h === 'move') {
    // Inside the selection frame, but over ANOTHER object (a circle inside the
    // selected square, for example): that other one is what the person wants to grab.
    const under = objectUnder(e);
    if (under && !S.sel.has(under) && !e.shiftKey) selectAt(under);
    return moveAction(e);
  }
  if (h) return resizeAction(h, e);
  const id = objectAt(t);
  if (!id || S.doc.objects[id]?.lock) return marqueeAction(e); // locked: a tap selects (tapSelect), a drag makes the box
  if (e.shiftKey) { tapSelect(e); return null; }
  if (!S.sel.has(id)) selectAt(id);
  return moveAction(e);
}

export function textAction(tool) {
  // tapping outside a text being typed only finishes that text (and goes back to selection);
  // it doesn't open another text there
  const wasEditing = !!S.ui.editing;
  return {
    move() {},
    up(ev) {
      if (wasEditing) { closeEditor(true); if (S.tool === tool) setTool('select'); return; }
      const o = S.doc.objects[objectAt(document.elementFromPoint(ev.clientX, ev.clientY))];
      if (o?.type === 'text') return editText(o);
      if (o?.type === 'tex') return editTex(o);
      if (activeLayerOK()) (tool === 'tex' ? editTex : editText)(null, toWorld(ev.clientX, ev.clientY));
    },
    cancel() {},
  };
}

// Samples born when dragging the curve, polyline, text and formula buttons: nodes (6 numbers
// each: point, incoming handle, outgoing handle) in a 100 × 50 box, text and LaTeX code.
const DROP_SAMPLE = {
  bezier: [0, 40, 0, 40, 18, 0, 50, 25, 35, 50, 65, 0, 100, 10, 82, 50, 100, 10], // wave with a smooth point in the middle
  polyline: [0, 50, 0, 50, 0, 50, 33, 0, 33, 0, 33, 0, 67, 50, 67, 50, 67, 50, 100, 0, 100, 0, 100, 0], // zigzag
  text: 'Text',
  tex: 'a^2 + b^2 = c^2',
};

// Dragging a figure button out of the strip (idea from the prototype): the figure
// follows the finger and is created where it is dropped. Curve, polyline, text and formula are born as a
// simple sample, already open for editing (the points, or the whole text selected).
export function dropAction(tool, e) {
  if (!activeLayerOK()) return null;
  const type = tool === 'arrow' ? 'line' : tool === 'polygon' || tool === 'star' || isPointTool(tool) ? 'bezier' : tool;
  const o = { id: uid(), type, ...newProps(), ...lineStyle(tool, type) };
  if (tool === 'polygon' || tool === 'star') Object.assign(o, polyProps(tool));
  else if (isPointTool(tool)) Object.assign(o, { closed: false, nodes: DROP_SAMPLE[tool].slice() });
  const texty = type === 'text' || type === 'tex';
  if (type === 'text') Object.assign(o, { size: S.text.size, text: DROP_SAMPLE.text, ...textStyleNew() });
  // the formula is drawn by MathJax (takes a moment): until then, the ghost shows the code
  let ready = null;
  if (type === 'tex') {
    Object.assign(o, { size: S.text.size, tex: DROP_SAMPLE.tex });
    ready = renderTex(DROP_SAMPLE.tex).then((r) => { if (r.mj) { o.mj = r.mj; if (S.ui.action === me) update(lastEv); } return r; }).catch((err) => ({ error: err.message }));
  }
  const look = () => (type === 'tex' && !o.mj ? { ...o, type: 'text', text: DROP_SAMPLE.tex } : o);
  const pb = type === 'bezier' ? bezBox(o.nodes, !!o.closed) : null;
  const g = el('g', { opacity: 0.5 }, G.drafts);
  setCursor('copy');
  const size = 110 / S.view.k, targets = alignTargets();
  let lastEv = e, me = null;
  const update = (ev) => {
    lastEv = ev;
    const p = toWorld(ev.clientX, ev.clientY), st = snapStep();
    if (type === 'line') Object.assign(o, { x1: r2(snapN(p.x - size / 2)), y1: r2(snapN(p.y + size / 3)), x2: r2(snapN(p.x + size / 2)), y2: r2(snapN(p.y - size / 3)) });
    else if (texty) {
      // text: its middle sits under the finger
      const b = localBox({ ...look(), x: 0, y: 0 });
      Object.assign(o, { x: r2(snapN(p.x - b.w / 2)), y: r2(snapN(p.y - b.h / 2)) });
    } else {
      const sz = st ? Math.max(st, Math.round(size / st) * st) : size;
      const hz = pb ? (sz * pb.h) / pb.w : sz;
      Object.assign(o, { x: r2(snapN(p.x - sz / 2)), y: r2(snapN(p.y - hz / 2)), w: r2(sz), h: r2(hz) });
    }
    if (targets) {
      const a = alignBox(aabb(look()), targets);
      if (type === 'line') Object.assign(o, { x1: r2(o.x1 + a.dx), y1: r2(o.y1 + a.dy), x2: r2(o.x2 + a.dx), y2: r2(o.y2 + a.dy) });
      else Object.assign(o, { x: r2(o.x + a.dx), y: r2(o.y + a.dy) });
      drawGuides(aabb(look()), targets);
    }
    drawObject(look(), g);
    net.draft(look());
  };
  update(e);
  // after creating: curve and polyline open the points; text and formula open the box with everything selected
  const created = () => {
    setTool('select');
    select([o.id]);
    const n = S.doc.objects[o.id];
    if (!n) return;
    if (isPointTool(tool)) enterNodeEdit(n.id);
    else if (type === 'text') { editText(n); editor.select(); }
    else if (type === 'tex') { editTex(n); editor.select(); }
  };
  me = {
    move: update,
    up(ev) {
      update(ev);
      g.remove();
      clearGuides();
      net.draft(null);
      const overPalette = G.menu.contains(document.elementFromPoint(ev.clientX, ev.clientY));
      if (overPalette) return;
      if (type !== 'tex' || o.mj) { if (addNew([o])) created(); return; }
      // formula not drawn yet: wait for MathJax
      ready.then((r) => {
        if (!r.mj) return toast(`LaTeX: ${r.error || 'could not draw the formula'}`);
        o.mj = r.mj;
        if (activeLayerOK() && addNew([o])) created();
      });
    },
    cancel() { g.remove(); clearGuides(); net.draft(null); },
  };
  return me;
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initConnectorsUI() {
  linkG = el('g', { class: 'nohit' }, G.overlay);
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.magcut{display:none}[data-h="m1"]:hover .magcut,[data-h="m2"]:hover .magcut{display:inline}' }));
}
