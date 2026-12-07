// render.js — drawing on screen: objects become SVG elements, level highlight, isolation tab
// (moved out of app.js; the parts connect through import/export, see app.js)

import { aabb, fontFaceCSS, FONTS, fontsUsed, gDepth, gIn, gParts, gPatch, gRots, isMask, isSoftMask, layerIndex, maskFade, localBox, maskClips, maskSegs, masksOf, nibOf, setTextMeasurer, sortedObjects, spec, textFont, textOutlinesReady, textureReady, undoRotate } from '../shared.js';
import { isTexture, onScreen } from '../textures.js';
import { clamp, el, setAttrs, store } from '../ui.js';
import { queueOverlay, select } from './selection.js';
import { memberLook, queueShapesPanel } from './shapes-panel.js';
import { exec, imgLook, isLive, memberSlot } from './ops.js';
import { canCombine, membersOf } from '../boolean.js';
import { net } from './net.js';
import { nextZ } from './commands.js';
import { toast } from './chips.js';
import { applyBg } from './theme.js';
import { softMaskImage } from '../export.js';
import { dropPictures, fastDraw, noteDrawn, queueWarm, screenTree, withLite } from './fast-draw.js';
import { G, S, focus, pageUrl, panels, params, r2, room, tiling, uid } from './state.js';

// --------------------------------------------------- objetos -> elementos

export const nodes = new Map(); // object id -> <g>
const layerNodes = new Map(); // layer id -> <g>
export const metrics = new Map(); // real text measurements, relative to the font size
// (the font, plus the alignment and the wrap width relative to the size: what changes the measurement)
const fontSig = (o) => { const f = textFont(o); return `${f.family}${f.bold ? 'b' : ''}${f.italic ? 'i' : ''}${o.al && o.al !== 'l' ? o.al : ''}${o.tw > 0 ? '/' + +(o.tw / o.size).toFixed(4) : ''}`; };

export const layerOf = (id) => S.doc.layers[layerIndex(S.doc, id)];
function remeasureTexts() {
  for (const o of Object.values(S.doc.objects)) if (o.type === 'text' && nodes.has(o.id)) { metrics.delete(o.id); drawObject(o, nodes.get(o.id)); if (isMask(o)) maskTouched(o.group); }
  queueOverlay();
}
// before exporting: the fonts loaded and the texts measured with them
export async function fontsReady() {
  await textOutlinesReady(S.doc);
  if (!document.fonts) return;
  const want = new Set();
  for (const o of Object.values(S.doc.objects)) {
    if (o.type !== 'text') continue;
    const f = textFont(o), F = FONTS[f.family];
    if (F.web) want.add(`${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}16px '${F.web}'`);
  }
  if (fontsUsed(S.doc).has('greek')) want.add("16px 'zibzo Greek'");
  if (!want.size) return;
  await Promise.all([...want].map((w) => document.fonts.load(w).catch(() => null)));
  remeasureTexts();
}
// the files, to put inside the PDF, the EPS, the SVG and the PNG
const fontCache = new Map();
export function loadFont(file) {
  if (!fontCache.has(file)) {
    fontCache.set(file, fetch(`fonts/${file}`).then((r) => (!r.ok ? null : file.endsWith('.otf') ? r.arrayBuffer().then((b) => new Uint8Array(b)) : r.text())).catch(() => null));
  }
  return fontCache.get(file);
}
export async function loadFonts(files) {
  const out = {};
  for (const [f, v] of await Promise.all(files.map(async (f) => [f, await loadFont(f)]))) if (v) out[f] = v;
  return out;
}
// @font-face with the files inside (data:), for the SVG and the PNG
export async function embeddedFontCSS(doc) {
  const ids = [...fontsUsed(doc)], urls = {};
  for (const [id, b] of await Promise.all(ids.map(async (id) => [id, await loadFont(id + '.otf')]))) {
    if (!b) continue;
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    urls[id] = `data:font/otf;base64,${btoa(bin)}`;
  }
  return fontFaceCSS((id) => urls[id], new Set(Object.keys(urls)));
}

export function buildTree(list, parent) {
  for (const [tag, attrs, kids] of list) {
    const node = el(tag, attrs, parent);
    if (typeof kids === 'string') node.textContent = kids;
    else buildTree(kids, node);
  }
}

export const isTexty = (o) => o.type === 'text' || o.type === 'tex'; // font size instead of stroke width

// ---- level highlight
// Only on this screen: the active level stays normal and the others look faded (more transparent
// and grayer, by the setting: from fully visible to invisible) and don't respond to touch. Doesn't change the drawing or lock anything for the other
// collaborators; turning it off puts everything back as it was.

export const hl = { on: false, amount: clamp(store.get('dim', 0.6), 0, 1) };
export const dimmed = (layerId) => hl.on && layerId !== S.layer;
export const usable = (l) => l.visible && !l.locked && !dimmed(l.id); // can what is in it be selected?

// mixes the color with the gray of the same luminance: a = 0 doesn't change, a = 1 becomes gray
function grayer(c, a) {
  if (typeof c !== 'string' || c[0] !== '#') return c;
  const h = c.length <= 5 ? c.slice(1).replace(/./g, '$&$&') : c.slice(1);
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  return '#' + rgb.map((v) => Math.round(v + (lum - v) * a).toString(16).padStart(2, '0')).join('') + h.slice(6, 8);
}

let dimKey = '', dimQueued = false;
// applies (or removes) the highlight; redoes the colors only when something changed
export function applyDim(force = false) {
  const key = hl.on ? `${S.layer}|${hl.amount}` : '';
  if (!force && key === dimKey) return;
  const changed = key !== dimKey;
  dimKey = key;
  for (const l of S.doc.layers) {
    const g = layerNodes.get(l.id);
    if (!g) continue;
    const d = dimmed(l.id);
    g.classList.toggle('dim', d);
    // the setting goes from 0 (the other levels whole, with all colors) to 1 (invisible)
    setAttrs(g, { opacity: d ? r2(1 - hl.amount) : null });
  }
  if (!changed) return;
  for (const [id, g] of nodes) if (S.doc.objects[id]) drawObject(S.doc.objects[id], g);
  for (const id of [...S.sel]) if (dimmed(S.doc.objects[id]?.layer)) S.sel.delete(id);
  queueOverlay();
}
export function queueDim() {
  if (dimQueued) return;
  dimQueued = true;
  requestAnimationFrame(() => { dimQueued = false; applyDim(); });
}

// Sets an element's attributes from the spec and removes those the previous spec set that this one no longer
// has: a reused element must not keep a stale attribute (e.g. the light-and-shade `mask` of a tiling stayed on the
// outline after switching to a hatching, hiding the stroke)
function syncAttrs(m, a) {
  if (m._ak) for (const k of m._ak) if (!(k in a)) m.removeAttribute(k);
  setAttrs(m, a);
  m._ak = Object.keys(a);
}

// Syncs an object's <g> with its description (reuses the elements).
export function drawObject(o, g) {
  // a heavy object in a gesture: its picture, stretched, or the light detail (fast-draw.js)
  const fast = fastDraw(o, g);
  if (fast === true) { syncMaskClip(o, g); return; }
  // (drawn for the screen: Draft's light textures, big textures made in the background; see textures.js)
  if (fast === 'bare') onScreen(() => drawObject0({ ...o, hatch: 'solid', hlum: 0, pnz: 0 }, g)); // (its pattern comes soon)
  else if (fast === 'lite') onScreen(() => withLite(() => drawObject0(o, g)));
  else onScreen(() => drawObject0(o, g));
  noteDrawn(o, g, fast === false);
}
function drawObject0(o, g) {
  // level outside the highlight: the same shapes, with the colors pulled toward gray
  if (g._id && dimmed(o.layer)) o = { ...o, stroke: grayer(o.stroke, hl.amount), fill: grayer(o.fill, hl.amount), fill2: grayer(o.fill2, hl.amount), hcol: o.hcol && grayer(o.hcol, hl.amount) };
  if (focus?.shape && o.cmp === curLevel()) o = memberLook(o, g);
  if (o.type === 'image' && g._id && dimmed(o.layer)) o = { ...o, op: Math.max(0.05, o.op * (1 - hl.amount)) }; // image outside the highlight: more faded
  // a mask is never drawn in its own colors: its outline (Show outline, Edit mask) is drawn over everything by the
  // overlay, in the mask look, with its "mask" label (maskOutlines in selection.js); the element stays for the taps
  if (isMask(o)) o = { ...o, stroke: 'none', fill: 'none', fill2: undefined, pat: undefined };
  let s = spec(o, imgLook);
  const sig = o.type + s.els.map((e) => e.tag).join();
  if (g._sig !== sig) {
    g.textContent = '';
    g._kids = s.els.map((e) => ({
      m: el(e.tag, null, g),
      hit: e.defs ? null : e.lines || e.tree || e.box ? el('rect', { class: 'thit' }, g) : el(e.tag, { class: 'hit' }, g),
    }));
    g._sig = sig;
  }
  s.els.forEach((e, i) => {
    const { m, hit } = g._kids[i];
    if (e.box) {
      // image: the address is only swapped when it changes (swapping makes the browser read the image again)
      const { href, ...rest } = e.a;
      syncAttrs(m, rest);
      if ((m.getAttribute('href') || null) !== (href || null)) setAttrs(m, { href });
      const b = localBox(o);
      setAttrs(hit, { x: b.x, y: b.y, width: b.w, height: b.h });
      return;
    }
    syncAttrs(m, e.a);
    if (e.tree) {
      // formula: the tree is only rebuilt when the formula's drawing changes (a big pattern tile: its picture, see
      // screenTree in fast-draw.js)
      const tree = screenTree(e, o);
      if (m._tree !== tree) { m.textContent = ''; buildTree(tree, m); m._tree = tree; }
      if (!hit) return; // hatching tile: not touchable
      const b = localBox(o);
      setAttrs(hit, { x: b.x, y: b.y, width: b.w, height: b.h });
      return;
    }
    if (!e.lines) {
      for (const k of e.geo) hit.setAttribute(k, e.a[k]);
      // stroke with a tip: the pencil texture (only on screen) and touch at any point of the wide stroke
      if (o.type === 'path') {
        setAttrs(m, { filter: e.solid && nibOf(o) === 'pencil' ? 'url(#pencilTex)' : null });
        hit.style.pointerEvents = e.solid ? 'all' : '';
      }
      return;
    }
    while (m.childNodes.length > e.lines.length) m.lastChild.remove();
    while (m.childNodes.length < e.lines.length) el('tspan', null, m);
    e.lines.forEach((ln, j) => {
      const ts = m.childNodes[j];
      setAttrs(ts, { x: ln.x, y: ln.y });
      if (ts.textContent !== ln.t) ts.textContent = ln.t;
    });
    // measures the text for real (for selection, handles and rotation around the center)
    let bb = null;
    try { bb = m.getBBox(); } catch { /* hidden layer: no measurement */ }
    if (bb && (bb.width > 0 || bb.height > 0)) {
      metrics.set(o.id, { text: o.text, font: fontSig(o), rx: (bb.x - o.x) / o.size, ry: (bb.y - o.y) / o.size, rw: bb.width / o.size, rh: bb.height / o.size });
      s = spec(o);
    }
    const b = localBox(o);
    setAttrs(hit, { x: b.x, y: b.y, width: b.w, height: b.h });
  });
  setAttrs(g, { opacity: s.opacity, transform: s.transform });
  syncMaskClip(o, g, s.transform);
}

// The masks over an object (see masksOf in shared.js): their clip paths, kept in a <defs> of the object's own <g>
// (rebuilt only when they change), and the <g> clipped by them. Cheap: the masks' group calls it for every member
// when a mask moves or changes (see maskTouched).
export function syncMaskClip(o, g, transform = g.getAttribute('transform')) {
  // a mask being shown (Show outline, Edit mask) does not cut on the screen: what it will cut stays visible under its
  // gray veil (maskOutlines in selection.js); the exports always cut
  // A soft mask (Soft edge, Fade) keeps working while it is shown or edited, so that its softness and its fade are seen
  // as they are set (only a piece edited alone shows whole)
  const shown = (m) => maskViewed(m) || (!isSoftMask(m) && (m.mks || S.ui.maskEdit === m.id));
  const mk = g._id !== o.id ? null : maskClips(o, masksOf(S.doc, o).filter((m) => !shown(m)), undoRotate(transform), false, softPicture);
  const key = mk ? JSON.stringify(mk.defs) : '';
  if (g._mkey !== key || (mk && g._mdefs?.parentNode !== g)) {
    g._mkey = key;
    if (!mk) { g._mdefs?.remove(); g._mdefs = null; }
    else {
      if (g._mdefs?.parentNode !== g) g._mdefs = el('defs', null, g);
      g._mdefs.textContent = '';
      buildTree(mk.defs, g._mdefs);
      // Chrome does not repaint a mask used inside another mask (nested soft masks) when the soft edge's picture
      // finishes loading: the pieces stayed hidden until the next change. The masks are set again once it has loaded.
      for (const im of g._mdefs.querySelectorAll('image')) im.addEventListener('load', () => remask(g), { once: true });
    }
  }
  setAttrs(g, { 'clip-path': mk ? mk.url : null, mask: mk ? mk.murl : null }); // (sharp masks clip; soft ones mask)
}
const remasking = new Set();
function remask(g) {
  if (!remasking.size) requestAnimationFrame(() => { // (all the pieces loaded by then at once: one layout)
    const els = [...remasking].filter((g) => g.isConnected).flatMap((g) => [g, ...g.querySelectorAll('[mask]')]).map((e) => [e, e.getAttribute('mask')]).filter(([, v]) => v);
    remasking.clear();
    for (const [e] of els) e.removeAttribute('mask');
    G.canvas.getBoundingClientRect(); // (the layout in between, or nothing changes)
    for (const [e, v] of els) e.setAttribute('mask', v);
  });
  remasking.add(g);
}
// The soft edge of a mask on the screen, as a gray picture (softMaskImage, with the fade and inversion in it) behind a
// short blob: URL, made once for every piece the mask cuts (a blur filter per piece makes each frame of a drag slow
// with many pieces). Its sharpness follows the zoom in steps (powers of two), so zooming doesn't redraw it every time.
const softPics = new Map(); // key -> { href, x, y, w, h }
// the oldest pictures no piece shows any more are let go
function pruneSoftPics() {
  for (const [k, p] of softPics) {
    if (softPics.size <= 24) break;
    if (document.querySelector(`image[href="${p.href}"]`)) continue;
    softPics.delete(k);
    URL.revokeObjectURL(p.href);
  }
}
function softPicture(m) {
  const segs = maskSegs(m), k = S.view.k * (window.devicePixelRatio || 1);
  const scale = Math.min(4, Math.max(0.25, 2 ** Math.ceil(Math.log2(k || 1))));
  const key = JSON.stringify([segs, m.mf, m.mg || '', m.mgp || [], m.mask, m.rot || 0, scale]);
  const hit = softPics.get(key);
  if (hit) { softPics.delete(key); softPics.set(key, hit); return hit; } // (most recent last)
  const im = softMaskImage(segs, m.mf, maskFade(m), m.mask === 'out', 1600, scale);
  if (!im) return null;
  const c = document.createElement('canvas');
  c.width = im.W; c.height = im.H;
  const cx = c.getContext('2d'), id = cx.createImageData(im.W, im.H);
  for (let i = 0; i < im.data.length; i++) { const v = im.data[i]; id.data[4 * i] = id.data[4 * i + 1] = id.data[4 * i + 2] = v; id.data[4 * i + 3] = 255; }
  cx.putImageData(id, 0, 0);
  const bin = atob(c.toDataURL('image/png').split(',')[1]), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const pic = { href: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), x: im.x, y: im.y, w: im.w, h: im.h };
  softPics.set(key, pic);
  if (softPics.size > 24) setTimeout(pruneSoftPics); // (after the new defs are in place)
  return pic;
}
// A piece of the mask's group being edited alone (selected inside the opened group: its points, its text...): the
// mask shows as in Edit mask, outline and veil, the whole piece visible, but the mask itself stays untouchable
export function maskViewed(m) {
  // the same in a tab where a masked object (or a group inside the masked one) is open alone: its masks are seen
  const f = focus && !focus.shape && S.doc.objects[focus.id];
  if (f && !isMask(f) && gIn(f.group, m.group) && !S.ui.maskEdit) return true;
  if (S.ui.maskEdit || !S.sel.size || !(S.ui.nodeEdit || (S.ui.drill && gIn(S.ui.drill, m.group)))) return false;
  for (const id of S.sel) { const o = S.doc.objects[id]; if (!o || isMask(o) || !gIn(o.group, m.group)) return false; }
  return true;
}
// The masks that cut an object as it is seen now (positive ones, not being edited or looked at: then everything shows)
export const cuttingMasks = (o) => masksOf(S.doc, o).filter((m) => m.mask === 'in' && S.ui.maskEdit !== m.id && !maskViewed(m));
// a mask's outline points (drawing coordinates; the control points of its curves too, so a box around them holds it)
export const maskPts = (m) => maskSegs(m).flatMap((g) => { const q = []; for (let i = 1; i + 1 < g.length; i += 2) q.push({ x: g[i], y: g[i + 1] }); return q; });
// The box of an object as it shows: cut down to its positive masks (a mask itself has none, unless it is being edited
// or looked at); null = nothing of it shows. For the alignment guides and snapping, like the selection frame.
export function seenBox(o) {
  if (isMask(o)) return S.ui.maskEdit === o.id || maskViewed(o) ? aabb(o) : null;
  let b = aabb(o);
  for (const m of cuttingMasks(o)) {
    const P = maskPts(m);
    if (!P.length) continue;
    const x1 = Math.max(b.x, Math.min(...P.map((p) => p.x))), y1 = Math.max(b.y, Math.min(...P.map((p) => p.y)));
    const x2 = Math.min(b.x + b.w, Math.max(...P.map((p) => p.x))), y2 = Math.min(b.y + b.h, Math.max(...P.map((p) => p.y)));
    if (x2 < x1 || y2 < y1) return null;
    b = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  return b;
}
let viewedKey = '';
// the selection changed: the masks seen that way are redrawn (their pieces lose or get back their cut)
export function syncMaskViews() {
  const groups = new Set();
  if (!S.ui.maskEdit && (S.ui.drill || S.ui.nodeEdit)) for (const o of Object.values(S.doc.objects)) if (isMask(o) && maskViewed(o)) groups.add(o.group);
  const key = [...groups].sort().join('|');
  if (key === viewedKey) return;
  for (const g of [...viewedKey.split('|'), ...groups]) maskTouched(g);
  viewedKey = key;
}
// a mask changed (or stopped being one): the members of its group get their clip again (next frame, once)
const maskQueue = new Set();
export function maskTouched(group) {
  if (!group) return;
  if (!maskQueue.size) requestAnimationFrame(() => {
    const groups = [...maskQueue];
    maskQueue.clear();
    for (const id in S.doc.objects) {
      const o = S.doc.objects[id], g = nodes.get(id);
      if (g && groups.some((k) => gIn(o.group, k))) syncMaskClip(o, g);
    }
  });
  maskQueue.add(group);
}

// ---- isolation tab: who shows up

// The shapes kept inside a combined shape (`cmp`) don't appear in the drawing: only in
// its shapes tab.
// The motifs of tilings (`tl`) only appear in their tiling's tab.
export const inFocus = (o) => {
  if (isMask(o) && !o.mks && S.ui.maskEdit !== o.id) return false; // a mask is not drawn (only its stroke, if asked)
  if (tiling) return o.tl === tiling.id && !o.cmp;
  if (!focus) return !o.cmp && !o.tl;
  if (focus.shape) return o.id === focus.id || o.cmp === curLevel();
  if (S.doc.objects[focus.id]?.cmp) return o.id === focus.id; // a shape kept in a combined one, open alone (from its shapes tab)
  return !o.cmp && (o.tl || '') === focusTl() && (o.id === focus.id || (!!focus.gid && gIn(o.group, focus.gid)));
};
// The tiling whose motif holds the object (or group) open alone in this tab ('' = the drawing's own)
export const focusTl = () => (focus && (S.doc.objects[focus.id]?.tl || focus.tl)) || '';
// In the shapes tab, the open level: the combined shape whose shapes appear for editing. Starts
// at the outer one (focus.id); choosing in the tree a shape inside another opens that level.
export function curLevel() {
  let c = focus.cur && S.doc.objects[focus.cur];
  // only counts if it is a combined shape that is (at any depth) inside the open one
  for (let o = c, n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) if (o.id === focus.id) return isLive(c) ? c.id : focus.id;
  return focus.id;
}
export function setLevel(id) {
  if (curLevel() === id) return;
  focus.cur = id;
  select([]);
  syncFocus();
  for (const m of membersOf(S.doc, curLevel())) { const g = nodes.get(m.id); if (g) drawObject(m, g); }
  queueShapesPanel();
}
// can it be tapped/selected? (in the shapes tab, the result is view-only)
export const pickable = (o) => inFocus(o) && !o.lock && !(focus?.shape && o.id === focus.id);

export function showHide(o, g) {
  if (focus?.shape && o.id === focus.id) { g.classList.add('nopick'); g.style.opacity = '0.3'; }
  const want = inFocus(o) ? '' : 'none';
  if (g.style.display === want) return false;
  g.style.display = want;
  return want === ''; // just appeared
}

// Follows the open object: its group may be born, change or disappear (here or in another tab).
export function syncFocus() {
  if (!focus) {
    for (const [id, g] of nodes) { const o = S.doc.objects[id]; if (o) showHide(o, g); }
    return;
  }
  let root = S.doc.objects[focus.id];
  if (!root && focus.gid) {
    // the open object was deleted, but the group remains: start following another member
    root = Object.values(S.doc.objects).find((o) => gIn(o.group, focus.gid));
    if (root) {
      focus.id = root.id;
      params.set('focus', root.id);
      history.replaceState(null, '', '?' + params);
    }
  }
  focus.missing = !root;
  if (root) focus.tl = root.tl || '';
  // Tab of an ordinary object that became part of a combined shape (for example: the star here
  // had a circle subtracted). The object's nature changed: the tab becomes the shapes tab of the
  // outer combination, with the Result panel and the construction tree.
  if (!focus.shape && root) {
    if (root.cmp && focus.wasMember === false && !focus.leaving) {
      focus.leaving = true;
      setTimeout(() => {
        let top = S.doc.objects[focus.id];
        for (let n = 0; top?.cmp && S.doc.objects[top.cmp] && n < 50; n++) top = S.doc.objects[top.cmp];
        if (!top || top.cmp) { focus.leaving = false; return; }
        net.flush();
        // only leaves after the change was confirmed (without a server, the keeper may be this tab)
        const t0 = Date.now();
        const go = () => (net.unacked.length && Date.now() - t0 < 3000 ? setTimeout(go, 50) : location.replace(pageUrl({ room, focus: top.id, shape: '1' })));
        go();
      }, 60);
    }
    if (!root.cmp) focus.wasMember = false;
  }
  // the open group: the object's outer group, or (?g=) the one of its groups chosen, with the
  // path down to it; if that group was undone meanwhile, the outer one
  const gp = gParts(root?.group), at = focus.g ? gp.indexOf(focus.g) : 0;
  focus.gid = focus.shape || !gp.length ? null : gp.slice(0, Math.max(at, 0) + 1).join('/');
  if (focus.gid) focus.pending = null;
  for (const [id, g] of nodes) {
    const o = S.doc.objects[id];
    if (o && showHide(o, g) && o.type === 'text') drawObject(o, g); // text that was hidden hasn't been measured yet
  }
  for (const id of [...S.sel]) if (!S.doc.objects[id] || !pickable(S.doc.objects[id])) S.sel.delete(id);
  queueOverlay();
}

// Stack places stuck to the open group: right above the top member (or right below
// the bottom one), without passing any outside object. `skip`: members being moved.
export function focusSlots(n, front = true, skip = new Set()) {
  const members = Object.values(S.doc.objects).filter((o) => inFocus(o) && !skip.has(o.id));
  if (!members.length) return null;
  const edge = members.reduce((a, b) => ((front ? b.z > a.z : b.z < a.z) ? b : a));
  let lim = front ? Infinity : -Infinity;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (o.layer !== edge.layer || inFocus(o)) continue;
    if (front ? o.z > edge.z && o.z < lim : o.z < edge.z && o.z > lim) lim = o.z;
  }
  const step = Number.isFinite(lim) ? (lim - edge.z) / (n + 1) : front ? 1 : -1;
  return { layer: edge.layer, zs: Array.from({ length: n }, (_, i) => edge.z + step * (front ? i + 1 : n - i)) };
}

// layer, stack height and group of a new object
export function newProps() {
  if (tiling) return { layer: S.layer, z: nextZ(), tl: tiling.id };
  // opened alone from a tiling's tab: what is drawn here belongs to that motif too
  const T = focusTl() ? { tl: focusTl() } : {};
  if (focus?.shape) return { ...memberSlot(), cmp: curLevel(), bop: 'unite', ...T };
  const slot = focus && focusSlots(1);
  // while a mask is edited, what is drawn joins its group (and so is cut by it); in its own tab it does anyway
  const me = !focus && S.ui.maskEdit && S.doc.objects[S.ui.maskEdit];
  if (me?.group) return { layer: me.layer, z: nextZ(), ...gPatch(gParts(me.group), gRots(me).slice(0, gDepth(me.group))) };
  if (!slot) return { layer: S.layer, z: nextZ() };
  if (!focus.gid && !focus.pending) focus.pending = uid();
  return { layer: slot.layer, z: slot.zs[0], group: focus.gid || focus.pending, ...T };
}

// Creates objects. In the isolation tab, if the open object was still alone, it and the
// new ones become a group in the same operation (a single "undo").
export function addNew(list, pre = []) {
  if (focus?.shape) {
    // in the shapes tab, only what has an "inside" goes in
    if (!list.every(canCombine)) { toast('Only rectangles, ellipses, closed curves and thick arrows can join this shape'); return false; }
    return exec(list.map((o) => ({ k: 'add', o: { ...o, cmp: curLevel(), group: '' } })));
  }
  if (tiling) list = list.map((o) => ({ ...o, tl: tiling.id })); // in the tiling tab, all goes into the motif
  const ops = [...pre, ...list.map((o) => ({ k: 'add', o }))];
  if (focus && !focus.gid && focus.pending && S.doc.objects[focus.id]) ops.unshift({ k: 'set', id: focus.id, p: { group: focus.pending } });
  return exec(ops);
}

export function nodeFor(o) {
  let g = nodes.get(o.id);
  if (!g) {
    g = el('g', { 'data-id': o.id });
    g._id = o.id;
    nodes.set(o.id, g);
  }
  return g;
}

// puts the <g> in the right layer, in z order (tie: id). Looks from both ends at once: objects usually
// arrive on top (new ones) or from the bottom (undo puts them back last first), so adding thousands
// doesn't walk the whole layer each time.
export function placeObject(o, g) {
  const L = layerNodes.get(o.layer);
  if (!L) return;
  g._z = o.z;
  const above = (c) => c._z > o.z || (c._z === o.z && c._id > o.id);
  let top = L.lastElementChild, bot = L.firstElementChild, ref;
  for (;;) {
    if (top === g) top = top.previousElementSibling;
    if (bot === g) bot = bot.nextElementSibling;
    if (!top || !above(top)) { ref = top ? top.nextElementSibling : L.firstElementChild; break; }
    if (!bot || above(bot)) { ref = bot; break; }
    top = top.previousElementSibling;
    bot = bot.nextElementSibling;
  }
  if (ref !== g && !(g.parentNode === L && g.nextElementSibling === ref)) L.insertBefore(g, ref);
}

export function syncLayers() {
  const ids = new Set(S.doc.layers.map((l) => l.id));
  for (const [id, g] of layerNodes) {
    if (!ids.has(id)) { g.remove(); layerNodes.delete(id); }
  }
  for (const l of S.doc.layers) {
    let g = layerNodes.get(l.id);
    if (!g) { g = el('g'); layerNodes.set(l.id, g); }
    g.setAttribute('class', 'layer' + (l.visible ? '' : ' hidden') + (l.locked ? ' locked' : ''));
    G.layers.appendChild(g); // re-appending in document order reorders
  }
  for (const [id, g] of nodes) {
    if (!S.doc.objects[id]) { g.remove(); nodes.delete(id); metrics.delete(id); S.sel.delete(id); }
  }
  if (!layerOf(S.layer)) S.layer = S.doc.layers[S.doc.layers.length - 1].id;
  for (const id of [...S.sel]) {
    const l = layerOf(S.doc.objects[id]?.layer);
    if (!l || !usable(l)) S.sel.delete(id);
  }
  applyDim(true); // the level classes were just rebuilt
  panels.layers?.refresh();
}

export function renderAll() {
  applyBg();
  for (const g of nodes.values()) g.remove();
  nodes.clear();
  metrics.clear();
  syncLayers();
  S.zmax = 0;
  for (const [layer, list] of sortedObjects(S.doc, true)) {
    const L = layerNodes.get(layer);
    for (const o of list) {
      const g = nodeFor(o);
      g._z = o.z;
      L.appendChild(g);
      drawObject(o, g);
      if (o.z > S.zmax) S.zmax = o.z;
    }
  }
  for (const id of [...S.sel]) if (!S.doc.objects[id]) S.sel.delete(id);
  syncFocus();
  queueOverlay();
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initRender() {
  // The fonts that come with the editor (public/fonts): the browser only downloads those some text uses.
  // When one arrives, the texts are measured again (before, the measure was from the fallback font).
  document.head.appendChild(document.createElement('style')).textContent = fontFaceCSS((id) => `fonts/${id}.otf`);
  document.fonts?.addEventListener('loadingdone', remeasureTexts);

  // a texture made in the background arrived: the objects that showed its light version are drawn again (if none is
  // known, every textured one)
  textureReady((ids) => {
    let n = 0;
    for (const id of ids) {
      const o = S.doc.objects[id], g = nodes.get(id);
      if (o && g) { dropPictures(id); drawObject(o, g); n++; }
    }
    if (!n) for (const [id, g] of nodes) { const o = S.doc.objects[id]; if (o && isTexture(o.hatch)) drawObject(o, g); }
    queueWarm();
    queueOverlay();
  });
  setTextMeasurer((o) => {
    const m = metrics.get(o.id);
    if (!m || m.text !== o.text || m.font !== fontSig(o)) return null;
    return { x: o.x + m.rx * o.size, y: o.y + m.ry * o.size, w: m.rw * o.size, h: m.rh * o.size };
  });
}
