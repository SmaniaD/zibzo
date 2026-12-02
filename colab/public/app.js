// app.js — the editor. Everything on screen is SVG.
//
// This file only wires the parts together; they live in editor/:
//   state.js (S, the room, the mode, the view, the tools), render.js (drawing on screen),
//   ops.js (changing the drawing, undo), net.js (server or tabs), selection.js, actions.js
//   (gestos), pointers.js, keyboard.js, commands.js, chips.js (avisos), as ferramentas (pen,
//   bezier, connectors-ui, textbox, snap, shape-options), the panels (palettes, info-panel,
//   styles-panel, levels-panel, shapes-panel, style-buttons, object-buttons, cursor, keep-away)
//   and the rest (files, clipboard, cloud, library-ui, lock-help, theme).
// Each part imports what it uses. The code that runs when the page opens is in each part's
// init<Part>(), called below, in this order.
//
//   #Canvas   the drawing (zoom + offset); one <g> per layer, one <g> per object
//   #Overlay  selection, handles, other people's cursors (screen coordinates)
//   #Menu     movable strips and panels
//   #Top      notices and indicators

import { toSVG } from './shared.js';
import './export.js';
import './images.js';
import './fit.js';
import './boolean.js';
import './connect.js';
import './github.js';
import './dropbox.js';
import './tex.js';
import './localhub.js';
import './library.js';
import { store } from './ui.js';
import { LOCAL, S, focus, home, setView } from './editor/state.js';
import { initCloud } from './editor/cloud.js';
import { initLibrary, openLibrary } from './editor/library-ui.js';
import { initHome } from './editor/home.js';
import { initLockHelp } from './editor/lock-help.js';
import { initFiles } from './editor/files.js';
import { initClipboard } from './editor/clipboard.js';
import './editor/theme.js';
import './editor/shapes-panel.js';
import './editor/levels-panel.js';
import './editor/styles-panel.js';
import './editor/info-panel.js';
import './editor/object-buttons.js';
import './editor/style-buttons.js';
import './editor/cursor.js';
import { buildPalettes } from './editor/palettes.js';
import { initTextbox } from './editor/textbox.js';
import './editor/bezier.js';
import { initConnectorsUI } from './editor/connectors-ui.js';
import { initPen } from './editor/pen.js';
import './editor/snap.js';
import './editor/keep-away.js';
import { initShapeOptions } from './editor/shape-options.js';
import { buildChips, toast, updateChips } from './editor/chips.js';
import { initKeyboard } from './editor/keyboard.js';
import { initPointers } from './editor/pointers.js';
import './editor/actions.js';
import './editor/commands.js';
import { initSelection, select } from './editor/selection.js';
import { net } from './editor/net.js';
import { exec, openShapeTab, redo, undo } from './editor/ops.js';
import { initRender, renderAll } from './editor/render.js';
import { initTiling } from './editor/tiling.js';

initRender();
initSelection();
initShapeOptions();
initPen();
initConnectorsUI();
initPointers();
initTextbox();
initFiles();
initClipboard();
initCloud();
initLibrary();
initLockHelp();
initKeyboard();
initTiling();

buildChips();
buildPalettes();
setView(S.view);
renderAll();
updateChips();
initHome();
// the start screen opens no drawing: it only connects once a drawing is picked (a new page)
if (!home) net.connect();
if (!home && !store.get('helpSeen', false) && !focus) setTimeout(() => toast('New here? Press ? or tap the Help button (?) to see what each button does'), 1500);

// for debugging in the browser console
window.zibzo = { S, net, exec, undo, redo, select, toSVG: () => toSVG(S.doc), local: LOCAL, library: () => (LOCAL ? openLibrary() : null), openShapeTab };
