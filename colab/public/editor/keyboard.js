// keyboard.js — keyboard: shortcuts
// (moved out of app.js; the parts connect through import/export, see app.js)

import { lockSelection, openHelp, setPickLock } from './lock-help.js';
import { refreshCursor, setTool } from './cursor.js';
import { cancelBezier, finishBezier, popBezier } from './bezier.js';
import { cutSelection } from './clipboard.js';
import { closePopup, layoutPalettes } from './palettes.js';
import { setPickStyle } from './style-buttons.js';
import { setPickObject } from './object-buttons.js';
import { snapStep } from './snap.js';
import { shiftLevel } from './levels-panel.js';
import { updateChips } from './chips.js';
import { S, fitView, home, zoomAt } from './state.js';
import { detach } from './groups.js';
import { layerOf, pickable, usable } from './render.js';
import { clone, exec, redo, undo } from './ops.js';
import { net } from './net.js';
import { queueOverlay, select, selected } from './selection.js';
import { addCopies, combineSelection, deleteSelection, duplicate, flipSelection, groupSelection, movePatch, reorder, ungroupSelection } from './commands.js';
import { cancelAction } from './pointers.js';

// ----------------------------------------------------------------- teclado

const KEY_TOOLS = { v: 'select', h: 'pan', p: 'pen', e: 'eraser', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', m: 'tex', b: 'bezier', y: 'polyline', g: 'polygon', s: 'star' };

// what runs when the page opens (app.js calls this, in the usual order)
export function initKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (S.ui.editing || home || document.querySelector('dialog[open]')) return; // typing in a field (or on the start screen): keys are not shortcuts
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (S.ui.bez) {
      // curve being built: Enter finishes, Esc cancels, delete/undo removes the last point
      if (e.key === 'Enter') { e.preventDefault(); return finishBezier(false); }
      if (e.key === 'Escape') return cancelBezier();
      if (e.key === 'Backspace' || e.key === 'Delete' || (mod && k === 'z' && !e.shiftKey)) { e.preventDefault(); return popBezier(); }
    }
    if (e.key === ' ') { if (!S.ui.spaceDown) { S.ui.spaceDown = true; refreshCursor(); } e.preventDefault(); return; }
    if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (mod && k === 'y') { e.preventDefault(); return redo(); }
    if (mod && k === 'd') { e.preventDefault(); return duplicate(); }
    if (mod && k === 'g') { e.preventDefault(); return e.shiftKey ? ungroupSelection() : groupSelection(); }
    if (mod && e.shiftKey && k === 'l') { e.preventDefault(); return lockSelection(); }
    if (mod && k === 'c') { S.ui.clipboard = selected().map((o) => detach(clone(o))); return; } // the rest in the 'copy' event
    if (mod && k === 'x' && S.sel.size) { e.preventDefault(); return cutSelection(); }
    if (mod && k === 'v') {
      // waits for the paste event: if it brings an image, pastes the image (see 'paste')
      clearTimeout(S.ui.internalPaste);
      S.ui.internalPaste = setTimeout(() => { S.ui.internalPaste = 0; if (S.ui.clipboard.length) addCopies(S.ui.clipboard, 20 / S.view.k, 20 / S.view.k); }, 120);
      return;
    }
    if (mod && k === 'a') {
      e.preventDefault();
      setTool('select');
      return select(Object.values(S.doc.objects).filter((o) => { const l = layerOf(o.layer); return usable(l) && pickable(o); }).map((o) => o.id));
    }
    if (mod) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return deleteSelection(); }
    if (e.key === 'Escape') { closePopup(); cancelAction(); S.ui.styleMove = null; if (S.ui.pickingStyle) setPickStyle(false); if (S.ui.pickingObject) setPickObject(false); if (S.ui.pickingLock) setPickLock(false); return select([]); }
    if (e.key.startsWith('Arrow') && S.sel.size) {
      e.preventDefault();
      const step = snapStep() || (e.shiftKey ? 10 : 1) / S.view.k; // with the grid on, moves cell by cell
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      return exec(selected().map((o) => ({ k: 'set', id: o.id, p: movePatch(o.type, o, dx, dy) })));
    }
    if (e.key === 'PageUp') { e.preventDefault(); return shiftLevel(false); }
    if (e.key === 'PageDown') { e.preventDefault(); return shiftLevel(true); }
    if (e.key === '?') return openHelp();
    if (k === ']') return reorder(true);
    if (k === '[') return reorder(false);
    if (k === '+' || k === '=') return zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.25);
    if (k === '-') return zoomAt(window.innerWidth / 2, window.innerHeight / 2, 0.8);
    if (k === '0') return fitView();
    if (e.shiftKey && k === 'h') return flipSelection('x');
    if (e.shiftKey && k === 'v') return flipSelection('y');
    if (e.shiftKey && k === 'u') return combineSelection('unite');
    if (e.shiftKey && k === 'i') return combineSelection('intersect');
    if (e.shiftKey && k === 's') return combineSelection('subtract');
    if (KEY_TOOLS[k]) setTool(KEY_TOOLS[k]);
  });
  window.addEventListener('keyup', (e) => { if (e.key === ' ') { S.ui.spaceDown = false; refreshCursor(); } });
  window.addEventListener('blur', () => { S.ui.spaceDown = false; refreshCursor(); });

  window.addEventListener('resize', () => {
    layoutPalettes();
    updateChips();
    queueOverlay();
  });
  window.addEventListener('beforeunload', () => net.flush());
}
