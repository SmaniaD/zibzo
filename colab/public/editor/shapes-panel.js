// shapes-panel.js — Shapes and Result panels (the shapes kept in a combined shape)
// (moved out of app.js; the parts connect through import/export, see app.js)

import { membersOf } from '../boolean.js';
import { button, clamp, el, icon, setAttrs, store, ui } from '../ui.js';
import { BOPS, aabb, boxCenter, isMask, localBox, masksOf, spec } from '../shared.js';
import { S, focus, panels, r2, uid } from './state.js';
import { buildTree, curLevel, drawObject, nodes, setLevel } from './render.js';
import { breakCompound, current, exec, isLive, isPoly, isStar, pick } from './ops.js';
import { select } from './selection.js';
import { toast } from './chips.js';
import { nodesPatch } from './bezier.js';
import { label } from './object-buttons.js';
import { gwLens, hasGWarp, hasWarp, isFlat } from '../warp.js';
import { lensable, openLens } from './lens.js';

// ---- Shapes panel (only in the shapes tab of a combined shape)
// Like the levels panel: the shapes front to back; each with the eye (counts or not in the
// operation) and its operation with those below (tap cycles: unite → subtract → intersect → exclude).
// Tapping the row selects the shape. "Highlight" fades the others and leaves only the chosen one tappable.

const shl = { on: false };
const BOP_LABEL = { unite: 'Unite', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };
const BOP_ICON = { unite: 'opUnite', subtract: 'opSubtract', intersect: 'opIntersect', exclude: 'opExclude' };
const shapeName = (o) => (isLive(o) ? 'Combined shape' : o.type === 'rect' ? (o.rr > 0 ? 'Rounded rectangle' : 'Rectangle')
  : o.type === 'ellipse' ? (Math.abs(o.w - o.h) < 0.5 ? 'Circle' : 'Ellipse') : o.type === 'line' ? 'Thick arrow' : isStar(o) ? `Star (${o.sides} points)` : isPoly(o) ? (o.sides === 3 ? 'Triangle' : `Polygon (${o.sides} sides)`) : o.type === 'bezier' ? 'Curve' : o.type);

// how a stored shape shows in the shapes tab: only the outline (the color is the result's)
export function memberLook(o, g) {
  const act = S.sel.has(o.id), faded = shl.on && !act;
  if (g) g.classList.toggle('nopick', faded);
  return { ...o, fill: 'none', hatch: 'solid', grad: 'none', stroke: o.boff ? '#8a94a0' : act ? '#e8590c' : '#0667C2', sw: act ? 3 : 2, dash: o.boff ? 'dash' : 'solid', op: faded ? 0.15 : 1 };
}

let shapesQueued = false;
export function queueShapesPanel() {
  if (shapesQueued) return;
  shapesQueued = true;
  requestAnimationFrame(() => {
    shapesQueued = false;
    for (const m of membersOf(S.doc, curLevel())) { const g = nodes.get(m.id); if (g) drawObject(m, g); }
    panels.shapes?.refresh();
    panels.result?.refresh();
  });
}

function toggleButton(body, x, y, w, text, title, on, tap) {
  const b = el('g', { transform: `translate(${x} ${y})` }, body);
  el('title', null, b).textContent = title;
  el('rect', { width: w, height: 32, rx: 7, fill: on ? 'url(#gradOn)' : 'url(#gradOff)', 'fill-opacity': on ? 1 : 0.88, stroke: 'var(--on-edge)', 'stroke-width': on ? 2 : 0 }, b);
  el('text', { x: w / 2, y: 21, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle', fill: on ? 'var(--ink-on)' : 'var(--ink)', 'pointer-events': 'none' }, b).textContent = text;
  ui(b, { tap });
}

// The lens on a shape of the tree (a flat one doesn't count): its own (wp), else the outermost of those it
// shares with other shapes (gw). ids: the objects to select to edit it; out: it also covers shapes of other levels.
const LENS_TAG = '#7048e8'; // the lens grid's violet (lens.js)
const MASK_TAG = '#0c8599'; // the Mask tag's teal (apart from the lens's violet)
function rowLens(o) {
  if (hasWarp(o) && !isFlat(o.wp)) return { ids: [o.id] };
  const list = hasGWarp(o) && !isMask(o) ? o.gw.filter((e) => !isFlat(gwLens(e.slice(1)))) : [];
  if (!list.length) return null;
  const k = list[list.length - 1][0];
  const all = Object.values(S.doc.objects).filter((x) => hasGWarp(x) && x.gw.some((e) => e[0] === k));
  return { ids: all.map((x) => x.id), out: all.some((x) => x.cmp !== o.cmp) };
}

// the tree rows: the outer shape, and below it the shapes of each open combined shape
const shapeOpen = new Set();
function shapeRows() {
  const rows = [], root = S.doc.objects[focus.id];
  // the path to the open level always stays open
  for (let o = S.doc.objects[curLevel()], n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) shapeOpen.add(o.id);
  const walk = (rid, depth) => {
    const ms = membersOf(S.doc, rid).reverse(); // the front one first, as in the levels
    ms.forEach((m, i) => {
      rows.push({ m, depth, parent: rid, base: i === ms.length - 1, above: i > 0 ? ms[i - 1] : null });
      if (isLive(m) && shapeOpen.has(m.id)) walk(m.id, depth + 1);
    });
  };
  rows.push({ m: root, depth: 0, parent: null, base: false, root: true });
  walk(root.id, 1);
  return rows;
}

let shapeScroll = 0, rowHits = [], opPick = null;
const BOP_SYM = { unite: '∪', subtract: '−', intersect: '∩', exclude: '⊕' };

// Dragging shape A over shape B: a new combined shape is born in place of B (same level,
// same operation), with B below and A on top, united; tapping the symbol between them changes the operation.
// Dropping on "Result" takes A to the top of the outer level.
function forkShapes(A, row) {
  const B = row.m, from = A.cmp;
  if (membersOf(S.doc, from).length <= 1) return toast('That would leave a combined shape empty');
  if (row.root) {
    if (from === focus.id) return;
    const top = membersOf(S.doc, focus.id).pop();
    exec([{ k: 'set', id: A.id, p: { cmp: focus.id, bop: 'unite', z: (top?.z ?? 0) + 1, layer: B.layer } }]);
    return;
  }
  if (isLive(A) && isInside(B.id, A.id)) return toast('A shape cannot go inside itself');
  const c = boxCenter(localBox(B)), pt = [c.x, c.y, c.x, c.y, c.x, c.y];
  const C = {
    id: uid(), type: 'bezier', layer: B.layer, z: B.z, closed: true, live: true, cmp: B.cmp, bop: current(B, 'bop'), boff: false,
    ...pick(B, ['stroke', 'fill', 'sw', 'dash', 'dl', 'dg', 'op']), ...nodesPatch([...pt, ...pt], true, [2]),
    ...(B.tl ? { tl: B.tl } : {}),
  };
  exec([
    { k: 'add', o: C },
    { k: 'set', id: B.id, p: { cmp: C.id, bop: 'unite', z: 1 } },
    { k: 'set', id: A.id, p: { cmp: C.id, bop: 'unite', z: 2, layer: B.layer, group: '' } },
  ]);
  shapeOpen.add(C.id);
  queueShapesPanel();
  toast('New branch: tap the blue symbol between the two shapes to choose the operation');
}
export function buildShapesPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, RH = 38;
  let y = 8;
  const R = S.doc.objects[focus.id];
  if (!isLive(R)) { label(body, pad, y + 14, 'Not a combined shape anymore'); return y + 30; }
  const cur = curLevel(), rows = shapeRows();
  const act = Object.values(S.doc.objects).find((o) => S.sel.has(o.id) && o.cmp === cur);
  const top = panels.shapes ? panels.shapes.y : 140;
  const maxRows = shapesSize.h ? clamp(Math.floor((shapesSize.h + 4) / RH), 2, 60) : clamp(Math.floor((window.innerHeight - top - 250) / RH), 3, 14), maxScroll = Math.max(0, rows.length - maxRows);
  shapeScroll = clamp(shapeScroll, 0, maxScroll);
  if (maxScroll) {
    const track = maxRows * RH - 4;
    el('rect', { x: width - 5, y: y + (shapeScroll / rows.length) * track, width: 3, height: (maxRows / rows.length) * track, rx: 1.5, fill: 'var(--panel-text)', 'fill-opacity': 0.6 }, body);
  }
  rowHits = [];
  shapesListH = maxRows * RH;
  // The tree: each level has its column on the left (wider when the panel is wide), with
  // a line joining the level's shapes and, on it, the operation symbol between a shape and those below.
  // The width left beyond the rows' text is split among the depths: with a wide
  // panel, each level goes further right and the symbols grow.
  const maxDepth = Math.max(1, ...rows.map((r) => Math.min(r.depth, 6)));
  // The shapes all sit against the right, with a fixed width; the rest of the width belongs to the
  // tree, split into one band per depth (like a dendrogram).
  const RW = clamp(inner - 34 * maxDepth, 172, 200), B = (inner - RW) / maxDepth, BR = clamp(Math.round(B * 0.3), 9, RH / 2 - 2);
  const linesG = el('g', { 'pointer-events': 'none' }, body), y0 = y;
  let pickAt = null;
  for (const r of rows.slice(shapeScroll, shapeScroll + maxRows)) {
    r.y = y;
    const { m } = r, on = S.sel.has(m.id), level = isLive(m) && m.id === cur;
    const ind = r.root ? 0 : inner - RW;
    const row = el('g', { transform: `translate(${pad} ${y})`, color: on ? 'var(--ink-on)' : 'var(--row-text)' }, body);
    const bg = el('g', null, row);
    el('rect', { x: ind, width: inner - ind, height: RH - 4, rx: 7, fill: on ? 'url(#gradOn)' : 'var(--row)', stroke: level ? '#e8590c' : 'var(--on-edge)', 'stroke-width': on || level ? 2 : 0 }, bg);
    // Result always has the tag (filled when bent, outlined when not): its lens is the whole shape's
    const tx = ind + (r.root ? 30 : 48), lens = rowLens(m) || (r.root && lensable(m) ? { ids: [m.id], flat: true } : null);
    // a shape bent by a lens gets a violet "Lens" tag on the right (the texts are cut short before it);
    // tapping the tag selects the shape and opens its lens for editing
    const tagX = (r.root ? inner : inner - 20) - 40;
    // a "Mask" tag before it: the combined shape is cut by a mask of its group ('cut'), or is itself a mask ('self')
    // (only the whole shape can be: the shapes kept inside it are in no group)
    const mk = !r.root ? null : isMask(m) ? 'self' : masksOf(S.doc, m).length ? 'cut' : null, mkX = tagX - 46;
    const txt = lens || mk ? el('svg', { x: tx, y: 0, width: Math.max(10, (mk ? mkX : tagX) - 4 - tx), height: RH - 4, overflow: 'hidden', 'pointer-events': 'none' }, bg) : bg;
    const t0 = lens || mk ? 0 : tx;
    el('text', { x: t0, y: 15, 'font-size': 12, fill: 'currentColor', 'pointer-events': 'none', 'font-weight': on || level ? 'bold' : 'normal', opacity: m.boff ? 0.45 : 1 }, txt)
      .textContent = r.root ? 'Result' : shapeName(m);
    el('text', { x: t0, y: 29, 'font-size': 10.5, fill: 'currentColor', 'pointer-events': 'none', opacity: 0.75 }, txt)
      .textContent = r.root ? (level ? 'editing its shapes' : 'tap to edit its shapes') : (r.base ? 'base' : 'with the shapes below') + (level ? ' · editing inside' : '');
    rowHits.push({ y, r });
    let s0 = 0;
    ui(bg, {
      down() { s0 = shapeScroll; },
      move(e, dx, dy, moved) {
        const to = clamp(s0 - Math.round(dy / RH), 0, maxScroll);
        if (moved && to !== shapeScroll) { shapeScroll = to; panels.shapes.refresh(); }
      },
      tap() {
        // Result: its level opens and the whole shape is selected (for its lens, styles, size...), like any other row
        if (r.root) { setLevel(focus.id); select([m.id], false); return; }
        // the chosen shape can be at any depth: its level becomes the open one
        setLevel(r.parent);
        select([m.id], false);
      },
    });
    if (lens) {
      const tg = el('g', { transform: `translate(${tagX} 8)`, class: lens.flat ? 'lens-tag lens-tag-off' : 'lens-tag' }, row);
      el('title', null, tg).textContent = r.root ? 'Lens on the whole shape: tap to bend it (or edit its lens)'
        : 'Bent by a lens: tap to select this shape and edit its lens';
      el('rect', { x: -2, y: -6, width: 40, height: RH - 4, fill: 'transparent' }, tg); // touch area
      el('rect', lens.flat ? { width: 36, height: 18, rx: 9, fill: 'none', stroke: LENS_TAG, 'stroke-width': 1.5 } : { width: 36, height: 18, rx: 9, fill: LENS_TAG, stroke: 'white', 'stroke-width': 1 }, tg);
      el('text', { x: 18, y: 13, 'font-size': 11, 'font-weight': 'bold', 'text-anchor': 'middle', fill: lens.flat ? 'currentColor' : 'white', 'pointer-events': 'none' }, tg).textContent = 'Lens';
      ui(tg, {
        tap() {
          const at = tg.getBoundingClientRect(); // (before the panel moves away from the new selection)
          // Result: the whole shape is selected (only for its lens: it can't be tapped in this tab) and its own lens opens
          if (r.root) { setLevel(focus.id); select([m.id], false); openLens(at); return; }
          if (lens.out) return toast('This lens also bends shapes outside this level: edit it in the drawing, with all of them selected');
          setLevel(r.parent);
          select(lens.ids, false);
          openLens(at);
        },
      });
    }
    if (mk) {
      const tg = el('g', { transform: `translate(${mkX} 8)`, class: 'mask-tag' }, row);
      const tip = mk === 'self' ? 'This combined shape is a mask: its shapes here change the mask, and the masked group follows'
        : 'Cut by a mask: in the drawing, select its group and use Edit mask in Info';
      el('title', null, tg).textContent = tip;
      el('rect', { x: -2, y: -6, width: 46, height: RH - 4, fill: 'transparent' }, tg); // touch area
      el('rect', { width: 42, height: 18, rx: 9, fill: mk === 'self' ? MASK_TAG : 'none', stroke: mk === 'self' ? 'white' : MASK_TAG, 'stroke-width': mk === 'self' ? 1 : 1.5 }, tg);
      el('text', { x: 21, y: 13, 'font-size': 11, 'font-weight': 'bold', 'text-anchor': 'middle', fill: mk === 'self' ? 'white' : 'currentColor', 'pointer-events': 'none' }, tg).textContent = 'Mask';
      ui(tg, { tap() { toast(mk === 'self' ? 'This combined shape is a mask: change its shapes here and the mask follows' : 'Cut by a mask: in the drawing, select its group and tap Edit mask in Info'); } });
    }
    const small = (x, ic, title, tap) => {
      const g = el('g', { transform: `translate(${x} 5)` }, row);
      el('title', null, g).textContent = title;
      el('rect', { x: -3, y: -5, width: 28, height: RH - 4, fill: 'transparent' }, g);
      g.appendChild(icon(ic, { width: 2 }));
      ui(g, { tap });
    };
    if (isLive(m) && !r.root) {
      // triangle: opens/closes the inner shapes in the tree
      const g = el('g', { transform: `translate(${ind + 2} 0)` }, row);
      el('title', null, g).textContent = shapeOpen.has(m.id) ? 'Hide the shapes inside' : 'Show the shapes inside';
      el('rect', { width: 14, height: RH - 4, fill: 'transparent' }, g);
      el('path', { d: shapeOpen.has(m.id) ? 'M2 13 L12 13 L7 20 Z' : 'M4 10 L11 16.5 L4 23 Z', fill: 'currentColor' }, g);
      ui(g, { tap() { if (shapeOpen.has(m.id)) { shapeOpen.delete(m.id); if (curLevel() !== focus.id && isInside(curLevel(), m.id)) setLevel(m.cmp); } else shapeOpen.add(m.id); panels.shapes.refresh(); } });
    }
    if (!r.root) {
      small(ind + 18, m.boff ? 'eyeoff' : 'eye', m.boff ? 'Use this shape again' : 'Leave this shape out for now', () => exec([{ k: 'set', id: m.id, p: { boff: !m.boff } }]));
      // handle to drag the shape over another: the two become a new pair, in place of the bottom one
      const gr = el('g', { transform: `translate(${inner - 20} 0)` }, row);
      el('title', null, gr).textContent = 'Drag onto another shape to pair them in a new branch (or onto Result to bring it to the top)';
      el('rect', { width: 20, height: RH - 4, fill: 'transparent' }, gr);
      for (const [dx2, dy2] of [[7, 11], [13, 11], [7, 17], [13, 17], [7, 23], [13, 23]]) el('circle', { cx: dx2, cy: dy2, r: 1.6, fill: 'currentColor', 'pointer-events': 'none' }, gr);
      let ghost = null, start = 0, target = null;
      ui(gr, {
        down() { start = rowHits.find((h) => h.r === r)?.y ?? 0; },
        move(e, dx, dy, moved) {
          if (!moved) return;
          if (!ghost) ghost = el('rect', { x: pad, width: inner, height: RH - 4, rx: 7, fill: 'none', stroke: '#e8590c', 'stroke-width': 2.5, 'stroke-dasharray': '5 3', 'pointer-events': 'none' }, body);
          const yy = start + RH / 2 + dy, hit = rowHits.find((h) => yy >= h.y && yy < h.y + RH);
          target = hit && hit.r !== r ? hit.r : null;
          ghost.setAttribute('visibility', target ? 'visible' : 'hidden');
          if (target) ghost.setAttribute('y', target.y ?? hit.y);
        },
        up() {
          ghost?.remove(); ghost = null;
          if (target) forkShapes(m, target);
          target = null;
        },
      });
    }
    y += RH;
  }
  // The tree, strictly binary: in a level with shapes A, B, C (A in front) the result is
  // A op (B op C), so each symbol is a node with exactly two branches — its shape on top and,
  // below, the next node (or the base shape). A level's nodes take the column to the left of its
  // shapes, the outer one furthest left.
  const listTop = y0, listBot = y0 + maxRows * RH - 4, cy = (v) => clamp(v, listTop, listBot);
  const levels = new Map();
  rows.forEach((r, k) => { if (!r.root) (levels.get(r.parent) || levels.set(r.parent, []).get(r.parent)).push({ r, yb: y0 + (k - shapeScroll) * RH + 17 }); });
  const line = { stroke: '#4dabf7', 'stroke-width': Math.max(2.5, BR / 5), 'stroke-linecap': 'round' };
  const seg = (x1, y1, x2, y2) => { if ((y1 < listTop && y2 < listTop) || (y1 > listBot && y2 > listBot)) return; el('line', { x1, y1: cy(y1), x2, y2: cy(y2), ...line }, linesG); };
  const ybOf = {};
  rows.forEach((r, k) => { ybOf[r.m.id] = y0 + (k - shapeScroll) * RH + 17; });
  const xr = pad + inner - RW; // left edge of the shapes
  for (const [pid, list] of levels) {
    const n = list.length, d = Math.min(list[0].r.depth, 6), bs = pad + (d - 1) * B, off = Math.min(14, B * 0.2);
    const col = (B - off) / Math.max(1, n - 1), br = clamp(Math.min(BR, col / 2 - 1), 7, BR);
    let ax = xr, ay = list[n - 1].yb; // a base
    for (let i = n - 2; i >= 0; i--) {
      const a = list[i].r.m, x = bs + off + col * (i + 0.5), top = list[i].yb, bot = ay, mid = (top + bot) / 2;
      seg(x, top, xr, top); seg(x, bot, ax, bot); seg(x, top, x, bot);
      ax = x; ay = mid;
      if (mid < listTop || mid > listBot) continue;
      const c = a.boff ? null : a.bop || 'unite', picking = opPick === a.id;
      const g = el('g', { transform: `translate(${x} ${mid})` }, body);
      el('title', null, g).textContent = c ? `${shapeName(a)} ${BOP_LABEL[c].toLowerCase()} the shapes below — tap to choose another operation` : 'The shape above is left out';
      el('circle', { r: br + 4, fill: 'transparent' }, g); // touch area
      el('circle', { r: br, fill: c ? '#0667C2' : '#8a94a0', stroke: picking ? '#e8590c' : 'white', 'stroke-width': picking ? 2.5 : 1.5 }, g);
      el('text', { y: br * 0.5, 'font-size': br * 1.45, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'white', 'pointer-events': 'none' }, g).textContent = BOP_SYM[a.bop || 'unite'];
      ui(g, { tap() { opPick = picking ? null : a.id; panels.shapes.refresh(); } });
      if (picking) pickAt = { a, x, y: mid };
    }
    // the level's result goes up to the combined shape it makes up (or up to "Result")
    const xc = bs + off / 2;
    if (pid in ybOf) { seg(xc, ybOf[pid], xc, ay); seg(xc, ay, ax, ay); }
  }
  // choosing the operation: all four, side by side, next to the tapped symbol
  if (pickAt) {
    const pr = Math.max(BR, 13), n = BOPS.length, cw = Math.max(2 * pr + 6, 56), w = n * cw + 6, h = 2 * pr + 24;
    const px = clamp(pickAt.x + BR + 6, 2, width - w - 2), py = pickAt.y - h / 2;
    const pg = el('g', { transform: `translate(${px} ${py})` }, body);
    el('rect', { width: w, height: h, rx: 9, fill: 'var(--panel)', stroke: '#e8590c', 'stroke-width': 2 }, pg);
    ui(pg.firstChild, {}); // the background swallows the tap
    BOPS.forEach((op, i) => {
      const on = (pickAt.a.bop || 'unite') === op, g = el('g', { transform: `translate(${3 + cw / 2 + i * cw} ${pr + 5})` }, pg);
      el('title', null, g).textContent = BOP_LABEL[op];
      el('circle', { r: pr, fill: on ? '#e8590c' : '#0667C2', stroke: 'white', 'stroke-width': 1.5 }, g);
      el('text', { y: pr * 0.5, 'font-size': pr * 1.45, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'white', 'pointer-events': 'none' }, g).textContent = BOP_SYM[op];
      el('text', { y: pr + 13, 'font-size': 11, 'text-anchor': 'middle', fill: 'var(--panel-text)', 'pointer-events': 'none' }, g).textContent = BOP_LABEL[op];
      ui(g, { tap() { opPick = null; if (!on) exec([{ k: 'set', id: pickAt.a.id, p: { bop: op, boff: false } }]); else panels.shapes.refresh(); } });
    });
  }
  y += 4;
  // changing the order: the front one acts on those below
  const swap = (dir) => {
    if (!act) return toast('Tap a shape in the list first');
    const order = membersOf(S.doc, cur), i = order.findIndex((o) => o.id === act.id), j = i + dir;
    if (j < 0 || j >= order.length) return;
    const other = order[j];
    let za = other.z, zb = act.z;
    if (za === zb) za += dir * 1e-3;
    exec([{ k: 'set', id: act.id, p: { z: za } }, { k: 'set', id: other.id, p: { z: zb } }]);
  };
  const btns = [
    ['up', 'Move the selected shape up the list (it then acts on more shapes)', () => swap(1)],
    ['down', 'Move the selected shape down the list', () => swap(-1)],
    ['bin', 'Remove the selected shape from the combined shape', () => {
      if (!act) return toast('Tap a shape in the list first');
      if (membersOf(S.doc, cur).length <= 1) return toast('A combined shape needs at least one shape');
      exec([{ k: 'del', id: act.id }]);
    }],
  ];
  const bw = (inner - 2 * 4) / 3;
  btns.forEach(([name, title, tap], j) => {
    const b = button({ icon: name, title, tap, w: bw, h: 34, small: true });
    b.g.setAttribute('transform', `translate(${pad + j * (bw + 4)} ${y})`);
    body.appendChild(b.g);
  });
  y += 34 + 6;
  toggleButton(body, pad, y, inner, shl.on ? 'Selected shape highlighted' : 'Highlight selected shape',
    'Only the selected shape stays bright and touchable; the others fade (on this screen only)', shl.on,
    () => { shl.on = !shl.on; queueShapesPanel(); });
  y += 38;
  const nested = cur !== focus.id;
  toggleButton(body, pad, y, inner, nested ? 'Separate this level' : 'Separate shapes',
    nested ? 'The shapes of the level being edited move up into the shape that holds it' : 'Undo the combination: the shapes become separate objects again', false, () => breakCompound(cur, 'release'));
  y += 38;
  toggleButton(body, pad, y, inner, 'Make plain curve', nested ? 'The level being edited becomes an ordinary curve' : 'Keep only the result, as an ordinary curve', false, () => breakCompound(cur, 'flatten'));
  y += 32;
  shapesGripEl?.setAttribute('transform', `translate(${width - 3} ${30 + y + 8 - 3})`); // in the bottom-right corner
  // the right and bottom edges also resize (width only / height only)
  if (shapesEdges) {
    setAttrs(shapesEdges.r, { x: width - 5, y: 30, width: 10, height: y + 8 - 16 });
    setAttrs(shapesEdges.b, { x: 0, y: 30 + y + 8 - 5, width: width - 16, height: 10 });
  }
  return y + 8;
}

// Size of the Shapes panel: width and height of the list (how many rows show), changed
// when dragging the little bottom-right corner; kept in this browser.
export const shapesSize = (() => {
  const v = store.get('shapesSize', null);
  return { w: clamp(+v?.w || 340, 190, 900), h: v?.h ? clamp(+v.h, 72, 2000) : null };
})();
let shapesGripEl = null, shapesListH = 0, shapesEdges = null;
export function shapesGrip() {
  const P = panels.shapes;
  const edge = (cursor, mode) => {
    const r = el('rect', { fill: 'transparent', style: `cursor:${cursor}` }, P.wrap);
    el('title', null, r).textContent = mode === 'w' ? 'Drag to make the panel wider or narrower' : 'Drag to show more or fewer rows';
    let w0 = 0, h0 = 0;
    ui(r, {
      down() { w0 = shapesSize.w; h0 = shapesListH; },
      move(e, dx, dy) { resizeShapes(mode === 'w' ? w0 + dx : w0, mode === 'h' ? h0 + dy : h0); },
      up() { store.set('shapesSize', shapesSize); panels.result?.save(); },
    });
    return r;
  };
  shapesEdges = { r: edge('ew-resize', 'w'), b: edge('ns-resize', 'h') };
  shapesGripEl = el('g', { class: 'grip' }, P.wrap);
  el('title', null, shapesGripEl).textContent = 'Drag to resize the Shapes panel';
  el('rect', { x: -22, y: -22, width: 26, height: 26, fill: 'transparent' }, shapesGripEl);
  el('path', { d: 'M-2 -14 L-14 -2 M-2 -8 L-8 -2', stroke: '#7b8794', 'stroke-width': 2, 'stroke-linecap': 'round', 'pointer-events': 'none' }, shapesGripEl);
  let w0 = 0, h0 = 0;
  ui(shapesGripEl, {
    down() { w0 = shapesSize.w; h0 = shapesListH; },
    move(e, dx, dy) { resizeShapes(w0 + dx, h0 + dy); },
    up() { store.set('shapesSize', shapesSize); panels.result?.save(); },
  });
  shapesGripEl.style.cursor = 'nwse-resize';
  P.refresh();
}
function resizeShapes(w, h) {
  const P = panels.shapes;
  shapesSize.w = Math.round(clamp(w, 190, Math.min(900, window.innerWidth - P.x - 4)));
  shapesSize.h = Math.round(clamp(h, 72, 2000));
  P.setWidth(shapesSize.w);
  // the panels just to the right (Result, Info) make room instead of sitting on top
  for (const Q of [panels.result, panels.info]) {
    if (Q && Q.x >= P.x && Q.x < P.x + shapesSize.w + 10) { Q.x = P.x + shapesSize.w + 10; Q.clampToView(); }
  }
}

// is `id` inside `rid` (at any depth)?
function isInside(id, rid) {
  for (let o = S.doc.objects[id], n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) if (o.cmp === rid) return true;
  return false;
}

// Result panel: the result as a thumbnail, to see the effect while working on the shapes.
// The size changes by dragging the little bottom-right corner, and it is kept in this browser.
export const resultSize = (() => {
  const v = store.get('resultSize', null);
  return { w: clamp(+v?.w || 212, 150, 1200), h: clamp(+v?.h || 150, 80, 1000) };
})();
let gripEl = null;
export function resultGrip() {
  const P = panels.result;
  gripEl = el('g', { class: 'grip' }, P.wrap);
  el('title', null, gripEl).textContent = 'Drag to resize the preview';
  el('rect', { x: -22, y: -22, width: 26, height: 26, fill: 'transparent' }, gripEl);
  el('path', { d: 'M-2 -14 L-14 -2 M-2 -8 L-8 -2', stroke: '#7b8794', 'stroke-width': 2, 'stroke-linecap': 'round', 'pointer-events': 'none' }, gripEl);
  let w0 = 0, h0 = 0;
  ui(gripEl, {
    down() { w0 = resultSize.w; h0 = resultSize.h; },
    move(e, dx, dy) {
      resultSize.w = Math.round(clamp(w0 + dx, 150, Math.min(1200, window.innerWidth - P.x - 4)));
      resultSize.h = Math.round(clamp(h0 + dy, 80, Math.min(1000, window.innerHeight - P.y - 70)));
      P.setWidth(resultSize.w);
    },
    up() { store.set('resultSize', resultSize); },
  });
  P.refresh();
}

export function buildResultPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, H = resultSize.h;
  // the little resize corner sits at the bottom-right corner of the thumbnail
  gripEl?.setAttribute('transform', `translate(${width - pad - 2} ${30 + 8 + H - 2})`);
  const R = S.doc.objects[focus.id];
  if (!isLive(R)) { label(body, pad, 22, 'Not a combined shape anymore'); return 38; }
  el('rect', { x: pad, y: 8, width: inner, height: H, rx: 7, fill: 'var(--paper, #fff)', stroke: 'var(--on-edge)', 'stroke-width': 1 }, body);
  const b = aabb(R);
  if (b.w > 0 && b.h > 0) {
    const sw = R.stroke && R.stroke !== 'none' ? +R.sw || 0 : 0; // the thick stroke fits too
    const k = Math.min((inner - 16) / (b.w + sw), (H - 16) / (b.h + sw));
    const g = el('g', { transform: `translate(${r2(pad + inner / 2)} ${r2(8 + H / 2)}) scale(${k}) translate(${r2(-(b.x + b.w / 2))} ${r2(-(b.y + b.h / 2))})`, 'pointer-events': 'none' }, body);
    const s = spec(R), inner2 = el('g', { transform: s.transform, opacity: s.opacity }, g);
    // the thumbnail is the result as in the drawing: gradient, pattern, width and dashes (to
    // scale). The gradients/patterns get their own ids so they don't depend on the screen's.
    const sfx = '-res', fix = (v) => (typeof v === 'string' ? v.replace(/url\(#([^)]+)\)/g, `url(#$1${sfx})`) : v);
    for (const e of s.els) {
      if (e.lines || e.box) continue;
      const a = {};
      for (const [k, v] of Object.entries(e.a)) a[k] = k === 'id' ? v + sfx : fix(v);
      const m = el(e.tag, a, inner2);
      if (e.tree) buildTree(e.tree, m);
    }
  }
  return 8 + H + 10;
}
