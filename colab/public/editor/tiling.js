// editor/tiling.js — tilings (the 17 wallpaper groups): the chooser, the tiling's tab and the
// tiling patterns in the Fill section.
//
// A tiling lives in the drawing: its settings in doc.t_<id> (group and lattice, see wallpaper.js)
// and its motif = ordinary objects with `tl` = <id>, which only show in the tiling's tab
// (?tile=<id>). There they are drawn and edited with the usual tools, inside the fundamental
// domain, and all around the copies the group makes show live (<use> of the layers, so they follow
// every stroke). Any shape uses it as the pattern on top of its fill: hatch 'tile', htl = <id>.

import { TILE_G, aabb, bezierNodes, boxCenter, flipPatch, gParts, gPatch, gRots, isTileKey, lensCarry, localBox, patNoiseGrain, pathPoints, ptsBox, rotatePoint, setTileDoc, tileDefs, tileMotif, tilePattern, unionBox } from '../shared.js';
import { hasSurface } from '../surface.js';
import { GROUP, GROUPS, FREE, apply as at, basis, copies, domain, elements, fixDef, mul as wmul, polyBox } from '../wallpaper.js';
import { clamp, el, setAttrs, slider, store, ui } from '../ui.js';
import { G, S, fitView, pageUrl, panels, r2, room, tiling, toScreen, toWorld, uid } from './state.js';
import { clone, exec, pushUndo, transient } from './ops.js';
import { net } from './net.js';
import { buildTree, drawObject, nodes } from './render.js';
import { select, selected } from './selection.js';
import { nodesPatch } from './bezier.js';
import { copyPath } from './groups.js';
import { canCombine, clipPieces, loadPaper, regionItem } from '../boolean.js';
import { textShapeOps } from './shape-options.js';
import { refreshStyles } from './styles-panel.js';
import { mapPatch } from './commands.js';
import { openPopup } from './palettes.js';
import { openSameDrawing, soloTabs, toast } from './chips.js';
import { lumOf, shadePiece } from './pattern-shapes.js';
// (tile-buttons.js uses this module while it loads: it is imported only when a button is made)
const makeTileButton = (id, quiet = false) => import('./tile-buttons.js').then((m) => m.makeTileButton(id, quiet));

const NS = 'http://www.w3.org/2000/svg';
export const tileDef = (id, doc = S.doc) => (doc && doc['t_' + id] ? fixDef(doc['t_' + id]) : null);
const LATTICE_NAME = { oblique: 'Oblique', rect: 'Rectangular', crect: 'Centered rectangular', square: 'Square', hex: 'Hexagonal' };
export const groupLabel = (g) => `${g.id} · ${g.nick}`;

// ------------------------------------------------------------------ in the drawing

// The shapes that use tiling `id` are drawn again when its motif or its settings change.
// Called by ops.apply with the tilings an op touched (before and after it).
let redrawQueued = null;
export function tilesTouched(op) {
  const ids = [];
  if (op.k === 'add' && op.o?.tl) ids.push(op.o.tl);
  if ((op.k === 'set' || op.k === 'del') && S.doc.objects[op.id]?.tl) ids.push(S.doc.objects[op.id].tl);
  if (op.k === 'set' && op.p?.tl) ids.push(op.p.tl);
  if (op.k === 'dset') for (const k in op.p) if (isTileKey(k)) ids.push(k.slice(2));
  return ids;
}
// The Fill thumbnails are redrawn by rebuilding the Styles panel; never in the middle of a drag (a slider
// being dragged, such as Thickness or Opacity on the motif, would be rebuilt under the finger and stop):
// a moment after the changes stop and no finger or button is down.
let thumbTimer = 0, pointersDown = 0;
addEventListener('pointerdown', (e) => { if (e.isTrusted) pointersDown++; }, true);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { pointersDown = Math.max(0, pointersDown - 1); }, true);
// a release that went elsewhere (another window, a dialog) must not keep the thumbnails waiting forever
addEventListener('pointermove', (e) => { if (e.isTrusted && !e.buttons && e.pointerType === 'mouse') pointersDown = 0; }, true);
addEventListener('blur', () => { pointersDown = 0; });
// who wants to know, a moment after a tiling changed, which ones did (the style buttons carrying one)
const changedTiles = new Set(), tileListeners = [];
export const onTilingsChanged = (f) => tileListeners.push(f);
function refreshThumbsLater() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => {
    if (pointersDown) return refreshThumbsLater();
    refreshStyles();
    const ids = [...changedTiles];
    changedTiles.clear();
    for (const f of tileListeners) f(ids);
  }, 350);
}
export function redrawTiles(ids) {
  if (!ids.length) return;
  if (!redrawQueued) {
    redrawQueued = new Set();
    requestAnimationFrame(() => {
      const set = redrawQueued;
      redrawQueued = null;
      for (const id in S.doc.objects) {
        const o = S.doc.objects[id], g = nodes.get(id);
        if (g && o.hatch === 'tile' && set.has(o.htl)) drawObject(o, g);
      }
      for (const id of set) changedTiles.add(id);
      if (set.size) refreshThumbsLater(); // the thumbnails in Fill (and the style buttons')
      if (tiling && set.has(tiling.id)) queueTileView();
    });
  }
  for (const id of ids) redrawQueued.add(id);
}

// A new tiling of group `g`, with a small motif to start from (so the pattern shows at once;
// it can be erased). Returns its id.
const DOMAIN_PX = 500;
// how big a tiling's cell starts on a shape (px): its size factor hts there = SHAPE_CELL / the cell's side
const SHAPE_CELL = 150;
export function newTiling(g) {
  // the cell's size: the fundamental domain (where the motif is drawn) starts about DOMAIN_PX across,
  // comfortable to draw in; on the shapes, the tiling starts smaller (hts, see applyTiling)
  const d0 = fixDef({ g, a: 120, r: 1, ang: GROUP[g].lattice === 'hex' ? 120 : 90 }), b0 = polyBox(domain(d0));
  const id = uid(), def = fixDef({ ...d0, a: Math.round(clamp((120 * DOMAIN_PX) / Math.max(b0.w, b0.h, 1), 120, 2000)) });
  const D = domain(def), c = centroid(D), s = innerSize(D, c);
  const layer = S.doc.layers[S.doc.layers.length - 1].id;
  const adds = starterMotif(c, s).map((o) => ({ k: 'add', o: { id: uid(), layer, tl: id, ...o } }));
  if (!exec([{ k: 'dset', p: { ['t_' + id]: def } }, ...adds])) return null;
  touchTiling(id);
  makeTileButton(id, true); // every new tiling gets its button in My Stuff (tap, drag onto a figure, edit)
  return id;
}
// The starter motif: a little bird facing right (no symmetry of its own, so every copy shows how it
// was moved): a dark body, an orange wing and a white eye. In units of the domain's inner size, around
// its middle; each node is [anchor, incoming handle, outgoing handle] (x, y pairs; y down).
const BIRD_BODY = [
  [0.75, -0.3, 0.75, -0.3, 0.75, -0.3], // beak tip
  [0.5, -0.2, 0.62, -0.24, 0.42, -0.17], // under the beak
  [0.08, 0.3, 0.38, 0.12, -0.12, 0.44], // belly
  [-0.72, 0.44, -0.42, 0.42, -0.72, 0.44], // lower tail tip
  [-0.47, 0.2, -0.5, 0.26, -0.47, 0.2], // notch of the tail
  [-0.76, 0.02, -0.76, 0.02, -0.5, 0.0], // upper tail tip
  [-0.05, -0.12, -0.25, -0.03, 0.08, -0.18], // back
  [0.33, -0.5, 0.14, -0.48, 0.47, -0.52], // top of the head
  [0.58, -0.37, 0.57, -0.46, 0.58, -0.37], // where the beak starts
];
const BIRD_WING = [
  [0.24, -0.05, 0.24, -0.05, 0.22, 0.1], // front of the wing
  [-0.08, 0.22, 0.12, 0.24, -0.25, 0.2], // its lower edge
  [-0.6, -0.42, -0.42, -0.08, -0.6, -0.42], // tip, up and back
  [-0.12, -0.12, -0.32, -0.3, 0.02, -0.04], // upper edge
];
const BIRD_EYE = { x: 0.38, y: -0.36, r: 0.055 };
export const BIRD_COLORS = { body: '#1b4b5a', wing: '#e8590c', eye: '#ffffff' };
const BIRD_K = 0.92; // a bit smaller: its tips stay inside most domains
const birdNodes = (shape, c, s) => shape.flat().map((v, i) => Math.round((c[i % 2] + v * s * BIRD_K) * 100) / 100);
// the motif's objects for a new tiling: body, wing, eye (shapes like any other, to edit or erase)
function starterMotif(c, s) {
  const curve = (nodes, fill, z) => ({ type: 'bezier', z, closed: true, nodes, stroke: 'none', fill, sw: 2, dash: 'solid', op: 1, ...bezBoxOf(nodes) });
  const r = BIRD_EYE.r * s * BIRD_K, ex = c[0] + BIRD_EYE.x * s * BIRD_K, ey = c[1] + BIRD_EYE.y * s * BIRD_K;
  return [
    curve(birdNodes(BIRD_BODY, c, s), BIRD_COLORS.body, 1),
    curve(birdNodes(BIRD_WING, c, s), BIRD_COLORS.wing, 2),
    { type: 'ellipse', z: 3, x: Math.round((ex - r) * 100) / 100, y: Math.round((ey - r) * 100) / 100, w: Math.round(2 * r * 100) / 100, h: Math.round(2 * r * 100) / 100, stroke: 'none', fill: BIRD_COLORS.eye, sw: 1, dash: 'solid', op: 1 },
  ];
}
// SVG path of a curve's nodes (for the chooser's pictures)
function nodesD(n) {
  let d = `M${n[0].toFixed(1)} ${n[1].toFixed(1)}`;
  for (let i = 0; i < n.length; i += 6) {
    const j = (i + 6) % n.length;
    d += `C${[n[i + 4], n[i + 5], n[j + 2], n[j + 3], n[j], n[j + 1]].map((v) => v.toFixed(1)).join(' ')}`;
  }
  return d + 'Z';
}
function bezBoxOf(n) {
  const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
const centroid = (P) => [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
// how big the starter bird can be to stay inside the domain: the distance from c to the nearest side
function innerSize(P, c) {
  let d = Infinity;
  P.forEach(([x1, y1], i) => {
    const [x2, y2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, y2 - y1);
    if (L > 0) d = Math.min(d, Math.abs((x2 - x1) * (y1 - c[1]) - (x1 - c[0]) * (y2 - y1)) / L);
  });
  return d;
}

// One tab per tiling: its tab holds a lock named after it while open. Opening a tiling that already has its
// tab doesn't open another one: that tab is asked to come forward (browsers rarely let a tab bring itself to
// the front, so a message says where it is too). A second tab of the same tiling opened some other way
// (an old link, the browser restoring tabs) turns into the whole drawing.
const tileLockName = (id) => `zibzo-tile:${room}:${id}`;
let tabsChannel;
const tileTabs = () => (tabsChannel ??= typeof BroadcastChannel === 'function' ? new BroadcastChannel('zibzo-tiletab:' + room) : null); // (made on first use: `room` isn't ready while modules load)
async function tileTabOpen(id) {
  if (!navigator.locks?.query) return false;
  try { return (await navigator.locks.query()).held.some((l) => l.name === tileLockName(id)); } catch { return false; }
}
export async function openTileTab(id) {
  touchTiling(id);
  if (tiling?.id === id) return; // already here
  if (await tileTabOpen(id)) {
    tileTabs()?.postMessage({ front: id });
    return toast('This tiling is already open in another tab: go to that tab to edit it');
  }
  const url = pageUrl({ room, tile: id });
  // where the tabs can't sync, in this same tab (see openSameDrawing)
  if (soloTabs()) return openSameDrawing(url);
  net.flush();
  // a link with noopener: a tab opened by window.open shares this tab's event loop, and while it loads
  // this tab's changes (and the tab keeping the drawing, often this one) could stall
  const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' });
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Puts tiling `id` as the pattern on top of the selected shapes (and of the next ones drawn)
// The tilings used last (this browser), newest first: the Fill row shows the first few
const RECENT_MAX = 40;
export function touchTiling(id) {
  const r = store.get('tileRecent', []);
  store.set('tileRecent', [id, ...(Array.isArray(r) ? r : []).filter((x) => x !== id)].slice(0, RECENT_MAX));
}
// this drawing's tilings, the ones used last first (then the newest)
export function tilingsByUse(doc = S.doc) {
  const ids = tileDefs(doc).map((d) => d.id), r = store.get('tileRecent', []), rank = new Map((Array.isArray(r) ? r : []).map((x, i) => [x, i]));
  return ids.map((id, i) => [id, rank.has(id) ? rank.get(id) : RECENT_MAX + ids.length - i]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}
// `pre`: ops that go first in the same undo step (a tiling button bringing its tiling into this drawing)
export function applyTiling(id, pre = []) {
  touchTiling(id);
  const def = tileDef(id) || pre.find((op) => op.k === 'dset' && op.p['t_' + id])?.p['t_' + id], hts0 = tileSize(def);
  Object.assign(S.style, { hatch: 'tile', htl: id, ...(S.style.htl !== id ? { hts: hts0 } : {}) });
  store.set('style', S.style);
  const ops = tileOps(id, selected(), def);
  if (ops.length || pre.length) exec([...pre, ...ops]);
  refreshStyles();
}
// the size factor a shape starts with when it gets tiling `def` (the cell drawn large, for editing, comes out moderate)
const tileSize = (def) => (def && def.a > SHAPE_CELL ? clamp(Math.round((SHAPE_CELL / def.a) * 100) / 100, 0.05, 20) : 1);
// the ops that put tiling `id` (settings `def`) as the pattern of objects `objs` (those that can take a pattern)
export function tileOps(id, objs, def = tileDef(id)) {
  const hts0 = tileSize(def), ops = [];
  for (const o of objs) {
    if (!canFillObj(o)) continue;
    const p = { hatch: 'tile', htl: id };
    // a shape getting this tiling now: it starts at a moderate size (the cell drawn large, for editing)
    if (o.htl !== id && hts0 !== 1) p.hts = hts0;
    if (o.hatch && o.hatch !== 'solid' && o.hatch !== 'tile' && !o.hcol) { p.hcol = o.fill; p.fill = 'none'; } // old format first
    ops.push({ k: 'set', id: o.id, p });
  }
  return ops;
}
const canFillObj = (o) => o.type === 'text' || o.type === 'tex' || o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

// The Tiling button (Objects palette): in the drawing, a new tiling, given to the selected shapes, and
// its tab opens; in a tiling's tab, another symmetry for it
export function tilingButton() {
  if (tiling) return openChooser(changeGroup, tileDef(tiling.id)?.g || '');
  openChooser((gid) => {
    const shapes = selected().filter(canFillObj);
    const nid = newTiling(gid);
    if (!nid) return;
    if (shapes.length) applyTiling(nid);
    openTileTab(nid);
  });
}

// A small picture of a tiling (its real motif) filling a w × h box: two or three cells across
export function tileThumb(parent, id, w, h, doc = S.doc) {
  const tp = tilePattern(id, doc);
  const g = el('g', null, parent);
  if (!tp) return g;
  const B = basis(tp.def), span = Math.max(Math.hypot(B[0], B[1]), Math.hypot(B[2], B[3]));
  const k = Math.min(w, h) / (2.2 * span), pid = 'ui-tl-' + id + '-' + Math.round(w);
  const P = tp.P.map((v, i) => (i < 4 ? v * k : v));
  const pat = el('pattern', { id: pid, patternUnits: 'userSpaceOnUse', width: TILE_G, height: TILE_G, patternTransform: `matrix(${P.join(' ')})` }, g);
  buildTree(tp.tree, pat);
  el('rect', { width: w, height: h, rx: 4, fill: `url(#${pid})` }, g);
  return g;
}

// hold a tiling's thumbnail: its menu (like the style buttons')
function tilingMenu(id, e) {
  openPopup(e.clientX + 14, e.clientY + 14, [
    ['Use it as the pattern', () => applyTiling(id)],
    ['Edit its motif', () => openTileTab(id)],
    ['Make a button (My Stuff)', () => makeTileButton(id)],
    ['Delete this tiling', () => deleteTiling(id)],
  ]);
}
// Delete a tiling: its settings, its motif, and the pattern of the shapes that used it (they keep their
// background). One step: Undo brings it all back.
export function deleteTiling(id) {
  const users = Object.values(S.doc.objects).filter((o) => o.hatch === 'tile' && o.htl === id);
  const ops = [
    ...users.map((o) => ({ k: 'set', id: o.id, p: { hatch: 'solid', htl: '' } })),
    ...tileMotif(S.doc, id, true).map((o) => ({ k: 'del', id: o.id })),
    { k: 'dset', p: { ['t_' + id]: '' } },
  ];
  if (!exec(ops)) return;
  if (S.style.htl === id) { Object.assign(S.style, { hatch: 'solid', htl: '' }); store.set('style', S.style); }
  refreshStyles();
  toast(users.length ? `Tiling deleted (${users.length} shape${users.length > 1 ? 's' : ''} lost the pattern). Undo brings it back` : 'Tiling deleted. Undo brings it back');
}
// The Fill section's row of tilings: one row whatever their number. The ones used last (tap = use it
// on the selected shapes, hold = menu: edit its motif, delete), "…" (all of them, in a window) when they don't fit, and "+" (new).
const ROW_MAX = 5;
// The row keeps its order while this page is open (the last used first, as it was when the page
// opened; new tilings go in front): a tap must not move the tiles, or a second tap lands on another one
let rowOrder = null;
function rowTilings() {
  const now = tilingsByUse(), have = new Set(now);
  if (!rowOrder) rowOrder = now;
  const known = new Set(rowOrder);
  rowOrder = [...now.filter((id) => !known.has(id)), ...rowOrder.filter((id) => have.has(id))];
  return rowOrder;
}
export function tilingRow(body, y, pad, width) {
  const SZ = 44, GAP = 6, per = Math.max(2, Math.floor((width - 2 * pad + GAP) / (SZ + GAP)));
  const all = rowTilings();
  // the current one always shows (first, if it isn't among the last used)
  let shown = all.slice(0, Math.min(ROW_MAX, per - 1));
  if (all.length > shown.length) {
    shown = all.slice(0, Math.min(ROW_MAX, per - 2));
    const cur = S.style.hatch === 'tile' && all.includes(S.style.htl) ? S.style.htl : '';
    if (cur && !shown.includes(cur)) shown = [cur, ...shown.slice(0, -1)];
  }
  const items = [...shown, ...(all.length > shown.length ? ['…'] : []), '+'];
  items.forEach((id, i) => {
    const g = el('g', { transform: `translate(${pad + i * (SZ + GAP)} ${y})` }, body);
    const on = id !== '+' && id !== '…' && S.style.hatch === 'tile' && S.style.htl === id;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (id === '+') {
      el('title', null, g).textContent = 'New tiling: choose one of the 17 symmetry groups and draw its motif';
      const t = el('g', { transform: 'translate(4 4)' }, g);
      groupIcon(t, 'p4m', SZ - 8);
      el('circle', { cx: SZ - 9, cy: SZ - 9, r: 8, fill: 'var(--pick)' }, g);
      el('path', { d: `M${SZ - 13} ${SZ - 9}H${SZ - 5}M${SZ - 9} ${SZ - 13}V${SZ - 5}`, stroke: '#fff', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, g);
      ui(g, { tap: () => openChooser((gid) => { const nid = newTiling(gid); if (nid) { applyTiling(nid); openTileTab(nid); } }) });
    } else if (id === '…') {
      el('title', null, g).textContent = `All the tilings of this drawing (${all.length})`;
      for (const k of [-1, 0, 1]) el('circle', { cx: SZ / 2 + k * 10, cy: SZ / 2 - 5, r: 3.6, fill: '#343a40' }, g);
      el('text', { x: SZ / 2, y: SZ - 8, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: '#343a40', 'pointer-events': 'none' }, g).textContent = String(all.length);
      ui(g, { tap: () => openTilingList() });
    } else {
      const d = tileDef(id);
      el('title', null, g).textContent = `Tiling ${groupLabel(GROUP[d.g])}: tap to use it as the pattern of the selected shapes; hold for options (edit its motif, make a button, delete)`;
      tileThumb(el('g', { transform: 'translate(3 3)' }, g), id, SZ - 6, SZ - 6);
      ui(g, { tap: () => applyTiling(id), hold: (e) => tilingMenu(id, e) });
    }
  });
  return y + SZ;
}

// All the tilings of the drawing in a window, with big pictures for the finger: tap the picture to use it;
// under each one, "Edit motif" and "Delete"
let listDialog = null;
export function openTilingList() {
  if (!listDialog) {
    const st = document.createElement('style');
    st.textContent = `
      #tileList { width: min(980px, calc(100vw - 24px)); max-height: calc(100vh - 32px); }
      #tileList .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(180px, 40vw), 1fr)); gap: 10px; margin-top: 10px; }
      #tileList .card { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px; border: 2px solid #d9dee3;
        background: #f8f9fa; font: 13px Helvetica, Arial, sans-serif; color: #1f2933; }
      #tileList .card.on { border-color: #0667C2; background: #e7f0fb; }
      #tileList .pic { padding: 0; border: 0; background: none; cursor: pointer; }
      #tileList .pic svg { width: 100%; height: auto; aspect-ratio: 1; border-radius: 6px; display: block; }
      #tileList .acts { display: flex; gap: 6px; }
      #tileList .acts button { flex: 1; min-height: 40px; font-size: 13px; }`;
    document.head.appendChild(st);
    listDialog = document.createElement('dialog');
    listDialog.id = 'tileList';
    listDialog.innerHTML = `<h2>Tilings of this drawing</h2>
      <p>Tap a picture to use it as the pattern of the selected shapes (and of the next ones).</p>
      <div class="grid"></div>
      <div class="row"><span class="gap"></span><button data-do="close">Close</button></div>`;
    document.body.appendChild(listDialog);
    listDialog.querySelector('[data-do="close"]').addEventListener('click', () => listDialog.close());
    listDialog.addEventListener('click', (e) => { if (e.target === listDialog) listDialog.close(); });
  }
  const grid = listDialog.querySelector('.grid');
  grid.textContent = '';
  for (const id of tilingsByUse()) {
    const d = tileDef(id), card = document.createElement('div');
    card.className = 'card' + (S.style.hatch === 'tile' && S.style.htl === id ? ' on' : '');
    const pic = document.createElement('button');
    pic.className = 'pic';
    pic.title = `Use tiling ${groupLabel(GROUP[d.g])} as the pattern`;
    const sv = document.createElementNS(NS, 'svg');
    sv.setAttribute('viewBox', '0 0 160 160');
    el('rect', { width: 160, height: 160, fill: '#ffffff' }, sv);
    tileThumb(sv, id, 160, 160);
    pic.appendChild(sv);
    pic.addEventListener('click', () => { listDialog.close(); applyTiling(id); });
    const name = document.createElement('b');
    name.textContent = groupLabel(GROUP[d.g]) + (d.name ? ` · ${d.name}` : '');
    const acts = document.createElement('div');
    acts.className = 'acts';
    const btn = (t, run) => { const b = document.createElement('button'); b.textContent = t; b.addEventListener('click', run); acts.appendChild(b); };
    btn('Edit motif', () => { listDialog.close(); openTileTab(id); });
    btn('Button', () => { listDialog.close(); makeTileButton(id); });
    btn('Delete', () => { deleteTiling(id); if (tileDefs(S.doc).length) openTilingList(); else listDialog.close(); });
    card.append(pic, name, acts);
    grid.appendChild(card);
  }
  if (!listDialog.open) listDialog.showModal();
}

// A tiling as a style button carries it (in this browser): its settings and a copy of its motif
export const tileCarry = (id) => (S.doc['t_' + id] ? { id, def: { ...S.doc['t_' + id] }, motif: tileMotif(S.doc, id, true).map((o) => JSON.parse(JSON.stringify(o))) } : null);
// a small drawing holding only that tiling (for the button's picture)
const carryDocs = new WeakMap();
export function tileCarryDoc(t) {
  if (!carryDocs.has(t)) carryDocs.set(t, { layers: [], objects: Object.fromEntries(t.motif.map((o) => [o.id, o])), ['t_' + t.id]: t.def });
  return carryDocs.get(t);
}
// The ops that bring a carried tiling into this drawing, if it isn't here yet (same tiling id;
// the motif's objects get new ids and go to the back level)
export function tileBringOps(t) {
  if (!t || S.doc['t_' + t.id]) return [];
  const layer = S.doc.layers[0].id;
  // new ids; a shape kept inside a combined one (cmp) follows its combined shape's new id
  const ids = new Map(t.motif.map((o) => [o.id, uid()]));
  return [{ k: 'dset', p: { ['t_' + t.id]: t.def } }, ...t.motif.map((o) => ({ k: 'add', o: { ...o, id: ids.get(o.id), layer, tl: t.id, ...(o.cmp ? { cmp: ids.get(o.cmp) || '' } : {}) } }))];
}

// What a tiling's tab exports (SVG, PDF, PNG...): a rectangle three cells wide filled with the
// tiling, plus the motif (which the exports only use through the pattern)
export function tileSampleDoc(id) {
  const def = tileDef(id);
  if (!def) return { ...S.doc, objects: {} };
  const B = basis(def), n = 3;
  const xs = [0, n * B[0], n * B[2], n * (B[0] + B[2])], ys = [0, n * B[1], n * B[3], n * (B[1] + B[3])];
  const x = Math.min(...xs), y = Math.min(...ys);
  const objects = Object.fromEntries(tileMotif(S.doc, id, true).map((o) => [o.id, o]));
  objects['tile-sample'] = { id: 'tile-sample', type: 'rect', layer: S.doc.layers[0].id, z: 0, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, stroke: 'none', fill: 'none', sw: 1, dash: 'solid', op: 1, hatch: 'tile', htl: id };
  return { ...S.doc, bg: S.doc.bg, objects };
}

// ------------------------------------------------------------------ the chooser

// A group's picture: a tiling of the little bird with its fundamental domain highlighted and the
// symmetry lines. Fills a size × size square.
// Per group, the picture's lattice and bird: [r, ang, bird center x, y (fractions of the cell), bird size ÷ a].
// Found offline by a search: the cell's shape (where the group lets it vary, never longer than 2:1) and the
// bird's place that let the biggest bird fit inside the fundamental domain, so the birds fill the plane
// with little white space; the bird keeps its orientation.
const ICON_FIT = {
  p1: [0.669, 85, 0.4971, 0.55, 0.667], p2: [0.525, 85, 0.2477, 0.55, 0.3339], pm: [0.525, 90, 0.25, 0.325, 0.3388],
  pg: [1.38, 90, 0.5, 0.25, 0.6793], cm: [0.669, 90, 0.25, 0.2625, 0.3397], pmm: [0.669, 90, 0.25, 0.2625, 0.3397],
  pmg: [0.525, 90, 0.125, 0.175, 0.16], pgg: [0.669, 90, 0.25, 0.2625, 0.3397], cmm: [0.525, 90, 0.125, 0.1625, 0.1694],
  p4: [1, 90, 0.25, 0.175, 0.3397], p4m: [1, 90, 0.175, 0.4, 0.2146], p4g: [1, 90, 0.2125, 0.15, 0.286],
  p3: [1, 120, 0.3563, 0.35, 0.4317], p3m1: [1, 120, 0.4125, 0.4, 0.2833], p31m: [1, 120, 0.3875, 0.15, 0.2489],
  p6: [1, 120, 0.3875, 0.15, 0.2489], p6m: [1, 120, 0.425, 0.1, 0.1467],
};
export function groupIcon(parent, gid, size, { lines = false } = {}) {
  const [r, ang, fx, fy, fs] = ICON_FIT[gid] || [1, 90, 0.5, 0.5, 0.3];
  const def = fixDef({ g: gid, a: 100, r, ang });
  const D = domain(def), B = basis(def), db = polyBox(D);
  const c = [fx * B[0] + fy * B[2], fx * B[1] + fy * B[3]], s = fs * def.a;
  const parts = starterMotif(c, s), pts = [];
  for (const o of parts) pts.push([o.x, o.y], [o.x + o.w, o.y + o.h]);
  // one whole lattice cell in the middle (it holds the domain), with a margin that shows its neighbours,
  // and at least about two and a half domains across: the motif big enough to see
  const cb = polyBox([[0, 0], [B[0], B[1]], [B[0] + B[2], B[1] + B[3]], [B[2], B[3]]]);
  const V0 = Math.max(2.6 * Math.max(db.w, db.h), 1.3 * Math.max(cb.w, cb.h));
  const view = { x: cb.x + cb.w / 2 - V0 / 2, y: cb.y + cb.h / 2 - V0 / 2, w: V0, h: V0 };
  const k = size / view.w;
  const clipId = 'ui-gi-' + gid + '-' + Math.round(size) + (lines ? 'l' : '');
  const g = el('g', null, parent);
  el('rect', { x: 0, y: 0, width: size, height: size, fill: '#ffffff' }, el('clipPath', { id: clipId }, g));
  const inner = el('g', { 'clip-path': `url(#${clipId})` }, g);
  el('rect', { width: size, height: size, fill: '#ffffff' }, inner);
  const w = el('g', { transform: `scale(${k}) translate(${-view.x} ${-view.y})` }, inner);
  // the domain (and the cell, faint)
  el('path', { d: `M0 0L${B[0]} ${B[1]}L${B[0] + B[2]} ${B[1] + B[3]}L${B[2]} ${B[3]}Z`, fill: '#e7f0fb', stroke: 'none' }, w);
  el('path', { d: 'M' + D.map((p) => p.join(' ')).join('L') + 'Z', fill: '#ffd8a8', stroke: '#e8590c', 'stroke-width': 1.6 / k > 4 ? 4 : 1.6 / k }, w);
  const motif = el('g', null, el('defs', null, w));
  for (const o of parts) {
    if (o.nodes) el('path', { d: nodesD(o.nodes), fill: o.fill }, motif);
    else el('ellipse', { cx: o.x + o.w / 2, cy: o.y + o.h / 2, rx: o.w / 2, ry: o.h / 2, fill: o.fill }, motif);
  }
  motif.id = clipId + '-m';
  for (const m of copies(def, view, polyBox(pts), 600)) el('use', { href: '#' + motif.id, transform: `matrix(${m.join(' ')})` }, w);
  if (lines) drawElements(w, def, view, 1 / k);
  // the cell's and the domain's outlines over the birds: both are seen whole
  el('path', { d: `M0 0L${B[0]} ${B[1]}L${B[0] + B[2]} ${B[1] + B[3]}L${B[2]} ${B[3]}Z`, fill: 'none', stroke: '#1971c2', 'stroke-width': 2 / k }, w);
  el('path', { d: 'M' + D.map((p) => p.join(' ')).join('L') + 'Z', fill: 'none', stroke: '#e8590c', 'stroke-width': 1.6 / k }, w);
  return g;
}

// thin lines for mirrors, dashed for glides, small polygons on the turn centers
function drawElements(parent, def, box, px) {
  const e = elements(def, box);
  const g = el('g', { 'pointer-events': 'none' }, parent);
  for (const l of e.mirrors) el('line', { ...l, stroke: '#e03131', 'stroke-width': 1.2 * px, opacity: 0.75 }, g);
  for (const l of e.glides) el('line', { ...l, stroke: '#2f9e44', 'stroke-width': 1.2 * px, 'stroke-dasharray': `${5 * px} ${4 * px}`, opacity: 0.85 }, g);
  for (const t of e.turns) {
    const r = 4.5 * px;
    if (t.n === 2) el('ellipse', { cx: t.x, cy: t.y, rx: r * 0.7, ry: r * 1.15, fill: '#5f3dc4' }, g);
    else {
      const pts = Array.from({ length: t.n }, (_, i) => { const a = (i / t.n) * 2 * Math.PI - Math.PI / 2; return `${t.x + r * Math.cos(a)} ${t.y + r * Math.sin(a)}`; });
      el('path', { d: 'M' + pts.join('L') + 'Z', fill: '#5f3dc4' }, g);
    }
  }
  return g;
}

let dialog = null;
// The 17 groups in a grid (pictures, name, nickname); `pick(groupId)` on tap
// the order of the chooser: the most used first (square and hexagonal kaleidoscopes, the plain repeats,
// the turns), the rarer glide groups last
const CHOOSER_ORDER = ['p4m', 'p6m', 'p1', 'p2', 'p4', 'p6', 'pmm', 'cmm', 'p3', 'p31m', 'p3m1', 'p4g', 'pm', 'cm', 'pg', 'pmg', 'pgg'];
export function openChooser(pick, current = '') {
  if (!dialog) {
    const st = document.createElement('style');
    st.textContent = `
      #tileDialog { width: min(1180px, calc(100vw - 24px)); max-height: calc(100vh - 32px); }
      #tileDialog .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 42vw), 1fr)); gap: 10px; margin-top: 10px; }
      #tileDialog .card { display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 8px; border-radius: 10px;
        border: 2px solid #d9dee3; background: #f8f9fa; cursor: pointer; font: 12px Helvetica, Arial, sans-serif; color: #1f2933; text-align: left; min-height: 44px; }
      #tileDialog .card.on { border-color: #0667C2; background: #e7f0fb; }
      #tileDialog .card svg { width: 100%; height: auto; aspect-ratio: 1; border-radius: 6px; display: block; }
      #tileDialog .card b { font-size: 14px; }
      #tileDialog .card .orb { color: #7b8794; float: right; font-weight: normal; }
      #tileDialog .card .lat { color: #52606d; font-size: 11px; }
      #tileDialog .key { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: #52606d; margin: 6px 0 0; align-items: center; }
      #tileDialog .key i { display: inline-block; width: 18px; height: 0; border-top: 2px solid; vertical-align: middle; margin-right: 4px; }`;
    document.head.appendChild(st);
    dialog = document.createElement('dialog');
    dialog.id = 'tileDialog';
    dialog.innerHTML = `<h2>Choose a symmetry</h2>
      <p>Each picture is one of the 17 ways a pattern can repeat on the plane. You draw only in the <b style="color:#e8590c">orange piece</b> (the fundamental domain); the symmetries fill the rest.</p>
      <div class="key"><span><i style="border-color:#c92a2a"></i>mirror</span><span><i style="border-color:#2b8a3e;border-top-style:dashed"></i>glide (mirror + shift)</span><span>◆ ▲ ■ ⬢ turn centers (2, 3, 4, 6 fold)</span><span><i style="border-color:#1971c2"></i>one lattice cell</span></div>
      <div class="grid"></div>
      <div class="row"><span class="gap"></span><button data-do="close">Cancel</button></div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('[data-do="close"]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  }
  const grid = dialog.querySelector('.grid');
  grid.textContent = '';
  for (const g of CHOOSER_ORDER.map((id) => GROUP[id])) {
    const b = document.createElement('button');
    b.className = 'card' + (g.id === current ? ' on' : '');
    b.title = `${g.id} (${g.orb}): ${g.nick}. ${LATTICE_NAME[g.lattice]} lattice.`;
    const sv = document.createElementNS(NS, 'svg');
    sv.setAttribute('viewBox', '0 0 140 140');
    groupIcon(sv, g.id, 140, { lines: true });
    const name = document.createElement('div');
    name.innerHTML = `<b></b><span class="orb"></span><div class="nick"></div><div class="lat"></div>`;
    name.querySelector('b').textContent = g.id;
    name.querySelector('.orb').textContent = g.orb;
    name.querySelector('.nick').textContent = g.nick;
    name.querySelector('.lat').textContent = LATTICE_NAME[g.lattice] + ' lattice';
    b.append(sv, name);
    b.addEventListener('click', () => { dialog.close(); pick(g.id); });
    grid.appendChild(b);
  }
  dialog.showModal();
}

// ------------------------------------------------------------------ the tiling's tab

const V = { g: null, cell: null, dom: null, uses: null, src: null, srcHtml: '', lines: null, handles: null, key: '', chip: null, panel: null };
export const showLines = { on: store.get('tileLines', true) };
// Highlight of the fundamental domain (editor only, never exported): 0 = the whole tiling as it is;
// going up, the copies around fade and lose their color; 1 = only the motif being drawn is seen
export const tileFocusAmt = { v: clamp(+store.get('tileFocus', 0) || 0, 0, 1) };
function applyTileFocus() {
  if (!V.uses) return;
  const h = tileFocusAmt.v;
  V.uses.style.opacity = h > 0 ? String(+(1 - h).toFixed(3)) : '';
  V.uses.style.filter = h > 0 && h < 1 ? `saturate(${+(1 - h).toFixed(3)})` : '';
  V.uses.style.display = h >= 1 ? 'none' : '';
}
let viewQueued = false;
export function queueTileView() {
  if (!tiling || viewQueued) return;
  viewQueued = true;
  requestAnimationFrame(() => { viewQueued = false; drawTileView(); });
}

// The copies on screen are <use>s of a group holding only the motif: copies of the motif's own
// drawn nodes, in the order they are drawn. (A <use> of the whole #Layers would also clone, in
// every copy, all the hidden objects of the drawing: millions of nodes in a big drawing.)
function syncMotifSource() {
  const src = V.src;
  const list = [];
  for (const o of tileMotif(S.doc, tiling.id)) {
    const g = nodes.get(o.id);
    if (g && g.style.display !== 'none' && g.parentNode?.style.display !== 'none') list.push(g);
  }
  list.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  // redone only when something drawn changed
  const full = list.map((g) => g.outerHTML).join('');
  if (full === V.srcHtml) return;
  V.srcHtml = full;
  src.textContent = '';
  for (const g of list) {
    const c = g.cloneNode(true);
    c.removeAttribute('id');
    c.removeAttribute('data-id');
    c.style.display = '';
    src.appendChild(c);
  }
}

// what the screen shows of the drawing (world coordinates), with a margin
function visibleBox() {
  const a = toWorld(-100, -100), b = toWorld(window.innerWidth + 100, window.innerHeight + 100);
  return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
}

const boxAnd = (a, b) => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
};
function drawTileView() {
  const def = tileDef(tiling.id);
  if (!V.g) return;
  if (!def) { V.g.style.display = 'none'; V.handles.textContent = ''; return; }
  V.g.style.display = '';
  const box = visibleBox();
  let mb = null;
  for (const o of tileMotif(S.doc, tiling.id)) mb = unionBox(mb, aabb(o));
  const clipped = !S.doc['t_' + tiling.id]?.free;
  syncMotifSource();
  const key = JSON.stringify([def, mb, box, showLines.on, clipped]);
  if (key !== V.key) {
    V.key = key;
    const B = basis(def), D = domain(def);
    setAttrs(V.cell, { d: `M0 0L${B[0]} ${B[1]}L${B[0] + B[2]} ${B[1] + B[3]}L${B[2]} ${B[3]}Z` });
    setAttrs(V.dom, { d: 'M' + D.map((p) => p.join(' ')).join('L') + 'Z' });
    V.uses.textContent = '';
    // clipped to the domain (the default): each copy shows only what is inside it, like the pattern
    if (clipped) {
      const cp = el('clipPath', { id: 'TileDomClip', clipPathUnits: 'userSpaceOnUse' }, V.uses);
      el('path', { d: 'M' + D.map((p) => p.join(' ')).join('L') + 'Z' }, cp);
    }
    const db = polyBox(D), cb = clipped && mb ? boxAnd(mb, db) : mb;
    if (cb) {
      // only the copies whose (clipped) motif reaches the screen
      const corners = [[cb.x, cb.y], [cb.x + cb.w, cb.y], [cb.x, cb.y + cb.h], [cb.x + cb.w, cb.y + cb.h]];
      for (const m of copies(def, box, cb, 1500).slice(1)) {
        const q = corners.map(([x, y]) => at(m, x, y)), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
        if (Math.max(...xs) < box.x || Math.min(...xs) > box.x + box.w || Math.max(...ys) < box.y || Math.min(...ys) > box.y + box.h) continue;
        el('use', { href: '#TileMotifSrc', transform: `matrix(${m.map((v) => +v.toFixed(5)).join(' ')})`, ...(clipped ? { 'clip-path': 'url(#TileDomClip)' } : {}) }, V.uses);
      }
    }
    V.lines.textContent = '';
    if (showLines.on) drawElements(V.lines, def, box, 1 / S.view.k);
  }
  drawHandles(def);
}

// The lattice handles (screen space): the end of a (size) and, where the group lets it vary, the end of b
function drawHandles(def) {
  const H = V.handles;
  H.textContent = '';
  const B = basis(def), free = FREE[GROUP[def.g].lattice];
  const o = toScreen({ x: 0, y: 0 }), pa = toScreen({ x: B[0], y: B[1] }), pb = toScreen({ x: B[2], y: B[3] });
  el('line', { x1: o.x, y1: o.y, x2: pa.x, y2: pa.y, stroke: 'var(--accent)', 'stroke-width': 2 }, H);
  el('line', { x1: o.x, y1: o.y, x2: pb.x, y2: pb.y, stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-dasharray': free.r || free.ang ? null : '4 4' }, H);
  const knob = (p, which, title) => {
    const g = el('g', { transform: `translate(${p.x} ${p.y})` }, H);
    el('title', null, g).textContent = title;
    el('circle', { r: 22, fill: 'transparent' }, g); // finger-sized
    el('circle', { r: 9, fill: 'var(--accent)', stroke: '#fff', 'stroke-width': 2.5 }, g);
    ui(g, latticeDrag(which));
  };
  knob(pa, 'a', 'Drag to change the size of the tiling');
  if (free.r || free.ang) knob(pb, 'b', free.ang ? 'Drag to change the second side: its length and angle' : 'Drag to change the height of the cell');
}

let latTx = null;
function latticeDrag(which) {
  return {
    down() { latTx = { from: S.doc['t_' + tiling.id] }; },
    move(e) {
      const def = tileDef(tiling.id);
      if (!def || !latTx) return;
      const p = toWorld(e.clientX, e.clientY), free = FREE[GROUP[def.g].lattice], next = { ...def };
      if (which === 'a') {
        const a = clamp(Math.hypot(p.x, p.y), 8, 2000);
        next.a = Math.round(a);
      } else if (free.ang) {
        next.r = clamp(Math.hypot(p.x, p.y) / def.a, 0.2, 5);
        next.ang = clamp((Math.atan2(p.y, p.x) * 180) / Math.PI, 30, 150);
        next.r = Math.round(next.r * 1000) / 1000;
        next.ang = Math.round(next.ang * 10) / 10;
      } else {
        next.r = Math.round(clamp(p.y / def.a, 0.2, 5) * 1000) / 1000;
      }
      transient([{ k: 'dset', p: { ['t_' + tiling.id]: keepName(next) } }]);
      latTx.to = keepName(next);
    },
    up() {
      if (latTx?.to) pushUndo({ undo: [{ k: 'dset', p: { ['t_' + tiling.id]: latTx.from || '' } }], redo: [{ k: 'dset', p: { ['t_' + tiling.id]: latTx.to } }] });
      latTx = null;
    },
    cancel() { latTx = null; },
  };
}
// Make the tiling's cell (and the motif with it) larger or smaller by f, in one step: the shapes using it
// keep their look (their size factor hts is divided by f)
export function scaleTiling(id, f) {
  const def = S.doc['t_' + id];
  if (!def) return;
  const a = clamp(Math.round(fixDef(def).a * f), 8, 2000), k = a / fixDef(def).a;
  if (Math.abs(k - 1) < 1e-3) return;
  const U = { x: 0, y: 0, w: 1, h: 1 }, V1 = { x: 0, y: 0, w: k, h: k };
  const ops = [{ k: 'dset', p: { ['t_' + id]: { ...def, a } } }];
  for (const o of tileMotif(S.doc, id, true)) ops.push({ k: 'set', id: o.id, p: { ...mapPatch(o, U, V1), ...(o.sw > 0 && !(o.type === 'text' || o.type === 'tex') ? { sw: Math.round(o.sw * k * 100) / 100 } : {}) } });
  for (const o of Object.values(S.doc.objects)) if (o.hatch === 'tile' && o.htl === id) ops.push({ k: 'set', id: o.id, p: { hts: clamp(Math.round(((o.hts || 1) / k) * 1000) / 1000, 0.05, 20) } });
  if (exec(ops)) setTimeout(fitView, 60);
}
// the settings fixDef doesn't carry (the name, the clip switch) stay as they were
const keepName = (d) => { const old = S.doc['t_' + tiling.id]; return { ...d, ...(old?.name ? { name: old.name } : {}), ...(old?.free ? { free: true } : {}) }; };

// changes the group of the open tiling (the lattice is fitted to what the new group allows)
function changeGroup(gid) {
  const def = tileDef(tiling.id);
  if (!def || def.g === gid) return;
  exec([{ k: 'dset', p: { ['t_' + tiling.id]: keepName(fixDef({ ...def, g: gid, ang: GROUP[gid].lattice === 'hex' ? 120 : def.ang })) } }]);
}

// The bottom chip (which tiling, the way back) and the Tiling panel's contents
function buildChip() {
  const g = el('g', null, G.top);
  const bg = el('rect', { height: 40, rx: 20, fill: 'url(#gradOn)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, g);
  const t = el('text', { x: 18, y: 25, 'font-size': 13.5, fill: 'var(--ink-on)', 'pointer-events': 'none' }, g);
  el('title', null, g).textContent = 'Tap to open the whole drawing in this tab';
  ui(bg, { tap() { net.flush(); location.href = pageUrl({ room }); } });
  V.chip = { g, bg, t };
}
function updateChip() {
  const def = tileDef(tiling.id), c = V.chip;
  if (!c) return;
  c.t.textContent = (def ? `Tiling ${groupLabel(GROUP[def.g])}` : 'This tiling was deleted') + '  ·  show the whole drawing';
  const w = c.t.getComputedTextLength() + 36;
  c.bg.setAttribute('width', w);
  c.g.setAttribute('transform', `translate(${Math.round((window.innerWidth - w) / 2)} ${window.innerHeight - 50})`);
}

// The Tiling panel (in the tiling's tab): the group, change it, the lattice, the lines
export function tilingPanel(body, width) {
  const pad = 8, def = tileDef(tiling.id);
  if (!def) {
    el('text', { x: pad, y: 22, 'font-size': 12, fill: 'var(--panel-text)' }, body).textContent = 'This tiling was deleted';
    return 34;
  }
  const g = GROUP[def.g];
  const pic = el('g', { transform: `translate(${pad} 8)` }, body);
  groupIcon(pic, g.id, 64, { lines: true });
  el('text', { x: pad + 74, y: 24, 'font-size': 15, 'font-weight': 'bold', fill: 'var(--panel-text)' }, body).textContent = `${g.id}  (${g.orb})`;
  el('text', { x: pad + 74, y: 42, 'font-size': 12, fill: 'var(--panel-text)' }, body).textContent = g.nick;
  el('text', { x: pad + 74, y: 58, 'font-size': 10.5, fill: 'var(--panel-text)', opacity: 0.75 }, body).textContent = LATTICE_NAME[g.lattice] + ' lattice';
  let y = 84;
  const btn = (label, title, tap, on = false) => {
    const b = el('g', { transform: `translate(${pad} ${y})` }, body);
    el('title', null, b).textContent = title;
    el('rect', { width: width - 2 * pad, height: 36, rx: 8, fill: on ? 'var(--pick)' : 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, b);
    el('text', { x: (width - 2 * pad) / 2, y: 23, 'font-size': 13, 'text-anchor': 'middle', fill: on ? '#fff' : '#1b1b1b', 'pointer-events': 'none' }, b).textContent = label;
    ui(b, { tap });
    y += 42;
  };
  btn('Change symmetry…', 'Choose another of the 17 groups (the motif stays)', () => openChooser(changeGroup, def.g));
  btn(showLines.on ? 'Symmetry lines: on' : 'Symmetry lines: off', 'Show or hide the mirrors, glides and turn centers', () => {
    showLines.on = !showLines.on;
    store.set('tileLines', showLines.on);
    queueTileView();
    panels.tiling?.refresh();
  }, showLines.on);
  const raw = S.doc['t_' + tiling.id], clipped = !raw?.free;
  btn(clipped ? 'Clip to the domain: on' : 'Clip to the domain: off', 'On: only what is drawn inside the orange piece is repeated, and the copies fit without overlapping. Off: the whole motif is repeated, even what goes past the edge', () => {
    exec([{ k: 'dset', p: { ['t_' + tiling.id]: clipped ? { ...raw, free: true } : Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'free')) } }]);
    queueTileView();
    panels.tiling?.refresh();
  }, clipped);
  btn('Zoom to the domain', 'Show the fundamental domain large, to draw in it', () => fitView());
  // the domain's real size (the motif grows or shrinks along; the shapes using it keep their look)
  const half = (width - 2 * pad - 6) / 2;
  [['Domain smaller', 'Make the cell and the motif smaller (the filled shapes keep their look)', 1 / 1.5], ['Domain larger', 'Make the cell and the motif larger, easier to draw in (the filled shapes keep their look)', 1.5]].forEach(([label, title, f], i) => {
    const b = el('g', { transform: `translate(${pad + i * (half + 6)} ${y})` }, body);
    el('title', null, b).textContent = title;
    el('rect', { width: half, height: 36, rx: 8, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, b);
    el('text', { x: half / 2, y: 23, 'font-size': 13, 'text-anchor': 'middle', fill: '#1b1b1b', 'pointer-events': 'none' }, b).textContent = label;
    ui(b, { tap: () => scaleTiling(tiling.id, f) });
  });
  y += 42;
  const free = FREE[g.lattice];
  const info = el('text', { x: pad, y: y + 10, 'font-size': 11, fill: 'var(--panel-text)', opacity: 0.8 }, body);
  info.textContent = `Cell ${Math.round(def.a)} px` + (free.r ? ` × ${Math.round(def.a * def.r)} px` : '') + (free.ang ? ` · ${Math.round(def.ang)}°` : '');
  const tip = el('text', { x: pad, y: y + 28, 'font-size': 10.5, fill: 'var(--panel-text)', opacity: 0.7 }, body);
  tip.textContent = free.r || free.ang ? 'Drag the blue dots to reshape the cell' : 'Drag the blue dot to resize the cell';
  y += 40;
  // highlight of the fundamental domain: fades the copies (only here, on the screen)
  const hText = () => (tileFocusAmt.v > 0 ? `Highlight the domain ${Math.round(tileFocusAmt.v * 100)}%` : 'Highlight the domain: off');
  const ht = el('text', { x: pad, y: y + 6, 'font-size': 12, fill: 'var(--panel-text)' }, body);
  ht.textContent = hText();
  const sl = slider({
    w: width - 2 * pad,
    set: (t, phase) => {
      if (t === null) return;
      tileFocusAmt.v = Math.round(t * 100) / 100;
      ht.textContent = hText();
      applyTileFocus();
      if (phase === 'end') store.set('tileFocus', tileFocusAmt.v);
    },
  });
  sl.g.setAttribute('transform', `translate(${pad} ${y + 10})`);
  sl.render(tileFocusAmt.v);
  body.appendChild(sl.g);
  return y + 54;
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initTiling() {
  setTileDoc(() => S.doc); // the tiling patterns read the settings and the motifs from this drawing
  tileTabNote();
  if (!tiling) return;
  V.g = el('g', { id: 'TileView', class: 'nohit' });
  G.canvas.insertBefore(V.g, G.layers);
  V.cell = el('path', { fill: 'none', stroke: 'var(--accent)', 'stroke-width': 1.5, 'stroke-dasharray': '6 5', 'vector-effect': 'non-scaling-stroke', opacity: 0.6 }, V.g);
  V.dom = el('path', { fill: 'rgba(255,146,43,0.16)', stroke: '#e8590c', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }, V.g);
  V.uses = el('g', null, V.g);
  const defs = el('defs', null, V.g);
  V.src = el('g', { id: 'TileMotifSrc' }, defs);
  applyTileFocus();
  V.lines = el('g', { class: 'nohit' });
  G.canvas.appendChild(V.lines);
  V.handles = el('g', null, G.overlay);
  buildChip();
  window.addEventListener('resize', () => { updateChip(); queueTileView(); });
  // this tab is the tiling's only tab (see openTileTab)
  if (navigator.locks?.request) {
    navigator.locks.request(tileLockName(tiling.id), { ifAvailable: true }, (lock) => {
      if (!lock) {
        tileTabs()?.postMessage({ front: tiling.id });
        net.flush();
        location.replace(pageUrl({ room }) + '&tiletab=1');
        return null;
      }
      return new Promise(() => {}); // held while the tab is open
    }).catch(() => {});
  }
  if (tileTabs()) tileTabs().onmessage = (e) => {
    if (e.data?.front !== tiling.id) return;
    try { window.focus(); } catch { /* not allowed */ }
    toast('This is the tab of this tiling');
  };
}
// the note, when a second tab of a tiling turned into the drawing
function tileTabNote() {
  if (!new URLSearchParams(location.search).has('tiletab')) return;
  const q = new URLSearchParams(location.search);
  q.delete('tiletab');
  history.replaceState(null, '', '?' + q);
  setTimeout(() => toast('That tiling is already open in another tab: this tab shows the whole drawing'), 1600);
}
// on every overlay redraw (view changed, something moved): the copies, the lines, the chip
export function tileOverlay() {
  if (!tiling) return;
  drawTileView();
  updateChip();
  // the panel only when the settings change (it has pictures)
  const pk = JSON.stringify(S.doc['t_' + tiling.id] || null);
  if (pk !== V.panelKey) { V.panelKey = pk; panels.tiling?.refresh(); }
}

// ---- Tiling -> shapes: every copy of the motif over a shape becomes a group of ordinary shapes, all
// inside one new group with the shape (which keeps its background and loses the pattern). Then copies can
// be deleted or changed one by one. The copies are cut at the shape's edge (and at the domain, as the pattern is).
const EXPLODE_MAX = 10000; // shapes made at once
const LOOK_MAX = 8000; // copies looked at, before cutting them at the shape and the domain
export const canExplode = (o) => !!o && o.hatch === 'tile' && !!o.htl && !!tileDef(o.htl) && o.type !== 'tex';
let exploding = false;
export async function explodeTiling() {
  const list = selected().filter(canExplode);
  if (!list.length) return toast('Select a shape filled with a tiling');
  if (exploding) return;
  let P;
  exploding = true;
  try { P = await loadPaper(); } catch { return toast('Could not load the shape tools'); } finally { exploding = false; }
  const ops = [], ids = [];
  let copiesN = 0;
  for (const o of list) {
    // a text: its copies are cut at the letters' outlines
    let letters = null;
    if (o.type === 'text') {
      try { letters = ((await textShapeOps(o)) || []).filter((op) => op.k === 'add').map((op) => op.o); } catch { letters = null; }
    }
    const r = explodeOps(o, P, letters);
    if (typeof r === 'string') return toast(r);
    ops.push(...r.ops); ids.push(...r.ids); copiesN += r.n;
  }
  if (ops.length > EXPLODE_MAX) return toast(`Too many shapes (${ops.length}, from ${copiesN} visible copies of the motif): make the tiling larger on the shape first (Tiling size)`);
  if (!exec(ops)) return;
  select(ids);
  toast(`${copiesN} copies of the motif, each one a group: double-click to pick one, then delete or change it`);
}
// where a shape's tiling copy lands: from the motif's space to the drawing
export function explodeOps(o, P, letters = null) {
  const def = tileDef(o.htl);
  let motif = tileMotif(S.doc, o.htl);
  if (!motif.length) return 'This tiling has no motif to convert';
  // what the pattern shows of each motif shape: only what lies in the fundamental domain (unless the
  // tiling is free), and in each copy only what lies inside the shape
  if (!def.free) {
    const dom = regionItem(P, domain(def));
    motif = motif.flatMap((m) => pieceObjs(m, clipPieces(P, m, dom)).map((q, i) => (q === m ? m : { ...q, id: m.id + '-' + i, z: m.z + i * 1e-6 })));
    if (!motif.length) return 'Nothing of this tiling\'s motif is inside its domain';
  }
  const edge = letters?.length ? letters.map((q) => regionItem(P, q)).reduce((u, it) => u.unite(it, { insert: false })) : canCombine(o) ? regionItem(P, o) : null;
  const k = o.hts || 1, lb = localBox(o);
  const ox = (o.x ?? Math.min(o.x1, o.x2)) + (o.hox || 0), oy = (o.y ?? Math.min(o.y1, o.y2)) + (o.hoy || 0);
  const S0 = [k, 0, 0, k, ox, oy];
  // the shape's own rotation, around the middle of its box
  const c = boxCenter(lb), a = ((o.rot || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const R = [ca, sa, -sa, ca, c.x - ca * c.x + sa * c.y, c.y - sa * c.x - ca * c.y];
  const mb = motif.reduce((b, m) => unionBox(b, aabb(m)), null);
  const box = { x: (lb.x - ox) / k, y: (lb.y - oy) / k, w: lb.w / k, h: lb.h / k };
  // copies near the shape's box: many of them may end up fully outside the shape or the domain, so the
  // limit is checked on the shapes really made, below (this one only stops a hopeless amount of work)
  const list = copies(def, box, mb, LOOK_MAX + 1);
  if (list.length > LOOK_MAX) return `Too many copies (more than ${LOOK_MAX}): make the tiling larger on the shape first (Tiling size)`;
  // light and shade: each piece takes its part of the shape's gradient (pattern-shapes.js)
  const lum = lumOf(o);
  const gid = uid(), base = gParts(o.group), baseRots = gRots(o);
  const lens = lensCarry(o); // (a bent shape: the copies bend as the pattern did)
  // a surface noise on the shape goes on each piece too; without one, the tiling's own noise (Styles > Pattern >
  // Noise) does, as a surface noise with the same field (the pieces wobble as the pattern did)
  const field = hasSurface(o) && o.sf[0] === 0 ? o.sf : o.pnz > 0 ? [0, o.pnz, patNoiseGrain(o), ((o.hsd || 1) * 31 + 7) % 1e6, 0, 0] : null;
  const ops = [{ k: 'set', id: o.id, p: { hatch: 'solid', htl: '', hlum: 0, ...gPatch([...base, gid], [...baseRots, o.rot || 0]), ...(lens ? lens.self : {}) } }];
  const ids = [o.id];
  const sorted = motif.slice().sort((p, q) => p.z - q.z);
  let n = 0;
  for (const m of list) {
    const A = wmul(R, wmul(S0, m)), cid = uid(), map = new Map();
    const th = Math.round((Math.atan2(A[1], A[0]) * 180) / Math.PI * 100) / 100;
    let any = false;
    for (const src of sorted) {
      const placed = placeCopy(src, A);
      for (const nw of edge ? pieceObjs(placed, clipPieces(P, placed, edge)) : [placed]) {
        nw.id = uid(); nw.layer = o.layer;
        // its groups inside the motif keep their shape, under this copy's group
        const own = copyPath(src.group, map), rots = gRots(src);
        Object.assign(nw, gPatch([...base, gid, cid, ...own], [...baseRots, o.rot || 0, th, ...rots.map((r) => r + th)]));
        if (lum) shadePiece(nw, lum);
        if (lens) nw.gw = lens.put(nw);
        if (field && !hasSurface(nw)) {
          // the same field as on the shape, set so that it matches at the middle of the piece (all over it when
          // the piece isn't turned: the field turns with each piece)
          const qb = localBox(nw), qc = boxCenter(qb), p = rotatePoint(qc, c, -(o.rot || 0));
          nw.sf = [0, field[1], field[2], field[3], Math.round((field[4] + p.x - lb.x - qc.x + qb.x) * 100) / 100, Math.round((field[5] + p.y - lb.y - qc.y + qb.y) * 100) / 100];
        }
        ops.push({ k: 'add', o: nw });
        ids.push(nw.id);
        any = true;
      }
    }
    if (any) n++;
  }
  if (ops.length - 1 > EXPLODE_MAX) return `Too many shapes: the ${n} visible copies of the motif would make ${ops.length - 1} shapes (at most ${EXPLODE_MAX}). Make the tiling larger on the shape first (Tiling size)`;
  // the shape's outline goes back on top of the copies (in the pattern, it was drawn over it)
  const lined = o.stroke !== 'none' && (o.type === 'text' ? o.ow > 0 : o.sw > 0 && o.type !== 'line');
  if (lined && n) {
    const top = { ...clone(o), id: uid(), fill: 'none', hatch: 'solid', htl: '', hlum: 0, grad: 'none', ...gPatch([...base, gid], [...baseRots, o.rot || 0]) };
    for (const key of ['hts', 'pfix', 'hox', 'hoy', 'hlk', 'hlpts', 'hlang', 'fill2', 'gang', 'gpts', 'lock']) delete top[key];
    if (lens) Object.assign(top, lens.self);
    ops.push({ k: 'add', o: top });
    ids.push(top.id);
  }
  // in the stack, all of it sits between the shape and what was above it
  const adds = ops.filter((op) => op.k === 'add');
  adds.forEach((op, i) => { op.o.z = o.z + ((i + 1) * 0.9) / (adds.length + 1); });
  return { ops, ids, n };
}
// the shapes left of `o` after clipPieces: itself ('in'), none (null), or its inside (no outline) and its
// outline cut into open lines
function pieceObjs(o, r) {
  if (r === 'in') return [o];
  if (!r) return [];
  // the pieces' points are where the shape is drawn (its rotation already applied): they keep no rot
  const out = [], drop = ['rr', 'sides', 'star', 'x1', 'y1', 'x2', 'y2', 'h1', 'h2', 'bend', 'thick', 'live', 'gpts', 'rot'];
  const strip = (q) => { for (const k of drop) delete q[k]; return q; };
  const ends = gradEnds(o);
  if (r.fill) {
    const f = strip({ ...clone(o), type: 'bezier', closed: true, ...nodesPatch(r.fill.nodes, true, r.fill.parts.length > 1 ? r.fill.parts : undefined), stroke: 'none' });
    if (o.type === 'line' && o.fill === 'none') f.fill = o.stroke; // thick arrow: its body is the stroke color
    if (ends) { if (o.gpts?.length === 4) f.gpts = [0, 0, 1, 1]; setGradEnds(f, ends); }
    if (f.fill !== 'none' || (f.hatch && f.hatch !== 'solid')) out.push(f);
  }
  if (o.type !== 'line' && o.stroke !== 'none' && o.sw > 0) {
    // the pieces of the outline: one open curve with a line per piece (as few shapes as possible)
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      const parts = cur.map((n) => n.length / 6);
      out.push(strip({ ...clone(o), type: 'bezier', closed: false, ...nodesPatch(cur.flat(), false, parts.length > 1 ? parts : undefined), fill: 'none', hatch: 'solid', grad: 'none' }));
      cur = [];
    };
    for (const nodes of r.lines) {
      if (cur.length && (cur.reduce((a, n) => a + n.length, nodes.length) > 6 * 1900 || cur.length >= 1900)) flush();
      cur.push(nodes);
    }
    flush();
  }
  // a piece with no pattern keeps none of the pattern's settings (a lighter file)
  for (const q of out) if (q !== o && (!q.hatch || q.hatch === 'solid')) for (const k of PAT_KEYS) delete q[k];
  return out;
}
const PAT_KEYS = ['htl', 'hts', 'pfix', 'hlum', 'hlk', 'hlpts', 'hlang', 'hox', 'hoy', 'hgap', 'hw', 'hcol', 'pa'];
// a motif shape taken by the affine map A (rotation, scale and maybe a mirror): an ordinary shape of the drawing
function placeCopy(src, A) {
  const o = clone(src);
  for (const key of ['tl', 'lock', 'live', 'bop', 'boff', 'cmp', 'c1', 'c2', 'group', 'grot', 'grots']) delete o[key];
  const det = A[0] * A[3] - A[1] * A[2], s = Math.sqrt(Math.abs(det));
  const P = (x, y) => [A[0] * x + A[2] * y + A[4], A[1] * x + A[3] * y + A[5]];
  // scaled down, a size can fall under what a drawing accepts (the shape would be refused and vanish):
  // it stays at the smallest allowed (0.1 px lines, 2 px between hatch lines)
  const MIN = { sw: 0.1, hgap: 2, size: 1 };
  for (const key of ['sw', 'hgap', 'hw', 'thick']) if (o[key] > 0) o[key] = Math.max(MIN[key] || 0, r2(o[key] * s));
  if (o.type === 'line') {
    const [x1, y1] = P(src.x1, src.y1), [x2, y2] = P(src.x2, src.y2);
    Object.assign(o, { x1: r2(x1), y1: r2(y1), x2: r2(x2), y2: r2(y2) });
    if (src.bend && det < 0) o.bend = -src.bend;
    return o;
  }
  if (o.type === 'bezier' || o.type === 'path') {
    // the points themselves go through A (a mirror included); the rotation is baked into them
    const ctr = boxCenter(localBox(src)), W = o.type === 'bezier' ? bezierNodes(src) : pathPoints(src);
    const ends = gradEnds(src);
    for (let i = 0; i < W.length; i += 2) {
      const q = rotatePoint({ x: W[i], y: W[i + 1] }, ctr, src.rot || 0), [x, y] = P(q.x, q.y);
      W[i] = x; W[i + 1] = y;
    }
    if (o.type === 'bezier') { Object.assign(o, nodesPatch(W, o.closed, o.parts)); delete o.sides; delete o.star; }
    else { o.pts = W.map(r2); Object.assign(o, ptsBox(o.pts), { rot: 0 }); }
    if (ends) setGradEnds(o, ends.map(([x, y]) => P(x, y)));
    return o;
  }
  // boxes (rectangle, ellipse, text, image): a mirror first (about the shape's own middle), then
  // what is left is a turn, a scale and a move
  let B = A, cur = src;
  if (det < 0) {
    const cx = boxCenter(localBox(src)).x;
    Object.assign(o, flipPatch(src, 'x', boxCenter(localBox(src))));
    cur = { ...src, ...o };
    B = wmul(A, [-1, 0, 0, 1, 2 * cx, 0]);
  }
  const th = (Math.atan2(B[1], B[0]) * 180) / Math.PI, c0 = boxCenter(localBox(cur));
  const [tx, ty] = [B[0] * c0.x + B[2] * c0.y + B[4], B[1] * c0.x + B[3] * c0.y + B[5]];
  for (const key of ['w', 'h', 'rr', 'size']) if (o[key] > 0) o[key] = Math.max(MIN[key] || 0, r2(o[key] * s));
  o.rot = Math.round(((((cur.rot || 0) + th + 180) % 360 + 360) % 360 - 180) * 100) / 100;
  const c1 = boxCenter(localBox({ ...cur, ...o }));
  o.x = r2(o.x + tx - c1.x); o.y = r2(o.y + ty - c1.y);
  return o;
}
// a curve's linear gradient, as two points of the drawing (its angle or its dragged ends), so that it
// can follow the curve when the points are baked; null = nothing to follow
function gradEnds(o) {
  if (o.grad !== 'linear') return null;
  const b = localBox(o), c = boxCenter(b), r = (p) => { const q = rotatePoint(p, c, o.rot || 0); return [q.x, q.y]; };
  if (o.gpts?.length === 4) return [r({ x: b.x + o.gpts[0] * b.w, y: b.y + o.gpts[1] * b.h }), r({ x: b.x + o.gpts[2] * b.w, y: b.y + o.gpts[3] * b.h })];
  const a = (((o.gang || 0) + (o.rot || 0)) * Math.PI) / 180;
  return [[c.x, c.y], [c.x + Math.cos(a), c.y + Math.sin(a)]];
}
function setGradEnds(o, [p, q]) {
  if (o.gpts?.length === 4) {
    const b = localBox(o), u = ([x, y]) => [(x - b.x) / Math.max(b.w, 1e-6), (y - b.y) / Math.max(b.h, 1e-6)];
    o.gpts = [...u(p), ...u(q)].map((v) => Math.round(v * 1e4) / 1e4);
  } else o.gang = Math.round((Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI * 100) / 100;
}
