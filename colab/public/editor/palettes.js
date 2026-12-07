// palettes.js — palettes: the arrangement (which exist, where, which buttons), dragging buttons and the menu
// (moved out of app.js; the parts connect through import/export, see app.js)

import { Panel, Strip, animate, clamp, el, setAttrs, spreadTabs, store, ui } from '../ui.js';
import { styleDefs } from './style-buttons.js';
import { objDefs, setGrid } from './object-buttons.js';
import { makeButtons, setCursor, setTool } from './cursor.js';
import { makeStylePanels, resetStyleGroups } from './styles-panel.js';
import { buildLayersPanel } from './levels-panel.js';
import { buildInfoPanel } from './info-panel.js';
import { buildResultPanel, buildShapesPanel, resultGrip, resultSize, shapesGrip, shapesSize } from './shapes-panel.js';
import { loadPaper } from '../boolean.js';
import { G, S, actionButtons, buttons, focus, panels, tiling, uid } from './state.js';
import { tilingPanel } from './tiling.js';
import { toast } from './chips.js';
import { awayHooks } from './keep-away.js';

// ---- palette arrangement: which exist, where they are and which buttons each has.
// It is kept in this browser (localStorage) and saved again on every change.

export function saveLayout() {
  store.set('layout', {
    v: 1,
    strips: S.ui.strips.map((s) => ({
      id: s.id, x: Math.round(s.x), y: Math.round(s.y), h: s.horizontal, o: s.open, b: s.buttons.map((b) => b.name),
      d: s.dock ? { s: s.dock.s, p: Math.round(s.dock.p), o: s.dock.o } : undefined, // tab on the screen edge
      n: s.name || undefined, // tab name
      c: s.cols > 1 ? s.cols : undefined, // minimum columns
    })),
  });
}

// The default arrangement (designed by Daniel on 2026-11-27) has three palettes, each with a name
// (shown when it becomes a tab or is collapsed): Objects vertical on the left, Modify
// horizontal at the top and Config horizontal at the bottom; the Styles panel starts open on the right.
//  - Objects: select, pan the view, eraser and whatever creates figures;
//  - Modify: undo and what acts on the selection, ending with the style eyedropper and Copy object;
//  - Config: what configures the drawing and the screen (grid, background, save, open, download, help, theme).
// A new button that isn't in these lists goes to Modify (before the eyedropper).
// The buttons the person makes (style, object and tiling buttons) go into a fourth palette, "My Stuff"
// (myStuffStrip), made below Modify when the first one appears.
const DEFAULT_OBJECTS = ['select', 'pan', 'eraser', 'pen', 'ellipse', 'line', 'arrow', 'rect', 'polygon', 'star', 'polyline', 'bezier', 'text', 'tex', 'image', 'tiling'];
const DEFAULT_TOP = ['undo', 'redo', 'trash', 'duplicate', 'group', 'ungroup', 'flipH', 'flipV', 'unite', 'subtract', 'intersect', 'front', 'back', 'isolate', 'lockobj', 'copystyle', 'copyobject'];
const DEFAULT_BOTTOM = ['fit', 'grid', 'snap', 'align', 'draft', 'background', 'finger', 'library', 'github', 'import', 'export', 'help', 'theme'];

// size of a palette with n buttons, as Strip.layout computes: [length, width]
function stripSize(n, horizontal, cols = 1) {
  const avail = (horizontal ? window.innerWidth : window.innerHeight) - 16;
  let per = Math.min(cols, Math.max(n, 1));
  while (per < 4 && 55 + 55 * Math.ceil(Math.max(n, 1) / per) > avail) per++;
  return [55 + 55 * Math.ceil(Math.max(n, 1) / per), 55 * per - 5];
}
export const stripLen = (s) => stripSize(s.buttons.length, s.horizontal, s.cols)[0];

function defaultLayout() {
  const acts = Object.keys(actionButtons), all = Object.keys(buttons);
  const listed = new Set([...DEFAULT_OBJECTS, ...DEFAULT_TOP, ...DEFAULT_BOTTOM]);
  const objects = DEFAULT_OBJECTS.filter((n) => all.includes(n));
  const config = DEFAULT_BOTTOM.filter((n) => all.includes(n));
  const modify = DEFAULT_TOP.filter((n) => all.includes(n));
  // buttons not in the lists (from a newer version): tools go to Objects,
  // actions to Modify, before the eyedropper
  const extra = all.filter((n) => !listed.has(n) && !isMine(n) && Object.hasOwn(buttons, n) && !styleDefs.has(n) && !objDefs.has(n));
  for (const n of extra) {
    if (acts.includes(n)) modify.splice(modify.includes('copystyle') ? modify.indexOf('copystyle') : modify.length, 0, n);
    else objects.push(n);
  }
  const W = window.innerWidth, H = window.innerHeight;
  // Config at the bottom, horizontal: on a wide screen, on the same line as the room label and the zoom;
  // otherwise, right above the room label (and then Objects ends before it)
  const [bLen, bSpan] = stripSize(config.length, true);
  let bx = Math.max(360, Math.round((W - bLen) / 2)), by = H - 10 - bSpan;
  const inline = !focus && bx + bLen <= W - 152 && bSpan <= 50;
  if (!inline) { bx = 10; by = H - 44 - 12 - bSpan; }
  // Objects on the left, vertical; two columns if it doesn't fit in one
  const floor = inline ? H - 45 : by - 15;
  const two = 65 + 55 * objects.length > floor;
  const x0 = two ? 140 : 75;
  // Modify at the top, horizontal; on a narrow screen, in more than one row
  const per = Math.max(2, Math.floor((W - x0 - 65) / 55)); // (at least 2: on a phone, 4 ran past the right edge)
  const rows = [];
  for (let i = 0; i < modify.length; i += per) rows.push(modify.slice(i, i + per));
  const out = [
    { id: 'tools', x: 10, y: 10, h: false, o: true, b: objects, n: 'Objects', c: two ? 2 : 1 },
    ...rows.map((b, i) => ({ id: i ? 'actions' + (i + 1) : 'actions', x: x0, y: 10 + 65 * i, h: true, o: true, b, n: i ? 'Modify ' + (i + 1) : 'Modify' })),
  ];
  // the buttons the person made (styles, objects, tilings): "My Stuff", below Modify
  const mine = all.filter(isMine);
  if (mine.length) out.push({ id: MY_STUFF, x: x0, y: 10 + 65 * rows.length, h: true, o: true, b: mine, n: 'My Stuff' });
  out.push({ id: 'view', x: bx, y: by, h: true, o: true, b: config, n: 'Config' });
  return out;
}

// The person's own buttons: 'style:…' (Copy style), 'obj:…' (Copy object), 'tile:…' (a tiling's button)
const isMine = (n) => /^(?:style|obj|tile):/.test(n);
const MY_STUFF = 'mystuff';
// The "My Stuff" palette, where every new style, object or tiling button goes; if there is none (never
// made, or deleted), a new one below Modify (below Copy object's palette, wherever it is)
export function myStuffStrip() {
  const have = S.ui.strips.find((s) => s.id === MY_STUFF) || S.ui.strips.find((s) => s.name === 'My Stuff');
  if (have) return have;
  const c = actionButtons.copyobject || actionButtons.copystyle, H = c?.strip ? c.strip.horizontal : true;
  const r = c?.g.getBoundingClientRect() || { left: 75, bottom: 60 };
  const spot = c?.strip
    ? freeSpot(Math.round(c.strip.x + (H ? 0 : c.strip.span + 15)), Math.round(c.strip.y + (H ? c.strip.span + 15 : 0)), H ? 110 : 50, H ? 50 : 110)
    : freeSpot(Math.round(r.left), Math.round(r.bottom + 15), H ? 110 : 50, H ? 50 : 110);
  return addStrip({ id: MY_STUFF, ...spot, h: H, o: true, b: [], n: 'My Stuff' });
}

// where, in the current arrangement, the top and bottom palettes are (so the panels don't sit on top)
function stripBounds() {
  const H = window.innerHeight, W = window.innerWidth;
  let top = 60, bottom = H - 45;
  // to the right of the vertical palettes against the left side
  const left = Math.max(75, ...S.ui.strips.filter((s) => !s.horizontal && !s.dock && s.x < W / 3).map((s) => s.x + s.span + 15));
  for (const s of S.ui.strips) {
    if (!s.horizontal) continue;
    if (s.y < H / 3) top = Math.max(top, s.y + s.span);
    // a bottom palette that passes over the Info panel's strip
    else if (s.x < left + 232 && s.x + stripLen(s) > left) bottom = Math.min(bottom, s.y - 10);
  }
  return { top, bottom, left, W, H };
}

// Checks the stored arrangement: each button appears only once, and a button that isn't
// in any palette (for example, created in a newer version) goes back to the first.
function loadLayout() {
  const saved = store.get('layout', null);
  if (!saved || !Array.isArray(saved.strips)) return defaultLayout();
  const seen = new Set(), out = [];
  for (const st of saved.strips.slice(0, 30)) {
    if (!st || typeof st.id !== 'string' || !Number.isFinite(st.x) || !Number.isFinite(st.y) || !Array.isArray(st.b)) continue;
    const b = st.b.filter((n) => typeof n === 'string' && Object.hasOwn(buttons, n) && !seen.has(n) && seen.add(n));
    out.push({ id: st.id.slice(0, 40), x: st.x, y: st.y, h: !!st.h, o: st.o !== false, b, d: st.d, n: typeof st.n === 'string' ? st.n : '', c: st.c });
  }
  if (!out.length) return defaultLayout();
  // an arrangement from before "My Stuff": the first palette holding only the person's own buttons
  // (the one Copy style or Copy object made) becomes it, so the new buttons join them
  if (!out.some((st) => st.id === MY_STUFF || st.n === 'My Stuff')) {
    const st = out.find((x) => x.b.length && x.b.every(isMine));
    if (st) Object.assign(st, { id: MY_STUFF, n: st.n || 'My Stuff' });
  }
  // Buttons the stored arrangement doesn't know (created in a newer version): each one goes
  // right after the neighbor it has in the default order (the polyline after the ellipse, for
  // example); with no neighbor in sight, it goes to the first palette.
  const order = Object.keys(buttons);
  order.forEach((n, i) => {
    if (seen.has(n)) return;
    seen.add(n);
    for (let k = i - 1; k >= 0; k--) {
      const st = out.find((s) => s.b.includes(order[k]));
      if (st) { st.b.splice(st.b.indexOf(order[k]) + 1, 0, n); return; }
    }
    out[0].b.unshift(n);
  });
  return out;
}

export function addStrip(st) {
  const s = new Strip(G.menu, { id: st.id, x: st.x ?? 0, y: st.y, horizontal: st.h, open: st.o, dock: st.d, name: st.n, cols: st.c, onChange: saveLayout, onHold: stripMenu });
  for (const name of st.b) s.insert(buttons[name]);
  s.layout();
  S.ui.strips.push(s);
  return s;
}

function applyLayout(list) {
  for (const s of S.ui.strips) s.destroy();
  S.ui.strips = [];
  list.forEach((st, i) => {
    const s = addStrip(st);
    if (st.x === null && i > 0) { s.x = S.ui.strips[i - 1].x + S.ui.strips[i - 1].span + 15; s.place(); }
  });
  for (const s of S.ui.strips) s.clampToView();
}

export function removeStrip(s) {
  s.destroy();
  S.ui.strips = S.ui.strips.filter((x) => x !== s);
}

export function buildPalettes() {
  makeButtons();
  applyLayout(loadLayout());
  const h = panelHomes();
  makeStylePanels(h); // the Styles palette and those that left it (sections dragged out)
  panels.layers = new Panel(G.menu, { id: 'layers', title: 'Levels', width: PW, ...h.layers, build: buildLayersPanel });
  panels.layers.onMoved = () => panels.layers.refresh(); // how many rows fit depends on where the panel is
  // context panel (arrow options): bottom left, out of the way of whoever draws
  panels.info = new Panel(G.menu, { id: 'info', title: 'Info', width: PW, ...h.info, build: buildInfoPanel });
  panels.info.setShown(false);
  awayHooks(panels.info); // the detour to avoid covering the selection isn't saved
  if (focus?.shape) {
    panels.shapes = new Panel(G.menu, { id: 'shapes', title: 'Shapes', width: shapesSize.w, ...h.shapes, build: buildShapesPanel });
    shapesGrip();
    panels.result = new Panel(G.menu, { id: 'result', title: 'Result', width: resultSize.w, ...h.result, build: buildResultPanel });
    resultGrip();
    awayHooks(panels.shapes);
    awayHooks(panels.result);
    loadPaper().catch(() => toast('Could not load the shape tools'));
  }
  // tiling tab: the group, the lattice and the symmetry lines (editor/tiling.js)
  if (tiling) panels.tiling = new Panel(G.menu, { id: 'tiling', title: 'Tiling', width: PW, ...h.tiling, build: tilingPanel });

  layoutPalettes();
  setTool(S.tool);
  setGrid(S.grid);
}

// Initial positions of the panels, according to the palette arrangement (then each person drags to
// wherever they like; the browser remembers):
//  - tall screen: on the right, Stroke at the top and Levels below;
//  - wide but not so tall screen: side by side, so the levels aren't squeezed;
//  - small screen: Stroke starts collapsed and Levels right below.
// If the top palettes reach where the panels sit, they start below them.
export const PW = 212, STYLE_H = 685; // (the open Styles panel, with the color sets and the tilings row, plus a gap)
export function panelHomes() {
  const W = window.innerWidth, H = window.innerHeight;
  const wide = W >= 940;
  const stack = H >= 70 + STYLE_H + 275; // there is height left for about five levels below
  const side = !stack && wide;
  const reach = side ? 2 * PW + 30 : PW + 20;
  const top = Math.max(wide ? 10 : 70, ...S.ui.strips.filter((s) => s.horizontal && s.y < H / 3 && s.x + stripLen(s) > W - reach).map((s) => s.y + s.span + 10));
  const B = stripBounds();
  // phone screen: Info doesn't fit next to the right panels; then Levels also starts
  // collapsed and Info goes right below the two covers
  const narrow = B.left + PW + 10 > W - PW - 10;
  const styleOpen = W >= 600; // open, except on a phone
  // (narrow but tall, like a tablet upright: Levels starts collapsed below the open Styles, not on top of it)
  const under = !stack && !side && styleOpen;
  const h = {
    style: { x: W - PW - 10, y: top, open: styleOpen },
    layers: { x: side ? W - 2 * PW - 20 : W - PW - 10, y: stack || under ? top + STYLE_H : side ? top : top + 35, open: !narrow && !under },
    info: { x: B.left, y: narrow ? top + 80 : Math.max(B.top + 15, B.bottom - 410), open: true },
  };
  if (focus?.shape) {
    const sy = Math.max(140, B.top + 15);
    h.shapes = { x: B.left, y: sy, open: true };
    h.result = { x: B.left + shapesSize.w + 10, y: sy, open: true };
    // the Info panel goes to the side, below the thumbnail, so it doesn't cover the tree
    h.info = { x: B.left + shapesSize.w + 10, y: sy + 215, open: true };
  }
  if (tiling) h.tiling = { x: B.left, y: Math.max(140, B.top + 15), open: true };
  return h;
}

export function layoutPalettes() {
  for (const s of S.ui.strips) { s.layout(); s.fitToView(); }
  for (const p of Object.values(panels)) { p.refresh(); p.fitToView(); }
  spreadTabs(); // tabs that would sit on top of each other in a window of this size
}

// Hold a button and drag: it comes off the palette and follows the finger. Dropped on
// another palette, it goes into it (at the dashed spot); dropped on empty space, it becomes a new palette.
export function liftAction(btn, e, stay = null) {
  const from = btn.strip, wasH = from.horizontal, x0 = e.clientX, y0 = e.clientY;
  const home = from.remove(btn);
  const ghost = el('g', { class: 'nohit' }, G.menu);
  setCursor('grabbing');
  const ring = el('rect', { x: -25, y: -25, width: 50, height: 50, rx: 10, fill: 'none', stroke: 'white', 'stroke-width': 3 }, ghost);
  ghost.appendChild(btn.g);
  btn.g.setAttribute('transform', 'scale(1.15) translate(-25 -25)');
  // highlight pulse, like the prototype's when holding the menu
  animate(500, (k) => setAttrs(ring, { transform: `scale(${1.15 + k})`, 'stroke-opacity': 0.9 * (1 - k) }));
  let target = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX} ${ev.clientY})`);
    target = [...S.ui.strips].reverse().find((s) => s.near(ev.clientX, ev.clientY)) || null;
    for (const s of S.ui.strips) s.setGap(s === target ? s.indexAt(ev.clientX, ev.clientY) : null);
  };
  const settle = () => {
    ghost.remove();
    for (const s of S.ui.strips) s.setGap(null);
  };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      // held and released without dragging (style button): goes back to its place and opens its menu
      if (stay && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 12) { settle(); from.insert(btn, home); return stay(ev); }
      const index = target ? target.indexAt(ev.clientX, ev.clientY) : 0;
      const overPanel = Object.values(panels).some((p) => p.g.contains(document.elementFromPoint(ev.clientX, ev.clientY)));
      settle();
      if (target) target.insert(btn, index);
      else if (overPanel) from.insert(btn, home); // a panel is not a place for it: go back
      else addStrip({ id: 'p' + uid(), x: ev.clientX - (wasH ? 55 : 25), y: ev.clientY - (wasH ? 25 : 55), h: wasH, o: true, b: [btn.name] }).clampToView();
      if (!from.buttons.length && S.ui.strips.length > 1) removeStrip(from); // a palette left empty disappears
      saveLayout();
    },
    cancel() { settle(); from.insert(btn, home); },
  };
}

// ---- palette menu (hold the finger on a cover)

// (S.ui.popup: see the state, up above)

export function closePopup() {
  S.ui.popup?.remove();
  S.ui.popupUnder?.remove();
  S.ui.popup = S.ui.popupUnder = null;
}
// a tap outside the menu but on the Styles popover under it: only the menu closes
export function closeMenuOnly() {
  S.ui.popup?.remove();
  S.ui.popup = S.ui.popupUnder;
  S.ui.popupUnder = null;
}

export function openPopup(x, y, items, RW = 250) {
  // opened from inside a Styles popover (holding a tiling): the popover stays open under the menu
  const under = S.ui.popup?.hasAttribute?.('data-gridpop') && !S.ui.popupUnder ? S.ui.popup : null;
  if (under) S.ui.popupUnder = under;
  else closePopup();
  const RH = 44;
  S.ui.popup = el('g', null, G.top);
  const back = el('rect', { width: RW, height: items.length * RH + 12, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, S.ui.popup);
  ui(back, {});
  const rows = items.map(([text, run], i) => {
    const row = el('g', { transform: `translate(6 ${6 + i * RH})` }, S.ui.popup);
    const bg = el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, row);
    const t = el('text', { x: 14, y: 25, 'font-size': 14, fill: 'var(--ink)', 'pointer-events': 'none' }, row);
    t.textContent = text;
    ui(row, { tap() { closePopup(); run(); } });
    return [bg, t];
  });
  // a row whose text is longer than the menu widens the whole menu (up to the window's width), so nothing is cut
  let widest = 0;
  for (const [, t] of rows) { try { widest = Math.max(widest, t.getComputedTextLength()); } catch { /* not laid out */ } }
  if (widest + 40 > RW) {
    RW = Math.min(Math.ceil(widest + 40), window.innerWidth - 12);
    back.setAttribute('width', RW);
    for (const [bg] of rows) bg.setAttribute('width', RW - 12);
  }
  const px = clamp(x, 6, window.innerWidth - RW - 6), py = clamp(y, 6, window.innerHeight - items.length * RH - 18);
  S.ui.popup.setAttribute('transform', `translate(${px} ${py})`);
}

// looks, starting at (x0, y0), for a place where the new palette doesn't sit on another
export function freeSpot(x0, y0, w, h) {
  const taken = [...S.ui.strips.map((s) => s.back), ...Object.values(panels).map((p) => p.g)].map((n) => n.getBoundingClientRect());
  const free = (x, y) => !taken.some((r) => x < r.right + 10 && x + w > r.left - 10 && y < r.bottom + 10 && y + h > r.top - 10);
  const W = window.innerWidth, H = window.innerHeight;
  for (let y = y0, row = 0; row < 14; row++, y = 10 + ((y - 10 + 65) % Math.max(65, H - h - 60))) {
    for (let x = row ? 10 : x0; x + w < W; x += 65) if (free(x, y)) return { x, y };
  }
  return { x: x0, y: y0 };
}

function stripMenu(s, e) {
  openPopup(e.clientX + 14, e.clientY + 14, [
    ['New palette', () => {
      const [w, h] = s.horizontal ? [110, 50] : [50, 110]; // size of an empty palette
      const spot = freeSpot(s.x + (s.horizontal ? 0 : s.span + 15), s.y + (s.horizontal ? s.span + 15 : 0), w, h);
      addStrip({ id: 'p' + uid(), ...spot, h: s.horizontal, o: true, b: [] }).clampToView();
      saveLayout();
      toast('Palette created: hold a button and drag it here');
    }],
    ['Delete this palette', () => {
      if (S.ui.strips.length <= 1) return toast('At least one palette must remain');
      const other = S.ui.strips.find((x) => x !== s);
      const moved = s.buttons.slice();
      for (const b of moved) { s.remove(b); other.insert(b); } // no button gets lost
      removeStrip(s);
      other.clampToView();
      saveLayout();
      if (moved.length) toast(`Its ${moved.length} buttons moved to another palette`);
    }],
    // name shown on the tab when the palette is tucked into the screen edge
    [s.name ? `Rename the tab (${s.name.length > 12 ? s.name.slice(0, 11) + '…' : s.name})` : 'Name the tab', () => {
      const t = prompt('Name shown on the tab when this palette is kept at a screen edge (empty = the icon of its first button)', s.name);
      if (t === null) return;
      s.setName(t);
      if (!s.dock) toast('Push the palette against a screen edge and wait to make it a tab');
    }],
    ['Restore the default palettes', restoreLayout],
  ]);
}

// back to the default arrangement (palettes and panels); the style buttons stay, in their palette
export function restoreLayout() {
  store.set('layout', null);
  applyLayout(defaultLayout());
  resetStyleGroups();
  const h = panelHomes();
  for (const [id, p] of Object.entries(panels)) { if (h[id]) p.home = h[id]; p.reset(); }
  saveLayout();
  toast('Default palettes restored');
}
