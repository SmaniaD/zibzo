// cursor.js — mouse cursor: shows what the click will do
// (moved out of app.js; the parts connect through import/export, see app.js)

import { refreshButtonStates } from './button-state.js';
import { button, findUI } from '../ui.js';
import { refreshStyles } from './styles-panel.js';
import { loadStyles, pickDropAction, setPickStyle } from './style-buttons.js';
import { copyObjectFrom, loadObjects, objectPickDropAction, setGrid, setPickObject } from './object-buttons.js';
import { loadTileButtons } from './tile-buttons.js';
import { bgMenu, setSnap, setTheme, themeMenu } from './theme.js';
import { lockButton, lockDropAction, lockHover, openHelp, setLabels, setPickLock } from './lock-help.js';
import { openLibrary } from './library-ui.js';
import { exportMenu, openMenu } from './files.js';
import { cloudCfg, ghDot, ghMenu, ghReady } from './cloud.js';
import { imagepick } from './clipboard.js';
import { DROPPABLE, G, LOCAL, S, TOOLS, actionButtons, buttons, fitView, svg, toolButtons } from './state.js';
import { pickable, renderAll } from './render.js';
import { redo, undo } from './ops.js';
import { select } from './selection.js';
import { activeLayerOK, combineSelection, deleteSelection, duplicate, flipSelection, groupSelection, reorder, ungroupSelection } from './commands.js';
import { objectAt } from './actions.js';
import { cancelAction } from './pointers.js';
import { openIsolated, toast } from './chips.js';
import { showInfo } from './shape-options.js';
import { setAlign } from './snap.js';
import { isDraft, setDraft } from '../textures.js';
import { setEraseHover } from './pen.js';
import { dropAction } from './connectors-ui.js';
import { finishBezier } from './bezier.js';
import { liftAction } from './palettes.js';
import { tilingButton } from './tiling.js';
import { lensButton } from './lens.js';
import { maskSelection } from './mask.js';

// ---- mouse cursor: shows what the click will do. Only mouse, trackpad and hovering
// pen (touch has no cursor). Drawings in the style of the button icons: dark
// stroke over a white outline, to show up in the light themes and in Dark. The hot spot
// (hx, hy) is at the tip of the pen, the eraser, the eyedropper and the arrow.

function makeCursor(body, [vx, vy, vs], [hx, hy], fallback, [wo, wi] = [6, 2.5]) {
  const ink = (w, c) => `<g color="${c}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="${vx} ${vy} ${vs} ${vs}">${ink(wo, '#fff')}${ink(wi, '#1b1b1b')}</svg>`;
  const k = 32 / vs;
  return `url("data:image/svg+xml,${encodeURIComponent(s)}") ${Math.round((hx - vx) * k)} ${Math.round((hy - vy) * k)}, ${fallback}`;
}
const curFill = (d) => `<path d="${d}" fill="currentColor"/>`; // filled: dark (white on the outline)
const curPaper = (d) => `<path d="${d}" fill="#fff"/>`; // white inside
const curLine = (d) => `<path d="${d}"/>`;
export const CURSORS = {
  pen: makeCursor(curPaper('M13 38 L15 29 L31 13 L37 19 L21 35 Z') + curFill('M13 38 L15 29 L21 35 Z') + curLine('M27 17 L33 23'), [9, 9, 32], [13, 38], 'crosshair'),
  eraser: makeCursor(curPaper('M12 31 L26 13 L38 22 L27 37 H18 Z') + curFill('M12 31 L19 22 L31 31 L27 37 H18 Z'), [9, 9, 32], [15, 34], 'cell'),
  dropper: makeCursor(curPaper('M29.5 18.5 L15.5 32.5 L13.5 38.5 L19.5 36.5 L33.5 22.5') + curFill('M31 11.5 a4.3 4.3 0 0 1 6.5 6.5 l-4.2 4.2 l-6.5 -6.5 Z'), [8, 8, 34], [13.5, 38.5], 'copy'),
  cross: makeCursor(curLine('M16 2 V12 M16 20 V30 M2 16 H12 M20 16 H30') + '<circle cx="16" cy="16" r="1" fill="currentColor"/>', [0, 0, 32], [16, 16], 'crosshair', [4.5, 1.5]),
  // thin cross to pick points precisely (the center stays clear to see the point)
  fine: makeCursor(curLine('M16 1 V13 M16 19 V31 M1 16 H13 M19 16 H31'), [0, 0, 32], [16, 16], 'crosshair', [3, 1]),
  // dragging the padlock: shows what dropping does (closed = lock, open = unlock)
  lockAct: makeCursor('<rect x="8" y="15" width="16" height="13" rx="2.5" fill="currentColor"/>' + curLine('M11.5 15 V11 A4.5 4.5 0 0 1 20.5 11 V15'), [0, 0, 32], [16, 21], 'copy', [5, 2.4]),
  unlockAct: makeCursor('<rect x="8" y="15" width="16" height="13" rx="2.5" fill="currentColor"/>' + curLine('M11.5 15 V7.5 A4.5 4.5 0 0 1 20.5 7.5 V9'), [0, 0, 32], [16, 21], 'copy', [5, 2.4]),
  rotate: makeCursor(`<g transform="translate(16 16) scale(1.15) translate(-12 -12)">${curLine('M23 4 V10 H17 M20.49 15 a9 9 0 1 1 -2.12 -9.36 L23 10')}</g>`, [0, 0, 32], [16, 16], 'grab', [5.2, 2.2]),
  // over a locked object: arrow with a closed padlock (shows the state; a tap selects)
  locked: makeCursor(curFill('M4 3 V21.4 L8.8 17.3 L11.8 24.1 L14.9 22.7 L11.8 16.3 L18.3 15.9 Z') + '<rect x="18" y="21" width="11" height="8" rx="1.5" fill="currentColor"/>' + curLine('M20.5 21 V18 A3 3 0 0 1 26.5 18 V21'), [0, 0, 32], [4, 3], 'pointer', [4, 1.6]),
};
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const HANDLE_DIR = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 }; // degrees, y down
let cursorNow = '', hoverAt = null;
export function setCursor(c) { if (c !== cursorNow) { cursorNow = c; svg.style.cursor = c; } }
function selectCursor(t) {
  const n = t.closest?.('[data-n]')?.getAttribute('data-n');
  if (n && S.ui.nodeEdit) return n[0] === 'd' ? 'pointer' : CURSORS.fine; // points and control points: thin cross
  const hg = t.closest?.('[data-h]'), h = hg?.getAttribute('data-h');
  if (h === 'rot') return CURSORS.rotate;
  if (h === 'lock' || h === 'unlock' || h === 'chip-lens' || h === 'chip-mlens' || h === 'chip-mask' || h === 'chip-minv' || h === 'chip-mdel') return 'pointer';
  if (h && h in HANDLE_DIR) { // resize arrow that follows the rotated frame
    const r = +(/rotate\(([-\d.e]+)/.exec(hg.getAttribute('transform') || '')?.[1] || 0);
    return RESIZE_CURSORS[Math.round((((HANDLE_DIR[h] + r) % 180) + 180) % 180 / 45) % 4];
  }
  if (h) return h === 'move' ? 'move' : CURSORS.fine; // line ends, bend, gradient handles
  const o = S.doc.objects[objectAt(t)];
  if (!o) return 'default';
  if (o.lock) return CURSORS.locked;
  return pickable(o) ? 'move' : 'default';
}
function cursorAt(t, penEraser) {
  if (!t || findUI(t) || G.menu.contains(t) || G.top.contains(t)) { // palettes and menus
    if (S.ui.pickingLock) lockHover(null);
    return 'default';
  }
  if (S.ui.spaceDown) return 'grab';
  if (S.ui.pickingStyle) return CURSORS.dropper;
  if (S.ui.pickingObject) return 'copy';
  if (S.ui.pickingLock) {
    const act = lockHover(hoverAt ? { clientX: hoverAt.x, clientY: hoverAt.y } : null);
    return act === 'unlock' ? CURSORS.unlockAct : act === 'lock' ? CURSORS.lockAct : 'default';
  }
  switch (penEraser ? 'eraser' : S.tool) {
    case 'select': return selectCursor(t);
    case 'pan': return 'grab';
    case 'pen': return CURSORS.pen;
    case 'eraser': return S.doc.objects[objectAt(t)]?.lock ? 'not-allowed' : CURSORS.eraser; // locked: the eraser doesn't erase
    case 'text': case 'tex': return 'text';
    default: return CURSORS.cross;
  }
}
// no event: redo at the pointer's last place (tool change, space, end of gesture)
export function refreshCursor(e) {
  if (e) {
    if (e.pointerType === 'touch') return;
    hoverAt = { x: e.clientX, y: e.clientY, pen: e.pointerType === 'pen' && !!(e.buttons & 32), t: e.target !== svg ? e.target : null };
  } else if (hoverAt) hoverAt.t = null;
  if (S.ui.action || S.ui.pinch || S.ui.uiDrag || S.ui.styleMove) return; // during a gesture the cursor from its start stays
  const t = hoverAt ? hoverAt.t || document.elementFromPoint(hoverAt.x, hoverAt.y) : svg;
  setCursor(cursorAt(t, hoverAt?.pen));
}

export function setTool(tool) {
  if (S.ui.bez && tool !== S.ui.bez.tool) finishBezier(false);
  const wasPen = S.tool === 'pen';
  S.tool = tool;
  if (wasPen !== (tool === 'pen')) refreshStyles(); // the Pen section of the Styles panel
  setEraseHover(new Set());
  for (const k in toolButtons) toolButtons[k].setActive(k === tool);
  if (S.ui.pickingStyle) setPickStyle(false);
  if (S.ui.pickingObject) setPickObject(false);
  if (S.ui.pickingLock) setPickLock(false);
  refreshCursor();
  if (tool !== 'select') select([]);
  showInfo();
}

// the pointer that was on a button (or cover) now drives an action instead
export function handOff(e, make) {
  clearTimeout(S.ui.uiDrag?.timer);
  S.ui.uiDrag = null;
  cancelAction();
  S.ui.action = make();
  if (S.ui.action) { S.ui.actionPointer = e.pointerId; S.ui.actionType = e.pointerType; }
}

// Draft on or off (kept on this device): the screen is drawn again with the light or the full textures
function setDraftMode(on, say) {
  setDraft(on);
  try { localStorage.setItem('zibzo.draft', on ? '1' : '0'); } catch { /* no storage */ }
  actionButtons.draft.setActive(on);
  renderAll();
  if (say) toast(on ? 'Draft: light textures on the screen (exports stay full)' : 'Draft: off, full textures');
}

export function makeButtons() {
  const add = (name, opts) => {
    const b = button({ icon: name, ...opts, hold: (e) => handOff(e, () => liftAction(b, e)) });
    b.name = name;
    return (buttons[name] = b);
  };
  for (const [tool, title] of TOOLS) {
    toolButtons[tool] = add(tool, {
      title,
      tap: () => setTool(tool),
      dragOut: DROPPABLE.has(tool) ? (e) => handOff(e, () => dropAction(tool, e)) : null,
    });
  }
  const act = (name, title, tap) => (actionButtons[name] = add(name, { title, tap }));
  // (right after the tools: in an arrangement saved before it existed, it lands next to them)
  act('tiling', 'Tiling: choose one of the 17 symmetry groups, draw the motif in its own tab, and fill shapes with it (the selected shapes get it as their pattern)', tilingButton);
  act('undo', 'Undo (Ctrl+Z)', undo);
  act('redo', 'Redo (Ctrl+Shift+Z)', redo);
  act('duplicate', 'Duplicate selection (Ctrl+D)', duplicate);
  // the eyedropper can also be dragged onto the figure (like the figure buttons); holding still keeps moving the button
  actionButtons.copystyle = add('copystyle', {
    title: 'Copy style: tap this and then a figure, or drag this onto a figure; its style becomes a button (tap the button to apply, drag it onto a figure, hold for options)',
    tap: () => setPickStyle(!S.ui.pickingStyle),
    dragOut: (e) => handOff(e, () => pickDropAction(e)),
  });
  // "Copy object": the selection (or the tapped figure / where it is dropped) becomes a button that places copies of it
  actionButtons.copyobject = add('copyobject', {
    title: 'Copy object: tap this with objects selected (or tap this and then a figure, or drag this onto a figure); a copy becomes a button named Object, showing it in miniature (tap the button to add an identical copy, drag it, or hold and drag it, onto the drawing to put the copy there, hold without moving for options)',
    tap: () => (S.sel.size ? copyObjectFrom([...S.sel]) : setPickObject(!S.ui.pickingObject)),
    dragOut: (e) => handOff(e, () => objectPickDropAction(e)),
  });
  act('group', 'Group selection (Ctrl+G)', groupSelection);
  act('ungroup', 'Ungroup one level (Ctrl+Shift+G)', ungroupSelection);
  act('flipH', 'Flip horizontally (Shift+H)', () => flipSelection('x'));
  act('flipV', 'Flip vertically (Shift+V)', () => flipSelection('y'));
  act('unite', 'Unite shapes (Shift+U)', () => combineSelection('unite'));
  act('intersect', 'Keep only the overlap (Shift+I)', () => combineSelection('intersect'));
  act('subtract', 'Cut the front shapes out of the back one (Shift+S)', () => combineSelection('subtract'));
  act('trash', 'Delete selection (Delete)', deleteSelection);
  act('front', 'Bring to front', () => reorder(true));
  act('back', 'Send to back', () => reorder(false));
  act('fit', 'Fit drawing to screen', fitView);
  act('grid', 'Show / hide grid', () => setGrid(!S.grid));
  act('background', 'Background color of the drawing (or transparent)', bgMenu);
  act('snap', 'Snap to grid: off, small squares, large squares', () => setSnap(S.snap === 'off' ? 'minor' : S.snap === 'minor' ? 'major' : 'off', true));
  act('align', 'Align: snap to the edges and centers of other objects, with guides showing the distances', () => setAlign(!S.align, true));
  act('draft', 'Draft: every texture shows in its light version (much faster) while you put the drawing together; exports always come out with the full textures', () => setDraftMode(!isDraft(), true));
  act('finger', 'Finger draws (on) or only pans the canvas (off)', () => {
    S.fingerDraws = !S.fingerDraws;
    actionButtons.finger.setActive(S.fingerDraws);
    toast(S.fingerDraws ? 'Finger draws' : 'Finger only pans; the pen draws');
  });
  act('theme', 'Interface theme (and restore the default palettes)', themeMenu);
  act('isolate', 'Open the selected object or group alone in another tab', openIsolated);
  act('lens', 'Lens: bend the selection (a shape, text, formula or a whole group) with a grid of points (drag the points, or pick a ready-made lens in the menu); the objects themselves stay as they were, and exports come out bent', lensButton);
  act('mask', 'Mask: show only what is inside a shape (or, inverted, hide it). Select the objects with the mask shape on top (or only the objects, for a new oval mask); it applies over lenses. In Info: Edit, Invert or Delete the mask', maskSelection);
  // the padlock can also be dragged onto an object: locks it (or unlocks, if it was already locked)
  actionButtons.lockobj = add('lockobj', {
    title: 'Lock / unlock the selection (Ctrl+Shift+L): a locked object can still be selected, but not moved, resized, restyled or erased. With nothing selected: tap it, then tap an object to lock or unlock that one (Ctrl+Shift+L with nothing selected unlocks everything). Or drag this onto an object to lock it, or onto a locked one to unlock it',
    tap: lockButton,
    dragOut: (e) => handOff(e, () => lockDropAction(e)),
  });
  if (LOCAL) act('library', 'Drawings on this device: new, open, rename, duplicate, delete, backup', openLibrary);
  act('import', 'Open a drawing: a file instead of this one or in a new tab, add a file into this drawing, or one kept on this device or in the cloud', openMenu);
  act('image', 'Add an image (PNG, JPG or the first page of a PDF). You can also paste one (Ctrl+V) or drop image files on the drawing', () => { if (activeLayerOK()) imagepick.click(); });
  act('github', 'Save to the cloud (GitHub or Dropbox): versions, auto-save, open a saved figure', ghMenu);
  act('export', 'Download the drawing: SVG, PDF, EPS, PNG or JPG', exportMenu);
  act('help', 'Help: what each button does, keyboard shortcuts and gestures (?)', openHelp);
  loadStyles(); // the style buttons come after the others
  loadObjects(); // and the object ones, after them
  loadTileButtons(); // and the tiling buttons
  setLabels(S.labels);
  actionButtons.finger.setActive(S.fingerDraws);
  setSnap(S.snap);
  setAlign(S.align);
  actionButtons.draft.setActive(isDraft());
  setTheme(S.theme);
  actionButtons.github.setActive(ghReady() && cloudCfg().auto);
  ghDot();
  refreshButtonStates(); // nothing selected yet: Delete, Group... start greyed out
}
