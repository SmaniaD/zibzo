// files.js — files: download (SVG, PDF, EPS, TikZ, PNG, JPG), the .zibzo format and the Open button
// (moved out of app.js; the parts connect through import/export, see app.js)

import { MAX_OBJECTS, cleanDoc, docBg, drawingBox, imageOf, kitEntries, sortedObjects, tileDefs, toSVG } from '../shared.js';
import { tileSampleDoc } from './tiling.js';
import { fontFiles, toEPS, toPDF, toPSfrag, toTikZ, zipStore } from '../export.js';
import { openLibrary } from './library-ui.js';
import { cloudName, cloudSaveNow, ghList, ghReady, handOver } from './cloud.js';
import { saveHubNow } from '../localhub.js';
import { createDrawing } from '../library.js';
import { store } from '../ui.js';
import { isImageFile } from '../images.js';
import { remapHolds } from '../connect.js';
import { LOCAL, S, actionButtons, filepick, fitView, focus, home, pageUrl, room, roomName, tiling, toWorld, uid } from './state.js';
import { copyPath } from './groups.js';
import { embeddedFontCSS, fontsReady, inFocus, layerOf, loadFonts, usable } from './render.js';
import { clone, exec, seenImages } from './ops.js';
import { net } from './net.js';
import { select } from './selection.js';
import { nextZ } from './commands.js';
import { toast } from './chips.js';
import { APP_VERSION, APP_VERSION_LABEL, fileAppVersion, isNewerFile } from '../version.js';
import { openPopup } from './palettes.js';
import { setTool } from './cursor.js';
import { kitImport } from './kit.js';
import { insertFiles, pasteZibzo } from './clipboard.js';
import { isVectorFile, pickVectorFiles } from './vector-import.js';

// ---- download the drawing. All formats have the same box (the SVG one): SVG, PDF and EPS are
// vector; PNG and JPG are the SVG itself painted by the browser onto a canvas.

// in the isolation tab only what is open comes out

// (in a tiling's tab: a sample of the tiling, see tileSampleDoc)
export const exportDoc = () => (tiling ? tileSampleDoc(tiling.id) : focus ? { ...S.doc, objects: Object.fromEntries(Object.entries(S.doc.objects).filter(([, o]) => inFocus(o))) } : S.doc);

export function saveFile(parts, type, ext, note = '') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type }));
  a.download = room + (focus ? '-object' : tiling ? '-tiling' : '') + '.' + ext;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${a.download} downloaded${note}`);
}

async function exportSVG() { await fontsReady(); const doc = exportDoc(); saveFile([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], 'image/svg+xml', 'svg'); }
export async function exportPDF() { await fontsReady(); const doc = exportDoc(); saveFile([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], 'application/pdf', 'pdf'); }
async function exportEPS() { await fontsReady(); const doc = exportDoc(); saveFile([toEPS(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.pfa')) })], 'application/postscript', 'eps'); }
// TikZ: just the figure, to \input into a document; LaTeX: a complete .tex that compiles on its own
// With images: a .zip with the file and the images (includegraphics looks next to it)
async function exportTikZ(standalone) {
  await fontsReady();
  const ext = standalone ? 'tex' : 'tikz', name = (room + (focus ? '-object' : '')).replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing', files = [];
  const text = toTikZ(exportDoc(), { title: room, standalone, files, imgBase: name });
  // a big picture: pdflatex runs out of memory, the file says to use lualatex (and so does the message)
  const big = text.includes('% BIG DRAWING') ? ' (big drawing: compile with lualatex)' : '';
  if (!files.length) return saveFile([text], 'text/plain', ext, big);
  saveFile([zipStore([{ name: `${name}.${ext}`, data: text }, ...files])], 'application/zip', 'zip', ` (${name}.${ext} + ${files.length} image${files.length === 1 ? '' : 's'})${big}`);
}
// LaTeX + PSfrag: a .zip with the EPS (texts and formulas replaced by tags) and the .tex that
// replaces them with \psfrag; both with the same simple name, so \includegraphics finds it
async function exportPSfrag() {
  await fontsReady();
  const name = (room + (focus ? '-object' : '')).replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing';
  const doc = exportDoc();
  // fonts: only for texts with a gradient, pattern or outline, which stay drawn in the EPS
  const { eps, tex } = toPSfrag(doc, { title: room, name, fonts: await loadFonts(fontFiles(doc, '.pfa')) });
  saveFile([zipStore([{ name: `${name}.tex`, data: tex }, { name: `${name}.eps`, data: eps }])], 'application/zip', 'zip', ` (${name}.tex + ${name}.eps, compile with latex + dvips)`);
}

// PNG or JPG; scale = points per drawing px. The background is the drawing's: the chosen color (which
// is already in the SVG), transparent if the chosen background is transparent, or white, like the editor's
// paper, if nothing was chosen. JPG has no transparency: it becomes white. The option "background
// transparent" in the menu removes any background.
async function exportImage(kind, scale, transparent = false) {
  await fontsReady();
  try {
    const { blob, w, h, reduced } = await imageBlob(exportDoc(), kind, scale, transparent);
    saveFile([blob], blob.type, kind, ` (${w} × ${h}${reduced ? ', reduced to fit' : ''})`);
  } catch { toast('Could not create the image'); }
}
// paints doc (its SVG) onto a canvas: resolves to { blob, w, h, reduced } (also used by the drag-out handles)
export async function imageBlob(doc, kind, scale, transparent = false) {
  if (transparent) doc = { ...doc, bg: 'none' };
  else if (docBg(doc) === 'none') transparent = true;
  const box = drawingBox(doc);
  // browser canvases have a size limit (the iPad's is the tightest)
  const k = Math.min(scale, 8192 / box.w, 8192 / box.h, Math.sqrt(16e6 / (box.w * box.h)));
  const W = Math.max(1, Math.round(box.w * k)), H = Math.max(1, Math.round(box.h * k));
  // the SVG asks for the canvas size itself (same viewBox): Safari draws an SVG image at its own size and then
  // scales the bitmap, which left patterns and tilings blurred at 2x and more
  const svg = toSVG(doc, { fontCSS: await embeddedFontCSS(doc) }).replace(/(<svg [^>]*?) width="[^"]*" height="[^"]*">/, `$1 width="${W}" height="${H}">`);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  return new Promise((resolve, reject) => {
    const img = new Image();
    const fail = () => { URL.revokeObjectURL(url); reject(new Error('Could not create the image')); };
    // with images inside the SVG, a pause before painting (Safari may still be opening the images)
    img.onload = () => setTimeout(() => {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d');
      if (!transparent || kind === 'jpg') { g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve({ blob: b, w: c.width, h: c.height, reduced: k < scale }) : fail()), kind === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
    }, Object.keys(doc.images || {}).length ? 250 : 0);
    img.onerror = fail;
    img.src = url;
  });
}

// ---- own format (.zibzo): the document as it is, to open again here or in
// someone else's zibzo. It is JSON: { format, version, app, room, saved, doc }, where `version` is
// the version of this file format and `app` the version of zibzo that saved it (version.js; files
// without it are from 0.1). The old files (.mexendo, format 'mexendo-drawing') still open.
export const FILE_FORMAT = 'zibzo-drawing';
export const FILE_EXT = 'zibzo';
export const OLD_EXT = 'mexendo';
export const isDrawingFile = (raw) => !!raw && (raw.format === FILE_FORMAT || raw.format === 'mexendo-drawing');

function exportNative() {
  // (cleanDoc: only the images the objects use)
  saveFile([JSON.stringify({ format: FILE_FORMAT, version: 1, app: APP_VERSION, room, saved: new Date().toISOString(), doc: cleanDoc(tiling ? S.doc : exportDoc()) })], 'application/json', FILE_EXT);
}

// Opening a file ADDS its drawing to this one (in an empty room, you get the file's drawing).
// Everything gets new identifiers, so opening the same file twice gives two copies. The
// file's level N goes to level N here; missing levels are created at the back.
// Also accepts the .json the server serves at /api/room/<room>.json.
// `keep`: the drawing opens into an empty room (from GitHub, Dropbox or another tab): its objects, groups,
// levels and buttons keep their identifiers, so saving it back changes only what was edited (the git diff)
// and its tiling buttons still point at its tilings.
export function importDrawing(text, { keep = false } = {}) {
  if (focus) return toast('Go back to the whole drawing to open a file');
  let raw;
  try { raw = JSON.parse(text); } catch { raw = null; }
  const src = isDrawingFile(raw) ? raw.doc : raw;
  if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects || typeof src.objects !== 'object') return toast('This is not a zibzo drawing file');
  const doc = cleanDoc(src); // the same check the server does: whatever isn't valid is left out
  const by = sortedObjects(doc, true), total = Object.keys(doc.objects).length;
  const kitN = kitImport(doc); // the file's style and object buttons (those this browser doesn't have)
  const kitSaid = kitN ? ` (and ${kitN} new button${kitN === 1 ? '' : 's'})` : '';
  if (!total) return toast(kitN ? `The file has no objects, only buttons: ${kitN} added` : 'The file has no objects');
  if (Object.keys(S.doc.objects).length + total > MAX_OBJECTS) return toast('Too many objects: the file does not fit in this drawing');
  const wasEmpty = !Object.keys(S.doc.objects).length, same = keep && wasEmpty;
  const ops = [], here = S.doc.layers.map((l) => l.id), shift = here.length - doc.layers.length, target = [];
  doc.layers.forEach((l, i) => { target[i] = i + shift >= 0 ? here[i + shift] : same && !here.includes(l.id) ? l.id : uid(); });
  // new levels go in one by one at the back; starting with the shallowest, the deepest ends up at the bottom
  for (let i = Math.min(doc.layers.length, -shift) - 1; i >= 0; i--) {
    ops.push({ k: 'ladd', l: { id: target[i], name: doc.layers[i].name, visible: doc.layers[i].visible, locked: doc.layers[i].locked }, at: 0 });
  }
  const groups = new Map(), ids = [], newId = new Map();
  for (const id in doc.objects) newId.set(id, same ? id : uid());
  // tilings: one this drawing doesn't have keeps its id (the tiling buttons refer to it by id); one it already
  // has (the same file added twice) gets a new id, so its motif isn't doubled (the motifs and the shapes follow)
  const newTile = new Map(tileDefs(doc).map((t) => [t.id, S.doc['t_' + t.id] ? uid() : t.id]));
  for (const [id, nid] of newTile) ops.push({ k: 'dset', p: { ['t_' + nid]: doc['t_' + id] } });
  doc.layers.forEach((l, i) => {
    for (const o of by.get(l.id)) {
      const c = clone(o);
      c.id = newId.get(o.id); c.layer = target[i];
      if (c.tl) c.tl = newTile.get(c.tl) || '';
      if (c.htl) c.htl = newTile.get(c.htl) || c.htl;
      if (c.cmp) c.cmp = newId.get(c.cmp) || ''; c.z = same && Number.isFinite(o.z) ? o.z : nextZ(); // in the order they were painted, on top of what already exists in the level
      remapHolds(c, newId); // connectors: attached ends follow the new ids (without this the arrow would lose its magnet)
      if (c.group && !same) c.group = copyPath(c.group, groups).join('/'); // (nested groups: each level gets a new id)
      ids.push(c.id);
      ops.push({ k: 'add', o: c });
    }
  });
  // the file's images (before the objects that use them), those this drawing doesn't have yet
  const imgs = Object.entries(doc.images || {}).filter(([id]) => !imageOf(S.doc, id));
  for (const [id, im] of imgs) seenImages.set(id, im);
  ops.unshift(...imgs.map(([id, im]) => ({ k: 'img', id, im })));
  // in an empty drawing, the background chosen in the file comes along
  if (wasEmpty && docBg(doc) && docBg(doc) !== docBg(S.doc)) ops.unshift({ k: 'dset', p: { bg: docBg(doc) } });
  // the drawing's own buttons (kit) stay in it as they were
  const kit = same ? kitEntries(doc).filter((k) => !S.doc[k]) : [];
  if (kit.length) ops.push({ k: 'dset', p: Object.fromEntries(kit.map((k) => [k, doc[k]])) });
  // in chunks, so no message to the server exceeds the limit (each chunk is one undo step)
  let part = [], size = 0;
  const flush = () => { if (part.length) exec(part); part = []; size = 0; };
  for (const op of ops) {
    const n = JSON.stringify(op).length;
    if (size + n > 400000) flush();
    part.push(op); size += n;
  }
  flush();
  const got = ids.filter((id) => S.doc.objects[id]);
  setTool('select');
  if (wasEmpty) fitView(); // (first: Info then finds a place away from the selection as it will be on screen)
  select(got.filter((id) => usable(layerOf(S.doc.objects[id].layer)) && inFocus(S.doc.objects[id])));
  if (isNewerFile(raw)) return toast(`This file comes from zibzo ${fileAppVersion(raw)}, newer than this one (${APP_VERSION_LABEL}): what this version does not know was left out`);
  toast((got.length === total ? `${got.length} object${got.length === 1 ? '' : 's'} added from the file` : `${got.length} of ${total} objects added from the file`) + kitSaid);
}

// ---- Open (the "import" button): a file in place of this drawing (which stays saved), in a
// new tab, or added to this one; and the drawings on this device or in the cloud
const openpick = Object.assign(document.createElement('input'), { id: 'openpick', type: 'file', accept: '.zibzo,.mexendo,.json,application/json' });
let openWhere = 'here';
const openSpot = () => { const r = actionButtons.import.g.getBoundingClientRect(); return [r.left, r.bottom + 8]; };
// a .zibzo file from this computer: 'here' (this tab) or 'tab' (a new one)
export function pickFile(where) { openWhere = where; openpick.value = ''; openpick.click(); }
// ---- Closing the drawing (Daniel, 2026-12-02): it is saved, every other tab of this browser on the same drawing
// (the whole drawing, tilings, objects alone, groups) saves and closes too. The tab where Close was tapped is
// never closed: it goes to the start screen. Browsers let a page close its own tab only when a script opened it,
// so a tab opened by hand closes the drawing and goes to the start screen too (Daniel, 2026-12-02).
// The tabs talk over BroadcastChannel 'zibzo-close': the closer sends {t:'close'}, each tab of the room answers
// 'busy', saves, answers 'done' and waits for 'finish' before closing.
const CLOSE_ID = Math.random().toString(36).slice(2);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// this tab's last changes reach the drawing and the library (and the cloud, if autosave is on)
async function saveBeforeClosing() {
  net.flush();
  for (const t0 = Date.now(); net.unacked.length && Date.now() - t0 < 3000;) await wait(30);
  if (LOCAL) await saveHubNow(room);
  await cloudSaveNow();
}
// closes this tab; if the browser refuses, goes to the start screen instead
function leave() {
  window.close();
  setTimeout(() => { location.href = pageUrl({ closed: room }); }, 300);
}
let closing = false;
export async function closeDrawing() {
  if (closing) return;
  closing = true;
  toast('Saving and closing the drawing…');
  const others = new Set(), done = new Set();
  let ch = null;
  if ('BroadcastChannel' in window) {
    ch = new BroadcastChannel('zibzo-close');
    ch.onmessage = (e) => {
      const m = e.data;
      if (!m || m.to !== CLOSE_ID) return;
      if (m.t === 'busy') others.add(m.from);
      if (m.t === 'done') done.add(m.from);
    };
    ch.postMessage({ t: 'close', room, from: CLOSE_ID });
  }
  await saveBeforeClosing();
  // the others answer within a moment; then wait (up to 20 s) until each one has saved
  await wait(400);
  for (const t0 = Date.now(); [...others].some((t) => !done.has(t)) && Date.now() - t0 < 20000;) await wait(50);
  if (LOCAL) await saveHubNow(room); // what the others sent last, stored once more
  if (ch) { ch.postMessage({ t: 'finish', room, from: CLOSE_ID }); ch.close(); }
  location.href = pageUrl({});
}
// another tab is closing this drawing: save, then close this tab (or go to the start screen)
function listenForClose() {
  if (!('BroadcastChannel' in window) || home) return;
  const ch = new BroadcastChannel('zibzo-close');
  let closer = '', told = 0;
  ch.onmessage = async (e) => {
    const m = e.data;
    if (!m || m.room !== room || m.from === CLOSE_ID) return;
    if (m.t === 'finish' && m.from === closer) { clearTimeout(told); return leave(); }
    if (m.t !== 'close' || closing) return;
    closing = true;
    closer = m.from;
    ch.postMessage({ t: 'busy', to: m.from, from: CLOSE_ID });
    try { await saveBeforeClosing(); } catch { /* saved as far as it could */ }
    ch.postMessage({ t: 'done', to: m.from, from: CLOSE_ID });
    told = setTimeout(leave, 25000); // the closer vanished: close anyway
  };
}
export function openMenu() {
  const pick = (where) => () => pickFile(where);
  const items = [
    ['Open a file, closing this drawing', pick('here')],
    ['Open a file in a new tab', pick('tab')],
    ['Add a file into this drawing', () => { filepick.value = ''; filepick.click(); }],
    ['Import SVG, PDF, AI or xfig (as shapes)…', () => pickVectorFiles(pasteZibzo)],
  ];
  if (LOCAL) items.push(['Drawings on this device…', openLibrary]);
  if (ghReady()) items.push([`Saved on ${cloudName()}…`, ghList]);
  items.push(['Close this drawing (start screen)', closeDrawing]);
  openPopup(...openSpot(), items, 300);
}
// with a server: an empty room named after the file (name, name-2, name-3...)
async function freeRoom(base) {
  for (let i = 1; i < 40; i++) {
    const name = i === 1 ? base : `${base.slice(0, 60)}-${i}`;
    if (name === room) continue;
    try {
      const r = await fetch(`api/room/${name}.json`, { cache: 'no-store' });
      const d = r.ok ? await r.json() : null;
      if (!d || !Object.keys(d.objects || {}).length) return name;
    } catch { return name; }
  }
  return roomName(`${base.slice(0, 50)}-${Date.now().toString(36)}`);
}
export function exportMenu() {
  const r = actionButtons.export.g.getBoundingClientRect();
  openPopup(r.left, r.bottom + 8, [
    ['zibzo file  (to open again)', exportNative],
    ['SVG  (vector)', exportSVG],
    ['PDF  (vector, same size)', exportPDF],
    ['EPS  (vector)', exportEPS],
    ['TikZ  (to \\input in LaTeX)', () => exportTikZ(false)],
    ['LaTeX  (standalone file)', () => exportTikZ(true)],
    ['LaTeX + PSfrag  (.tex + .eps, zip)', exportPSfrag],
    ['PNG', () => exportImage('png', 1)],
    ['PNG  3× resolution', () => exportImage('png', 3)],
    ['JPG', () => exportImage('jpg', 1)],
    ['JPG  3× resolution', () => exportImage('jpg', 3)],
    ['PNG  3×, transparent background', () => exportImage('png', 3, true)],
  ]);
}

// opens a .zibzo file as a drawing of its own: 'here' (in place of this page) or 'tab' (a new one)
export async function openDrawingFile(file, where) {
  let text = '', raw = null;
  try { text = await file.text(); raw = JSON.parse(text); } catch { raw = null; }
  const src = isDrawingFile(raw) ? raw.doc : raw;
  if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects || typeof src.objects !== 'object') return toast(`${file.name} is not a zibzo drawing file`);
  const base = file.name.replace(/\.(zibzo|mexendo|json)$/i, '');
  const title = (isDrawingFile(raw) && raw.title) || base;
  try {
    let target, big = false;
    // without a server: becomes a library drawing; with a server: the new room takes the file when it opens (as in ghOpen)
    if (LOCAL) target = await createDrawing(roomName(base), title, cleanDoc(src));
    else {
      target = await freeRoom(roomName(base));
      const pend = { text, path: null };
      store.set('pending.' + target, pend);
      if (!store.get('pending.' + target, null)) { if (!handOver(target, pend)) throw new Error('The drawing is too large to hand over to another page'); big = true; }
    }
    const url = pageUrl(big ? { room: target, handoff: 1 } : { room: target });
    net.flush();
    // delivery by message needs this page alive: a big drawing opens in a new tab
    if (where === 'here' && !big) { location.href = url; return; }
    if (window.open(url, '_blank')) return toast(`"${title}" opened in a new tab`);
    // the browser blocked the new tab (time passed since the tap): one more tap opens it
    openPopup(...openSpot(), [[`Open "${title.slice(0, 24)}" in a new tab`, () => { if (!window.open(url, '_blank')) location.href = url; }]], 300);
  } catch (e) { toast(e && e.message ? e.message : String(e)); }
}
// files the system asked zibzo to open (launchQueue, see initFiles): the first one opens in this window,
// the others in new tabs first (if the browser allows them without a tap), as leaving this page ends the loop
export async function onLaunch(params) {
  const handles = [...((params && params.files) || [])];
  for (const h of handles.slice(1).concat(handles.slice(0, 1))) {
    let file;
    try { file = await h.getFile(); } catch { toast('Could not read the file'); continue; }
    await openDrawingFile(file, h === handles[0] ? 'here' : 'tab');
  }
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initFiles() {
  listenForClose();
  filepick.onchange = () => {
    const file = filepick.files && filepick.files[0];
    if (file) file.text().then(importDrawing, () => toast('Could not read the file'));
    filepick.value = ''; // so the same file can be opened again
  };
  openpick.style.display = 'none';
  document.body.appendChild(openpick);
  openpick.onchange = () => {
    const file = openpick.files && openpick.files[0], where = openWhere;
    openpick.value = '';
    if (file) openDrawingFile(file, where);
  };
  // a .zibzo file double-clicked in the computer's file manager, with zibzo installed as an app
  // (Chrome/Edge): the manifest's file_handlers opens a new zibzo window and hands the file over here
  if ('launchQueue' in window) window.launchQueue.setConsumer(onLaunch);
  // the file can also be dragged onto the drawing
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (!files.length) return;
    e.preventDefault();
    // drawings from other programs (SVG, PDF, xfig: as shapes) and images (PNG, JPG...) go where they were dropped;
    // a zibzo drawing is added
    const imgs = files.filter((f) => isImageFile(f) || isVectorFile(f));
    if (imgs.length) return insertFiles(imgs, toWorld(e.clientX, e.clientY));
    files[0].text().then(importDrawing, () => toast('Could not read the file'));
  });
}
