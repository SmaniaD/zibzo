// mask.js — masks on the screen: the Mask button (Modify) and the Info panel's mask section (Edit, Invert,
// Outline, Delete). A mask is an ordinary shape with `mask` set ('in' shows only what is inside it, 'out' hides
// it), kept in the group it clips (see masksOf in shared.js): it moves, turns, scales, copies and is deleted with
// the group, and undo, the other tabs and the files get it like any other property. It is not drawn; while it is
// edited, its outline shows dashed in violet and it is selected alone, so its handles (and its points, with Edit
// points) change it.
import { MASKABLE, aabb, gDepth, gIn, gParts, gPatch, gRots, isMask, layerIndex, unionBox } from '../shared.js';
import { S, focus, panels, r2, uid } from './state.js';
import { baseDepth, membersIn, selUnit, unitOf } from './groups.js';
import { exec, isLive } from './ops.js';
import { select, selected } from './selection.js';
import { drawObject, maskTouched, nodes, showHide } from './render.js';
import { toast } from './chips.js';

const refreshInfo = () => panels.info?.refresh();

// the mask the selection is about: the one being edited, or the mask of the selected group (null = none)
export function maskOfSel(objs = selected()) {
  if (!objs.length) return null;
  const m = S.ui.maskEdit && S.doc.objects[S.ui.maskEdit];
  if (m && objs.every((o) => gIn(o.group, m.group))) return m; // (editing: the mask or the pieces it cuts)
  const k = selUnit(objs);
  const m2 = k && objs.find((o) => isMask(o) && o.group === k);
  if (m2) return m2;
  // pieces picked inside a masked group: entered by double-click (drill), or open alone in its own tab
  for (const g of [S.ui.drill, focus && !focus.shape && focus.gid]) {
    if (!g || !objs.every((o) => gIn(o.group, g))) continue;
    const m3 = Object.values(S.doc.objects).find((o) => isMask(o) && o.group === g);
    if (m3) return m3;
  }
  return null;
}

// The Mask button. On a group that already has a mask: edits it. Otherwise, with two or more pieces selected and a
// single shape on top: that shape becomes the mask of the others. Otherwise (one piece, or a group on top): a new
// oval mask around the selection, opened for editing. The pieces go into a group with their mask (a whole group
// selected keeps its group; anything else gets a new one, as Group does).
export function maskSelection() {
  if (focus?.shape) return toast('Masks are made outside the shapes tab');
  const objs = selected();
  if (!objs.length) return toast('Select what to mask (with the mask shape on top, or alone for a new oval mask)');
  if (objs.some((o) => o.lock)) return toast('Unlock the selection first');
  const cur = maskOfSel(objs);
  if (cur) return editMask(cur.id);
  const li = (o) => layerIndex(S.doc, o.layer);
  const sorted = objs.slice().sort((a, b) => li(a) - li(b) || a.z - b.z || (a.id < b.id ? -1 : 1));
  const top = sorted[sorted.length - 1];
  const units = new Set(objs.map((o) => unitOf(o) || o.id));
  const useTop = units.size >= 2 && !unitOf(top) && MASKABLE.has(top.type) && !isMask(top);
  const content = useTop ? sorted.slice(0, -1) : sorted;
  const ops = [];
  let mask = useTop ? top : null;
  if (!mask) {
    let b = null;
    for (const o of content) b = unionBox(b, aabb(o));
    mask = {
      id: uid(), type: 'ellipse', layer: top.layer, z: top.z + 1e-3, x: r2(b.x), y: r2(b.y), w: r2(Math.max(b.w, 4)), h: r2(Math.max(b.h, 4)),
      stroke: S.style.stroke && S.style.stroke !== 'none' ? S.style.stroke : '#1e1e1e', fill: 'none', sw: 2, dash: 'solid', op: 1, group: top.group || '',
    };
  }
  const k = selUnit(content);
  if (k) {
    // a whole group: the mask joins it, with the group's frame angle
    const p = gPatch(gParts(k), gRots(content[0]).slice(0, gDepth(k)));
    if (useTop) ops.push({ k: 'set', id: mask.id, p: { ...p, mask: 'in' } });
    else ops.push({ k: 'add', o: { ...mask, ...p, mask: 'in' } });
  } else {
    // a new group around the pieces and the mask (one level inside what is being picked, as Group does)
    const group = uid(), base = baseDepth();
    const into = (o) => {
      const parts = gParts(o.group), rots = gRots(o);
      parts.splice(base, 0, group);
      rots.splice(base, 0, 0);
      return gPatch(parts, rots);
    };
    for (const o of content) ops.push({ k: 'set', id: o.id, p: into(o) });
    if (useTop) ops.push({ k: 'set', id: mask.id, p: { ...into(mask), mask: 'in' } });
    else ops.push({ k: 'add', o: { ...mask, ...into(mask), mask: 'in' } });
  }
  exec(ops);
  if (!useTop) {
    editMask(mask.id);
    return toast('New oval mask: only what is inside it shows. Move or resize it, then tap Done in Info');
  }
  select([...content.map((o) => o.id), mask.id], true, !!S.ui.drill);
  toast('Masked: only what is inside the shape shows (Info: Edit, Invert or Delete the mask)');
}

// Edit: the mask alone is selected (inside its group) and shows its outline; any other selection ends it
export function editMask(id) {
  const m = S.doc.objects[id];
  if (!isMask(m)) return;
  S.ui.maskEdit = id;
  const g = nodes.get(id);
  if (g) { showHide(m, g); drawObject(m, g); }
  maskTouched(m.group); // (the pieces show uncut under the veil while it is edited)
  S.ui.drill = m.group;
  select([id], true, true);
}
// Done: back to the whole masked group
export function doneMask(id) {
  const m = S.doc.objects[id];
  endMaskEdit();
  if (!m) return select([]);
  S.ui.drill = '';
  select(membersIn(m.group).map((o) => o.id));
}
// ends the editing (called by select when the mask leaves the selection)
export function endMaskEdit() {
  const id = S.ui.maskEdit;
  S.ui.maskEdit = null;
  const o = id && S.doc.objects[id], g = id && nodes.get(id);
  if (o && g) { showHide(o, g); drawObject(o, g); }
  if (o) maskTouched(o.group);
}

export function invertMask(id) {
  const m = S.doc.objects[id];
  if (!isMask(m)) return;
  const to = m.mask === 'out' ? 'in' : 'out';
  exec([{ k: 'set', id, p: { mask: to } }]);
  toast(to === 'in' ? 'Mask: only what is inside it shows' : 'Inverted mask: what is inside it is hidden');
  refreshInfo();
}
// its stroke on or off (off by default: the mask is invisible)
export function maskOutline(id) {
  const m = S.doc.objects[id];
  if (!isMask(m)) return;
  exec([{ k: 'set', id, p: { mks: !m.mks } }]);
  refreshInfo();
}
// Soft edge: the width of the blurred border (px; 0 = sharp), one step up or down (finer steps when small)
export const SOFT_STEPS = [0, 1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200];
export function stepMaskSoft(id, dir) {
  const m = S.doc.objects[id];
  if (!isMask(m)) return;
  const v = m.mf || 0;
  const to = dir > 0 ? SOFT_STEPS.find((s) => s > v) ?? v : [...SOFT_STEPS].reverse().find((s) => s < v) ?? 0;
  setMaskSoft(id, to);
}
export function setMaskSoft(id, v) {
  const m = S.doc.objects[id];
  if (!isMask(m) || (m.mf || 0) === v) return;
  exec([{ k: 'set', id, p: { mf: v } }]);
  refreshInfo();
}
// Fade: none -> linear -> radial -> none (its points stay, so a fade switched back on is where it was)
export function cycleMaskFade(id) {
  const m = S.doc.objects[id];
  if (!isMask(m)) return;
  const to = m.mg === 'linear' ? 'radial' : m.mg === 'radial' ? '' : 'linear';
  exec([{ k: 'set', id, p: { mg: to, ...(m.mgp?.length && to ? { mgp: [] } : {}) } }]);
  toast(to ? `Mask fade: ${to}${S.ui.maskEdit === id ? ': drag its two dots' : '. Edit the mask to drag its two dots'}` : 'Mask fade off');
  refreshInfo();
}
// Delete: the shape goes away and everything shows whole again (the group stays)
export function deleteMask(id) {
  const m = S.doc.objects[id];
  if (!isMask(m)) return;
  const rest = membersIn(m.group).filter((o) => o.id !== id).map((o) => o.id);
  exec([{ k: 'del', id }]);
  S.ui.drill = '';
  select(rest);
  toast('Mask deleted');
}
// Can this selection get a mask? (the Mask button greys out otherwise)
export const canMask = (objs) => objs.length > 0 && !objs.some((o) => o.lock) && !objs.every((o) => isLive(o) && o.cmp);
