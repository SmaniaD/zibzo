// Fast drawing while a gesture is in progress (move, resize, rotate, lens, sliders), for "heavy" objects: a texture,
// a surface lens (noise, dew, pores) or a bent pattern can take tens of thousands of pieces, too slow to redo on
// every frame.
//   - Moving, resizing or rotating: the object is shown as a picture of itself (made once, when the gesture starts or
//     when the object is selected), stretched to its new box. The picture keeps the transparency.
//   - Editing its lens or its surface lens (noise, dew, pores): a picture of the object without its lenses, bent
//     by the lens as a mesh of small triangles (as a bent image is drawn): the texture keeps its pieces, only bent.
//   - Other changes that make the texture again (spacing, line width, shuffle, nodes): drawn with the light
//     "pre-deploy" detail of the textures (far fewer pieces).
//   - When the gesture ends and the pointer has been still for a moment, the object is drawn again in full.
import { GEO, arrKey, importCaches, isTexture, lensOf, localBox, boxCenter, setBentStale, tonePreview, toSVG, treeText } from '../shared.js';
import { hasSurface } from '../surface.js';
import { onScreen, setTextureDetail, textureDetail } from '../textures.js';
import { el, setAttrs } from '../ui.js';
import { S, viewHooks } from './state.js';
import { drawObject, nodes } from './render.js';

const SETTLE = 400; // ms after the end of the gesture before the full drawing comes back
const MAX_SIDE = 2048; // the picture's largest side, in pixels

const active = new Map(); // id -> the object when its gesture started (in a gesture, or waiting for the full drawing after it)
const snaps = new Map(); // id -> { key, o, R, url, img (the <image> element), pending }
const flats = new Map(); // id -> the same, of the object without its lenses (for lens editing)
let settleTimer = 0;

// an object whose drawing is costly
export function heavy(o) {
  if (!o || o.type === 'text' || o.type === 'tex' || o.type === 'image') return false;
  const pat = o.hatch && o.hatch !== 'solid';
  return (pat && (isTexture(o.hatch) || o.hatch === 'tile')) || hasSurface(o) || (pat && (o.wp?.length > 0 || o.gw?.length > 0 || o.pnz > 0));
}
const FAST_TYPES = new Set(['rect', 'ellipse', 'bezier', 'path']);

export const inGesture = (id) => active.has(id);
// Many heavy objects in one lens gesture (a noise slider on a whole group): no bent picture per object (hundreds of
// meshes, each thousands of clipped triangles, froze the page); their light drawing is made in the background instead,
// and the selection frame keeps their last bent outline until the gesture ends.
const MESH_MAX = 4;
const crowd = () => active.size > MESH_MAX;
setBentStale((id) => crowd() && active.has(id) && lensOnly(active.get(id), S.doc.objects[id] || {}));

let gestureOn = false;
const moved = new Set(); // heavy objects only moved during the gesture: shown shifted, drawn again at its end
export function gestureStart(ids) {
  clearTimeout(settleTimer);
  settleTimer = 0;
  gestureOn = true;
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (!heavy(o)) continue;
    if (!active.has(id)) active.set(id, { ...o });
    // (its pictures are made beforehand, when it is selected: making them now would slow the gesture's first steps)
    if (!snaps.has(id)) queueWarm();
  }
}
export function gestureEnd() {
  if (!active.size && !moved.size) { gestureOn = false; return; }
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settle, SETTLE);
}
// (a gesture whose end is not committed at once, e.g. a slider's: the lifted pointer ends it too)
addEventListener('pointerup', () => gestureEnd());
addEventListener('pointercancel', () => gestureEnd());
function settle() {
  settleTimer = 0;
  const ids = [...new Set([...active.keys(), ...moved])];
  active.clear();
  moved.clear();
  gestureOn = false;
  tonePreview.clear();
  for (const id of ids) {
    const o = S.doc.objects[id], g = nodes.get(id), s = snaps.get(id);
    // only shifted (shown moved as it was drawn), with nothing that stays put on the page (a pattern, a gradient):
    // its drawing, shifted, is what drawing it again would give (every lens bends in the object's own box)
    if (o && g && shiftedOnly(o, g)) continue;
    // only moved or turned: its pictures stay for the next gesture (warm puts them at the new place)
    if (s && !s.pending && o && g && s.zoom === S.view.k && typeof o.x === 'number' && s.rest === snapRest(o)) unfast(g);
    // reshaped: its full drawing is made in the background; what shows now stays until then (see bgDraw)
    else if (o && g && bgDraw(o, 'full')) continue;
    else drop(id);
    if (o && g) drawObject(o, g);
  }
  // the selection's pictures again, for the next gesture
  queueWarm();
}

function shiftedOnly(o, g) {
  if (!g._dr || g._fast || g._bare || g._id !== o.id || typeof o.x !== 'number' || restKey(o) !== g._dr.rest) return false;
  if (g.getAttribute('clip-path') || g.getAttribute('mask') || unseen(g)) return false;
  const plain = (c) => c === undefined || c === 'none' || (typeof c === 'string' && c[0] === '#');
  return (!o.hatch || o.hatch === 'solid') && plain(o.fill) && plain(o.stroke) && (!o.grad || o.grad === 'none') && !o.hlum;
}

// the picture of an object (as it is drawn now), made in the background
function warm(o) {
  if (!FAST_TYPES.has(o.type)) return;
  const g = nodes.get(o.id);
  if (!g || g._fast || g._bare) return;
  const key = JSON.stringify(o, arrKey) + '|' + S.view.k;
  const s = snaps.get(o.id);
  if (s && s.key === key) return;
  // only moved since its picture was made: the same picture, at the new place
  if (s && s.zoom === S.view.k && typeof o.x === 'number' && s.rest === snapRest(o)) {
    s.R = { ...s.R, x: s.R.x + o.x - s.o.x, y: s.R.y + o.y - s.o.y };
    s.o = { ...o };
    s.key = key;
    warmFlat(o);
    return;
  }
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
  const entry = { key, o: { ...o }, R, url: null, img: null, pending: true, zoom: S.view.k, rest: snapRest(o) };
  snaps.set(o.id, entry);
  raster(svg, W, H, snaps, o.id, entry);
  warmFlat(o);
}
// A loaded image (an SVG) drawn at W × H and packed into a PNG blob. Where the browser can, the image becomes a
// bitmap without a canvas and a Web Worker packs it (png-worker.js), so the page doesn't stall (canvas.toBlob packs
// on the main thread's idle time); otherwise, or if that fails, a canvas and toBlob.
let pngWorker = null, pngOK = typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function' && typeof Worker !== 'undefined', pngN = 0;
const pngJobs = new Map(); // job id -> the fallback (canvas and toBlob) and cb
function toPNG(im, W, H, cb) {
  const plain = () => {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    cv.getContext('2d').drawImage(im, 0, 0, W, H);
    cv.toBlob(cb);
  };
  if (!pngOK) return plain();
  try {
    if (!pngWorker) {
      pngWorker = new Worker(new URL('../png-worker.js', import.meta.url));
      pngWorker.onmessage = ({ data }) => {
        const j = pngJobs.get(data.id);
        pngJobs.delete(data.id);
        if (!j) return;
        if (data.blob) j.cb(data.blob);
        else { pngOK = false; j.plain(); }
      };
      pngWorker.onerror = (e) => {
        pngOK = false;
        e.preventDefault?.();
        for (const j of pngJobs.values()) j.plain();
        pngJobs.clear();
      };
    }
    const id = ++pngN;
    pngJobs.set(id, { plain, cb });
    createImageBitmap(im, { resizeWidth: W, resizeHeight: H }).then((bm) => { if (pngJobs.has(id)) pngWorker.postMessage({ id, bm }, [bm]); }, () => { if (pngJobs.delete(id)) plain(); });
  } catch { pngOK = false; plain(); }
}
// the SVG drawn into a PNG of W × H pixels: entry.url once done (then the object is drawn again if in a gesture)
function raster(svg, W, H, map, id, entry) {
  const src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const im = new Image();
  im.onload = () => {
    URL.revokeObjectURL(src);
    if (map.get(id) !== entry) return;
    toPNG(im, W, H, (b) => {
      if (!b || map.get(id) !== entry) return;
      entry.url = URL.createObjectURL(b);
      entry.pending = false;
      // a gesture already going on: switch to the picture now
      const cur = S.doc.objects[id], gg = nodes.get(id);
      if (active.has(id) && cur && gg) drawObject(cur, gg);
    });
  };
  im.onerror = () => { URL.revokeObjectURL(src); if (map.get(id) === entry) map.delete(id); };
  im.src = src;
}
// the picture of the object without its lenses (own, groups', surface) and its rotation, alone, in its own space
const LENS_KEYS = ['wp', 'gw', 'sf'];
let flatPrep = ''; // the flat picture whose parts the worker is making, or has just made
function warmFlat(o) {
  if (!LENS_KEYS.some((k) => k in o) && !o.hatch) return;
  const key = JSON.stringify(o, arrKey) + '|' + S.view.k;
  const f = flats.get(o.id);
  if (f?.key === key) return;
  if (f && f.zoom === S.view.k && typeof o.x === 'number' && f.rest === snapRest(o)) {
    f.R = { ...f.R, x: f.R.x + o.x - f.o.x, y: f.R.y + o.y - f.o.y };
    f.o = { ...o };
    f.key = key;
    return;
  }
  dropFlat(o.id);
  const flat = { ...o, wp: [], gw: [], rot: 0 };
  delete flat.sf;
  // (its bent parts, a pattern noise: made in the background first, then this runs again)
  if (flatPrep !== key) {
    const id = o.id;
    if (bgPrep(flat, () => { const cur = S.doc.objects[id]; if (cur && JSON.stringify(cur, arrKey) + '|' + S.view.k === key && !active.has(id)) { flatPrep = key; warmFlat(cur); } })) return;
  }
  let svg;
  try { svg = onScreen(() => toSVG({ ...S.doc, objects: { [o.id]: flat } })); } catch { return; }
  const vb = /viewBox="([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)"/.exec(svg);
  if (!vb) return;
  const R = { x: +vb[1], y: +vb[2], w: +vb[3], h: +vb[4] };
  const k = Math.min((S.view.k || 1) * (devicePixelRatio || 1), MAX_SIDE / Math.max(R.w, R.h));
  const W = Math.max(1, Math.round(R.w * k)), H = Math.max(1, Math.round(R.h * k));
  svg = svg.replace(/ width="[\d.]+" height="[\d.]+"/, ` width="${W}" height="${H}"`);
  const entry = { key, o: { ...o }, R, url: null, pending: true, zoom: S.view.k, rest: snapRest(o) };
  flats.set(o.id, entry);
  raster(svg, W, H, flats, o.id, entry);
}
function dropFlat(id) {
  const f = flats.get(id);
  if (!f) return;
  flats.delete(id);
  if (f.url) URL.revokeObjectURL(f.url);
}
// ---- drawing in the background (spec-worker.js). bgDraw(o, detail) asks the worker to draw the object as it is now
// ('full': after a gesture; 'lite': a step of a reshaping gesture) and returns true: the object stays as shown, and
// is drawn when the worker's parts arrive (if it is still the same object; one request at a time per object, the
// latest one waits). False when it can't be done there (no worker, a tiling: its motif is in the drawing): the
// caller draws it at once, as before.
let bgWorker = null, bgOK = typeof Worker !== 'undefined', bgSeq = 0, litNow = null;
const bg = new Map(); // id -> { key, detail, seq, next }
const bgCan = (o) => heavy(o) && o.hatch !== 'tile';
function bgSend(id, job) {
  const seq = ++bgSeq;
  bg.set(id, { ...job, seq, next: null });
  bgWorker.postMessage({ id, seq, o: job.o, detail: job.detail === 'lite' ? 'lite' : onScreen(textureDetail) });
}
function bgDrawNow(id, p) {
  const cur = S.doc.objects[id], g = nodes.get(id);
  if (!cur || !g) return;
  if (p.detail === 'full') {
    // (changed since, or in a gesture again: asked again at its end)
    if (active.has(id)) return;
    if (JSON.stringify(cur, arrKey) !== p.key) { if (g._bare) bgDraw(cur, 'full'); return; } // (still without its pattern: asked again)
    done.add(doneKey(cur));
    if (done.size > 2000) done.clear();
    g._bare = false;
    drop(id);
    drawObject(cur, g);
    queueWarm();
  } else if (active.has(id)) {
    // a step of the gesture, as it was when asked (the pointer may be a little ahead: the next one is on its way)
    litNow = id;
    try { if (g._fast) unfast(g); drawObject(p.o, g); } finally { litNow = null; }
  }
}
// the objects whose costly parts are known to be made (by what they are, wherever they are): drawn at once
const done = new Set(), doneKey = (o) => snapRest(o) + '|' + onScreen(textureDetail);
const preps = new Map(); // request id -> what to do once the worker made an object's parts (bgPrep)
function bgStart() {
  if (bgWorker) return;
  bgWorker = new Worker(new URL('../spec-worker.js', import.meta.url), { type: 'module' });
  bgWorker.onmessage = ({ data }) => {
    if (data.err) { bgOK = false; console.warn('spec worker:', data.err); } else importCaches(data.entries);
    const cb = preps.get(data.id);
    if (cb) { preps.delete(data.id); cb(); return; }
    const p = bg.get(data.id);
    if (!p || p.seq !== data.seq) return;
    bg.delete(data.id);
    const next = p.next;
    if (next && bgOK) bgSend(data.id, next);
    // (a later request waits: this one is drawn only if it is still what the object is)
    queueDraw(data.id, p);
    if (next && !bgOK) queueDraw(data.id, next);
  };
  bgWorker.onerror = (e) => {
    bgOK = false;
    e.preventDefault?.();
    const all = [...bg], cbs = [...preps.values()];
    bg.clear();
    preps.clear();
    for (const [id, p] of all) bgDrawNow(id, p.next || p);
    for (const cb of cbs) cb();
  };
}
// The worker's answers are drawn a few per frame (many objects answered at once, e.g. a whole group after a noise
// slider, would otherwise draw all in one go and stall the page); an object's latest answer replaces an older one.
const drawQ = new Map();
let pumpOn = false;
function queueDraw(id, p) {
  drawQ.delete(id);
  drawQ.set(id, p);
  if (pumpOn) return;
  pumpOn = true;
  requestAnimationFrame(pump);
}
function pump() {
  const t0 = performance.now();
  for (const [id, p] of drawQ) {
    drawQ.delete(id);
    bgDrawNow(id, p);
    if (performance.now() - t0 > 10) break;
  }
  if (drawQ.size) requestAnimationFrame(pump);
  else pumpOn = false;
}
function bgDraw(o, detail) {
  if (!bgOK || !bgCan(o)) return false;
  try {
    bgStart();
    const key = JSON.stringify(o, arrKey), p = bg.get(o.id), job = { key, detail, o: { ...o } };
    if (p && p.key === key && p.detail === detail) return true;
    if (p) p.next = job;
    else bgSend(o.id, job);
    return true;
  } catch { bgOK = false; return false; }
}
// the costly parts of an object that is not the one on the screen (its flat picture's), made in the background: cb
// runs once they are in (or at once, false returned, when that can't be done)
function bgPrep(o, cb) {
  if (!bgOK || !bgCan(o)) return false;
  try {
    bgStart();
    const id = 'prep ' + ++bgSeq;
    preps.set(id, cb);
    bgWorker.postMessage({ id, seq: 0, o, detail: onScreen(textureDetail) });
    return true;
  } catch { bgOK = false; return false; }
}

// what an object's pictures depend on: everything but its place and its turn (the pictures are in its own space,
// before its rotation)
const snapRest = (o) => JSON.stringify({ ...o, x: 0, y: 0, rot: 0, grot: 0, grots: 0 }, arrKey); // (grot, grots: the group frame's angles, not drawn)
// a value unchanged (the same array, or the same contents)
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
// the pictures of an object are made again (its drawing changed by itself: a texture made in the background arrived)
export const dropPictures = (id) => { if (!active.has(id)) drop(id); };
function drop(id) {
  dropFlat(id);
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
  for (const e of g.querySelectorAll(':scope > .fastsnap')) e.remove();
}
const hideKids = (g) => { for (const e of g.children) if (e !== g._mdefs && !e.classList.contains('fastsnap')) e.style.display = 'none'; };

// only these keys changed since the gesture started
const LUM_KEYS = ['hlum', 'hlpts', 'hlang', 'hlk'];
function changedOnly(a, o, keys) {
  if (!a) return false;
  let any = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(o)])) {
    if (same(a[k], o[k])) continue;
    if (keys.includes(k)) any = true;
    else return false;
  }
  return any;
}
// only the lenses changed since the gesture started (and maybe the shape moved: then not)
function lensOnly(a, o) {
  if (!a) return false;
  let lens = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(o)])) {
    if (same(a[k], o[k])) continue;
    if (LENS_KEYS.includes(k)) lens = true;
    else return false;
  }
  return lens;
}
// the flat picture bent by the object's lenses: a mesh of triangles over the picture, each showing it taken by the
// affine map that carries the triangle where the lens puts it, cut to it (as a bent image, see imageMesh in shared.js)
function meshDraw(o, g, f) {
  const lens = lensOf(o), R = f.R;
  g.querySelector(':scope > image.fastsnap')?.remove();
  let m = g.querySelector(':scope > g.fastsnap');
  if (!m) m = el('g', { class: 'fastsnap', 'pointer-events': 'none' }, g);
  if (!lens) { m.innerHTML = `<image href="${f.url}" x="${R.x}" y="${R.y}" width="${R.w}" height="${R.h}" preserveAspectRatio="none"/>`; return; }
  const N = Math.min(32, 4 * lens.n + 4 + (lens.per ? 12 : 0)), P = [];
  for (let j = 0; j <= N; j++) {
    const row = [];
    for (let i = 0; i <= N; i++) { const x = R.x + (i / N) * R.w, y = R.y + (j / N) * R.h; row.push([x, y, ...lens.map(x, y)]); }
    P.push(row);
  }
  const id = `fs-${o.id}`, r = (v) => +v.toFixed(2), parts = [`<defs><image id="${id}" href="${f.url}" x="${R.x}" y="${R.y}" width="${R.w}" height="${R.h}" preserveAspectRatio="none"/>`], uses = [];
  let n = 0;
  const tri = (A, B, C) => {
    const sx1 = B[0] - A[0], sy1 = B[1] - A[1], sx2 = C[0] - A[0], sy2 = C[1] - A[1], det = sx1 * sy2 - sx2 * sy1;
    if (!det) return;
    const dx1 = B[2] - A[2], dy1 = B[3] - A[3], dx2 = C[2] - A[2], dy2 = C[3] - A[3];
    const a = (dx1 * sy2 - dx2 * sy1) / det, c = (dx2 * sx1 - dx1 * sx2) / det, b = (dy1 * sy2 - dy2 * sy1) / det, d = (dy2 * sx1 - dy1 * sx2) / det;
    const M = [a, b, c, d, A[2] - a * A[0] - c * A[1], A[3] - b * A[0] - d * A[1]].map((v) => +v.toFixed(5));
    const cx = (A[2] + B[2] + C[2]) / 3, cy = (A[3] + B[3] + C[3]) / 3;
    const grow = (q) => { const L = Math.hypot(q[2] - cx, q[3] - cy) || 1; return `${r(q[2] + ((q[2] - cx) / L) * 0.8)},${r(q[3] + ((q[3] - cy) / L) * 0.8)}`; };
    parts.push(`<clipPath id="${id}-${n}"><polygon points="${grow(A)} ${grow(B)} ${grow(C)}"/></clipPath>`);
    uses.push(`<g clip-path="url(#${id}-${n})"><use href="#${id}" transform="matrix(${M.join(' ')})"/></g>`);
    n++;
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { tri(P[j][i], P[j][i + 1], P[j + 1][i + 1]); tri(P[j][i], P[j + 1][i + 1], P[j + 1][i]); }
  m.innerHTML = parts.join('') + '</defs>' + uses.join('');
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
const MOVE_ONLY = new Set(['hox', 'hoy', 'hgap', 'hw', 'hts']), UNDRAWN = new Set(['grot', 'grots']); // (the group frame's angles)
function affine(a, o) {
  if (a.type !== o.type) return false;
  const geo = new Set(GEO[o.type]);
  let moved = false, pat = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(o)])) {
    if (same(a[k], o[k]) || UNDRAWN.has(k)) continue;
    if (geo.has(k)) moved = true;
    else if (MOVE_ONLY.has(k)) pat = true;
    else return false;
  }
  return moved || !pat;
}

// the light detail only for changes that make the texture again anyway (lens, surface, spacing, line width): the light
// detail has a coarser grain, so the pieces move; for the others (light and shade, colors...) the texture is drawn as
// it is (the same pieces, only their tone changes)
const RESHAPE = new Set(['wp', 'gw', 'sf', 'pnz', 'png', 'hgap', 'hw', 'hsd', 'nodes', 'sides', 'star', 'rr', 'pts', 'parts']);
function reshapes(a, o) {
  if (!a || affine(a, o)) return false; // (a move or resize: its picture comes soon)
  for (const k of new Set([...Object.keys(a), ...Object.keys(o)])) if (RESHAPE.has(k) && !same(a[k], o[k])) return true;
  return false;
}

// Called by drawObject first: true when the object was drawn here (as its picture). Otherwise, during a gesture,
// it returns 'lite' (draw it with the light detail) or false (as usual).
// what an object was drawn as (heavy ones), to know when a change is only a move
const restKey = (o) => JSON.stringify({ ...o, x: 0, y: 0, grot: 0, grots: 0 }, arrKey);
export function noteDrawn(o, g, full = false) {
  if (full && g._id === o.id && bgOK && bgCan(o)) done.add(doneKey(o)); // (drawn in full: its parts are made)
  if (g._id !== o.id || !heavy(o) || typeof o.x !== 'number') { g._dr = null; return; }
  g._dr = { x: o.x, y: o.y, rest: restKey(o), tf: g.getAttribute('transform') || '' };
}
export function fastDraw(o, g) {
  // during a gesture, a heavy object that isn't seen (a hidden piece of a boolean shape): drawn at the gesture's end
  if (gestureOn && g._id === o.id && heavy(o) && unseen(g)) { moved.add(o.id); return true; }
  // during a gesture, a heavy object that was only moved (a selected one or a piece of a moved boolean shape): its
  // drawing as it was, shifted (nothing is computed again until the gesture ends)
  if (gestureOn && g._dr && g._id === o.id && !g._fast && typeof o.x === 'number' && !g.getAttribute('clip-path') && !g.getAttribute('mask') && restKey(o) === g._dr.rest) {
    const dx = +(o.x - g._dr.x).toFixed(3), dy = +(o.y - g._dr.y).toFixed(3);
    setAttrs(g, { transform: `translate(${dx} ${dy})${g._dr.tf ? ' ' + g._dr.tf : ''}` });
    moved.add(o.id);
    return true;
  }
  if (!active.has(o.id) || g._id !== o.id) {
    if (g._fast) unfast(g);
    // drawn for the first time (made, pasted, a drawing opened): its costly parts are made in the background, and
    // until they arrive it shows without its pattern (its outline, fill and lenses as they are)
    if (g._id === o.id && (!g._sig || g._bare) && bgCan(o) && !done.has(doneKey(o)) && bgDraw(o, 'full')) { g._bare = true; return 'bare'; }
    g._bare = false;
    return false;
  }
  const start = active.get(o.id);
  if (changedOnly(start, o, LUM_KEYS)) { tonePreview.add(o.id); return false; } // (see tonePreview in shared.js)
  if (lensOnly(start, o) && !crowd()) {
    // lens editing: the flat picture, bent (until it is ready, the drawing stays as it was)
    const f = flats.get(o.id);
    if (!g._fast) { hideKids(g); g._fast = true; }
    if (f && !f.pending) meshDraw(o, g, f);
    else if (!g.querySelector(':scope > .fastsnap')) unfast(g);
    if (g._fast) {
      const c = boxCenter(localBox(o));
      setAttrs(g, { transform: o.rot ? `rotate(${+o.rot.toFixed(2)} ${+c.x.toFixed(2)} ${+c.y.toFixed(2)})` : null });
    }
    if (g._fast) return true;
    // (the flat picture isn't ready yet: the light drawing, made in the background)
    return litNow !== o.id && bgDraw(o, 'lite') ? true : 'lite';
  }
  const s = snaps.get(o.id);
  if (!s || s.pending || !affine(s.o, o)) {
    const lite = reshapes(active.get(o.id), o);
    // a reshaping step (a noise or surface slider, the spacing...): made in the background with the light detail,
    // the drawing stays as it is until it arrives (the pointer never waits for it)
    if (lite && litNow !== o.id && bgDraw(o, 'lite')) return true;
    if (g._fast) unfast(g);
    return lite ? 'lite' : false;
  }
  const b0 = localBox(s.o), b1 = localBox(o);
  const fx = b0.w > 0.01 ? b1.w / b0.w : 1, fy = b0.h > 0.01 ? b1.h / b0.h : 1;
  const M = [fx, 0, 0, fy, b1.x - fx * b0.x, b1.y - fy * b0.y];
  if (!g._fast || !s.img?.isConnected) {
    unfast(g);
    hideKids(g);
    s.img = el('image', { class: 'fastsnap', href: s.url, x: s.R.x, y: s.R.y, width: s.R.w, height: s.R.h, preserveAspectRatio: 'none', 'pointer-events': 'none' }, g);
    g._fast = true;
  }
  setAttrs(s.img, { transform: `matrix(${M.map((v) => +v.toFixed(6)).join(' ')})` });
  const c = boxCenter(b1);
  setAttrs(g, { transform: o.rot ? `rotate(${+o.rot.toFixed(2)} ${+c.x.toFixed(2)} ${+c.y.toFixed(2)})` : null });
  return true;
}

// ---- On the screen, a big pattern tile (a texture, a bent pattern, their light-and-shade masks: thousands of pieces)
// is shown as a picture of itself, made once per zoom step: the browser paints a picture far faster than thousands
// of paths, so moving the gradients, dragging and scrolling stay fluid. The exports keep the vector drawing.
// The picture is sharp at the zoom it was made for (in steps of two); until it is ready the vector tile shows.
const BIG_TREE = 40000, MAX_TILE_PX = 4096;
const treeSizes = new WeakMap(), tilePics = new WeakMap();
function treeSize(t) {
  let n = treeSizes.get(t);
  if (n === undefined) {
    n = 0;
    const walk = (l) => { for (const [, a, kids] of l) { n += a.d ? a.d.length : 20; if (Array.isArray(kids)) walk(kids); } };
    walk(t);
    treeSizes.set(t, n);
  }
  return n;
}
const zoomStep = () => Math.min(8, Math.max(0.25, 2 ** Math.ceil(Math.log2((S.view.k || 1) * (devicePixelRatio || 1)))));
let tileUsers = new Map(); // object id -> zoom step its pictures were made for
export function screenTree(e, o) {
  if (e.tag !== 'pattern' || !e.tree || !(e.tex || e.bent || /^hm-/.test(e.a.id || ''))) return e.tree;
  if (treeSize(e.tree) < BIG_TREE) return e.tree;
  const W = +e.a.width, H = +e.a.height;
  if (!(W > 0 && H > 0)) return e.tree;
  const want = zoomStep(), b = Math.min(want, MAX_TILE_PX / Math.max(W, H));
  // (followed at each zoom step, also while the vector tile shows: zoomed out, it may become a picture)
  tileUsers.set(o.id, want);
  if (!hooked) { hooked = true; viewHooks.push(onView); } // (not at load: the modules import each other)
  if (b < want / 2) return e.tree; // (too big a picture for this zoom: the vector tile)
  let byStep = tilePics.get(e.tree);
  if (!byStep) tilePics.set(e.tree, (byStep = new Map()));
  const p = byStep.get(b);
  if (p?.tree) return p.tree;
  // made only for a tile that stays a moment (not for each step of a drag, where every step makes a new tile) and that
  // is seen (not for the hidden pieces of a boolean shape)
  const slot = o.id + ' ' + e.a.id;
  lastTiles.set(slot, e.tree);
  if (!p && !waiting.has(e.tree)) {
    waiting.add(e.tree);
    setTimeout(() => {
      waiting.delete(e.tree);
      const g = nodes.get(o.id);
      if (lastTiles.get(slot) !== e.tree || !g || unseen(g)) return;
      if (gestureOn) { lastTiles.delete(slot); return; } // (none during a gesture: made when drawn again at its end)
      if (!byStep.get(b)) rasterTile(e, o, byStep, b, W, H);
    }, TILE_WAIT);
  }
  return e.tree;
}
// hidden (display none on it or above it: checkVisibility doesn't see that inside an SVG) or out of the page
function unseen(g) {
  if (!g.isConnected) return true;
  for (let e = g; e && e.tagName !== 'svg'; e = e.parentNode) if (e.style?.display === 'none' || e.getAttribute?.('display') === 'none') return true;
  return false;
}
const TILE_WAIT = 300, lastTiles = new Map(), waiting = new WeakSet();
function rasterTile(e, o, byStep, b, W, H) {
  {
    byStep.set(b, { tree: null });
    const PW = Math.max(1, Math.round(W * b)), PH = Math.max(1, Math.round(H * b));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${PW}" height="${PH}">${e.tree.map(treeText).join('')}</svg>`;
    const src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(src);
      // (a data: address: the pictures of a whole object, fast-draw's, are SVG images, which can't read blob: ones;
      // made from a blob, so the PNG is packed off the main thread and the page doesn't stall)
      toPNG(im, PW, PH, (blob) => {
        if (!blob) return;
        const fr = new FileReader();
        fr.onload = () => {
          byStep.set(b, { tree: [['image', { href: fr.result, x: 0, y: 0, width: W, height: H, preserveAspectRatio: 'none' }, []]] });
          const cur = S.doc.objects[o.id], g = nodes.get(o.id);
          if (cur && g && !gestureOn) drawObject(cur, g);
        };
        fr.readAsDataURL(blob);
      });
    };
    im.onerror = () => URL.revokeObjectURL(src);
    im.src = src;
  }
}
// a new zoom step: the objects shown as pictures are drawn again (sharper or lighter pictures), once the zoom rests
let zoomTimer = 0, hooked = false;
const onView = () => {
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => {
    const step = zoomStep();
    for (const [id, s] of tileUsers) {
      if (s === step) continue;
      const o = S.doc.objects[id], g = nodes.get(id);
      if (!o || !g) { tileUsers.delete(id); continue; }
      drawObject(o, g);
    }
  }, 250);
};

// runs f with the light texture detail
export function withLite(f) {
  const was = textureDetail();
  if (was === 'lite') return f();
  setTextureDetail('lite');
  try { return f(); } finally { setTextureDetail(was); }
}
