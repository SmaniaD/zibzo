// object-buttons.js — object buttons (Copy object)
// (moved out of app.js; the parts connect through import/export, see app.js)

import { membersOf } from '../boolean.js';
import { pasteZibzo, selectionDoc, selectionObjects } from './clipboard.js';
import { cleanKit, drawingBox, fillLayers, hatchTile, imageOf, isTexture, kitKey, toSVG } from '../shared.js';
import { TEXTURES, TEXTURE_PREVIEW_COLORS, texturePreview } from '../textures.js';
import { button, clamp, el, icon, store, STORE_PREFIX, ui } from '../ui.js';
import { refreshStyles } from './styles-panel.js';
import { $, BLUE, COLORS, G, S, actionButtons, buttons, panels, r2, toWorld, uid } from './state.js';
import { addMyColor, myColors, openColorPicker } from './color-picker.js';
import { normHex, usedColors } from './color-math.js';
import { detach } from './groups.js';
import { buildTree, embeddedFontCSS, fontsReady } from './render.js';
import { clone, exec, isLive, seenImages } from './ops.js';
import { ov, selected, withGroups } from './selection.js';
import { activeLayerOK, fillable, setStyle, setStyles } from './commands.js';
import { toast } from './chips.js';
import { closePopup, liftAction, myStuffStrip, openPopup, removeStrip, saveLayout } from './palettes.js';
import { handOff, refreshCursor, setCursor } from './cursor.js';
import { setPickLock } from './lock-help.js';
import { dragFigure, figureAt, outlineOn, setPickStyle } from './style-buttons.js';
import { kitChanged, registerKit } from './kit.js';
import { onTilingsChanged, tileBringOps, tileCarry } from './tiling.js';

// ---- object buttons
// The "Copy object" button (Modify) keeps a copy of the selection (or of the tapped figure / where it is
// dropped, with its group) in a new button, called "Object", whose drawing is its thumbnail.
// Tapping the button places an identical copy in the middle of the screen; dragging it onto the drawing places the copy
// where it is dropped; holding it opens the menu (place in the middle, replace with the selection, move to another
// palette, remove), and hold and drag moves the button, as with the style and tiling buttons. They stay in this browser: the objects and the thumbnail in localStorage
// (`zibzo.objbtns`), the images they use in IndexedDB (zibzo-objects), by hash. They also travel with the
// open drawing (kit.js), images included, so opening it elsewhere brings them back.
//   def = { id, objs: [objects, with the shapes kept in combined ones], th: thumbnail (PNG), im?: images (without IndexedDB),
//     tiles?: [the tilings the objects use as their pattern, carried like a style button carries its tiling] }
// A button carrying a tiling follows that tiling's motif while it is edited in this drawing (the copy it
// keeps and its thumbnail), and a copy placed in a drawing without that tiling brings it along.

export const objDefs = new Map(); // button name ('obj:<id>') -> def
// (S.ui.pickingObject: see the state, up above)

// the object buttons' images, in IndexedDB (a big image doesn't fit in localStorage)
let objDBp = null;
function objDB() {
  return (objDBp ||= new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('zibzo-objects', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('images');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
}
async function objImages(mode, fn) {
  const db = await objDB();
  return new Promise((ok, fail) => {
    const t = db.transaction('images', mode), out = fn(t.objectStore('images'));
    t.oncomplete = () => ok(out);
    t.onerror = t.onabort = () => fail(t.error);
  });
}
const usedImages = (objs) => [...new Set(objs.filter((o) => o.type === 'image' && typeof o.img === 'string').map((o) => o.img))];

function saveObjects() {
  try { localStorage.setItem(STORE_PREFIX + 'objbtns', JSON.stringify([...objDefs.values()])); } catch { return false; }
  kitChanged();
  return true;
}

// the figure and its group, with the shapes kept in combined ones
function objectsWithMembers(ids) {
  const out = [], seen = new Set();
  const add = (o) => { if (!o || seen.has(o.id)) return; seen.add(o.id); out.push(o); if (isLive(o)) for (const m of membersOf(S.doc, o.id)) add(m); }; // (only combined shapes keep shapes)
  for (const id of ids) add(S.doc.objects[id]);
  return out;
}

// the thumbnail: the objects' drawing in a PNG of up to 96 px (the button shows 40×40)
async function objectThumb(objs, tiles = []) {
  await fontsReady();
  const doc = thumbDoc(objs, tiles), box = drawingBox(doc, 4);
  const k = 96 / Math.max(box.w, box.h);
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (objs.some((o) => o.type === 'image')) await new Promise((r) => setTimeout(r, 250)); // Safari still opening the images
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

// the tilings objects use (and the tilings their motifs use), carried from this drawing; those this
// drawing doesn't have stay as `had` carried them
const TILE_DEPTH = 4;
export function carryTiles(objs, had = []) {
  const out = new Map(), old = new Map((had || []).map((t) => [t.id, t]));
  const visit = (list, depth) => {
    for (const o of list) {
      if (o.hatch !== 'tile' || !o.htl || out.has(o.htl)) continue;
      const t = tileCarry(o.htl) || old.get(o.htl);
      if (!t) continue;
      out.set(o.htl, t);
      if (depth < TILE_DEPTH) visit(t.motif, depth + 1);
    }
  };
  visit(objs, 0);
  return [...out.values()];
}
// the drawing for the thumbnail: the objects, with the carried tilings this drawing doesn't have
function thumbDoc(objs, tiles = []) {
  const doc = selectionDoc(objs, false); // (the button stamps the objects alone: its picture has no outer mask)
  for (const t of tiles) {
    if (doc['t_' + t.id]) continue;
    doc['t_' + t.id] = t.def;
    for (const o of t.motif) doc.objects[o.id] = { ...o, tl: t.id };
  }
  return doc;
}
const goodTiles = (v) => (Array.isArray(v) ? v.filter((t) => t && typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(t.id) && t.def && typeof t.def === 'object' && Array.isArray(t.motif)).slice(0, 20) : []);

// the button's drawing: the thumbnail in a light 40×40 box
function objectPreview(parent, d) {
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  if (d.th) el('image', { href: d.th, x: 8, y: 8, width: 34, height: 34, preserveAspectRatio: 'xMidYMid meet' }, g);
  return g;
}
export function objectLabel(b) {
  b.setLabel(S.labels ? 'Object' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}
const OBJ_TITLE = 'Object: tap to add a copy in the middle of the screen; drag it onto the drawing to put the copy there; hold for options (hold and drag moves the button)';

function addObjectButton(d) {
  const name = 'obj:' + d.id;
  const b = button({
    icon: null,
    title: OBJ_TITLE,
    tap: () => dropObjectCopy(name, null),
    dragOut: (e) => handOff(e, () => objectDropAction(name, e)),
    // hold: the button comes loose (it can go to another palette), like the style and tiling buttons;
    // released in the same place, the menu
    hold: (e) => handOff(e, () => liftAction(b, e, (ev) => objectMenu(name, ev))),
  });
  b.name = name;
  b.preview = objectPreview(b.g, d);
  objDefs.set(name, d);
  buttons[name] = b;
  objectLabel(b);
  return b;
}
function redrawObjectButton(name) {
  const b = buttons[name], d = objDefs.get(name);
  b.preview.remove();
  b.preview = objectPreview(b.g, d);
  objectLabel(b);
}

// An object button carrying a tiling keeps a copy of its motif: when the motif changes in this drawing,
// the copy and the thumbnail follow it
onTilingsChanged(async (ids) => {
  const todo = [];
  for (const [name, d] of objDefs) {
    if (!d.tiles?.some((t) => ids.includes(t.id))) continue;
    const now = carryTiles(d.objs, d.tiles);
    if (JSON.stringify(now) !== JSON.stringify(d.tiles)) todo.push([name, d, now]);
  }
  if (!todo.length) return;
  for (const [name, d, now] of todo) {
    d.tiles = now;
    kitCache.delete(d);
    try { d.th = await objectThumb(d.objs, now); } catch { /* keeps the old picture */ }
    if (buttons[name] && objDefs.get(name) === d) redrawObjectButton(name);
  }
  saveObjects();
});

export function loadObjects() {
  const list = store.get('objbtns', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, 200)) {
    if (!d || typeof d.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(d.id) || !Array.isArray(d.objs) || !d.objs.length) continue;
    const objs = d.objs.filter((o) => o && typeof o === 'object' && typeof o.id === 'string' && typeof o.type === 'string');
    if (!objs.length) continue;
    const tiles = goodTiles(d.tiles);
    addObjectButton({ id: d.id, objs, th: typeof d.th === 'string' && d.th.startsWith('data:image/') ? d.th : '', ...(d.im && typeof d.im === 'object' ? { im: d.im } : {}), ...(tiles.length ? { tiles } : {}) });
  }
}

export function setPickObject(on) {
  S.ui.pickingObject = on;
  if (on && S.ui.pickingStyle) setPickStyle(false);
  if (on && S.ui.pickingLock) setPickLock(false);
  actionButtons.copyobject?.setActive(on);
  refreshCursor();
  if (on) toast('Tap a figure to keep a copy of it in a button (or select objects first)');
}

// a new object button goes into the "My Stuff" palette (palettes.js); from there it can be moved like any other
const objectStrip = () => myStuffStrip();

// stores the objects (and their images) in button `name` (new, if it doesn't exist)
async function storeObject(objs, name = null) {
  if (!objs.length) return;
  const copy = objs.map((o) => detach(clone(o))); // (out of the open group, if any)
  for (const o of copy) delete o.lock; // the copy is born unlocked
  if (JSON.stringify(copy).length > 2e6) return toast('Too big for a button: select fewer objects');
  const tiles = carryTiles(copy);
  let th = '';
  try { th = await objectThumb(copy, tiles); } catch { th = ''; }
  const d = { id: name ? objDefs.get(name).id : uid(), objs: copy, th, ...(tiles.length ? { tiles } : {}) };
  const imgs = usedImages(copy).map((id) => [id, imageOf(S.doc, id) || seenImages.get(id)]).filter(([, im]) => im);
  if (imgs.length) {
    try { await objImages('readwrite', (st) => { for (const [id, im] of imgs) st.put({ d: im.d, w: im.w, h: im.h }, id); }); }
    catch { d.im = Object.fromEntries(imgs.map(([id, im]) => [id, { d: im.d, w: im.w, h: im.h }])); } // without IndexedDB: kept with the button
  }
  const old = name && objDefs.get(name);
  if (old) { objDefs.set(name, d); redrawObjectButton(name); }
  else {
    const strip = objectStrip(), b = addObjectButton(d);
    name = b.name;
    strip.insert(b);
    strip.clampToView();
  }
  if (!saveObjects()) {
    // didn't fit in the browser's storage: undo
    if (old) { objDefs.set(name, old); redrawObjectButton(name); } else removeObject(name, true);
    saveObjects();
    return toast('Not enough room in this browser for this object button');
  }
  saveLayout();
  pruneObjectImages();
  toast(old ? 'Object button replaced' : 'Object kept: tap the new button to add a copy, or drag it onto the drawing');
}

export function copyObjectFrom(ids) {
  setPickObject(false);
  const objs = objectsWithMembers(ids);
  if (!objs.length) return toast('Select objects first, or tap Copy object and then a figure');
  storeObject(objs);
}

// images no button uses anymore leave IndexedDB
function pruneObjectImages() {
  const keep = new Set([...objDefs.values()].flatMap((d) => usedImages(d.objs)));
  objImages('readwrite', (st) => {
    const r = st.getAllKeys();
    r.onsuccess = () => { for (const k of r.result) if (!keep.has(k)) st.delete(k); };
  }).catch(() => {});
}

// the images the objects use, so the copy brings them along (from the button, from IndexedDB or from this drawing)
async function objectImages(d) {
  const out = {}, missing = [];
  for (const id of usedImages(d.objs)) {
    const im = d.im?.[id] || imageOf(S.doc, id) || seenImages.get(id);
    if (im) out[id] = im; else missing.push(id);
  }
  if (missing.length) {
    try {
      await objImages('readonly', (st) => {
        for (const id of missing) { const r = st.get(id); r.onsuccess = () => { if (r.result?.d) out[id] = r.result; }; }
      });
    } catch { /* no IndexedDB */ }
  }
  return out;
}

// places a copy of the button's objects centered at `at` (in the world; null = middle of the screen)
async function dropObjectCopy(name, at) {
  const d = objDefs.get(name);
  if (!d || !activeLayerOK()) return;
  if (S.ui.pickingObject) setPickObject(false);
  const images = await objectImages(d);
  // an object whose image was lost (browser storage cleared) is left out
  const objs = d.objs.filter((o) => o.type !== 'image' || images[o.img]);
  if (objs.length < d.objs.length) toast(objs.length ? 'Some images of this object were lost in this browser' : 'The image of this object was lost in this browser');
  if (!objs.length) return;
  // the tilings this drawing doesn't have yet come along (their settings and their motif)
  const pre = (d.tiles || []).flatMap(tileBringOps);
  if (pre.length) exec(pre);
  pasteZibzo({ objects: objs, images, room: null }, at || toWorld(window.innerWidth / 2, window.innerHeight / 2));
}

// drag the object button onto the drawing: the copy goes where it is dropped
function objectDropAction(name, e) {
  const d = objDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  objectPreview(ghost, d);
  setCursor('copy');
  let at = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 25})`);
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    const overPanel = Object.values(panels).some((p) => p.g.contains(top));
    at = top && (G.menu.contains(top) || G.top.contains(top) || overPanel) ? null : toWorld(ev.clientX, ev.clientY);
  };
  const done = () => ghost.remove();
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (at) dropObjectCopy(name, at);
      else toast('Drop the object on the drawing');
    },
    cancel: done,
  };
}

// "Copy object" on: a tap on a figure stores it (and its group)
export function pickObjectAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const id = figureAt(ev);
      if (!id) return toast('Tap a figure to keep a copy of it in a button');
      copyObjectFrom([...withGroups([id])]);
    },
    cancel() {},
  };
}

// drag "Copy object" onto a figure: it (and its group) becomes a button
export function objectPickDropAction(e) {
  if (S.ui.pickingObject) setPickObject(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('copyobject'));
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
      if (ids) copyObjectFrom(ids);
      else toast('Drop Copy object on a figure to keep a copy of it in a button');
    },
    cancel: done,
  };
}

function objectMenu(name, ev) {
  const items = [['Add a copy in the middle', () => dropObjectCopy(name, null)]];
  if (S.sel.size) items.push(['Replace with the selection', () => storeObject(selectionObjects(), name)]);
  items.push(
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this object button', () => removeObject(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}

function removeObject(name, quiet = false) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  objDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  if (quiet) return;
  saveObjects();
  saveLayout();
  pruneObjectImages();
  toast('Object button removed');
}

export function setGrid(on) {
  S.grid = on;
  store.set('grid', on);
  $('gridRect').setAttribute('visibility', on ? 'visible' : 'hidden');
  actionButtons.grid?.setActive(on);
}

export const label = (parent, x, y, text, attrs) => {
  const t = el('text', { x, y, 'font-size': 11, fill: 'var(--panel-text)', 'pointer-events': 'none', ...attrs }, parent);
  t.textContent = text;
  return t;
};

// width: the bar is quadratic (more precision for thin strokes)
export const swFromT = (t) => Math.round((1 + 59 * t * t) * 2) / 2;
export const tFromSw = (sw) => Math.sqrt(clamp((sw - 1) / 59, 0, 1));

// The color sets the grid can show, one at a time (the switcher above the grid): the fixed colors, the
// colors most used in the drawing, and the person's own saved colors (kept in this browser)
const COLOR_SETS = [['default', 'Default', 'The standard colors'], ['drawing', 'Drawing', 'The colors most used in this drawing'], ['mine', 'Mine', 'Your saved colors (save them in the Color palette, or tap an empty square)']];
let colorSet = store.get('colorSet', 'default');

export function swatchRow(body, y, key, pad, noNone = false) {
  const SZ = 36, GAP = 4, inner = 5 * SZ + 4 * GAP;
  const current = S.style[key], cur = normHex(current) || current;
  // switcher: three large segments (easy to hit with a finger)
  if (!COLOR_SETS.some(([k]) => k === colorSet)) colorSet = 'default';
  const SW = (inner - 2 * 4) / 3;
  COLOR_SETS.forEach(([k, name, tip], i) => {
    const g = el('g', { transform: `translate(${pad + i * (SW + 4)} ${y})` }, body);
    el('title', null, g).textContent = tip;
    const on = k === colorSet;
    el('rect', { width: SW, height: 28, rx: 7, fill: on ? 'url(#gradOn)' : 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 2 : 1 }, g);
    el('text', { x: SW / 2, y: 18.5, 'font-size': 12, 'font-weight': 'bold', fill: on ? 'var(--ink-on)' : '#1b1b1b', 'text-anchor': 'middle', 'pointer-events': 'none' }, g).textContent = name;
    ui(g, { tap() { colorSet = k; store.set('colorSet', k); refreshStyles(); } });
  });
  y += 28 + 8;
  // the eight squares in the middle of the grid come from the chosen set ('' = empty square)
  const first = noNone ? '#868e96' : 'none'; // a color that can't be missing: gray instead of "no color"
  const pool = colorSet === 'drawing' ? usedColors(Object.values(S.doc.objects)) : colorSet === 'mine' ? myColors() : COLORS;
  const middle = pool.filter((c) => c !== first).slice(0, 8);
  while (middle.length < 8) middle.push('');
  const items = [first, ...middle, 'custom'];
  const isCustom = !items.includes(cur);
  items.forEach((c, i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    if (!c) {
      // empty square: in "Mine", a tap saves the current color there
      const mine = colorSet === 'mine' && /^#/.test(cur);
      el('title', null, g).textContent = mine ? 'Empty: tap to save the current color here' : colorSet === 'mine' ? 'Empty' : 'Empty (the drawing has no more colors)';
      el('rect', { width: SZ, height: SZ, rx: 7, fill: 'transparent', stroke: 'var(--tile-edge)', 'stroke-width': 1, 'stroke-dasharray': '4 3' }, g);
      if (mine) {
        el('path', { d: 'M18 12 V24 M12 18 H24', stroke: 'var(--panel-text)', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.6 }, g);
        ui(g, { tap() { addMyColor(cur); refreshStyles(); } });
      }
      return;
    }
    const on = c === 'custom' ? isCustom : c === cur;
    el('title', null, g).textContent = c === 'none' ? 'No color' : c === 'custom' ? 'Pick another color' : c;
    // the color in one piece and the border in another; the "+" tile always shows the rainbow and the
    // "+": it opens the Color palette
    el('rect', { width: SZ, height: SZ, rx: 7, fill: c === 'none' ? 'white' : c === 'custom' ? 'url(#rainbow)' : c }, g);
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'none', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (on) el('rect', { x: 3, y: 3, width: SZ - 6, height: SZ - 6, rx: 5, fill: 'none', stroke: 'white', 'stroke-width': 1.5 }, g);
    if (c === 'none') el('path', { d: `M6 ${SZ - 6} L${SZ - 6} 6`, stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    if (c === 'custom') el('path', { d: 'M18 11 V25 M11 18 H25', stroke: 'white', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    ui(g, {
      tap() {
        if (c !== 'custom') return setStyle(key, c);
        closePopup(); // (from the color grid's popover: the Color palette takes its place)
        openColorPicker(key);
      },
    });
  });
  return y + 2 * (SZ + GAP);
}
// the textures (textures.js): drawn once over the whole shape, in shades of the pattern color
export const TEXTURE_BUTTONS = [
  ['stipple', 'Stippling (more dots where the light and shade is darker)'], ['halftone', 'Halftone (bigger dots where darker)'],
  ['sketch', 'Hand-drawn hatching (more layers where darker)'], ['engrave', 'Engraving (lines that follow the shape, thicker where darker)'],
  ['weave', 'Weave (fabric)'], ['voronoi', 'Voronoi cells (stone, foam, dry mud)'], ['crackle', 'Craquelure (cracked paint)'], ['wood', 'Wood grain'],
  ['marble', 'Marble veins'], ['orange', 'Orange peel'], ['leather', 'Leather'], ['skin', 'Skin'], ['bark', 'Tree bark'], ['coral', 'Brain coral'], ['lichen', 'Lichen on stone'],
];
export function textureRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  TEXTURE_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    const on = kind === S.style.hatch;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    hatchFace(g, kind, SZ);
    ui(g, { tap: () => setTexture(kind) });
  });
  return y + Math.ceil(TEXTURE_BUTTONS.length / 5) * (SZ + GAP);
}
// a texture: its suggested colors when the pattern had none yet (or was the plain default), and a grain that suits it
function setTexture(kind) {
  const pairs = [], st = S.style, sug = TEXTURE_PREVIEW_COLORS[kind];
  if (!isTexture(st.hatch)) {
    // (the shape's own background is kept; only an empty one gets the texture's suggested color)
    if (sug && st.fill === 'none') pairs.push(['fill', sug[0]]);
    if (sug && st.hatch === 'solid') pairs.push(['hcol', sug[1]]);
    else if (st.hcol === 'none') pairs.push(['hcol', st.stroke === 'none' ? '#1e1e1e' : st.stroke]);
  }
  if (st.hatch === 'solid') fillTarget = 'hcol';
  setStyles([...pairs, ['hatch', kind]]); // one undo step
}


export const HATCH_BUTTONS = [
  ['solid', 'No pattern'], ['diag1', 'Hatch /'], ['diag2', 'Hatch \\'], ['horiz', 'Horizontal hatch'], ['vert', 'Vertical hatch'],
  ['cross', 'Cross hatch'], ['grid', 'Grid'], ['checker', 'Checkerboard'], ['dots', 'Dots'], ['zig', 'Zigzag'],
];

export const HGAP = [3, 1000]; // smallest and largest spacing on the bar
// the spacing bar is logarithmic: fine steps for thin hatching, and room for wide stripes
export const gapFromT = (t) => Math.round(HGAP[0] * (HGAP[1] / HGAP[0]) ** clamp(t, 0, 1));
export const tFromGap = (g) => clamp(Math.log(Math.max(g, HGAP[0]) / HGAP[0]) / Math.log(HGAP[1] / HGAP[0]), 0, 1);
// width bar: up to 60 px, or (the pattern's lines) up to the spacing when that is larger
export const swFromTk = (t, max = 60) => (max <= 60 ? swFromT(t) : Math.round((1 + (max - 1) * t * t) * 2) / 2);
export const tFromSwk = (sw, max = 60) => (max <= 60 ? tFromSw(sw) : Math.sqrt(clamp((sw - 1) / (max - 1), 0, 1)));

function setHatch(kind) {
  // a pattern without color wouldn't show: use the stroke color
  if (kind !== 'solid' && S.style.hcol === 'none') S.style.hcol = S.style.stroke === 'none' ? '#1e1e1e' : S.style.stroke;
  if (kind !== 'solid' && S.style.hatch === 'solid') fillTarget = 'hcol'; // the next color chosen paints the pattern
  setStyle('hatch', kind);
}

// Background type: solid color or gradient (linear, radial)
export const GRAD_BUTTONS = [['none', 'Solid color'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']];
// which color the fill color grid is changing: 'fill' (background or gradient start) or
// 'fill2' (gradient end) or 'hcol' (pattern)
export let fillTarget = 'stroke';

function setGrad(kind) {
  // a gradient without a start color wouldn't show: use the stroke color
  const pairs = [];
  if (kind !== 'none' && S.style.fill === 'none') pairs.push(['fill', S.style.stroke === 'none' || S.style.stroke === S.style.fill2 ? '#1971c2' : S.style.stroke]);
  if (kind !== 'none' && S.style.grad === 'none') fillTarget = 'fill2';
  if (kind !== S.style.grad) S.style.gpts = [];
  setStyles([...pairs, ['grad', kind]]); // one undo step
}

// Swaps the gradient colors (start <-> end) in the style and in the selected objects
export function invertGrad() {
  const st = S.style;
  if (st.fill !== 'none' && st.fill2 !== 'none') [st.fill, st.fill2] = [st.fill2, st.fill];
  store.set('style', st);
  const ops = [];
  for (const o of selected()) {
    if (!fillable(o)) continue;
    const fl = fillLayers(o);
    if (fl.grad) ops.push({ k: 'set', id: o.id, p: { fill: fl.c2, fill2: fl.base } });
  }
  if (ops.length) exec(ops);
  refreshStyles();
}

export function gradRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  GRAD_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + i * (SZ + GAP)} ${y})` }, body);
    const on = kind === S.style.grad;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    let fill = '#1b1b1b';
    if (kind !== 'none') {
      const id = 'ui-g-' + kind, grad = el(kind === 'linear' ? 'linearGradient' : 'radialGradient', { id }, g);
      el('stop', { offset: 0, 'stop-color': '#1b1b1b' }, grad);
      el('stop', { offset: 1, 'stop-color': '#e9ecef' }, grad);
      fill = `url(#${id})`;
    }
    el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
    ui(g, { tap: () => setGrad(kind) });
  });
  return y + SZ + GAP;
}

// Tabs of the fill color grid (only when there is more than one color to choose)
// Tabs of the Colors section: which color the grid changes. The stroke always; with a fill, the background (or, with a
// gradient, the start and end, with the swap button between them) and the pattern, if any.
export function colorTargets(body, y, pad, inner, withFill) {
  const st = S.style, grad = withFill && st.grad !== 'none', pat = withFill && st.hatch !== 'solid';
  const list = [['stroke', 'Stroke'], ...(withFill ? [['fill', grad ? 'Start' : 'Background']] : []), ...(grad ? [['fill2', 'End']] : []), ...(pat ? [['hcol', 'Pattern']] : [])];
  if (!list.some(([k]) => k === fillTarget)) fillTarget = 'stroke';
  if (list.length < 2) return y;
  // two tabs per row (the names don't fit in three); with a gradient, the second row is start, swap
  // and end, near the two colors, and the pattern goes next to the stroke
  const GAP = 4, INV = 26;
  const find = (k) => list.find((it) => it[0] === k);
  const rows = grad ? [[find('stroke'), ...(pat ? [find('hcol')] : [])], [find('fill'), find('fill2')]] : [list.slice(0, 2), ...(list.length > 2 ? [list.slice(2)] : [])];
  const tab = ([key, text], x, ty, w) => {
    const on = key === fillTarget, c = st[key];
    const g = el('g', { transform: `translate(${r2(x)} ${ty})` }, body);
    el('title', null, g).textContent = key === 'stroke' ? 'Stroke color (lines, outlines, pen, plain text)' : key === 'fill' ? (grad ? 'Gradient start color' : 'Fill background color') : key === 'fill2' ? 'Gradient end color' : 'Pattern color';
    el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
    el('rect', { x: 6, y: 7, width: 12, height: 12, rx: 3, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1 }, g);
    if (c === 'none') el('path', { d: 'M7 18L17 8', stroke: '#e03131', 'stroke-width': 1.5 }, g);
    el('text', { x: 23, y: 17.5, 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
    ui(g, { tap: () => { fillTarget = key; refreshStyles(); } });
  };
  rows.forEach((row, r) => {
    const ty = y + r * (26 + GAP);
    if (grad && r === 1) {
      const w = (inner - INV - 2 * GAP) / 2;
      tab(row[0], pad, ty, w);
      const g = el('g', { transform: `translate(${r2(pad + w + GAP)} ${ty})` }, body);
      el('title', null, g).textContent = 'Swap the gradient colors (start <-> end)';
      el('rect', { width: INV, height: 26, rx: 6, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
      // two arrows in opposite directions
      el('path', { d: 'M5 10H19M15 6L19 10L15 14M19 17H5M9 13L5 17L9 21', fill: 'none', stroke: '#1b1b1b', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
      ui(g, { tap: invertGrad });
      tab(row[1], pad + w + INV + 2 * GAP, ty, w);
    } else {
      const w = (inner - GAP * (row.length - 1)) / row.length;
      row.forEach((it, i) => tab(it, pad + i * (w + GAP), ty, w));
    }
  });
  return y + rows.length * (26 + GAP) + 4;
}

// the drawing inside a pattern button (also used by the Fill section's "current pattern" button)
export function hatchFace(g, kind, SZ = 36) {
  if (kind === 'solid') el('path', { d: `M8 ${SZ - 8} L${SZ - 8} 8`, stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g); // no pattern
  else if (isTexture(kind)) {
    // a texture: drawn once over the button's square (in its own colors)
    const id = 'ui-h-' + kind, t = texturePreview(kind, SZ - 10);
    buildTree(t.tree, el('pattern', { id, patternUnits: 'userSpaceOnUse', width: t.side, height: t.side, patternTransform: `translate(${5 + t.x} ${5 + t.y})` }, g));
    el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill: (TEXTURE_PREVIEW_COLORS[kind] || ['#ffffff'])[0], stroke: 'none' }, g);
    el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill: `url(#${id})`, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
  } else {
    const id = 'ui-h-' + kind;
    buildTree(hatchTile(kind, 8, '#1b1b1b'), el('pattern', { id, patternUnits: 'userSpaceOnUse', width: 8, height: 8 }, g));
    el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill: `url(#${id})`, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
  }
}
export function hatchRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  HATCH_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    const on = kind === S.style.hatch;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    hatchFace(g, kind, SZ);
    ui(g, { tap: () => setHatch(kind) });
  });
  return y + 2 * (SZ + GAP);
}

// ---- the object buttons in the drawing's kit (kit.js): same objects, same key
const kitCache = new WeakMap(); // def -> [key, value] (a def is replaced when its objects change; its carried tilings changing drop it from here)
registerKit({
  prefix: 'ob',
  list: () => [...objDefs].map(([name, d]) => {
    if (!kitCache.has(d)) {
      const v = cleanKit('ob', { objs: d.objs, th: d.th, ...(d.tiles ? { tiles: d.tiles } : {}) });
      kitCache.set(d, [v && kitKey('ob', v), v]);
    }
    return [...kitCache.get(d), name];
  }),
  // an object button that came with a drawing (its images come from that drawing)
  add(v, doc) {
    if (objDefs.size >= 200) return false;
    const tiles = goodTiles(v.tiles);
    const d = { id: uid(), objs: clone(v.objs), th: v.th || '', ...(tiles.length ? { tiles: clone(tiles) } : {}) };
    const imgs = usedImages(d.objs).map((id) => [id, imageOf(doc, id) || imageOf(S.doc, id) || seenImages.get(id)]).filter(([, im]) => im);
    for (const [id, im] of imgs) seenImages.set(id, im);
    const strip = objectStrip(), b = addObjectButton(d);
    strip.insert(b);
    strip.clampToView();
    if (!saveObjects()) {
      removeObject(b.name, true);
      saveObjects();
      toast('Not enough room in this browser for the object buttons of this drawing');
      return false;
    }
    saveLayout();
    if (imgs.length) {
      objImages('readwrite', (st) => { for (const [id, im] of imgs) st.put({ d: im.d, w: im.w, h: im.h }, id); })
        .catch(() => { d.im = Object.fromEntries(imgs.map(([id, im]) => [id, { d: im.d, w: im.w, h: im.h }])); saveObjects(); });
    }
    // no thumbnail in the file: draw one here
    if (!d.th) objectThumb(d.objs, d.tiles).then((th) => { d.th = th; if (buttons[b.name]) { redrawObjectButton(b.name); saveObjects(); } }).catch(() => {});
    return true;
  },
  remove(name) {
    removeObject(name, true);
    saveObjects();
    saveLayout();
    pruneObjectImages();
  },
  // the images the button uses, to go into the drawing with it
  images: (v) => objectImages({ objs: v.objs, im: Object.assign({}, ...[...objDefs.values()].map((d) => d.im || {})) }),
});
