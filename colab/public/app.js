// app.js — o editor. Tudo o que aparece na tela é SVG.
//
// Este arquivo guarda o estado (S, a sala, a vista) e liga as partes; o resto mora em editor/:
//   render.js (desenhar na tela), ops.js (mudar o desenho, desfazer), net.js (servidor ou abas),
//   selection.js, actions.js (gestos), pointers.js, keyboard.js, commands.js, chips.js (avisos),
//   as ferramentas (pen, bezier, connectors-ui, textbox, snap, shape-options), os painéis (palettes,
//   info-panel, styles-panel, levels-panel, shapes-panel, style-buttons, object-buttons, cursor,
//   keep-away) e o resto (files, clipboard, cloud, library-ui, lock-help, theme).
// Cada parte importa o que usa (do app.js ou de outra parte). O código que roda ao abrir a página
// fica no init<Parte>() de cada uma, chamado aqui embaixo na ordem de sempre.
//
//   #Canvas   o desenho (zoom + deslocamento); uma <g> por camada, uma <g> por objeto
//   #Overlay  seleção, alças, cursores das outras pessoas (coordenadas de tela)
//   #Menu     tiras e painéis móveis
//   #Top      avisos e indicadores

import { aabb, newDoc, toSVG, unionBox } from './shared.js';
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
import { clamp, store } from './ui.js';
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
import { initSelection, queueOverlay, select } from './editor/selection.js';
import { net } from './editor/net.js';
import { exec, openShapeTab, redo, undo } from './editor/ops.js';
import { inFocus, initRender, layerOf, renderAll } from './editor/render.js';

export const $ = (id) => document.getElementById(id);
export const svg = $('everything');
export const G = { canvas: $('Canvas'), layers: $('Layers'), drafts: $('Drafts'), overlay: $('Overlay'), menu: $('Menu'), top: $('Top') };
export const editor = $('editor');
export const colorpick = $('colorpick');
export const filepick = $('filepick');

export const COLORS = ['#1e1e1e', '#ffffff', '#e03131', '#f08c00', '#ffd43b', '#2f9e44', '#1971c2', '#9c36b5'];
export const BLUE = 'var(--accent)'; // cor da seleção: vem do tema
export const r2 = (v) => Math.round(v * 100) / 100;
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// ------------------------------------------------------------------- modo
//
// Com servidor (server.mjs): as salas e a colaboração passam pelo servidor, por WebSocket.
// Sem servidor (GitHub Pages, app instalado, offline): os desenhos ficam neste navegador e as
// abas se sincronizam entre si (localhub.js). Quem decide é public/mode.js, que o servidor
// substitui; ?mode=local ou ?mode=server forçam um dos dois (e os endereços que o editor monta
// para outras abas levam o ?mode junto: ver pageUrl). MODE e LOCAL são definidos logo abaixo.

// ------------------------------------------------------------------- sala

export const params = new URLSearchParams(location.search);
// Volta da entrada no Dropbox (?code=…&state=…): tira isso do endereço e retoma a sala em que
// a pessoa estava. O código é trocado pelas chaves mais adiante (dbxReturn).
let dbxReturning = null;
if (params.has('state') && (params.has('code') || params.has('error'))) {
  const saved = store.get('dbxlogin', null);
  if (saved && saved.state === params.get('state')) {
    dbxReturning = { ...saved, code: params.get('code'), error: params.get('error_description') || params.get('error') || '' };
    for (const k of ['code', 'state', 'error', 'error_description']) params.delete(k);
    if (!params.has('room') && saved.room) params.set('room', saved.room);
    if (!params.has('mode') && saved.mode) params.set('mode', saved.mode);
    history.replaceState(null, '', '?' + params);
  }
}
export const MODE = ['local', 'server'].includes(params.get('mode')) ? params.get('mode') : '';
export const LOCAL = MODE === 'local' || (MODE !== 'server' && !window.ZIBZO_SERVER);
// endereço de outra sala/aba deste editor, mantendo o modo forçado (?mode=…)
export const pageUrl = (q) => `${location.pathname}?${new URLSearchParams({ ...q, ...(MODE ? { mode: MODE } : {}) })}`;
// ?room=name (links antigos usavam ?sala= e a sala padrão se chamava "principal")
const legacyRoom = params.get('room') === null ? params.get('sala') : null;
// nome de sala: minúsculas, sem acentos, só letras, números, - e _
export const roomName = (text) => String(text).toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'main';
export const room = roomName(params.get('room') || (legacyRoom === 'principal' ? 'main' : legacyRoom) || 'main');
const legacyFocus = params.get('focus') === null ? params.get('foco') : null;
if (legacyFocus) params.set('focus', legacyFocus);
if (params.get('room') !== room || params.has('sala') || params.has('foco')) {
  const f = params.get('focus'), sh = params.get('shape');
  for (const k of ['sala', 'foco', 'room', 'focus', 'shape']) params.delete(k);
  params.set('room', room);
  if (f) params.set('focus', f); // sempre ?room=…&focus=…
  if (f && sh) params.set('shape', sh);
  history.replaceState(null, '', '?' + params);
}

// Aba de isolamento (?focus=<id de um objeto>): mostra só esse objeto, ou o grupo dele, na
// mesma sala. É o mesmo desenho, então o que se edita aqui aparece na hora para todos.
// O que for desenhado nesta aba entra no grupo do objeto aberto (o grupo nasce se não existia).
const focusParam = params.get('focus');
export const focus = focusParam && /^[A-Za-z0-9_-]{1,40}$/.test(focusParam)
  ? { id: focusParam, gid: null, pending: null, missing: false, key: focusParam, shape: params.get('shape') === '1' } : null;
// focus.shape: a aba abre as formas guardadas dentro de uma forma combinada (?shape=1), para
// editar cada uma; o resultado aparece clarinho embaixo e se refaz a cada mudança
const viewKey = 'view.' + room + (focus ? '.' + focus.key : '');
document.title = focus ? `zibzo — ${room} › ${focus.shape ? 'shapes' : 'object'}` : `zibzo — ${room}`;

// ----------------------------------------------------------------- estado

export const S = {
  doc: newDoc(),
  view: store.get(viewKey, null) || { x: 0, y: 0, k: 1 },
  hadView: !!store.get(viewKey, null),
  tool: 'select', // abre sempre na ferramenta de selecionar e mover
  style: { stroke: '#1e1e1e', fill: 'none', sw: 4, dash: 'solid', dl: 1, dg: 1, op: 1, so: 1, fa: 1, pa: 1, hw: 0, hatch: 'solid', hgap: 10, hcol: '#1e1e1e', grad: 'none', fill2: '#ffffff', gang: 0, gpts: [], ...store.get('style', null) },
  layer: 'base',
  sel: new Set(),
  peers: new Map(),
  me: { id: null, name: store.get('name', '') || 'Guest ' + Math.floor(100 + Math.random() * 900), color: '#888' },
  grid: store.get('grid', true),
  theme: document.documentElement.getAttribute('data-theme') || 'dark', // tema da interface, deste navegador
  rev: 0, // conta as mudanças do desenho
  align: store.get('align', false), // alinhar com os outros objetos (guias inteligentes)
  snap: store.get('snap', 'off'), // grudar na grade: 'off' | 'minor' (8) | 'major' (80)
  // mostrar o nome curto embaixo do ícone de cada botão: ligado por padrão. Chave nova ('btnNames'): a antiga
  // ('labels') era gravada como false na abertura para todos, então não dava para saber quem desligou de propósito.
  labels: store.get('btnNames', true),
  fingerDraws: true, // desligado sozinho quando uma caneta aparece: aí o dedo só move a tela
  online: false,
  stale: false, // o servidor está rodando código mais antigo que o desta página
  zmax: 0,
  // Estado da interface que várias partes do editor leem e mudam: o gesto em andamento, o texto
  // sendo digitado, a curva em construção, o menu aberto... Fica num objeto só para que, quando o
  // app.js for dividido em módulos, todas as partes vejam e mudem o mesmo valor.
  ui: {
    strips: [], // as paletas de botões
    action: null, // o gesto em andamento no canvas (desenhar, mover, girar...); null = nenhum
    actionPointer: null, // o ponteiro (dedo, caneta, mouse) que comanda a ação
    actionType: null, // o tipo desse ponteiro ('mouse' | 'pen' | 'touch')
    pinch: null, // dois dedos dando zoom ou movendo a tela
    uiDrag: null, // um botão ou tampa de paleta sendo segurado/arrastado
    spaceDown: false, // barra de espaço apertada: arrastar move a tela
    editing: null, // a caixa de texto aberta (ver openEditor); null = ninguém digitando
    bez: null, // curva em construção: { nodes, g, path, hover }
    nodeEdit: null, // edição dos pontos de uma curva: { id, active: índice do nó em destaque }
    liveFrame: null, // enquanto se gira uma seleção solta, a moldura gira junto (ela não tem onde guardar o ângulo)
    arrowTx: null, // mudança de seta em andamento no painel Info (um passo só no desfazer)
    rectTx: null, // mudança do raio dos cantos em andamento (um passo só no desfazer)
    clipboard: [], // cópias guardadas pelo Ctrl+C (área de transferência interna)
    popup: null, // o menu aberto (segurar uma tampa, botão direito...)
    pickingStyle: false, // conta-gotas ligado: o próximo toque numa figura copia o estilo dela
    styleMove: null, // botão de estilo esperando o toque na paleta para onde vai
    pickingObject: false, // "Copy object" ligado sem seleção: o próximo toque numa figura a guarda
    internalPaste: 0, // Ctrl+V esperando o evento de colar (timer): se não vier imagem, cola as cópias internas
    dbxBack: dbxReturning, // volta da entrada no Dropbox (?code=…&state=…), à espera de dbxReturn; null = nada
  },
};
// estilo guardado de antes das opacidades separadas: a opacidade única passa para as três
if (S.style.op < 1 && (store.get('style', null) || {}).so === undefined) Object.assign(S.style, { so: S.style.op, fa: S.style.op, pa: S.style.op, op: 1 });

export const panels = {}, toolButtons = {}, actionButtons = {};
export const buttons = {}; // todos os botões, pelo nome; cada um mora em alguma paleta
// (S.ui.strips: ver o estado, lá em cima)

// ------------------------------------------------------------------ vista

export const toWorld = (cx, cy) => ({ x: (cx - S.view.x) / S.view.k, y: (cy - S.view.y) / S.view.k });
export const toScreen = (p) => ({ x: p.x * S.view.k + S.view.x, y: p.y * S.view.k + S.view.y });

let viewSave = 0;
export function setView(v) {
  S.view = { x: v.x, y: v.y, k: clamp(v.k, 0.05, 40) };
  const t = `translate(${r2(S.view.x)} ${r2(S.view.y)}) scale(${S.view.k})`;
  G.canvas.setAttribute('transform', t);
  $('grid').setAttribute('patternTransform', t);
  $('smallGridPath').setAttribute('stroke-opacity', S.view.k < 0.6 ? 0 : 1);
  svg.style.setProperty('--k', S.view.k);
  queueOverlay();
  updateChips();
  clearTimeout(viewSave);
  viewSave = setTimeout(() => store.set(viewKey, S.view), 300);
}

export function zoomAt(cx, cy, factor) {
  const k = clamp(S.view.k * factor, 0.05, 40);
  const w = toWorld(cx, cy);
  setView({ k, x: cx - w.x * k, y: cy - w.y * k });
}

export function fitView() {
  let b = null;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (layerOf(o.layer)?.visible && inFocus(o)) b = unionBox(b, aabb(o));
  }
  // a área livre: descontando as paletas encostadas nas bordas e os painéis abertos à direita
  const W = window.innerWidth, H = window.innerHeight;
  let left = 0, top = 0, right = W, bottom = H - 50;
  for (const s of S.ui.strips) {
    if (!s.horizontal && s.x < W / 4) left = Math.max(left, s.x + s.span);
    if (s.horizontal && s.y < H / 6) top = Math.max(top, s.y + s.span);
    if (s.horizontal && s.y > (H * 2) / 3) bottom = Math.min(bottom, s.y);
  }
  for (const p of Object.values(panels)) if (p.open && p.shown && p.x > W / 2) right = Math.min(right, p.x);
  if (right - left < 300) { left = 0; right = W; } // tela pequena demais para descontar
  const cx = (left + right) / 2, cy = (top + bottom) / 2, fw = right - left - 80, fh = bottom - top - 80;
  if (!b) return setView({ x: cx, y: cy, k: 1 });
  const k = clamp(Math.min(fw / Math.max(b.w, 1), fh / Math.max(b.h, 1)), 0.05, 4);
  setView({ k, x: cx - (b.x + b.w / 2) * k, y: cy - (b.y + b.h / 2) * k });
}

// ---- desenhar na tela: objetos viram elementos SVG, destaque de nível, aba de isolamento: ver editor/render.js
initRender();

// ---- operações: mudar o desenho, desfazer/refazer, imagens, formas combinadas vivas, polígono, converter em forma: ver editor/ops.js

// ---- rede: falar com o servidor (ou com as outras abas), salas, pessoas: ver editor/net.js

// ---- seleção: selecionar, a moldura com as alças, a alça PDF e as alças do degradê: ver editor/selection.js
initSelection();

// ---- estilo e comandos: o estilo dos objetos novos, apagar, copiar, agrupar, espelhar, combinar, ordem: ver editor/commands.js

// ---- opções das formas: setas, cantos, letras, polígono e texto virando formas: ver editor/shape-options.js
initShapeOptions();

// ---- Info, Shapes e Result não ficam por cima do que está selecionado: ver editor/keep-away.js

// ---- gestos no desenho: tocar, mover, esticar, girar e a moldura da seleção: ver editor/actions.js

// ---- grudar na grade e alinhar (guias inteligentes): ver editor/snap.js

// ---- tema da interface e cor de fundo do desenho: ver editor/theme.js

// ---- caneta (pontas, suavização, formas reconhecidas) e borracha: ver editor/pen.js
initPen();

// ---- conectores: linhas presas a objetos (ímãs), na tela: ver editor/connectors-ui.js
initConnectorsUI();

// ---- curva de Bézier: criar, editar os pontos e os botões dos pontos no Info: ver editor/bezier.js

// ---- ponteiros: mouse, dedo e caneta no desenho (tocar, arrastar, pinçar): ver editor/pointers.js
initPointers();

// ---- caixa de texto: o <textarea> por cima do desenho enquanto se digita: ver editor/textbox.js
initTextbox();

// ---------------------------------------------------------------- paletas

export const TOOLS = [
  ['select', 'Select and move (V)'],
  ['pan', 'Pan the canvas (H)'],
  ['pen', 'Pen (P)'],
  ['eraser', 'Eraser (E)'],
  ['line', 'Line (L) — or drag the button onto the drawing'],
  ['arrow', 'Arrow (A) — or drag the button onto the drawing'],
  ['rect', 'Rectangle (R) — or drag the button onto the drawing'],
  ['ellipse', 'Circle / ellipse (O) — or drag the button onto the drawing'],
  ['polygon', 'Regular polygon (G): the number of sides is in the Info panel — or drag the button onto the drawing'],
  ['star', 'Star (S): the number of points and how deep they go are in the Info panel — or drag the button onto the drawing'],
  ['polyline', 'Polyline / polygon (Y): tap each corner; tap the last one again to finish, or the first one to close it — or drag the button onto the drawing for a sample to edit'],
  ['bezier', 'Bézier curve (B): tap = corner point, drag = smooth point — or drag the button onto the drawing for a sample curve to edit'],
  ['text', 'Text (T) — or drag the button onto the drawing'],
  ['tex', 'LaTeX formula (M) — or drag the button onto the drawing for a sample formula'],
];
export const DROPPABLE = new Set(['line', 'arrow', 'rect', 'ellipse', 'polygon', 'star', 'polyline', 'bezier', 'text', 'tex']);
// ferramentas que põem ponto a ponto (as duas fazem um objeto "bezier"; na polilinha os
// pontos são sempre cantos, e fechada ela é um polígono)
export const isPointTool = (t) => t === 'bezier' || t === 'polyline';

// ---- cursor do mouse: mostra o que o clique vai fazer: ver editor/cursor.js

// ---- paletas: o arranjo (quais existem, onde, que botões), arrastar botões e o menu: ver editor/palettes.js

// ---- botões de estilo (Copy style, conta-gotas): ver editor/style-buttons.js

// ---- botões de objeto (Copy object): ver editor/object-buttons.js

// ---- painel Info: setas, cantos, letras, polígono e os campos de posição, tamanho e ângulo: ver editor/info-panel.js


// ---- painel Styles: seção Pen e as paletas Styles (seções, ordem, grupos): ver editor/styles-panel.js

// ---- níveis: o painel Levels e levar a seleção para outro nível: ver editor/levels-panel.js

// ---- painéis Shapes e Result (as formas guardadas numa forma combinada): ver editor/shapes-panel.js

// ---- indicadores e avisos: as etiquetas da sala, de quem está junto e o toast: ver editor/chips.js

// ---- arquivos: baixar (SVG, PDF, EPS, TikZ, PNG, JPG), o formato .zibzo e o botão Open: ver editor/files.js
initFiles();

// ---- imagens (colar, soltar, botão Image), copiar e colar com outros programas e o menu do botão direito: ver editor/clipboard.js
initClipboard();

// ---- nuvem: GitHub, Dropbox e a gravação automática por uma aba só: ver editor/cloud.js
initCloud();

// ---- biblioteca de desenhos (sem servidor) e app instalável/offline: ver editor/library-ui.js
initLibrary();

// ---- travar objetos, nomes dos botões e a ajuda: ver editor/lock-help.js
initLockHelp();

// ---- teclado: atalhos: ver editor/keyboard.js
initKeyboard();

// ------------------------------------------------------------------ início

buildChips();
buildPalettes();
setView(S.view);
renderAll();
updateChips();
net.connect();
if (!store.get('helpSeen', false) && !focus) setTimeout(() => toast('New here? Press ? or tap the Help button (?) to see what each button does'), 1500);

// para depurar no console do navegador
window.zibzo = { S, net, exec, undo, redo, select, toSVG: () => toSVG(S.doc), local: LOCAL, library: () => (LOCAL ? openLibrary() : null), openShapeTab };
