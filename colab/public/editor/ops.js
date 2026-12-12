// ops.js — operations: changing the drawing, undo/redo, images, live combined shapes, polygon, convert to shape
// (moved out of app.js; the parts connect through import/export, see app.js)

import { queueOverlay, select, selected, selectionChanged } from './selection.js';
import { applyBg } from './theme.js';
import { showInfo } from './shape-options.js';
import { GEO, wrapOffset, applyOp, bentByLens, gwarped, warped, bezBox, bezierNodes, boxCenter, imageOf, layerIndex, lensCarry, localBox, rectRadius, rotatePoint, spec } from '../shared.js';
import { parsePath } from '../pathsegs.js';
import { hasSurface } from '../surface.js';
import { ghDot } from './cloud.js';
import { queueShapesPanel } from './shapes-panel.js';
import { dataURLBlob } from '../images.js';
import { linkOps, relinkMoved } from './connectors-ui.js';
import { net } from './net.js';
import { queueButtonStates } from './button-state.js';
import { redrawTiles, tilesTouched } from './tiling.js';
import { openSameDrawing, toast } from './chips.js';
import { clamp } from '../ui.js';
import { nodesPatch } from './bezier.js';
import { compoundShape, loadPaper, membersOf } from '../boolean.js';
import { S, focus, pageUrl, r2, room } from './state.js';
import { gestureEnd, gestureStart } from './fast-draw.js';
import { curLevel, drawObject, inFocus, layerOf, maskTouched, metrics, nodeFor, nodes, placeObject, setLevel, showHide, syncFocus, syncLayers } from './render.js';

// ------------------------------------------------------------- operations

// the Info panel follows once per change, not once per object (locking thousands rebuilt it thousands of times)
let infoQueued = false;
const queueInfo = () => { if (!infoQueued) { infoQueued = true; queueMicrotask(() => { infoQueued = false; showInfo(); }); } };

// reflects on screen an op already applied to the document

function reflect(op) {
  switch (op.k) {
    case 'add': {
      const o = S.doc.objects[op.o.id], g = nodeFor(o);
      placeObject(o, g);
      showHide(o, g);
      drawObject(o, g);
      if (o.z > S.zmax) S.zmax = o.z;
      if (focus && (o.id === focus.id || focus.missing)) syncFocus();
      break;
    }
    case 'set': {
      const o = S.doc.objects[op.id], g = nodes.get(op.id);
      if (!g) break;
      if ('z' in op.p || 'layer' in op.p) {
        placeObject(o, g);
        if (o.z > S.zmax) S.zmax = o.z;
      }
      if ((focus && 'group' in op.p) || 'cmp' in op.p) {
        if (focus && o.id === focus.id) syncFocus();
        else if (!showHide(o, g) && !inFocus(o)) S.sel.delete(o.id);
      }
      if ('lock' in op.p && S.sel.has(o.id)) queueInfo(); // the Info panel padlock follows
      drawObject(o, g);
      break;
    }
    case 'del':
      nodes.get(op.id)?.remove();
      nodes.delete(op.id);
      metrics.delete(op.id);
      S.sel.delete(op.id);
      if (focus && op.id === focus.id) syncFocus();
      break;
    case 'dset':
      applyBg();
      break;
    case 'img':
      // the image arrived: redraw whoever uses it (normally it comes before the object)
      for (const id in S.doc.objects) { const o = S.doc.objects[id]; if (o.type === 'image' && o.img === op.id && nodes.get(id)) drawObject(o, nodes.get(id)); }
      break;
    default:
      syncLayers();
      if (op.k === 'lset' && op.p.visible) {
        // texts of a layer that was hidden haven't been measured yet
        for (const id in S.doc.objects) {
          const o = S.doc.objects[id];
          if (o.layer === op.id && o.type === 'text') drawObject(o, nodes.get(id));
        }
      }
  }
  queueOverlay();
}

export function apply(op) {
  const tiles = tilesTouched(op); // (before: a deleted motif piece still says which tiling it was in)
  const was = op.k === 'set' || op.k === 'del' || op.k === 'add' ? S.doc.objects[op.id ?? op.o?.id] : null;
  const wasMask = was?.mask ? was.group || '' : null; // (a set changes the object in place: its group before)
  if (applyOp(S.doc, op) !== 'ok') return false;
  S.rev++; // the drawing changed (my change or someone else's): the GitHub dot gets to know
  reflect(op);
  // a mask changed: the members of its group (before and after) clip again; it shows or hides itself
  const now = op.k === 'del' ? null : S.doc.objects[op.id ?? op.o?.id];
  if (wasMask !== null || now?.mask) {
    maskTouched(wasMask);
    if (now?.mask) maskTouched(now.group);
    const g = now && nodes.get(now.id);
    if (g && showHide(now, g)) drawObject(now, g);
  }
  redrawTiles(tiles);
  ghDot();
  if (focus?.shape) queueShapesPanel();
  return true;
}

export const clone = (v) => JSON.parse(JSON.stringify(v));

// ---- images (images.js reads the files; shared.js keeps them in doc.images)
// On screen, each image becomes a blob: address (created once per image). `seenImages` remembers
// the images already seen in this tab, so a copy pasted into another drawing brings its own along.
export const imgURLs = new Map(), seenImages = new Map();
export function imgLook(id) {
  const im = imageOf(S.doc, id) || seenImages.get(id);
  if (!im) return null;
  seenImages.set(id, im);
  let u = imgURLs.get(id);
  if (!u) { u = URL.createObjectURL(dataURLBlob(im.d)); imgURLs.set(id, u); }
  return { href: u, w: im.w, h: im.h };
}
// the ops that put into the drawing the images these objects use and that it doesn't have yet
export function imgOps(objs) {
  const out = [], done = new Set();
  for (const o of objs) {
    if (o.type !== 'image' || done.has(o.img) || imageOf(S.doc, o.img)) continue;
    done.add(o.img);
    const im = seenImages.get(o.img);
    if (im) out.push({ k: 'img', id: o.img, im });
  }
  return out;
}
// current value of a property, with the optional ones' default (arrow in the old format: open head at the end)
export const current = (o, k) => o[k] ?? (k === 'h2' && o.arrow ? 'open' : UNSET[k]);
const UNSET = { wp: [], gw: [], htl: '', hts: 1, pnz: 0, png: 0, hsd: 1, pfix: false, hlum: 0, hlang: 0, hlk: 'linear', hlpts: [], hox: 0, hoy: 0, tl: '', flip: false, fo: 1, so: 1, fa: 1, pa: 1, hw: 0, dl: 1, dg: 1, rot: 0, grot: 0, grots: [], slock: false, lock: false, arrow: false, group: '', hatch: 'solid', hgap: 10, hcol: '', grad: 'none', fill2: '#ffffff', gang: 0, gpts: [], h1: 'none', h2: 'none', c1: '', c2: '', bend: 0, thick: 0, hs: 1, rr: 0, cmp: '', bop: 'unite', boff: false, live: false, mask: '', mks: false, sides: 0, star: 0, font: 'sans', bold: false, italic: false, al: 'l', tw: 0, tm: 0, nib: 'round', nang: 45 }; // value of an optional property the object doesn't have yet

// the op that undoes `op`, computed BEFORE applying it
function inverse(op) {
  switch (op.k) {
    case 'add': {
      const old = S.doc.objects[op.o.id];
      return old ? [{ k: 'add', o: clone(old) }] : [{ k: 'del', id: op.o.id }];
    }
    case 'del': {
      const o = S.doc.objects[op.id];
      return o ? [...imgOps([o]), { k: 'add', o: clone(o) }] : [];
    }
    case 'set': {
      const o = S.doc.objects[op.id];
      if (!o) return [];
      const p = {};
      for (const k in op.p) p[k] = current(o, k);
      return [{ k: 'set', id: op.id, p }];
    }
    case 'ladd':
      return [{ k: 'ldel', id: op.l.id }];
    case 'ldel': {
      const i = layerIndex(S.doc, op.id);
      if (i < 0) return [];
      const objs = Object.values(S.doc.objects).filter((o) => o.layer === op.id);
      return [{ k: 'ladd', l: clone(S.doc.layers[i]), at: i }, ...imgOps(objs), ...objs.map((o) => ({ k: 'add', o: clone(o) }))];
    }
    case 'lset': {
      const l = layerOf(op.id);
      if (!l) return [];
      const p = {};
      for (const k in op.p) p[k] = l[k];
      return [{ k: 'lset', id: op.id, p }];
    }
    case 'lmove':
      return [{ k: 'lmove', id: op.id, to: layerIndex(S.doc, op.id) }];
    case 'dset': {
      const p = {};
      for (const k in op.p) p[k] = S.doc[k] ?? ''; // '' = there was no choice
      return [{ k: 'dset', p }];
    }
    default:
      return [];
  }
}

const undoStack = [], redoStack = [];
// History limit: 300 steps, and also by size. With thousands of objects, each "move them all" step
// kept about 1 MB, so 300 such steps held hundreds of MB. The oldest steps go first; the last one stays.
const UNDO_STEPS = 300, UNDO_BUDGET = 500000; // in ops (an op with a long list of points counts for more)
const opWeight = (op) => { const v = op.o || op.p; return 1 + ((v?.nodes?.length || 0) + (v?.pts?.length || 0)) / 16; };
const weightOf = (e) => (e.w ??= e.undo.reduce((n, op) => n + opWeight(op), 0) + e.redo.reduce((n, op) => n + opWeight(op), 0));
let undoWeight = 0; // of what is in undoStack

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export function pushUndo(entry) {
  queueButtonStates();
  undoStack.push(entry);
  undoWeight += weightOf(entry);
  while (undoStack.length > UNDO_STEPS || (undoStack.length > 1 && undoWeight > UNDO_BUDGET)) undoWeight -= weightOf(undoStack.shift());
  redoStack.length = 0;
}

// several actions in a row become one undo step: the entries pushed since the history had `from` steps
export const undoSteps = () => undoStack.length;
export function joinUndo(from) {
  if (from < 0 || undoStack.length - from < 2) return;
  const parts = undoStack.splice(from);
  undoStack.push({ undo: parts.slice().reverse().flatMap((e) => e.undo), redo: parts.flatMap((e) => e.redo) });
}

// a user action: apply here, send to the server, keep for undo
// locked object: only the lock can change; any other change to it cancels the whole action
const touchesLocked = (ops) => ops.some((op) => {
  const o = (op.k === 'set' || op.k === 'del') && S.doc.objects[op.id];
  return o && o.lock && (op.k === 'del' || Object.keys(op.p).some((k) => k !== 'lock'));
});
const lockedSel = () => S.sel.size > 0 && selected().every((o) => o.lock);

export function exec(ops, { undoable = true, members = true } = {}) {
  if (touchesLocked(ops)) { toast('Locked: tap the padlock to unlock it first'); return false; }
  ops = keepPatterns(relinkMoved(ops));
  if (members) ops = withMembers(ops);
  const invs = [], done = [], d = derived(ops);
  for (const op of ops) {
    const i = inverse(op);
    if (d.apply(op)) { done.push(op); invs.push(i); }
  }
  if (!done.length) return false;
  net.send([...done, ...d.finish()], true);
  if (undoable) pushUndo({ undo: invs.reverse().flat(), redo: done }); // undone last op first
  return true;
}

// continuous change (dragging): apply and send, without going into history
export function transient(ops) {
  if (touchesLocked(ops)) return;
  ops = keepPatterns(relinkMoved(ops));
  const d = derived(ops), done = ops.filter(d.apply);
  net.send([...done, ...d.finish()], false);
}

function replay(ops) {
  const d = derived(ops), done = ops.filter(d.apply);
  net.send([...done, ...d.finish()], true);
  for (const id of [...S.sel]) if (!S.doc.objects[id]) S.sel.delete(id);
  selectionChanged();
}
export function undo() {
  const e = undoStack.pop();
  if (!e) return toast('Nothing to undo');
  queueButtonStates();
  undoWeight -= weightOf(e);
  redoStack.push(e);
  replay(e.undo);
}
export function redo() {
  const e = redoStack.pop();
  if (!e) return toast('Nothing to redo');
  queueButtonStates();
  undoStack.push(e);
  undoWeight += weightOf(e);
  replay(e.redo);
}

// ---------------------------------------------------- live combined shapes
// The result (a curve with `live`) and the shapes kept in it (`cmp` = the result's id) move
// together: whatever changes the result's frame (move, rotate, stretch, change level) brings the
// shapes along, and whatever changes a shape rebuilds the result. This happens here, in whoever made the
// change; the others only receive the ops. What is derived doesn't go into undo: undo
// repeats the change in reverse, and it derives the rest again.

export const isLive = (o) => !!o && o.type === 'bezier' && !!o.live;
const FRAME_KEYS = ['x', 'y', 'w', 'h', 'rot', 'layer'];
const amul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ainv = (m) => { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
const aapp = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

// from the stored nodes to the drawing: box → object frame, then the rotation
function frameMatrix(o) {
  const b = bezBox(o.nodes, o.closed, o.parts);
  const sx = b.w > 0 ? o.w / b.w : 1, sy = b.h > 0 ? o.h / b.h : 1;
  const S0 = [sx, 0, 0, sy, o.x - b.x * sx, o.y - b.y * sy];
  if (!o.rot) return S0;
  const c = boxCenter(localBox(o)), a = (o.rot * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  return amul([co, si, -si, co, c.x - co * c.x + si * c.y, c.y - si * c.x - co * c.y], S0);
}

// the nodes (6 numbers each) of a rectangle or ellipse, without the rotation
function boxNodes(o) {
  const { x, y, w, h } = o, K = 0.5522847498, out = [];
  const add = (px, py, ix, iy, ox, oy) => out.push(px, py, ix, iy, ox, oy);
  if (o.type === 'ellipse') {
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
    add(cx + rx, cy, cx + rx, cy - K * ry, cx + rx, cy + K * ry);
    add(cx, cy + ry, cx + K * rx, cy + ry, cx - K * rx, cy + ry);
    add(cx - rx, cy, cx - rx, cy + K * ry, cx - rx, cy - K * ry);
    add(cx, cy - ry, cx - K * rx, cy - ry, cx + K * rx, cy - ry);
    return out;
  }
  const r = rectRadius(o), k = r * (1 - K);
  if (r <= 0) { for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) add(px, py, px, py, px, py); return out; }
  add(x + r, y, x + k, y, x + r, y); add(x + w - r, y, x + w - r, y, x + w - k, y);
  add(x + w, y + r, x + w, y + k, x + w, y + r); add(x + w, y + h - r, x + w, y + h - r, x + w, y + h - k);
  add(x + w - r, y + h, x + w - k, y + h, x + w - r, y + h); add(x + r, y + h, x + r, y + h, x + k, y + h);
  add(x, y + h - r, x, y + h - k, x, y + h - r); add(x, y + r, x, y + r, x, y + k);
  return out;
}

// ---- regular polygon: a closed curve of corners only, with `sides` = number of sides.
// The nodes of a new polygon form a polygon of radius 100 around (0, 0); the box
// (x, y, w, h) says where and at what size it appears, as with any curve.
export const isPoly = (o) => !!o && o.type === 'bezier' && o.sides > 0;
export const isStar = (o) => isPoly(o) && o.star > 0;
// angle of the 1st corner: in a polygon, the bottom side lies flat; in a star, one point up
const polyBase = (n, star) => -Math.PI / 2 + (star || n % 2 ? 0 : Math.PI / n);
// s = 1 normal, -1 mirrored; phi = rotation relative to the default position; k = inner radius of the
// star ÷ outer radius (0 = polygon)
export function regularNodes(n, phi = 0, s = 1, c = { x: 0, y: 0 }, r = 100, k = 0) {
  const out = [], m = k > 0 ? 2 * n : n;
  for (let i = 0; i < m; i++) {
    const a = s * (phi + polyBase(n, k > 0) + (2 * Math.PI * i) / m), rr = k > 0 && i % 2 ? r * k : r;
    const x = r2(c.x + rr * Math.cos(a)), y = r2(c.y + rr * Math.sin(a));
    out.push(x, y, x, y, x, y);
  }
  return out;
}

// Changes the number of sides of a polygon (or points of a star, and their depth k):
// the center, radius, rotation, mirroring and how much it was stretched in each direction are kept.
export function sidesPatch(o, n, k = o.star || 0) {
  const N = o.nodes, m = N.length / 6;
  let cx = 0, cy = 0, area = 0;
  for (let i = 0; i < m; i++) { cx += N[6 * i] / m; cy += N[6 * i + 1] / m; }
  for (let i = 0; i < m; i++) { const j = (i + 1) % m; area += N[6 * i] * N[6 * j + 1] - N[6 * j] * N[6 * i + 1]; }
  const s = area < 0 ? -1 : 1, r = Math.hypot(N[0] - cx, N[1] - cy) || 100;
  const phi = s * Math.atan2(N[1] - cy, N[0] - cx) - polyBase(o.sides || m, o.star > 0);
  const nodes = regularNodes(n, phi, s, { x: cx, y: cy }, r, k);
  const b = bezBox(N, true), nb = bezBox(nodes, true);
  const sx = b.w > 0 ? o.w / b.w : 1, sy = b.h > 0 ? o.h / b.h : 1;
  const p = { sides: n, ...(k > 0 || o.star ? { star: k } : {}), nodes, x: o.x + (nb.x - b.x) * sx, y: o.y + (nb.y - b.y) * sy, w: nb.w * sx, h: nb.h * sy };
  if (o.rot) {
    // the rotation is around the middle of the box, which changes: the polygon goes back to the same center
    const at = (q, bb) => rotatePoint({ x: q.x + (cx - bb.x) * sx, y: q.y + (cy - bb.y) * sy }, boxCenter(localBox(q)), o.rot);
    const c0 = at(o, b), c1 = at(p, nb);
    p.x += c0.x - c1.x; p.y += c0.y - c1.y;
  }
  for (const k of ['x', 'y', 'w', 'h']) p[k] = r2(p[k]);
  return p;
}

// ---- convert to shape: rectangle, ellipse and regular polygon become an ordinary closed curve
// (same id, same place in the stack, same stroke, fill, hatching, rotation and group), whose
// points are edited: add, remove, move, corner ↔ smooth.
// (an ordinary curve under a lens converts too: the lens goes into its points)
export const convertible = (o) => !!o && (o.type === 'rect' || o.type === 'ellipse' || isPoly(o) || (o.type === 'bezier' && !isLive(o) && (warped(o) || gwarped(o))));
export function curveOps(o) {
  // a bent shape: the curve takes the bent outline and keeps no lens. Not a rectangle, ellipse, polygon or star
  // with a pattern: baked, its pattern would go straight again (the lens bends the pattern too), so it becomes a
  // curve that keeps its lenses and looks the same (Convert to shape again, on that curve, bakes them)
  const plain = o.type === 'bezier' && !isPoly(o), baked = plain || !o.hatch || o.hatch === 'solid' ? lensBaked(o) : null;
  if (plain) return baked ? [{ k: 'set', id: o.id, p: baked }] : [];
  if (isPoly(o)) return [{ k: 'set', id: o.id, p: { sides: 0, ...(o.star ? { star: 0 } : {}), ...(baked || {}) } }];
  const n = { ...clone(o), type: 'bezier', closed: true, nodes: boxNodes(o).map(r2), ...(baked || {}) };
  delete n.rr;
  return [{ k: 'del', id: o.id }, { k: 'add', o: n }];
}

// ---- a lens baked into the shape: the outline as it is seen (every lens on it: its own, then those of its
// groups and selections, up to one over the whole drawing) becomes the curve's own nodes, in drawing
// coordinates with the rotation applied. Returns the patch (nodes, parts, box, rot 0, wp and gw emptied),
// or null when nothing bends it or the bent outline doesn't fit in one curve (then the lens stays).
export function lensBaked(o) {
  // (only the lenses: a surface lens stays on the curve as it is, with its field kept in place below, so its noise,
  // drops and pores still show on the outline and on the pattern; baked in and kept too, it bent the outline twice)
  if (!o || !(warped(o) || gwarped(o))) return null;
  // the main outline (not the copies for background, pattern or light and shade), as boolean.js toItem takes it
  const d = spec(hasSurface(o) ? { ...o, sf: [] } : o).els.filter((e) => e.tag === 'path' && !e.defs && !e.under && !e.lum).map((e) => e.a.d).join(' ');
  const rings = [];
  let ring = null;
  for (const s of parsePath(d)) {
    if (s[0] === 'M') { ring = [[s[1], s[2], s[1], s[2], s[1], s[2]]]; rings.push(ring); continue; }
    if (!ring) continue;
    if (s[0] === 'Z') {
      // the last piece came back to the start: that node is the first one (its incoming handle goes there)
      const a = ring[0], z = ring[ring.length - 1];
      if (ring.length > 2 && Math.hypot(z[0] - a[0], z[1] - a[1]) < 0.01) { a[2] = z[2]; a[3] = z[3]; ring.pop(); }
      ring = null;
      continue;
    }
    const prev = ring[ring.length - 1];
    if (s[0] === 'L') ring.push([s[1], s[2], s[1], s[2], s[1], s[2]]);
    else if (s[0] === 'C') { prev[4] = s[1]; prev[5] = s[2]; ring.push([s[5], s[6], s[3], s[4], s[5], s[6]]); }
  }
  const keep = rings.filter((r) => r.length >= 2), closed = o.type !== 'bezier' || !!o.closed;
  const W = keep.flat(2);
  if (!keep.length || W.length > 11994) return null;
  if (o.rot && o.type !== 'line') {
    const c = boxCenter(localBox(o));
    for (let i = 0; i < W.length; i += 2) { const q = rotatePoint({ x: W[i], y: W[i + 1] }, c, o.rot); W[i] = q.x; W[i + 1] = q.y; }
  }
  const np = nodesPatch(W, closed, keep.map((r) => r.length));
  // the surface's field stays where it was (exactly so for a shape that isn't turned: the field turns with the shape)
  const lb = localBox(o), sf = hasSurface(o) ? { sf: [o.sf[0], o.sf[1], o.sf[2], o.sf[3], r2(o.sf[4] + np.x - lb.x), r2(o.sf[5] + np.y - lb.y)] } : {};
  return { ...np, ...sf, wp: [], gw: [] };
}

// takes the stored shape m through transformation T (from drawing to drawing): returns the ops
function mapMember(m, T, layer, out) {
  const L = [T[0], T[1], T[2], T[3]], det = L[0] * L[3] - L[1] * L[2];
  const extra = layer ? { layer } : {};
  if (m.type === 'line') {
    const a = aapp(T, m.x1, m.y1), b = aapp(T, m.x2, m.y2), p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y), ...extra };
    if (m.thick > 0) p.thick = clamp(r2(m.thick * Math.sqrt(Math.abs(det))), 1, 300);
    if (m.bend && det < 0) p.bend = -m.bend;
    out.push({ k: 'set', id: m.id, p });
    return;
  }
  const toWorldNodes = () => {
    let W;
    if (m.type === 'bezier') W = bezierNodes(m);
    else W = boxNodes(m);
    if (m.rot) { const c = boxCenter(localBox(m)); for (let i = 0; i < W.length; i += 2) { const q = rotatePoint({ x: W[i], y: W[i + 1] }, c, m.rot); W[i] = q.x; W[i + 1] = q.y; } }
    for (let i = 0; i < W.length; i += 2) { const q = aapp(T, W[i], W[i + 1]); W[i] = q.x; W[i + 1] = q.y; }
    return W;
  };
  if (m.type === 'rect' || m.type === 'ellipse') {
    const a = ((m.rot || 0) * Math.PI) / 180, u = { x: Math.cos(a), y: Math.sin(a) }, v = { x: -Math.sin(a), y: Math.cos(a) };
    const Lu = { x: L[0] * u.x + L[2] * u.y, y: L[1] * u.x + L[3] * u.y }, Lv = { x: L[0] * v.x + L[2] * v.y, y: L[1] * v.x + L[3] * v.y };
    const nu = Math.hypot(Lu.x, Lu.y), nv = Math.hypot(Lv.x, Lv.y);
    const ortho = Math.abs(Lu.x * Lv.x + Lu.y * Lv.y) <= 1e-6 * nu * nv;
    const roundOK = m.type === 'ellipse' || !(m.rr > 0) || Math.abs(nu - nv) <= 1e-6 * nu;
    if (ortho && roundOK) {
      // stays a rectangle/ellipse: only moves, rotates and resizes along its own axes
      const c = aapp(T, ...Object.values(boxCenter(localBox(m)))), w = m.w * nu, h = m.h * nv;
      let rot = (Math.atan2(Lu.y, Lu.x) * 180) / Math.PI;
      rot = Math.round((((rot + 180) % 360 + 360) % 360 - 180) * 100) / 100;
      const p = { x: r2(c.x - w / 2), y: r2(c.y - h / 2), w: r2(w), h: r2(h), rot, ...extra };
      if (m.rr > 0) p.rr = r2(m.rr * nu);
      out.push({ k: 'set', id: m.id, p });
      return;
    }
    // stretched on the bias: becomes a curve (with the same id, in the same place in the stack)
    const W = toWorldNodes(), n = { ...clone(m), type: 'bezier', closed: true, ...nodesPatch(W, true), ...extra };
    delete n.rr;
    out.push({ k: 'del', id: m.id }, { k: 'add', o: n });
    return;
  }
  if (m.type === 'bezier') {
    out.push({ k: 'set', id: m.id, p: { ...nodesPatch(toWorldNodes(), m.closed, m.parts), ...extra } });
    if (isLive(m)) for (const k of membersOf(S.doc, m.id)) mapMember(k, T, layer, out); // combined shape inside another
  }
}

// ops that must go along: deleting the result deletes the stored shapes (this goes into undo)
function withMembers(ops) {
  const out = ops.slice(), seen = new Set(ops.filter((op) => op.k === 'del').map((op) => op.id));
  const walk = (rid) => {
    for (const m of membersOf(S.doc, rid)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push({ k: 'del', id: m.id });
      if (isLive(m)) walk(m.id);
    }
  };
  for (const op of ops) if (op.k === 'del' && isLive(S.doc.objects[op.id])) walk(op.id);
  return out;
}

// applies a change's ops and gathers what derives from them
function derived(ops) {
  const mine = new Set(ops.map((op) => op.id ?? op.o?.id)), dirty = new Set(), extra = [], touched = new Set();
  return {
    apply(op) {
      const before = op.k === 'set' || op.k === 'del' || op.k === 'add' ? S.doc.objects[op.id ?? op.o.id] : null;
      let F = null;
      if (op.k === 'set' && isLive(before) && !('nodes' in op.p) && FRAME_KEYS.some((k) => k in op.p) && before.w > 0 && before.h > 0) F = frameMatrix(before);
      if (before?.cmp) dirty.add(before.cmp);
      if (!apply(op)) return false;
      touched.add(op.id ?? op.o?.id);
      const o = S.doc.objects[op.id ?? op.o?.id];
      if (o?.cmp) dirty.add(o.cmp);
      if (F && o.w > 0 && o.h > 0) {
        const T = amul(frameMatrix(o), ainv(F)), list = [];
        const ident = Math.abs(T[0] - 1) + Math.abs(T[1]) + Math.abs(T[2]) + Math.abs(T[3] - 1) + Math.abs(T[4]) + Math.abs(T[5]) < 1e-9;
        const layer = 'layer' in op.p ? op.p.layer : null;
        if (!ident || layer) for (const m of membersOf(S.doc, o.id)) if (!mine.has(m.id)) mapMember(m, ident ? [1, 0, 0, 1, 0, 0] : T, layer, list);
        for (const d of list) if (apply(d)) extra.push(d);
      }
      return true;
    },
    // rebuilds the results of the shapes that changed (and of whoever keeps them, if that is the case)
    finish() {
      const queue = [...dirty], done = new Set();
      while (queue.length) {
        const rid = queue.shift();
        if (done.has(rid)) continue;
        done.add(rid);
        const R = S.doc.objects[rid];
        if (!isLive(R)) continue;
        const op = refreshOp(rid);
        if (op === 'later') continue;
        if (op && apply(op)) { extra.push(op); if (R.cmp) { done.delete(R.cmp); queue.push(R.cmp); } } // whoever keeps it rebuilds after it
      }
      // connectors: the lines attached to what changed follow (see connect.js)
      for (const op of extra) touched.add(op.id ?? op.o?.id);
      for (const op of linkOps(touched)) if (apply(op)) extra.push(op);
      return extra;
    },
  };
}

// the op that rebuilds result rid; 'later' if Paper.js is still loading (then it goes afterward)
function refreshOp(rid) {
  const P = window.paper;
  if (!P?.project) {
    loadPaper().then(() => { const op = refreshOp(rid); if (op && op !== 'later' && apply(op)) net.send([op], true); }).catch(() => {});
    return 'later';
  }
  const R = S.doc.objects[rid];
  let r = null;
  try { r = compoundShape(P, S.doc, rid); } catch (err) { console.error(err); return null; }
  let W, parts;
  if (r && r.nodes.length <= 11994) { W = r.nodes; parts = r.parts; }
  else {
    // nothing left: a single invisible point, at the center of where it was
    const c = boxCenter(localBox(R));
    W = [c.x, c.y, c.x, c.y, c.x, c.y, c.x, c.y, c.x, c.y, c.x, c.y]; parts = [2];
  }
  return { k: 'set', id: rid, p: nodesPatch(W, true, parts) };
}

// opens the shapes tab of a combined shape
export function openShapeTab(id) {
  openSameDrawing(pageUrl({ room, focus: id, shape: '1' }));
}

// place in the stack for a new shape in the shapes tab: on top of those already there
export function memberSlot() {
  const R = S.doc.objects[curLevel()];
  const ms = R ? membersOf(S.doc, R.id) : [];
  return { layer: R?.layer || S.layer, z: ms.length ? ms[ms.length - 1].z + 1 : (R?.z || 0) + 1 };
}

// Undoes the combination: 'release' = the shapes become ordinary objects again, in place of the result;
// 'flatten' = only the result stays, as an ordinary curve.
export function breakCompound(rid, how) {
  const R = S.doc.objects[rid];
  if (!isLive(R)) return;
  const ms = membersOf(S.doc, rid);
  if (how === 'flatten') {
    // its lenses (its own and those of its groups, up to the drawing's) go into the curve: no lens is left
    const baked = lensBaked(R);
    exec([{ k: 'set', id: rid, p: { live: false, ...(baked || {}) } }, ...ms.map((m) => ({ k: 'del', id: m.id }))]);
    toast(bentByLens(R) && !baked ? 'Now a plain curve (too many points to take in the lens: the lens stays)' : 'Now a plain curve: the shapes inside it were dropped');
    return;
  }
  // inside another combined shape, the shapes go up one level (the bottom one inherits its operation)
  // the combined shape's own lenses (wp and gw) go onto each shape as gw pieces, so they stay bent as before
  // (a lens bends point by point: bending the union = the union of the bent shapes)
  const n = ms.length, step = 1 / (n + 1), up = R.cmp || '', lens = lensCarry(R);
  exec([
    ...ms.map((m, i) => ({ k: 'set', id: m.id, p: { ...(lens ? { gw: lens.put(m) } : {}), cmp: up, layer: R.layer, z: R.z - (n - 1 - i) * step, group: up ? '' : R.group || '', grot: up ? 0 : current(R, 'grot'), grots: up ? [] : current(R, 'grots'), ...(up && i === 0 ? { bop: current(R, 'bop') } : {}) } })),
    { k: 'del', id: rid },
  ], { members: false });
  if (focus?.shape && up) setLevel(up);
  if (!focus) select(ms.map((m) => m.id));
  toast('The shapes are separate again');
}

// Editing a shape (stretching it, moving its points; also a group being stretched) doesn't move its pattern:
// the pattern starts at the object's corner, so when the shape changes the offset (hox, hoy) is adjusted
// to keep the pattern where it was on the page. Moving or turning the whole object still carries it along.
const SHAPE_KEYS = ['w', 'h', 'nodes', 'parts', 'pts', 'rr', 'sides', 'star'];
const hasPattern = (o) => o && o.hatch && o.hatch !== 'solid' && (o.type === 'rect' || o.type === 'ellipse' || o.type === 'bezier');
function keepPatterns(ops) {
  return ops.map((op) => {
    if (op.k !== 'set' || !op.p || 'hox' in op.p || 'hoy' in op.p) return op;
    const o = S.doc.objects[op.id];
    if (!hasPattern(o) || !SHAPE_KEYS.some((k) => k in op.p)) return op;
    const n = { ...o, ...op.p };
    if (!(n.w >= 0) || !(n.h >= 0)) return op;
    const q = rotatePoint({ x: o.x + (o.hox || 0), y: o.y + (o.hoy || 0) }, boxCenter(localBox(o)), o.rot || 0);
    const a = rotatePoint(q, boxCenter(localBox(n)), -(n.rot || 0));
    const hox = wrapOffset(n, r2(a.x - n.x)), hoy = wrapOffset(n, r2(a.y - n.y));
    if (Math.abs(hox - (o.hox || 0)) < 0.005 && Math.abs(hoy - (o.hoy || 0)) < 0.005) return op;
    return { ...op, p: { ...op.p, hox, hoy } };
  });
}

export const pick = (o, keys) => {
  const p = {};
  for (const k of keys) p[k] = current(o, k);
  return p;
};
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);

// Drag transaction: remembers the "before"; at the end it becomes ONE undo entry.
export function beginTx(ids, keysOf = (o) => GEO[o.type]) {
  const before = new Map();
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (o) before.set(id, pick(o, hasPattern(o) ? [...new Set([...keysOf(o), 'hox', 'hoy'])] : keysOf(o)));
  }
  gestureStart(ids); // heavy objects are drawn fast until it ends (fast-draw.js)
  return {
    before,
    commit() {
      gestureEnd();
      const u = [], r = [];
      for (const [id, b] of before) {
        const o = S.doc.objects[id];
        if (!o) continue;
        const a = pick(o, Object.keys(b));
        if (!same(a, b)) { u.push({ k: 'set', id, p: b }); r.push({ k: 'set', id, p: a }); }
      }
      if (r.length) pushUndo({ undo: u, redo: r });
      net.flush();
    },
    revert() {
      gestureEnd();
      transient([...before].map(([id, p]) => ({ k: 'set', id, p })));
      net.flush();
    },
  };
}
