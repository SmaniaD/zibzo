// editor/vector-import.js — drawings from other programs (SVG, PDF, Illustrator .ai, xfig .fig) come in as
// editable zibzo objects: dropped on the drawing, pasted, or picked with Open > "Import SVG, PDF or xfig…".
// The readers are in public/import/; this module feeds them files and pastes what they make, like a paste
// from another drawing (one group, at the point where it was dropped or in the middle of the screen; an xfig file
// with several depths comes in on new levels, one per depth).

import { MAX_IMAGE_CHARS, MAX_LAYERS, MAX_OBJECTS, imageId, layerIndex } from '../shared.js';
import { importVector, isVectorName, vectorKind } from '../import/index.js';
import { loadPdfjs } from '../images.js';
import { S, focus, panels, tiling, uid } from './state.js';
import { exec, joinUndo, undoSteps } from './ops.js';
import { toast } from './chips.js';
import { activeLayerOK } from './commands.js';
import { textMath } from './textbox.js';

// is this file a vector drawing zibzo reads as shapes? (by name or type; PDF, SVG and xfig)
export const isVectorFile = (f) => !!f && (isVectorName(f.name) || f.type === 'image/svg+xml' || f.type === 'application/pdf' || f.type === 'application/postscript' && /\.ai$/i.test(f.name || ''));

// a pdf.js image (pixels) -> a zibzo image ({ id, im: { d, w, h } }), PNG (JPEG when it has no transparency and PNG is
// too heavy), at most 2400 px on its longest side
const MAX_SIDE = 2400;
function encodeImage(img) {
  try {
    const w = img.width, h = img.height;
    if (!(w > 0 && h > 0)) return null;
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    let alpha = false;
    if (img.bitmap) g.drawImage(img.bitmap, 0, 0, c.width, c.height);
    else if (img.data) {
      // pdf.js kinds: 1 = 1 bit gray (rows padded to bytes), 2 = RGB, 3 = RGBA
      const src = img.data, rgba = new Uint8ClampedArray(w * h * 4);
      if (img.kind === 3) { rgba.set(src.subarray ? src.subarray(0, rgba.length) : src.slice(0, rgba.length)); alpha = true; }
      else if (img.kind === 2) for (let i = 0, j = 0; i < w * h; i++, j += 3) { rgba[4 * i] = src[j]; rgba[4 * i + 1] = src[j + 1]; rgba[4 * i + 2] = src[j + 2]; rgba[4 * i + 3] = 255; }
      else {
        const row = (w + 7) >> 3;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (src[y * row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0, i = 4 * (y * w + x); rgba[i] = rgba[i + 1] = rgba[i + 2] = v; rgba[i + 3] = 255; }
      }
      const t = document.createElement('canvas');
      t.width = w; t.height = h;
      t.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
      g.drawImage(t, 0, 0, c.width, c.height);
    } else return null;
    let d = c.toDataURL('image/png');
    if (d.length > 2.5e6 && !alpha) d = c.toDataURL('image/jpeg', 0.9);
    if (d.length > MAX_IMAGE_CHARS) return null;
    return { id: imageId(d), im: { d, w: c.width, h: c.height } };
  } catch { return null; }
}

const pdfjs = async () => { const { lib, base } = await loadPdfjs(); return { lib, base }; };

// reads the files and pastes them; `at` = where (drawing coordinates), null = the middle of the screen.
// Returns the files that could not be read as shapes (the caller may add them as pictures).
export async function importVectorFiles(files, at, paste) {
  const left = [];
  if (!activeLayerOK()) return left;
  if (focus?.shape) { toast('Drawings cannot join a combined shape'); return left; }
  for (const f of files) {
    toast(`Reading ${f.name || 'the drawing'}…`);
    let r;
    try { r = await importVector(f, { pdfjs, encodeImage, typeset: (t) => textMath(t) }); } catch (e) {
      toast(`${f.name || 'The drawing'}: ${e && e.message ? e.message : e}`);
      left.push(f);
      continue;
    }
    if (Object.keys(S.doc.objects).length + r.objects.length > MAX_OBJECTS) { toast(`${f.name}: too many objects (${r.objects.length}) for this drawing`); continue; }
    const n = r.objects.length, from = undoSteps();
    const made = r.levels && placeLevels(r);
    paste({ format: 'zibzo-clip', room: '#import', objects: r.objects, images: r.images }, at);
    joinUndo(from); // the new levels and the objects: one undo step
    const parts = [made ? `${r.kind}: ${n} object${n === 1 ? '' : 's'} added in ${made} new levels (one per depth)`
      : `${r.kind}: ${n} object${n === 1 ? '' : 's'} added, as one group (Ungroup to edit them one by one)`];
    if (r.levels && !made) parts.push('all in this level (no room for more levels)');
    if (r.pages > 1) parts.push(`page 1 of ${r.pages}`);
    if (r.notes.length) parts.push(`left out: ${r.notes.join(', ')}`);
    toast(parts.join('. '));
  }
  return left;
}

// the file's levels (xfig depths, back to front) become new zibzo levels right above the current one, in the same
// order; the objects move to them. Returns how many were made (0: no room, the objects stay in the current level).
function placeLevels(r) {
  const keys = new Set(r.objects.map((o) => o.layer));
  const levels = r.levels.filter((l) => keys.has(l.key));
  const strip = () => { for (const o of r.objects) o.layer = S.layer; return 0; };
  if (focus || tiling || levels.length < 2 || S.doc.layers.length + levels.length > MAX_LAYERS) return strip();
  const at = layerIndex(S.doc, S.layer) + 1, id = new Map(levels.map((l) => [l.key, uid()]));
  if (!exec(levels.map((l, i) => ({ k: 'ladd', l: { id: id.get(l.key), name: l.name, visible: true, locked: false }, at: at + i })))) return strip();
  for (const o of r.objects) o.layer = id.get(o.layer) || S.layer;
  panels.layers?.refresh();
  return levels.length;
}

// the Open menu's item: pick files
let pick = null;
export function pickVectorFiles(paste) {
  if (!pick) {
    pick = Object.assign(document.createElement('input'), { id: 'vectorpick', type: 'file', multiple: true, accept: '.svg,.pdf,.ai,.fig,image/svg+xml,application/pdf' });
    pick.style.display = 'none';
    document.body.appendChild(pick);
    pick.onchange = () => { const files = [...(pick.files || [])]; pick.value = ''; if (files.length) importVectorFiles(files, null, paste); };
  }
  pick.value = '';
  pick.click();
}

// SVG text (pasted from Inkscape, Illustrator, a web page...) -> a file for the reader
export const svgTextFile = (text) => new File([text], 'pasted.svg', { type: 'image/svg+xml' });
export { vectorKind };
