// lens.js — the deformation lens on the screen: the Lens button (Modify), its menu (ready-made lenses,
// grid size, flatten, remove), and the grid of control points drawn over the selection, whose dots
// are dragged to bend it. One object: the lens is its `wp`. Several objects (a group, or a selection): one lens
// over all of them, each member carrying its piece in `gw` (see warp.js). One op per member per drag, so undo
// and the other tabs/people get it like any other change.
import { el } from '../ui.js';
import { WARPABLE, aabb, boxCenter, isMask, localBox, rotatePoint, unionBox } from '../shared.js';
import { WARP_PRESETS, gwLens, gwWorld, hasGWarp, hasWarp, makeGWarp, MAX_LENSES, newLensKey, presetWarp, resizeWarp, restWarp, warpBox, warpGrid, warpMap, warpSegs } from '../warp.js';
import { selFrame } from './actions.js';
import { baseGroup, selUnit } from './groups.js';
import { S, actionButtons, focus, r2, toScreen, toWorld } from './state.js';
import { beginTx, exec, transient } from './ops.js';
import { ov, queueOverlay, select, selected } from './selection.js';
import { toast } from './chips.js';
import { applySurface, hasSurfaceSel, removeSurface } from './surface-ui.js';

const LENS = '#7048e8'; // the lens grid's color (apart from the frame's blue and the gradients' orange)
const NAMES = { arc: 'Arc', bulge: 'Bulge', squeeze: 'Squeeze', wave: 'Wave', perspective: 'Perspective', shear: 'Shear' };

// objects the lens can take: shapes, lines, curves, pen strokes, texts, formulas and images
export const lensable = (o) => !!o && WARPABLE.has(o.type) && !o.lock;
const targets = () => selected().filter(lensable);

// Lens editing: the grid shows on the selected object (instead of the frame's handles)
export function setLens(on) {
  S.ui.lens = !!on;
  actionButtons.lens?.setActive(S.ui.lens);
  queueOverlay();
}
export const lensOn = () => !!S.ui.lens;

// (palettes.js is loaded when needed: imported up front, it would run before the modules it needs)
const popups = () => import('./palettes.js');

// the Lens button: turns lens editing on and opens the menu; tapped again, turns it off
export async function lensButton() {
  if (S.ui.lens) { (await popups()).closePopup(); return setLens(false); }
  // (the button's place is read now: the screen can change while palettes.js loads)
  const at = actionButtons.lens.g.getBoundingClientRect();
  // in a combined shape's tab with nothing selected, the lens goes on the whole shape (Result), as on any shape
  if (focus?.shape && !S.sel.size && lensable(S.doc.objects[focus.id])) select([focus.id], false);
  const list = targets();
  if (!list.length) {
    toast('Lens: select a shape, line, curve, pen stroke, text, formula, image or a group first');
    return;
  }
  setLens(true);
  lensMenu((await popups()).openPopup, at);
}

// Lens editing opened from a panel (the "Lens" tag in the Shapes tree): the objects are already selected;
// the grid shows and the menu opens next to the tag
export async function openLens(anchor) {
  if (!targets().length) return;
  // anchor: the tapped thing's place on the screen, read at the tap (the panel can move away from the new
  // selection, or be rebuilt without that element), or the element itself
  const at = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  setLens(true);
  lensMenu((await popups()).openPopup, at);
}

// the menu opens right next to what was tapped (r: its place on the screen): below it, or above, or beside it,
// whichever fits; from its left edge, or ending at its right edge when there is no room to the right
function lensMenu(openPopup, r) {
  const L = current(), n = L ? L.wp[0] : 4, m = L ? L.wp[1] : 4;
  const items = WARP_PRESETS.map((k) => [`◇  ${NAMES[k]}`, () => apply((wp) => presetWarp(k, wp[0], wp[1]))]);
  for (const g of [2, 3, 4]) items.push([`${g === n && g === m ? '●' : '○'}  Grid ${g} × ${g}${g === 2 ? ' (straight edges)' : ''}`, () => apply((wp) => resizeWarp(wp, g))]);
  items.push(['↺  Flatten (keep the grid)', () => apply((wp) => restWarp(wp[0], wp[1]))]);
  // surface lenses (surface.js): set in the Info panel once on
  items.push(['≈  Noise (rough surface)', () => { applySurface('noise'); setLens(false); }]);
  items.push(['💧  Dew drops', () => { applySurface('dew'); setLens(false); }]);
  items.push(['◌  Pores', () => { applySurface('pores'); setLens(false); }]);
  if (hasSurfaceSel()) items.push(['✕  Remove the surface (noise, dew, pores)', () => { removeSurface(); setLens(false); }]);
  items.push(['✕  Remove the lens', () => { const L2 = current(); if (L2) exec(L2.remove()); setLens(false); }]);
  items.push(['✓  Done', () => setLens(false)]);
  const W = 270, H = items.length * 44 + 12, VW = window.innerWidth - 6, VH = window.innerHeight - 6;
  let x = r.left + W <= VW ? r.left : r.right - W, y;
  if (r.bottom + 8 + H <= VH) y = r.bottom + 8;
  else if (r.top - 8 - H >= 6) y = r.top - 8 - H;
  else {
    // no room above or below: beside it (right, else left), as high as fits
    x = r.right + 8 + W <= VW ? r.right + 8 : r.left - 8 - W;
    y = r.top - H / 2;
  }
  openPopup(x, y, items, W);
}

// (a flat lens is kept: its grid stays on the screen; spec ignores it, so it costs nothing)
function apply(make) {
  const L = current();
  if (!L) return toast('Lens: select a shape first');
  exec(L.ops(make(L.wp)));
  queueOverlay();
}

const info = (o) => { const box = localBox(o); return { box, c: boxCenter(box), rot: o.type === 'line' ? 0 : o.rot || 0 }; };
// a frame with some thickness (a flat group or line still bends both ways)
const thick = (F) => ({ ...F, w: Math.max(F.w, F.h * 0.2, 1), h: Math.max(F.h, F.w * 0.2, 1) });

// The lens being edited: the selected object's own (wp), or the one over the whole selection (gw).
// frame: the box it works on (b, unrotated around c) and its angle; wp: nx, ny and the offsets;
// ops(wp): the changes that give it that lens; key: the property written.
function current() {
  // a group's lens never bends that group's own mask (the mask cuts after the lens); masks of groups inside it bend
  // with everything else. The same for a loose selection: masks of the open level (the one the pieces are picked in)
  // stay straight, masks of groups inside the selection bend. A mask alone (Edit mask) takes its own lens.
  const objs = selected(), level = objs.length > 1 ? selUnit(objs) || baseGroup() : null;
  const T = objs.filter((o) => lensable(o) && !(objs.length > 1 && isMask(o) && o.group === level));
  if (!T.length) return null;
  if (objs.length === 1) {
    const o = T[0], I = info(o);
    return {
      key: 'wp', ids: [o.id], frame: makeFrame(warpBox(I.box), I.c, I.rot), wp: hasWarp(o) ? o.wp : restWarp(4),
      ops: (wp) => [{ k: 'set', id: o.id, p: { wp } }], remove: () => [{ k: 'set', id: o.id, p: { wp: [] } }],
    };
  }
  // Several: the lens that belongs to exactly these objects (they all carry it, and nothing else does), the outer
  // one if there are more; with none (new objects, or groups with lenses of their own grouped together, or a lens
  // that also covers other objects), a new one goes on top of what they have.
  const keys = (o) => (hasGWarp(o) ? o.gw.map((e) => e[0]) : []);
  const ids = new Set(T.map((o) => o.id));
  const common = keys(T[0]).filter((k) => T.every((o) => keys(o).includes(k)));
  const exact = common.filter((k) => !Object.values(S.doc.objects).some((o) => !ids.has(o.id) && keys(o).includes(k)));
  const key = exact.length ? exact[exact.length - 1] : 0;
  let W, wp;
  if (key) {
    const e = T[0].gw.find((x) => x[0] === key).slice(1);
    W = gwWorld(e, info(T[0]));
    wp = gwLens(e);
  } else {
    // the frame: the selection's, around what is already bent (a straight frame: the bent boxes)
    const F = selFrame(objs);
    if (!F.rot) {
      let u = null;
      for (const o of objs) u = unionBox(u, aabb(o));
      F.c = { x: u.x + u.w / 2, y: u.y + u.h / 2 }; F.w = u.w; F.h = u.h;
    }
    W = thick(F);
    wp = restWarp(4);
  }
  const K = key || newLensKey();
  const put = (o, piece) => {
    const list = hasGWarp(o) ? o.gw.slice() : [], i = list.findIndex((e) => e[0] === K);
    if (i >= 0) list[i] = [K, ...piece]; else list.push([K, ...piece]);
    return list.slice(-MAX_LENSES);
  };
  return {
    key: 'gw', ids: T.map((o) => o.id), frame: makeFrame({ x: W.c.x - W.w / 2, y: W.c.y - W.h / 2, w: W.w, h: W.h }, W.c, W.rot), wp,
    ops: (w) => T.map((o) => ({ k: 'set', id: o.id, p: { gw: put(o, makeGWarp(W, info(o), w)) } })),
    remove: () => T.map((o) => ({ k: 'set', id: o.id, p: { gw: (o.gw || []).filter((e) => e[0] !== K) } })),
  };
}
function makeFrame(b, c, rot) {
  return { b, c, rot, screen: (x, y) => toScreen(rotatePoint({ x, y }, c, rot)), local: (p) => rotatePoint(p, c, -rot) };
}

// The grid on the screen: the bent outline of the box (dashed), the lattice joining the control points, and
// a dot on each point (data-h "wp<k>", k = the point's number in the grid)
export function lensHandles() {
  const L = current();
  if (!L) return;
  const F = L.frame, wp = L.wp, [nx, ny] = wp, G = warpGrid(wp, F.b);
  const g = el('g', null, ov.sel);
  const P = G.map((row) => row.map((p) => F.screen(p.x, p.y)));
  // the box's outline through the lens
  const { x, y, w, h } = F.b;
  const segs = warpSegs([['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']], warpMap(wp, F.b), F.b, nx, ny);
  const d = segs.map((s) => {
    if (s[0] === 'Z') return 'Z';
    const pts = [];
    for (let i = 1; i < s.length; i += 2) { const q = F.screen(s[i], s[i + 1]); pts.push(r2(q.x), r2(q.y)); }
    return s[0] + pts.join(' ');
  }).join('');
  el('path', { d, fill: 'none', stroke: 'white', 'stroke-width': 3, 'stroke-opacity': 0.8, class: 'nohit' }, g);
  el('path', { d, fill: 'none', stroke: LENS, 'stroke-width': 1.4, 'stroke-dasharray': '5 4', class: 'nohit' }, g);
  // the lattice
  let lat = '';
  for (let j = 0; j < ny; j++) lat += 'M' + P[j].map((p) => `${r2(p.x)} ${r2(p.y)}`).join('L');
  for (let i = 0; i < nx; i++) lat += 'M' + P.map((row) => `${r2(row[i].x)} ${r2(row[i].y)}`).join('L');
  el('path', { d: lat, fill: 'none', stroke: 'white', 'stroke-width': 2.6, 'stroke-opacity': 0.7, class: 'nohit' }, g);
  el('path', { d: lat, fill: 'none', stroke: LENS, 'stroke-width': 1, class: 'nohit' }, g);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const p = P[j][i], corner = (i === 0 || i === nx - 1) && (j === 0 || j === ny - 1);
      const hg = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': 'wp' + (j * nx + i) }, g);
      el('title', null, hg).textContent = 'Lens point: drag to bend; double tap puts it back';
      el('circle', { r: 14, fill: 'transparent' }, hg);
      el(corner ? 'rect' : 'circle', corner ? { x: -6, y: -6, width: 12, height: 12, rx: 2, fill: 'white', stroke: LENS, 'stroke-width': 2 } : { r: 5.5, fill: 'white', stroke: LENS, 'stroke-width': 2 }, hg);
    }
  }
}

// dragging a lens point (k = its number in the grid). Shift: only straight across or along.
let tapAt = 0, tapK = -1;
export function lensAction(k, e) {
  const L = current();
  if (!L) return null;
  const wp0 = L.wp.slice(), F = L.frame, a0 = F.local(toWorld(e.clientX, e.clientY));
  const tx = beginTx(L.ids, () => [L.key]);
  let moved = false;
  return {
    move(ev) {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      moved = true;
      const a = F.local(toWorld(ev.clientX, ev.clientY));
      let du = (a.x - a0.x) / F.b.w, dv = (a.y - a0.y) / F.b.h;
      if (ev.shiftKey) { if (Math.abs(du * F.b.w) > Math.abs(dv * F.b.h)) dv = 0; else du = 0; }
      const wp = wp0.slice(), i = 2 + 2 * k, cl = (v) => Math.round(Math.max(-50, Math.min(50, v)) * 1e4) / 1e4 || 0;
      wp[i] = cl(wp0[i] + du);
      wp[i + 1] = cl(wp0[i + 1] + dv);
      transient(L.ops(wp).filter((op) => S.doc.objects[op.id]));
    },
    up() {
      if (moved) { tx.commit(); tapAt = 0; return; }
      tx.revert();
      // double tap: the point goes back to its resting place
      const now = Date.now();
      if (now - tapAt < 450 && tapK === k) {
        tapAt = 0;
        const wp = wp0.slice();
        wp[2 + 2 * k] = 0; wp[3 + 2 * k] = 0;
        exec(L.ops(wp));
      } else { tapAt = now; tapK = k; }
    },
    cancel() { tx.revert(); },
  };
}
