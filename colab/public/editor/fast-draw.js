// Fast drawing while a gesture is in progress (move, resize, rotate, lens, sliders), for "heavy" objects: a texture,
// a surface lens (noise, dew, pores) or a bent pattern can take tens of thousands of pieces, too slow to redo on
// every frame.
//   - Moving, resizing or rotating: the object is shown as a picture of itself (made once, when the gesture starts or
//     when the object is selected), stretched to its new box. The picture keeps the transparency.
//   - Any other change (lens, noise, spacing...), where the drawing really changes: drawn again with the light
//     "pre-deploy" detail of the textures (far fewer pieces).
//   - When the gesture ends and the pointer has been still for a moment, the object is drawn again in full.
import { GEO, isTexture, localBox, boxCenter } from '../shared.js';
import { hasSurface } from '../surface.js';
import { setTextureDetail, textureDetail } from '../textures.js';
import { el, setAttrs } from '../ui.js';
import { S } from './state.js';
import { drawObject, nodes } from './render.js';

const SETTLE = 400; // ms after the end of the gesture before the full drawing comes back
const MAX_SIDE = 2048; // the picture's largest side, in pixels

const active = new Set(); // ids in a gesture (or waiting for the full drawing after it)
const snaps = new Map(); // id -> { key, o, R, url, img (the <image> element), pending }
let settleTimer = 0;

// an object whose drawing is costly
export function heavy(o) {
  if (!o || o.type === 'text' || o.type === 'tex' || o.type === 'image') return false;
  const pat = o.hatch && o.hatch !== 'solid';
  return (pat && (isTexture(o.hatch) || o.hatch === 'tile')) || hasSurface(o) || (pat && (o.wp?.length > 0 || o.gw?.length > 0));
}
const FAST_TYPES = new Set(['rect', 'ellipse', 'bezier', 'path']);

export const inGesture = (id) => active.has(id);

export function gestureStart(ids) {
  clearTimeout(settleTimer);
  settleTimer = 0;
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (!heavy(o)) continue;
    active.add(id);
    warm(o);
  }
}
export function gestureEnd() {
  if (!active.size) return;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settle, SETTLE);
}
// (a gesture whose end is not committed at once, e.g. a slider's: the lifted pointer ends it too)
addEventListener('pointerup', () => gestureEnd());
addEventListener('pointercancel', () => gestureEnd());
function settle() {
  settleTimer = 0;
  const ids = [...active];
  active.clear();
  for (const id of ids) {
    drop(id);
    const o = S.doc.objects[id], g = nodes.get(id);
    if (o && g) drawObject(o, g);
  }
  // the selection's pictures again, for the next gesture
  queueWarm();
}

// the picture of an object (as it is drawn now), made in the background
function warm(o) {
  if (!FAST_TYPES.has(o.type)) return;
  const g = nodes.get(o.id);
  if (!g || g._fast) return;
  const key = JSON.stringify(o) + '|' + S.view.k;
  const s = snaps.get(o.id);
  if (s && s.key === key) return;
  drop(o.id);
  let bb;
  try { bb = g.getBBox(); } catch { return; }
  if (!(bb.width > 0 && bb.height > 0)) return;
  const m = (o.sw || 0) + 6;
  const R = { x: bb.x - m, y: bb.y - m, w: bb.width + 2 * m, h: bb.height + 2 * m };
  const k = Math.min((S.view.k || 1) * (devicePixelRatio || 1), MAX_SIDE / Math.max(R.w, R.h));
  const W = Math.max(1, Math.round(R.w * k)), H = Math.max(1, Math.round(R.h * k));
  // the object's own elements, without the touch areas and the masks' clips (they stay on the <g>)
  const c = g.cloneNode(true);
  const kids = [...g.children], mi = g._mdefs ? kids.indexOf(g._mdefs) : -1;
  [...c.children].forEach((e, i) => { if (i === mi || e.classList.contains('hit') || e.classList.contains('thit') || e.classList.contains('fastsnap')) e.remove(); });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${R.x} ${R.y} ${R.w} ${R.h}" width="${W}" height="${H}">${c.innerHTML}</svg>`;
  const entry = { key, o: { ...o }, R, url: null, img: null, pending: true };
  snaps.set(o.id, entry);
  const src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const im = new Image();
  im.onload = () => {
    URL.revokeObjectURL(src);
    if (snaps.get(o.id) !== entry) return;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    cv.getContext('2d').drawImage(im, 0, 0, W, H);
    cv.toBlob((b) => {
      if (!b || snaps.get(o.id) !== entry) return;
      entry.url = URL.createObjectURL(b);
      entry.pending = false;
      // a gesture already going on: switch to the picture now
      const cur = S.doc.objects[o.id], gg = nodes.get(o.id);
      if (active.has(o.id) && cur && gg) drawObject(cur, gg);
    });
  };
  im.onerror = () => { URL.revokeObjectURL(src); if (snaps.get(o.id) === entry) snaps.delete(o.id); };
  im.src = src;
}
function drop(id) {
  const s = snaps.get(id);
  if (!s) return;
  snaps.delete(id);
  if (s.url) URL.revokeObjectURL(s.url);
  const g = nodes.get(id);
  if (g) unfast(g);
}
function unfast(g) {
  if (!g._fast) return;
  g._fast = false;
  for (const e of g.children) if (!e.classList.contains('fastsnap')) e.style.display = '';
  g.querySelector(':scope > image.fastsnap')?.remove();
}

// pictures of the selected heavy objects, made when the page is idle (so a gesture can start with them ready)
let warmQueued = false;
export function queueWarm() {
  if (warmQueued) return;
  warmQueued = true;
  (window.requestIdleCallback || setTimeout)(() => {
    warmQueued = false;
    for (const id of S.sel) { const o = S.doc.objects[id]; if (heavy(o) && !active.has(id)) warm(o); }
  });
}

// the change from the picture's object to o is only a move, a resize or a rotation (and the pattern's size and
// offset following along): the picture, stretched, shows it
const MOVE_ONLY = new Set(['hox', 'hoy', 'hgap', 'hw', 'hts']);
function affine(a, o) {
  if (a.type !== o.type) return false;
  const geo = new Set(GEO[o.type]);
  let moved = false, pat = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(o)])) {
    if (JSON.stringify(a[k]) === JSON.stringify(o[k])) continue;
    if (geo.has(k)) moved = true;
    else if (MOVE_ONLY.has(k)) pat = true;
    else return false;
  }
  return moved || !pat;
}

// Called by drawObject first: true when the object was drawn here (as its picture). Otherwise, during a gesture,
// it returns 'lite' (draw it with the light detail) or false (as usual).
export function fastDraw(o, g) {
  if (!active.has(o.id) || g._id !== o.id) { if (g._fast) unfast(g); return false; }
  const s = snaps.get(o.id);
  if (!s || s.pending || !affine(s.o, o)) { if (g._fast) unfast(g); return 'lite'; }
  const b0 = localBox(s.o), b1 = localBox(o);
  const fx = b0.w > 0.01 ? b1.w / b0.w : 1, fy = b0.h > 0.01 ? b1.h / b0.h : 1;
  const M = [fx, 0, 0, fy, b1.x - fx * b0.x, b1.y - fy * b0.y];
  if (!g._fast) {
    for (const e of g.children) if (e !== g._mdefs) e.style.display = 'none';
    s.img = el('image', { class: 'fastsnap', href: s.url, x: s.R.x, y: s.R.y, width: s.R.w, height: s.R.h, preserveAspectRatio: 'none', 'pointer-events': 'none' }, g);
    g._fast = true;
  }
  setAttrs(s.img, { transform: `matrix(${M.map((v) => +v.toFixed(6)).join(' ')})` });
  const c = boxCenter(b1);
  setAttrs(g, { transform: o.rot ? `rotate(${+o.rot.toFixed(2)} ${+c.x.toFixed(2)} ${+c.y.toFixed(2)})` : null });
  return true;
}

// runs f with the light texture detail
export function withLite(f) {
  const was = textureDetail();
  if (was === 'lite') return f();
  setTextureDetail('lite');
  try { return f(); } finally { setTextureDetail(was); }
}
