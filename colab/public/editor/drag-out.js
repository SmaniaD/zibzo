// drag-out.js — the selection frame's drag-out handles: small labels (PDF, EPS, PNG...) outside the
// frame's top-left corner that drag the selection as a file into another program (Pages, Keynote,
// Word, the Finder, the desktop), as in LaTeXiT. Which formats appear is a setting (theme menu, the
// right-click menu, or a right-click on a handle): at most MAX_HANDLES, default PDF only, none hides them.
//
// Each label is an HTML element (only that can start a drag out of the browser). Its file is only made
// when the pointer passes over it and is kept until the selection or the drawing changes; the drag
// can't wait, so if it isn't ready yet the drag is refused and asks to try again. Chrome and Edge deliver
// the file (DownloadURL), with the file's blob: address. In the installed app window (PWA) Chrome doesn't
// deliver the file on drop (not with blob:, nor data:, nor https through the service worker): there, and
// in Safari and Firefox, a click on the label downloads the file.

import { store } from '../ui.js';
import { cleanDoc, toSVG } from '../shared.js';
import { fontFiles, toEPS, toPDF, toPSfrag, toTikZ, zipStore } from '../export.js';
import { APP_VERSION } from '../version.js';
import { S, r2, room } from './state.js';
import { embeddedFontCSS, fontsReady, loadFonts } from './render.js';
import { selectionDoc, selectionObjects } from './clipboard.js';
import { FILE_EXT, FILE_FORMAT, imageBlob } from './files.js';
import { openPopup } from './palettes.js';
import { toast } from './chips.js';

export const MAX_HANDLES = 3;
const baseName = () => ((room || 'drawing').replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing') + '-selection';
const blob = (data, type) => new Blob(Array.isArray(data) ? data : [data], { type });
const pdfFonts = async (doc) => loadFonts(fontFiles(doc, '.otf'));
const psFonts = async (doc) => loadFonts(fontFiles(doc, '.pfa'));
// TikZ / LaTeX: with images, a .zip with the file and the images
function tikzFile(doc, standalone) {
  const ext = standalone ? 'tex' : 'tikz', name = baseName(), files = [];
  const text = toTikZ(doc, { title: room, standalone, files, imgBase: name });
  if (!files.length) return { blob: blob(text, 'text/plain'), ext };
  return { blob: blob(zipStore([{ name: `${name}.${ext}`, data: text }, ...files]), 'application/zip'), ext: 'zip' };
}

// the formats: id → label on the handle, name in the menu, make(doc) → { blob, ext }
export const DRAG_FORMATS = [
  { id: 'pdf', label: 'PDF', name: 'PDF  (vector)', make: async (doc) => ({ blob: blob(toPDF(doc, { title: room, fonts: await pdfFonts(doc) }), 'application/pdf'), ext: 'pdf' }) },
  { id: 'eps', label: 'EPS', name: 'EPS  (vector)', make: async (doc) => ({ blob: blob(toEPS(doc, { title: room, fonts: await psFonts(doc) }), 'application/postscript'), ext: 'eps' }) },
  { id: 'svg', label: 'SVG', name: 'SVG  (vector)', make: async (doc) => ({ blob: blob(toSVG(doc, { fontCSS: await embeddedFontCSS(doc) }), 'image/svg+xml'), ext: 'svg' }) },
  { id: 'png', label: 'PNG', name: 'PNG  (3×, transparent)', make: async (doc) => ({ blob: (await imageBlob(doc, 'png', 3, true)).blob, ext: 'png' }) },
  { id: 'jpg', label: 'JPG', name: 'JPG  (3×)', make: async (doc) => ({ blob: (await imageBlob(doc, 'jpg', 3)).blob, ext: 'jpg' }) },
  { id: 'tikz', label: 'TikZ', name: 'TikZ  (to \\input in LaTeX)', make: async (doc) => tikzFile(doc, false) },
  { id: 'tex', label: 'TeX', name: 'LaTeX  (standalone file)', make: async (doc) => tikzFile(doc, true) },
  {
    id: 'psfrag', label: 'PSfrag', name: 'LaTeX + PSfrag  (zip)', make: async (doc) => {
      const name = baseName(), { eps, tex } = toPSfrag(doc, { title: room, name, fonts: await psFonts(doc) });
      return { blob: blob(zipStore([{ name: `${name}.tex`, data: tex }, { name: `${name}.eps`, data: eps }]), 'application/zip'), ext: 'zip' };
    },
  },
  { id: 'zibzo', label: 'zibzo', name: 'zibzo file', make: async (doc) => ({ blob: blob(JSON.stringify({ format: FILE_FORMAT, version: 1, app: APP_VERSION, room, saved: new Date().toISOString(), doc: cleanDoc(doc) }), 'application/json'), ext: FILE_EXT }) },
];
const FMT = Object.fromEntries(DRAG_FORMATS.map((f) => [f.id, f]));

// ---- the setting (localStorage zibzo.dragOut: list of format ids, in the order they were chosen)
const cleanList = (v) => (Array.isArray(v) ? [...new Set(v.filter((id) => FMT[id]))].slice(0, MAX_HANDLES) : ['pdf']);
let chosen = cleanList(store.get('dragOut', ['pdf']));
export const dragFormats = () => chosen;
function setChosen(list) {
  chosen = cleanList(list);
  store.set('dragOut', chosen);
  placeDragHandles(lastSpot);
}
// another tab changed it
window.addEventListener('storage', (e) => { if (e.key && e.key.endsWith('dragOut')) { chosen = cleanList(store.get('dragOut', ['pdf'])); placeDragHandles(lastSpot); } });

// ---- the editing shortcuts beside them: "Lens" and "Mask" chips at the frame's bottom-right corner (see editChips in
// selection.js), each on or off (localStorage zibzo.editChips; default both on)
const EDIT_CHIPS = [['lens', 'Lens  (edit the lens of a bent selection)'], ['mask', 'Mask  (edit the mask of a masked group)']];
let chipsOn = { lens: true, mask: true, ...store.get('editChips', {}) };
export const editChipOn = (kind) => chipsOn[kind] !== false;
function setChip(kind, on) {
  chipsOn = { ...chipsOn, [kind]: on };
  store.set('editChips', chipsOn);
  import('./selection.js').then((m) => m.queueOverlay());
}
window.addEventListener('storage', (e) => { if (e.key && e.key.endsWith('editChips')) { chipsOn = { lens: true, mask: true, ...store.get('editChips', {}) }; import('./selection.js').then((m) => m.queueOverlay()); } });

// the chooser: a menu with a box per format; each tap toggles one and reopens the menu where it was
export function dragOutMenu(x, y) {
  if (x === undefined) { x = window.innerWidth / 2 - 150; y = 80; }
  const items = DRAG_FORMATS.map((f) => [`${chosen.includes(f.id) ? '☑' : '☐'}  ${f.name}`, () => {
    if (chosen.includes(f.id)) setChosen(chosen.filter((id) => id !== f.id));
    else if (chosen.length >= MAX_HANDLES) toast(`At most ${MAX_HANDLES} drag-out shortcuts: untick one first`);
    else setChosen([...chosen, f.id]);
    dragOutMenu(x, y);
  }]);
  // the editing shortcuts (not counted in the drag-out limit)
  for (const [kind, name] of EDIT_CHIPS) items.push([`${editChipOn(kind) ? '☑' : '☐'}  ${name}`, () => { setChip(kind, !editChipOn(kind)); dragOutMenu(x, y); }]);
  items.push([`Done  (at most ${MAX_HANDLES} drag-out formats)`, () => {}]);
  openPopup(x, y, items, 300);
}

// Dragging the file out only exists in desktop Chrome/Edge (DownloadURL), and not in the
// installed app. navigator.userAgentData only exists in Chromium browsers (Safari and Firefox don't
// have DownloadURL); `mobile` excludes Android.
const inAppWindow = () => !!(window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: window-controls-overlay)').matches);
export const canDragOut = () => !!navigator.userAgentData && !navigator.userAgentData.mobile && !inAppWindow();

// ---- the files, one cache per format
const cache = new Map(), building = new Map(); // id → { key, url, name, type }; id → key being built
const selKey = () => [...S.sel].sort().join(',') + '@' + S.rev;
async function build(id) {
  const key = selKey();
  if (cache.get(id)?.key === key || building.get(id) === key) return;
  building.set(id, key);
  try {
    const objs = selectionObjects();
    if (!objs.length) return;
    await fontsReady();
    const { blob: b, ext } = await FMT[id].make(selectionDoc(objs));
    if (selKey() !== key) return; // changed while it was being made
    const old = cache.get(id)?.url;
    cache.set(id, { key, url: URL.createObjectURL(b), name: `${baseName()}.${ext}`, type: b.type || 'application/octet-stream' });
    if (old) setTimeout(() => URL.revokeObjectURL(old), 60000);
    const a = handles.get(id);
    if (a) { a.href = cache.get(id).url; a.download = cache.get(id).name; a.style.opacity = '1'; }
  } catch (e) { toast(`Could not make the ${FMT[id].label}: ` + (e && e.message ? e.message : e)); } finally { if (building.get(id) === key) building.delete(id); }
}

// ---- the handles
const handles = new Map(); // id → <a>
function handleFor(id) {
  let a = handles.get(id);
  if (a) return a;
  const f = FMT[id];
  a = document.createElement('a');
  a.style.cssText = 'position:fixed;z-index:5;min-width:30px;height:22px;padding:0 5px;box-sizing:border-box;transform:translate(-50%,-50%);display:none;align-items:center;justify-content:center;border-radius:6px;background:#fff;border:1.5px solid #1b1b1b;color:#c00;font:bold 10px system-ui,sans-serif;text-decoration:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:none;white-space:nowrap';
  a.textContent = f.label;
  a.href = '#';
  a.dataset.dragOut = id;
  a.addEventListener('pointerenter', () => build(id));
  a.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (e.button === 0) build(id); });
  a.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); dragOutMenu(e.clientX + 8, e.clientY + 8); });
  a.addEventListener('dragstart', (e) => {
    const c = cache.get(id);
    if (c?.key !== selKey()) { e.preventDefault(); toast(`Preparing the ${f.label}… drag again in a moment`); return; }
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `${c.type}:${c.name}:${c.url}`);
  });
  a.addEventListener('click', (e) => {
    if (cache.get(id)?.key === selKey()) return; // the link already downloads the file
    e.preventDefault();
    build(id).then(() => { if (cache.get(id)?.key === selKey()) a.click(); });
  });
  document.body.appendChild(a);
  handles.set(id, a);
  return a;
}

// spot: { x, y, rx, ry, ux, uy } = the frame's top-left corner on screen and its right/up unit
// vectors (null: hide). The first handle sits outside the corner, the others go down the left side.
let lastSpot = null;
export function placeDragHandles(spot, show = true) {
  lastSpot = spot;
  const drag = canDragOut();
  for (const [id, a] of handles) if (!chosen.includes(id) || !spot || !show) a.style.display = 'none';
  if (!spot || !show) return;
  const key = selKey();
  chosen.forEach((id, i) => {
    const a = handleFor(id), f = FMT[id];
    a.draggable = drag; // the app may have been reopened as a tab
    a.title = drag
      ? `Drag the selection as ${f.label} into another program (Chrome, Edge). Click: download it. Right-click: choose the shortcuts`
      : `Save the selection as ${f.label}. Right-click: choose the shortcuts`;
    a.style.display = 'flex';
    const w = a.offsetWidth || 30;
    const back = 12 + w / 2, up = 20 - i * 26; // to the left of the frame, from above the corner downwards
    a.style.left = r2(spot.x - spot.rx * back + spot.ux * up) + 'px';
    a.style.top = r2(spot.y - spot.ry * back + spot.uy * up) + 'px';
    const ready = cache.get(id)?.key === key;
    a.style.opacity = ready ? '1' : '0.85';
    if (!ready) { a.href = '#'; a.removeAttribute('download'); }
  });
}
