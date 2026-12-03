// tile-buttons.js — tiling buttons (in the "My Stuff" palette)
// A tiling's button is a shortcut to that tiling, never a copy of it: its picture is the tiling itself, and
// "Edit its motif" opens that same tiling's tab, so editing through the button edits the drawing's tiling
// (and every shape using it). Tapping the button puts the tiling as the pattern of the selected shapes;
// dragging it onto a figure puts it on that figure (and its group); holding it opens the menu, and hold and
// drag moves it to another palette, as with the other buttons.
// Every new tiling gets one by itself (newTiling); a tiling without one (removed, or from an older drawing)
// gets it from its menu (hold its thumbnail in Styles > Fill > Tilings: "Make a button (My Stuff)") or
// from "Button" in the window with all the tilings. One button per tiling.
// The buttons stay in this browser (localStorage `zibzo.tilebtns`) with a copy of the tiling (settings
// and motif, refreshed while it is edited here), only so that the button still works in another drawing:
// applied there, it brings the tiling along (same id), and from then on refers to that drawing's tiling.
// In the drawing's kit (kit.js) a tiling button is only { id }: the drawing already holds the tiling.
//   def = { id: the tiling's id, tile: { id, def, motif } | null }

import { button, el, store } from '../ui.js';
import { cleanKit, kitKey, tileMotif } from '../shared.js';
import { BLUE, G, S, buttons } from './state.js';
import { exec } from './ops.js';
import { ov, selectionChanged, withGroups } from './selection.js';
import { layerOf, usable } from './render.js';
import { toast } from './chips.js';
import { applyTiling, onTilingsChanged, openTileTab, tileBringOps, tileCarry, tileCarryDoc, tileOps, tileThumb, touchTiling } from './tiling.js';
import { liftAction, myStuffStrip, openPopup, removeStrip, saveLayout } from './palettes.js';
import { handOff, setCursor } from './cursor.js';
import { dragFigure, outlineOn } from './style-buttons.js';
import { kitChanged, registerKit } from './kit.js';

export const tileBtnDefs = new Map(); // button name ('tile:<tiling id>') -> def
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MAX = 200;
const saveTileButtons = () => { store.set('tilebtns', [...tileBtnDefs.values()]); kitChanged(); };

// the tiling as the drawing `doc` has it (settings and motif), or null
const carryFrom = (doc, id) => (doc?.['t_' + id] ? { id, def: { ...doc['t_' + id] }, motif: tileMotif(doc, id, true).map((o) => JSON.parse(JSON.stringify(o))) } : null);
// the button's tiling for applying it: this drawing's, if it has it; otherwise the copy the button keeps
const here = (d) => !!S.doc['t_' + d.id];

// the picture: the tiling in a light 40×40 box (this drawing's tiling; the kept copy when it isn't here)
function tilePreview(parent, d) {
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  const box = el('g', { transform: 'translate(8 8)' }, g);
  if (here(d)) tileThumb(box, d.id, 34, 34);
  else if (d.tile) tileThumb(box, d.id, 34, 34, tileCarryDoc(d.tile));
  return g;
}
export function tileLabel(b) {
  b.setLabel(S.labels ? 'Tiling' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}
const TITLE = 'Tiling: tap to use it as the pattern of the selected shapes, drag it onto a figure, hold for options (edit its motif: the same tiling, not a copy)';

function addTileButton(d) {
  const name = 'tile:' + d.id;
  const b = button({
    icon: null,
    title: TITLE,
    tap: () => tapTile(name),
    dragOut: (e) => handOff(e, () => tileDropAction(name, e)),
    // hold: the button comes loose (it can go to another palette); released in the same place, the menu
    hold: (e) => handOff(e, () => liftAction(b, e, (ev) => tileBtnMenu(name, ev))),
  });
  b.name = name;
  b.preview = tilePreview(b.g, d);
  tileBtnDefs.set(name, d);
  buttons[name] = b;
  tileLabel(b);
  return b;
}
function redrawTileButton(name) {
  const b = buttons[name], d = tileBtnDefs.get(name);
  if (!b || !d) return;
  b.preview.remove();
  b.preview = tilePreview(b.g, d);
  tileLabel(b);
}

// the buttons kept in this browser (checked: storage can hold anything)
export function loadTileButtons() {
  const list = store.get('tilebtns', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, MAX)) {
    if (!d || typeof d.id !== 'string' || !ID_RE.test(d.id) || buttons['tile:' + d.id]) continue;
    const t = d.tile;
    const tile = t && typeof t === 'object' && t.id === d.id && t.def && typeof t.def === 'object' && Array.isArray(t.motif) ? t : null;
    addTileButton({ id: d.id, tile });
  }
}

// A button for tiling `id` of this drawing, in "My Stuff" (one per tiling: a second request shows the first).
// `quiet`: made by itself for a new tiling (newTiling), with no message.
export function makeTileButton(id, quiet = false) {
  const name = 'tile:' + id;
  if (buttons[name]) return quiet ? undefined : toast('This tiling already has a button (in My Stuff, unless you moved it)');
  if (!S.doc['t_' + id]) return quiet ? undefined : toast('This tiling is not in this drawing');
  if (tileBtnDefs.size >= MAX) return quiet ? undefined : toast('Too many tiling buttons: remove some first');
  const strip = myStuffStrip(), b = addTileButton({ id, tile: tileCarry(id) });
  strip.insert(b);
  strip.clampToView();
  saveTileButtons();
  saveLayout();
  if (!quiet) toast('Tiling button in My Stuff: tap it to use the tiling on the selection, or drag it onto a figure');
}

// tap: the tiling becomes the pattern of the selected shapes (and of the next ones drawn), one undo step
function tapTile(name) {
  const d = tileBtnDefs.get(name);
  if (!d) return;
  if (!here(d) && !d.tile) return toast('This tiling is not in this drawing');
  applyTiling(d.id, here(d) ? [] : tileBringOps(d.tile));
  if (!S.sel.size) toast('Tiling chosen for the next shapes: select shapes first to give it to them');
}

// puts the tiling on objects `ids` (the figure it was dropped on and its group), one undo step
function applyTileTo(name, ids) {
  const d = tileBtnDefs.get(name);
  if (!d) return false;
  if (!here(d) && !d.tile) { toast('This tiling is not in this drawing'); return false; }
  const objs = ids.map((i) => S.doc.objects[i]).filter((o) => o && !o.lock && usable(layerOf(o.layer)));
  const ops = tileOps(d.id, objs.filter((o) => !(o.hatch === 'tile' && o.htl === d.id)), here(d) ? undefined : d.tile.def);
  if (!ops.length) { toast(objs.length ? 'Nothing to change: it already has this tiling, or it takes no pattern' : 'Nothing to change'); return false; }
  exec([...(here(d) ? [] : tileBringOps(d.tile)), ...ops]);
  touchTiling(d.id);
  if (ids.some((i) => S.sel.has(i))) selectionChanged(); // the Styles panel shows the new pattern
  return true;
}

// drag the button onto a figure: it (and its group) gets the tiling
function tileDropAction(name, e) {
  const d = tileBtnDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  tilePreview(ghost, d);
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let ids = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    const id = dragFigure(ev);
    ids = id && S.doc.objects[id] ? [...withGroups([id])] : null;
    outlineOn(hi, ids ? ids.map((i) => S.doc.objects[i]).filter(Boolean) : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (ids) applyTileTo(name, ids);
      else toast('Drop the tiling on a figure');
    },
    cancel: done,
  };
}

// menu (hold the button and release without dragging)
function tileBtnMenu(name, ev) {
  const d = tileBtnDefs.get(name);
  if (!d) return;
  const items = [];
  if (S.sel.size) items.push(['Use it on the selection', () => tapTile(name)]);
  items.push(
    ['Edit its motif', () => editTile(name)],
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this button', () => removeTileButton(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}
// the tiling's own tab (the one the Fill row opens): the same tiling, edited in place. A tiling this
// drawing doesn't have comes in first.
function editTile(name) {
  const d = tileBtnDefs.get(name);
  if (!d) return;
  if (!here(d)) {
    if (!d.tile) return toast('This tiling is not in this drawing');
    exec(tileBringOps(d.tile));
  }
  openTileTab(d.id);
}

function removeTileButton(name, quiet = false) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  tileBtnDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveTileButtons();
  saveLayout();
  if (!quiet) toast('Tiling button removed (the tiling stays in the drawing)');
}

// The tiling changed here (its motif, its settings): the picture and the kept copy follow it
onTilingsChanged((ids) => {
  let changed = false;
  for (const [name, d] of tileBtnDefs) {
    if (!ids.includes(d.id)) continue;
    if (here(d)) {
      const now = tileCarry(d.id);
      if (JSON.stringify(now) !== JSON.stringify(d.tile)) { d.tile = now; changed = true; }
    }
    redrawTileButton(name);
  }
  if (changed) saveTileButtons();
});

// the tiling buttons in the drawing's kit (kit.js): only the reference { id }
registerKit({
  prefix: 'tb',
  list: () => [...tileBtnDefs].map(([name, d]) => {
    const v = cleanKit('tb', { id: d.id });
    return [v && kitKey('tb', v), v, name];
  }),
  // a tiling button that came with a drawing (the drawing has the tiling)
  add(v, doc) {
    if (tileBtnDefs.size >= MAX || buttons['tile:' + v.id]) return false;
    const tile = carryFrom(doc, v.id) || carryFrom(S.doc, v.id);
    if (!tile) return false; // a reference to a tiling that drawing doesn't have
    const strip = myStuffStrip(), b = addTileButton({ id: v.id, tile });
    strip.insert(b);
    strip.clampToView();
    saveTileButtons();
    saveLayout();
    return true;
  },
  remove: (name) => removeTileButton(name, true),
  // the drawing arrived: the pictures show its tilings (and the kept copies follow them)
  adopt() {
    let changed = false;
    for (const [name, d] of tileBtnDefs) {
      if (here(d)) {
        const now = tileCarry(d.id);
        if (JSON.stringify(now) !== JSON.stringify(d.tile)) { d.tile = now; changed = true; }
      }
      redrawTileButton(name);
    }
    if (changed) store.set('tilebtns', [...tileBtnDefs.values()]);
  },
});
