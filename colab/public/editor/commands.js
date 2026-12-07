// commands.js — style and commands: the style of new objects, delete, copy, group, flip, combine, order
// (moved out of app.js; the parts connect through import/export, see app.js)

import { boxCenter, fillLayers, isTexture, wrapOffset, flipPatch, gDepth, gIn, gParts, gPatch, gRots, isMask, layerIndex, lineFrame, localBox, rotatePoint, shownBox, textPaint } from '../shared.js';
import { baseDepth, baseGroup, copyPath, unitOf } from './groups.js';
import { clamp, store } from '../ui.js';
import { refreshStyles } from './styles-panel.js';
import { toast } from './chips.js';
import { deleteNode, leaveNodeEdit, nodesPatch } from './bezier.js';
import { linkCopies } from './connectors-ui.js';
import { canCombine, combineSeq, loadPaper, membersOf } from '../boolean.js';
import { selFrame } from './actions.js';
import { S, focus, r2, tiling, uid } from './state.js';
import { addNew, curLevel, focusSlots, focusTl, isTexty, layerOf, newProps, usable } from './render.js';
import { beginTx, clone, current, exec, imgOps, isLive, memberSlot, pick, transient } from './ops.js';
import { queueOverlay, select, selected } from './selection.js';

// ------------------------------------------------------- style and creation

// closed shapes accept a fill

export const fillable = (o) => o.type === 'text' || o.type === 'tex' || o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

export function styleFor(type) {
  let { stroke, fill, sw, dash, op } = S.style;
  if (type === 'rect' || type === 'ellipse') {
    // fill: background (solid color or gradient) and, on top, the pattern with its own color
    const st = S.style, pat = st.hatch !== 'solid' && st.hcol !== 'none';
    if (stroke === 'none' && fill === 'none' && !pat) stroke = '#1e1e1e';
    const out = { stroke, fill, sw, dash, op, ...dashGaps(st), ...opGaps(st, true) };
    if (fill !== 'none' && st.grad !== 'none') Object.assign(out, { grad: st.grad, fill2: st.fill2, gang: st.gang, ...(st.gpts?.length === 4 ? { gpts: st.gpts } : {}) });
    if (pat) Object.assign(out, { hatch: st.hatch, hgap: st.hgap, hcol: st.hcol, ...(st.hw > 0 ? { hw: st.hw } : {}), ...(st.hsd > 1 && isTexture(st.hatch) ? { hsd: st.hsd } : {}), ...(st.hatch === 'tile' ? { htl: st.htl || '', ...(st.hts > 0 && st.hts !== 1 ? { hts: st.hts } : {}) } : {}), ...(st.pfix ? { pfix: true } : {}), ...(st.pnz > 0 ? { pnz: st.pnz, ...(st.png > 0 ? { png: st.png } : {}) } : {}), ...lumStyle(st) });
    return out;
  } else {
    if (stroke === 'none') stroke = '#1e1e1e';
    fill = 'none';
  }
  return { stroke, fill, sw, dash, op, ...dashGaps(S.style), ...opGaps(S.style, false) };
}
// light and shade over the pattern (any pattern): only when on
export const lumStyle = (s) => ({ ...(s.hlum > 0 ? { hlum: s.hlum, hlang: s.hlang || 0, ...(s.hlk === 'radial' ? { hlk: 'radial' } : {}), ...(s.hlpts?.length === 4 ? { hlpts: s.hlpts } : {}) } : {}), ...(s.hox ? { hox: s.hox } : {}), ...(s.hoy ? { hoy: s.hoy } : {}) });
// separate opacities of the style: only those that differ from 100% (background and pattern, only with a fill)
export const opGaps = (s, filled) => {
  const out = {};
  for (const k of filled ? ['so', 'fa', 'pa'] : ['so']) if (s[k] !== undefined && s[k] < 1) out[k] = s[k];
  return out;
};
// the opacities the object shows, separately: the `op` (old format, the whole object) multiplied
export const opacities = (o) => {
  const op = o.op ?? 1, r = (v) => Math.round(v * 1000) / 1000;
  return { so: r((o.so ?? 1) * op), fa: r((o.fa ?? 1) * op), pa: r((o.pa ?? 1) * op) };
};
// the opacity a draft (stroke being drawn) is shown with
export const draftOp = (st) => (st.op ?? 1) * (st.so ?? 1);
// dash spacing: only goes into the object when it differs from the line type's design
const dashGaps = (s) => ({ ...(s.dl && s.dl !== 1 ? { dl: s.dl } : {}), ...(s.dg && s.dg !== 1 ? { dg: s.dg } : {}) });


function stylePatch(o, key, val) {
  // opacity of the stroke, the background or the pattern. An object with the old `op` (a single number, for the whole
  // object): it goes into all three, which keep what was visible, and `op` goes back to 100%
  if (key === 'so' || key === 'fa' || key === 'pa') {
    if (o.type === 'image') return key === 'so' ? { fo: val } : null; // on an image the stroke is the frame
    if (key !== 'so' && !fillable(o)) return null;
    const p = o.op < 1 ? { op: 1, ...opacities(o) } : {};
    p[key] = val;
    return p;
  }
  // image: only the frame (color, width, line type, its opacity) and the opacity
  if (o.type === 'image') return FILL_KEYS.has(key) ? null : { [key]: val };
  if (key === 'fo') return null;
  if (key === 'sw') return isTexty(o) ? textOutline(o, val) : { sw: val };
  if (FILL_KEYS.has(key)) {
    if (!fillable(o)) return null;
    const p = {};
    // old format (hatching in the fill color, no background): converts to the two-layer one,
    // with the same design, before changing one of the colors or the type (a tiling's fill is
    // already its background, so it is never converted)
    if (key !== 'hgap' && key !== 'gang' && key !== 'hw' && key !== 'hsd' && key !== 'pnz' && key !== 'png' && key !== 'pfix' && o.hatch && o.hatch !== 'solid' && o.hatch !== 'tile' && !o.hcol) { p.hcol = o.fill; p.fill = 'none'; }
    p[key] = val;
    if (key === 'hatch' && val !== 'solid' && !(p.hcol || o.hcol)) p.hcol = S.style.hcol === 'none' ? '#1e1e1e' : S.style.hcol;
    if (key === 'grad' && val !== 'none' && !o.fill2) p.fill2 = S.style.fill2;
    // changing the gradient type resets the ends to automatic (in linear they are start and end; in radial, center and edge)
    if (key === 'grad' && o.gpts?.length && val !== (o.grad || 'none')) p.gpts = [];
    if (key === 'hlk' && o.hlpts?.length && val !== (o.hlk || 'linear')) p.hlpts = []; // the same for the light and shade
    // (an object may end up with no stroke, no background and no pattern: invisible, but still there;
    // Daniel's choice, 2026-12-02 — select it with Ctrl+A, a selection box or its level)
    const fl = fillLayers({ ...o, ...p });
    // text with only a pattern (no background): the letters get an outline, otherwise they would only be hatched
    if (isTexty(o) && !(o.ow > 0) && fl.base === 'none' && fl.pat && o.stroke !== 'none') p.ow = textOutline(o, S.style.sw).ow;
    return p;
  }
  if (key === 'stroke' && val === 'none') return fillable(o) ? { stroke: val } : null; // (a thin line without stroke would be nothing at all)
  // text with a fill: the stroke is the letter outline; picking a color without an outline turns it on
  if (key === 'stroke' && isTexty(o) && !(o.ow > 0)) { const fl = fillLayers(o); if (fl.base !== 'none' || fl.pat) return { stroke: val, ...textOutline(o, S.style.sw) }; }
  return { [key]: val };
}

// Width on a text = letter outline (`ow`, stored as a fraction of the letter size). Text
// in the usual format (whole letter in the stroke color): the inside becomes that same color, so
// it isn't left hollow.
export function textOutline(o, px) {
  const p = { ow: Math.min(0.5, Math.max(0, Math.round((px / o.size) * 10000) / 10000)) };
  if (textPaint(o).legacy) p.fill = o.stroke === 'none' ? '#1e1e1e' : o.stroke;
  return p;
}

const FILL_KEYS = new Set(['fill', 'grad', 'fill2', 'gang', 'hatch', 'hcol', 'hgap', 'hw', 'hsd', 'pnz', 'png', 'htl', 'hts', 'pfix', 'hlum', 'hlang', 'hlk', 'hlpts', 'hox', 'hoy']);

let styleTx = null;
// what the style buttons change: the selection; with no selection, in a single-object tab, the
// object itself (in the shapes tab, the combined shape that is open)
export function styleTargets() {
  if (S.sel.size || !focus || focus.missing) return selected();
  const o = S.doc.objects[focus.shape ? curLevel() : focus.id];
  return o && usable(layerOf(o.layer)) ? [o] : [];
}
// phase: 'set' (click), 'drag' (dragging the bar), 'end'
export function setStyle(key, val, phase = 'set') {
  S.style[key] = val;
  store.set('style', S.style);
  const ops = [], targets = styleTargets();
  for (const o of targets) {
    const p = stylePatch(o, key, val);
    if (p) ops.push({ k: 'set', id: o.id, p });
  }
  if (phase === 'set') {
    if (ops.length) exec(ops);
    refreshStyles();
    return;
  }
  if (!styleTx) styleTx = beginTx(targets.map((o) => o.id), (o) => [...(isTexty(o) ? ['ow', 'fill', 'hgap', 'gang', 'dl', 'dg'] : fillable(o) ? ['sw', 'hgap', 'hts', 'hlum', 'hlang', 'gang', 'dl', 'dg', 'pnz', 'png'] : o.type === 'image' ? ['sw', 'dl', 'dg', 'fo'] : ['sw', 'dl', 'dg']), 'op', 'so', 'fa', 'pa', 'hw',
    // colors dragged in the color picker (color-picker.js)
    ...(o.type === 'image' ? ['stroke'] : ['stroke', 'fill', 'fill2', 'hcol'])]);
  transient(ops);
  if (phase === 'end') endStyleDrag();
}
// several style keys at once, as one undo step (a gradient chosen on a shape without a
// background also sets its start color: two separate setStyle calls needed two undos)
export function setStyles(pairs) {
  for (const [k, v] of pairs) S.style[k] = v;
  store.set('style', S.style);
  const ops = [];
  for (const o of styleTargets()) {
    let p = null;
    for (const [k, v] of pairs) { const q = stylePatch({ ...o, ...p }, k, v); if (q) p = { ...p, ...q }; }
    if (p) ops.push({ k: 'set', id: o.id, p });
  }
  if (ops.length) exec(ops);
  refreshStyles();
}
export function endStyleDrag() {
  if (!styleTx) return;
  styleTx.commit();
  styleTx = null;
  refreshStyles();
}

export function activeLayerOK() {
  if (focus?.missing) { toast('The object in this tab was deleted'); return false; }
  const l = layerOf((focus && focusSlots(1)?.layer) || S.layer);
  if (!l.visible) { toast('The active level is hidden'); return false; }
  if (l.locked) { toast('The active level is locked'); return false; }
  return true;
}

export const nextZ = () => ++S.zmax;

export function deleteSelection() {
  if (S.ui.nodeEdit) return deleteNode();
  if (!S.sel.size) return;
  // in a combined shape's tab, Result is the whole shape the tab shows: it is deleted in the drawing, not here
  if (focus?.shape && S.sel.has(focus.id)) return toast('Result is the whole shape: to delete it, go back to the drawing');
  if (exec([...S.sel].map((id) => ({ k: 'del', id })))) select([]);
}

export function addCopies(objs, dx, dy, pool = S.doc) { // pool: where the shapes kept in combined ones come from (pasting from another drawing)
  if (!objs.length || !activeLayerOK()) return;
  const pre = imgOps(objs); // copies from another drawing (pasting after opening another one): the image comes along
  const newGroup = new Map(); // the copy of a group is a new group
  const slot = focus && focusSlots(objs.length); // in the isolation tab the copies go into the open group
  const group = slot && newProps().group;
  // (the open group's path and frame angles; the copies' own groups go inside it)
  const ref = slot && group && Object.values(S.doc.objects).find((m) => gIn(m.group, group));
  const outer = slot ? { parts: gParts(group), rots: ref ? gRots(ref).slice(0, gDepth(group)) : gParts(group).map(() => 0) } : null;
  // the copies belong where they land: a tiling's tab puts them in its motif, the drawing takes them out of one
  const tl = tiling ? tiling.id : focusTl();
  const setTl = (o) => { if (tl) o.tl = tl; else delete o.tl; };
  const list = objs.slice().sort((a, b) => a.z - b.z).map((src, i) => {
    const o = clone(src);
    o.id = uid();
    delete o.lock; // the copy of a locked object is born unlocked
    setTl(o);
    if (slot) {
      // from inside the open group, only the levels below it are copied; from elsewhere, all of them
      const inside = gIn(src.group, group), skip = inside ? gDepth(group) : 0;
      const own = copyPath(src.group, newGroup).slice(skip), rots = gRots(src).slice(skip);
      Object.assign(o, { layer: slot.layer, z: slot.zs[i] }, gPatch([...outer.parts, ...own], [...outer.rots, ...rots]));
    } else {
      o.z = nextZ();
      // (duplicating inside a group entered by double-clicking: the copy stays in that group)
      if (o.group) o.group = copyPath(o.group, newGroup, gIn(o.group, baseGroup()) ? baseDepth() : 0).join('/');
      if (!layerOf(o.layer) || layerOf(o.layer).locked || !layerOf(o.layer).visible) o.layer = S.layer;
    }
    if (focus?.shape) Object.assign(o, { cmp: curLevel(), group: '', layer: memberSlot().layer, z: memberSlot().z + i });
    Object.assign(o, movePatch(o.type, o, dx, dy));
    return o;
  });
  linkCopies(objs.slice().sort((a, b) => a.z - b.z), list);
  // a combined shape brings along the shapes kept in it (copies, with new ids)
  const extra = [];
  const copyMembers = (srcId, newId) => {
    for (const m of membersOf(pool, srcId)) {
      const c = clone(m);
      c.id = uid(); c.cmp = newId;
      setTl(c);
      Object.assign(c, movePatch(c.type, c, dx, dy));
      extra.push(c);
      if (isLive(m)) copyMembers(m.id, c.id);
    }
  };
  objs.slice().sort((a, b) => a.z - b.z).forEach((src, i) => {
    if (!isLive(src)) return;
    if (membersOf(pool, src.id).length) copyMembers(src.id, list[i].id);
    else list[i].live = false; // the original was already deleted: the copy stays as an ordinary curve
  });
  if (extra.length) {
    const fmap = new Map(list.map((o) => [o.id, o]));
    for (const c of extra) { const R = fmap.get(c.cmp); if (R) c.layer = R.layer; }
    if (!exec([...pre, ...[...list, ...extra].map((o) => ({ k: 'add', o }))])) return;
  } else addNew(list, pre);
  select(list.map((o) => o.id), true, !!S.ui.drill && list.every((o) => gIn(o.group, S.ui.drill)));
}

// Group: all get the same `group`. The group then takes a single place in the stack:
// it goes entirely to the level and height of its topmost member, keeping the internal order.
// Groups nest: grouping groups makes a group of groups (each member gets one more level in its
// `group` path, right below the open group, if any); ungrouping undoes only that level.
export function groupSelection() {
  if (focus?.shape) return toast('Shapes in a combined shape are not grouped');
  if (focus && !focus.gid) return toast('Draw or paste something else here first, or group in the whole drawing');
  const objs = selected();
  if (objs.length < 2) return toast('Select two or more objects to group');
  const units = new Set(objs.map((o) => unitOf(o) || o.id));
  if (units.size < 2) return toast('These objects are already a group');
  const li = (o) => layerIndex(S.doc, o.layer);
  const sorted = objs.slice().sort((a, b) => li(a) - li(b) || a.z - b.z || (a.id < b.id ? -1 : 1));
  const topObj = sorted[sorted.length - 1], n = sorted.length;
  const mine = new Set(sorted.map((o) => o.id));
  // the members squeeze in right below the top one, without going under anyone else
  let below = -Infinity;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (o.layer === topObj.layer && !mine.has(id) && o.z < topObj.z && o.z > below) below = o.z;
  }
  if (below === -Infinity) below = topObj.z - n;
  const step = (topObj.z - below) / n, group = uid(), base = baseDepth();
  exec(sorted.map((o, i) => {
    const parts = gParts(o.group), rots = gRots(o);
    parts.splice(base, 0, group);
    rots.splice(base, 0, 0); // the new frame starts straight
    return { k: 'set', id: o.id, p: { ...gPatch(parts, rots), layer: topObj.layer, z: topObj.z - (n - 1 - i) * step } };
  }));
  select(sorted.map((o) => o.id), false, !!S.ui.drill);
  toast(units.size === n ? `${n} objects grouped` : `${units.size} pieces grouped (groups inside a group)`);
}

// undoes only the outer group of each selected piece (the groups inside it stay groups)
export function ungroupSelection() {
  if (focus?.shape) return toast('To ungroup, use the whole drawing');
  const base = baseDepth();
  let freed = 0;
  const ops = selected().filter((o) => gDepth(o.group) > base).map((o) => {
    const parts = gParts(o.group), rots = gRots(o);
    // the mask of the group being undone has nothing left to clip: it becomes an ordinary shape again
    const free = o.mask && parts.length === base + 1;
    if (free) freed++;
    parts.splice(base, 1);
    rots.splice(base, 1);
    return { k: 'set', id: o.id, p: { ...gPatch(parts, rots), ...(free ? { mask: '', mks: false } : {}) } };
  });
  if (!ops.length) return toast('No group in the selection');
  const inner = ops.some((op) => gDepth(op.p.group) > base);
  exec(ops);
  queueOverlay();
  toast((inner ? 'Ungrouped one level (the groups inside are still groups)' : 'Ungrouped') + (freed ? '; the mask is an ordinary shape again' : ''));
}

// Flip the selection (axis 'x' = horizontal, 'y' = vertical). The mirror line passes through the
// center of the frame shown on screen and follows its axes: in a rotated group (grot) or a
// rotated object, the mirror is in the frame's own reference, which stays where it is.
export function flipSelection(axis) {
  if (S.ui.nodeEdit) leaveNodeEdit();
  const objs = selected();
  if (!objs.length) return toast('Select something to flip');
  if (objs.every(isTexty) && objs.length === 1) return toast('Text and formulas are not mirrored');
  let c, g;
  if (objs.length === 1 && objs[0].type === 'line') { const F = lineFrame(objs[0]); c = F.c; g = F.rot; }
  else if (objs.length === 1) { c = shownCenter(objs[0]); g = objs[0].rot || 0; } // (with a lens: the bent drawing's middle)
  else { const F = selFrame(objs); c = F.c; g = F.rot; }
  const base = baseDepth(); // the frames of the groups being flipped mirror; the open group's, not
  const ops = objs.map((o) => ({ k: 'set', id: o.id, p: flipPatch(o, axis, c, g, base) }));
  // the shapes kept in a combined shape flip along (by the same line)
  const walk = (rid) => { for (const m of membersOf(S.doc, rid)) { ops.push({ k: 'set', id: m.id, p: flipPatch(m, axis, c, g) }); if (isLive(m)) walk(m.id); } };
  for (const o of objs) if (isLive(o)) walk(o.id);
  exec(ops);
  queueOverlay();
}

// Unite, intersect or subtract the selected shapes ('unite' | 'intersect' | 'subtract'). The result
// is a closed curve (with holes and loose pieces, if any) that takes the place of the top one, with
// the color and stroke of the back one; the shapes used go away. All in a single undo step.
let combining = false;
export async function combineSelection(kind) {
  if (combining) return;
  if (S.ui.nodeEdit) leaveNodeEdit();
  // what has no "inside" (text, pen stroke, line, open curve) is left out and stays as it is
  const all = selected(), first = all.filter(canCombine), left = all.length - first.length;
  if (all.some(isMask)) return toast('A mask cannot be combined with other shapes'); // (confusing: masks stay out of Unite, Subtract, Intersect)
  if (first.length < 2) return toast(left ? 'Select two or more shapes (rectangles, ellipses, closed curves or thick arrows); text, pen strokes, lines and open curves cannot be combined' : 'Select two or more shapes');
  let P;
  combining = true;
  try { P = await loadPaper(); } catch { return toast('Could not load the shape tools'); } finally { combining = false; }
  // while it was loading, someone may have changed things: use the current state
  const objs = first.map((o) => S.doc.objects[o.id]).filter(Boolean);
  if (objs.length < 2 || !objs.every(canCombine)) return toast('The selection changed; try again');
  const note = left ? ` (${left} other object${left > 1 ? 's' : ''} left as ${left > 1 ? 'they were' : 'it was'})` : '';
  const li = (o) => layerIndex(S.doc, o.layer);
  const sorted = objs.slice().sort((a, b) => li(a) - li(b) || a.z - b.z || (a.id < b.id ? -1 : 1));
  let r;
  try { r = combineSeq(P, sorted, sorted.map(() => kind)); } catch (err) { console.error(err); return toast('These shapes could not be combined'); }
  if (!r) return toast(kind === 'intersect' ? 'These shapes do not overlap' : 'Nothing would be left');
  if (r.nodes.length > 11994) return toast('The result would have too many points');
  const back = sorted[0], top = sorted[sorted.length - 1];
  const parts = r.parts.length > 1 ? r.parts : undefined;
  const o = {
    id: uid(), type: 'bezier', layer: top.layer, z: top.z, closed: true,
    ...pick(back, ['stroke', 'fill', 'sw', 'dash', 'dl', 'dg', 'op', 'so', 'fa', 'pa', 'hatch', 'hgap', 'hcol', 'hw', 'hsd', 'pnz', 'png', 'htl', 'hts', 'pfix', 'hlum', 'hlang', 'hlk', 'hlpts', 'hox', 'hoy', 'grad', 'fill2', 'gang', 'gpts']),
    ...nodesPatch(r.nodes, true, parts),
  };
  if (top.tl) o.tl = top.tl; // in a tiling's tab: the result stays in the motif
  if (back.type === 'line' && o.fill === 'none') o.fill = back.stroke; // thick arrow without an inside color
  // stays in the group (the innermost) that holds all the shapes, if any
  let common = gParts(top.group);
  for (const s of sorted) { const p = gParts(s.group); let k = 0; while (k < common.length && p[k] === common[k]) k++; common = common.slice(0, k); }
  if (common.length) { Object.assign(o, gPatch(common, gRots(top))); o.slock = current(top, 'slock'); }
  // The shapes used don't disappear: they are kept in the result (hidden), each with its own
  // operation, to be edited later in the shapes tab. The back one is the base.
  o.live = true;
  // In the shapes tab, the new combination goes INSIDE the open shape (one more level in the tree),
  // in place of the shapes it joined and with the back one's operation; otherwise it would end up outside and
  // the tab would be left empty.
  if (focus?.shape) Object.assign(o, { cmp: curLevel(), bop: back.bop || 'unite', boff: false, group: '' });
  const n = sorted.length;
  const ops = [{ k: 'add', o }, ...sorted.map((s, i) => ({ k: 'set', id: s.id, p: { cmp: o.id, bop: kind, layer: top.layer, z: top.z - (n - i) * 1e-3, group: '', grot: 0, grots: [], boff: false } }))];
  if (!exec(ops)) return;
  select([o.id]);
  toast((kind === 'unite' ? 'Shapes united' : kind === 'intersect' ? 'Kept only where the shapes overlap' : 'Front shapes cut out of the back one') + note);
}

// (S.ui.clipboard: see the state, up above)
export const duplicate = () => addCopies(selected(), 20 / S.view.k, 20 / S.view.k);

export function reorder(front) {
  const objs = selected().sort((a, b) => a.z - b.z);
  if (!objs.length) return;
  if (focus) {
    // in the isolation tab the order only changes within the open group
    const slot = focusSlots(objs.length, front, new Set(objs.map((o) => o.id)));
    if (slot) exec(objs.map((o, i) => ({ k: 'set', id: o.id, p: { z: slot.zs[i] } })));
    return;
  }
  let zmin = Infinity;
  for (const id in S.doc.objects) zmin = Math.min(zmin, S.doc.objects[id].z);
  exec(objs.map((o, i) => ({ k: 'set', id: o.id, p: { z: front ? nextZ() : zmin - objs.length + i } })));
}

// One object (not a line) turned to angle r around the center of its frame as seen (shownBox: with a lens, the
// bent drawing's box, which may sit off the object's own center). The object turns around its own center, so
// it also moves: the frame's center stays put. b = the object as it was (its angle, place and shape).
export const shownCenter = (o) => rotatePoint(boxCenter(shownBox(o)), boxCenter(localBox(o)), o.rot || 0);
export function turnPatch(b, r) {
  const lc = boxCenter(localBox(b)), sc = boxCenter(shownBox(b)), v = { x: sc.x - lc.x, y: sc.y - lc.y }, O = { x: 0, y: 0 };
  const p0 = rotatePoint(v, O, b.rot || 0), p1 = rotatePoint(v, O, r);
  const dx = p0.x - p1.x, dy = p0.y - p1.y;
  return Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 ? { rot: r } : { ...movePatch(b.type, b, dx, dy), rot: r };
}

export function movePatch(type, b, dx, dy) {
  return type === 'line'
    ? { x1: r2(b.x1 + dx), y1: r2(b.y1 + dy), x2: r2(b.x2 + dx), y2: r2(b.y2 + dy) }
    : { x: r2(b.x + dx), y: r2(b.y + dy) };
}

// The pattern (hatching or tiling) scaled along with its object, stretched by fx (across) and fy (down):
// spacing, line width, tiling size and the offset of its start. A pattern only has one size, so an uneven
// stretch scales it by the mean of the two (√(fx·fy)): it is never distorted. Nothing for an object
// without a pattern or with the pattern's size locked (`pfix`): there the pattern stays put on the page
// (keepPatterns in ops.js). With the size limits of a drawing (2 px spacing, 5% to 2000% tiling) the pattern
// stops shrinking or growing there.
export const scalesPattern = (o) => !!o && !o.pfix && !!o.hatch && o.hatch !== 'solid' && fillable(o);
// the keys patScale may change on o (for a transaction's "before"), and what it needs to know about o
export const patScaleKeys = (o) => (!scalesPattern(o) ? [] : o.hatch === 'tile' ? ['hts', 'hox', 'hoy', 'png'] : ['hgap', 'hw', 'hox', 'hoy', 'png']);
export const patScaleSnap = (o) => (scalesPattern(o) ? { hatch: o.hatch, closed: o.closed, thick: o.thick, ...pick(o, patScaleKeys(o)) } : {});
export function patScale(o, fx, fy = fx) {
  if (!scalesPattern(o)) return {};
  const s = Math.sqrt(Math.abs(fx * fy));
  if (!(s > 0) || !Number.isFinite(s)) return {};
  const p = {};
  if (o.hatch === 'tile') p.hts = clamp(Math.round((o.hts || 1) * s * 1000) / 1000, 0.05, 20);
  else {
    p.hgap = clamp(r2((o.hgap || 10) * s), 2, 2000);
    if (o.hw > 0) p.hw = clamp(r2(o.hw * s), 0.01, 2000);
  }
  // the offset is in the object's own frame, so each axis takes its own factor (always written, even 0:
  // otherwise keepPatterns would hold the pattern still on the page)
  if (o.png > 0) p.png = clamp(r2(o.png * s), 1, 4000); // (the pattern noise's grain follows the pattern)
  const n = { ...o, ...p };
  p.hox = wrapOffset(n, r2((o.hox || 0) * fx));
  p.hoy = wrapOffset(n, r2((o.hoy || 0) * fy));
  return p;
}

// after a stretch: the Styles panel shows the pattern's new size (spacing, width, tiling size) of the selection
export function adoptPatScale() {
  const o = S.doc.objects[[...S.sel][0]];
  if (!scalesPattern(o)) return;
  Object.assign(S.style, { hgap: o.hgap || 10, hw: o.hw || 0, hts: o.hts || 1, hox: o.hox || 0, hoy: o.hoy || 0 });
  refreshStyles();
}

// takes the object from box b0 to box b1 (stretch)
export function mapPatch(o, b0, b1) {
  const fx = b0.w > 0 ? b1.w / b0.w : 1, fy = b0.h > 0 ? b1.h / b0.h : 1;
  return { ...mapGeo(o, b0, b1, fx, fy), ...patScale(o, isTexty(o) ? fy : fx, fy) };
}
function mapGeo(o, b0, b1, fx, fy) {
  const X = (x) => b1.x + (x - b0.x) * fx, Y = (y) => b1.y + (y - b0.y) * fy;
  if (o.type === 'line') {
    const p = { x1: r2(X(o.x1)), y1: r2(Y(o.y1)), x2: r2(X(o.x2)), y2: r2(Y(o.y2)) };
    // curvature and thick body follow: what matters is how much the arrow grew along
    // itself (m) and sideways (fx·fy / m)
    const dx = o.x2 - o.x1, dy = o.y2 - o.y1, c2 = dx * dx + dy * dy, m2 = (dx * fx) ** 2 + (dy * fy) ** 2;
    if (c2 > 0 && m2 > 0) {
      if (o.bend) p.bend = clamp(Math.round(((o.bend * fx * fy * c2) / m2) * 1000) / 1000, -4, 4);
      if (o.thick > 0) p.thick = clamp(r2(o.thick * fx * fy * Math.sqrt(c2 / m2)), 1, 300);
    }
    return p;
  }
  if (isTexty(o)) {
    const tb = localBox(o), k = fy;
    const p = { size: clamp(r2(o.size * k), 1, 5000), x: r2(X(tb.x) - (tb.x - o.x) * k), y: r2(Y(tb.y) - (tb.y - o.y) * k) };
    if (o.tw > 0) p.tw = Math.max(1, r2(o.tw * k)); // the wrap width grows along: the same lines
    return p;
  }
  return { x: r2(X(o.x)), y: r2(Y(o.y)), w: r2(o.w * fx), h: r2(o.h * fy) };
}

// intermediate pen samples (the browser merges several movements into a single event)
export const samples = (ev) => {
  const list = ev.getCoalescedEvents?.();
  return list && list.length ? list : [ev];
};
