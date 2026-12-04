// theme.js — interface theme and drawing background color
// (moved out of app.js; the parts connect through import/export, see app.js)

import { dragOutMenu } from './drag-out.js';
import { clamp, el, store, ui } from '../ui.js';
import { setLabels } from './lock-help.js';
import { aabb, bezBox, docBg } from '../shared.js';
import { $, G, S, actionButtons, focus, r2, toWorld, uid } from './state.js';
import { openColorPicker } from './color-picker.js';
import { addNew, drawObject, newProps } from './render.js';
import { exec, pushUndo, regularNodes, transient } from './ops.js';
import { net } from './net.js';
import { select } from './selection.js';
import { activeLayerOK } from './commands.js';
import { toast } from './chips.js';
import { lineStyle } from './shape-options.js';
import { GRID, alignPoint, alignTargets, clearGuides, drawGuides, snapPt } from './snap.js';
import { closePopup, openPopup, restoreLayout } from './palettes.js';

// ---- interface theme (the colors are variables in index.html; here only the name is swapped).
// The theme changes buttons, panels and labels; paper, grid and drawing are the same in all of them.
// (the old orange 'classic' is gone; whoever had it saved falls back to Dark, the default)

const THEMES = [['dark', 'Dark'], ['pro', 'Professional'], ['pastel', 'Pastel'], ['ocean', 'Ocean']];

export function setTheme(id) {
  S.theme = THEMES.some((t) => t[0] === id) ? id : 'dark';
  document.documentElement.setAttribute('data-theme', S.theme);
  store.set('theme', S.theme);
}

export function themeMenu() {
  const r = actionButtons.theme.g.getBoundingClientRect();
  const items = THEMES.map(([id, name]) => [`${id === S.theme ? '●' : '○'}  ${name}`, () => setTheme(id)]);
  items.push([`${S.labels ? '☑' : '☐'}  Show button names`, () => setLabels(!S.labels)]);
  items.push(['⇲  Shortcuts on the selection (drag-out, Lens, Mask)…', () => dragOutMenu(r.left, r.bottom + 8)]);
  items.push(['↺  Restore the default palettes', restoreLayout]);
  openPopup(r.left, r.bottom + 8, items);
}

// ---- drawing background color (doc.bg): it belongs to the drawing, not the theme; it applies to everyone in the room,
// goes into undo and comes out in the exports. 'none' = transparent (checkerboard on screen); without
// choice = the usual white paper.
const BG_COLORS = ['#ffffff', '#f1f3f5', '#fff9db', '#e7f5ff', '#ced4da', '#495057', '#1e1e1e', '#0b2545'];

// relative luminance (0 = black, 1 = white)
function luma(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function applyBg() {
  const bg = docBg(S.doc), solid = bg && bg !== 'none';
  $('paper').setAttribute('fill', bg === 'none' ? 'url(#checker)' : solid ? bg : focus ? 'var(--paper-focus)' : 'var(--paper)');
  document.body.style.background = solid ? bg : '';
  // the grid stays visible: light lines on a dark background, dark ones on a medium background
  const st = document.documentElement.style, L = solid ? luma(bg) : 1;
  const grid = L < 0.18 ? ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.3)'] : L < 0.75 ? ['rgba(0,0,0,0.13)', 'rgba(0,0,0,0.26)'] : null;
  if (grid) { st.setProperty('--grid-minor', grid[0]); st.setProperty('--grid-major', grid[1]); }
  else { st.removeProperty('--grid-minor'); st.removeProperty('--grid-major'); }
  if (bgPop) drawBgPop();
}

let bgPop = null, bgPick = null; // the open menu; the color it had before a drag in the color picker

function setBg(bg) {
  if (focus?.shape) return toast('Go back to the whole drawing to change its background');
  if (docBg(S.doc) === bg) return;
  exec([{ k: 'dset', p: { bg } }]);
}

// the drawing background from the Color palette: while dragging the color is only shown (and sent to the
// others); on release, the drag becomes a single undo step
export function applyBgColor(hex, phase) {
  if (phase === 'set') return setBg(hex);
  if (focus?.shape) return;
  if (bgPick === null) bgPick = docBg(S.doc);
  transient([{ k: 'dset', p: { bg: hex } }]);
  if (phase !== 'end') return;
  const from = bgPick;
  bgPick = null;
  net.flush();
  if (from !== hex) pushUndo({ undo: [{ k: 'dset', p: { bg: from } }], redo: [{ k: 'dset', p: { bg: hex } }] });
}

export function bgMenu() {
  const r = actionButtons.background.g.getBoundingClientRect();
  openPopup(r.left, r.bottom + 8, [], 216); // the menu background is the same as the others; the content comes below
  bgPop = S.ui.popup;
  drawBgPop();
}

function drawBgPop() {
  if (!bgPop || S.ui.popup !== bgPop) { bgPop = null; return; }
  const SZ = 36, GAP = 4, PAD = 12, cur = docBg(S.doc) || '#ffffff';
  const items = ['none', ...BG_COLORS, 'custom'];
  const isCustom = cur !== 'none' && !BG_COLORS.includes(cur);
  const W = PAD * 2 + 5 * SZ + 4 * GAP, H = 34 + Math.ceil(items.length / 5) * (SZ + GAP) + 26;
  bgPop.textContent = '';
  ui(el('rect', { width: W, height: H, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, bgPop), {});
  el('text', { x: PAD, y: 22, 'font-size': 13, 'font-weight': 'bold', fill: 'var(--popup-text)', 'pointer-events': 'none' }, bgPop).textContent = 'Drawing background';
  items.forEach((c, i) => {
    const g = el('g', { transform: `translate(${PAD + (i % 5) * (SZ + GAP)} ${34 + Math.floor(i / 5) * (SZ + GAP)})` }, bgPop);
    const on = c === 'custom' ? isCustom : c === cur;
    el('title', null, g).textContent = c === 'none' ? 'Transparent' : c === 'custom' ? 'Pick another color' : c;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: c === 'none' ? 'url(#checker)' : c === 'custom' ? (isCustom ? cur : 'url(#rainbow)') : c }, g);
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'none', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (on) el('rect', { x: 3, y: 3, width: SZ - 6, height: SZ - 6, rx: 5, fill: 'none', stroke: 'white', 'stroke-width': 1.5 }, g);
    if (c === 'custom') {
      // the "+" stays on a custom color too, with a dark edge so it shows on light colors
      if (isCustom) el('path', { d: 'M18 11 V25 M11 18 H25', stroke: 'rgba(0,0,0,0.45)', 'stroke-width': 5, 'stroke-linecap': 'round' }, g);
      el('path', { d: 'M18 11 V25 M11 18 H25', stroke: 'white', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    }
    ui(g, {
      tap() {
        if (c !== 'custom') return setBg(c);
        if (focus?.shape) return toast('Go back to the whole drawing to change its background');
        closePopup();
        openColorPicker('bg');
      },
    });
  });
  const note = cur === 'none' ? 'Transparent: shown as a checkerboard' : 'Also used in SVG, PDF, EPS, TikZ, PNG';
  el('text', { x: PAD, y: H - 10, 'font-size': 11, fill: 'var(--popup-text)', opacity: 0.75, 'pointer-events': 'none' }, bgPop).textContent = note;
  const r = actionButtons.background.g.getBoundingClientRect();
  bgPop.setAttribute('transform', `translate(${clamp(r.left, 6, window.innerWidth - W - 6)} ${clamp(r.bottom + 8, 6, window.innerHeight - H - 6)})`);
}

export function setSnap(mode, say) {
  S.snap = GRID[mode] ? mode : 'off';
  store.set('snap', S.snap);
  const b = actionButtons.snap;
  if (b) { b.setIcon(S.snap === 'major' ? 'snapMajor' : 'snap'); b.setActive(S.snap !== 'off'); }
  if (say) toast(S.snap === 'minor' ? 'Snap to grid: small squares' : S.snap === 'major' ? 'Snap to grid: large squares' : 'Snap to grid: off');
}

export function snapAngle(from, to) {
  const a = Math.atan2(to.y - from.y, to.x - from.x), len = Math.hypot(to.x - from.x, to.y - from.y);
  const s = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
  return { x: from.x + Math.cos(s) * len, y: from.y + Math.sin(s) * len };
}

// what a new polygon or star takes (with what is chosen in the Info panel)
export const polyProps = (tool) => (tool === 'star'
  ? { closed: true, sides: S.star.n, star: S.star.k, nodes: regularNodes(S.star.n, 0, 1, undefined, 100, S.star.k) }
  : { closed: true, sides: S.poly.n, nodes: regularNodes(S.poly.n) });

export function shapeAction(tool, e, start) {
  if (!activeLayerOK()) return null;
  const targets = alignTargets(), raw0 = start;
  start = snapPt(start);
  if (targets) { const a = alignPoint(raw0, targets); start = { x: a.sx ? a.x : start.x, y: a.sy ? a.y : start.y }; }
  const type = tool === 'arrow' ? 'line' : tool === 'polygon' || tool === 'star' ? 'bezier' : tool;
  const o = { id: uid(), type, ...newProps(), ...lineStyle(tool, type) };
  if (type === 'line') Object.assign(o, { x1: r2(start.x), y1: r2(start.y), x2: r2(start.x), y2: r2(start.y) });
  else Object.assign(o, { x: r2(start.x), y: r2(start.y), w: 0, h: 0 });
  // polygon: the box follows the regular polygon's proportions (with Shift, stretches freely)
  const pb = type === 'bezier' ? (Object.assign(o, polyProps(tool)), bezBox(o.nodes, true)) : null;
  const g = el('g', null, G.drafts);
  let big = false;
  const update = (ev) => {
    const raw = toWorld(ev.clientX, ev.clientY);
    let p = snapPt(raw);
    // the corner being pulled snaps to the others' edges and centers (the Shift angle wins)
    if (targets && !(type === 'line' && ev.shiftKey)) { const a = alignPoint(raw, targets); p = { x: a.sx ? a.x : p.x, y: a.sy ? a.y : p.y }; }
    if (type === 'line') {
      if (ev.shiftKey) p = snapAngle(start, p); // the right angle wins over the grid
      o.x2 = r2(p.x);
      o.y2 = r2(p.y);
    } else {
      let w = p.x - start.x, h = p.y - start.y;
      if (pb && !ev.shiftKey) { const m = Math.max(Math.abs(w) / pb.w, Math.abs(h) / pb.h); w = Math.sign(w || 1) * pb.w * m; h = Math.sign(h || 1) * pb.h * m; }
      else if (ev.shiftKey && !pb) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      Object.assign(o, { x: r2(Math.min(start.x, start.x + w)), y: r2(Math.min(start.y, start.y + h)), w: r2(Math.abs(w)), h: r2(Math.abs(h)) });
    }
    if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 5) big = true;
    drawObject(o, g);
    if (targets) drawGuides(aabb(o), targets);
    net.draft(o);
  };
  return {
    move: update,
    up(ev) {
      update(ev);
      g.remove();
      clearGuides();
      // the new figure stays selected (Info shows its data); the tool stays active
      if (big && addNew([o])) select([o.id]);
      net.draft(null);
    },
    cancel() { g.remove(); clearGuides(); net.draft(null); },
  };
}

// Ramer–Douglas–Peucker simplification (fewer points, same shape): which points stay
export function rdpKeep(pts, eps) {
  const n = pts.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  if (n < 3) return keep.fill(1);
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[2 * a], ay = pts[2 * a + 1], dx = pts[2 * b] - ax, dy = pts[2 * b + 1] - ay;
    const len = Math.hypot(dx, dy);
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      // ends together (stroke that comes back to the start): the distance to the end
      const d = len < 1e-9 ? Math.hypot(pts[2 * i] - ax, pts[2 * i + 1] - ay) : Math.abs((pts[2 * i] - ax) * dy - (pts[2 * i + 1] - ay) * dx) / len;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > eps) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return keep;
}
export function simplify(pts, eps) {
  const keep = rdpKeep(pts, eps), out = [];
  for (let i = 0; i < keep.length; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}
