// lock-help.js — locking objects, button names and help
// (moved out of app.js; the parts connect through import/export, see app.js)

import { aabb } from '../shared.js';
import { el, icon, store } from '../ui.js';
import { BLUE, G, S, actionButtons, buttons, focus, toWorld } from './state.js';
import { unitOf } from './groups.js';
import { inFocus, layerOf, usable } from './render.js';
import { exec } from './ops.js';
import { ov, select, selected } from './selection.js';
import { objectUnder } from './actions.js';
import { toast } from './chips.js';
import { closePopup } from './palettes.js';
import { APP_VERSION_LABEL } from '../version.js';
import { CURSORS, refreshCursor, setCursor, setTool } from './cursor.js';
import { dragFigure, figureAt, outlineOn, setPickStyle, styleDefs, styleLabel } from './style-buttons.js';
import { objDefs, objectLabel, setPickObject } from './object-buttons.js';
import { tileBtnDefs, tileLabel } from './tile-buttons.js';

// ------------------------------------------------------- travar objetos
// Locked (`lock`), the object stays in the drawing and in the exports, but it can't be
// selected, moved or erased with the eraser: the tap goes straight through to what is underneath
// (good for a background or an outline you draw over). The padlock button locks the
// selection; with nothing selected, it waits for a tap on an object (locks it, or unlocks if it was already
// locked). Ctrl+Shift+L with nothing selected and "Unlock all" in the right-click menu unlock
// everything in view and select what was unlocked.

// the padlock button on the palette
export function lockButton() {
  if (S.sel.size) return lockSelection();
  setPickLock(!S.ui.pickingLock);
}

export function setPickLock(on) {
  S.ui.pickingLock = on;
  if (on && S.ui.pickingStyle) setPickStyle(false);
  if (on && S.ui.pickingObject) setPickObject(false);
  actionButtons.lockobj?.setActive(on);
  if (!on) lockHover(null);
  refreshCursor();
  if (on) toast('Tap an object to lock it, or a locked one to unlock it');
}

// the object a tap with the waiting padlock will lock or unlock (the same as pickLockAction)
const lockTargetAt = (ev) => figureAt(ev) || lockedAt(ev);

// with the padlock waiting, the pointer passing over the drawing: outlines the object (and its group) that
// the tap will hit, blue if it will lock, orange if it will unlock. Returns 'lock', 'unlock' or
// null (nothing underneath), so the cursor shows the closed or open padlock. ev null = clear the outline.
let lockHi = null;
export function lockHover(ev) {
  const o = ev ? S.doc.objects[lockTargetAt(ev)] : null;
  if (!o) { lockHi?.setAttribute('visibility', 'hidden'); return null; }
  if (!lockHi || !lockHi.isConnected) lockHi = el('polygon', { class: 'nohit', fill: 'rgba(6,103,194,0.08)', 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  lockHi.setAttribute('stroke', o.lock ? '#e8590c' : BLUE);
  outlineOn(lockHi, lockMates(o));
  return o.lock ? 'unlock' : 'lock';
}

// the tap on the drawing with the padlock waiting: locks or unlocks the tapped object (and its group)
export function pickLockAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const id = figureAt(ev) || lockedAt(ev);
      if (!id) return toast('Tap an object to lock it, or a locked one to unlock it');
      setPickLock(false);
      toggleLock(S.doc.objects[id]);
    },
    cancel() {},
  };
}

function toggleLock(o) {
  const unlock = !!o.lock, mates = lockMates(o);
  exec(mates.map((m) => ({ k: 'set', id: m.id, p: { lock: !unlock } })));
  setTool('select');
  select(mates.map((m) => m.id));
  toast(unlock ? 'Unlocked' : 'Locked: it can be selected but not changed');
}

// is any locked object in view? (for the right-click menu)
export const anyLocked = () => Object.values(S.doc.objects).some((o) => o.lock && inFocus(o) && usable(layerOf(o.layer)));

export function lockSelection() {
  const objs = selected();
  if (objs.length && objs.every((o) => o.lock)) {
    exec(objs.map((o) => ({ k: 'set', id: o.id, p: { lock: false } })));
    select(objs.map((o) => o.id));
    return toast(objs.length === 1 ? 'Unlocked' : `${objs.length} objects unlocked`);
  }
  if (objs.length) {
    exec(objs.map((o) => ({ k: 'set', id: o.id, p: { lock: true } })));
    select(objs.map((o) => o.id));
    return toast(`${objs.length === 1 ? 'Locked' : objs.length + ' objects locked'}: it can be selected but not changed; tap the padlock to unlock`);
  }
  const locked = Object.values(S.doc.objects).filter((o) => o.lock && inFocus(o) && usable(layerOf(o.layer)));
  if (!locked.length) return toast('Nothing is locked. Select objects and tap the padlock to lock them');
  exec(locked.map((o) => ({ k: 'set', id: o.id, p: { lock: false } })));
  setTool('select');
  select(locked.map((o) => o.id));
  toast(locked.length === 1 ? '1 object unlocked' : `${locked.length} objects unlocked`);
}

// the whole group locks and unlocks together
function lockMates(o) {
  const k = unitOf(o);
  if (!k) return [o];
  return Object.values(S.doc.objects).filter((m) => unitOf(m) === k && inFocus(m) && usable(layerOf(m.layer)));
}

// the locked object under the pointer (taps go through locked ones, so it goes by box: the smallest containing the point)
function lockedAt(ev) {
  const p = toWorld(ev.clientX, ev.clientY);
  let best = null, area = Infinity;
  for (const o of Object.values(S.doc.objects)) {
    if (!o.lock || !inFocus(o) || !usable(layerOf(o.layer))) continue;
    const b = aabb(o), a = b.w * b.h;
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && a < area) { best = o.id; area = a; }
  }
  return best;
}

// figureAt skips locked ones; here any object under the pointer counts (outside the palettes)
function objectUnderDrag(ev) {
  const top = document.elementFromPoint(ev.clientX, ev.clientY);
  if (top && (G.menu.contains(top) || G.top.contains(top))) return null;
  const id = objectUnder(ev);
  return id && S.doc.objects[id]?.lock ? id : null;
}

// drag the padlock from the palette onto an object: dropped on an unlocked one, locks; on a locked one, unlocks
export function lockDropAction(e) {
  if (S.ui.pickingLock) setPickLock(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('lockobj'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let id = null, unlock = false;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    id = dragFigure(ev) || objectUnderDrag(ev);
    unlock = !!(id && S.doc.objects[id]?.lock);
    if (!id) {
      const top = document.elementFromPoint(ev.clientX, ev.clientY);
      if (!(top && (G.menu.contains(top) || G.top.contains(top)))) { id = lockedAt(ev); unlock = !!id; }
    }
    // lock: dashed blue outline; unlock: orange
    hi.setAttribute('stroke', unlock ? '#e8590c' : BLUE);
    setCursor(!id ? 'copy' : unlock ? CURSORS.unlockAct : CURSORS.lockAct); // the cursor says what dropping here does
    outlineOn(hi, id && S.doc.objects[id] ? lockMates(S.doc.objects[id]) : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      const o = id && S.doc.objects[id];
      if (!o) return toast('Drop the padlock on an object to lock it, or on a locked one to unlock it');
      toggleLock(o);
    },
    cancel: done,
  };
}

// ------------------------------------------------- button names and help
// Short name of each button, shown below the icon (option in the theme menu and in help).
const SHORT = {
  select: 'Select', pan: 'Pan', pen: 'Pen', eraser: 'Eraser', line: 'Line', arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Ellipse',
  polygon: 'Polygon', star: 'Star', polyline: 'Polyline', bezier: 'Curve', text: 'Text', tex: 'Formula', image: 'Image',
  undo: 'Undo', redo: 'Redo', duplicate: 'Duplicate', copystyle: 'Copy style', copyobject: 'Copy object', group: 'Group', ungroup: 'Ungroup',
  flipH: 'Flip H', flipV: 'Flip V', unite: 'Unite', intersect: 'Intersect', subtract: 'Subtract', trash: 'Delete',
  front: 'To front', back: 'To back', lockobj: 'Lock', isolate: 'Open alone', lens: 'Lens', mask: 'Mask', tiling: 'Tiling', fit: 'Fit', grid: 'Grid', background: 'Background',
  snap: 'Snap', align: 'Guides', draft: 'Draft', finger: 'Finger', theme: 'Theme', library: 'Library', import: 'Open', github: 'Cloud',
  export: 'Export', help: 'Help',
};

export function setLabels(on) {
  S.labels = !!on;
  store.set('btnNames', S.labels);
  for (const [name, b] of Object.entries(buttons)) {
    if (styleDefs.has(name)) styleLabel(b); // buttons created with Copy style
    else if (objDefs.has(name)) objectLabel(b); // and with Copy object
    else if (tileBtnDefs.has(name)) tileLabel(b); // and tiling buttons
    else b.setLabel?.(S.labels ? SHORT[name] || '' : '');
  }
  const box = document.getElementById('helpLabels');
  if (box) box.checked = S.labels;
}

const HELP_KEYS = [
  ['V H P E', 'Select, pan, pen, eraser'],
  ['L A R O', 'Line, arrow, rectangle, ellipse'],
  ['G S Y B', 'Polygon, star, polyline, Bézier curve'],
  ['T M', 'Text, LaTeX formula'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo (also Ctrl+Y)'],
  ['Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+D', 'Copy / cut / paste / duplicate (also with other programs: images, SVG, PDF, text)'],
  ['Right-click (tablet: hold the finger still)', 'Menu: cut, copy, paste, duplicate, delete, order, group, lock, copy style, copy object, save selection as PDF'],
  ['Ctrl+V with an image copied', 'Paste the image (a screenshot, or an image or PNG/JPG/PDF file copied in another program)'],
  ['Ctrl+A', 'Select everything on the levels you can edit'],
  ['Ctrl+G / Ctrl+Shift+G', 'Group / ungroup (groups can hold groups; ungroup undoes one level at a time)'],
  ['Double-click a selected group', 'Select the group (or object) one level inside it; again to go deeper'],
  ['Ctrl+Shift+L', 'Lock the selection (with nothing selected: unlock all)'],
  ['Delete, Backspace', 'Delete the selection'],
  ['Arrow keys', 'Move the selection 1 px (Shift: 10 px; with snap on: one grid square)'],
  ['[ / ]', 'Send back / bring to front'],
  ['Page Up / Page Down', 'Move the selection one level forward / back'],
  ['Shift+H / Shift+V', 'Flip horizontally / vertically'],
  ['Shift+U / Shift+I / Shift+S', 'Unite / intersect / subtract shapes'],
  ['+ / − / 0', 'Zoom in / out / fit the drawing'],
  ['Space + drag', 'Pan the canvas'],
  ['Esc', 'Deselect, cancel'],
  ['Enter', 'Finish a curve or polyline'],
  ['Ctrl+B / Ctrl+I', 'Bold / italic while typing a text'],
  ['Tab', 'Next number field in the Info panel'],
  ['?', 'This help'],
];
const HELP_GESTURES = [
  ['Mouse pointer', 'Its shape shows what a click will do: pen, eraser, a cross for shapes and lines, an I-beam for text, a hand to pan (also while holding Space), arrows on the handles, a closed padlock over a locked object (while dragging the padlock button, or after tapping it with nothing selected: closed = it will lock, open = it will unlock, and the object that will be hit is outlined), the eyedropper while copying a style. Only with a mouse, trackpad or a hovering pen'],
  ['Two fingers', 'Pinch to zoom and drag to pan (tablet)'],
  ['Pen and finger', 'With a pen, the finger only pans; the Finger button changes that'],
  ['Double tap', 'On a text or formula: edit it. On a curve, polyline or pen stroke: edit its points'],
  ['Pen tips', 'Styles > Pen: round pen, fountain pen (with nib angle), brush (tapers; thicker with more pen pressure), marker, pencil, highlighter (wide, see-through, behind the other objects); Smoothing: faithful to the hand or smoother with fewer points'],
  ['Hold still at the end of a pen stroke', 'A line, circle, ellipse, rectangle or triangle drawn by hand becomes the perfect, editable shape; move on to keep the stroke (switch it off in Styles > Pen)'],
  ['Drag a shape button', 'Drop that shape (or a sample) right where you let go'],
  ['Magnets of a line or arrow', 'A selected line or arrow shows a small magnet beyond each end. Drag a magnet onto an object to link that end to it (the line does not move); from then on the end follows the object, keeping its distance, when the object moves, turns or changes size. A linked magnet is green: drag it to another object, or tap it (or drop it on empty space) to unlink'],
  ['Drop image files', 'PNG, JPG or PDF files dropped on the drawing become images there (a PDF gives its first page)'],
  ['Drag the padlock button', 'Onto an object: lock it. Onto a locked object: unlock it'],
  ['$...$ in a text', 'A formula inside the sentence, in LaTeX: "the area is $\\pi r^2$". It wraps and aligns with the words and takes the style of the text (fill, gradient, pattern, outline). Without a style it goes to TikZ and PSfrag as LaTeX; styled, it stays drawn. PSfrag replaces a Text or Formula only when it has no fill, gradient, pattern or outline and was not converted to shapes. Type \\$ for a dollar sign'],
  ['Side handles of a text', 'Blue bars: drag to make the text narrower or wider; the lines wrap again and the letters keep their size (Info > Style and lines: align left, center or right, and Wrap on or off)'],
  ['Locked object', 'Tap it to select it (it shows a closed padlock); tap the padlock, here or in the Info panel, to unlock it'],
  ['Hold a button', 'Lift it and drag it to another palette, or to an empty spot for a new palette'],
  ['Hold a palette end', 'Create or delete palettes, name its tab, restore the default ones'],
  ['Hold the last end and drag', 'Make a palette longer or shorter: its buttons rearrange in more or fewer columns'],
  ['Push a palette to an edge', 'Drag a palette or panel against a screen edge and wait: it becomes a tab'],
  ['Tap a tab', 'Open or close its palette, like a drawer'],
  ['Drag a Styles section title', 'Change the order of the sections (Stroke, Fill, Pattern...); drop it outside the panels for a Styles palette with only that section, or on another Styles palette to join them'],
  ['Drop a Styles palette on another', 'Drag it by its title bar onto another Styles palette: their sections join in one. Restore the default palettes puts all sections back in one Styles palette'],
  ['Drag the bottom right corner of Styles', 'Makes the Styles palette, its buttons and its popovers bigger or smaller (75% to 200%); the size is remembered'],
  ['Hold a tab', 'Turn it back into a floating palette and drag it where you want'],
  ['Shift while dragging', 'Keep proportions, move on one axis, rotate in 15° steps'],
  ['Padlock on the frame', 'Lock the proportions of the selection (resizing keeps the shape)'],
  ['Info panel', 'Type position, size and angle; align and distribute several objects'],
];

export function openHelp() {
  const dlg = document.getElementById('helpDialog');
  if (!dlg) return;
  store.set('helpSeen', true);
  const list = document.getElementById('helpButtons');
  list.textContent = '';
  // the buttons that exist on this page, with the icon, the name and what they do (the same text as the tooltip)
  for (const [name, b] of Object.entries(buttons)) {
    if (!SHORT[name]) continue; // copied-style buttons: not fixed
    const row = document.createElement('div');
    row.className = 'hbtn';
    const ic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ic.setAttribute('viewBox', '0 0 50 50');
    ic.appendChild(icon(name));
    const tx = document.createElement('div');
    const strong = document.createElement('b');
    strong.textContent = SHORT[name];
    tx.append(strong, ' ' + (b.g.querySelector('title')?.textContent || ''));
    row.append(ic, tx);
    list.appendChild(row);
  }
  const fill = (id, rows) => {
    const t = document.getElementById(id);
    t.textContent = '';
    for (const [k, v] of rows) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'), b = document.createElement('td');
      a.textContent = k;
      b.textContent = v;
      tr.append(a, b);
      t.appendChild(tr);
    }
  };
  fill('helpKeys', HELP_KEYS);
  fill('helpGestures', HELP_GESTURES);
  document.getElementById('helpLabels').checked = S.labels;
  closePopup();
  dlg.showModal();
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initLockHelp() {
  {
    const dlg = document.getElementById('helpDialog');
    const ver = document.getElementById('helpVersion');
    if (ver) ver.textContent = APP_VERSION_LABEL; // version.js is the only place the version is written
    dlg?.querySelector('[data-do="close"]')?.addEventListener('click', () => dlg.close());
    dlg?.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // tapping outside closes
    document.getElementById('helpLabels')?.addEventListener('change', (e) => setLabels(e.target.checked));
  }
}
