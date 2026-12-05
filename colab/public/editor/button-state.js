// The Modify buttons look greyed out when they have nothing to act on (Daniel, 2026-12-02): Delete,
// Group, Flip... with nothing selected, Undo with nothing to undo. A greyed button still answers a tap
// (with the toast that says what it needs), so it never feels dead.
import { canCombine } from '../boolean.js';
import { gDepth, isMask } from '../shared.js';
import { S, actionButtons, focus } from './state.js';
import { baseDepth, selUnit, unitOf } from './groups.js';
import { selected } from './selection.js';
import { canRedo, canUndo } from './ops.js';
import { WARPABLE } from '../shared.js';
import { canMask } from './mask.js';
import { syncStyleSections } from './styles-panel.js';

const RULES = {
  undo: () => canUndo(),
  redo: () => canRedo(),
  trash: (o) => o.length > 0 || !!S.ui.nodeEdit,
  duplicate: (o) => o.length > 0,
  group: (o) => !focus?.shape && new Set(o.map((x) => unitOf(x) || x.id)).size > 1,
  ungroup: (o) => !focus?.shape && o.some((x) => gDepth(x.group) > baseDepth()),
  flipH: (o) => o.length > 0,
  flipV: (o) => o.length > 0,
  unite: (o) => !o.some(isMask) && o.filter(canCombine).length > 1, // (never with a mask)
  subtract: (o) => !o.some(isMask) && o.filter(canCombine).length > 1, // (never with a mask)
  intersect: (o) => !o.some(isMask) && o.filter(canCombine).length > 1, // (never with a mask)
  front: (o) => o.length > 0,
  back: (o) => o.length > 0,
  isolate: (o) => o.length === 1 || !!selUnit(o),
  mask: (o) => !focus?.shape && canMask(o),
  lens: (o) => S.ui.lens || o.some((x) => WARPABLE.has(x.type) && !x.lock),
};

let queued = false;
export function refreshButtonStates() {
  queued = false;
  const o = selected();
  for (const name in RULES) actionButtons[name]?.setEnabled(RULES[name](o));
  syncStyleSections(); // (a curve just closed shows Fill and Pattern; one opened, no longer)
}
// once per frame at most (selection and history change many times in one gesture)
export function queueButtonStates() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(refreshButtonStates);
}
