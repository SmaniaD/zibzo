// import/index.js — opens a vector drawing from another program (SVG, PDF, Illustrator .ai, xfig .fig) as
// editable zibzo objects. The formats' readers are in this folder; this module picks one by the file's name or
// content, and turns the embedded pictures into zibzo images.
//   importVector(file, opts) -> { objects (ready for pasteZibzo), images: {id: {d, w, h}}, notes, kind, pages, W, H,
//                                levels: null | [{ key, name }] back to front (objects' `layer` = key; xfig depths) }
// opts: page (PDF page, from 1), pdfjs: () => Promise<{ lib, base }> (loads pdf.js), encodeImage (pdf.js image ->
// data URL; browser only), typeset (text -> its formulas, for xfig's LaTeX texts; browser only).

import { MAX_IMAGE_CHARS, imageId } from '../shared.js';
import { LAYER, finish } from './common.js';
import { importSVG } from './svg.js';
import { importFig } from './fig.js';
import { importPDF } from './pdf.js';

export { LAYER };
const ext = (f) => (/\.([a-z0-9]+)$/i.exec(f?.name || '') || [])[1]?.toLowerCase() || '';

// which reader, from the name and the first bytes; null = not a vector drawing zibzo reads
export function vectorKind(name, head) {
  const e = (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1]?.toLowerCase() || '';
  const h = String(head || '').replace(/^﻿/, '');
  if (/^%PDF-/.test(h)) return 'pdf';
  if (/^#FIG\s/.test(h)) return 'fig';
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(h)) return 'svg';
  if (e === 'svg' || e === 'svgz') return 'svg';
  if (e === 'fig') return 'fig';
  if (e === 'pdf' || e === 'ai') return /^%!PS/.test(h) ? null : 'pdf'; // (old Illustrator files are PostScript)
  return null;
}
export const isVectorName = (name) => /\.(svg|pdf|ai|fig)$/i.test(name || '');

// pixel size of a PNG or JPEG data URL (null: not one of those)
export function dataURLSize(d) {
  const m = /^data:image\/(png|jpe?g);base64,(.*)$/i.exec(d || '');
  if (!m) return null;
  const b64 = m[2].slice(0, 87380).replace(/[^A-Za-z0-9+/]/g, '');
  let head;
  try { head = atob(b64.slice(0, b64.length - (b64.length % 4))); } catch { return null; }
  const b = (i) => head.charCodeAt(i) & 255;
  if (m[1].toLowerCase() === 'png') return head.length > 24 ? { w: (b(16) << 24 | b(17) << 16 | b(18) << 8 | b(19)) >>> 0, h: (b(20) << 24 | b(21) << 16 | b(22) << 8 | b(23)) >>> 0 } : null;
  for (let i = 2; i + 9 < head.length;) {
    if (b(i) !== 0xff) return null;
    const mk = b(i + 1), len = (b(i + 2) << 8) | b(i + 3);
    if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) return { h: (b(i + 5) << 8) | b(i + 6), w: (b(i + 7) << 8) | b(i + 8) };
    i += 2 + len;
  }
  return null;
}

// an image on the unit square under matrix M (rows top to bottom) -> a zibzo image object
function imageObject(img, M, op, base) {
  const ux = M[0], uy = M[1], vx = M[2], vy = M[3];
  const mirror = ux * vy - uy * vx < 0;
  const w = Math.hypot(ux, uy), h = Math.hypot(vx, vy);
  if (!(w > 0.01 && h > 0.01)) return null;
  const c = [M[0] * 0.5 + M[2] * 0.5 + M[4], M[1] * 0.5 + M[3] * 0.5 + M[5]];
  // mirrored: the image flips (in its own frame), and its x axis runs the other way
  const ax = mirror ? [-ux, -uy] : [ux, uy];
  let rot = (Math.atan2(ax[1], ax[0]) * 180) / Math.PI;
  rot = ((((rot + 180) % 360) + 360) % 360) - 180;
  const r2 = (v) => Math.round(v * 100) / 100;
  const o = { ...base, type: 'image', img, x: r2(c[0] - w / 2), y: r2(c[1] - h / 2), w: r2(w), h: r2(h), slock: true, stroke: 'none', fill: 'none', sw: 1, dash: 'solid', op: Math.max(0.02, op ?? 1) };
  if (Math.abs(rot) > 0.01) o.rot = r2(rot);
  if (mirror) o.flip = true;
  return o;
}

export async function importVector(file, { page = 1, pdfjs = null, encodeImage = null, typeset = null } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const kind = vectorKind(file.name, head);
  if (!kind) throw new Error('not an SVG, PDF or xfig drawing');
  let r;
  if (kind === 'svg') r = importSVG(new TextDecoder('utf-8').decode(bytes));
  else if (kind === 'fig') r = importFig(new TextDecoder('latin1').decode(bytes));
  else {
    if (!pdfjs) throw new Error('PDF reading is not available here');
    const { lib, base } = await pdfjs();
    r = await importPDF(bytes, lib, { base, page, encodeImage });
  }
  const images = { ...(r.images || {}) }, notes = new Set(r.notes || []);
  const list = [];
  for (const o of r.objs) {
    if (o.type !== '#image') {
      // xfig LaTeX texts: their $...$ become formulas, where the browser can draw them
      if (o._tex !== undefined) {
        const { _tex, ...rest } = o;
        if (/\$[^$]+\$/.test(rest.text)) {
          if (!typeset) notes.add('LaTeX texts (their formulas stay as code)');
          else { try { const tm = await typeset(rest.text); if (Array.isArray(tm)) rest.tm = tm; } catch { /* stays plain text */ } }
        }
        list.push(rest);
      } else list.push(o);
      continue;
    }
    let id = o.img, im = id && images[id];
    if (!im && o.href) {
      const sz = o.href.length <= MAX_IMAGE_CHARS && dataURLSize(o.href);
      if (!sz || !sz.w || !sz.h) { notes.add('images too large or in other formats'); continue; }
      id = imageId(o.href);
      im = images[id] = { d: o.href, w: sz.w, h: sz.h };
    }
    if (!im) continue;
    const io = imageObject(id, o.M, o.op, o.group ? { group: o.group, grot: 0, ...(o.grots ? { grots: o.grots } : {}) } : {});
    if (io) list.push(io);
  }
  // with levels (xfig depths), no group around the whole drawing: a zibzo group lives in one level
  const levels = r.levels && r.levels.length > 1 ? r.levels : null;
  const objects = finish(list, { wrap: !levels });
  if (!objects.length) throw new Error(notes.size ? `nothing could be read (${[...notes].join(', ')})` : 'the drawing is empty');
  return { objects, images, notes: [...notes], kind: kind === 'pdf' && ext(file) === 'ai' ? 'AI' : kind.toUpperCase(), pages: r.pages || 1, W: r.W, H: r.H, levels };
}
