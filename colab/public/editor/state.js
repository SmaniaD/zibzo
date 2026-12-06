// editor/state.js — the editor's state, which every part imports.
//
// The page references ($, svg, G), the room and the mode (read from the address), the state S
// (the drawing, the selection, the style, S.ui with the gesture in progress...), the view (zoom and
// offset) and the list of tools. It only defines things: app.js wires it all together.

import { aabb, newDoc, unionBox } from '../shared.js';
import { domain, fixDef } from '../wallpaper.js';
import { clamp, store } from '../ui.js';
import { updateChips } from './chips.js';
import { queueOverlay } from './selection.js';
import { inFocus, layerOf } from './render.js';

export const $ = (id) => document.getElementById(id);
export const svg = $('everything');
export const G = { canvas: $('Canvas'), layers: $('Layers'), drafts: $('Drafts'), overlay: $('Overlay'), menu: $('Menu'), top: $('Top') };
export const editor = $('editor');
export const filepick = $('filepick');

export const COLORS = ['#1e1e1e', '#ffffff', '#e03131', '#f08c00', '#ffd43b', '#2f9e44', '#1971c2', '#9c36b5'];
export const BLUE = 'var(--accent)'; // selection color: comes from the theme
export const r2 = (v) => Math.round(v * 100) / 100;
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// ------------------------------------------------------------------- modo
//
// With a server (server.mjs): rooms and collaboration go through the server, over WebSocket.
// Without a server (GitHub Pages, installed app, offline): the drawings stay in this browser and the
// tabs sync among themselves (localhub.js). public/mode.js decides, and the server
// replaces it; ?mode=local or ?mode=server force one of the two (and the addresses the editor builds
// for other tabs carry the ?mode along: see pageUrl). MODE and LOCAL are defined right below.

// ------------------------------------------------------------------- sala

export const params = new URLSearchParams(location.search);
// Return from Dropbox sign-in (?code=…&state=…): removes that from the address and resumes the room
// the person was in. The code is exchanged for the keys further on (dbxReturn).
let dbxReturning = null;
if (params.has('state') && (params.has('code') || params.has('error'))) {
  const saved = store.get('dbxlogin', null);
  if (saved && saved.state === params.get('state')) {
    dbxReturning = { ...saved, code: params.get('code'), error: params.get('error_description') || params.get('error') || '' };
    for (const k of ['code', 'state', 'error', 'error_description']) params.delete(k);
    if (!params.has('room') && saved.room) params.set('room', saved.room);
    if (!params.has('mode') && saved.mode) params.set('mode', saved.mode);
    history.replaceState(null, '', '?' + params);
  }
}
export const MODE = ['local', 'server'].includes(params.get('mode')) ? params.get('mode') : '';
export const LOCAL = MODE === 'local' || (MODE !== 'server' && !window.ZIBZO_SERVER);
// address of another room/tab of this editor, keeping the forced mode (?mode=…)
export const pageUrl = (q) => `${location.pathname}?${new URLSearchParams({ ...q, ...(MODE ? { mode: MODE } : {}) })}`;
// ?room=name (old links used ?sala= and the default room was called "principal")
const legacyRoom = params.get('room') === null ? params.get('sala') : null;
// a fresh drawing's name: "draw" + 6 random digits (e.g. draw483920), never "main"
export const randomRoom = () => 'draw' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
// room name: lowercase, no accents, only letters, numbers, - and _
export const roomName = (text) => String(text).toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || randomRoom();
// No ?room in the address (first launch, the installed app, or after "Close this drawing"): the start
// screen shows (editor/home.js) and no drawing is opened. Old links (?sala=) still open their room.
export const home = !params.get('room') && !legacyRoom;
export const room = roomName(params.get('room') || (legacyRoom === 'principal' ? 'main' : legacyRoom) || randomRoom());
// the drawings opened in this browser, newest first (the start screen lists them when there is no library)
if (!home) {
  const seen = store.get('recent', []);
  store.set('recent', [{ id: room, t: Date.now() }, ...(Array.isArray(seen) ? seen : []).filter((r) => r && r.id !== room)].slice(0, 12));
}
const legacyFocus = params.get('focus') === null ? params.get('foco') : null;
if (legacyFocus) params.set('focus', legacyFocus);
if (!home && (params.get('room') !== room || params.has('sala') || params.has('foco'))) {
  const f = params.get('focus'), sh = params.get('shape');
  for (const k of ['sala', 'foco', 'room', 'focus', 'shape']) params.delete(k);
  params.set('room', room);
  if (f) params.set('focus', f); // always ?room=…&focus=…
  if (f && sh) params.set('shape', sh);
  history.replaceState(null, '', '?' + params);
}

// Isolation tab (?focus=<an object's id>): shows only that object, or its group, in the
// same room. It is the same drawing, so what is edited here shows up for everyone right away.
// Whatever is drawn in this tab goes into the open object's group (the group is born if it didn't exist).
const focusParam = params.get('focus');
export const focus = focusParam && /^[A-Za-z0-9_-]{1,40}$/.test(focusParam)
  ? { id: focusParam, gid: null, pending: null, missing: false, key: focusParam + (/^[A-Za-z0-9_-]{1,40}$/.test(params.get('g') || '') ? '.' + params.get('g') : ''), shape: params.get('shape') === '1', g: /^[A-Za-z0-9_-]{1,40}$/.test(params.get('g') || '') ? params.get('g') : null } : null;
// focus.g (?g=<group id>): with nested groups, which of the object's groups is open (the
// path down to it becomes focus.gid); without it, the outer one.
// focus.shape: the tab opens the shapes kept inside a combined shape (?shape=1), to
// edit each one; the result shows faintly below and is rebuilt on every change
// Tiling tab (?tile=<tiling id>): shows and edits only the motif of that tiling (the objects with
// `tl` = its id), with the copies its symmetries make all around (editor/tiling.js).
const tileParam = params.get('tile');
export const tiling = !focus && tileParam && /^[A-Za-z0-9_-]{1,40}$/.test(tileParam) ? { id: tileParam } : null;
const viewKey = 'view.' + room + (focus ? '.' + focus.key : tiling ? '.tile.' + tiling.id : '');
document.title = focus ? `zibzo — ${room} › ${focus.shape ? 'shapes' : 'object'}` : tiling ? `zibzo — ${room} › tiling` : `zibzo — ${room}`;

// ----------------------------------------------------------------- estado

export const S = {
  doc: newDoc(),
  view: store.get(viewKey, null) || { x: 0, y: 0, k: 1 },
  hadView: !!store.get(viewKey, null),
  tool: 'select', // always opens on the select-and-move tool
  style: { stroke: '#1e1e1e', fill: 'none', sw: 4, dash: 'solid', dl: 1, dg: 1, op: 1, so: 1, fa: 1, pa: 1, hw: 0, hatch: 'solid', hgap: 10, hcol: '#1e1e1e', grad: 'none', fill2: '#ffffff', gang: 0, gpts: [], ...store.get('style', null) },
  layer: 'base',
  title: null, // the drawing's name in this browser's library (no server); GitHub and Dropbox save under it
  sel: new Set(),
  peers: new Map(),
  me: { id: null, name: store.get('name', '') || 'Guest ' + Math.floor(100 + Math.random() * 900), color: '#888' },
  grid: store.get('grid', true),
  theme: document.documentElement.getAttribute('data-theme') || 'dark', // interface theme, of this browser
  rev: 0, // counts the drawing's changes
  align: store.get('align', false), // align with the other objects (smart guides)
  snap: store.get('snap', 'off'), // snap to grid: 'off' | 'minor' (8) | 'major' (80)
  // show the short name below each button's icon: on by default. New key ('btnNames'): the old one
  // ('labels') was saved as false on opening for everyone, so there was no way to know who turned it off on purpose.
  labels: store.get('btnNames', true),
  fingerDraws: true, // turned off by itself when a pen shows up: then the finger only pans
  online: false,
  stale: false, // the server is running older code than this page's
  zmax: 0,
  // Interface state that several parts of the editor read and change: the gesture in progress, the text
  // being typed, the curve being built, the open menu... It is in a single object so that all the
  // modules see and change the same value (an imported variable can't be changed by the importer).
  ui: {
    strips: [], // the button palettes
    drill: '', // the group entered by double-clicking: picking happens one level inside it ('' = none)
    action: null, // the gesture in progress on the canvas (draw, move, rotate...); null = none
    actionPointer: null, // the pointer (finger, pen, mouse) driving the action
    actionType: null, // that pointer's type ('mouse' | 'pen' | 'touch')
    pinch: null, // two fingers zooming or panning
    uiDrag: null, // a button or palette cover being held/dragged
    spaceDown: false, // space bar pressed: dragging pans
    editing: null, // the open text box (see openEditor); null = nobody typing
    maskEdit: null, // the mask being edited (id): it shows its outline and is selected alone (see mask.js)
    lens: false, // lens editing: the selected object shows its lens grid (see lens.js)
    bez: null, // curve being built: { nodes, g, path, hover }
    nodeEdit: null, // editing a curve's points: { id, active: index of the highlighted node }
    liveFrame: null, // while a loose selection rotates, the frame rotates along (it has nowhere to store the angle)
    arrowTx: null, // arrow change in progress in the Info panel (a single undo step)
    rectTx: null, // corner radius change in progress (a single undo step)
    clipboard: [], // copies kept by Ctrl+C (internal clipboard)
    popup: null, // the open menu (holding a cover, right click...)
    popupUnder: null, // a Styles popover kept open under a menu opened from inside it (holding a tiling)
    pickingStyle: false, // eyedropper on: the next tap on a figure copies its style
    styleMove: null, // style button waiting for the tap on the palette it goes to
    pickingObject: false, // "Copy object" on with no selection: the next tap on a figure stores it
    pickingLock: false, // padlock tapped with no selection: the next tap on an object locks it (or unlocks, if it was already locked)
    internalPaste: 0, // Ctrl+V waiting for the paste event (timer): if no image comes, pastes the internal copies
    dbxBack: dbxReturning, // return from Dropbox sign-in (?code=…&state=…), waiting for dbxReturn; null = nothing
  },
};
// style saved from before separate opacities: the single opacity goes into all three
if (S.style.op < 1 && (store.get('style', null) || {}).so === undefined) Object.assign(S.style, { so: S.style.op, fa: S.style.op, pa: S.style.op, op: 1 });

export const panels = {}, toolButtons = {}, actionButtons = {};
export const buttons = {}; // all buttons, by name; each one lives in some palette
// (S.ui.strips: see the state, up above)

// ------------------------------------------------------------------ vista

export const toWorld = (cx, cy) => ({ x: (cx - S.view.x) / S.view.k, y: (cy - S.view.y) / S.view.k });
export const toScreen = (p) => ({ x: p.x * S.view.k + S.view.x, y: p.y * S.view.k + S.view.y });

let viewSave = 0;
export const viewHooks = []; // called after each change of the view (fast-draw.js: sharper pictures at a new zoom)
export function setView(v) {
  S.view = { x: v.x, y: v.y, k: clamp(v.k, 0.05, 40) };
  const t = `translate(${r2(S.view.x)} ${r2(S.view.y)}) scale(${S.view.k})`;
  G.canvas.setAttribute('transform', t);
  $('grid').setAttribute('patternTransform', t);
  $('smallGridPath').setAttribute('stroke-opacity', S.view.k < 0.6 ? 0 : 1);
  svg.style.setProperty('--k', S.view.k);
  queueOverlay();
  updateChips();
  clearTimeout(viewSave);
  viewSave = setTimeout(() => store.set(viewKey, S.view), 300);
  for (const f of viewHooks) f();
}

export function zoomAt(cx, cy, factor) {
  const k = clamp(S.view.k * factor, 0.05, 40);
  const w = toWorld(cx, cy);
  setView({ k, x: cx - w.x * k, y: cy - w.y * k });
}

export function fitView() {
  let b = null;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (layerOf(o.layer)?.visible && inFocus(o)) b = unionBox(b, aabb(o));
  }
  // tiling tab: the fundamental domain (where the motif is drawn) large in the middle, with a little of
  // the copies around it; the motif counts only where it is near the domain
  const td = tiling && S.doc['t_' + tiling.id];
  let kMax = 4;
  if (td) {
    const D = domain(fixDef(td)), xs = D.map((p) => p[0]), ys = D.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, m = Math.max(w, h) * 0.45;
    const near = { x: x0 - m, y: y0 - m, w: w + 2 * m, h: h + 2 * m };
    b = b && b.x >= near.x - w && b.y >= near.y - h && b.x + b.w <= near.x + near.w + w && b.y + b.h <= near.y + near.h + h ? unionBox(b, near) : near;
    kMax = 12;
  }
  // the free area: minus the palettes against the edges and the panels open on the right
  const W = window.innerWidth, H = window.innerHeight;
  let left = 0, top = 0, right = W, bottom = H - 50;
  for (const s of S.ui.strips) {
    if (!s.horizontal && s.x < W / 4) left = Math.max(left, s.x + s.span);
    if (s.horizontal && s.y < H / 6) top = Math.max(top, s.y + s.span);
    if (s.horizontal && s.y > (H * 2) / 3) bottom = Math.min(bottom, s.y);
  }
  for (const p of Object.values(panels)) if (p.open && p.shown && p.x > W / 2) right = Math.min(right, p.x);
  // in the tiling's tab, also the panels open on the left (the Tiling panel)
  if (tiling) for (const p of Object.values(panels)) if (p.open && p.shown && p.x < W / 3 && p.width) left = Math.max(left, p.x + p.width);
  if (right - left < 300) { left = 0; right = W; } // screen too small to subtract
  const cx = (left + right) / 2, cy = (top + bottom) / 2, fw = right - left - 80, fh = bottom - top - 80;
  if (!b) return setView({ x: cx, y: cy, k: 1 });
  const k = clamp(Math.min(fw / Math.max(b.w, 1), fh / Math.max(b.h, 1)), 0.05, kMax);
  setView({ k, x: cx - (b.x + b.w / 2) * k, y: cy - (b.y + b.h / 2) * k });
}

// ---------------------------------------------------------------- paletas

export const TOOLS = [
  ['select', 'Select and move (V)'],
  ['pan', 'Pan the canvas (H)'],
  ['pen', 'Pen (P)'],
  ['eraser', 'Eraser (E)'],
  ['line', 'Line (L) — or drag the button onto the drawing'],
  ['arrow', 'Arrow (A) — or drag the button onto the drawing'],
  ['rect', 'Rectangle (R) — or drag the button onto the drawing'],
  ['ellipse', 'Circle / ellipse (O) — or drag the button onto the drawing'],
  ['polygon', 'Regular polygon (G): the number of sides is in the Info panel — or drag the button onto the drawing'],
  ['star', 'Star (S): the number of points and how deep they go are in the Info panel — or drag the button onto the drawing'],
  ['polyline', 'Polyline / polygon (Y): tap each corner; tap the last one again to finish, or the first one to close it — or drag the button onto the drawing for a sample to edit'],
  ['bezier', 'Bézier curve (B): tap = corner point, drag = smooth point — or drag the button onto the drawing for a sample curve to edit'],
  ['text', 'Text (T) — or drag the button onto the drawing'],
  ['tex', 'LaTeX formula (M) — or drag the button onto the drawing for a sample formula'],
];
export const DROPPABLE = new Set(['line', 'arrow', 'rect', 'ellipse', 'polygon', 'star', 'polyline', 'bezier', 'text', 'tex']);
// tools that place point by point (both make a "bezier" object; on the polyline the
// points are always corners, and closed it is a polygon)
export const isPointTool = (t) => t === 'bezier' || t === 'polyline';
