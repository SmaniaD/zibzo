// Nested groups, as the editor sees them. An object's `group` is a path of group ids, outer
// to inner ('g1/g2'); see shared.js. What is picked as a whole depends on where we are: in the
// whole drawing, the outer group; in the isolation tab of a group, its groups one level down
// (and its loose members one by one).
import { gDepth, gIn, gParts, gPatch, gRots, gUnit } from '../shared.js';
import { S, focus, uid } from './state.js';

// The group the picking happens inside: the group entered by double-clicking (S.ui.drill), else
// the open group (path) in the isolation tab, '' in the whole drawing.
export const baseGroup = () => S.ui.drill || (focus && !focus.shape && focus.gid) || '';
// how many group levels sit above what is being picked
export const baseDepth = () => gDepth(baseGroup());
// the group this object is picked with ('' = it is picked alone)
export const unitOf = (o) => gUnit(o.group, baseGroup());
// the group that is the whole selection ('' = none: loose objects, or several groups)
export function selUnit(objs) {
  if (!objs.length) return '';
  const k = unitOf(objs[0]);
  return k && objs.every((o) => unitOf(o) === k) ? k : '';
}
// the frame angle of that group
export function unitRot(objs) {
  const k = selUnit(objs);
  if (!k) return 0;
  return gRots(objs[0])[gDepth(k) - 1] || 0;
}
// the members of a group (path), at any depth
export const membersIn = (key) => Object.values(S.doc.objects).filter((o) => gIn(o.group, key));
// does the selection have a group that ungrouping would undo?
export const hasUnits = (objs) => objs.some((o) => unitOf(o));
// A copy's group path: each group id gets a new one (the same new id for every member of the
// same group, through `map`), so the copy of a group is a new group. `keep` leading ids stay.
export function copyPath(g, map, keep = 0) {
  return gParts(g).map((id, i) => {
    if (i < keep) return id;
    if (!map.has(id)) map.set(id, uid());
    return map.get(id);
  });
}
// A copy that leaves the open group (clipboard, Object buttons): its path loses the levels above
// what is being picked, so pasting it elsewhere doesn't wrap it in the open group's copy. Changes `o`.
export function detach(o) {
  const n = baseDepth();
  if (n && gIn(o.group, baseGroup())) Object.assign(o, gPatch(gParts(o.group).slice(n), gRots(o).slice(n)));
  return o;
}
