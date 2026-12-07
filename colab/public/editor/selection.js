// selection.js — selection: selecting, the frame with its handles, the drag-out handles and the gradient handles
// (moved out of app.js; the parts connect through import/export, see app.js)

import { clamp, el, store } from '../ui.js';
import { queueShapesPanel } from './shapes-panel.js';
import { showInfo } from './shape-options.js';
import { fillable, opacities } from './commands.js';
import { refreshStyles } from './styles-panel.js';
import { GEO, boxCenter, corners, fillLayers, gradBox, gradPts, lumKind, lumPts, lineCurve, lineFrame, lineHeads, localBox, nibOf, rotatePoint, textFont } from '../shared.js';
import { canDragOut, dragOutMenu, editChipOn, placeDragHandles } from './drag-out.js';
import { toast, updateFocusChip } from './chips.js';
import { updateGeoFields } from './info-panel.js';
import { drawBezierMarks } from './bezier.js';
import { selFrame } from './actions.js';
import { membersIn, unitOf } from './groups.js';
import { queueButtonStates } from './button-state.js';
import { bentByLens, fadePts, gIn, isMask, maskSegs, warped } from '../shared.js';
import { magnets } from './connectors-ui.js';
import { BLUE, G, S, focus, panels, r2, toScreen, toWorld } from './state.js';
import { inFocus, isTexty, layerOf, maskViewed, nodes, syncMaskViews, usable } from './render.js';
import { tileOverlay } from './tiling.js';
import { lensHandles, lensable, setLens } from './lens.js';
import { endMaskEdit, maskOfSel } from './mask.js';
import { queueWarm } from './fast-draw.js';
import { beginTx, exec, isPoly, transient } from './ops.js';

// --------------------------------------------------------------- selection

// A group member brings the whole group: tapping one selects all.

export let ov; // valid after initSelection()

export function withGroups(ids) {
  const out = new Set(ids), groups = new Set();
  for (const id of out) {
    // the outer group (in the isolation tab, the open group's groups one level down; its loose
    // members are edited one by one)
    const o = S.doc.objects[id], g = o && unitOf(o);
    if (g) groups.add(g);
  }
  if (!groups.size) return out;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id], g = unitOf(o);
    if (!g || !groups.has(g)) continue;
    const l = layerOf(o.layer);
    if (usable(l)) out.add(id);
  }
  return out;
}

// keepDrill: stay inside the group entered by double-clicking (see tapSelect); any other selection leaves it
export function select(ids, adopt = true, keepDrill = false) {
  S.ui.nodeEdit = null;
  // while a mask is edited, its group stays open: a shape just drawn into it, or a piece, is selected alone
  const em = S.ui.maskEdit && S.doc.objects[S.ui.maskEdit];
  const inEm = !!em && [...ids].every((id) => S.doc.objects[id] && gIn(S.doc.objects[id].group, em.group)) && ([...ids].length > 0 || S.tool !== 'select');
  if (!keepDrill) S.ui.drill = inEm ? em.group : '';
  S.sel = withGroups(ids);
  // the selection is all locked or all unlocked: when mixed, the locked ones are left out
  const objs = selected();
  if (objs.some((o) => o.lock) && objs.some((o) => !o.lock)) for (const o of objs) if (o.lock) S.sel.delete(o.id);
  // mask editing goes on while the selection stays inside the mask's group (the mask, or the pieces it cuts, to fit
  // them together); a selection outside it, or none, ends it (as does a tap on the Mask chip: doneMask)
  const me = S.ui.maskEdit && S.doc.objects[S.ui.maskEdit];
  // an empty selection ends it, except when a drawing tool takes over (what is drawn then joins the masked group)
  if (S.ui.maskEdit && (!me || (!objs.length && S.tool === 'select') || objs.some((o) => !gIn(o.group, me.group)))) endMaskEdit();
  selectionChanged(adopt);
}

// a tap on one object: inside the group entered by double-clicking, its pieces are picked there
export function selectAt(id) {
  const o = id && S.doc.objects[id];
  select(o ? [id] : [], true, !!o && !!S.ui.drill && gIn(o.group, S.ui.drill));
}

// when the selection changes, the stroke panel shows its style
export function selectionChanged(adopt = true) {
  queueWarm(); // pictures of the selected heavy objects, for a fast gesture (fast-draw.js)
  queueButtonStates(); // the Modify buttons that need a selection
  if (focus?.shape) queueShapesPanel();
  if (adopt && S.sel.size) {
    const o = S.doc.objects[[...S.sel][0]];
    if (o) {
      S.style.stroke = o.stroke;
      S.style.dash = o.dash;
      S.style.dl = o.dl ?? 1;
      S.style.dg = o.dg ?? 1;
      // opacities: those the object shows (the old `op`, for everything, goes into all three)
      if (o.type === 'image') { S.style.op = o.op; S.style.fo = o.fo ?? 1; }
      else Object.assign(S.style, { op: 1, ...opacities(o) });
      if (fillable(o)) {
        const fl = fillLayers(o), lost = o.hatch === 'tile' && !fl.pat; // (a tiling that is gone shows as no pattern)
        Object.assign(S.style, { fill: fl.base, grad: o.grad || 'none', gang: o.gang || 0, gpts: o.gpts || [], hatch: lost ? 'solid' : o.hatch || 'solid', hgap: o.hgap || 10, hw: o.hw || 0, hsd: o.hsd || 1, pnz: o.pnz || 0, png: o.png || 0, htl: lost ? '' : o.htl || '', hts: o.hts || 1, pfix: !!o.pfix, hlum: o.hlum || 0, hlang: o.hlang || 0, hlk: o.hlk || 'linear', hlpts: o.hlpts || [], hox: o.hox || 0, hoy: o.hoy || 0 });
        if (o.fill2) S.style.fill2 = o.fill2;
        if (fl.pat) S.style.hcol = fl.pcol;
      }
      // text: the width is that of the letter outline (without an outline, the bar stays as it was)
      if (isTexty(o)) { if (o.ow > 0) S.style.sw = Math.max(0.5, Math.round(o.ow * o.size * 2) / 2); }
      else S.style.sw = o.sw;
      refreshStyles();
    }
    // the levels panel follows: shows which level the selection is on
    const line = selected().find((x) => x.type === 'line');
    if (line) {
      // the Info panel now shows the selected arrow
      const [h1, h2] = lineHeads(line), A = S.arrow;
      A.sides = h1 !== 'none' && h2 !== 'none' ? 'both' : h2 !== 'none' ? 'end' : h1 !== 'none' ? 'start' : 'none';
      if (A.sides !== 'none') A.head = h2 !== 'none' ? h2 : h1;
      A.thick = line.thick > 0;
      if (A.thick) A.tw = line.thick;
      A.bend = line.bend || 0;
      A.hs = line.hs ?? 1;
    }
    // and the font of the selected text (the size also applies to a formula, for the next ones)
    const tsz = selected().find(isTexty);
    if (tsz) S.text.size = tsz.size;
    const txt = selected().find((x) => x.type === 'text');
    if (txt) { const f = textFont(txt); Object.assign(S.text, { font: f.family, bold: f.bold, italic: f.italic, size: txt.size, al: txt.al || 'l' }); }
    // and the tip of the selected pen stroke (for the next ones)
    const pen = selected().find((x) => x.type === 'path');
    if (pen) { S.pen.nib = nibOf(pen); if (pen.nang !== undefined) S.pen.nang = pen.nang; }
    // and the corner radius of the selected rectangle
    const box = selected().find((x) => x.type === 'rect');
    if (box) S.rect.rr = box.rr || 0;
    // and the number of sides of the selected polygon
    const poly = selected().find(isPoly);
    if (poly && poly.star > 0) Object.assign(S.star, { n: poly.sides, k: poly.star });
    else if (poly) S.poly.n = poly.sides;
    const levels = new Set(selected().map((x) => x.layer));
    if (levels.size === 1 && !levels.has(S.layer)) { S.layer = [...levels][0]; panels.layers?.refresh(); }
  }
  syncMaskViews(); // a piece edited alone shows its mask (outline and veil)
  showInfo(adopt);
  queueOverlay();
}

export const selected = () => [...S.sel].map((id) => S.doc.objects[id]).filter(Boolean);

let overlayQueued = false;
export function queueOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(renderOverlay);
}

function handle(parent, p, name, rot, round) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)}) rotate(${rot})`, 'data-h': name }, parent);
  el('circle', { r: 17, fill: 'transparent' }, g); // generous touch area for finger/pen
  if (round === 'wrap') {
    // text side handle: a tall bar, it sets the wrap width (the letters keep their size)
    el('title', null, g).textContent = 'Drag to set the text width: the lines wrap, the letters keep their size';
    el('rect', { x: -4, y: -11, width: 8, height: 22, rx: 4, fill: BLUE, stroke: 'white', 'stroke-width': 1.5 }, g);
  } else if (round === 'dot') {
    // line/arrow end: blue dot, so it isn't confused with the frame's squares
    el('circle', { r: 6.5, fill: BLUE, stroke: 'white', 'stroke-width': 2 }, g);
  } else if (round) {
    // rotate handle: concentric circles, as in the prototype
    el('circle', { r: 8, fill: 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
    el('circle', { r: 3, fill: '#1b1b1b' }, g);
  } else {
    el('rect', { x: -6.5, y: -6.5, width: 13, height: 13, fill: 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
    el('rect', { x: -2.5, y: -2.5, width: 5, height: 5, fill: '#1b1b1b' }, g);
  }
}

// wrap: a text, whose side handles set the wrap width (always shown, apart from the corners)
function frame(cs, rot, { handles, rotate, movable, noNS, lock, wrap }) {
  const P = cs.map(toScreen);
  lastFrame = P;
  const pts = P.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ');
  if (movable) el('polygon', { points: pts, fill: 'transparent', 'data-h': 'move' }, ov.sel);
  el('polygon', { points: pts, fill: 'none', stroke: 'white', 'stroke-width': 2.4, 'stroke-opacity': 0.75, class: 'nohit' }, ov.sel);
  el('polygon', { points: pts, fill: 'none', stroke: BLUE, 'stroke-width': 1.3, 'stroke-dasharray': '6 4', class: 'nohit' }, ov.sel);
  if (!handles) return;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const [nw, ne, se, sw] = P;
  const wpx = Math.hypot(ne.x - nw.x, ne.y - nw.y), hpx = Math.hypot(sw.x - nw.x, sw.y - nw.y);
  if (rotate) {
    const n = mid(nw, ne), up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    const tip = { x: n.x + up.x * 34, y: n.y + up.y * 34 };
    el('line', { x1: n.x, y1: n.y, x2: tip.x, y2: tip.y, stroke: BLUE, 'stroke-width': 1.3, class: 'nohit' }, ov.sel);
    handle(ov.sel, tip, 'rot', rot, true);
  }
  if (lock !== undefined) {
    // scale padlock, outside the top-right corner (always upright, to read)
    const right = wpx > 0.5 ? { x: (ne.x - nw.x) / wpx, y: (ne.y - nw.y) / wpx } : rotatePoint({ x: 1, y: 0 }, { x: 0, y: 0 }, rot);
    const up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    lockHandle({ x: ne.x + right.x * 28 + up.x * 20, y: ne.y + right.y * 28 + up.y * 20 }, lock);
    pdfSpot = { x: nw.x, y: nw.y, rx: right.x, ry: right.y, ux: up.x, uy: up.y }; // the drag-out handles, outside the top-left corner (away from the padlock)
  }
  if (wpx > 44 && !noNS) {
    // a low frame (a one-line text): the handles go a little outside, otherwise their touch areas cover the
    // whole middle of the object, and dragging or double-clicking it there resized it instead
    const up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    const out = hpx > 44 ? 0 : 16, N = mid(nw, ne), Sh = mid(sw, se);
    handle(ov.sel, { x: N.x + up.x * out, y: N.y + up.y * out }, 'n', rot);
    handle(ov.sel, { x: Sh.x - up.x * out, y: Sh.y - up.y * out }, 's', rot);
  }
  if (wrap) {
    // a low frame: the bars go a little outside, so they don't cover the corners
    const right = wpx > 0.5 ? { x: (ne.x - nw.x) / wpx, y: (ne.y - nw.y) / wpx } : rotatePoint({ x: 1, y: 0 }, { x: 0, y: 0 }, rot);
    const out = hpx > 44 ? 0 : 16, L = mid(nw, sw), R = mid(ne, se);
    handle(ov.sel, { x: L.x - right.x * out, y: L.y - right.y * out }, 'w', rot, 'wrap');
    handle(ov.sel, { x: R.x + right.x * out, y: R.y + right.y * out }, 'e', rot, 'wrap');
  } else if (hpx > 44) { handle(ov.sel, mid(nw, sw), 'w', rot); handle(ov.sel, mid(ne, se), 'e', rot); }
  handle(ov.sel, nw, 'nw', rot);
  handle(ov.sel, ne, 'ne', rot);
  handle(ov.sel, se, 'se', rot);
  handle(ov.sel, sw, 'sw', rot);
}

// ---- shortcut chips outside the frame's bottom-right corner: "Lens" when the selection is bent by a lens, "Mask"
// when it is a masked group (or its mask, being edited). A tap opens that lens or mask for editing (tapped again
// while editing: done). Upright, one below the other, clear of the corner handle; the drag-out labels sit at the
// top-left corner and the padlock at the top-right, so nothing overlaps.
let lastFrame = null;

// The masks' outlines on the screen (Show outline, or the mask being edited): teal, dash-dot, over a white halo, so
// they don't look like the objects, the selection frame (blue) or a lens grid (violet), with a small "mask" (or
// "inverted mask") label along the flattest stretch, and what the mask cuts away veiled in translucent gray (so an
// inverted mask reads at once). Screen only: no export ever draws a mask.
const MASK_INK = '#0c8599';
function maskOutlines() {
  if (focus?.shape) return;
  if (!document.getElementById('mkBlack')) { // (the pieces' silhouettes, black, for the veil's mask)
    // painted black by a style rule, not by a filter: Safari (WebKit) draws a filtered group inside a <mask> as its
    // whole filter region (rectangles in the veil)
    el('style', { id: 'mkBlack' }, el('defs', null, G.overlay)).textContent =
      '.mk-sil [fill]:not([fill="none"]){fill:#000!important}.mk-sil [stroke]:not([stroke="none"]){stroke:#000!important}.mk-sil image{filter:brightness(0)}';
  }
  // the frame's handles, chips and padlock (not the frame's own move area)
  const busy = [...ov.sel.querySelectorAll('[data-h]')].map((h) => h.getBoundingClientRect()).filter((r) => r.width < 120 && r.height < 60)
    .map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2, r: Math.max(r.width, r.height) / 2 }));
  const host = ov.sel.ownerSVGElement?.getBoundingClientRect() || { x: 0, y: 0 };
  const under = ov.sel.firstChild;
  for (const o of Object.values(S.doc.objects)) {
    const editing = S.ui.maskEdit === o.id;
    if (!isMask(o) || !layerOf(o.layer)?.visible) continue;
    const viewed = !o.mks && !editing && maskViewed(o); // (a piece edited alone: its mask seen, not touchable)
    if (!(o.mks || editing || viewed) || (!viewed && !inFocus(o))) continue;
    const ss = maskSegs(o).map((g) => { const q = [g[0]]; for (let i = 1; i + 1 < g.length; i += 2) { const p = toScreen({ x: g[i], y: g[i + 1] }); q.push(p.x, p.y); } return q; });
    const d = ss.map((g) => g[0] + g.slice(1).map((v) => r2(v)).join(' ')).join('');
    if (!d) continue;
    const g = el('g', { class: 'nohit mask-outline', 'pointer-events': 'none' }, ov.sel);
    if (under) ov.sel.insertBefore(g, under);
    // what it cuts away, veiled in gray (from the mask's shape alone): everything outside the shape, or (inverted)
    // the inside of the shape. The masked pieces show through a light veil (what will be cut is still seen); the
    // other objects there, through a heavier one
    const F = 1e5, far = `M${-F} ${-F}H${F}V${F}H${-F}Z`, cut = o.mask === 'out' ? d : far + d;
    el('path', { d: cut, 'fill-rule': 'evenodd', fill: '#495057', 'fill-opacity': 0.2 }, g);
    // (the mask covers only the window, in screen coordinates: Safari draws a huge mask region coarsely, in blocks)
    const V = { x: -20, y: -20, width: innerWidth + 40, height: innerHeight + 40 };
    const mid = 'mkp-' + o.id, mk = el('mask', { id: mid, maskUnits: 'userSpaceOnUse', ...V }, el('defs', null, g));
    el('rect', { ...V, fill: 'white' }, mk);
    const pieces = el('g', { transform: `translate(${r2(S.view.x)} ${r2(S.view.y)}) scale(${S.view.k})`, class: 'mk-sil' }, mk);
    for (const m of membersIn(o.group)) {
      const n = m.id !== o.id && !isMask(m) && nodes.get(m.id);
      if (n) { const c = n.cloneNode(true); c.removeAttribute('id'); c.removeAttribute('clip-path'); c.removeAttribute('mask'); pieces.appendChild(c); }
    }
    el('path', { d: cut, 'fill-rule': 'evenodd', fill: '#495057', 'fill-opacity': 0.3, mask: `url(#${mid})` }, g);
    el('path', { d, fill: 'none', stroke: 'white', 'stroke-width': editing ? 5 : 4, 'stroke-opacity': 0.85, 'stroke-linejoin': 'round' }, g);
    el('path', { d, fill: 'none', stroke: MASK_INK, 'stroke-width': editing ? 2 : 1.5, 'stroke-dasharray': '9 3 2 3', 'stroke-linejoin': 'round' }, g);
    maskLabel(g, ss, o.mask === 'out' ? 'inverted mask' : 'mask', busy.map((b) => ({ ...b, x: b.x - host.x, y: b.y - host.y })));
  }
}
// a path (M/L/C/Z, absolute) as a polyline (each curve in 12 pieces)
function flatten(segs) {
  const out = [];
  let sx = 0, sy = 0, px = 0, py = 0;
  for (const g of segs) {
    if (g[0] === 'M') { px = sx = g[1]; py = sy = g[2]; out.push({ x: px, y: py }); }
    else if (g[0] === 'L') { px = g[1]; py = g[2]; out.push({ x: px, y: py }); }
    else if (g[0] === 'C') {
      for (let k = 1; k <= 12; k++) {
        const t = k / 12, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
        out.push({ x: a * px + b * g[1] + c * g[3] + e * g[5], y: a * py + b * g[2] + c * g[4] + e * g[6] });
      }
      px = g[5]; py = g[6];
    } else if (g[0] === 'Z') { px = sx; py = sy; out.push({ x: px, y: py }); }
  }
  return out;
}
// the label: on the straightest stretch of the outline long enough for it, upright, just outside the line
// (`segs`: the outline in screen coordinates, M/L/C/Z; it is walked here, since the browser's getPointAtLength is slow
// enough to make every frame of a drag late)
function maskLabel(g, segs, text, busy = []) {
  const poly = flatten(segs);
  let L = 0;
  for (let i = 1; i < poly.length; i++) L += Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y);
  const want = text.length * 5.6 + 8;
  if (!(L > want * 1.3)) return;
  let n = Math.min(240, Math.max(24, Math.round(L / 4)));
  const step = L / n, pts = [];
  // points every `step` along the outline
  for (let i = 1, k = 0, run = 0; k <= n && i < poly.length; i++) {
    const a = poly[i - 1], b = poly[i], d = Math.hypot(b.x - a.x, b.y - a.y);
    while (k <= n && k * step <= run + d + 1e-9) { const t = d ? (k * step - run) / d : 0; pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); k++; }
    run += d;
  }
  if (pts.length < 2) return;
  n = pts.length - 1;
  const span = Math.max(2, Math.round(want / step));
  const c = pts.reduce((m, q) => ({ x: m.x + q.x / pts.length, y: m.y + q.y / pts.length }), { x: 0, y: 0 });
  // where the label goes for a stretch a..b: outside the shape (away from the middle of the outline), 8 px off the line
  const place = (a, b) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    if (nx * ((a.x + b.x) / 2 - c.x) + ny * ((a.y + b.y) / 2 - c.y) < 0) { nx = -nx; ny = -ny; }
    return { x: (a.x + b.x) / 2 + nx * 8, y: (a.y + b.y) / 2 + ny * 8 };
  };
  const clash = (q) => busy.some((h) => Math.hypot(h.x - q.x, h.y - q.y) < h.r + want / 2 + 2);
  let best = null;
  for (let i = 0; i + span <= n; i++) {
    const a = pts[i], b = pts[i + span], chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (chord < want * 0.9) continue;
    let bend = 0; // how far the stretch strays from its chord
    for (let j = i + 1; j < i + span; j++) bend = Math.max(bend, Math.abs((b.x - a.x) * (a.y - pts[j].y) - (a.x - pts[j].x) * (b.y - a.y)) / chord);
    const q = place(a, b);
    const score = bend + (clash(q) ? 1e3 : 0) + 0.001 * i; // (clear of the frame's handles and chips)
    if (!best || score < best.score) best = { score, a, b, q };
  }
  if (!best) return;
  const { a, b, q: mid } = best;
  let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
  const t = el('text', {
    transform: `translate(${r2(mid.x)} ${r2(mid.y)}) rotate(${r2(ang)})`, 'dominant-baseline': 'central', 'text-anchor': 'middle', 'font-size': 9.5, 'font-style': 'italic',
    'font-weight': 600, 'letter-spacing': 0.4, fill: MASK_INK, stroke: 'white', 'stroke-width': 3, 'paint-order': 'stroke', 'stroke-linejoin': 'round',
  }, g);
  t.textContent = text;
}
const CHIP = { lens: ['Lens', '#7048e8', 42], mlens: ['Lens (mask)', '#7048e8', 76], mask: ['Mask', '#0c8599', 42], minv: ['⇄ Invert', '#0c8599', 58], mdel: ['✕ Delete', '#c92a2a', 58] };
function editChips(objs) {
  if (!lastFrame || !objs.length || S.ui.editing || focus?.shape) return;
  const list = [];
  const m = maskOfSel(objs), editing = !!m && S.ui.maskEdit === m.id;
  // the pieces' lens (a mask takes no part in it); the mask's own lens has its chip, "Lens (mask)", only while the mask is
  // edited and when it has a lens (or its grid is open; a first lens comes from the Lens button)
  if (editChipOn('lens') && !editing && (S.ui.lens || objs.some((o) => !isMask(o) && bentByLens(o)))) list.push(['lens', !!S.ui.lens]);
  if (editChipOn('lens') && editing && (warped(m) || S.ui.lens)) list.push(['mlens', !!S.ui.lens]);
  if (editChipOn('mask') && m) list.push(['mask', editing]);
  if (!list.length) return;
  const [, ne, se, sw] = lastFrame, len = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const right = len(se, sw) > 0.5 ? { x: (se.x - sw.x) / len(se, sw), y: (se.y - sw.y) / len(se, sw) } : { x: 1, y: 0 };
  const down = len(se, ne) > 0.5 ? { x: (se.x - ne.x) / len(se, ne), y: (se.y - ne.y) / len(se, ne) } : { x: 0, y: 1 };
  const box = ov.sel.ownerSVGElement, vw = box?.clientWidth || innerWidth, vh = box?.clientHeight || innerHeight;
  const IW = CHIP.minv[2] + CHIP.mdel[2] + 12; // the Invert and Delete chips, to the right of the Mask chip (only in mask editing)
  list.forEach(([kind, on], i) => {
    const [, , w] = CHIP[kind], h = 20, extra = kind === 'mask' && on ? IW : 0;
    const c = { x: se.x + right.x * (w / 2 + 4) + down.x * (20 + i * 25), y: se.y + right.y * (w / 2 + 4) + down.y * (20 + i * 25) };
    // kept on screen (a frame running off the bottom or right edge still shows its chips at the edge)
    c.x = Math.min(Math.max(c.x, w / 2 + 6), vw - w / 2 - 6 - extra);
    c.y = Math.min(Math.max(c.y, h / 2 + 6 + i * 25), vh - h / 2 - 6 - (list.length - 1 - i) * 25);
    chip(kind, on, c);
    if (kind === 'mask' && on) { // (Invert and Delete: while the mask is edited)
      const xi = c.x + w / 2 + 6 + CHIP.minv[2] / 2;
      chip('minv', m.mask === 'out', { x: xi, y: c.y });
      chip('mdel', false, { x: xi + CHIP.minv[2] / 2 + 6 + CHIP.mdel[2] / 2, y: c.y });
    }
  });
}
function chip(kind, on, c) {
  const [text, color, w] = CHIP[kind], h = 20;
  const g = el('g', { transform: `translate(${r2(c.x)} ${r2(c.y)})`, 'data-h': 'chip-' + kind, class: 'edit-chip' }, ov.sel);
  el('title', null, g).textContent = { lens: on ? 'Lens: done' : 'Edit the lens', mlens: on ? 'Lens of the mask: done' : 'Edit the lens of the mask', mask: on ? 'Mask: done' : 'Edit the mask', minv: on ? 'Inverted mask (what is inside is hidden): tap to show only what is inside' : 'Invert the mask (hide what is inside)', mdel: 'Delete the mask (the pieces stay, uncut; Undo brings it back)' }[kind] + '. Right-click: choose the shortcuts';
  g.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); dragOutMenu(e.clientX + 8, e.clientY + 8); });
  el('rect', { x: -w / 2 - 4, y: -h / 2 - 3, width: w + 8, height: h + 6, fill: 'transparent' }, g); // touch area
  el('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, fill: on ? 'white' : color, stroke: on ? color : 'white', 'stroke-width': on ? 2 : 1.2 }, g);
  el('text', { x: 0, y: 4, 'font-size': 11, 'font-weight': 'bold', 'text-anchor': 'middle', fill: on ? color : 'white', 'pointer-events': 'none' }, g).textContent = text;
}

// ---- the frame's drag-out handles (PDF, EPS, PNG... as chosen): see drag-out.js
export { canDragOut };
export async function dragFileURL() { return ''; }
let pdfSpot = null;
export function placePdfHandle() {
  placeDragHandles(pdfSpot, !S.ui.action && !S.ui.editing && !focus?.shape && !S.ui.maskEdit); // (no export labels on a mask being edited)
}

// The frame's scale padlock. Open: the handles stretch width and height freely.
// Closed: the handles only scale uniformly (width and height in the same proportion).
function lockHandle(p, locked) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': 'lock' }, ov.sel);
  el('title', null, g).textContent = locked ? 'Proportions locked (tap to unlock)' : 'Proportions free (tap to lock)';
  el('circle', { r: 17, fill: 'transparent' }, g); // touch area
  el('circle', { r: 10.5, fill: locked ? BLUE : 'white', stroke: locked ? 'white' : '#1b1b1b', 'stroke-width': 1.5 }, g);
  const ink = locked ? 'white' : '#1b1b1b';
  // padlock shackle: closed it fits the body; open it rises and frees the right leg
  el('path', { d: locked ? 'M-3.2 -1 V-3.6 A3.2 3.2 0 0 1 3.2 -3.6 V-1' : 'M-3.2 -1 V-5.2 A3.2 3.2 0 0 1 3.2 -5.2 V-3.8', fill: 'none', stroke: ink, 'stroke-width': 1.6, 'stroke-linecap': 'round' }, g);
  el('rect', { x: -5, y: -1, width: 10, height: 7.5, rx: 1.5, fill: ink }, g);
  el('circle', { r: 1.2, cy: 2.6, fill: locked ? BLUE : 'white' }, g);
}

export const scaleLocked = (objs) => objs.length > 0 && objs.every((o) => o.slock);

export function toggleScaleLock() {
  const objs = selected();
  if (!objs.length) return;
  const v = !scaleLocked(objs);
  exec(objs.map((o) => ({ k: 'set', id: o.id, p: { slock: v } })));
  toast(v ? 'Proportions locked' : 'Proportions free');
  queueOverlay();
}

// ---- gradient handles: with an object with a gradient selected, two dots on the drawing (in the
// start and end colors) joined by a line. Linear: start and end. Radial: center and edge
// (with the radius ellipse dashed). They are stored as fractions of the object's box (`gpts`), so
// they move, stretch, rotate and flip along with it.

function gradFrame(o) {
  const b = gradBox(o), rot = o.type === 'line' ? 0 : o.rot || 0, c = boxCenter(localBox(o));
  return {
    b, rot,
    world: (u, v) => rotatePoint({ x: b.x + u * b.w, y: b.y + v * b.h }, c, rot),
    local: (p) => rotatePoint(p, c, -rot),
  };
}

// avoid: screen points where there are already frame handles (corners, edge midpoints). A dot that
// lands on one of them appears a little inward, along the gradient line.
// Two gradients can be shown: the background's (blue line, dots in its two colors, named g1/g2) and the
// light and shade of the pattern (orange line, white and black dots, named l1/l2). Each line has its
// name written along it, so they are told apart where they cross.
const LUM_LINE = '#e8590c';
const FADE_LINE = '#0c8599'; // the mask's teal
function gradHandles(o, avoid) {
  const spots = [...avoid];
  for (let i = 0; i < avoid.length; i++) spots.push({ x: (avoid[i].x + avoid[(i + 1) % avoid.length].x) / 2, y: (avoid[i].y + avoid[(i + 1) % avoid.length].y) / 2 });
  // a mask (being edited) has no paint of its own: only its fade (f1/f2), white (it shows) to black (it hides)
  if (isMask(o)) {
    if (o.mg !== 'linear' && o.mg !== 'radial') return;
    gradDraw(o, fadePts(o), o.mg, spots, {
      names: ['f1', 'f2'], colors: o.mask === 'out' ? ['#000000', '#ffffff'] : ['#ffffff', '#000000'], line: FADE_LINE, text: 'mask fade', below: false,
      titles: o.mg === 'radial' ? ['Mask fade center (full strength): drag to move', 'Mask fade edge (no strength): drag to change the size'] : ['Mask fade start (full strength): drag to move', 'Mask fade end (no strength): drag to move'],
    });
    return;
  }
  if (!fillable(o)) return;
  const fl = fillLayers(o);
  const lum = fl.pat && o.hlum > 0;
  if (fl.grad) {
    gradDraw(o, gradPts(o, fl.grad), fl.grad, spots, {
      names: ['g1', 'g2'], colors: [fl.base, fl.c2], line: BLUE, text: 'background gradient', below: false,
      titles: fl.grad === 'radial' ? ['Background gradient center: drag to move', 'Background gradient edge: drag to change the size'] : ['Background gradient start: drag to move', 'Background gradient end: drag to move'],
    });
  }
  if (lum) {
    const kind = lumKind(o);
    gradDraw(o, lumPts(o), kind, spots, {
      names: ['l1', 'l2'], colors: ['#ffffff', '#000000'], line: LUM_LINE, text: 'pattern gradient', below: !!fl.grad,
      titles: kind === 'radial' ? ['Pattern light and shade, light center: drag to move', 'Pattern light and shade, dark edge: drag to change the size'] : ['Pattern light and shade, light side: drag to move', 'Pattern light and shade, dark side: drag to move'],
    });
  }
  if (fl.pat) patternMover(o, spots);
}

// The pattern's mover: a cross (at the middle of the shape, moved along with the pattern's offset hox/hoy).
// Dragging it slides the pattern (hatching or tiling) inside the shape; a double tap puts it back.
function patternMover(o, spots) {
  const F = gradFrame(o), b = F.b;
  let p = toScreen(F.world(0.5 + (o.hox || 0) / b.w, 0.5 + (o.hoy || 0) / b.h));
  for (let i = 0; i < 4 && spots.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 24); i++) p = { x: p.x, y: p.y + 30 };
  const h = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': 'po' }, ov.sel);
  el('title', null, h).textContent = 'Pattern position: drag to slide the pattern inside the shape; double tap puts it back';
  el('circle', { r: 16, fill: 'transparent' }, h);
  el('circle', { r: 11, fill: 'white', stroke: LUM_LINE, 'stroke-width': 1.5 }, h);
  el('path', { d: 'M-7 0H7M0 -7V7M-7 0l2.5 -2.5M-7 0l2.5 2.5M7 0l-2.5 -2.5M7 0l-2.5 2.5M0 -7l-2.5 2.5M0 -7l2.5 2.5M0 7l-2.5 -2.5M0 7l2.5 -2.5', stroke: '#1b1b1b', 'stroke-width': 1.4, fill: 'none', 'stroke-linecap': 'round' }, h);
  spots.push(p);
}
let patTapAt = 0;
export function patternMoveAction(e) {
  const o0 = selected()[0];
  if (!o0 || !fillable(o0) || !fillLayers(o0).pat) return null;
  const tx = beginTx([o0.id], () => ['hox', 'hoy']);
  const s0 = toWorld(e.clientX, e.clientY), h0 = { x: o0.hox || 0, y: o0.hoy || 0 };
  let moved = false;
  return {
    move(ev) {
      const o = S.doc.objects[o0.id];
      if (!o) return;
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      moved = true;
      const F = gradFrame(o), a = F.local(toWorld(ev.clientX, ev.clientY)), a0 = F.local(s0);
      transient([{ k: 'set', id: o.id, p: { hox: r2(h0.x + a.x - a0.x), hoy: r2(h0.y + a.y - a0.y) } }]);
    },
    up() {
      if (moved) { tx.commit(); patTapAt = 0; return; }
      tx.revert();
      const now = Date.now();
      if (now - patTapAt < 450) { patTapAt = 0; if (o0.hox || o0.hoy) exec([{ k: 'set', id: o0.id, p: { hox: 0, hoy: 0 } }]); } else patTapAt = now;
    },
    cancel() { tx.revert(); },
  };
}
// one gradient on the drawing: the line (and, radial, the dashed ellipse), its name along it, the two
// dots. The dots' screen spots go into `spots`, so the next gradient's dots don't land on them.
function gradDraw(o, [u1, v1, u2, v2], kind, spots, d) {
  const F = gradFrame(o), k = S.view.k;
  const p1 = toScreen(F.world(u1, v1)), p2 = toScreen(F.world(u2, v2));
  const g = el('g', null, ov.sel);
  if (kind === 'radial') {
    const r = Math.hypot(u2 - u1, v2 - v1);
    const a = { cx: r2(p1.x), cy: r2(p1.y), rx: r2(r * F.b.w * k), ry: r2(r * F.b.h * k), fill: 'none', transform: `rotate(${r2(F.rot)} ${r2(p1.x)} ${r2(p1.y)})`, class: 'nohit' };
    el('ellipse', { ...a, stroke: 'white', 'stroke-width': 2.6, 'stroke-opacity': 0.8 }, g);
    el('ellipse', { ...a, stroke: d.line, 'stroke-width': 1.2, 'stroke-dasharray': '3 3' }, g);
  }
  const ln = { x1: r2(p1.x), y1: r2(p1.y), x2: r2(p2.x), y2: r2(p2.y), class: 'nohit' };
  el('line', { ...ln, stroke: 'white', 'stroke-width': 3.2, 'stroke-opacity': 0.85 }, g);
  el('line', { ...ln, stroke: d.line, 'stroke-width': 1.4 }, g);
  // the name, along the line (kept upright), above it (the pattern's: below, when both are shown)
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (len > 70) {
    let ang = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
    if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const t = el('text', { x: 0, y: d.below ? 15 : -7, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 'bold', fill: d.line, stroke: 'white', 'stroke-width': 3.5, 'stroke-linejoin': 'round', 'paint-order': 'stroke', class: 'nohit', transform: `translate(${r2(mx)} ${r2(my)}) rotate(${r2(ang)})` }, g);
    t.textContent = d.text;
  }
  // a dot on a taken spot moves inward along the line (or, ends too close, to the side), in 26 px steps
  const free = (p) => !spots.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 20);
  const place = (p, q) => {
    const dd = Math.hypot(q.x - p.x, q.y - p.y);
    for (let i = 0; i < 4; i++) {
      const c = i === 0 ? p : dd > 60 + 52 * (i - 1) ? { x: p.x + ((q.x - p.x) / dd) * 26 * i, y: p.y + ((q.y - p.y) / dd) * 26 * i } : { x: p.x + 18 * i, y: p.y - 18 * i };
      if (free(c)) return c;
    }
    return { x: p.x + 18, y: p.y - 18 };
  };
  const dot = (p, name, color, title) => {
    const h = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': name }, g);
    el('title', null, h).textContent = title;
    el('circle', { r: 15, fill: 'transparent' }, h);
    el('circle', { r: 9, fill: 'white', stroke: d.line, 'stroke-width': 1.5 }, h);
    el('circle', { r: 6, fill: color === 'none' ? 'white' : color, stroke: '#1b1b1b', 'stroke-width': 0.8 }, h);
  };
  const q2 = place(p2, p1);
  spots.push(q2);
  const q1 = place(p1, p2);
  dot(q2, d.names[1], d.colors[1], d.titles[1]);
  dot(q1, d.names[0], d.colors[0], d.titles[0]);
  spots.push(q1);
}

// drag a gradient dot (g1/g2: the background's; l1/l2: the pattern's light and shade). In linear, the
// angle snaps to 0°, 45°, 90°… when passing near (with Shift, every 15°). In radial, the center brings
// the edge along.
export function gradAction(which, e) {
  const o0 = selected()[0];
  // f1/f2: a mask's fade (mgp; no angle of its own)
  const fade = which[0] === 'f';
  if (!o0 || (fade ? !isMask(o0) : !fillable(o0))) return null;
  const lum = which[0] === 'l', fl = fade ? {} : fillLayers(o0);
  const kind = fade ? (o0.mg === 'linear' || o0.mg === 'radial' ? o0.mg : '') : lum ? (fl.pat && o0.hlum > 0 ? lumKind(o0) : '') : fl.grad;
  if (!kind) return null;
  const PK = fade ? 'mgp' : lum ? 'hlpts' : 'gpts', AK = fade ? null : lum ? 'hlang' : 'gang', first = which[1] === '1';
  const tx = beginTx([o0.id], () => (AK ? [PK, AK] : [PK]));
  const P0 = (fade ? fadePts(o0) : lum ? lumPts(o0) : gradPts(o0, kind)).slice(), s0 = toWorld(e.clientX, e.clientY);
  let last = null;
  return {
    move(ev) {
      const o = S.doc.objects[o0.id];
      if (!o) return;
      const F = gradFrame(o), a = F.local(toWorld(ev.clientX, ev.clientY)), a0 = F.local(s0);
      const du = (a.x - a0.x) / F.b.w, dv = (a.y - a0.y) / F.b.h, P = P0.slice();
      if (first) { P[0] += du; P[1] += dv; if (kind === 'radial') { P[2] += du; P[3] += dv; } } else { P[2] += du; P[3] += dv; }
      const p = {};
      if (kind === 'linear') {
        // the real angle (in px, in the object's space) and the snap to round angles
        const W = F.b.w, H = F.b.h, vx = (P[2] - P[0]) * W, vy = (P[3] - P[1]) * H, len = Math.hypot(vx, vy);
        let ang = (Math.atan2(vy, vx) * 180) / Math.PI;
        const step = ev.shiftKey ? 15 : 45, snap = Math.round(ang / step) * step;
        if (len > 1 && (ev.shiftKey || Math.abs(snap - ang) < 3)) {
          ang = snap;
          const r = (ang * Math.PI) / 180, cx = Math.cos(r) * len, cy = Math.sin(r) * len;
          if (first) { P[0] = P[2] - cx / W; P[1] = P[3] - cy / H; } else { P[2] = P[0] + cx / W; P[3] = P[1] + cy / H; }
        }
        if (AK) p[AK] = Math.round(normDeg(ang));
      }
      p[PK] = P.map((v) => Math.round(clamp(v, -50, 50) * 1e4) / 1e4);
      last = p;
      transient([{ k: 'set', id: o.id, p }]);
    },
    up() {
      tx.commit();
      if (last && !fade) { Object.assign(S.style, last); store.set('style', S.style); refreshStyles(); }
    },
    cancel() { tx.revert(); },
  };
}

// gap between the arrow and its frame: the frame handles must stay outside the touch area
// (17 px radius) of the end and middle handles
export const framePad = () => 22 / S.view.k;
export const LINE_KEYS = ['x1', 'y1', 'x2', 'y2', 'bend', 'thick', 'c1', 'c2'];
export const geoKeys = (o) => (o.type === 'line' ? LINE_KEYS : GEO[o.type]);

const boxCorners = (b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];
export const frameCorners = (F) => boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
export const normDeg = (r) => ((((r + 180) % 360) + 360) % 360) - 180;

// while a loose selection rotates, the frame rotates along (it has nowhere to store the angle)
// (S.ui.liveFrame: see the state, up above)

function renderOverlay() {
  overlayQueued = false;
  updateFocusChip();
  tileOverlay();
  updateGeoFields();
  ov.sel.textContent = '';
  pdfSpot = null;
  lastFrame = null;
  drawBezierMarks();
  const objs = S.ui.nodeEdit ? [] : selected();
  if (S.ui.lens && !objs.some(lensable)) setLens(false); // nothing to bend: lens editing ends
  if (objs.length && objs.every((o) => o.lock)) {
    // locked: only the frame, no handles, and the closed padlock in the corner (tap unlocks)
    const one = objs.length === 1 && objs[0].type !== 'line', F = one ? null : selFrame(objs);
    const cs = one ? corners(objs[0]) : frameCorners(F); // (one object: its box as seen, lens included)
    frame(cs, one ? objs[0].rot || 0 : F.rot, { handles: false });
    const ne = toScreen(cs[1]);
    const g = el('g', { transform: `translate(${r2(ne.x + 16)} ${r2(ne.y - 16)})`, 'data-h': 'unlock' }, ov.sel);
    el('title', null, g).textContent = 'Locked: tap to unlock';
    el('circle', { r: 13, fill: '#e8590c', stroke: 'white', 'stroke-width': 1.5 }, g);
    el('rect', { x: -5, y: -1.5, width: 10, height: 8, rx: 1.5, fill: 'white' }, g);
    el('path', { d: 'M-3.2 -1.5 V-4 A3.2 3.2 0 0 1 3.2 -4 V-1.5', fill: 'none', stroke: 'white', 'stroke-width': 1.8 }, g);
  } else if (!S.ui.editing && S.ui.lens && objs.some(lensable)) {
    // lens editing: the frame (to move the selection) and the lens grid, without the frame's handles
    const o = objs[0], L = objs.length > 1 ? S.ui.liveFrame || selFrame(objs) : o.type === 'line' ? lineFrame(o, framePad()) : null;
    frame(L ? frameCorners(L) : corners(o), L ? L.rot : o.rot || 0, { handles: false, movable: true });
    lensHandles();
  } else if (objs.length === 1 && !S.ui.editing) {
    const o = objs[0];
    if (o.type === 'line') {
      // Line/arrow: the usual frame (stretch, scale, rotate), lying along it and a
      // little apart, and on top its own handles: the two ends (blue dots) and the middle.
      const F = lineFrame(o, framePad());
      const cs = boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
      // sideways there is only something to stretch if the arrow is thick or curved
      frame(cs, F.rot, { handles: true, rotate: true, movable: true, noNS: !(o.thick > 0 || o.bend), lock: !!o.slock });
      handle(ov.sel, toScreen(lineCurve(o).apex), 'pm', 0, true); // middle handle: pull to bend the arrow
      handle(ov.sel, toScreen({ x: o.x1, y: o.y1 }), 'p1', 0, 'dot');
      handle(ov.sel, toScreen({ x: o.x2, y: o.y2 }), 'p2', 0, 'dot');
      magnets(o);
      gradHandles(o, [...cs, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }, lineCurve(o).apex].map(toScreen));
    } else {
      frame(corners(o), o.rot || 0, { handles: true, rotate: true, movable: true, lock: !!o.slock, wrap: o.type === 'text' });
      gradHandles(o, corners(o).map(toScreen));
    }
  } else if (objs.length > 1) {
    // Several objects (or a group): frame around all of them. A rotated group keeps the
    // tilted frame (angle in `grot`); a loose selection goes back to straight. With some
    // rotated object inside, it only stretches keeping proportions (see resizeAction).
    const F = S.ui.liveFrame || selFrame(objs);
    frame(frameCorners(F), F.rot, { handles: true, rotate: true, movable: true, lock: scaleLocked(objs) });
  }
  if (!objs.every((o) => o.lock)) editChips(objs); // they stay on (and follow the frame) during a move
  maskOutlines(); // (after the frame, to keep the labels clear of its handles; drawn under them)
  placePdfHandle();
  // other people's cursors
  for (const p of S.peers.values()) {
    if (p.x === undefined) continue;
    if (!p.cg) {
      p.cg = el('g', null, ov.cursors);
      el('path', { d: 'M0 0 L0 17 L4.5 13 L7.5 20 L10.5 18.7 L7.6 12 L13 11.5 Z', fill: p.color, stroke: 'white', 'stroke-width': 1.2 }, p.cg);
      p.cbg = el('rect', { x: 12, y: 16, height: 17, rx: 4, fill: p.color }, p.cg);
      p.ct = el('text', { x: 17, y: 28.5, 'font-size': 11, fill: 'white' }, p.cg);
    }
    if (p.ct.textContent !== p.name) {
      p.ct.textContent = p.name;
      p.cbg.setAttribute('width', p.ct.getComputedTextLength() + 10);
    }
    const s = toScreen(p);
    p.cg.setAttribute('transform', `translate(${r2(s.x)} ${r2(s.y)})`);
  }
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initSelection() {
  ov = { guides: el('g', { class: 'nohit' }, G.overlay), sel: el('g', null, G.overlay), marquee: el('g', { class: 'nohit' }, G.overlay), cursors: el('g', { class: 'nohit' }, G.overlay) };
}
