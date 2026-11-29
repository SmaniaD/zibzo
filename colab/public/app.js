// app.js — o editor. Tudo o que aparece na tela é SVG.
//
// Este arquivo só liga as partes, que moram em editor/:
//   state.js (S, a sala, o modo, a vista, as ferramentas), render.js (desenhar na tela),
//   ops.js (mudar o desenho, desfazer), net.js (servidor ou abas), selection.js, actions.js
//   (gestos), pointers.js, keyboard.js, commands.js, chips.js (avisos), as ferramentas (pen,
//   bezier, connectors-ui, textbox, snap, shape-options), os painéis (palettes, info-panel,
//   styles-panel, levels-panel, shapes-panel, style-buttons, object-buttons, cursor, keep-away)
//   e o resto (files, clipboard, cloud, library-ui, lock-help, theme).
// Cada parte importa o que usa. O código que roda ao abrir a página fica no init<Parte>() de
// cada uma, chamado aqui embaixo, nesta ordem.
//
//   #Canvas   o desenho (zoom + deslocamento); uma <g> por camada, uma <g> por objeto
//   #Overlay  seleção, alças, cursores das outras pessoas (coordenadas de tela)
//   #Menu     tiras e painéis móveis
//   #Top      avisos e indicadores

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
import { LOCAL, S, focus, setView } from './editor/state.js';
import { initCloud } from './editor/cloud.js';
import { initLibrary, openLibrary } from './editor/library-ui.js';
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

buildChips();
buildPalettes();
setView(S.view);
renderAll();
updateChips();
net.connect();
if (!store.get('helpSeen', false) && !focus) setTimeout(() => toast('New here? Press ? or tap the Help button (?) to see what each button does'), 1500);

// para depurar no console do navegador
window.zibzo = { S, net, exec, undo, redo, select, toSVG: () => toSVG(S.doc), local: LOCAL, library: () => (LOCAL ? openLibrary() : null), openShapeTab };
