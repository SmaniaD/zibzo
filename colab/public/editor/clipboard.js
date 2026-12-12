// clipboard.js — images (paste, drop, Image button), copy and paste with other programs, and the right-click menu
// (moved out of app.js; the parts connect through import/export, see app.js)

import { dragOutMenu } from './drag-out.js';
import { drawingBox, imageId, imageOf, masksOf, toSVG } from '../shared.js';
import { isImageFile, readImage } from '../images.js';
import { membersOf } from '../boolean.js';
import { exportDoc, exportPDF, saveFile } from './files.js';
import { fontFiles, toPDF } from '../export.js';
import { clamp, findUI } from '../ui.js';
import { anyLocked, lockSelection } from './lock-help.js';
import { G, S, focus, r2, room, svg, toWorld, uid } from './state.js';
import { detach, hasUnits, selUnit } from './groups.js';
import { addNew, embeddedFontCSS, fontsReady, inFocus, layerOf, loadFonts, newProps, pickable, usable } from './render.js';
import { clone, isLive, seenImages } from './ops.js';
import { canDragOut, dragFileURL, select, selected } from './selection.js';
import { activeLayerOK, addCopies, deleteSelection, duplicate, groupSelection, reorder, styleFor, ungroupSelection } from './commands.js';
import { objectAt } from './actions.js';
import { cancelAction } from './pointers.js';
import { toast } from './chips.js';
import { textStyleNew } from './shape-options.js';
import { openPopup } from './palettes.js';
import { setTool } from './cursor.js';
import { copyStyleFrom } from './style-buttons.js';
import { copyObjectFrom } from './object-buttons.js';
import { importVectorFiles, isVectorFile, svgTextFile } from './vector-import.js';

// ---- images: paste (Ctrl+V), drag files onto the drawing, or the Image button

export const imagepick = Object.assign(document.createElement('input'), { id: 'imagepick', type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/gif,image/webp,application/pdf,image/svg+xml,.png,.jpg,.jpeg,.pdf,.svg' });

// Each file becomes an image of the drawing and an object. `at`: the center (in drawing coordinates);
// null = the middle of the screen. Natural size, but fitting in ~60% of the screen; with the
// proportions padlock closed (stretching doesn't distort; it can be opened on the frame padlock).
let imageBusy = 0;
export async function insertImages(files, at) {
  if (!activeLayerOK()) return;
  if (focus?.shape) return toast('Images cannot join a combined shape');
  const made = [];
  let step = 0;
  imageBusy++;
  try {
    for (const f of files) {
      toast(`Reading ${f.name || 'the image'}…`);
      let r;
      try { r = await readImage(f); } catch (e) { toast(`Could not read ${f.name || 'the image'}: ${e && e.message ? e.message : e}`); continue; }
      const id = imageId(r.d), im = { d: r.d, w: r.w, h: r.h };
      seenImages.set(id, im);
      const k = Math.min(1, (0.6 * window.innerWidth) / S.view.k / r.dw, (0.6 * window.innerHeight) / S.view.k / r.dh);
      const w = r2(r.dw * k), h = r2(r.dh * k), c = at || toWorld(window.innerWidth / 2, window.innerHeight / 2);
      const o = {
        id: uid(), type: 'image', ...newProps(), img: id, x: r2(c.x - w / 2 + step), y: r2(c.y - h / 2 + step), w, h, slock: true,
        stroke: 'none', fill: 'none', sw: S.style.sw, dash: 'solid', op: 1,
      };
      step += 20 / S.view.k;
      if (!addNew([o], imageOf(S.doc, id) ? [] : [{ k: 'img', id, im }])) { toast('Could not add the image (too large for this drawing?)'); continue; }
      made.push(o.id);
      if (r.pages > 1) toast(`PDF with ${r.pages} pages: only the first page was added`);
    }
  } finally { imageBusy--; }
  if (made.length) {
    setTool('select');
    select(made.filter((id) => S.doc.objects[id]));
    toast(made.length === 1 ? 'Image added: drag the corners to resize (the padlock on the frame keeps the proportions)' : `${made.length} images added`);
  }
}

// Dropped or pasted files: drawings (SVG, PDF, Illustrator, xfig) come in as shapes, the rest (and a drawing that
// could not be read as shapes) as pictures
export async function insertFiles(files, at) {
  const vec = files.filter(isVectorFile), rest = files.filter((f) => !isVectorFile(f));
  const failed = vec.length ? await importVectorFiles(vec, at, pasteZibzo) : [];
  const pics = [...failed.filter(isImageFile), ...rest.filter(isImageFile)];
  if (pics.length) return insertImages(pics, at);
}

// ---- copy and paste with other programs (the system clipboard)
// Copy (Ctrl+C, or the right-click menu) puts on the clipboard, all at once:
//   - the objects in zibzo format (JSON, in a comment of the text/html): pasting into another
//     drawing, another tab or another computer, they come back editable, with their images;
//   - a PNG image of the selection (2×, transparent background), to paste into any program;
//   - the SVG of the selection, where the browser allows (Chrome, Edge);
//   - as text: the selected texts, or "zibzo: N objects".
// No browser allows putting a PDF on the clipboard: the menu has "Save selection as PDF".
// Paste: zibzo objects > drawings (SVG, PDF, xfig: become editable shapes, see vector-import.js) > images (PNG,
// JPG) > SVG as text (shapes too) > text (becomes a text object). With none of these, Ctrl+V pastes what was copied here.
// A drawing that can't be read as shapes comes in as a picture.
const CLIP_TAG = 'zibzo-clip';
const b64utf8 = (s) => { const u = new TextEncoder().encode(s); let b = ''; for (let i = 0; i < u.length; i += 0x8000) b += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(b); };
const utf8b64 = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new TextDecoder().decode(u); }; // (a plain loop: Uint8Array.from with a function took ½ s on a big paste)
const readDataURL = (blob) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(blob); });

// the selection and the shapes kept in the combined ones within it
// (only a combined shape keeps shapes: asking every object walked the whole drawing once per object)
export function selectionObjects() {
  const out = [], seen = new Set();
  const add = (o) => { if (seen.has(o.id)) return; seen.add(o.id); out.push(o); if (isLive(o)) for (const m of membersOf(S.doc, o.id)) add(m); };
  selected().forEach(add);
  return out;
}
// the selection as a drawing of its own (for the PDF, PNG, drag-out files); seen = true also brings the masks of the
// groups around the selection (never drawn: they only cut), so pieces picked inside a masked group come out as seen
// (not in a tab of its own, where a piece is seen whole)
export function selectionDoc(objs, seen = true) {
  const objects = Object.fromEntries(objs.map((o) => [o.id, o]));
  if (seen && !focus) for (const o of objs) for (const m of masksOf(S.doc, o)) objects[m.id] ||= m;
  return { ...S.doc, bg: 'none', objects };
}

// the SVG painted on a canvas -> PNG (Blob)
async function selectionPNG(doc, scale = 2) {
  await fontsReady();
  const box = drawingBox(doc);
  const k = Math.min(scale, 4096 / box.w, 4096 / box.h, Math.sqrt(8e6 / (box.w * box.h)));
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (Object.values(doc.objects).some((o) => o.type === 'image')) await new Promise((r) => setTimeout(r, 250)); // Safari still opening the images
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('could not create the image'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

// e: the 'copy' event (Ctrl+C) or null (cut from the keyboard). Returns false with no selection.
function copyToClipboard(e) {
  const objs = selectionObjects();
  if (!objs.length) return false;
  S.ui.clipboard = selected().map((o) => detach(clone(o)));
  const images = {};
  for (const o of objs) if (o.type === 'image' && imageOf(S.doc, o.img)) images[o.img] = imageOf(S.doc, o.img);
  const json = JSON.stringify({ format: CLIP_TAG, version: 1, room, objects: objs.map((o) => detach(clone(o))), images });
  const doc = selectionDoc(objs), box = drawingBox(doc);
  const texts = objs.filter((o) => o.type === 'text' && !o.cmp).sort((a, b) => a.y - b.y || a.x - b.x).map((o) => o.text).join('\n');
  const label = texts || `zibzo: ${S.sel.size} object${S.sel.size === 1 ? '' : 's'}`;
  const html = (png) => `<meta charset="utf-8"><!--${CLIP_TAG}:${b64utf8(json)}-->` + (png ? `<img src="${png}" width="${Math.round(box.w)}" height="${Math.round(box.h)}" alt="zibzo drawing">` : '');
  // right in the event (every browser): the text and the objects; the image comes right after, if possible
  if (e && e.clipboardData) {
    e.clipboardData.setData('text/plain', label);
    e.clipboardData.setData('text/html', html(''));
    e.preventDefault();
  }
  if (!navigator.clipboard?.write || !window.ClipboardItem) return true;
  const png = selectionPNG(doc);
  const parts = {
    'text/plain': new Blob([label], { type: 'text/plain' }),
    'text/html': png.then(readDataURL, () => '').then((d) => new Blob([html(d)], { type: 'text/html' })),
    'image/png': png,
  };
  if (ClipboardItem.supports?.('image/svg+xml')) parts['image/svg+xml'] = fontsReady().then(() => embeddedFontCSS(doc)).then((fontCSS) => new Blob([toSVG(doc, { fontCSS })], { type: 'image/svg+xml' }));
  let item;
  try { item = new ClipboardItem(parts); } catch { return true; }
  navigator.clipboard.write([item]).catch(() => {
    // without the image (the browser refused): at least the text and the objects
    if (e) return;
    navigator.clipboard.write([new ClipboardItem({ 'text/plain': parts['text/plain'], 'text/html': new Blob([html('')], { type: 'text/html' }) })]).catch(() => toast('The browser did not allow copying to the clipboard'));
  });
  return true;
}
function copySelection() {
  if (!S.sel.size) return;
  // via the 'copy' event (works in every browser, inside the tap)
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  if (!ok) copyToClipboard(null);
  toast(S.sel.size === 1 ? 'Copied: paste here, in another drawing or in another program' : `${S.sel.size} objects copied`);
}
export function cutSelection() {
  if (!S.sel.size || !copyToClipboard(null)) return;
  deleteSelection();
}

// what came from the clipboard: { html, text, svg, files }; at = where (null = middle of the screen)
function clipPayload(html) {
  const m = html && new RegExp(`<!--${CLIP_TAG}:([A-Za-z0-9+/=]+)-->`).exec(html);
  if (!m) return null;
  try { const d = JSON.parse(utf8b64(m[1])); return d && d.format === CLIP_TAG && Array.isArray(d.objects) ? d : null; } catch { return null; }
}
const looksSvg = (t) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(t || '');
export function pasteZibzo(d, at) {
  if (!activeLayerOK()) return;
  for (const [id, im] of Object.entries(d.images || {})) if (im && typeof im.d === 'string' && !seenImages.has(id)) seenImages.set(id, { d: im.d, w: im.w, h: im.h });
  const pool = { objects: {} };
  for (const o of d.objects) if (o && typeof o.id === 'string' && !Object.hasOwn(pool.objects, o.id)) pool.objects[o.id] = o;
  const tops = Object.values(pool.objects).filter((o) => !o.cmp || !pool.objects[o.cmp]);
  if (!tops.length) return;
  let dx = 20 / S.view.k, dy = 20 / S.view.k;
  // from another drawing (or from the menu, at a point): the center of the copies goes to the middle of the screen / the point
  if (at || d.room !== room) {
    const b = drawingBox({ ...S.doc, objects: Object.fromEntries(tops.map((o) => [o.id, o])) }, 0);
    const c = at || toWorld(window.innerWidth / 2, window.innerHeight / 2);
    dx = r2(c.x - (b.x + b.w / 2));
    dy = r2(c.y - (b.y + b.h / 2));
  }
  addCopies(tops, dx, dy, pool);
}
function pasteText(text, at) {
  if (!activeLayerOK()) return;
  if (focus?.shape) return toast('Text cannot join a combined shape');
  const t = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, 5000);
  if (!t.trim()) return;
  const c = at || toWorld(window.innerWidth / 2, window.innerHeight / 2);
  const n = { id: uid(), type: 'text', ...newProps(), x: r2(c.x), y: r2(c.y), size: S.text.size, text: t, ...styleFor('text'), ...textStyleNew() };
  if (addNew([n])) { setTool('select'); select([n.id], false); toast('Text pasted: double-click it to edit'); }
}
function pasteFrom(src, at) {
  const d = clipPayload(src.html);
  if (d) return pasteZibzo(d, at);
  if (src.files.length) return insertFiles(src.files, at);
  const svgText = src.svg || (looksSvg(src.text) ? src.text : '');
  if (svgText) return insertFiles([svgTextFile(svgText)], at);
  if (src.text && src.text.trim()) return pasteText(src.text, at);
  if (S.ui.clipboard.length) return addCopies(S.ui.clipboard, 20 / S.view.k, 20 / S.view.k);
  toast('Nothing to paste');
}
// Paste from the menu: the browser asks permission to read the clipboard (in Safari, a
// "Paste" button). Refused or not supported: pastes what was copied here.
async function pasteMenu(at) {
  const src = { html: '', text: '', svg: '', files: [] };
  try {
    if (!navigator.clipboard?.read) throw new Error('no read');
    for (const it of await navigator.clipboard.read()) {
      for (const type of it.types) {
        const get = () => it.getType(type);
        if (type === 'text/html') src.html ||= await (await get()).text();
        else if (type === 'text/plain') src.text ||= await (await get()).text();
        else if (type === 'image/svg+xml') src.svg ||= await (await get()).text();
        else if (/^image\/|^application\/pdf$/.test(type)) {
          const b = await get(), f = new File([b], 'pasted.' + (type.split('/')[1] || 'png'), { type });
          if (isImageFile(f) || isVectorFile(f)) src.files.push(f);
        }
      }
    }
  } catch {
    if (S.ui.clipboard.length) return addCopies(S.ui.clipboard, 20 / S.view.k, 20 / S.view.k);
    return toast('The browser did not allow reading the clipboard: use Ctrl+V (⌘V)');
  }
  // the PNG that comes with our objects is not taken as an image
  if (clipPayload(src.html)) src.files = [];
  pasteFrom(src, at);
}

// the selection in a PDF (browsers don't allow a PDF on the clipboard)
async function exportSelectionPDF() {
  const objs = selectionObjects();
  if (!objs.length) return;
  await fontsReady();
  const doc = selectionDoc(objs);
  saveFile([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], 'application/pdf', 'pdf');
}

// Drag the selection as a PDF into another program (Pages, Keynote, Word, Finder, desktop),
// as in LaTeXiT. The PDF is made beforehand (the drag waits for nothing) and appears on a label that
// is dragged out of the browser: Chrome and Edge deliver a .pdf file (DownloadURL). In
// Safari and Firefox this doesn't exist: tapping the label downloads the PDF.
let dragChip = null;
function closeDragChip() {
  if (!dragChip) return;
  const { div, url } = dragChip;
  dragChip = null;
  div.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// whole: the whole drawing (like Download → PDF, with the background); otherwise only the selection
async function dragOutPDF(x, y, whole = false) {
  const objs = whole ? null : selectionObjects();
  if (whole ? !Object.values(exportDoc().objects).some((o) => !o.cmp) : !objs.length) return toast('The drawing is empty');
  closeDragChip();
  await fontsReady();
  const doc = whole ? exportDoc() : selectionDoc(objs);
  const blob = new Blob([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], { type: 'application/pdf' });
  const name = ((room || 'drawing').replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing') + (whole ? (focus ? '-object' : '') : '-selection') + '.pdf';
  const url = URL.createObjectURL(blob), drag = await dragFileURL(blob);
  const div = document.createElement('div');
  div.style.cssText = `position:fixed;z-index:50;left:${clamp(x, 8, window.innerWidth - 300)}px;top:${clamp(y, 8, window.innerHeight - 80)}px;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:var(--popup);color:var(--popup-text);font:14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3);user-select:none;-webkit-user-select:none`;
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.draggable = true;
  a.title = 'Drag this to Pages, Keynote, Word, the Finder or the desktop; click to download';
  a.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;cursor:grab';
  a.innerHTML = '<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true"><path d="M2 1h12l6 6v18H2z" fill="#fff"/><path d="M14 1v6h6" fill="none" stroke="#0667C2" stroke-width="1.5"/><text x="11" y="20" font-size="7" font-weight="bold" text-anchor="middle" fill="#c00" font-family="sans-serif">PDF</text></svg>';
  a.appendChild(document.createTextNode(name));
  a.addEventListener('dragstart', (e) => {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `application/pdf:${name}:${drag || url}`);
  });
  a.addEventListener('dragend', (e) => { if (e.dataTransfer && e.dataTransfer.dropEffect !== 'none') toast('PDF handed over'); });
  a.addEventListener('click', () => setTimeout(closeDragChip, 500));
  const hint = document.createElement('span');
  hint.textContent = 'drag out';
  hint.style.opacity = '0.75';
  const x0 = document.createElement('button');
  x0.textContent = '×';
  x0.title = 'Close';
  x0.style.cssText = 'border:0;background:none;color:inherit;font-size:20px;cursor:pointer;padding:0 4px';
  x0.onclick = closeDragChip;
  div.append(a, hint, x0);
  document.body.appendChild(div);
  dragChip = { div, url };
  toast('Drag the PDF label to another program (Chrome/Edge); in Safari or Firefox, click it to download');
}

// ---- right-click menu (on a tablet: hold the finger still on the drawing)
function contextMenu(x, y) {
  const id = objectAt(document.elementFromPoint(x, y));
  const o = id && S.doc.objects[id];
  if (o && !S.sel.has(id) && (pickable(o) || (o.lock && inFocus(o))) && usable(layerOf(o.layer))) select([id]);
  const at = toWorld(x, y), objs = selected(), n = objs.length;
  const items = [];
  if (n) items.push(['Cut  (Ctrl+X)', cutSelection], ['Copy  (Ctrl+C)', copySelection]);
  items.push(['Paste  (Ctrl+V)', () => pasteMenu(at)]);
  if (Object.values(S.doc.objects).length) items.push(!canDragOut() ? ['Save whole drawing as PDF', exportPDF] : ['Drag whole drawing as PDF…', () => dragOutPDF(x, y, true)]);
  if (n) {
    items.push(['Duplicate  (Ctrl+D)', duplicate], ['Delete', deleteSelection], ['Bring to front', () => reorder(true)], ['Send to back', () => reorder(false)]);
    const one = !!selUnit(objs);
    if (n > 1 && !one) items.push(['Group  (Ctrl+G)', groupSelection]);
    if (hasUnits(objs)) items.push(['Ungroup  (Ctrl+Shift+G)', ungroupSelection]);
    items.push([objs.every((q) => q.lock) ? 'Unlock' : 'Lock  (Ctrl+Shift+L)', lockSelection]);
    if (o || n === 1) items.push(['Copy style', () => copyStyleFrom(o && S.sel.has(o.id) ? o : objs[0])]);
    items.push(['Copy object (make a button)', () => copyObjectFrom([...S.sel])]);
    if (canDragOut()) items.push(['Drag selection as PDF…', () => dragOutPDF(x, y)]);
    items.push(['Save selection as PDF', exportSelectionPDF]);
    items.push(['Shortcuts on the selection…', () => dragOutMenu(x + 4, y + 4)]);
  } else if (anyLocked()) items.push(['Unlock all  (Ctrl+Shift+L)', lockSelection]);
  openPopup(x + 4, y + 4, items, 250);
}
let lastTouch = 0, longPress = null;
// the menu only over the drawing: on palettes, tabs and panels, nothing. The event target doesn't help (the
// palette captures the pointer and the event arrives as if from the svg): what counts is what is under the point.
const overUI = (t) => !t || !svg.contains(t) || !!findUI(t) || G.menu.contains(t) || G.top.contains(t);
function onCanvas(x, y) {
  if (Date.now() - uiDownAt < 1500) return false; // the button was pressed on a palette (it may have redrawn)
  return !overUI(document.elementFromPoint(x, y));
}
// where the (right) button went down, before the palette captured the pointer
let uiDownAt = 0;

// what runs when the page opens (app.js calls this, in the usual order)
export function initClipboard() {
  imagepick.style.display = 'none';
  document.body.appendChild(imagepick);
  imagepick.onchange = () => {
    const files = [...(imagepick.files || [])];
    imagepick.value = '';
    if (files.length) insertImages(files, null);
  };

  // (S.ui.internalPaste: see the state, up above)
  document.addEventListener('paste', (e) => {
    if (S.ui.editing || document.querySelector('dialog[open]')) return;
    const t = document.activeElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const html = cd.getData('text/html'), text = cd.getData('text/plain');
    const files = clipPayload(html) ? [] : [...(cd.files || [])].filter((f) => isImageFile(f) || isVectorFile(f));
    if (!files.length && cd.items) for (const it of cd.items) if (it.kind === 'file') { const f = it.getAsFile(); if (f && (isImageFile(f) || isVectorFile(f))) files.push(f); }
    const svgItem = cd.items && [...cd.items].find((it) => it.kind === 'string' && it.type === 'image/svg+xml');
    if (!clipPayload(html) && !files.length && !svgItem && !(text && text.trim())) return; // nothing: Ctrl+V pastes the internal copy
    e.preventDefault();
    clearTimeout(S.ui.internalPaste); // what came from outside wins over the internal copy
    S.ui.internalPaste = 0;
    const src = { html, text, svg: cd.getData('image/svg+xml'), files };
    if (svgItem && !src.svg && !files.length && !clipPayload(html)) svgItem.getAsString((s) => pasteFrom({ ...src, svg: s }, null));
    else pasteFrom(src, null);
  });
  document.addEventListener('copy', (e) => {
    if (S.ui.editing || document.querySelector('dialog[open]') || !S.sel.size) return;
    const t = document.activeElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    copyToClipboard(e);
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDragChip(); });
  svg.addEventListener('pointerdown', closeDragChip);
  window.addEventListener('pointerdown', (e) => { uiDownAt = overUI(e.target) || overUI(document.elementFromPoint(e.clientX, e.clientY)) ? Date.now() : 0; }, true);
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (Date.now() - lastTouch < 900 || !onCanvas(e.clientX, e.clientY)) return; // the finger: see below
    if (S.ui.editing) return;
    contextMenu(e.clientX, e.clientY);
  });
  // hold the finger still (without moving) on the drawing, with the select arrow or the finger panning the screen
  window.addEventListener('pointerdown', (e) => {
    if (longPress) { clearTimeout(longPress.timer); longPress = null; }
    if (e.pointerType !== 'touch') return;
    lastTouch = Date.now();
    if (!svg.contains(e.target) || !onCanvas(e.clientX, e.clientY) || S.ui.popup || S.ui.editing) return;
    if (S.tool !== 'select' && S.fingerDraws) return;
    const lp = { id: e.pointerId, x: e.clientX, y: e.clientY };
    lp.timer = setTimeout(() => {
      if (longPress !== lp || S.ui.pinch) return;
      longPress = null;
      if (S.ui.action && S.ui.actionPointer === lp.id) cancelAction();
      contextMenu(lp.x, lp.y);
    }, 600);
    longPress = lp;
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (longPress && e.pointerId === longPress.id && Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > 10) { clearTimeout(longPress.timer); longPress = null; }
  }, true);
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => {
    if (e.pointerType === 'touch') lastTouch = Date.now();
    if (longPress && e.pointerId === longPress.id) { clearTimeout(longPress.timer); longPress = null; }
  }, true);
}
