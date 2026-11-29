// app.js — o editor. Tudo o que aparece na tela é SVG.
//
//   #Canvas   o desenho (zoom + deslocamento); uma <g> por camada, uma <g> por objeto
//   #Overlay  seleção, alças, cursores das outras pessoas (coordenadas de tela)
//   #Menu     tiras e painéis móveis
//   #Top      avisos e indicadores

import {
  DASHES, GEO, MAX_OBJECTS, aabb, applyOp, cleanDoc, bezBox, dashArray, lineCurve, lineFrame, lineHeads, scaleLine, bezierNodes, bezierPath, bezierRings, bezierSegRefs, bezierSegments, boxCenter, corners, cubicAt, hatchTile, hatchWidth, layerIndex,
  imageId, imageOf,
  NIBS, nibOf, nibOutline, smoothPath,
  BOPS, FONTS, FONT_FAMILIES, LINE_HEIGHT, fontFaceCSS, fontsUsed, textFont, textPaint, docBg, drawingBox, fillLayers, flipPatch, gradBox, gradPts, localBox, rectRadius, newDoc, pathPoints, ptsBox, rotatePoint, setTextMeasurer, sortedObjects, spec, toSVG, unionBox,
} from './shared.js';
import { fontFiles, formulaPieces, imageFile, textGlyphs, toEPS, toPDF, toPSfrag, toTikZ, zipStore } from './export.js';
import { dataURLBlob, isImageFile, readImage } from './images.js';
import { strokeToNodes } from './fit.js';
import { canCombine, combineSeq, compoundShape, loadPaper, membersOf } from './boolean.js';
import { canHold, connectorPatch, holdFor, holdPoint, isConnector, objectAtPoint, outlineOf } from './connect.js';
import { canonical, cleanDir, github, parseRepo, repoFile } from './github.js';
import { DROPBOX_APP_KEY, dropbox, dropboxCanRedirect, dropboxLogin, dropboxLoginUrl } from './dropbox.js';
import { renderTex } from './tex.js';
import { LocalSocket, canSyncTabs } from './localhub.js';
import { TRASH_DAYS, createDrawing, getDrawing, keepStorage, listDrawings, onLibraryChange, removeDrawing, updateDrawing } from './library.js';
import { Panel, Strip, animate, button, clamp, el, findUI, icon, setAttrs, slider, spreadTabs, store, ui } from './ui.js';
import { cloudCfg, cloudName, dbxReturn, gh, ghCheck, ghDot, ghList, ghMenu, ghPending, ghReady, handOver, initCloud } from './editor/cloud.js';
import { initLibrary, openLibrary } from './editor/library-ui.js';
import { initLockHelp, lockDropAction, lockSelection, openHelp, setLabels } from './editor/lock-help.js';
import { FILE_EXT, FILE_FORMAT, OLD_EXT, exportDoc, exportMenu, exportPDF, importDrawing, initFiles, isDrawingFile, openMenu, saveFile } from './editor/files.js';
import { cutSelection, imagepick, initClipboard, insertImages, pasteZibzo, selectionDoc, selectionObjects } from './editor/clipboard.js';
import { applyBg, bgMenu, polyProps, rdpKeep, setSnap, setTheme, shapeAction, simplify, snapAngle, themeMenu } from './editor/theme.js';
import { buildResultPanel, buildShapesPanel, memberLook, queueShapesPanel, resultGrip, resultSize, shapesGrip, shapesSize } from './editor/shapes-panel.js';
import { buildLayersPanel, levelOf, shiftLevel } from './editor/levels-panel.js';
import { curStyle, makeStylePanels, nibSample, refreshStyles, resetStyleGroups, secDrag } from './editor/styles-panel.js';
import { LINE_BUTTONS, buildInfoPanel, colorName, dashSum, dspaceAt, dspaceT, fmtX, hasDashes, nameOf, selUnits, spacingText, styleSection, updateGeoFields } from './editor/info-panel.js';
import { HATCH_BUTTONS, HGAP, colorTargets, copyObjectFrom, fillTarget, gradRow, hatchRow, label, loadObjects, objDefs, objectLabel, objectPickDropAction, pickObjectAction, setGrid, setPickObject, swFromT, swatchRow, tFromSw } from './editor/object-buttons.js';
import { copyStyleFrom, dragFigure, figureAt, finishStyleMove, loadStyles, outlineOn, pickDropAction, pickStyleAction, setPickStyle, styleDefs, styleLabel } from './editor/style-buttons.js';
import { CURSORS, handOff, makeButtons, refreshCursor, setCursor, setTool } from './editor/cursor.js';
import { PW, addStrip, buildPalettes, closePopup, freeSpot, layoutPalettes, liftAction, openPopup, panelHomes, removeStrip, restoreLayout, saveLayout, stripLen } from './editor/palettes.js';

export const $ = (id) => document.getElementById(id);
export const svg = $('everything');
export const G = { canvas: $('Canvas'), layers: $('Layers'), drafts: $('Drafts'), overlay: $('Overlay'), menu: $('Menu'), top: $('Top') };
const editor = $('editor');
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
function setView(v) {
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

function zoomAt(cx, cy, factor) {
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

// --------------------------------------------------- objetos -> elementos

export const nodes = new Map(); // id do objeto -> <g>
const layerNodes = new Map(); // id da camada -> <g>
const metrics = new Map(); // medidas reais dos textos, relativas ao tamanho da fonte
const fontSig = (o) => { const f = textFont(o); return `${f.family}${f.bold ? 'b' : ''}${f.italic ? 'i' : ''}`; };

export const layerOf = (id) => S.doc.layers[layerIndex(S.doc, id)];

// As fontes que vêm com o editor (public/fonts): o navegador só baixa as que algum texto usa.
// Quando uma chega, os textos são medidos de novo (antes, a medida era da fonte de reserva).
document.head.appendChild(document.createElement('style')).textContent = fontFaceCSS((id) => `fonts/${id}.otf`);
function remeasureTexts() {
  for (const o of Object.values(S.doc.objects)) if (o.type === 'text' && nodes.has(o.id)) { metrics.delete(o.id); drawObject(o, nodes.get(o.id)); }
  queueOverlay();
}
document.fonts?.addEventListener('loadingdone', remeasureTexts);
// antes de exportar: as fontes carregadas e os textos medidos com elas
export async function fontsReady() {
  if (!document.fonts) return;
  const want = new Set();
  for (const o of Object.values(S.doc.objects)) {
    if (o.type !== 'text') continue;
    const f = textFont(o), F = FONTS[f.family];
    if (F.web) want.add(`${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}16px '${F.web}'`);
  }
  if (fontsUsed(S.doc).has('greek')) want.add("16px 'zibzo Greek'");
  if (!want.size) return;
  await Promise.all([...want].map((w) => document.fonts.load(w).catch(() => null)));
  remeasureTexts();
}
// os arquivos, para pôr dentro do PDF, do EPS, do SVG e do PNG
const fontCache = new Map();
function loadFont(file) {
  if (!fontCache.has(file)) {
    fontCache.set(file, fetch(`fonts/${file}`).then((r) => (!r.ok ? null : file.endsWith('.otf') ? r.arrayBuffer().then((b) => new Uint8Array(b)) : r.text())).catch(() => null));
  }
  return fontCache.get(file);
}
export async function loadFonts(files) {
  const out = {};
  for (const [f, v] of await Promise.all(files.map(async (f) => [f, await loadFont(f)]))) if (v) out[f] = v;
  return out;
}
// @font-face com os arquivos dentro (data:), para o SVG e o PNG
export async function embeddedFontCSS(doc) {
  const ids = [...fontsUsed(doc)], urls = {};
  for (const [id, b] of await Promise.all(ids.map(async (id) => [id, await loadFont(id + '.otf')]))) {
    if (!b) continue;
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    urls[id] = `data:font/otf;base64,${btoa(bin)}`;
  }
  return fontFaceCSS((id) => urls[id], new Set(Object.keys(urls)));
}

setTextMeasurer((o) => {
  const m = metrics.get(o.id);
  if (!m || m.text !== o.text || m.font !== fontSig(o)) return null;
  return { x: o.x + m.rx * o.size, y: o.y + m.ry * o.size, w: m.rw * o.size, h: m.rh * o.size };
});

export function buildTree(list, parent) {
  for (const [tag, attrs, kids] of list) {
    const node = el(tag, attrs, parent);
    if (typeof kids === 'string') node.textContent = kids;
    else buildTree(kids, node);
  }
}

export const isTexty = (o) => o.type === 'text' || o.type === 'tex'; // tamanho de letra em vez de espessura

// ---- destaque de nível
// Só nesta tela: o nível ativo fica normal e os outros aparecem apagados (mais transparentes
// e mais cinzas, na medida do ajuste: de totalmente visíveis a invisíveis) e não respondem ao toque. Não muda o desenho nem trava nada para os outros
// colaboradores; desligar volta tudo como estava.

export const hl = { on: false, amount: clamp(store.get('dim', 0.6), 0, 1) };
const dimmed = (layerId) => hl.on && layerId !== S.layer;
export const usable = (l) => l.visible && !l.locked && !dimmed(l.id); // dá para selecionar o que há nele?

// mistura a cor com o cinza de mesma luminosidade: a = 0 não muda, a = 1 vira cinza
function grayer(c, a) {
  if (typeof c !== 'string' || c[0] !== '#') return c;
  const h = c.length <= 5 ? c.slice(1).replace(/./g, '$&$&') : c.slice(1);
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  return '#' + rgb.map((v) => Math.round(v + (lum - v) * a).toString(16).padStart(2, '0')).join('') + h.slice(6, 8);
}

let dimKey = '', dimQueued = false;
// aplica (ou tira) o destaque; refaz as cores só quando algo mudou
export function applyDim(force = false) {
  const key = hl.on ? `${S.layer}|${hl.amount}` : '';
  if (!force && key === dimKey) return;
  const changed = key !== dimKey;
  dimKey = key;
  for (const l of S.doc.layers) {
    const g = layerNodes.get(l.id);
    if (!g) continue;
    const d = dimmed(l.id);
    g.classList.toggle('dim', d);
    // o ajuste vai de 0 (os outros níveis inteiros, com todas as cores) a 1 (invisíveis)
    setAttrs(g, { opacity: d ? r2(1 - hl.amount) : null });
  }
  if (!changed) return;
  for (const [id, g] of nodes) if (S.doc.objects[id]) drawObject(S.doc.objects[id], g);
  for (const id of [...S.sel]) if (dimmed(S.doc.objects[id]?.layer)) S.sel.delete(id);
  queueOverlay();
}
export function queueDim() {
  if (dimQueued) return;
  dimQueued = true;
  requestAnimationFrame(() => { dimQueued = false; applyDim(); });
}

// Sincroniza o <g> de um objeto com a sua descrição (reaproveita os elementos).
export function drawObject(o, g) {
  // nível fora do destaque: as mesmas formas, com as cores puxadas para o cinza
  if (g._id && dimmed(o.layer)) o = { ...o, stroke: grayer(o.stroke, hl.amount), fill: grayer(o.fill, hl.amount), fill2: grayer(o.fill2, hl.amount), hcol: o.hcol && grayer(o.hcol, hl.amount) };
  if (focus?.shape && o.cmp === curLevel()) o = memberLook(o, g);
  if (o.type === 'image' && g._id && dimmed(o.layer)) o = { ...o, op: Math.max(0.05, o.op * (1 - hl.amount)) }; // imagem fora do destaque: mais apagada
  let s = spec(o, imgLook);
  const sig = o.type + s.els.map((e) => e.tag).join();
  if (g._sig !== sig) {
    g.textContent = '';
    g._kids = s.els.map((e) => ({
      m: el(e.tag, null, g),
      hit: e.defs ? null : e.lines || e.tree || e.box ? el('rect', { class: 'thit' }, g) : el(e.tag, { class: 'hit' }, g),
    }));
    g._sig = sig;
  }
  s.els.forEach((e, i) => {
    const { m, hit } = g._kids[i];
    if (e.box) {
      // imagem: o endereço só é trocado quando muda (trocar faz o navegador ler a imagem de novo)
      const { href, ...rest } = e.a;
      setAttrs(m, rest);
      if ((m.getAttribute('href') || null) !== (href || null)) setAttrs(m, { href });
      const b = localBox(o);
      setAttrs(hit, { x: b.x, y: b.y, width: b.w, height: b.h });
      return;
    }
    setAttrs(m, e.a);
    if (e.tree) {
      // fórmula: a árvore só é reconstruída quando o desenho da fórmula muda
      if (m._tree !== e.tree) { m.textContent = ''; buildTree(e.tree, m); m._tree = e.tree; }
      if (!hit) return; // ladrilho de hachura: não é tocável
      const b = localBox(o);
      setAttrs(hit, { x: b.x, y: b.y, width: b.w, height: b.h });
      return;
    }
    if (!e.lines) {
      for (const k of e.geo) hit.setAttribute(k, e.a[k]);
      // traço com ponta: a textura do lápis (só na tela) e o toque em qualquer ponto do traço largo
      if (o.type === 'path') {
        setAttrs(m, { filter: e.solid && nibOf(o) === 'pencil' ? 'url(#pencilTex)' : null });
        hit.style.pointerEvents = e.solid ? 'all' : '';
      }
      return;
    }
    while (m.childNodes.length > e.lines.length) m.lastChild.remove();
    while (m.childNodes.length < e.lines.length) el('tspan', null, m);
    e.lines.forEach((ln, j) => {
      const ts = m.childNodes[j];
      setAttrs(ts, { x: ln.x, y: ln.y });
      if (ts.textContent !== ln.t) ts.textContent = ln.t;
    });
    // mede o texto de verdade (para seleção, alças e rotação em torno do centro)
    let bb = null;
    try { bb = m.getBBox(); } catch { /* camada oculta: sem medida */ }
    if (bb && (bb.width > 0 || bb.height > 0)) {
      metrics.set(o.id, { text: o.text, font: fontSig(o), rx: (bb.x - o.x) / o.size, ry: (bb.y - o.y) / o.size, rw: bb.width / o.size, rh: bb.height / o.size });
      s = spec(o);
    }
    const b = localBox(o);
    setAttrs(hit, { x: b.x, y: b.y, width: b.w, height: b.h });
  });
  setAttrs(g, { opacity: s.opacity, transform: s.transform });
}

// ---- aba de isolamento: quem aparece

// As formas guardadas dentro de uma forma combinada (`cmp`) não aparecem no desenho: só na
// aba das formas dela.
export const inFocus = (o) => {
  if (!focus) return !o.cmp;
  if (focus.shape) return o.id === focus.id || o.cmp === curLevel();
  return !o.cmp && (o.id === focus.id || (!!focus.gid && o.group === focus.gid));
};
// Na aba das formas, o nível aberto: a forma combinada cujas formas aparecem para editar. Começa
// na de fora (focus.id); escolher na árvore uma forma de dentro de outra abre aquele nível.
export function curLevel() {
  let c = focus.cur && S.doc.objects[focus.cur];
  // só vale se for uma forma combinada que está (em qualquer profundidade) dentro da aberta
  for (let o = c, n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) if (o.id === focus.id) return isLive(c) ? c.id : focus.id;
  return focus.id;
}
export function setLevel(id) {
  if (curLevel() === id) return;
  focus.cur = id;
  select([]);
  syncFocus();
  for (const m of membersOf(S.doc, curLevel())) { const g = nodes.get(m.id); if (g) drawObject(m, g); }
  queueShapesPanel();
}
// dá para tocar/selecionar? (na aba das formas, o resultado é só para ver)
export const pickable = (o) => inFocus(o) && !o.lock && !(focus?.shape && o.id === focus.id);

function showHide(o, g) {
  if (focus?.shape && o.id === focus.id) { g.classList.add('nopick'); g.style.opacity = '0.3'; }
  const want = inFocus(o) ? '' : 'none';
  if (g.style.display === want) return false;
  g.style.display = want;
  return want === ''; // acabou de aparecer
}

// Acompanha o objeto aberto: o grupo dele pode nascer, mudar ou sumir (aqui ou em outra aba).
function syncFocus() {
  if (!focus) {
    for (const [id, g] of nodes) { const o = S.doc.objects[id]; if (o) showHide(o, g); }
    return;
  }
  let root = S.doc.objects[focus.id];
  if (!root && focus.gid) {
    // o objeto aberto foi apagado, mas o grupo continua: passa a seguir outro membro
    root = Object.values(S.doc.objects).find((o) => o.group === focus.gid);
    if (root) {
      focus.id = root.id;
      params.set('focus', root.id);
      history.replaceState(null, '', '?' + params);
    }
  }
  focus.missing = !root;
  // Aba de um objeto comum que virou parte de uma forma combinada (por exemplo: a estrela daqui
  // teve um círculo subtraído). A natureza do objeto mudou: a aba passa a ser a das formas da
  // combinação de fora, com o painel Result e a árvore de construção.
  if (!focus.shape && root) {
    if (root.cmp && focus.wasMember === false && !focus.leaving) {
      focus.leaving = true;
      setTimeout(() => {
        let top = S.doc.objects[focus.id];
        for (let n = 0; top?.cmp && S.doc.objects[top.cmp] && n < 50; n++) top = S.doc.objects[top.cmp];
        if (!top || top.cmp) { focus.leaving = false; return; }
        net.flush();
        // só sai depois que a mudança foi confirmada (sem servidor, quem guarda pode ser esta aba)
        const t0 = Date.now();
        const go = () => (net.unacked.length && Date.now() - t0 < 3000 ? setTimeout(go, 50) : location.replace(pageUrl({ room, focus: top.id, shape: '1' })));
        go();
      }, 60);
    }
    if (!root.cmp) focus.wasMember = false;
  }
  focus.gid = focus.shape ? null : root?.group || null;
  if (focus.gid) focus.pending = null;
  for (const [id, g] of nodes) {
    const o = S.doc.objects[id];
    if (o && showHide(o, g) && o.type === 'text') drawObject(o, g); // texto que estava escondido ainda não foi medido
  }
  for (const id of [...S.sel]) if (!S.doc.objects[id] || !pickable(S.doc.objects[id])) S.sel.delete(id);
  queueOverlay();
}

// Lugares na pilha colados ao grupo aberto: logo acima do membro de cima (ou logo abaixo
// do de baixo), sem passar por nenhum objeto de fora. `skip`: membros que estão sendo movidos.
function focusSlots(n, front = true, skip = new Set()) {
  const members = Object.values(S.doc.objects).filter((o) => inFocus(o) && !skip.has(o.id));
  if (!members.length) return null;
  const edge = members.reduce((a, b) => ((front ? b.z > a.z : b.z < a.z) ? b : a));
  let lim = front ? Infinity : -Infinity;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (o.layer !== edge.layer || inFocus(o)) continue;
    if (front ? o.z > edge.z && o.z < lim : o.z < edge.z && o.z > lim) lim = o.z;
  }
  const step = Number.isFinite(lim) ? (lim - edge.z) / (n + 1) : front ? 1 : -1;
  return { layer: edge.layer, zs: Array.from({ length: n }, (_, i) => edge.z + step * (front ? i + 1 : n - i)) };
}

// camada, altura na pilha e grupo de um objeto novo
export function newProps() {
  if (focus?.shape) return { ...memberSlot(), cmp: curLevel(), bop: 'unite' };
  const slot = focus && focusSlots(1);
  if (!slot) return { layer: S.layer, z: nextZ() };
  if (!focus.gid && !focus.pending) focus.pending = uid();
  return { layer: slot.layer, z: slot.zs[0], group: focus.gid || focus.pending };
}

// Cria objetos. Na aba de isolamento, se o objeto aberto ainda estava sozinho, ele e os
// novos viram um grupo na mesma operação (um só "desfazer").
export function addNew(list, pre = []) {
  if (focus?.shape) {
    // na aba das formas, só entra o que tem um "dentro"
    if (!list.every(canCombine)) { toast('Only rectangles, ellipses, closed curves and thick arrows can join this shape'); return false; }
    return exec(list.map((o) => ({ k: 'add', o: { ...o, cmp: curLevel(), group: '' } })));
  }
  const ops = [...pre, ...list.map((o) => ({ k: 'add', o }))];
  if (focus && !focus.gid && focus.pending && S.doc.objects[focus.id]) ops.unshift({ k: 'set', id: focus.id, p: { group: focus.pending } });
  return exec(ops);
}

function nodeFor(o) {
  let g = nodes.get(o.id);
  if (!g) {
    g = el('g', { 'data-id': o.id });
    g._id = o.id;
    nodes.set(o.id, g);
  }
  return g;
}

// põe o <g> na camada certa, na ordem de z (empate: id)
function placeObject(o, g) {
  const L = layerNodes.get(o.layer);
  if (!L) return;
  g._z = o.z;
  let ref = null;
  for (const c of L.children) {
    if (c !== g && (c._z > o.z || (c._z === o.z && c._id > o.id))) { ref = c; break; }
  }
  L.insertBefore(g, ref);
}

function syncLayers() {
  const ids = new Set(S.doc.layers.map((l) => l.id));
  for (const [id, g] of layerNodes) {
    if (!ids.has(id)) { g.remove(); layerNodes.delete(id); }
  }
  for (const l of S.doc.layers) {
    let g = layerNodes.get(l.id);
    if (!g) { g = el('g'); layerNodes.set(l.id, g); }
    g.setAttribute('class', 'layer' + (l.visible ? '' : ' hidden') + (l.locked ? ' locked' : ''));
    G.layers.appendChild(g); // reanexar na ordem do documento reordena
  }
  for (const [id, g] of nodes) {
    if (!S.doc.objects[id]) { g.remove(); nodes.delete(id); metrics.delete(id); S.sel.delete(id); }
  }
  if (!layerOf(S.layer)) S.layer = S.doc.layers[S.doc.layers.length - 1].id;
  for (const id of [...S.sel]) {
    const l = layerOf(S.doc.objects[id]?.layer);
    if (!l || !usable(l)) S.sel.delete(id);
  }
  applyDim(true); // as classes dos níveis acabaram de ser refeitas
  panels.layers?.refresh();
}

function renderAll() {
  applyBg();
  for (const g of nodes.values()) g.remove();
  nodes.clear();
  metrics.clear();
  syncLayers();
  S.zmax = 0;
  for (const [layer, list] of sortedObjects(S.doc, true)) {
    const L = layerNodes.get(layer);
    for (const o of list) {
      const g = nodeFor(o);
      g._z = o.z;
      L.appendChild(g);
      drawObject(o, g);
      if (o.z > S.zmax) S.zmax = o.z;
    }
  }
  for (const id of [...S.sel]) if (!S.doc.objects[id]) S.sel.delete(id);
  syncFocus();
  queueOverlay();
}

// ------------------------------------------------------------- operações

// reflete na tela uma op já aplicada ao documento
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
      if ('lock' in op.p && S.sel.has(o.id)) showInfo(); // o cadeado do painel Info acompanha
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
      // a imagem chegou: redesenha quem a usa (normalmente ela vem antes do objeto)
      for (const id in S.doc.objects) { const o = S.doc.objects[id]; if (o.type === 'image' && o.img === op.id && nodes.get(id)) drawObject(o, nodes.get(id)); }
      break;
    default:
      syncLayers();
      if (op.k === 'lset' && op.p.visible) {
        // textos de uma camada que estava oculta ainda não foram medidos
        for (const id in S.doc.objects) {
          const o = S.doc.objects[id];
          if (o.layer === op.id && o.type === 'text') drawObject(o, nodes.get(id));
        }
      }
  }
  queueOverlay();
}

function apply(op) {
  if (applyOp(S.doc, op) !== 'ok') return false;
  S.rev++; // o desenho mudou (minha mudança ou de outra pessoa): a bolinha do GitHub fica sabendo
  reflect(op);
  ghDot();
  if (focus?.shape) queueShapesPanel();
  return true;
}

export const clone = (v) => JSON.parse(JSON.stringify(v));

// ---- imagens (images.js lê os arquivos; shared.js guarda em doc.images)
// Na tela, cada imagem vira um endereço blob: (criado uma vez por imagem). `seenImages` lembra
// as imagens já vistas nesta aba, para uma cópia colada em outro desenho levar a sua junto.
export const imgURLs = new Map(), seenImages = new Map();
function imgLook(id) {
  const im = imageOf(S.doc, id) || seenImages.get(id);
  if (!im) return null;
  seenImages.set(id, im);
  let u = imgURLs.get(id);
  if (!u) { u = URL.createObjectURL(dataURLBlob(im.d)); imgURLs.set(id, u); }
  return { href: u, w: im.w, h: im.h };
}
// as ops que põem no desenho as imagens que estes objetos usam e que ele ainda não tem
function imgOps(objs) {
  const out = [], done = new Set();
  for (const o of objs) {
    if (o.type !== 'image' || done.has(o.img) || imageOf(S.doc, o.img)) continue;
    done.add(o.img);
    const im = seenImages.get(o.img);
    if (im) out.push({ k: 'img', id: o.img, im });
  }
  return out;
}
// valor atual de uma propriedade, com o padrão das opcionais (seta no formato antigo: ponta aberta no fim)
export const current = (o, k) => o[k] ?? (k === 'h2' && o.arrow ? 'open' : UNSET[k]);
const UNSET = { flip: false, fo: 1, so: 1, fa: 1, pa: 1, hw: 0, dl: 1, dg: 1, rot: 0, grot: 0, slock: false, lock: false, arrow: false, group: '', hatch: 'solid', hgap: 10, hcol: '', grad: 'none', fill2: '#ffffff', gang: 0, gpts: [], h1: 'none', h2: 'none', c1: '', c2: '', bend: 0, thick: 0, hs: 1, rr: 0, cmp: '', bop: 'unite', boff: false, live: false, sides: 0, star: 0, font: 'sans', bold: false, italic: false, nib: 'round', nang: 45 }; // valor de uma propriedade opcional que o objeto ainda não tem

// a op que desfaz `op`, calculada ANTES de aplicá-la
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
      for (const k in op.p) p[k] = S.doc[k] ?? ''; // '' = não havia escolha
      return [{ k: 'dset', p }];
    }
    default:
      return [];
  }
}

const undoStack = [], redoStack = [];

export function pushUndo(entry) {
  undoStack.push(entry);
  if (undoStack.length > 300) undoStack.shift();
  redoStack.length = 0;
}

// uma ação do usuário: aplica aqui, manda ao servidor, guarda como desfazer
// objeto travado: só a trava pode mudar; qualquer outra mudança nele cancela a ação inteira
const touchesLocked = (ops) => ops.some((op) => {
  const o = (op.k === 'set' || op.k === 'del') && S.doc.objects[op.id];
  return o && o.lock && (op.k === 'del' || Object.keys(op.p).some((k) => k !== 'lock'));
});
const lockedSel = () => S.sel.size > 0 && selected().every((o) => o.lock);

export function exec(ops, { undoable = true, members = true } = {}) {
  if (touchesLocked(ops)) { toast('Locked: tap the padlock to unlock it first'); return false; }
  ops = relinkMoved(ops);
  if (members) ops = withMembers(ops);
  let inv = [];
  const done = [], d = derived(ops);
  for (const op of ops) {
    const i = inverse(op);
    if (d.apply(op)) { done.push(op); inv = [...i, ...inv]; }
  }
  if (!done.length) return false;
  net.send([...done, ...d.finish()], true);
  if (undoable) pushUndo({ undo: inv, redo: done });
  return true;
}

// mudança contínua (arrastar): aplica e manda, sem entrar no histórico
export function transient(ops) {
  if (touchesLocked(ops)) return;
  ops = relinkMoved(ops);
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
  redoStack.push(e);
  replay(e.undo);
}
export function redo() {
  const e = redoStack.pop();
  if (!e) return toast('Nothing to redo');
  undoStack.push(e);
  replay(e.redo);
}

// ---------------------------------------------------- formas combinadas vivas
// O resultado (curva com `live`) e as formas guardadas nele (`cmp` = id do resultado) andam
// juntos: o que muda a moldura do resultado (mover, girar, esticar, trocar de nível) leva as
// formas junto, e o que muda uma forma refaz o resultado. Isso acontece aqui, em quem fez a
// mudança; os outros só recebem as ops. O que é derivado não entra no desfazer: desfazer
// repete a mudança ao contrário, e ela deriva o resto de novo.

export const isLive = (o) => !!o && o.type === 'bezier' && !!o.live;
const FRAME_KEYS = ['x', 'y', 'w', 'h', 'rot', 'layer'];
const amul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ainv = (m) => { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
const aapp = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

// dos nós guardados para o desenho: caixa → moldura do objeto, depois a rotação
function frameMatrix(o) {
  const b = bezBox(o.nodes, o.closed, o.parts);
  const sx = b.w > 0 ? o.w / b.w : 1, sy = b.h > 0 ? o.h / b.h : 1;
  const S0 = [sx, 0, 0, sy, o.x - b.x * sx, o.y - b.y * sy];
  if (!o.rot) return S0;
  const c = boxCenter(localBox(o)), a = (o.rot * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  return amul([co, si, -si, co, c.x - co * c.x + si * c.y, c.y - si * c.x - co * c.y], S0);
}

// os nós (6 números cada) de um retângulo ou elipse, sem a rotação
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

// ---- polígono regular: uma curva fechada só de cantos, com `sides` = número de lados.
// Os nós de um polígono novo formam um polígono de raio 100 em volta de (0, 0); a caixa
// (x, y, w, h) diz onde e de que tamanho ele aparece, como em qualquer curva.
export const isPoly = (o) => !!o && o.type === 'bezier' && o.sides > 0;
export const isStar = (o) => isPoly(o) && o.star > 0;
// ângulo do 1º canto: no polígono, o lado de baixo fica deitado; na estrela, uma ponta para cima
const polyBase = (n, star) => -Math.PI / 2 + (star || n % 2 ? 0 : Math.PI / n);
// s = 1 normal, -1 espelhado; phi = giro em relação à posição de fábrica; k = raio de dentro da
// estrela ÷ raio de fora (0 = polígono)
export function regularNodes(n, phi = 0, s = 1, c = { x: 0, y: 0 }, r = 100, k = 0) {
  const out = [], m = k > 0 ? 2 * n : n;
  for (let i = 0; i < m; i++) {
    const a = s * (phi + polyBase(n, k > 0) + (2 * Math.PI * i) / m), rr = k > 0 && i % 2 ? r * k : r;
    const x = r2(c.x + rr * Math.cos(a)), y = r2(c.y + rr * Math.sin(a));
    out.push(x, y, x, y, x, y);
  }
  return out;
}

// Muda o número de lados de um polígono (ou de pontas da estrela, e a profundidade k delas):
// o centro, o raio, o giro, o espelhamento e o quanto ele foi esticado em cada direção continuam.
function sidesPatch(o, n, k = o.star || 0) {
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
    // o giro é em volta do meio da caixa, que muda: o polígono volta para o mesmo centro
    const at = (q, bb) => rotatePoint({ x: q.x + (cx - bb.x) * sx, y: q.y + (cy - bb.y) * sy }, boxCenter(localBox(q)), o.rot);
    const c0 = at(o, b), c1 = at(p, nb);
    p.x += c0.x - c1.x; p.y += c0.y - c1.y;
  }
  for (const k of ['x', 'y', 'w', 'h']) p[k] = r2(p[k]);
  return p;
}

// ---- converter em forma: retângulo, elipse e polígono regular viram uma curva fechada comum
// (mesmo id, mesmo lugar na pilha, mesmos traço, preenchimento, hachura, giro e grupo), cujos
// pontos se editam: acrescentar, tirar, mover, canto ↔ suave.
export const convertible = (o) => !!o && (o.type === 'rect' || o.type === 'ellipse' || isPoly(o));
function curveOps(o) {
  if (isPoly(o)) return [{ k: 'set', id: o.id, p: { sides: 0, ...(o.star ? { star: 0 } : {}) } }];
  const n = { ...clone(o), type: 'bezier', closed: true, nodes: boxNodes(o).map(r2) };
  delete n.rr;
  return [{ k: 'del', id: o.id }, { k: 'add', o: n }];
}

// leva a forma guardada m pela transformação T (do desenho para o desenho): devolve as ops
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
      // continua retângulo/elipse: só anda, gira e muda de tamanho nos próprios eixos
      const c = aapp(T, ...Object.values(boxCenter(localBox(m)))), w = m.w * nu, h = m.h * nv;
      let rot = (Math.atan2(Lu.y, Lu.x) * 180) / Math.PI;
      rot = Math.round((((rot + 180) % 360 + 360) % 360 - 180) * 100) / 100;
      const p = { x: r2(c.x - w / 2), y: r2(c.y - h / 2), w: r2(w), h: r2(h), rot, ...extra };
      if (m.rr > 0) p.rr = r2(m.rr * nu);
      out.push({ k: 'set', id: m.id, p });
      return;
    }
    // esticada de viés: vira curva (com o mesmo id, no mesmo lugar da pilha)
    const W = toWorldNodes(), n = { ...clone(m), type: 'bezier', closed: true, ...nodesPatch(W, true), ...extra };
    delete n.rr;
    out.push({ k: 'del', id: m.id }, { k: 'add', o: n });
    return;
  }
  if (m.type === 'bezier') {
    out.push({ k: 'set', id: m.id, p: { ...nodesPatch(toWorldNodes(), m.closed, m.parts), ...extra } });
    if (isLive(m)) for (const k of membersOf(S.doc, m.id)) mapMember(k, T, layer, out); // forma combinada dentro de outra
  }
}

// ops que precisam ir junto: apagar o resultado apaga as formas guardadas (isso entra no desfazer)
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

// aplica as ops de uma mudança e junta o que deriva delas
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
    // refaz os resultados das formas que mudaram (e de quem os guarda, se for o caso)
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
        if (op && apply(op)) { extra.push(op); if (R.cmp) { done.delete(R.cmp); queue.push(R.cmp); } } // quem a guarda refaz depois dela
      }
      // conectores: as linhas presas ao que mudou vão atrás (ver connect.js)
      for (const op of extra) touched.add(op.id ?? op.o?.id);
      for (const op of linkOps(touched)) if (apply(op)) extra.push(op);
      return extra;
    },
  };
}

// a op que refaz o resultado rid; 'later' se o Paper.js ainda está carregando (aí ela vai depois)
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
    // nada sobrou: um ponto só, invisível, no centro de onde estava
    const c = boxCenter(localBox(R));
    W = [c.x, c.y, c.x, c.y, c.x, c.y, c.x, c.y, c.x, c.y, c.x, c.y]; parts = [2];
  }
  return { k: 'set', id: rid, p: nodesPatch(W, true, parts) };
}

// abre a aba das formas de uma forma combinada
export function openShapeTab(id) {
  const url = pageUrl({ room, focus: id, shape: '1' });
  net.flush();
  if (!window.open(url, '_blank')) location.href = url;
}

// lugar na pilha para uma forma nova na aba das formas: por cima das que já estão lá
function memberSlot() {
  const R = S.doc.objects[curLevel()];
  const ms = R ? membersOf(S.doc, R.id) : [];
  return { layer: R?.layer || S.layer, z: ms.length ? ms[ms.length - 1].z + 1 : (R?.z || 0) + 1 };
}

// Desfaz a combinação: 'release' = as formas voltam a ser objetos comuns, no lugar do resultado;
// 'flatten' = fica só o resultado, como curva comum.
export function breakCompound(rid, how) {
  const R = S.doc.objects[rid];
  if (!isLive(R)) return;
  const ms = membersOf(S.doc, rid);
  if (how === 'flatten') {
    exec([{ k: 'set', id: rid, p: { live: false } }, ...ms.map((m) => ({ k: 'del', id: m.id }))]);
    toast('Now a plain curve: the shapes inside it were dropped');
    return;
  }
  // dentro de outra forma combinada, as formas sobem um nível (a de baixo herda a operação dela)
  const n = ms.length, step = 1 / (n + 1), up = R.cmp || '';
  exec([
    ...ms.map((m, i) => ({ k: 'set', id: m.id, p: { cmp: up, layer: R.layer, z: R.z - (n - 1 - i) * step, group: up ? '' : R.group || '', grot: up ? 0 : current(R, 'grot'), ...(up && i === 0 ? { bop: current(R, 'bop') } : {}) } })),
    { k: 'del', id: rid },
  ], { members: false });
  if (focus?.shape && up) setLevel(up);
  if (!focus) select(ms.map((m) => m.id));
  toast('The shapes are separate again');
}

export const pick = (o, keys) => {
  const p = {};
  for (const k of keys) p[k] = current(o, k);
  return p;
};
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);

// Transação de arrasto: lembra o "antes"; no fim vira UMA entrada de desfazer.
export function beginTx(ids, keysOf = (o) => GEO[o.type]) {
  const before = new Map();
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (o) before.set(id, pick(o, keysOf(o)));
  }
  return {
    before,
    commit() {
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
      transient([...before].map(([id, p]) => ({ k: 'set', id, p })));
      net.flush();
    },
  };
}

// ------------------------------------------------------------------- rede
//
// O cliente aplica as próprias mudanças na hora e as envia em lotes numerados.
// Enquanto um lote não é confirmado (ack), mudanças remotas nas MESMAS
// propriedades são ignoradas: a nossa vai chegar depois ao servidor e vencer.
// Assim todos terminam iguais, sem travar ninguém.

export const net = {
  ws: null,
  seq: 0,
  cur: null, // lote em montagem: { ops, keys:Set, last:Map(id -> op) }
  unacked: [], // lotes enviados, esperando confirmação
  pending: new Map(), // "id|prop" -> quantos lotes não confirmados a alteram
  timer: 0,
  retry: 500,

  connect() {
    // sem servidor, a "conexão" é com a aba líder deste desenho (localhub.js)
    const ws = LOCAL ? new LocalSocket(room) : new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 500;
      ws.send(JSON.stringify({ t: 'hello', room, name: S.me.name }));
    };
    ws.onmessage = (ev) => this.onMessage(JSON.parse(ev.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      S.online = false;
      for (const p of S.peers.values()) dropPeer(p);
      S.peers.clear();
      updateChips();
      queueOverlay();
      setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 1.7, 5000);
    };
    ws.onerror = () => ws.close();
  },

  get open() { return this.ws && this.ws.readyState === 1 && S.online; },

  mark(key) {
    if (this.cur.keys.has(key)) return;
    this.cur.keys.add(key);
    this.pending.set(key, (this.pending.get(key) || 0) + 1);
  },

  send(ops, now) {
    if (!ops.length) return;
    if (!this.cur) this.cur = { ops: [], keys: new Set(), last: new Map() };
    const c = this.cur;
    for (const op of ops) {
      if (op.k === 'set') {
        for (const k in op.p) this.mark(op.id + '|' + k);
        const last = c.last.get(op.id);
        if (last && last.k === 'set') { Object.assign(last.p, op.p); continue; } // junta arrastos seguidos
        const copy = { k: 'set', id: op.id, p: { ...op.p } };
        c.ops.push(copy);
        c.last.set(op.id, copy);
        continue;
      }
      if (op.k === 'lset') for (const k in op.p) this.mark('L|' + op.id + '|' + k);
      if (op.k === 'dset') for (const k in op.p) this.mark('D||' + k);
      c.ops.push(op);
      c.last.set(op.id ?? op.o?.id ?? op.l?.id, op);
    }
    if (now) this.flush();
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), 33);
  },

  flush() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (!this.cur) return;
    const b = { n: ++this.seq, ops: this.cur.ops, keys: this.cur.keys };
    this.cur = null;
    this.unacked.push(b);
    if (this.open) this.ws.send(JSON.stringify({ t: 'op', n: b.n, ops: b.ops }));
  },

  ack(n) {
    while (this.unacked.length && this.unacked[0].n <= n) {
      for (const k of this.unacked.shift().keys) {
        const c = this.pending.get(k) - 1;
        if (c > 0) this.pending.set(k, c); else this.pending.delete(k);
      }
    }
  },

  // recebeu o documento inteiro: recoloca por cima o que ainda não foi confirmado
  adopt(doc) {
    S.doc = doc;
    S.rev++;
    for (const b of this.unacked) for (const op of b.ops) applyOp(S.doc, op);
    if (this.cur) for (const op of this.cur.ops) applyOp(S.doc, op);
    renderAll();
    selectionChanged();
  },

  onMessage(m) {
    switch (m.t) {
      case 'init': {
        const first = S.me.id === null;
        S.online = true;
        S.me.id = m.id;
        S.me.color = m.color;
        if (!S.me.name) S.me.name = m.name;
        S.peers.clear();
        for (const p of m.peers) S.peers.set(p.id, { ...p });
        this.adopt(m.doc);
        for (const b of this.unacked) this.ws.send(JSON.stringify({ t: 'op', n: b.n, ops: b.ops })); // reenvia o que ficou pendente
        if (first) { ghPending(); if (!gh.known) ghCheck(); dbxReturn(); }
        if (first && !S.hadView) fitView();
        // servidor antigo não manda `fresh`; servidor novo manda false se os arquivos mudaram depois que ele iniciou
        S.stale = m.fresh !== true || !!S.oldServer;
        updateChips();
        if (S.stale) toast('The server is running an old version: stop it (Ctrl+C) and start it again');
        else if (!first) toast('Reconnected');
        break;
      }
      case 'op':
        for (const op of m.ops) {
          if (op.k === 'set' || op.k === 'lset' || op.k === 'dset') {
            const prefix = op.k === 'dset' ? 'D||' : (op.k === 'lset' ? 'L|' : '') + op.id + '|';
            const p = {};
            let any = false;
            for (const k in op.p) if (!this.pending.has(prefix + k)) { p[k] = op.p[k]; any = true; }
            if (any) apply(op.k === 'dset' ? { k: 'dset', p } : { k: op.k, id: op.id, p });
          } else apply(op);
        }
        if (S.sel.size && !S.ui.nodeEdit) S.sel = withGroups(S.sel); // alguém agrupou algo que eu tinha selecionado
        selectionChanged(false);
        break;
      case 'ack':
        this.ack(m.n);
        break;
      case 'sync':
        // o servidor recusou algo do último lote e mandou o desenho como ele está lá
        this.ack(m.n);
        this.adopt(m.doc);
        if (m.fresh !== true) S.stale = true;
        toast(S.stale ? 'The server rejected the change: it is running an old version. Restart the server' : 'The server rejected the last change');
        updateChips();
        break;
      case 'lorder': {
        // ordem oficial das camadas; as que só existem aqui (ainda não confirmadas) ficam por cima
        const by = new Map(S.doc.layers.map((l) => [l.id, l]));
        const out = [];
        for (const id of m.order) if (by.has(id)) { out.push(by.get(id)); by.delete(id); }
        S.doc.layers = [...out, ...by.values()];
        syncLayers();
        break;
      }
      case 'join':
      case 'peer':
        if (m.peer.id === S.me.id) { S.me.name = m.peer.name; }
        else S.peers.set(m.peer.id, { ...(S.peers.get(m.peer.id) || {}), ...m.peer });
        updateChips();
        queueOverlay();
        break;
      case 'leave': {
        const p = S.peers.get(m.id);
        if (p) dropPeer(p);
        S.peers.delete(m.id);
        updateChips();
        queueOverlay();
        break;
      }
      case 'pres': {
        const p = S.peers.get(m.id);
        if (!p) break;
        if (m.x !== undefined) { p.x = m.x; p.y = m.y; }
        if (m.d === null) dropDraft(p);
        else if (m.d) {
          p.draft = { ...m.d, id: 'draft-' + p.id }; // id próprio: a hachura do rascunho usa o id
          if (!p.dg) p.dg = el('g', { opacity: 0.6 }, G.drafts);
          drawObject(p.draft, p.dg);
        }
        if (m.a && p.draft?.type === 'path') {
          p.draft.pts = p.draft.pts.concat(m.a);
          Object.assign(p.draft, ptsBox(p.draft.pts));
          drawObject(p.draft, p.dg);
        }
        queueOverlay();
        break;
      }
    }
  },

  // ---- presença: cursor + rascunho do que estou desenhando (não é salvo)
  pres: { x: 0, y: 0, d: undefined, a: [], timer: 0, dirty: false },
  cursor(pt) { this.pres.x = r2(pt.x); this.pres.y = r2(pt.y); this.queuePres(); },
  draft(o) { this.pres.d = o; this.pres.a = []; if (o === null) this.sendPres(); else this.queuePres(); },
  draftPoints(pts) { this.pres.a.push(...pts); this.queuePres(); },
  queuePres() {
    this.pres.dirty = true;
    if (!this.pres.timer) this.pres.timer = setTimeout(() => this.sendPres(), 40);
  },
  sendPres() {
    const p = this.pres;
    clearTimeout(p.timer);
    p.timer = 0;
    p.dirty = false;
    const m = { t: 'pres', x: p.x, y: p.y };
    if (p.d !== undefined) { m.d = p.d; p.d = undefined; }
    if (p.a.length) { m.a = p.a; p.a = []; }
    if (this.open) this.ws.send(JSON.stringify(m));
  },
};

function dropDraft(p) {
  p.dg?.remove();
  p.dg = null;
  p.draft = null;
}
function dropPeer(p) {
  dropDraft(p);
  p.cg?.remove();
}

// --------------------------------------------------------------- seleção

// Quem é de um grupo traz o grupo inteiro: tocar em um seleciona todos.
export function withGroups(ids) {
  const out = new Set(ids), groups = new Set();
  for (const id of out) {
    const g = S.doc.objects[id]?.group;
    if (g && g !== focus?.gid) groups.add(g); // na aba de isolamento, os membros do grupo aberto se editam um a um
  }
  if (!groups.size) return out;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (!o.group || !groups.has(o.group)) continue;
    const l = layerOf(o.layer);
    if (usable(l)) out.add(id);
  }
  return out;
}

export function select(ids, adopt = true) {
  S.ui.nodeEdit = null;
  S.sel = withGroups(ids);
  // a seleção é toda travada ou toda livre: misturando, os travados ficam de fora
  const objs = selected();
  if (objs.some((o) => o.lock) && objs.some((o) => !o.lock)) for (const o of objs) if (o.lock) S.sel.delete(o.id);
  selectionChanged(adopt);
}

// quando a seleção muda, o painel de traço passa a mostrar o estilo dela
export function selectionChanged(adopt = true) {
  if (focus?.shape) queueShapesPanel();
  if (adopt && S.sel.size) {
    const o = S.doc.objects[[...S.sel][0]];
    if (o) {
      S.style.stroke = o.stroke;
      S.style.dash = o.dash;
      S.style.dl = o.dl ?? 1;
      S.style.dg = o.dg ?? 1;
      // opacidades: as que o objeto mostra (o `op` antigo, de tudo, entra nas três)
      if (o.type === 'image') { S.style.op = o.op; S.style.fo = o.fo ?? 1; }
      else Object.assign(S.style, { op: 1, ...opacities(o) });
      if (fillable(o)) {
        const fl = fillLayers(o);
        Object.assign(S.style, { fill: fl.base, grad: o.grad || 'none', gang: o.gang || 0, gpts: o.gpts || [], hatch: o.hatch || 'solid', hgap: o.hgap || 10, hw: o.hw || 0 });
        if (o.fill2) S.style.fill2 = o.fill2;
        if (fl.pat) S.style.hcol = fl.pcol;
      }
      // texto: a espessura é a do contorno das letras (sem contorno, a barra fica como estava)
      if (isTexty(o)) { if (o.ow > 0) S.style.sw = Math.max(0.5, Math.round(o.ow * o.size * 2) / 2); }
      else S.style.sw = o.sw;
      refreshStyles();
    }
    // o painel de níveis acompanha: mostra em que nível está o que foi selecionado
    const line = selected().find((x) => x.type === 'line');
    if (line) {
      // o painel Info passa a mostrar a seta selecionada
      const [h1, h2] = lineHeads(line), A = S.arrow;
      A.sides = h1 !== 'none' && h2 !== 'none' ? 'both' : h2 !== 'none' ? 'end' : h1 !== 'none' ? 'start' : 'none';
      if (A.sides !== 'none') A.head = h2 !== 'none' ? h2 : h1;
      A.thick = line.thick > 0;
      if (A.thick) A.tw = line.thick;
      A.bend = line.bend || 0;
      A.hs = line.hs ?? 1;
    }
    // e a letra do texto selecionado (o tamanho vale também o de uma fórmula, para as próximas)
    const tsz = selected().find(isTexty);
    if (tsz) S.text.size = tsz.size;
    const txt = selected().find((x) => x.type === 'text');
    if (txt) { const f = textFont(txt); Object.assign(S.text, { font: f.family, bold: f.bold, italic: f.italic, size: txt.size }); }
    // e a ponta do traço de caneta selecionado (para os próximos)
    const pen = selected().find((x) => x.type === 'path');
    if (pen) { S.pen.nib = nibOf(pen); if (pen.nang !== undefined) S.pen.nang = pen.nang; }
    // e o raio dos cantos do retângulo selecionado
    const box = selected().find((x) => x.type === 'rect');
    if (box) S.rect.rr = box.rr || 0;
    // e o número de lados do polígono selecionado
    const poly = selected().find(isPoly);
    if (poly && poly.star > 0) Object.assign(S.star, { n: poly.sides, k: poly.star });
    else if (poly) S.poly.n = poly.sides;
    const levels = new Set(selected().map((x) => x.layer));
    if (levels.size === 1 && !levels.has(S.layer)) { S.layer = [...levels][0]; panels.layers?.refresh(); }
  }
  showInfo(adopt);
  queueOverlay();
}

export const selected = () => [...S.sel].map((id) => S.doc.objects[id]).filter(Boolean);

let overlayQueued = false;
export function queueOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(renderOverlay);
}

export const ov = { guides: el('g', { class: 'nohit' }, G.overlay), sel: el('g', null, G.overlay), marquee: el('g', { class: 'nohit' }, G.overlay), cursors: el('g', { class: 'nohit' }, G.overlay) };

function handle(parent, p, name, rot, round) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)}) rotate(${rot})`, 'data-h': name }, parent);
  el('circle', { r: 17, fill: 'transparent' }, g); // área de toque folgada para dedo/caneta
  if (round === 'dot') {
    // ponta de linha/seta: bolinha azul, para não se confundir com os quadrados da moldura
    el('circle', { r: 6.5, fill: BLUE, stroke: 'white', 'stroke-width': 2 }, g);
  } else if (round) {
    // alça de girar: círculos concêntricos, como no protótipo
    el('circle', { r: 8, fill: 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
    el('circle', { r: 3, fill: '#1b1b1b' }, g);
  } else {
    el('rect', { x: -6.5, y: -6.5, width: 13, height: 13, fill: 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
    el('rect', { x: -2.5, y: -2.5, width: 5, height: 5, fill: '#1b1b1b' }, g);
  }
}

function frame(cs, rot, { handles, rotate, movable, noNS, lock }) {
  const P = cs.map(toScreen);
  const pts = P.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ');
  if (movable) el('polygon', { points: pts, fill: 'transparent', 'data-h': 'move' }, ov.sel);
  el('polygon', { points: pts, fill: 'none', stroke: 'white', 'stroke-width': 2.4, 'stroke-opacity': 0.75, class: 'nohit' }, ov.sel);
  el('polygon', { points: pts, fill: 'none', stroke: BLUE, 'stroke-width': 1.3, 'stroke-dasharray': '6 4', class: 'nohit' }, ov.sel);
  if (!handles) return;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const [nw, ne, se, sw] = P;
  const wpx = Math.hypot(ne.x - nw.x, ne.y - nw.y), hpx = Math.hypot(sw.x - nw.x, sw.y - nw.y);
  if (rotate) {
    const n = mid(nw, ne), up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    const tip = { x: n.x + up.x * 34, y: n.y + up.y * 34 };
    el('line', { x1: n.x, y1: n.y, x2: tip.x, y2: tip.y, stroke: BLUE, 'stroke-width': 1.3, class: 'nohit' }, ov.sel);
    handle(ov.sel, tip, 'rot', rot, true);
  }
  if (lock !== undefined) {
    // cadeado de escala, para fora do canto superior direito (fica sempre em pé, para ler)
    const right = wpx > 0.5 ? { x: (ne.x - nw.x) / wpx, y: (ne.y - nw.y) / wpx } : rotatePoint({ x: 1, y: 0 }, { x: 0, y: 0 }, rot);
    const up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    lockHandle({ x: ne.x + right.x * 28 + up.x * 20, y: ne.y + right.y * 28 + up.y * 20 }, lock);
    pdfSpot = { x: nw.x - right.x * 32 + up.x * 20, y: nw.y - right.y * 32 + up.y * 20 }; // a alça "PDF", fora do canto de cima à esquerda (longe do cadeado)
  }
  if (wpx > 44 && !noNS) { handle(ov.sel, mid(nw, ne), 'n', rot); handle(ov.sel, mid(sw, se), 's', rot); }
  if (hpx > 44) { handle(ov.sel, mid(nw, sw), 'w', rot); handle(ov.sel, mid(ne, se), 'e', rot); }
  handle(ov.sel, nw, 'nw', rot);
  handle(ov.sel, ne, 'ne', rot);
  handle(ov.sel, se, 'se', rot);
  handle(ov.sel, sw, 'sw', rot);
}

// ---- alça "PDF" da moldura: arrastar a seleção como um arquivo PDF para outro programa (Pages,
// Keynote, Word, Finder), como no LaTeXiT. É um elemento HTML (só ele pode começar um arrasto para
// fora do navegador), posto fora do canto de cima à esquerda da moldura. O PDF só é feito quando o ponteiro passa por cima
// dela e fica guardado até a seleção ou o desenho mudarem; o arrasto não pode esperar, então se
// ainda não ficou pronto o arrasto é recusado e pede para tentar de novo. Chrome e Edge entregam
// o arquivo (DownloadURL); no Safari e no Firefox, clicar na alça baixa o PDF.
// O arrasto para fora (DownloadURL) funciona numa aba do Chrome ou do Edge, com o endereço blob:
// do PDF. Na janela de app instalado (PWA) o Chrome não entrega o arquivo ao soltar (nem com
// blob:, nem data:, nem https pelo service worker): lá, e no Safari e no Firefox, a etiqueta só
// salva o PDF ao clicar.
const inAppWindow = () => !!(window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: window-controls-overlay)').matches);
// Arrastar o arquivo para fora só existe no Chrome/Edge de computador (DownloadURL), e não no
// app instalado. navigator.userAgentData só existe nos navegadores Chromium (Safari e Firefox não
// têm DownloadURL); `mobile` exclui o Android.
export const canDragOut = () => !!navigator.userAgentData && !navigator.userAgentData.mobile && !inAppWindow();
export async function dragFileURL() { return ''; }
let pdfSpot = null, pdfHandle = null, pdfCache = { key: '', url: '', name: '' }, pdfBuilding = '';
const pdfKey = () => [...S.sel].sort().join(',') + '@' + S.rev;
async function buildSelectionPDF() {
  const key = pdfKey();
  if (pdfCache.key === key || pdfBuilding === key) return;
  pdfBuilding = key;
  try {
    const objs = selectionObjects();
    if (!objs.length) return;
    await fontsReady();
    const doc = selectionDoc(objs);
    const blob = new Blob([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], { type: 'application/pdf' });
    if (pdfKey() !== key) return; // mudou enquanto fazia
    const old = pdfCache.url;
    const name = ((room || 'drawing').replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing') + '-selection.pdf';
    const drag = await dragFileURL(blob);
    if (pdfKey() !== key) return;
    pdfCache = { key, url: URL.createObjectURL(blob), drag, name };
    if (old) setTimeout(() => URL.revokeObjectURL(old), 60000);
    if (pdfHandle) { pdfHandle.href = pdfCache.url; pdfHandle.download = pdfCache.name; pdfHandle.style.opacity = '1'; }
  } catch (e) { toast('Could not make the PDF: ' + (e && e.message ? e.message : e)); } finally { if (pdfBuilding === key) pdfBuilding = ''; }
}
function placePdfHandle() {
  if (pdfHandle) pdfHandle.draggable = canDragOut(); // o app pode ter sido aberto de novo como aba
  if (!pdfHandle) {
    const a = (pdfHandle = document.createElement('a'));
    a.draggable = canDragOut();
    a.title = !canDragOut() ? 'Save the selection as a PDF' : 'Drag the selection as a PDF into Pages, Keynote, Word, the Finder… (Chrome, Edge). Click: download the PDF';
    a.style.cssText = 'position:fixed;z-index:5;width:30px;height:22px;margin:-11px 0 0 -15px;display:none;align-items:center;justify-content:center;border-radius:6px;background:#fff;border:1.5px solid #1b1b1b;color:#c00;font:bold 10px system-ui,sans-serif;text-decoration:none;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none';
    a.textContent = 'PDF';
    a.href = '#';
    a.addEventListener('pointerenter', buildSelectionPDF);
    a.addEventListener('pointerdown', (e) => { e.stopPropagation(); buildSelectionPDF(); });
    a.addEventListener('dragstart', (e) => {
      if (pdfCache.key !== pdfKey()) { e.preventDefault(); toast('Preparing the PDF… drag again in a moment'); return; }
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('DownloadURL', `application/pdf:${pdfCache.name}:${pdfCache.drag || pdfCache.url}`);
    });
    a.addEventListener('click', (e) => {
      if (pdfCache.key === pdfKey()) return; // o link já baixa o PDF
      e.preventDefault();
      buildSelectionPDF().then(() => { if (pdfCache.key === pdfKey()) pdfHandle.click(); });
    });
    document.body.appendChild(a);
  }
  const show = pdfSpot && !S.ui.action && !S.ui.editing && !focus?.shape;
  pdfHandle.style.display = show ? 'flex' : 'none';
  if (!show) return;
  pdfHandle.style.left = r2(pdfSpot.x) + 'px';
  pdfHandle.style.top = r2(pdfSpot.y) + 'px';
  const ready = pdfCache.key === pdfKey();
  pdfHandle.style.opacity = ready ? '1' : '0.85';
  if (!ready) { pdfHandle.href = '#'; pdfHandle.removeAttribute('download'); }
}

// Cadeado de escala da moldura. Aberto: as alças esticam largura e altura à vontade.
// Fechado: as alças só ampliam por igual (largura e altura na mesma proporção).
function lockHandle(p, locked) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': 'lock' }, ov.sel);
  el('title', null, g).textContent = locked ? 'Proportions locked (tap to unlock)' : 'Proportions free (tap to lock)';
  el('circle', { r: 17, fill: 'transparent' }, g); // área de toque
  el('circle', { r: 10.5, fill: locked ? BLUE : 'white', stroke: locked ? 'white' : '#1b1b1b', 'stroke-width': 1.5 }, g);
  const ink = locked ? 'white' : '#1b1b1b';
  // alça do cadeado: fechada encaixa no corpo; aberta sobe e solta a perna da direita
  el('path', { d: locked ? 'M-3.2 -1 V-3.6 A3.2 3.2 0 0 1 3.2 -3.6 V-1' : 'M-3.2 -1 V-5.2 A3.2 3.2 0 0 1 3.2 -5.2 V-3.8', fill: 'none', stroke: ink, 'stroke-width': 1.6, 'stroke-linecap': 'round' }, g);
  el('rect', { x: -5, y: -1, width: 10, height: 7.5, rx: 1.5, fill: ink }, g);
  el('circle', { r: 1.2, cy: 2.6, fill: locked ? BLUE : 'white' }, g);
}

export const scaleLocked = (objs) => objs.length > 0 && objs.every((o) => o.slock);

function toggleScaleLock() {
  const objs = selected();
  if (!objs.length) return;
  const v = !scaleLocked(objs);
  exec(objs.map((o) => ({ k: 'set', id: o.id, p: { slock: v } })));
  toast(v ? 'Proportions locked' : 'Proportions free');
  queueOverlay();
}

// ---- alças do degradê: com um objeto com degradê selecionado, duas bolinhas no desenho (nas
// cores do começo e do fim) ligadas por uma reta. Linear: começo e fim. Radial: centro e borda
// (com a elipse do raio tracejada). Ficam guardadas em frações da caixa do objeto (`gpts`), então
// andam, esticam, giram e espelham junto com ele.

function gradFrame(o) {
  const b = gradBox(o), rot = o.type === 'line' ? 0 : o.rot || 0, c = boxCenter(localBox(o));
  return {
    b, rot,
    world: (u, v) => rotatePoint({ x: b.x + u * b.w, y: b.y + v * b.h }, c, rot),
    local: (p) => rotatePoint(p, c, -rot),
  };
}

// avoid: pontos da tela onde já há alças da moldura (cantos, meios das bordas). A bolinha que
// cair em cima de uma delas aparece um pouco para dentro, ao longo da reta do degradê.
function gradHandles(o, avoid) {
  if (!fillable(o)) return;
  const fl = fillLayers(o);
  if (!fl.grad) return;
  const F = gradFrame(o), [u1, v1, u2, v2] = gradPts(o, fl.grad), k = S.view.k;
  const p1 = toScreen(F.world(u1, v1)), p2 = toScreen(F.world(u2, v2));
  const spots = [...avoid];
  for (let i = 0; i < avoid.length; i++) spots.push({ x: (avoid[i].x + avoid[(i + 1) % avoid.length].x) / 2, y: (avoid[i].y + avoid[(i + 1) % avoid.length].y) / 2 });
  const g = el('g', null, ov.sel);
  if (fl.grad === 'radial') {
    const r = Math.hypot(u2 - u1, v2 - v1);
    const a = { cx: r2(p1.x), cy: r2(p1.y), rx: r2(r * F.b.w * k), ry: r2(r * F.b.h * k), fill: 'none', transform: `rotate(${r2(F.rot)} ${r2(p1.x)} ${r2(p1.y)})`, class: 'nohit' };
    el('ellipse', { ...a, stroke: 'white', 'stroke-width': 2.6, 'stroke-opacity': 0.8 }, g);
    el('ellipse', { ...a, stroke: BLUE, 'stroke-width': 1.2, 'stroke-dasharray': '3 3' }, g);
  }
  const ln = { x1: r2(p1.x), y1: r2(p1.y), x2: r2(p2.x), y2: r2(p2.y), class: 'nohit' };
  el('line', { ...ln, stroke: 'white', 'stroke-width': 3.2, 'stroke-opacity': 0.85 }, g);
  el('line', { ...ln, stroke: BLUE, 'stroke-width': 1.4 }, g);
  const place = (p, q) => {
    if (!spots.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 20)) return p;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d > 60) return { x: p.x + ((q.x - p.x) / d) * 26, y: p.y + ((q.y - p.y) / d) * 26 };
    return { x: p.x + 18, y: p.y - 18 }; // pontas muito perto: de lado
  };
  const dot = (p, name, color, title) => {
    const h = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': name }, g);
    el('title', null, h).textContent = title;
    el('circle', { r: 15, fill: 'transparent' }, h);
    el('circle', { r: 9, fill: 'white', stroke: BLUE, 'stroke-width': 1.5 }, h);
    el('circle', { r: 6, fill: color === 'none' ? 'white' : color, stroke: '#1b1b1b', 'stroke-width': 0.8 }, h);
  };
  const radial = fl.grad === 'radial';
  dot(place(p2, p1), 'g2', fl.c2, radial ? 'Gradient edge: drag to change the size' : 'Gradient end: drag to move');
  dot(place(p1, p2), 'g1', fl.base, radial ? 'Gradient center: drag to move' : 'Gradient start: drag to move');
}

// arrastar uma bolinha do degradê. No linear, o ângulo gruda em 0°, 45°, 90°… quando passa perto
// (com Shift, de 15 em 15°). No radial, o centro leva a borda junto.
function gradAction(which, e) {
  const o0 = selected()[0];
  if (!o0 || !fillable(o0)) return null;
  const kind = fillLayers(o0).grad;
  if (!kind) return null;
  const tx = beginTx([o0.id], () => ['gpts', 'gang']);
  const P0 = gradPts(o0, kind).slice(), s0 = toWorld(e.clientX, e.clientY);
  let last = null;
  return {
    move(ev) {
      const o = S.doc.objects[o0.id];
      if (!o) return;
      const F = gradFrame(o), a = F.local(toWorld(ev.clientX, ev.clientY)), a0 = F.local(s0);
      const du = (a.x - a0.x) / F.b.w, dv = (a.y - a0.y) / F.b.h, P = P0.slice();
      if (which === 'g1') { P[0] += du; P[1] += dv; if (kind === 'radial') { P[2] += du; P[3] += dv; } } else { P[2] += du; P[3] += dv; }
      const p = {};
      if (kind === 'linear') {
        // o ângulo de verdade (em px, no espaço do objeto) e a cola nos ângulos redondos
        const W = F.b.w, H = F.b.h, vx = (P[2] - P[0]) * W, vy = (P[3] - P[1]) * H, len = Math.hypot(vx, vy);
        let ang = (Math.atan2(vy, vx) * 180) / Math.PI;
        const step = ev.shiftKey ? 15 : 45, snap = Math.round(ang / step) * step;
        if (len > 1 && (ev.shiftKey || Math.abs(snap - ang) < 3)) {
          ang = snap;
          const r = (ang * Math.PI) / 180, cx = Math.cos(r) * len, cy = Math.sin(r) * len;
          if (which === 'g1') { P[0] = P[2] - cx / W; P[1] = P[3] - cy / H; } else { P[2] = P[0] + cx / W; P[3] = P[1] + cy / H; }
        }
        p.gang = Math.round(normDeg(ang));
      }
      p.gpts = P.map((v) => Math.round(clamp(v, -50, 50) * 1e4) / 1e4);
      last = p;
      transient([{ k: 'set', id: o.id, p }]);
    },
    up() {
      tx.commit();
      if (last) { Object.assign(S.style, last); store.set('style', S.style); refreshStyles(); }
    },
    cancel() { tx.revert(); },
  };
}

// folga entre a seta e a moldura dela: as alças da moldura têm de ficar fora da área de toque
// (17 px de raio) das alças das pontas e do meio
const framePad = () => 22 / S.view.k;
const LINE_KEYS = ['x1', 'y1', 'x2', 'y2', 'bend', 'thick', 'c1', 'c2'];
const geoKeys = (o) => (o.type === 'line' ? LINE_KEYS : GEO[o.type]);

const boxCorners = (b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];
export const frameCorners = (F) => boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
export const normDeg = (r) => ((((r + 180) % 360) + 360) % 360) - 180;

// enquanto se gira uma seleção solta, a moldura gira junto (ela não tem onde guardar o ângulo)
// (S.ui.liveFrame: ver o estado, lá em cima)

function renderOverlay() {
  overlayQueued = false;
  updateFocusChip();
  updateGeoFields();
  ov.sel.textContent = '';
  pdfSpot = null;
  drawBezierMarks();
  const objs = S.ui.nodeEdit ? [] : selected();
  if (objs.length && objs.every((o) => o.lock)) {
    // travado: só a moldura, sem alças, e o cadeado fechado no canto (tocar destrava)
    const F = objs.length === 1 && objs[0].type !== 'line' ? { c: boxCenter(localBox(objs[0])), w: localBox(objs[0]).w, h: localBox(objs[0]).h, rot: objs[0].rot || 0 } : selFrame(objs);
    const cs = frameCorners(F);
    frame(cs, F.rot, { handles: false });
    const ne = toScreen(cs[1]);
    const g = el('g', { transform: `translate(${r2(ne.x + 16)} ${r2(ne.y - 16)})`, 'data-h': 'unlock' }, ov.sel);
    el('title', null, g).textContent = 'Locked: tap to unlock';
    el('circle', { r: 13, fill: '#e8590c', stroke: 'white', 'stroke-width': 1.5 }, g);
    el('rect', { x: -5, y: -1.5, width: 10, height: 8, rx: 1.5, fill: 'white' }, g);
    el('path', { d: 'M-3.2 -1.5 V-4 A3.2 3.2 0 0 1 3.2 -4 V-1.5', fill: 'none', stroke: 'white', 'stroke-width': 1.8 }, g);
  } else if (objs.length === 1 && !S.ui.editing) {
    const o = objs[0];
    if (o.type === 'line') {
      // Linha/seta: a moldura de sempre (esticar, ampliar, girar), deitada ao longo dela e um
      // pouco afastada, e por cima as alças próprias: as duas pontas (bolinhas azuis) e o meio.
      const F = lineFrame(o, framePad());
      const cs = boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
      // para os lados só há o que esticar se a seta for grossa ou curva
      frame(cs, F.rot, { handles: true, rotate: true, movable: true, noNS: !(o.thick > 0 || o.bend), lock: !!o.slock });
      handle(ov.sel, toScreen(lineCurve(o).apex), 'pm', 0, true); // alça do meio: puxar curva a seta
      handle(ov.sel, toScreen({ x: o.x1, y: o.y1 }), 'p1', 0, 'dot');
      handle(ov.sel, toScreen({ x: o.x2, y: o.y2 }), 'p2', 0, 'dot');
      magnets(o);
      gradHandles(o, [...cs, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }, lineCurve(o).apex].map(toScreen));
    } else {
      frame(corners(o), o.rot || 0, { handles: true, rotate: true, movable: true, lock: !!o.slock });
      gradHandles(o, corners(o).map(toScreen));
    }
  } else if (objs.length > 1) {
    // Vários objetos (ou um grupo): moldura em volta de todos. Um grupo girado mantém a
    // moldura inclinada (ângulo em `grot`); seleção solta volta a ficar reta. Com algum
    // objeto girado dentro, só estica mantendo a proporção (ver resizeAction).
    const F = S.ui.liveFrame || selFrame(objs);
    frame(frameCorners(F), F.rot, { handles: true, rotate: true, movable: true, lock: scaleLocked(objs) });
  }
  placePdfHandle();
  // cursores das outras pessoas
  for (const p of S.peers.values()) {
    if (p.x === undefined) continue;
    if (!p.cg) {
      p.cg = el('g', null, ov.cursors);
      el('path', { d: 'M0 0 L0 17 L4.5 13 L7.5 20 L10.5 18.7 L7.6 12 L13 11.5 Z', fill: p.color, stroke: 'white', 'stroke-width': 1.2 }, p.cg);
      p.cbg = el('rect', { x: 12, y: 16, height: 17, rx: 4, fill: p.color }, p.cg);
      p.ct = el('text', { x: 17, y: 28.5, 'font-size': 11, fill: 'white' }, p.cg);
    }
    if (p.ct.textContent !== p.name) {
      p.ct.textContent = p.name;
      p.cbg.setAttribute('width', p.ct.getComputedTextLength() + 10);
    }
    const s = toScreen(p);
    p.cg.setAttribute('transform', `translate(${r2(s.x)} ${r2(s.y)})`);
  }
}

// ------------------------------------------------------- estilo e criação

// formas fechadas aceitam preenchimento
export const fillable = (o) => o.type === 'text' || o.type === 'tex' || o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

// ---- setas: o que o painel Info escolhe
// sides: 'end' | 'start' | 'both' | 'none'; head: formato da ponta; thick: seta grossa (corpo
// com contorno e preenchimento, largura tw); bend: curvatura (0 reta, 0,3 curva, 1,2 circular);
// hs: tamanho da ponta em relação ao traço (1 = normal)
S.arrow = { sides: 'end', head: 'open', thick: false, tw: 14, bend: 0, hs: 1, ...store.get('arrow', null) };

const arrowProps = () => {
  const A = S.arrow;
  return {
    h1: A.sides === 'start' || A.sides === 'both' ? A.head : 'none',
    h2: A.sides === 'end' || A.sides === 'both' ? A.head : 'none',
    bend: A.bend, thick: A.thick ? A.tw : 0,
    ...(A.hs !== 1 ? { hs: A.hs } : {}),
  };
};

// estilo de um objeto novo; a seta leva as opções do painel Info (a grossa também o preenchimento)
export function lineStyle(tool, type) {
  if (tool === 'polygon' || tool === 'star') return styleFor('rect'); // forma fechada: aceita preenchimento
  if (type === 'rect' && S.rect.rr > 0) return { ...styleFor(type), rr: S.rect.rr };
  if (tool !== 'arrow') return styleFor(type);
  return { ...styleFor(S.arrow.thick ? 'rect' : 'line'), ...arrowProps() };
}

// (S.ui.arrowTx: ver o estado, lá em cima)
export function setArrow(key, val, phase = 'set') {
  S.arrow[key] = val;
  store.set('arrow', S.arrow);
  const all = arrowProps();
  const part = key === 'bend' ? { bend: all.bend } : key === 'hs' ? { hs: S.arrow.hs } : key === 'thick' || key === 'tw' ? { thick: all.thick } : { h1: all.h1, h2: all.h2 };
  const ops = selected().filter((o) => o.type === 'line').map((o) => ({ k: 'set', id: o.id, p: part }));
  if (phase === 'set') {
    if (ops.length) exec(ops);
    return panels.info.refresh();
  }
  if (!S.ui.arrowTx) S.ui.arrowTx = beginTx([...S.sel], () => [key === 'hs' ? 'hs' : 'thick']);
  transient(ops);
  if (phase === 'end') { S.ui.arrowTx.commit(); S.ui.arrowTx = null; panels.info.refresh(); }
}

// ---- retângulo: raio dos cantos (o painel Info mostra a barra)
S.rect = { rr: 0, ...store.get('rect', null) };

// (S.ui.rectTx: ver o estado, lá em cima)
export function setCorner(rr, phase = 'set') {
  S.rect.rr = rr;
  store.set('rect', S.rect);
  const rects = selected().filter((o) => o.type === 'rect');
  const ops = rects.map((o) => ({ k: 'set', id: o.id, p: { rr } }));
  if (phase === 'set') { if (ops.length) exec(ops); return; }
  if (!S.ui.rectTx) S.ui.rectTx = beginTx(rects.map((o) => o.id), () => ['rr']);
  transient(ops);
  if (phase === 'end') { S.ui.rectTx.commit(); S.ui.rectTx = null; }
}

// ---- texto: família da letra, negrito e itálico (o painel Info mostra os botões). Vale para os
// textos selecionados e para os próximos que forem escritos.
S.text = { font: 'sans', bold: false, italic: false, size: 24, ...store.get('text', null) };
// só o que foge do padrão vai para o objeto novo
export const textStyleNew = () => ({ ...(S.text.font !== 'sans' ? { font: S.text.font } : {}), ...(S.text.bold ? { bold: true } : {}), ...(S.text.italic ? { italic: true } : {}) });
export function setTextStyle(key, val) {
  S.text[key] = val;
  store.set('text', S.text);
  const ops = selected().filter((o) => o.type === 'text' && textFont(o)[key === 'font' ? 'family' : key] !== val).map((o) => ({ k: 'set', id: o.id, p: { [key]: val } }));
  if (ops.length) exec(ops);
  panels.info?.refresh();
}

// ---- polígono regular: número de lados (o painel Info mostra a barra)
S.poly = { n: 5, ...store.get('poly', null) };
export const SIDES_MAX = 24; // a barra vai até aqui

// estrela: número de pontas e profundidade (raio de dentro ÷ raio de fora)
S.star = { n: 5, k: 0.5, ...store.get('star', null) };
const starMode = () => infoKind() === 'star';

let polyTx = null, polyBase0 = null;
// what: 'n' = lados/pontas, 'k' = profundidade da estrela
export function setSides(n, phase = 'set', what = 'n') {
  const st = starMode();
  if (st) { S.star[what] = n; store.set('star', S.star); } else { S.poly.n = n; store.set('poly', S.poly); }
  const polys = selected().filter(st ? isStar : isPoly);
  // durante o arraste, cada valor sai do polígono como estava no começo (sem acumular arredondamentos)
  if (phase !== 'set' && !polyBase0) polyBase0 = new Map(polys.map((o) => [o.id, clone(o)]));
  const from = (o) => (polyBase0?.get(o.id)) || o;
  const patch = (o) => (what === 'k' ? sidesPatch(o, o.sides, n) : sidesPatch(o, n));
  const ops = polys.filter((o) => (what === 'k' ? o.star !== n : o.sides !== n)).map((o) => ({ k: 'set', id: o.id, p: patch(from(o)) }));
  if (phase === 'set') { if (ops.length) exec(ops); return; }
  if (!polyTx) polyTx = beginTx(polys.map((o) => o.id), () => ['sides', 'star', 'nodes', 'x', 'y', 'w', 'h']);
  transient(ops);
  if (phase === 'end') endSidesDrag();
}
export function endSidesDrag() {
  if (polyTx) polyTx.commit();
  polyTx = null; polyBase0 = null;
}

// botão "Convert to shape" do painel Info
export function convertSelection() {
  const list = selected().filter(convertible);
  if (!list.length) return;
  if (!exec(list.flatMap(curveOps))) return;
  if (list.length === 1) return enterNodeEdit(list[0].id);
  select(list.map((o) => o.id));
  toast(`${list.length} shapes are now editable curves: double-tap one to edit its points`);
}

// ---- texto -> formas: cada letra vira contorno (curva de Bézier), com o mesmo desenho do PDF
// (as mesmas fontes e larguras). O texto todo vira uma curva só (com os furos das letras), para o
// degradê atravessar as letras como antes; texto longo demais para uma curva vira várias,
// agrupadas. O estilo vai junto: preenchimento, degradê, padrão e contorno das letras.
let opentypeLib = null;
const glyphFonts = new Map();
function loadOpentype() {
  return (opentypeLib ||= new Promise((ok, fail) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/opentype/opentype.min.js';
    sc.onload = () => ok(window.opentype);
    sc.onerror = () => { opentypeLib = null; fail(new Error('opentype.js')); };
    document.head.appendChild(sc);
  }));
}
async function glyphFont(file) {
  if (!glyphFonts.has(file)) {
    glyphFonts.set(file, (async () => {
      const [ot, b] = await Promise.all([loadOpentype(), loadFont(file + '.otf')]);
      return b ? ot.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) : null;
    })());
  }
  return glyphFonts.get(file);
}

const MAX_NODES = 1900; // uma curva guarda no máximo 2000 nós

// os contornos de um caminho do opentype.js (M, L, C, Q, Z) como listas de nós [x, y, entra, sai]
function glyphRings(cmds) {
  const rings = [];
  let pts = null, segs = null;
  const close = () => {
    if (!pts || pts.length < 2) { pts = null; return; }
    const a = pts[0], z = pts[pts.length - 1];
    if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-3) pts.pop(); // a última volta ao começo
    else segs.push([z[0], z[1], a[0], a[1]]); // fecha com uma reta
    const n = pts.length;
    if (n >= 2) {
      const nodes = [];
      for (let k = 0; k < n; k++) {
        const ein = segs[(k - 1 + n) % n], out = segs[k];
        nodes.push(pts[k][0], pts[k][1], ein[2], ein[3], out[0], out[1]);
      }
      rings.push(nodes);
    }
    pts = null;
  };
  for (const c of cmds) {
    if (c.type === 'M') { close(); pts = [[c.x, c.y]]; segs = []; continue; }
    if (!pts) continue;
    const p = pts[pts.length - 1];
    if (c.type === 'L') segs.push([p[0], p[1], c.x, c.y]);
    else if (c.type === 'C') segs.push([c.x1, c.y1, c.x2, c.y2]);
    else if (c.type === 'Q') segs.push([p[0] + (2 / 3) * (c.x1 - p[0]), p[1] + (2 / 3) * (c.y1 - p[1]), c.x + (2 / 3) * (c.x1 - c.x), c.y + (2 / 3) * (c.y1 - c.y)]);
    else if (c.type === 'Z') { close(); continue; }
    if (c.type !== 'Z') pts.push([c.x, c.y]);
  }
  close();
  return rings;
}

// as formas de um texto: ops para trocar o texto por elas (null: nada para desenhar)
// perLetter: uma forma por letra, todas num grupo (o do texto, se ele já estava num)
async function textShapeOps(o, perLetter = false) {
  // as letras, no espaço do texto antes da rotação; uma lista de contornos por letra (numa
  // fórmula, por peça do desenho do MathJax, com a cor própria dela, se tiver)
  const letters = [];
  if (o.type === 'tex') {
    for (const pc of formulaPieces(o)) {
      const cmds = pc.segs.map((g) => (g[0] === 'C' ? { type: 'C', x1: g[1], y1: g[2], x2: g[3], y2: g[4], x: g[5], y: g[6] } : g[0] === 'Z' ? { type: 'Z' } : { type: g[0], x: g[1], y: g[2] }));
      const rings = glyphRings(cmds);
      if (rings.length) letters.push({ rings, color: pc.color });
    }
  }
  const lines = o.type === 'tex' ? [] : textGlyphs(o);
  for (let i = 0; i < lines.length; i++) {
    let x = o.x;
    const y = o.y + o.size * (0.92 + LINE_HEIGHT * i);
    for (const { file, ch } of lines[i]) {
      const f = await glyphFont(file);
      if (!f) continue;
      const g = f.charToGlyph(ch);
      const rings = glyphRings(g.getPath(x, y, o.size).commands);
      if (rings.length) letters.push({ rings, color: null });
      x += ((g.advanceWidth || 0) * o.size) / f.unitsPerEm;
    }
  }
  if (!letters.length) return null;
  // pedaços de até MAX_NODES nós
  const pieces = [];
  let cur = null;
  const tp = textPaint(o);
  for (const { rings, color } of letters) {
    const n = rings.reduce((a, r) => a + r.length / 6, 0);
    // na cor de sempre, peças de cores diferentes (\color) não se juntam
    const c = tp.legacy ? color || tp.color : null;
    if (!cur || perLetter || cur.color !== c || (cur.n + n > MAX_NODES && cur.n > 0) || cur.rings.length + rings.length > 1990) pieces.push((cur = { rings: [], n: 0, color: c }));
    cur.rings.push(...rings);
    cur.n += n;
  }
  // o estilo: o que pinta a letra passa a pintar a forma
  const fl = fillLayers(o), rot = o.rot || 0, ct = boxCenter(localBox(o));
  const keep = pick(o, ['layer', 'z', 'group', 'grot', 'slock', 'op', 'so', 'dash', 'dl', 'dg', 'cmp', 'bop', 'boff']);
  const paint = tp.legacy
    ? { stroke: 'none', fill: tp.color, sw: DEFAULTS_SW }
    : {
      fill: o.fill, ...pick(o, ['grad', 'fill2', 'gang', 'hatch', 'hgap', 'hcol', 'hw']),
      stroke: tp.outline ? o.stroke : 'none', sw: tp.outline ? Math.max(0.1, r2(tp.ow * o.size)) : DEFAULTS_SW,
    };
  // degradê: as pontas, em px no espaço do texto (para ficar no mesmo lugar em cada pedaço)
  let gAbs = null;
  if (!tp.legacy && fl.grad) {
    const B = gradBox(o), P = gradPts(o, fl.grad);
    gAbs = { kind: fl.grad, B, p1: { x: B.x + P[0] * B.w, y: B.y + P[1] * B.h }, p2: { x: B.x + P[2] * B.w, y: B.y + P[3] * B.h }, r: Math.hypot(P[2] - P[0], P[3] - P[1]) };
  }
  const R = (v) => rotatePoint(v, { x: 0, y: 0 }, rot);
  const group = pieces.length > 1 ? o.group || uid() : o.group;
  const ops = [{ k: 'del', id: o.id }];
  pieces.forEach((pc, i) => {
    const T = pc.rings.flat();
    const parts = pc.rings.map((r) => r.length / 6);
    const b0 = bezBox(T, true, parts.length > 1 ? parts : undefined), c0 = boxCenter(b0);
    // mesma rotação, em torno do meio do pedaço: desloca para cair no mesmo lugar
    const q = R({ x: ct.x - c0.x, y: ct.y - c0.y }), d = { x: ct.x - c0.x - q.x, y: ct.y - c0.y - q.y };
    const nodes = T.map((v, j) => r2(v + (j % 2 ? d.y : d.x)));
    const b = bezBox(nodes, true, parts.length > 1 ? parts : undefined);
    const n = {
      ...keep, ...paint, ...(tp.legacy ? { fill: pc.color } : {}), id: i === 0 ? o.id : uid(), type: 'bezier', closed: true, nodes,
      x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h), rot,
      ...(parts.length > 1 ? { parts } : {}), ...(group ? { group } : {}),
    };
    if (i > 0) n.z = o.z + i * 1e-6;
    if (gAbs) {
      const L = (p) => ({ x: p.x + d.x, y: p.y + d.y }), u = (p) => [(p.x - b.x) / Math.max(b.w, 1), (p.y - b.y) / Math.max(b.h, 1)];
      const [u1, v1] = u(L(gAbs.p1));
      if (gAbs.kind === 'linear') n.gpts = [u1, v1, ...u(L(gAbs.p2))].map((v) => +v.toFixed(4));
      else {
        // radial: o mesmo centro; o raio, na média das duas direções (a caixa muda de proporção)
        const rr = gAbs.r * Math.sqrt((gAbs.B.w * gAbs.B.h) / (Math.max(b.w, 1) * Math.max(b.h, 1)));
        n.gpts = [u1, v1, u1 + rr, v1].map((v) => +v.toFixed(4));
      }
      if (n.gpts.some((v) => Math.abs(v) > 50)) delete n.gpts;
    }
    ops.push({ k: 'add', o: n });
  });
  return ops;
}
const DEFAULTS_SW = 4;

export async function textToShapes(perLetter = false) {
  const list = selected().filter(isTexty);
  if (!list.length) return;
  let ops = [];
  try {
    for (const o of list) { const r = await textShapeOps(o, perLetter); if (r) ops = ops.concat(r); }
  } catch (err) {
    console.error(err);
    return toast('Could not read the font outlines');
  }
  if (!ops.length) return toast('Nothing to convert: the text has no visible letters');
  if (!exec(ops)) return;
  select(ops.filter((op) => op.k === 'add').map((op) => op.o.id));
  toast(perLetter ? 'Each letter or symbol is now a shape, all in one group' : 'Now it is a shape: double-tap to edit the points');
}

// O painel Info é de contexto. O que ele mostra:
//   'draw'   pondo os pontos de uma curva/polilinha/polígono: terminar, fechar, tirar o último
//   'nodes'  editando os pontos de uma curva: acrescentar, remover, canto ↔ suave, abrir ↔ fechar
//   'points' uma curva ou um traço de caneta selecionado: o botão para editar os pontos
//   'arrow'  ferramenta de seta, ou uma linha/seta selecionada: as opções da seta
//   'rect'   ferramenta de retângulo, ou um retângulo selecionado: o raio dos cantos
//   'star'   ferramenta de estrela, ou uma estrela selecionada: as pontas e a profundidade delas
//   'poly'   ferramenta de polígono, ou um polígono regular selecionado: o número de lados
//   'shape'  uma elipse selecionada: o botão de converter em forma editável
// ('rect', 'poly' e 'shape' têm o botão de converter em forma, quando há o que converter)
export function infoKind() {
  if (S.ui.bez) return 'draw';
  if (S.ui.nodeEdit) return 'nodes';
  const sel = selected();
  // um grupo selecionado não é uma seta: as opções só aparecem para linhas/setas soltas
  // (ou uma única linha escolhida sozinha, mesmo que faça parte de um grupo)
  const loose = sel.length === 1 || !sel.some((o) => o.group);
  // só com o objeto já criado (selecionado): escolher a ferramenta não abre o Info
  if (loose && sel.some((o) => o.type === 'line')) return 'arrow';
  if (loose && sel.some(isStar)) return 'star';
  if (loose && sel.some(isPoly)) return 'poly';
  if (sel.length === 1 && hasPoints(sel[0])) return 'points';
  // texto novo: a letra aparece enquanto se digita (a caixa já aberta), não ao escolher a ferramenta
  if ((S.tool === 'text' && S.ui.editing) || (loose && sel.length && sel.every((o) => o.type === 'text'))) return 'text';
  if (loose && sel.length && sel.every((o) => o.type === 'tex')) return 'tex';
  if (loose && sel.length && sel.every((o) => o.type === 'image')) return 'image';
  if (loose && sel.some((o) => o.type === 'rect')) return 'rect';
  if (loose && sel.some(convertible)) return 'shape';
  return null;
}

// com algo selecionado, o painel Info começa pela posição e o tamanho (e, com várias peças,
// alinhar/distribuir); o desenho dessa parte depende de ser uma linha e de quantas peças são
function geoKey() {
  const objs = !S.ui.bez && !S.ui.nodeEdit ? selected() : [];
  if (!objs.length) return '';
  return (objs.every((o) => o.lock) ? 'K' : '') + (objs.length === 1 && objs[0].type === 'line' ? 'L' : 'B') + Math.min(selUnits().length, 3);
}

let infoShown = null; // o que o painel está mostrando agora
let infoSel = ''; // a seleção para a qual o Info já procurou lugar
export function showInfo(refresh = true) {
  if (!panels.info) return;
  const kind = infoKind(), geo = geoKey(), on = kind !== null || geo !== '';
  const key = kind + '/' + geo;
  const toggled = panels.info.setShown(on) || key !== infoShown;
  infoShown = key;
  if (toggled || (on && refresh)) { panels.info.refresh(); panels.info.clampToView(); }
  if (!on) panelBack(panels.info);
  // o Info abriu, ou a seleção mudou: Info, Shapes e Result saem de cima do que está selecionado
  const sk = [...S.sel].sort().join();
  if (sk !== infoSel || (on && toggled)) { infoSel = sk; keepAllAway(); }
}

// ---- Info, Shapes e Result não ficam por cima do que está selecionado
// Flutuando, o painel vai para o lugar livre mais perto de onde a pessoa o deixou (P.user); esse
// desvio não é guardado e some quando a seleção acaba (ou o Info fecha). Na aleta, a gaveta
// escorrega ao longo da borda.
const awayPanels = () => [panels.info, panels.shapes, panels.result].filter(Boolean);
function keepAllAway(drag = null) { for (const P of awayPanels()) keepAway(P, drag); }
// liga um painel a esse comportamento: o lugar guardado é sempre o da pessoa, não o do desvio
export function awayHooks(P) {
  const persist = P.persist.bind(P), reset = P.reset.bind(P), moved = P.onMoved;
  P.persist = () => {
    if (!P.user || P.dock) return persist();
    const { x, y } = P;
    Object.assign(P, P.user);
    persist();
    Object.assign(P, { x, y });
  };
  P.onMoved = () => { if (P.user) { P.user = null; P.save(); } moved?.(); }; // arrastou: o lugar novo é dele
  P.reset = () => { P.user = null; P.slide = null; reset(); };
  P.onDrawer = () => keepAway(P);
}
function selScreenBox() {
  const objs = selected();
  if (!objs.length) return null;
  let b = null;
  for (const o of objs) b = unionBox(b, aabb(o));
  const p = toScreen(b), pad = 34; // moldura, alças e o cadeado
  return { x: p.x - pad, y: p.y - pad, w: b.w * S.view.k + 2 * pad, h: b.h * S.view.k + 2 * pad };
}
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
// onde estão as outras paletas e painéis (para não trocar um tapa-vista por outro)
function otherRects(P) {
  const out = [];
  for (const m of [...S.ui.strips, ...Object.values(panels)]) {
    if (m === P || !m?.g || m.g.style.display === 'none' || m.shown === false) continue;
    const r = m.g.getBoundingClientRect();
    if (r.width && r.height) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }
  return out;
}
// drag = {x, y}: o ponteiro de um arrasto em andamento (objeto, ponto, alça...). Aí o painel também
// foge do ponteiro, e só se mexe se estiver no caminho (não volta para o lugar dele no meio do gesto).
const DRAG_R = 70; // raio em volta do ponteiro que o painel deixa livre durante o arrasto
function keepAway(P, drag = null) {
  if (!P?.shown) return;
  let box = selScreenBox();
  if (drag) {
    const pb = { x: drag.x - DRAG_R, y: drag.y - DRAG_R, w: 2 * DRAG_R, h: 2 * DRAG_R };
    if (box && Math.hypot(box.w, box.h) < 2.5 * Math.max(window.innerWidth, window.innerHeight)) {
      const x = Math.min(box.x, pb.x), y = Math.min(box.y, pb.y);
      box = { x, y, w: Math.max(box.x + box.w, pb.x + pb.w) - x, h: Math.max(box.y + box.h, pb.y + pb.h) - y };
    } else box = pb;
  }
  if (!box) { if (!drag) panelBack(P); return; } // nada selecionado: volta para o lugar dele
  // no arrasto ele pula com folga, para não ficar sendo empurrado a cada passo do ponteiro
  const W = window.innerWidth, H = window.innerHeight, gap = drag ? 60 : 10;
  const others = otherRects(P);
  // no arrasto, o lugar novo fica com folga em volta (hit continua sendo o que conta como "no caminho")
  const hit = box;
  if (drag) box = { x: box.x - gap, y: box.y - gap, w: box.w + 2 * gap, h: box.h + 2 * gap };
  const cost = (r, x0, y0) => overlap(r, box) * 100 + others.reduce((n, o) => n + overlap(r, o), 0) * 4 + Math.hypot(r.x - x0, r.y - y0);
  if (P.dock) {
    const d = P.dock;
    if (!d.o) return;
    const [fw, fh] = P.fullSize(), along = d.s === 'l' || d.s === 'r';
    const len = along ? fh : fw, max = Math.max(0, (along ? H : W) - len);
    const lo = along ? box.y : box.x, hi = lo + (along ? box.h : box.w);
    const rect = (q) => along ? { x: d.s === 'l' ? 0 : W - fw, y: q, w: fw, h: fh } : { x: q, y: d.s === 't' ? 0 : H - fh, w: fw, h: fh };
    const p0 = clamp(drag ? P.slide ?? d.p : d.p, 0, max);
    if (drag && !overlap(rect(p0), hit)) return; // não está no caminho: fica onde está
    let best = p0, bc = Infinity;
    for (const q of [p0, lo - len - gap, hi + gap, 0, max].map((v) => clamp(v, 0, max))) {
      const r = rect(q), c = along ? cost(r, r.x, p0) : cost(r, p0, r.y);
      if (c < bc) { bc = c; best = q; }
    }
    if (overlap(rect(best), box) < overlap(rect(p0), box)) P.slide = best;
    else if (!drag) P.slide = null;
    P.place();
    return;
  }
  const u = P.user || { x: P.x, y: P.y };
  const w = P.width, h = P.t > 0.5 ? P.height + 32 : 25;
  const fit = (x, y) => ({ x: clamp(x, 0, Math.max(0, W - w)), y: clamp(y, 0, Math.max(0, H - h)), w, h });
  if (drag && !overlap(fit(P.x, P.y), hit)) return; // não está no caminho: fica onde está
  const ref = drag ? { x: P.x, y: P.y } : u; // no arrasto, o menor pulo a partir de onde ele está
  const cands = [
    fit(ref.x, ref.y),
    fit(box.x - w - gap, ref.y), fit(box.x + box.w + gap, ref.y), fit(ref.x, box.y - h - gap), fit(ref.x, box.y + box.h + gap),
    fit(box.x - w - gap, box.y), fit(box.x + box.w + gap, box.y),
    fit(8, 8), fit(W - w - 8, 8), fit(8, H - h - 8), fit(W - w - 8, H - h - 8),
  ];
  // e uma grade pela tela toda, para achar o vão livre entre a seleção e as outras paletas
  for (let y = 8; y < H - h; y += 32) for (let x = 8; x < W - w; x += 32) cands.push(fit(x, y));
  let best = cands[0];
  if (overlap(best, box) > 0) {
    let bc = Infinity;
    for (const r of cands) { const c = cost(r, ref.x, ref.y); if (c < bc) { bc = c; best = r; } }
    if (overlap(best, box) >= overlap(cands[0], box)) best = cands[0]; // não tem lugar melhor: fica
  }
  if (best === cands[0]) { if (!drag) panelBack(P); return; }
  P.user = u;
  P.x = best.x;
  P.y = best.y;
  P.place();
}
// o painel volta para onde a pessoa o deixou
function panelBack(P) {
  if (!P) return;
  P.slide = null;
  if (P.dock) { P.place(); return; }
  if (!P.user) return;
  P.x = P.user.x;
  P.y = P.user.y;
  P.user = null;
  P.clampToView();
}

export function styleFor(type) {
  let { stroke, fill, sw, dash, op } = S.style;
  if (type === 'rect' || type === 'ellipse') {
    // preenchimento: fundo (cor lisa ou degradê) e, por cima, o padrão com a cor dele
    const st = S.style, pat = st.hatch !== 'solid' && st.hcol !== 'none';
    if (stroke === 'none' && fill === 'none' && !pat) stroke = '#1e1e1e';
    const out = { stroke, fill, sw, dash, op, ...dashGaps(st), ...opGaps(st, true) };
    if (fill !== 'none' && st.grad !== 'none') Object.assign(out, { grad: st.grad, fill2: st.fill2, gang: st.gang, ...(st.gpts?.length === 4 ? { gpts: st.gpts } : {}) });
    if (pat) Object.assign(out, { hatch: st.hatch, hgap: st.hgap, hcol: st.hcol, ...(st.hw > 0 ? { hw: st.hw } : {}) });
    return out;
  } else {
    if (stroke === 'none') stroke = '#1e1e1e';
    fill = 'none';
  }
  return { stroke, fill, sw, dash, op, ...dashGaps(S.style), ...opGaps(S.style, false) };
}
// opacidades separadas do estilo: só as que fogem de 100% (o fundo e o padrão, só com preenchimento)
const opGaps = (s, filled) => {
  const out = {};
  for (const k of filled ? ['so', 'fa', 'pa'] : ['so']) if (s[k] !== undefined && s[k] < 1) out[k] = s[k];
  return out;
};
// as opacidades que o objeto mostra, separadas: o `op` (formato antigo, o objeto inteiro) multiplicado
const opacities = (o) => {
  const op = o.op ?? 1, r = (v) => Math.round(v * 1000) / 1000;
  return { so: r((o.so ?? 1) * op), fa: r((o.fa ?? 1) * op), pa: r((o.pa ?? 1) * op) };
};
// a opacidade com que um rascunho (traço sendo desenhado) aparece
const draftOp = (st) => (st.op ?? 1) * (st.so ?? 1);
// espaçamento do tracejado: só vai para o objeto quando foge do desenho do tipo de linha
const dashGaps = (s) => ({ ...(s.dl && s.dl !== 1 ? { dl: s.dl } : {}), ...(s.dg && s.dg !== 1 ? { dg: s.dg } : {}) });


function stylePatch(o, key, val) {
  // opacidade do traço, do fundo ou do padrão. Objeto com o `op` antigo (um número só, do objeto
  // inteiro): ele passa para as três, que guardam o que se via, e o `op` volta a 100%
  if (key === 'so' || key === 'fa' || key === 'pa') {
    if (o.type === 'image') return key === 'so' ? { fo: val } : null; // na imagem o traço é a moldura
    if (key !== 'so' && !fillable(o)) return null;
    const p = o.op < 1 ? { op: 1, ...opacities(o) } : {};
    p[key] = val;
    return p;
  }
  // imagem: só a moldura (cor, espessura, tipo de linha, opacidade dela) e a opacidade
  if (o.type === 'image') return FILL_KEYS.has(key) ? null : { [key]: val };
  if (key === 'fo') return null;
  if (key === 'sw') return isTexty(o) ? textOutline(o, val) : { sw: val };
  if (FILL_KEYS.has(key)) {
    if (!fillable(o)) return null;
    const p = {};
    // formato antigo (hachura na cor do preenchimento, sem fundo): passa para o de duas camadas,
    // com o mesmo desenho, antes de mudar uma das cores ou o tipo
    if (key !== 'hgap' && key !== 'gang' && key !== 'hw' && o.hatch && o.hatch !== 'solid' && !o.hcol) { p.hcol = o.fill; p.fill = 'none'; }
    p[key] = val;
    if (key === 'hatch' && val !== 'solid' && !(p.hcol || o.hcol)) p.hcol = S.style.hcol === 'none' ? '#1e1e1e' : S.style.hcol;
    if (key === 'grad' && val !== 'none' && !o.fill2) p.fill2 = S.style.fill2;
    // trocar o tipo do degradê volta as pontas para o automático (no linear são começo e fim; no radial, centro e borda)
    if (key === 'grad' && o.gpts?.length && val !== (o.grad || 'none')) p.gpts = [];
    // não deixa o objeto ficar invisível (sem traço, sem fundo e sem padrão)
    const fl = fillLayers({ ...o, ...p });
    // texto só com padrão (sem fundo): as letras ganham contorno, senão ficariam só riscadas
    if (isTexty(o) && !(o.ow > 0) && fl.base === 'none' && fl.pat && o.stroke !== 'none') p.ow = textOutline(o, S.style.sw).ow;
    return o.stroke === 'none' && fl.base === 'none' && !fl.pat ? null : p;
  }
  if (key === 'stroke' && val === 'none') { if (!fillable(o)) return null; const fl = fillLayers(o); return fl.base !== 'none' || fl.pat ? { stroke: val } : null; }
  // texto com preenchimento: o traço é o contorno das letras; escolher uma cor sem ter contorno o liga
  if (key === 'stroke' && isTexty(o) && !(o.ow > 0)) { const fl = fillLayers(o); if (fl.base !== 'none' || fl.pat) return { stroke: val, ...textOutline(o, S.style.sw) }; }
  return { [key]: val };
}

// Espessura num texto = contorno das letras (`ow`, guardado em fração do tamanho da letra). Texto
// no formato de sempre (letra inteira na cor do traço): o miolo passa a ser essa mesma cor, para
// ele não ficar vazado.
export function textOutline(o, px) {
  const p = { ow: Math.min(0.5, Math.max(0, Math.round((px / o.size) * 10000) / 10000)) };
  if (textPaint(o).legacy) p.fill = o.stroke === 'none' ? '#1e1e1e' : o.stroke;
  return p;
}

const FILL_KEYS = new Set(['fill', 'grad', 'fill2', 'gang', 'hatch', 'hcol', 'hgap', 'hw']);

let styleTx = null;
// o que os botões de estilo mudam: a seleção; sem seleção, na aba de um objeto isolado, o próprio
// objeto (na aba das formas, a forma combinada que está aberta)
export function styleTargets() {
  if (S.sel.size || !focus || focus.missing) return selected();
  const o = S.doc.objects[focus.shape ? curLevel() : focus.id];
  return o && usable(layerOf(o.layer)) ? [o] : [];
}
// phase: 'set' (clique), 'drag' (arrastando a barra), 'end'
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
  if (!styleTx) styleTx = beginTx(targets.map((o) => o.id), (o) => [...(isTexty(o) ? ['ow', 'fill', 'hgap', 'gang', 'dl', 'dg'] : fillable(o) ? ['sw', 'hgap', 'gang', 'dl', 'dg'] : o.type === 'image' ? ['sw', 'dl', 'dg', 'fo'] : ['sw', 'dl', 'dg']), 'op', 'so', 'fa', 'pa', 'hw']);
  transient(ops);
  if (phase === 'end') endStyleDrag();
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
  if (exec([...S.sel].map((id) => ({ k: 'del', id })))) select([]);
}

export function addCopies(objs, dx, dy, pool = S.doc) { // pool: de onde vêm as formas guardadas nas combinadas (colar de outro desenho)
  if (!objs.length || !activeLayerOK()) return;
  const pre = imgOps(objs); // cópias de outro desenho (colar depois de abrir outro): a imagem vem junto
  const newGroup = new Map(); // a cópia de um grupo é um grupo novo
  const slot = focus && focusSlots(objs.length); // na aba de isolamento as cópias entram no grupo aberto
  const group = slot && newProps().group;
  const list = objs.slice().sort((a, b) => a.z - b.z).map((src, i) => {
    const o = clone(src);
    o.id = uid();
    delete o.lock; // a cópia de um objeto travado nasce livre
    if (slot) Object.assign(o, { layer: slot.layer, z: slot.zs[i], group });
    else {
      o.z = nextZ();
      if (o.group) {
        if (!newGroup.has(o.group)) newGroup.set(o.group, uid());
        o.group = newGroup.get(o.group);
      }
      if (!layerOf(o.layer) || layerOf(o.layer).locked || !layerOf(o.layer).visible) o.layer = S.layer;
    }
    if (focus?.shape) Object.assign(o, { cmp: curLevel(), group: '', layer: memberSlot().layer, z: memberSlot().z + i });
    Object.assign(o, movePatch(o.type, o, dx, dy));
    return o;
  });
  linkCopies(objs.slice().sort((a, b) => a.z - b.z), list);
  // uma forma combinada leva junto as formas guardadas nela (cópias, com ids novos)
  const extra = [];
  const copyMembers = (srcId, newId) => {
    for (const m of membersOf(pool, srcId)) {
      const c = clone(m);
      c.id = uid(); c.cmp = newId;
      Object.assign(c, movePatch(c.type, c, dx, dy));
      extra.push(c);
      if (isLive(m)) copyMembers(m.id, c.id);
    }
  };
  objs.slice().sort((a, b) => a.z - b.z).forEach((src, i) => {
    if (!isLive(src)) return;
    if (membersOf(pool, src.id).length) copyMembers(src.id, list[i].id);
    else list[i].live = false; // o original já foi apagado: a cópia fica como curva comum
  });
  if (extra.length) {
    const fmap = new Map(list.map((o) => [o.id, o]));
    for (const c of extra) { const R = fmap.get(c.cmp); if (R) c.layer = R.layer; }
    if (!exec([...pre, ...[...list, ...extra].map((o) => ({ k: 'add', o }))])) return;
  } else addNew(list, pre);
  select(list.map((o) => o.id));
}

// Agrupar: todos recebem o mesmo `group`. O grupo passa a ocupar um lugar só na pilha:
// vai inteiro para o nível e a altura do membro mais de cima, mantendo a ordem interna.
export function groupSelection() {
  if (focus) return toast('Everything in this tab already belongs to the open object; group in the whole drawing');
  const objs = selected();
  if (objs.length < 2) return toast('Select two or more objects to group');
  const have = new Set(objs.map((o) => o.group || ''));
  if (have.size === 1 && !have.has('')) return toast('These objects are already a group');
  const li = (o) => layerIndex(S.doc, o.layer);
  const sorted = objs.slice().sort((a, b) => li(a) - li(b) || a.z - b.z || (a.id < b.id ? -1 : 1));
  const topObj = sorted[sorted.length - 1], n = sorted.length;
  const mine = new Set(sorted.map((o) => o.id));
  // os membros se espremem logo abaixo do de cima, sem passar por baixo de mais ninguém
  let below = -Infinity;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (o.layer === topObj.layer && !mine.has(id) && o.z < topObj.z && o.z > below) below = o.z;
  }
  if (below === -Infinity) below = topObj.z - n;
  const step = (topObj.z - below) / n, group = uid();
  exec(sorted.map((o, i) => ({ k: 'set', id: o.id, p: { group, grot: 0, layer: topObj.layer, z: topObj.z - (n - 1 - i) * step } })));
  select(sorted.map((o) => o.id), false);
  toast(`${n} objects grouped`);
}

export function ungroupSelection() {
  if (focus) return toast('To ungroup, use the whole drawing');
  const ops = selected().filter((o) => o.group).map((o) => ({ k: 'set', id: o.id, p: { group: '', grot: 0 } }));
  if (!ops.length) return toast('No group in the selection');
  exec(ops);
  queueOverlay();
  toast('Ungrouped');
}

// Espelhar a seleção (axis 'x' = horizontal, 'y' = vertical). A reta do espelho passa pelo
// centro da moldura que aparece na tela e segue os eixos dela: num grupo girado (grot) ou num
// objeto girado, o espelho é no referencial da própria moldura, que fica onde está.
export function flipSelection(axis) {
  if (S.ui.nodeEdit) leaveNodeEdit();
  const objs = selected();
  if (!objs.length) return toast('Select something to flip');
  if (objs.every(isTexty) && objs.length === 1) return toast('Text and formulas are not mirrored');
  let c, g;
  if (objs.length === 1 && objs[0].type === 'line') { const F = lineFrame(objs[0]); c = F.c; g = F.rot; }
  else if (objs.length === 1) { c = boxCenter(localBox(objs[0])); g = objs[0].rot || 0; }
  else { const F = selFrame(objs); c = F.c; g = F.rot; }
  const ops = objs.map((o) => ({ k: 'set', id: o.id, p: flipPatch(o, axis, c, g) }));
  // as formas guardadas numa forma combinada espelham junto (pela mesma reta)
  const walk = (rid) => { for (const m of membersOf(S.doc, rid)) { ops.push({ k: 'set', id: m.id, p: flipPatch(m, axis, c, g) }); if (isLive(m)) walk(m.id); } };
  for (const o of objs) if (isLive(o)) walk(o.id);
  exec(ops);
  queueOverlay();
}

// Unir, cruzar ou subtrair as formas da seleção ('unite' | 'intersect' | 'subtract'). O resultado
// é uma curva fechada (com furos e pedaços soltos, se houver) que fica no lugar da de cima, com
// a cor e o traço da de trás; as formas usadas saem. Tudo num passo só do desfazer.
let combining = false;
export async function combineSelection(kind) {
  if (combining) return;
  if (S.ui.nodeEdit) leaveNodeEdit();
  // o que não tem "dentro" (texto, traço de caneta, linha, curva aberta) fica de fora e continua como está
  const all = selected(), first = all.filter(canCombine), left = all.length - first.length;
  if (first.length < 2) return toast(left ? 'Select two or more shapes (rectangles, ellipses, closed curves or thick arrows); text, pen strokes, lines and open curves cannot be combined' : 'Select two or more shapes');
  let P;
  combining = true;
  try { P = await loadPaper(); } catch { return toast('Could not load the shape tools'); } finally { combining = false; }
  // enquanto carregava, alguém pode ter mexido: usa o estado de agora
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
    ...pick(back, ['stroke', 'fill', 'sw', 'dash', 'dl', 'dg', 'op', 'so', 'fa', 'pa', 'hatch', 'hgap', 'hcol', 'hw', 'grad', 'fill2', 'gang', 'gpts']),
    ...nodesPatch(r.nodes, true, parts),
  };
  if (back.type === 'line' && o.fill === 'none') o.fill = back.stroke; // seta grossa sem cor de dentro
  // continua no grupo só se todas as formas eram do mesmo grupo
  if (top.group && sorted.every((s) => s.group === top.group)) { o.group = top.group; o.grot = current(top, 'grot'); o.slock = current(top, 'slock'); }
  // As formas usadas não somem: ficam guardadas no resultado (escondidas), cada uma com a sua
  // operação, para serem editadas depois na aba das formas. A de trás é a base.
  o.live = true;
  // Na aba das formas, a combinação nova fica DENTRO da forma aberta (um nível a mais na árvore),
  // no lugar das formas que ela juntou e com a operação da de trás; senão ela iria parar fora e
  // a aba ficaria vazia.
  if (focus?.shape) Object.assign(o, { cmp: curLevel(), bop: back.bop || 'unite', boff: false, group: '' });
  const n = sorted.length;
  const ops = [{ k: 'add', o }, ...sorted.map((s, i) => ({ k: 'set', id: s.id, p: { cmp: o.id, bop: kind, layer: top.layer, z: top.z - (n - i) * 1e-3, group: '', grot: 0, boff: false } }))];
  if (!exec(ops)) return;
  select([o.id]);
  toast((kind === 'unite' ? 'Shapes united' : kind === 'intersect' ? 'Kept only where the shapes overlap' : 'Front shapes cut out of the back one') + note);
}

// (S.ui.clipboard: ver o estado, lá em cima)
export const duplicate = () => addCopies(selected(), 20 / S.view.k, 20 / S.view.k);

export function reorder(front) {
  const objs = selected().sort((a, b) => a.z - b.z);
  if (!objs.length) return;
  if (focus) {
    // na aba de isolamento a ordem muda só dentro do grupo aberto
    const slot = focusSlots(objs.length, front, new Set(objs.map((o) => o.id)));
    if (slot) exec(objs.map((o, i) => ({ k: 'set', id: o.id, p: { z: slot.zs[i] } })));
    return;
  }
  let zmin = Infinity;
  for (const id in S.doc.objects) zmin = Math.min(zmin, S.doc.objects[id].z);
  exec(objs.map((o, i) => ({ k: 'set', id: o.id, p: { z: front ? nextZ() : zmin - objs.length + i } })));
}

export function movePatch(type, b, dx, dy) {
  return type === 'line'
    ? { x1: r2(b.x1 + dx), y1: r2(b.y1 + dy), x2: r2(b.x2 + dx), y2: r2(b.y2 + dy) }
    : { x: r2(b.x + dx), y: r2(b.y + dy) };
}

// leva o objeto da caixa b0 para a caixa b1 (esticar)
export function mapPatch(o, b0, b1) {
  const fx = b0.w > 0 ? b1.w / b0.w : 1, fy = b0.h > 0 ? b1.h / b0.h : 1;
  const X = (x) => b1.x + (x - b0.x) * fx, Y = (y) => b1.y + (y - b0.y) * fy;
  if (o.type === 'line') {
    const p = { x1: r2(X(o.x1)), y1: r2(Y(o.y1)), x2: r2(X(o.x2)), y2: r2(Y(o.y2)) };
    // curvatura e corpo grosso acompanham: o que importa é quanto a seta cresceu ao longo
    // dela mesma (m) e para os lados (fx·fy / m)
    const dx = o.x2 - o.x1, dy = o.y2 - o.y1, c2 = dx * dx + dy * dy, m2 = (dx * fx) ** 2 + (dy * fy) ** 2;
    if (c2 > 0 && m2 > 0) {
      if (o.bend) p.bend = clamp(Math.round(((o.bend * fx * fy * c2) / m2) * 1000) / 1000, -4, 4);
      if (o.thick > 0) p.thick = clamp(r2(o.thick * fx * fy * Math.sqrt(c2 / m2)), 1, 300);
    }
    return p;
  }
  if (isTexty(o)) {
    const tb = localBox(o), k = fy;
    return { size: clamp(r2(o.size * k), 1, 5000), x: r2(X(tb.x) - (tb.x - o.x) * k), y: r2(Y(tb.y) - (tb.y - o.y) * k) };
  }
  return { x: r2(X(o.x)), y: r2(Y(o.y)), w: r2(o.w * fx), h: r2(o.h * fy) };
}

// amostras intermediárias da caneta (o navegador junta vários movimentos num evento só)
const samples = (ev) => {
  const list = ev.getCoalescedEvents?.();
  return list && list.length ? list : [ev];
};

// ------------------------------------------------------ ações no canvas
// Cada gesto vira um objeto { move(e), up(e), cancel() }.

export const objectAt = (target) => {
  const g = target?.closest?.('[data-id]');
  return g && G.layers.contains(g) ? g.getAttribute('data-id') : null;
};

function panAction(e) {
  const v0 = S.view, x0 = e.clientX, y0 = e.clientY;
  setCursor('grabbing');
  const done = () => refreshCursor();
  return {
    move(ev) { setView({ k: v0.k, x: v0.x + ev.clientX - x0, y: v0.y + ev.clientY - y0 }); },
    up: done,
    cancel: done,
  };
}

// ---- grudar na grade: com a opção ligada, os vértices só param nos cruzamentos da grade
// miúda (8) ou da graúda (80). É uma preferência de quem desenha, guardada neste navegador.
export const GRID = { minor: 8, major: 80 };
const snapStep = () => GRID[S.snap] || 0;
const snapN = (v) => { const s = snapStep(); return s ? Math.round(v / s) * s : v; };
export const snapPt = (p) => (snapStep() ? { x: snapN(p.x), y: snapN(p.y) } : p);

// ---- alinhar (guias inteligentes): com a opção ligada, o que se arrasta ou se cria gruda nas
// bordas e nos centros dos outros objetos e também em espaçamentos iguais (no meio entre os
// vizinhos, ou com o mesmo espaço que já existe entre dois outros objetos). As guias mostram:
// - linha cheia onde uma borda ou centro coincide com a de outro (no máximo duas por eixo, as
//   dos objetos mais perto; no empate, os do mesmo tamanho e do mesmo nível);
// - a distância até o vizinho à vista de cada lado (esquerda, direita, cima, baixo): só quem
//   está de frente, na mesma faixa, sem outro objeto no meio; medida zero ou muito longe some;
//   quanto mais longe, mais fraca;
// - espaçamentos iguais em outra cor, junto com o espaço de referência.
// Vale a caixa alinhada aos eixos (um objeto girado conta pela caixa que o envolve); um grupo
// inteiro conta como um bloco só. As guias são só desta tela (não entram no desenho); a
// preferência fica neste navegador.
const ALIGN_PX = 6; // distância de atração, em pixels da tela
const ALIGN_COLOR = '#d6336c';
const EQUAL_COLOR = '#1098ad'; // espaçamentos iguais
const boxXs = (b) => [b.x, b.x + b.w / 2, b.x + b.w];
const boxYs = (b) => [b.y, b.y + b.h / 2, b.y + b.h];

// as caixas dos outros objetos visíveis (e de cada grupo inteiro), fora os de `skip`.
// `solid` são os blocos que contam para medir (um grupo inteiro no lugar dos membros);
// `pairs`, os espaços que já existem entre vizinhos; `layer`, o nível de quem se move.
export function alignTargets(skip = new Set(), layer = S.layer) {
  if (!S.align) return null;
  const out = [], groups = new Map(), glayer = new Map(), broken = new Set();
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id];
    if (skip.has(id)) { if (o.group) broken.add(o.group); continue; }
    if (o.cmp || !layerOf(o.layer)?.visible || !inFocus(o)) continue;
    const b = aabb(o);
    if (!Number.isFinite(b.x + b.y + b.w + b.h)) continue;
    out.push({ ...b, grp: o.group, layer: o.layer });
    if (o.group) { groups.set(o.group, unionBox(groups.get(o.group), b)); glayer.set(o.group, o.layer); }
  }
  for (const t of out) t.inGroup = !!t.grp && !broken.has(t.grp);
  for (const [g, b] of groups) if (!broken.has(g)) out.push({ ...b, layer: glayer.get(g) });
  const list = out.map((b) => ({ ...b, xs: boxXs(b), ys: boxYs(b) }));
  list.layer = layer;
  list.solid = list.filter((t) => !t.inGroup);
  list.pairs = spacingPairs(list.solid);
  return list;
}

// quanto as faixas de a e c se cruzam (> 0: um está de frente para o outro naquele eixo)
const overlapX = (a, c) => Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x);
const overlapY = (a, c) => Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y);

// o espaço entre a e c no eixo dado: as bordas que se encaram (e1 de a, e2 de c), a altura da
// linha de medida (mid, no meio da faixa comum) e até onde vão as linhas de chamada (s0..s1)
function gapInfo(a, c, axis) {
  const X = axis === 'x';
  const ap = X ? a.x : a.y, as = X ? a.w : a.h, cp = X ? c.x : c.y, cs = X ? c.w : c.h;
  const aq = X ? a.y : a.x, ar = X ? a.h : a.w, cq = X ? c.y : c.x, cr = X ? c.h : c.w;
  const after = cp >= ap + as;
  const e1 = after ? ap + as : ap, e2 = after ? cp : cp + cs;
  const lo = Math.max(aq, cq), hi = Math.min(aq + ar, cq + cr);
  return { axis, e1, e2, gap: Math.abs(e2 - e1), mid: (lo + hi) / 2, s0: Math.min(aq, cq), s1: Math.max(aq + ar, cq + cr) };
}

// há outro objeto atravessando o caminho da medida?
function gapBlocked(s, a, c, solid) {
  const lo = Math.min(s.e1, s.e2), hi = Math.max(s.e1, s.e2);
  return solid.some((u) => u !== a && u !== c && (s.axis === 'x'
    ? u.x < hi && u.x + u.w > lo && u.y < s.mid && u.y + u.h > s.mid
    : u.y < hi && u.y + u.h > lo && u.x < s.mid && u.x + u.w > s.mid));
}

// o vizinho à vista de cada lado de b: na mesma faixa, o mais perto, sem ninguém no meio
function sideNeighbors(b, solid) {
  const out = { left: null, right: null, up: null, down: null };
  for (const t of solid) {
    const ox = overlapX(b, t), oy = overlapY(b, t);
    if (ox > 0 && oy > 0) continue;
    let side = null, gap = 0;
    if (oy > 0 && t.x >= b.x + b.w) { side = 'right'; gap = t.x - (b.x + b.w); }
    else if (oy > 0 && t.x + t.w <= b.x) { side = 'left'; gap = b.x - (t.x + t.w); }
    else if (ox > 0 && t.y >= b.y + b.h) { side = 'down'; gap = t.y - (b.y + b.h); }
    else if (ox > 0 && t.y + t.h <= b.y) { side = 'up'; gap = b.y - (t.y + t.h); }
    if (side && (!out[side] || gap < out[side].gap)) out[side] = { t, gap };
  }
  for (const side in out) {
    const n = out[side];
    if (!n) continue;
    const s = gapInfo(b, n.t, side === 'left' || side === 'right' ? 'x' : 'y');
    out[side] = gapBlocked(s, null, n.t, solid) ? null : { ...s, t: n.t, side };
  }
  return out;
}

// os espaços que já existem entre vizinhos (cada objeto com o da direita e o de baixo)
function spacingPairs(solid) {
  const pairs = [];
  if (solid.length > 300) return pairs; // desenho muito cheio: não vale a conta
  for (const a of solid) {
    let r = null, d = null;
    for (const c of solid) {
      if (c === a || (overlapX(a, c) > 0 && overlapY(a, c) > 0)) continue;
      if (overlapY(a, c) > 0 && c.x >= a.x + a.w && (!r || c.x < r.x)) r = c;
      if (overlapX(a, c) > 0 && c.y >= a.y + a.h && (!d || c.y < d.y)) d = c;
    }
    for (const [c, axis] of [[r, 'x'], [d, 'y']]) {
      if (!c) continue;
      const s = gapInfo(a, c, axis);
      if (s.gap > 0 && !gapBlocked(s, a, c, solid)) pairs.push({ ...s, a, c });
    }
  }
  return pairs;
}

// quanto mover para que uma das linhas `mine` caia numa das linhas dos alvos (ou null)
function bestSnap(mine, targets, key, tol) {
  let best = null;
  for (const t of targets) for (const v of t[key]) for (const m of mine) {
    const d = v - m;
    if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best;
}

// quanto mover para ficar com espaços iguais: no meio entre os vizinhos dos dois lados, ou
// com o mesmo espaço que já existe entre dois outros objetos (ou null)
function spacingSnap(b, targets, axis, tol) {
  const n = sideNeighbors(b, targets.solid), X = axis === 'x';
  const before = X ? n.left : n.up, after = X ? n.right : n.down;
  const pos = X ? b.x : b.y, size = X ? b.w : b.h;
  const end = (t) => (X ? t.x + t.w : t.y + t.h), start = (t) => (X ? t.x : t.y);
  const cands = [];
  if (before && after) cands.push((end(before.t) + start(after.t) - size) / 2 - pos);
  for (const p of targets.pairs) {
    if (p.axis !== axis) continue;
    if (before) cands.push(end(before.t) + p.gap - pos);
    if (after) cands.push(start(after.t) - p.gap - (pos + size));
  }
  let best = null;
  for (const d of cands) if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  return best;
}

// caixa `b` (já onde se quer pôr) → o deslocamento que a encaixa; fx/fy: eixos que podem mexer
function alignBox(b, targets, fx = true, fy = true) {
  const tol = ALIGN_PX / S.view.k;
  const pick = (a, c) => (a === null ? c : c === null ? a : Math.abs(c) < Math.abs(a) - 1e-9 ? c : a);
  const dx = fx ? pick(bestSnap(boxXs(b), targets, 'xs', tol), spacingSnap(b, targets, 'x', tol)) : null;
  const bx = { ...b, x: b.x + (dx ?? 0) };
  const dy = fy ? pick(bestSnap(boxYs(b), targets, 'ys', tol), spacingSnap(bx, targets, 'y', tol)) : null;
  return { dx: dx ?? 0, dy: dy ?? 0, sx: dx !== null, sy: dy !== null };
}

// um ponto solto (o canto de uma figura sendo desenhada) gruda nas linhas dos outros
export function alignPoint(p, targets) {
  const tol = ALIGN_PX / S.view.k;
  const dx = bestSnap([p.x], targets, 'xs', tol), dy = bestSnap([p.y], targets, 'ys', tol);
  return { x: p.x + (dx ?? 0), y: p.y + (dy ?? 0), sx: dx !== null, sy: dy !== null };
}

export function clearGuides() { ov.guides.textContent = ''; }

// desenha as guias da caixa `b` (mundo) em coordenadas de tela, sobre qualquer fundo:
// cada traço leva um contorno claro por baixo e a medida vai numa etiqueta cheia
export function drawGuides(b, targets) {
  clearGuides();
  if (!targets || !b) return;
  const k = S.view.k, eps = 0.5 / k, tick = 4 / k;
  let g = ov.guides, color = ALIGN_COLOR;
  const seg = (a, c, dash = true) => {
    const p = toScreen(a), q = toScreen(c), d = `M${r2(p.x)} ${r2(p.y)}L${r2(q.x)} ${r2(q.y)}`;
    el('path', { d, stroke: 'rgba(255,255,255,0.8)', 'stroke-width': 3.5, fill: 'none', 'stroke-linecap': 'round' }, g);
    el('path', { d, stroke: color, 'stroke-width': 1.5, fill: 'none', 'stroke-dasharray': dash ? '5 4' : null }, g);
  };
  const label = (at, value) => {
    const s = toScreen(at), txt = String(Math.round(value));
    const w = 8 + 7 * txt.length;
    el('rect', { x: r2(s.x - w / 2), y: r2(s.y - 9), width: w, height: 18, rx: 4, fill: color, stroke: 'rgba(255,255,255,0.9)', 'stroke-width': 1 }, g);
    el('text', { x: r2(s.x), y: r2(s.y + 4), 'font-size': 11, 'font-weight': 'bold', fill: 'white', 'text-anchor': 'middle', 'font-family': 'Helvetica, Arial, sans-serif' }, g).textContent = txt;
  };
  // uma medida: a linha com as pontinhas e o valor; `ext` = com as linhas de chamada tracejadas
  const measure = (s, ext) => {
    const P = (u, w) => (s.axis === 'x' ? { x: u, y: w } : { x: w, y: u });
    if (ext) { seg(P(s.e1, s.s0), P(s.e1, s.s1)); seg(P(s.e2, s.s0), P(s.e2, s.s1)); }
    seg(P(s.e1, s.mid), P(s.e2, s.mid), false);
    seg(P(s.e1, s.mid - tick), P(s.e1, s.mid + tick), false);
    seg(P(s.e2, s.mid - tick), P(s.e2, s.mid + tick), false);
    const len = String(Math.round(s.gap)).length;
    label(s.axis === 'x' ? { x: (s.e1 + s.e2) / 2, y: s.mid - 14 / k } : { x: s.mid + (14 + 3.5 * len) / k, y: (s.e1 + s.e2) / 2 }, s.gap);
  };

  // 1) alinhamentos: no máximo dois por eixo, com os objetos mais perto (no empate de
  // posição, o de mesmo tamanho e mesmo nível)
  const boxDist = (t) => Math.hypot(Math.max(0, t.x - (b.x + b.w), b.x - (t.x + t.w)), Math.max(0, t.y - (b.y + b.h), b.y - (t.y + t.h)));
  const rank = (t) => (Math.abs(t.w - b.w) < 0.5 && Math.abs(t.h - b.h) < 0.5 ? 2 : 0) + (t.layer === targets.layer ? 1 : 0);
  for (const axis of ['x', 'y']) {
    const hits = [];
    for (const v of axis === 'x' ? boxXs(b) : boxYs(b)) {
      let best = null;
      for (const t of targets) {
        if (!t[axis + 's'].some((u) => Math.abs(u - v) < eps)) continue;
        const c = { v, t, d: boxDist(t), r: rank(t) };
        if (!best || c.d < best.d - eps || (Math.abs(c.d - best.d) <= eps && c.r > best.r)) best = c;
      }
      if (best) hits.push(best);
    }
    hits.sort((p, q) => p.d - q.d || q.r - p.r).slice(0, 2).forEach(({ v, t }) => {
      if (axis === 'x') seg({ x: v, y: Math.min(b.y, t.y) }, { x: v, y: Math.max(b.y + b.h, t.y + t.h) }, false);
      else seg({ x: Math.min(b.x, t.x), y: v }, { x: Math.max(b.x + b.w, t.x + t.w), y: v }, false);
    });
  }

  // 2) distâncias até o vizinho à vista de cada lado; zero (já alinhado) ou longe demais não
  // aparece. Espaço igual ao do lado oposto ou a um que já existe: em destaque, com a referência.
  const n = sideNeighbors(b, targets.solid);
  const far = (0.5 * Math.max(window.innerWidth, window.innerHeight)) / k;
  const opposite = { left: 'right', right: 'left', up: 'down', down: 'up' };
  const same = (a, c) => Math.abs(a - c) < eps;
  const shown = [], refs = new Set();
  for (const side in n) {
    const s = n[side];
    if (!s || s.gap * k < 1 || s.gap > far) continue;
    const opp = n[opposite[side]];
    let ref = null;
    for (const p of targets.pairs) {
      if (p.axis !== s.axis || !same(p.gap, s.gap)) continue;
      const dist = Math.hypot((p.e1 + p.e2) / 2 - (s.e1 + s.e2) / 2, p.mid - s.mid);
      if (!ref || dist < ref.dist) ref = { p, dist };
    }
    const eq = !!(opp && opp.gap * k >= 1 && same(opp.gap, s.gap)) || !!ref;
    if (ref && !(opp && same(opp.gap, s.gap))) refs.add(ref.p);
    shown.push({ ...s, eq });
  }
  const plain = shown.filter((s) => !s.eq).sort((p, q) => p.gap - q.gap);
  for (const s of shown) {
    color = s.eq ? EQUAL_COLOR : ALIGN_COLOR;
    g = el('g', { opacity: s.eq ? 1 : [1, 0.75, 0.55, 0.4][plain.indexOf(s)] }, ov.guides);
    measure(s, true);
  }
  color = EQUAL_COLOR;
  for (const p of refs) { g = el('g', { opacity: 0.9 }, ov.guides); measure(p, false); }
}

export function setAlign(on, say) {
  S.align = !!on;
  store.set('align', S.align);
  actionButtons.align?.setActive(S.align);
  if (!S.align) clearGuides();
  if (say) toast(S.align ? 'Align: snap to other objects, with guides' : 'Align: off');
}

// ---- tema da interface e cor de fundo do desenho: ver editor/theme.js

// ---- caneta: a ponta, a suavização e as formas reconhecidas (painel Styles, seção Pen)
// nib: a ponta dos traços novos; nang: ângulo da pena (tinteiro); smooth: 0 (fiel à mão) a 1 (bem
// liso); shapes: segurar parado no fim do traço troca o rabisco pela forma perfeita;
// mem: a espessura (e a cor) de cada ponta, para voltar a ela ao trocar de ponta
S.pen = { nib: 'round', nang: 45, smooth: 0.35, shapes: true, mem: {}, ...store.get('pen', null) };
export const savePen = () => store.set('pen', S.pen);
export const NIB_NAMES = [['round', 'Round pen'], ['fountain', 'Fountain pen'], ['brush', 'Brush'], ['marker', 'Marker'], ['pencil', 'Pencil'], ['hl', 'Highlighter']];
export const NIB_PRESET = { round: 4, fountain: 8, brush: 8, marker: 10, pencil: 1.5, hl: 18 };
export const HL_OP = 0.4, HL_COLOR = '#ffd43b';
const penPressure = (ev) => Math.round(Math.min(1, Math.max(0, ev.pressure || 0.5)) * 100);

// Traço pronto: reamostrado a cada 2 px da tela, alisado (média com os vizinhos, tantas vezes
// quanto pede a suavização; as pontas ficam) e simplificado (menos pontos, com a folga maior
// quanto mais liso). A pressão acompanha os pontos.
function cleanStroke(pts, pw, level, k) {
  const pick = (p, w, keep) => {
    const o = [], ow = w ? [] : null;
    for (let i = 0; i < keep.length; i++) if (keep[i]) { o.push(r2(p[2 * i]), r2(p[2 * i + 1])); if (ow) ow.push(Math.round(w[i])); }
    return { pts: o, pw: ow };
  };
  const n = pts.length / 2;
  if (n < 3 || level < 0.01) return pick(pts, pw, rdpKeep(pts, 0.3 / k));
  const sp = 2 / k, xs = [pts[0]], ys = [pts[1]], ws = pw ? [pw[0]] : null;
  let carry = 0;
  for (let i = 1; i < n; i++) {
    const ax = pts[2 * i - 2], ay = pts[2 * i - 1], bx = pts[2 * i], by = pts[2 * i + 1];
    const L = Math.hypot(bx - ax, by - ay);
    let t = sp - carry;
    while (t <= L) {
      const f = t / L;
      xs.push(ax + (bx - ax) * f); ys.push(ay + (by - ay) * f);
      if (ws) ws.push(pw[i - 1] + (pw[i] - pw[i - 1]) * f);
      t += sp;
    }
    carry = L - (t - sp);
  }
  xs.push(pts[2 * n - 2]); ys.push(pts[2 * n - 1]);
  if (ws) ws.push(pw[n - 1]);
  const m = xs.length, it = Math.max(1, Math.round(60 * level * level));
  for (const arr of ws ? [xs, ys, ws] : [xs, ys]) {
    const tmp = new Float64Array(m);
    for (let r = 0; r < it; r++) {
      for (let i = 1; i < m - 1; i++) tmp[i] = (arr[i - 1] + 2 * arr[i] + arr[i + 1]) / 4;
      for (let i = 1; i < m - 1; i++) arr[i] = tmp[i];
    }
  }
  const flat = new Array(2 * m);
  for (let i = 0; i < m; i++) { flat[2 * i] = xs[i]; flat[2 * i + 1] = ys[i]; }
  return pick(flat, ws, rdpKeep(flat, (0.3 + 2.2 * level) / k));
}

// Reconhecimento de formas: o rabisco vira linha, círculo/elipse, retângulo ou triângulo.
// Devolve as propriedades do objeto novo (sem id/nível) ou null.
function recognizeShape(pts, k) {
  const n = pts.length / 2;
  if (n < 3) return null;
  let L = 0, minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i], y = pts[2 * i + 1];
    if (i) L += Math.hypot(x - pts[2 * i - 2], y - pts[2 * i - 1]);
    minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
  }
  const diag = Math.hypot(maxx - minx, maxy - miny);
  if (diag * k < 16) return null;
  const x0 = pts[0], y0 = pts[1], x1 = pts[2 * n - 2], y1 = pts[2 * n - 1], chord = Math.hypot(x1 - x0, y1 - y0);
  const rd = (v) => Math.round(v * 100) / 100;
  // linha: todos os pontos perto da reta entre as pontas
  if (chord > 0.8 * diag) {
    let dev = 0;
    for (let i = 0; i < n; i++) dev = Math.max(dev, Math.abs((pts[2 * i] - x0) * (y1 - y0) - (pts[2 * i + 1] - y0) * (x1 - x0)) / chord);
    if (dev < Math.max(0.05 * chord, 3 / k) && L < 1.15 * chord) {
      let ex = x1, ey = y1;
      // quase horizontal/vertical: fica reta de vez
      const ang = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
      const near = Math.round(ang / 45) * 45;
      if (Math.abs(ang - near) < 4) { const a = (near * Math.PI) / 180; ex = x0 + chord * Math.cos(a); ey = y0 + chord * Math.sin(a); }
      return { type: 'line', ...lineStyle('line', 'line'), x1: rd(x0), y1: rd(y0), x2: rd(ex), y2: rd(ey), h1: 'none', h2: 'none', bend: 0, thick: 0 };
    }
    return null;
  }
  // as outras formas são fechadas: o fim volta perto do começo
  if (chord > 0.25 * diag) return null;
  const st = styleFor('rect');
  // cantos: simplificação forte do contorno, partido no ponto mais longe do começo
  let far = 0, fd = -1;
  for (let i = 0; i < n; i++) { const d = Math.hypot(pts[2 * i] - x0, pts[2 * i + 1] - y0); if (d > fd) { fd = d; far = i; } }
  const eps = 0.07 * diag;
  const a = simplify(pts.slice(0, 2 * far + 2), eps), b = simplify(pts.slice(2 * far), eps);
  const ring = a.concat(b.slice(2));
  const V = [];
  for (let i = 0; i < ring.length / 2; i++) V.push({ x: ring[2 * i], y: ring[2 * i + 1] });
  // o fim e o começo (juntos) são um ponto só
  if (V.length > 1 && Math.hypot(V[0].x - V[V.length - 1].x, V[0].y - V[V.length - 1].y) < 0.2 * diag) {
    const p = V.pop();
    V[0] = { x: (V[0].x + p.x) / 2, y: (V[0].y + p.y) / 2 };
  }
  // tira os cantos quase retos (três pontos quase alinhados)
  for (let changed = true; changed && V.length > 3;) {
    changed = false;
    for (let i = 0; i < V.length; i++) {
      const p = V[(i + V.length - 1) % V.length], q = V[i], r = V[(i + 1) % V.length];
      const u = Math.atan2(q.y - p.y, q.x - p.x), v = Math.atan2(r.y - q.y, r.x - q.x);
      let t = Math.abs(v - u); if (t > Math.PI) t = 2 * Math.PI - t;
      if (t < 0.35) { V.splice(i, 1); changed = true; break; }
    }
  }
  // elipse que melhor se ajusta (pelos momentos), e o erro médio relativo
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += pts[2 * i]; cy += pts[2 * i + 1]; }
  cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = pts[2 * i] - cx, dy = pts[2 * i + 1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  sxx /= n; syy /= n; sxy /= n;
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), tr = (sxx + syy) / 2, det = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  let ea = Math.sqrt(2 * (tr + det)), eb = Math.sqrt(2 * Math.max(1e-9, tr - det));
  let err = 0;
  const c = Math.cos(th), s = Math.sin(th);
  for (let i = 0; i < n; i++) {
    const dx = pts[2 * i] - cx, dy = pts[2 * i + 1] - cy, u = dx * c + dy * s, v = -dx * s + dy * c;
    err += Math.abs(Math.hypot(u / ea, v / eb) - 1);
  }
  err /= n;
  const deg = (r) => rd(((((r * 180) / Math.PI) + 540) % 360) - 180);
  const snapRot = (r) => { let d = deg(r); for (const q of [-180, -90, 0, 90, 180]) if (Math.abs(d - q) < 6) d = q; return d === 180 || d === -180 ? 0 : d; };
  if (V.length === 4) {
    // retângulo: cantos perto de 90°
    let ok = true;
    for (let i = 0; i < 4 && ok; i++) {
      const p = V[(i + 3) % 4], q = V[i], r = V[(i + 1) % 4];
      const d1 = Math.atan2(p.y - q.y, p.x - q.x), d2 = Math.atan2(r.y - q.y, r.x - q.x);
      let t = Math.abs(d1 - d2); if (t > Math.PI) t = 2 * Math.PI - t;
      if (Math.abs(t - Math.PI / 2) > 0.38) ok = false;
    }
    if (ok) {
      // direção: a do lado mais comprido; largura e altura: a média dos lados opostos
      const side = (i) => ({ dx: V[(i + 1) % 4].x - V[i].x, dy: V[(i + 1) % 4].y - V[i].y });
      const l = [0, 1, 2, 3].map((i) => Math.hypot(side(i).dx, side(i).dy));
      const i0 = l[0] + l[2] >= l[1] + l[3] ? 0 : 1, sd = side(i0);
      let rot = snapRot(Math.atan2(sd.dy, sd.dx));
      let w = (l[i0] + l[i0 + 2]) / 2, h = (l[1 - i0] + l[3 - i0]) / 2;
      if (rot === 90 || rot === -90) { [w, h] = [h, w]; rot = 0; }
      const mx = V.reduce((t, p) => t + p.x, 0) / 4, my = V.reduce((t, p) => t + p.y, 0) / 4;
      return { type: 'rect', ...st, x: rd(mx - w / 2), y: rd(my - h / 2), w: rd(w), h: rd(h), rot };
    }
  }
  if (V.length === 3 && err > 0.06) {
    // triângulo: uma curva fechada de lados retos (as alças em cima dos cantos)
    const nodes = [];
    for (const p of V) nodes.push(rd(p.x), rd(p.y), rd(p.x), rd(p.y), rd(p.x), rd(p.y));
    return { type: 'bezier', ...st, nodes, closed: true, ...bezBox(nodes, true) };
  }
  if (err < 0.11 && V.length !== 3) {
    // círculo quando os eixos quase iguais
    let rot = snapRot(th);
    if (ea / eb < 1.12) { ea = eb = (ea + eb) / 2; rot = 0; }
    if (rot === 90 || rot === -90) { [ea, eb] = [eb, ea]; rot = 0; }
    return { type: 'ellipse', ...st, x: rd(cx - ea), y: rd(cy - eb), w: rd(2 * ea), h: rd(2 * eb), rot };
  }
  return null;
}

// o fundo de tudo (o marca-texto nasce atrás dos outros objetos)
export function bottomZ() {
  let zmin = Infinity;
  for (const id in S.doc.objects) zmin = Math.min(zmin, S.doc.objects[id].z);
  return zmin === Infinity ? nextZ() : zmin - 1;
}

function penAction(e, start) {
  if (!activeLayerOK()) return null;
  const st = styleFor('path'), nib = S.pen.nib, usePw = e.pointerType === 'pen';
  const pts = [r2(start.x), r2(start.y)], pw = usePw ? [penPressure(e)] : null;
  const base = { type: 'path', ...st };
  if (nib !== 'round') base.nib = nib;
  if (nib === 'fountain') base.nang = S.pen.nang;
  if (nib === 'hl') base.op = Math.min(st.op, HL_OP);
  const g = el('g', { opacity: draftOp(base) < 1 ? draftOp(base) : null }, G.drafts);
  let path = null, head = '', frame = 0, dg = null;
  const draftObj = () => ({ ...base, id: 'pen-draft', op: 1, pts, ...(pw ? { pw } : {}), ...ptsBox(pts) });
  if (nib === 'round') {
    const d0 = spec({ ...base, id: 'x', pts, x: pts[0], y: pts[1], w: 0, h: 0, op: 1 }).els[0].a;
    path = el('path', { ...d0 }, g);
    // o "d" cresce um segmento por ponto (não é refeito a cada movimento)
    head = `M${pts[0]} ${pts[1]}`;
  } else {
    // com ponta, o contorno do traço todo é refeito (uma vez por quadro)
    dg = el('g', null, g);
    drawObject(draftObj(), dg);
  }
  net.draft({ ...base, pts: pts.slice(), x: pts[0], y: pts[1], w: 0, h: 0 });
  // forma reconhecida (segurando parado no fim): mostrada no lugar do rabisco
  let snap = null, snapG = null, holdT = 0, holdAt = null, lastEv = e;
  const unsnap = () => {
    snap = null; snapG?.remove(); snapG = null; g.style.display = '';
    net.draft({ ...base, pts: pts.slice(), ...ptsBox(pts) });
  };
  const tryShape = () => {
    holdT = 0;
    const sh = recognizeShape(pts, S.view.k);
    if (!sh) return;
    snap = sh;
    holdAt = { x: lastEv.clientX, y: lastEv.clientY };
    g.style.display = 'none';
    snapG = el('g', { opacity: draftOp(sh) < 1 ? draftOp(sh) : null }, G.drafts);
    drawObject({ ...sh, id: 'pen-shape', op: 1, so: 1 }, snapG);
    navigator.vibrate?.(12);
    net.draft(sh);
  };
  const arm = () => {
    clearTimeout(holdT);
    holdT = S.pen.shapes ? setTimeout(tryShape, 550) : 0;
  };
  arm();
  const add = (ev) => {
    lastEv = ev;
    if (snap) {
      // saiu do lugar: volta a ser rabisco
      if (Math.hypot(ev.clientX - holdAt.x, ev.clientY - holdAt.y) < 10) return;
      unsnap();
    }
    const fresh = [];
    for (const c of samples(ev)) {
      const p = toWorld(c.clientX, c.clientY);
      const n = pts.length, lx = pts[n - 2], ly = pts[n - 1];
      if (Math.hypot(p.x - lx, p.y - ly) * S.view.k < 1.5) continue;
      const x = r2(p.x), y = r2(p.y);
      if (path && n >= 4) head += `Q${lx} ${ly} ${r2((lx + x) / 2)} ${r2((ly + y) / 2)}`;
      pts.push(x, y);
      if (pw) pw.push(penPressure(c));
      fresh.push(x, y);
    }
    if (!fresh.length) return;
    arm();
    const n = pts.length;
    if (path) path.setAttribute('d', `${head}L${pts[n - 2]} ${pts[n - 1]}`);
    else if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawObject(draftObj(), dg); });
    net.draftPoints(fresh);
  };
  const done = () => { clearTimeout(holdT); cancelAnimationFrame(frame); g.remove(); snapG?.remove(); };
  return {
    move: add,
    up(ev) {
      if (!snap) add(ev);
      done();
      if (snap) {
        addNew([{ id: uid(), ...newProps(), ...snap }]);
      } else {
        const res = cleanStroke(pts, pw, S.pen.smooth, S.view.k);
        const final = res.pts.slice(0, 40000);
        const o = { id: uid(), ...newProps(), ...base, pts: final, ...ptsBox(final) };
        // pressão: só quando ela variou (o mouse e alguns toques dão sempre a mesma)
        if (res.pw && Math.max(...res.pw) - Math.min(...res.pw) > 3) o.pw = res.pw.slice(0, final.length / 2);
        if (nib === 'hl' && !focus) o.z = bottomZ();
        addNew([o]);
      }
      net.draft(null);
    },
    cancel() { done(); clearGuides(); net.draft(null); },
  };
}

function eraserAction(e) {
  const hitIds = new Set();
  const sweep = (ev) => {
    const id = objectAt(document.elementFromPoint(ev.clientX, ev.clientY));
    if (!id || hitIds.has(id) || S.doc.objects[id]?.lock) return; // travado: a borracha passa por cima
    for (const m of withGroups([id])) { hitIds.add(m); nodes.get(m)?.setAttribute('opacity', 0.2); } // grupo sai inteiro
  };
  sweep(e);
  return {
    move(ev) { for (const c of samples(ev)) sweep(c); },
    up() { if (hitIds.size) exec([...hitIds].map((id) => ({ k: 'del', id }))); },
    cancel() { for (const id of hitIds) if (S.doc.objects[id]) drawObject(S.doc.objects[id], nodes.get(id)); },
  };
}

// Borracha parada em cima de um objeto (antes do clique): ele, e o grupo inteiro, fica
// esmaecido, igual ao que some ao passar a borracha. Só nesta aba; não vai para o documento.
let eraseHover = new Set();
export function setEraseHover(ids) {
  for (const id of eraseHover) if (!ids.has(id)) nodes.get(id)?.classList.remove('erase-hover');
  for (const id of ids) nodes.get(id)?.classList.add('erase-hover');
  eraseHover = ids;
}
function updateEraseHover(e) {
  const on = e && !S.ui.action && !S.ui.pinch && !S.ui.spaceDown && e.pointerType !== 'touch' &&
    (S.tool === 'eraser' || (e.pointerType === 'pen' && e.buttons & 32)); // ou a ponta-borracha da caneta
  const id = on ? objectAt(document.elementFromPoint(e.clientX, e.clientY)) : null;
  setEraseHover(id ? withGroups([id]) : new Set());
}

let lastTap = { t: 0, id: null };

// o objeto debaixo do ponteiro, ignorando a moldura da seleção que estiver por cima
export function objectUnder(ev) {
  for (const t of document.elementsFromPoint(ev.clientX, ev.clientY)) {
    const id = objectAt(t);
    if (id) return id;
  }
  return null;
}

// toque sem arrastar: seleciona o que está embaixo (ignorando a moldura da seleção)
function tapSelect(ev) {
  const id = objectUnder(ev);
  const now = performance.now();
  if (id && S.doc.objects[id]?.lock) { lastTap = { t: 0, id: null }; return select([id]); }
  if (id && lastTap.id === id && now - lastTap.t < 450 && isTexty(S.doc.objects[id])) {
    lastTap = { t: 0, id: null };
    return S.doc.objects[id].type === 'tex' ? editTex(S.doc.objects[id]) : editText(S.doc.objects[id]);
  }
  if (id && lastTap.id === id && now - lastTap.t < 450 && hasPoints(S.doc.objects[id])) {
    lastTap = { t: 0, id: null };
    return enterNodeEdit(id); // dois toques numa curva, polilinha ou traço de caneta: editar os pontos
  }
  lastTap = { t: now, id };
  if (ev.shiftKey && id) {
    const s = new Set(S.sel), mates = withGroups([id]);
    for (const m of mates) if (S.sel.has(id)) s.delete(m); else s.add(m);
    return select(s);
  }
  select(id ? [id] : []);
}

function moveAction(e) {
  const tx = beginTx([...S.sel]);
  let moved = false;
  // com a grade ligada, quem gruda é o primeiro vértice: o começo da linha, ou o canto de cima
  // à esquerda da seleção
  const objs = selected();
  let ref = null;
  if (objs.length === 1 && objs[0].type === 'line') ref = { x: objs[0].x1, y: objs[0].y1 };
  else { let b = null; for (const o of objs) b = unionBox(b, aabb(o)); ref = b || { x: 0, y: 0 }; }
  // alinhar: a caixa de tudo o que se move (girado conta pela caixa envolvente)
  let box0 = null;
  for (const o of objs) box0 = unionBox(box0, aabb(o));
  const targets = box0 && alignTargets(new Set(tx.before.keys()), objs[0]?.layer);
  return {
    move(ev) {
      let dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      let fx = true, fy = true; // eixos livres (com Shift, só um)
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) { dy = 0; fy = false; } else { dx = 0; fx = false; } }
      dx /= S.view.k;
      dy /= S.view.k;
      const rx = dx, ry = dy;
      if (snapStep()) { if (dx) dx = snapN(ref.x + dx) - ref.x; if (dy) dy = snapN(ref.y + dy) - ref.y; }
      // perto de uma borda ou centro de outro objeto, o alinhamento vale mais que a grade
      if (targets) {
        const a = alignBox({ ...box0, x: box0.x + rx, y: box0.y + ry }, targets, fx, fy);
        if (a.sx) dx = rx + a.dx;
        if (a.sy) dy = ry + a.dy;
        drawGuides({ ...box0, x: box0.x + dx, y: box0.y + dy }, targets);
      }
      const ops = [];
      for (const [id, b] of tx.before) {
        const o = S.doc.objects[id];
        if (o) ops.push({ k: 'set', id, p: movePatch(o.type, b, dx, dy) });
      }
      transient(ops);
    },
    up(ev) { clearGuides(); if (moved) tx.commit(); else tapSelect(ev); },
    cancel() { clearGuides(); tx.revert(); },
  };
}

function resizeAction(h, e) {
  const objs = selected();
  if (!objs.length) return null;
  const single = objs.length === 1;
  if (single && objs[0].type === 'line') return lineResizeAction(h, objs[0]);
  const snap = objs.map((o) => ({ ...pick(o, ['id', 'type', 'text', ...geoKeys(o)]), mj: o.mj }));
  const tx = beginTx(objs.map((o) => o.id), geoKeys);
  // Um objeto: a caixa dele, no ângulo dele. Vários: a moldura do conjunto (inclinada, se
  // for um grupo girado), descrita no referencial dela, em volta do mesmo centro.
  const F = single ? null : selFrame(objs);
  const rot = single ? objs[0].rot || 0 : F.rot;
  const b0 = single ? localBox(objs[0]) : { x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h };
  const c0 = boxCenter(b0);
  const x1 = b0.x, y1 = b0.y, x2 = b0.x + b0.w, y2 = b0.y + b0.h;
  const W = h.includes('w'), E = h.includes('e'), N = h.includes('n'), So = h.includes('s');
  // texto, fórmula e conjuntos com algo girado só esticam por igual (senão o girado entortaria)
  // (moldura inclinada de um conjunto também: esticar por igual é o mesmo em qualquer ângulo)
  // (e com o cadeado de escala fechado)
  const hasText = objs.some(isTexty) || scaleLocked(objs) || (!single && (rot || objs.some((o) => o.rot)));
  return {
    move(ev) {
      let p = rotatePoint(toWorld(ev.clientX, ev.clientY), c0, -rot); // ponteiro no referencial do objeto
      if (!rot) p = snapPt(p); // o lado que se puxa para numa linha da grade (objeto girado não tem como)
      const MIN = 2 / S.view.k;
      let nx1 = x1, ny1 = y1, nx2 = x2, ny2 = y2;
      if (W) nx1 = Math.min(p.x, x2 - MIN);
      if (E) nx2 = Math.max(p.x, x1 + MIN);
      if (N) ny1 = Math.min(p.y, y2 - MIN);
      if (So) ny2 = Math.max(p.y, y1 + MIN);
      if (b0.w === 0) { nx1 = x1; nx2 = x2; }
      if (b0.h === 0) { ny1 = y1; ny2 = y2; }
      if ((ev.shiftKey || hasText) && b0.w > 0 && b0.h > 0) {
        // mantém a proporção (sempre, quando há texto)
        const f = (W || E) && (N || So) ? Math.max((nx2 - nx1) / b0.w, (ny2 - ny1) / b0.h) : W || E ? (nx2 - nx1) / b0.w : (ny2 - ny1) / b0.h;
        const w = b0.w * f, hh = b0.h * f;
        if (W) nx1 = nx2 - w; else if (E) nx2 = nx1 + w; else { nx1 = c0.x - w / 2; nx2 = c0.x + w / 2; }
        if (N) ny1 = ny2 - hh; else if (So) ny2 = ny1 + hh; else { ny1 = c0.y - hh / 2; ny2 = c0.y + hh / 2; }
      }
      // a nova caixa no referencial girado; recentraliza para o canto oposto ficar parado
      const w = nx2 - nx1, hh = ny2 - ny1;
      const c = rotatePoint({ x: (nx1 + nx2) / 2, y: (ny1 + ny2) / 2 }, c0, rot);
      const b1 = { x: c.x - w / 2, y: c.y - hh / 2, w, h: hh };
      transient(snap.filter((o) => S.doc.objects[o.id]).map((o) => ({ k: 'set', id: o.id, p: mapPatch(o, b0, b1) })));
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

// Esticar uma linha/seta pela moldura dela. A moldura fica deitada ao longo da seta, então
// "largura" é o comprimento e "altura" é o corpo grosso e a curvatura. Como a moldura tem
// folga e a ponta não cresce na mesma medida, os fatores são procurados (bisseção) até a
// moldura nova ter o tamanho pedido; o lado oposto ao que se puxa fica parado.
function fitLine(base, pad, w1, h1, { uniform, useX, useY }) {
  const dim = (fx, fy, k) => lineFrame({ ...base, ...scaleLine(base, fx, fy) }, pad)[k];
  const find = (g, target) => {
    let lo = Math.log(0.02), hi = Math.log(50);
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (g(Math.exp(m)) < target) lo = m; else hi = m; }
    return Math.exp((lo + hi) / 2);
  };
  if (uniform) {
    const f = useX ? find((v) => dim(v, v, 'w'), w1) : useY ? find((v) => dim(v, v, 'h'), h1) : 1;
    return [f, f];
  }
  let fx = 1, fy = 1;
  for (let i = 0; i < 3; i++) {
    if (useX) fx = find((v) => dim(v, fy, 'w'), w1);
    if (useY) fy = find((v) => dim(fx, v, 'h'), h1);
  }
  return [fx, fy];
}

function lineResizeAction(h, o) {
  const id = o.id, base = { ...o }, pad = framePad();
  const F0 = lineFrame(base, pad), rot = F0.rot, c0 = F0.c;
  const x1 = c0.x - F0.w / 2, y1 = c0.y - F0.h / 2, x2 = c0.x + F0.w / 2, y2 = c0.y + F0.h / 2;
  const W = h.includes('w'), E = h.includes('e'), N = h.includes('n'), So = h.includes('s');
  const canX = Math.hypot(base.x2 - base.x1, base.y2 - base.y1) > 1e-6, canY = base.thick > 0 || !!base.bend;
  const tx = beginTx([id], () => LINE_KEYS);
  return {
    move(ev) {
      if (!S.doc.objects[id]) return;
      const p = rotatePoint(toWorld(ev.clientX, ev.clientY), c0, -rot); // ponteiro no referencial da seta
      const MIN = 2 * pad + 2 / S.view.k;
      const w1 = W ? Math.max(x2 - p.x, MIN) : E ? Math.max(p.x - x1, MIN) : F0.w;
      const h1 = N ? Math.max(y2 - p.y, MIN) : So ? Math.max(p.y - y1, MIN) : F0.h;
      const [fx, fy] = fitLine(base, pad, w1, h1, { uniform: ev.shiftKey || !!base.slock, useX: canX && (W || E), useY: canY && (N || So) });
      const sc = scaleLine(base, fx, fy), F1 = lineFrame({ ...base, ...sc }, pad);
      // o lado oposto ao que se puxa fica parado; no eixo em que nada se puxa, a corda não sai do lugar
      const l1 = rotatePoint(F1.c, c0, -rot);
      const c1 = rotatePoint({
        x: W ? x2 - F1.w / 2 : E ? x1 + F1.w / 2 : l1.x,
        y: N ? y2 - F1.h / 2 : So ? y1 + F1.h / 2 : l1.y,
      }, c0, rot);
      const dx = c1.x - F1.c.x, dy = c1.y - F1.c.y;
      const patch = { x1: r2(sc.x1 + dx), y1: r2(sc.y1 + dy), x2: r2(sc.x2 + dx), y2: r2(sc.y2 + dy) };
      if ('bend' in sc) patch.bend = Math.round(sc.bend * 1000) / 1000;
      if ('thick' in sc) patch.thick = r2(sc.thick);
      transient([{ k: 'set', id, p: patch }]);
    },
    up() {
      tx.commit();
      const cur = S.doc.objects[id];
      if (!cur) return;
      // o painel Info acompanha (largura do corpo, curvatura)
      S.arrow.bend = cur.bend || 0;
      if (cur.thick > 0) S.arrow.tw = cur.thick;
      panels.info?.refresh();
    },
    cancel() { tx.revert(); },
  };
}

// ---- moldura de vários objetos / de um grupo

// Ângulo da moldura: o `grot` do grupo, quando a seleção é um grupo só; senão, reta.
export function selRot(objs) {
  const g = objs[0].group;
  if (!g || !objs.every((o) => o.group === g)) return 0;
  const m = objs.find((o) => Object.hasOwn(o, 'grot'));
  return m ? m.grot : 0;
}

// pontos que contornam o objeto (para a caixa da seleção em qualquer ângulo)
function outline(o) {
  if (o.type !== 'line') return corners(o);
  if (!o.bend) return [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }];
  const cv = lineCurve(o), pts = [];
  for (let i = 0; i <= 32; i++) pts.push(cv.at((cv.len * i) / 32));
  return pts;
}

// a caixa que envolve todos, no referencial girado da moldura: { c, w, h, rot }
export function selFrame(objs, rot = selRot(objs)) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const O = { x: 0, y: 0 };
  for (const o of objs) {
    for (const p of outline(o)) {
      const q = rotatePoint(p, O, -rot);
      if (q.x < x1) x1 = q.x; if (q.x > x2) x2 = q.x; if (q.y < y1) y1 = q.y; if (q.y > y2) y2 = q.y;
    }
  }
  return { c: rotatePoint({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, O, rot), w: x2 - x1, h: y2 - y1, rot };
}


// Girar vários objetos / um grupo, como se gira um retângulo: cada membro gira em torno do
// centro da moldura (o centro dele vai para o lugar novo e o ângulo soma ao `rot` dele;
// linha/seta gira as duas pontas). Num grupo, o ângulo da moldura fica guardado em `grot`.
function groupRotateAction(e, objs) {
  const F0 = selFrame(objs), c = F0.c;
  const isGroup = !!objs[0].group && objs.every((o) => o.group === objs[0].group);
  const snap = objs.map((o) => ({ ...o }));
  const tx = beginTx(objs.map((o) => o.id), (o) => (isGroup ? [...geoKeys(o), 'grot'] : geoKeys(o)));
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  const done = () => { S.ui.liveFrame = null; queueOverlay(); };
  return {
    move(ev) {
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F0.rot + d) / 15) * 15 - F0.rot;
      const grot = Math.round(normDeg(F0.rot + d) * 100) / 100;
      const ops = [];
      for (const o of snap) {
        if (!S.doc.objects[o.id]) continue;
        let p;
        if (o.type === 'line') {
          const a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
          p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) };
        } else {
          const oc = boxCenter(localBox(o)), nc = rotatePoint(oc, c, d);
          p = { x: r2(o.x + nc.x - oc.x), y: r2(o.y + nc.y - oc.y), rot: Math.round(normDeg((o.rot || 0) + d) * 100) / 100 };
        }
        if (isGroup) p.grot = grot;
        ops.push({ k: 'set', id: o.id, p });
      }
      S.ui.liveFrame = { ...F0, rot: F0.rot + d };
      transient(ops);
    },
    up() { tx.commit(); done(); },
    cancel() { tx.revert(); done(); },
  };
}

// girar uma linha/seta: as duas pontas giram em torno do centro da moldura
function lineRotateAction(e, o) {
  const id = o.id, a = { x: o.x1, y: o.y1 }, b = { x: o.x2, y: o.y2 }, F = lineFrame(o), c = F.c;
  const tx = beginTx([id]);
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  return {
    move(ev) {
      if (!S.doc.objects[id]) return;
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F.rot + d) / 15) * 15 - F.rot;
      const p = rotatePoint(a, c, d), q = rotatePoint(b, c, d);
      transient([{ k: 'set', id, p: { x1: r2(p.x), y1: r2(p.y), x2: r2(q.x), y2: r2(q.y) } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

function rotateAction(e) {
  const objs = selected();
  if (objs.length > 1) return groupRotateAction(e, objs);
  const o = objs[0];
  if (!o) return null;
  if (o.type === 'line') return lineRotateAction(e, o);
  const tx = beginTx([o.id]);
  const c = boxCenter(localBox(o)), rot0 = o.rot || 0;
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  return {
    move(ev) {
      let r = rot0 + ang(ev) - a0;
      if (ev.shiftKey) r = Math.round(r / 15) * 15;
      r = ((((r + 180) % 360) + 360) % 360) - 180;
      if (S.doc.objects[o.id]) transient([{ k: 'set', id: o.id, p: { rot: Math.round(r * 10) / 10 } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

// puxar o meio de uma linha/seta: ela vira um arco que passa pelo ponteiro
function bendAction() {
  const o = selected()[0];
  if (!o) return null;
  const tx = beginTx([o.id], () => ['bend']);
  return {
    move(ev) {
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      const p = toWorld(ev.clientX, ev.clientY), c = Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) || 1;
      const nx = -(cur.y2 - cur.y1) / c, ny = (cur.x2 - cur.x1) / c;
      let bend = ((p.x - (cur.x1 + cur.x2) / 2) * nx + (p.y - (cur.y1 + cur.y2) / 2) * ny) / c;
      if (Math.abs(bend) < 0.04) bend = 0; // perto da reta, gruda na reta
      transient([{ k: 'set', id: o.id, p: { bend: clamp(Math.round(bend * 1000) / 1000, -4, 4) } }]);
    },
    up() { tx.commit(); S.arrow.bend = S.doc.objects[o.id]?.bend || 0; panels.info?.refresh(); },
    cancel() { tx.revert(); },
  };
}

function endpointAction(which) {
  const o = selected()[0];
  if (!o) return null;
  const tx = beginTx([o.id]);
  const c = which === 'p1' ? 'c1' : 'c2';
  return {
    move(ev) {
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      let p = toWorld(ev.clientX, ev.clientY);
      const other = which === 'p1' ? { x: cur.x2, y: cur.y2 } : { x: cur.x1, y: cur.y1 };
      p = ev.shiftKey ? snapAngle(other, p) : snapPt(p);
      // ponta ligada: continua ligada ao mesmo objeto, com a distância nova (relinkMoved)
      transient([{ k: 'set', id: o.id, p: which === 'p1' ? { x1: r2(p.x), y1: r2(p.y) } : { x2: r2(p.x), y2: r2(p.y) } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

// ---------------------------------------------------------------- conectores
// As pontas de uma linha/seta podem ficar ligadas a outro objeto (`c1`, `c2`; ver connect.js).
// Nada liga sozinho: a linha selecionada mostra um ímã além de cada ponta, e arrastar o ímã
// até um objeto liga aquela ponta a ele sem mover a linha. Daí em diante a ponta acompanha o
// objeto (mover, girar, esticar) mantendo a distância até a borda. Soltar o ímã no vazio, ou
// tocar nele, desliga. Quem muda um objeto recalcula as linhas ligadas a ele (em derived, como
// as formas combinadas): isso não entra no desfazer, que só repete a mudança e deriva o resto.

const LINK_COLOR = '#2f9e44';
const linkG = el('g', { class: 'nohit' }, G.overlay);

// os objetos que podem receber uma ponta, os de cima primeiro
function linkCandidates(skip) {
  const out = [];
  for (const [lid, list] of sortedObjects(S.doc, !!focus?.shape)) {
    const l = layerOf(lid);
    if (!l || !l.visible || dimmed(lid)) continue;
    for (const o of list) if (o.id !== skip && canHold(o) && inFocus(o)) out.push(o);
  }
  return out.reverse();
}

// contorno de um objeto em verde (o alvo do ímã)
function drawLinkHint(o) {
  linkG.textContent = '';
  if (!o) return;
  let d = '';
  for (const [ax, ay, bx, by] of outlineOf(o).segs) {
    const a = toScreen({ x: ax, y: ay }), b = toScreen({ x: bx, y: by });
    d += `M${r2(a.x)} ${r2(a.y)}L${r2(b.x)} ${r2(b.y)}`;
  }
  el('path', { d, fill: 'none', stroke: 'rgba(255,255,255,0.85)', 'stroke-width': 5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, linkG);
  el('path', { d, fill: 'rgba(47,158,68,0.08)', stroke: LINK_COLOR, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, linkG);
}

// onde fica o ímã de uma ponta (na tela): um pouco além dela, na direção em que a linha sai
// Solta: além da ponta, na direção em que a linha sai, virado para fora. Ligada: no caminho da
// ponta até o ponto da borda a que ela está ligada, virado para o objeto; `to` = esse ponto.
function magnetSpot(o, which) {
  const a = toScreen(which === 'm1' ? { x: o.x1, y: o.y1 } : { x: o.x2, y: o.y2 });
  const cv = lineCurve(o), e = Math.min(cv.len / 4, 8 / S.view.k);
  const b = toScreen(cv.len > 1e-6 ? cv.at(which === 'm1' ? e : cv.len - e) : { x: o.x1 - 1, y: o.y1 });
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  let ux = (a.x - b.x) / d, uy = (a.y - b.y) / d, dist = 50; // além da moldura da linha
  const c = o[which === 'm1' ? 'c1' : 'c2'], t = Array.isArray(c) && S.doc.objects[c[0]];
  let to = null;
  if (canHold(t)) {
    to = toScreen(holdPoint(t, c));
    const g = Math.hypot(to.x - a.x, to.y - a.y);
    if (g > 1) { ux = (to.x - a.x) / g; uy = (to.y - a.y) / g; dist = Math.max(g / 2, 46); } // no meio do caminho (ou além da borda, se o vão é curto)
  }
  return { x: a.x + ux * dist, y: a.y + uy * dist, end: a, to, ang: (Math.atan2(uy, ux) * 180) / Math.PI };
}

// `ang` = para onde apontam as pernas do ímã (graus, na tela)
function magnetIcon(parent, ang, on) {
  el('circle', { r: 16, fill: 'transparent' }, parent); // área de toque
  el('circle', { r: 11, fill: on ? LINK_COLOR : 'white', stroke: on ? 'white' : '#1b1b1b', 'stroke-width': 1.5 }, parent);
  parent = el('g', { transform: `rotate(${r2((ang ?? -90) + 90)})` }, parent);
  // ferradura: o arco embaixo, as duas pernas para cima, com as pontas claras
  el('path', { d: 'M-4.5 -5.5V0.5A4.5 4.5 0 0 0 4.5 0.5V-5.5', fill: 'none', stroke: on ? 'white' : '#e03131', 'stroke-width': 3 }, parent);
  el('path', { d: 'M-4.5 -6V-3.5M4.5 -6V-3.5', fill: 'none', stroke: on ? '#d3f9d8' : '#adb5bd', 'stroke-width': 3 }, parent);
  // ligado: com o mouse em cima, um risco na diagonal diz que um clique corta a ligação
  if (on) el('path', { class: 'magcut', d: 'M-9 9L9 -9', stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, parent);
}
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.magcut{display:none}[data-h="m1"]:hover .magcut,[data-h="m2"]:hover .magcut{display:inline}' }));

// os dois ímãs da linha selecionada (verde = aquela ponta está ligada)
function magnets(o) {
  for (const [m, c] of [['m1', 'c1'], ['m2', 'c2']]) {
    const on = Array.isArray(o[c]) && canHold(S.doc.objects[o[c][0]]);
    const s = magnetSpot(o, m);
    // ligada: um tracejado discreto da ponta, passando pelo ímã, até o ponto do objeto
    if (on) {
      const far = Math.hypot(s.to.x - s.end.x, s.to.y - s.end.y) >= Math.hypot(s.x - s.end.x, s.y - s.end.y) ? s.to : s;
      el('line', { x1: r2(s.end.x), y1: r2(s.end.y), x2: r2(far.x), y2: r2(far.y), stroke: LINK_COLOR, 'stroke-width': 1.2, 'stroke-dasharray': '3 3', opacity: 0.8, class: 'nohit' }, ov.sel);
      el('circle', { cx: r2(s.to.x), cy: r2(s.to.y), r: 2.5, fill: LINK_COLOR, class: 'nohit' }, ov.sel);
    }
    const g = el('g', { transform: `translate(${r2(s.x)} ${r2(s.y)})`, 'data-h': m }, ov.sel);
    el('title', null, g).textContent = on ? 'Linked: click to cut the link, or drag to another object' : 'Drag onto an object to link this end to it';
    magnetIcon(g, s.ang, on);
  }
}

// Arrastar o ímã: o fantasma vai com o dedo; solto em cima de um objeto, liga a ponta a ele
// (a linha não se move); solto no vazio, ou só tocado, desliga.
function magnetAction(which, e) {
  const o = selected()[0];
  if (!o || o.type !== 'line') return null;
  const c = which === 'm1' ? 'c1' : 'c2';
  const end = which === 'm1' ? { x: o.x1, y: o.y1 } : { x: o.x2, y: o.y2 };
  const g = el('g', { class: 'nohit' }, linkG.parentNode);
  let moved = false, target = null;
  const show = (ev) => {
    g.textContent = '';
    const a = toScreen(end);
    el('line', { x1: r2(a.x), y1: r2(a.y), x2: ev.clientX, y2: ev.clientY, stroke: LINK_COLOR, 'stroke-width': 2, 'stroke-dasharray': '5 4' }, g);
    magnetIcon(el('g', { transform: `translate(${ev.clientX} ${ev.clientY})` }, g), (Math.atan2(ev.clientY - a.y, ev.clientX - a.x) * 180) / Math.PI, !!target);
  };
  const done = () => { g.remove(); drawLinkHint(null); };
  return {
    move(ev) {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
      moved = true;
      target = objectAtPoint(linkCandidates(o.id), toWorld(ev.clientX, ev.clientY), 8 / S.view.k);
      drawLinkHint(target);
      show(ev);
    },
    up() {
      done();
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      if (target && S.doc.objects[target.id]) {
        if (exec([{ k: 'set', id: o.id, p: { [c]: holdFor(S.doc.objects[target.id], end) } }])) toast('Linked: this end now follows the object');
      } else if (Array.isArray(cur[c])) {
        if (exec([{ k: 'set', id: o.id, p: { [c]: '' } }])) toast('Unlinked');
      } else if (!moved) toast('Drag the magnet onto an object to link this end to it');
      queueOverlay();
    },
    cancel() { done(); },
  };
}

// as linhas que precisam acompanhar: as que mudaram e as ligadas a algo que mudou
function linkOps(touched) {
  if (!touched.size) return [];
  const out = [];
  for (const id in S.doc.objects) {
    const l = S.doc.objects[id];
    if (!isConnector(l)) continue;
    if (!touched.has(id) && !(Array.isArray(l.c1) && touched.has(l.c1[0])) && !(Array.isArray(l.c2) && touched.has(l.c2[0]))) continue;
    const p = connectorPatch(S.doc, l);
    if (p) out.push({ k: 'set', id, p });
  }
  return out;
}

// Mover/girar/esticar a linha (ou arrastar uma ponta) sem o objeto ligado a ela: a ponta
// continua ligada, com a distância nova até ele. Se o objeto vai junto, nada muda na ligação.
function relinkMoved(ops) {
  const ids = new Set(ops.map((op) => op.id ?? op.o?.id));
  let changed = false;
  const out = ops.map((op) => {
    if (op.k !== 'set') return op;
    const o = S.doc.objects[op.id];
    if (!isConnector(o)) return op;
    let p = null;
    for (const [c, x, y] of [['c1', 'x1', 'y1'], ['c2', 'x2', 'y2']]) {
      if (!Array.isArray(o[c]) || c in op.p || ids.has(o[c][0])) continue;
      const t = S.doc.objects[o[c][0]];
      if (!canHold(t)) continue;
      const nx = x in op.p ? op.p[x] : o[x], ny = y in op.p ? op.p[y] : o[y];
      if (Math.abs(nx - o[x]) <= 0.01 && Math.abs(ny - o[y]) <= 0.01) continue;
      p = p || { ...op.p };
      p[c] = holdFor(t, { x: nx, y: ny });
    }
    if (!p) return op;
    changed = true;
    return { ...op, p };
  });
  return changed ? out : ops;
}

// cópias: a linha copiada continua presa só ao que foi copiado junto com ela (à cópia dele)
function linkCopies(srcs, list) {
  const map = new Map(srcs.map((src, i) => [src.id, list[i].id]));
  for (const o of list) {
    for (const c of ['c1', 'c2']) {
      if (!Array.isArray(o[c])) continue;
      const n = map.get(o[c][0]);
      if (n) o[c] = [n, ...o[c].slice(1)];
      else delete o[c];
    }
  }
}

function marqueeAction(e) {
  const rect = el('rect', { fill: 'rgba(6,103,194,0.10)', stroke: BLUE, 'stroke-width': 1, 'stroke-dasharray': '4 3' }, ov.marquee);
  const add = e.shiftKey ? new Set(S.sel) : new Set();
  let moved = false;
  return {
    move(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4) moved = true;
      setAttrs(rect, {
        x: Math.min(e.clientX, ev.clientX), y: Math.min(e.clientY, ev.clientY),
        width: Math.abs(ev.clientX - e.clientX), height: Math.abs(ev.clientY - e.clientY),
      });
    },
    up(ev) {
      rect.remove();
      if (!moved) return tapSelect(ev);
      const a = toWorld(Math.min(e.clientX, ev.clientX), Math.min(e.clientY, ev.clientY));
      const b = toWorld(Math.max(e.clientX, ev.clientX), Math.max(e.clientY, ev.clientY));
      for (const id in S.doc.objects) {
        const o = S.doc.objects[id], l = layerOf(o.layer);
        if (!usable(l) || !pickable(o)) continue;
        const bb = aabb(o);
        if (bb.x <= b.x && bb.x + bb.w >= a.x && bb.y <= b.y && bb.y + bb.h >= a.y) add.add(id);
      }
      select(add);
    },
    cancel() { rect.remove(); },
  };
}

function selectAction(e) {
  const t = document.elementFromPoint(e.clientX, e.clientY);
  const n = t?.closest?.('[data-n]')?.getAttribute('data-n');
  if (n && S.ui.nodeEdit && n[0] === 'd') { // a bolinha "−" ao lado do ponto em destaque
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) removeNode(); }, cancel() {} };
  }
  if (n && S.ui.nodeEdit) return nodeAction(n[0], +n.slice(1), e);
  if (S.ui.nodeEdit && objectAt(t) === S.ui.nodeEdit.id) return curveTapAction(e);
  const h = t?.closest?.('[data-h]')?.getAttribute('data-h');
  if (h === 'rot') return rotateAction(e);
  if (h === 'unlock') {
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) lockSelection(); }, cancel() {} };
  }
  if (h === 'lock') {
    return { move() {}, up(ev) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) toggleScaleLock(); }, cancel() {} };
  }
  if (h === 'p1' || h === 'p2') return endpointAction(h);
  if (h === 'm1' || h === 'm2') return magnetAction(h, e);
  if (h === 'g1' || h === 'g2') return gradAction(h, e);
  if (h === 'pm') return bendAction();
  if (h === 'move') {
    // Dentro da moldura da seleção, mas em cima de OUTRO objeto (um círculo dentro do
    // quadrado selecionado, por exemplo): é esse outro que a pessoa quer pegar.
    const under = objectUnder(e);
    if (under && !S.sel.has(under) && !e.shiftKey) select([under]);
    return moveAction(e);
  }
  if (h) return resizeAction(h, e);
  const id = objectAt(t);
  if (!id || S.doc.objects[id]?.lock) return marqueeAction(e); // travado: o toque seleciona (tapSelect), o arrasto faz a caixa
  if (e.shiftKey) { tapSelect(e); return null; }
  if (!S.sel.has(id)) select([id]);
  return moveAction(e);
}

function textAction(tool) {
  // tocar fora de um texto que está sendo escrito só termina esse texto (e volta para a seleção);
  // não abre outro texto ali
  const wasEditing = !!S.ui.editing;
  return {
    move() {},
    up(ev) {
      if (wasEditing) { closeEditor(true); if (S.tool === tool) setTool('select'); return; }
      const o = S.doc.objects[objectAt(document.elementFromPoint(ev.clientX, ev.clientY))];
      if (o?.type === 'text') return editText(o);
      if (o?.type === 'tex') return editTex(o);
      if (activeLayerOK()) (tool === 'tex' ? editTex : editText)(null, toWorld(ev.clientX, ev.clientY));
    },
    cancel() {},
  };
}

// Exemplos que nascem ao arrastar os botões de curva, polilinha, texto e fórmula: nós (6 números
// cada: ponto, alça de entrada, alça de saída) numa caixa de 100 × 50, texto e código LaTeX.
const DROP_SAMPLE = {
  bezier: [0, 40, 0, 40, 18, 0, 50, 25, 35, 50, 65, 0, 100, 10, 82, 50, 100, 10], // onda com um ponto suave no meio
  polyline: [0, 50, 0, 50, 0, 50, 33, 0, 33, 0, 33, 0, 67, 50, 67, 50, 67, 50, 100, 0, 100, 0, 100, 0], // zigue-zague
  text: 'Text',
  tex: 'a^2 + b^2 = c^2',
};

// Arrastar um botão de figura para fora da tira (ideia do protótipo): a figura
// segue o dedo e é criada onde for solta. Curva, polilinha, texto e fórmula nascem como um
// exemplo simples, já aberto para editar (os pontos, ou o texto todo selecionado).
export function dropAction(tool, e) {
  if (!activeLayerOK()) return null;
  const type = tool === 'arrow' ? 'line' : tool === 'polygon' || tool === 'star' || isPointTool(tool) ? 'bezier' : tool;
  const o = { id: uid(), type, ...newProps(), ...lineStyle(tool, type) };
  if (tool === 'polygon' || tool === 'star') Object.assign(o, polyProps(tool));
  else if (isPointTool(tool)) Object.assign(o, { closed: false, nodes: DROP_SAMPLE[tool].slice() });
  const texty = type === 'text' || type === 'tex';
  if (type === 'text') Object.assign(o, { size: S.text.size, text: DROP_SAMPLE.text, ...textStyleNew() });
  // a fórmula é desenhada pelo MathJax (demora um pouco): até lá, o fantasma mostra o código
  let ready = null;
  if (type === 'tex') {
    Object.assign(o, { size: S.text.size, tex: DROP_SAMPLE.tex });
    ready = renderTex(DROP_SAMPLE.tex).then((r) => { if (r.mj) { o.mj = r.mj; if (S.ui.action === me) update(lastEv); } return r; }).catch((err) => ({ error: err.message }));
  }
  const look = () => (type === 'tex' && !o.mj ? { ...o, type: 'text', text: DROP_SAMPLE.tex } : o);
  const pb = type === 'bezier' ? bezBox(o.nodes, !!o.closed) : null;
  const g = el('g', { opacity: 0.5 }, G.drafts);
  setCursor('copy');
  const size = 110 / S.view.k, targets = alignTargets();
  let lastEv = e, me = null;
  const update = (ev) => {
    lastEv = ev;
    const p = toWorld(ev.clientX, ev.clientY), st = snapStep();
    if (type === 'line') Object.assign(o, { x1: r2(snapN(p.x - size / 2)), y1: r2(snapN(p.y + size / 3)), x2: r2(snapN(p.x + size / 2)), y2: r2(snapN(p.y - size / 3)) });
    else if (texty) {
      // texto: o meio dele fica no dedo
      const b = localBox({ ...look(), x: 0, y: 0 });
      Object.assign(o, { x: r2(snapN(p.x - b.w / 2)), y: r2(snapN(p.y - b.h / 2)) });
    } else {
      const sz = st ? Math.max(st, Math.round(size / st) * st) : size;
      const hz = pb ? (sz * pb.h) / pb.w : sz;
      Object.assign(o, { x: r2(snapN(p.x - sz / 2)), y: r2(snapN(p.y - hz / 2)), w: r2(sz), h: r2(hz) });
    }
    if (targets) {
      const a = alignBox(aabb(look()), targets);
      if (type === 'line') Object.assign(o, { x1: r2(o.x1 + a.dx), y1: r2(o.y1 + a.dy), x2: r2(o.x2 + a.dx), y2: r2(o.y2 + a.dy) });
      else Object.assign(o, { x: r2(o.x + a.dx), y: r2(o.y + a.dy) });
      drawGuides(aabb(look()), targets);
    }
    drawObject(look(), g);
    net.draft(look());
  };
  update(e);
  // depois de criar: curva e polilinha abrem os pontos; texto e fórmula abrem a caixa com tudo selecionado
  const created = () => {
    setTool('select');
    select([o.id]);
    const n = S.doc.objects[o.id];
    if (!n) return;
    if (isPointTool(tool)) enterNodeEdit(n.id);
    else if (type === 'text') { editText(n); editor.select(); }
    else if (type === 'tex') { editTex(n); editor.select(); }
  };
  me = {
    move: update,
    up(ev) {
      update(ev);
      g.remove();
      clearGuides();
      net.draft(null);
      const overPalette = G.menu.contains(document.elementFromPoint(ev.clientX, ev.clientY));
      if (overPalette) return;
      if (type !== 'tex' || o.mj) { if (addNew([o])) created(); return; }
      // fórmula ainda não desenhada: espera o MathJax
      ready.then((r) => {
        if (!r.mj) return toast(`LaTeX: ${r.error || 'could not draw the formula'}`);
        o.mj = r.mj;
        if (activeLayerOK() && addNew([o])) created();
      });
    },
    cancel() { g.remove(); clearGuides(); net.draft(null); },
  };
  return me;
}

// ----------------------------------------------------------- curva de Bézier
// Desenhar: cada toque põe um ponto; arrastar ao pôr o ponto puxa as alças (ponto curvo).
// Tocar de novo no último ponto termina; tocar no primeiro fecha a curva.

// (S.ui.bez: ver o estado, lá em cima)
let bezHint = false;

function drawBezier() {
  const n = S.ui.bez.nodes, count = n.length / 6;
  let d = count ? bezierPath(n, false) : '';
  if (count && S.ui.bez.hover && !S.ui.action) {
    const i = 6 * (count - 1);
    d += `C${n[i + 4]} ${n[i + 5]} ${r2(S.ui.bez.hover.x)} ${r2(S.ui.bez.hover.y)} ${r2(S.ui.bez.hover.x)} ${r2(S.ui.bez.hover.y)}`;
  }
  S.ui.bez.path.setAttribute('d', d);
  queueOverlay();
  if (count >= 2) net.draft({ type: 'bezier', ...styleFor('path'), nodes: n.slice(), closed: false, ...bezBox(n.slice(), false) });
}

function nodeMark(parent, p, key, { round = false, on = false, big = false } = {}) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-n': key }, parent);
  el('circle', { r: 15, fill: 'transparent' }, g); // área de toque
  if (round) el('circle', { r: 5, fill: on ? BLUE : 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
  else el('rect', { x: -5, y: -5, width: 10, height: 10, fill: on ? BLUE : 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
  if (big) el('circle', { r: 11, fill: 'none', stroke: BLUE, 'stroke-width': 2 }, g);
}

function handleLines(W, i) {
  const a = toScreen({ x: W[i], y: W[i + 1] });
  for (const k of [2, 4]) {
    const h = toScreen({ x: W[i + k], y: W[i + k + 1] });
    el('line', { x1: a.x, y1: a.y, x2: h.x, y2: h.y, stroke: BLUE, 'stroke-width': 1.3, class: 'nohit' }, ov.sel);
  }
}

// marcas na tela: da curva em construção, ou dos pontos de uma curva em edição
function drawBezierMarks() {
  if (S.ui.bez) {
    const n = S.ui.bez.nodes, count = n.length / 6, g = el('g', { class: 'nohit' }, ov.sel);
    if (count) {
      const last = 6 * (count - 1);
      handleLines(n, last);
      for (const k of [2, 4]) nodeMark(g, toScreen({ x: n[last + k], y: n[last + k + 1] }), 'x', { round: true });
    }
    for (let i = 0; i < count; i++) nodeMark(g, toScreen({ x: n[6 * i], y: n[6 * i + 1] }), 'x', { on: i === count - 1, big: i === 0 && count >= 2 });
  }
  if (!S.ui.nodeEdit) return;
  const o = S.doc.objects[S.ui.nodeEdit.id];
  if (!o || o.type !== 'bezier') { S.ui.nodeEdit = null; return; }
  const W = bezierWorld(o), count = W.length / 6;
  el('path', {
    d: bezierSegments(W, o.closed, o.parts).map((s) => { const p = [0, 2, 4, 6].map((k) => toScreen({ x: s[k], y: s[k + 1] })); return `M${r2(p[0].x)} ${r2(p[0].y)}C${r2(p[1].x)} ${r2(p[1].y)} ${r2(p[2].x)} ${r2(p[2].y)} ${r2(p[3].x)} ${r2(p[3].y)}`; }).join(''),
    fill: 'none', stroke: BLUE, 'stroke-width': 1, class: 'nohit',
  }, ov.sel);
  const act = S.ui.nodeEdit.active;
  if (act !== null && act < count) {
    handleLines(W, 6 * act);
    nodeMark(ov.sel, toScreen({ x: W[6 * act + 2], y: W[6 * act + 3] }), 'i' + act, { round: true });
    nodeMark(ov.sel, toScreen({ x: W[6 * act + 4], y: W[6 * act + 5] }), 'o' + act, { round: true });
  }
  for (let i = 0; i < count; i++) nodeMark(ov.sel, toScreen({ x: W[6 * i], y: W[6 * i + 1] }), 'a' + i, { on: i === act });
  if (act !== null && act < count) {
    // ao lado do ponto em destaque, a bolinha vermelha com "−": tocar nela remove o ponto.
    // Fica para o lado de fora da curva (longe dos vizinhos), onde não cobre as alças.
    const P = (j) => toScreen({ x: W[6 * j], y: W[6 * j + 1] });
    const rg = ringOf(o, act), shut = o.closed || !!o.parts, j = act - rg.s;
    const p = P(act), prev = j > 0 ? P(act - 1) : shut ? P(rg.s + rg.c - 1) : null, next = j < rg.c - 1 ? P(act + 1) : shut ? P(rg.s) : null;
    const un = (a) => { const l = Math.hypot(p.x - a.x, p.y - a.y); return l > 0.5 ? { x: (p.x - a.x) / l, y: (p.y - a.y) / l } : { x: 0, y: 0 }; };
    const a = prev ? un(prev) : { x: 0, y: 0 }, b = next ? un(next) : { x: 0, y: 0 };
    let dx = a.x + b.x, dy = a.y + b.y;
    if (Math.hypot(dx, dy) < 0.35) { // vizinhos em lados opostos (ponto no meio de um trecho reto ou suave): sai de lado
      const t = prev && next ? { x: next.x - prev.x, y: next.y - prev.y } : { x: 1, y: 1 };
      dx = t.y; dy = -t.x;
      if (dy > 0) { dx = -dx; dy = -dy; } // de preferência para cima
    }
    const l = Math.hypot(dx, dy) || 1;
    const g = el('g', { transform: `translate(${r2(p.x + (dx / l) * 26)} ${r2(p.y + (dy / l) * 26)})`, 'data-n': 'd' + act }, ov.sel);
    el('title', null, g).textContent = 'Remove this point';
    el('circle', { r: 14, fill: 'transparent' }, g); // área de toque
    el('circle', { r: 9, fill: '#e03131', stroke: 'white', 'stroke-width': 1.5 }, g);
    el('path', { d: 'M-4.5 0 H4.5', stroke: 'white', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, g);
  }
}

function bezierAction(e) {
  if (!S.ui.bez) {
    if (!activeLayerOK()) return null;
    S.ui.bez = { nodes: [], hover: null, g: el('g', null, G.drafts), tool: isPointTool(S.tool) ? S.tool : 'bezier' };
    const st = styleFor('path');
    S.ui.bez.path = el('path', { ...spec({ id: 'x', type: 'line', x1: 0, y1: 0, x2: 0, y2: 0, layer: 'x', z: 0, ...st, op: 1 }).els[0].a, d: '' }, S.ui.bez.g);
    if (draftOp(st) < 1) S.ui.bez.g.setAttribute('opacity', draftOp(st));
    if (!bezHint) { bezHint = true; toast('Tap the last point again to finish; tap the first one to close'); }
    showInfo(); // o painel Info ganha os botões de terminar (tablet não tem Enter)
  }
  const corners = S.ui.bez.tool !== 'bezier';
  const n = S.ui.bez.nodes, count = n.length / 6;
  const near = (i) => { const p = toScreen({ x: n[6 * i], y: n[6 * i + 1] }); return Math.hypot(p.x - e.clientX, p.y - e.clientY) < 14; };
  const idle = (up) => ({ move() {}, up, cancel() {} });
  if (count >= 2 && near(0)) return idle(() => finishBezier(true));
  if (count >= 1 && near(count - 1)) return idle(() => finishBezier(false));
  // onde o ponto cai: na grade, se ligada; com Shift na polilinha, em ângulos de 15° a partir do anterior
  const spot = (ev) => {
    const q = toWorld(ev.clientX, ev.clientY);
    return corners && ev.shiftKey && i >= 6 ? snapAngle({ x: n[i - 6], y: n[i - 5] }, q) : snapPt(q);
  };
  const i = n.length, p = spot(e), x = r2(p.x), y = r2(p.y);
  n.push(x, y, x, y, x, y);
  S.ui.bez.hover = null;
  drawBezier();
  return {
    move(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      if (corners) { // canto: arrastar só ajusta onde o ponto fica
        const q = spot(ev), qx = r2(q.x), qy = r2(q.y);
        for (let k = 0; k < 6; k += 2) { n[i + k] = qx; n[i + k + 1] = qy; }
        return drawBezier();
      }
      const q = toWorld(ev.clientX, ev.clientY);
      n[i + 4] = r2(q.x); n[i + 5] = r2(q.y); // alça de saída segue o dedo
      n[i + 2] = r2(2 * x - q.x); n[i + 3] = r2(2 * y - q.y); // a de entrada espelha
      drawBezier();
    },
    up() { drawBezier(); },
    cancel() { n.length = i; if (n.length) drawBezier(); else cancelBezier(); },
  };
}

export function cancelBezier() {
  if (!S.ui.bez) return;
  S.ui.bez.g.remove();
  S.ui.bez = null;
  net.draft(null);
  queueOverlay();
  showInfo();
}

export function popBezier() {
  S.ui.bez.nodes.length = Math.max(0, S.ui.bez.nodes.length - 6);
  if (S.ui.bez.nodes.length) drawBezier(); else cancelBezier();
}

export function finishBezier(closed) {
  if (!S.ui.bez) return;
  const nodes = S.ui.bez.nodes.slice();
  if (nodes.length < 18) closed = false; // com dois pontos não há o que fechar
  cancelBezier();
  if (nodes.length < 12) return; // um ponto só não é curva
  const st = styleFor(closed ? 'rect' : 'path');
  const o = { id: uid(), type: 'bezier', ...newProps(), ...st, nodes, closed, ...bezBox(nodes, closed) };
  if (addNew([o])) select([o.id]); // a curva nova fica selecionada, com os dados no Info
}

// ---- edição dos pontos (dois toques numa curva, com a seta)

// (S.ui.nodeEdit: ver o estado, lá em cima)
let lastNodeTap = { t: 0, key: '' };

// objetos que têm pontos para editar: curvas e polilinhas ("bezier") e traços de caneta
const hasPoints = (o) => !!o && (o.type === 'bezier' || (o.type === 'path' && o.pts.length >= 4));

// Um traço de caneta tem centenas de pontos; para editar, ele vira uma curva com poucos
// (ajuste de Schneider, com a folga de 1,5 px na tela). Fica quase igual, e é um passo do desfazer.
function strokeToCurve(o) {
  const W = pathPoints(o);
  if (o.rot) {
    const c = boxCenter(localBox(o));
    for (let i = 0; i < W.length; i += 2) { const p = rotatePoint({ x: W[i], y: W[i + 1] }, c, o.rot); W[i] = p.x; W[i + 1] = p.y; }
  }
  const nodes = strokeToNodes(W, 1.5 / S.view.k);
  if (!nodes || nodes.length > 11994) return false;
  const next = { id: o.id, type: 'bezier', closed: false, ...pick(o, ['layer', 'z', 'stroke', 'sw', 'dash', 'dl', 'dg', 'op', 'so']), fill: 'none', ...nodesPatch(nodes, false) };
  if (o.group) next.group = o.group;
  return exec([{ k: 'del', id: o.id }, { k: 'add', o: next }]) && S.doc.objects[o.id]?.type === 'bezier';
}

export function enterNodeEdit(id) {
  const o = S.doc.objects[id];
  if (!hasPoints(o)) return;
  if (isLive(o) && focus?.shape) return setLevel(id); // já na aba das formas: abre aquele nível aqui mesmo
  if (isLive(o)) return openShapeTab(id); // forma combinada: as formas dela se editam na aba própria
  let converted = false;
  if (o.type === 'path') {
    if (!strokeToCurve(o)) return toast('This stroke cannot be turned into an editable curve');
    converted = true;
  }
  if (isPoly(o)) exec(curveOps(o)); // mexer nos pontos desfaz o "regular": vira curva comum
  select([]);
  S.ui.nodeEdit = { id, active: null };
  S.sel = new Set([id]); // só ela, mesmo que pertença a um grupo
  selectionChanged();
  toast(converted ? 'The pen stroke is now a curve with few points: drag them, add or remove' : 'Drag the points; the Info panel adds and removes them');
}

export function leaveNodeEdit() {
  if (!S.ui.nodeEdit) return;
  const id = S.ui.nodeEdit.id;
  S.ui.nodeEdit = null;
  select(S.doc.objects[id] ? [id] : []);
}

// os nós em coordenadas do desenho, já com o tamanho e a rotação aplicados
function bezierWorld(o) {
  const n = bezierNodes(o);
  if (!o.rot) return n;
  const c = boxCenter(localBox(o));
  for (let i = 0; i < n.length; i += 2) {
    const p = rotatePoint({ x: n[i], y: n[i + 1] }, c, o.rot);
    n[i] = p.x; n[i + 1] = p.y;
  }
  return n;
}

// grava nós novos: a caixa é recalculada e a rotação fica embutida nos pontos
export const nodesPatch = (W, closed, parts) => {
  const nodes = W.map(r2);
  return { nodes, ...(parts ? { parts } : {}), ...bezBox(nodes, closed, parts), rot: 0 };
};
const NODE_KEYS = (o) => (o.parts ? ['nodes', 'parts', 'x', 'y', 'w', 'h', 'rot'] : ['nodes', 'x', 'y', 'w', 'h', 'rot']);
// o contorno ({ s: primeiro nó, c: quantos }) a que pertence o nó i
const ringOf = (o, i) => bezierRings(o.nodes.length / 6, o.parts).find((r) => i >= r.s && i < r.s + r.c) || { s: 0, c: o.nodes.length / 6 };

// reto ↔ curvo
function toggleSmooth(W, i, closed, parts) {
  const a = 6 * i, x = W[a], y = W[a + 1];
  const corner = Math.hypot(W[a + 2] - x, W[a + 3] - y) < 0.01 && Math.hypot(W[a + 4] - x, W[a + 5] - y) < 0.01;
  if (!corner) { W[a + 2] = W[a + 4] = x; W[a + 3] = W[a + 5] = y; return; }
  // vizinhos dentro do mesmo contorno
  const rg = bezierRings(W.length / 6, parts).find((r) => i >= r.s && i < r.s + r.c), count = rg.c, li = i - rg.s;
  const at = (j) => (closed || parts ? ((j % count) + count) % count : j);
  const pi = at(li - 1), ni = at(li + 1);
  const prev = pi >= 0 && pi < count && pi !== li ? { x: W[6 * (rg.s + pi)], y: W[6 * (rg.s + pi) + 1] } : null;
  const next = ni >= 0 && ni < count && ni !== li ? { x: W[6 * (rg.s + ni)], y: W[6 * (rg.s + ni) + 1] } : null;
  const from = prev || { x, y }, to = next || { x, y };
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1, ux = (to.x - from.x) / len, uy = (to.y - from.y) / len;
  const hi = prev ? Math.hypot(x - prev.x, y - prev.y) / 3 : 0, lo = next ? Math.hypot(next.x - x, next.y - y) / 3 : 0;
  W[a + 2] = x - ux * hi; W[a + 3] = y - uy * hi;
  W[a + 4] = x + ux * lo; W[a + 5] = y + uy * lo;
}

function nodeAction(kind, i, e) {
  const o = S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return null;
  const tx = beginTx([o.id], NODE_KEYS);
  const W0 = bezierWorld(o), a = 6 * i, start = toWorld(e.clientX, e.clientY);
  S.ui.nodeEdit.active = i;
  queueOverlay();
  let moved = false;
  return {
    move(ev) {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      moved = true;
      const p = toWorld(ev.clientX, ev.clientY);
      let dx = p.x - start.x, dy = p.y - start.y;
      const W = W0.slice();
      if (kind === 'a') {
        if (snapStep()) { dx = snapN(W0[a] + dx) - W0[a]; dy = snapN(W0[a + 1] + dy) - W0[a + 1]; } // a âncora gruda na grade
        for (let k = 0; k < 6; k += 2) { W[a + k] += dx; W[a + k + 1] += dy; }
      } else {
        const me = kind === 'i' ? 2 : 4, other = kind === 'i' ? 4 : 2;
        W[a + me] += dx; W[a + me + 1] += dy;
        // a alça oposta fica alinhada (ponto suave), mantendo o próprio comprimento; Alt solta
        const ol = Math.hypot(W0[a + other] - W0[a], W0[a + other + 1] - W0[a + 1]);
        const ml = Math.hypot(W[a + me] - W[a], W[a + me + 1] - W[a + 1]);
        if (!ev.altKey && ol > 0.01 && ml > 0.01) {
          W[a + other] = W[a] - ((W[a + me] - W[a]) / ml) * ol;
          W[a + other + 1] = W[a + 1] - ((W[a + me + 1] - W[a + 1]) / ml) * ol;
        }
      }
      if (S.doc.objects[o.id]) transient([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
    },
    up() {
      if (moved) return tx.commit();
      const now = performance.now(), key = kind + i;
      if (kind === 'a' && lastNodeTap.key === key && now - lastNodeTap.t < 450) {
        lastNodeTap = { t: 0, key: '' };
        const W = W0.slice();
        toggleSmooth(W, i, o.closed, o.parts);
        exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
      } else lastNodeTap = { t: now, key };
    },
    cancel() { tx.revert(); },
  };
}

// toque na própria curva em edição: dois toques criam um ponto ali
function curveTapAction(e) {
  return {
    move() {},
    up(ev) {
      const now = performance.now();
      if (lastNodeTap.key !== 'curve' || now - lastNodeTap.t > 450) { lastNodeTap = { t: now, key: 'curve' }; return; }
      lastNodeTap = { t: 0, key: '' };
      const o = S.doc.objects[S.ui.nodeEdit.id];
      if (!o || o.nodes.length >= 11994) return;
      const W = bezierWorld(o), p = toWorld(ev.clientX, ev.clientY), segs = bezierSegments(W, o.closed, o.parts);
      let best = { d: Infinity, s: 0, t: 0.5 };
      segs.forEach((s, si) => {
        for (let k = 1; k < 40; k++) {
          const t = k / 40, d = Math.hypot(cubicAt(s[0], s[2], s[4], s[6], t) - p.x, cubicAt(s[1], s[3], s[5], s[7], t) - p.y);
          if (d < best.d) best = { d, s: si, t };
        }
      });
      splitSegment(o, W, segs, best.s, best.t);
    },
    cancel() {},
  };
}

// põe um ponto novo no trecho `si`, na posição t, sem mudar a forma (de Casteljau)
function splitSegment(o, W, segs, si, t) {
  const s = segs[si], L = (u, v) => u + (v - u) * t;
  const ax = L(s[0], s[2]), ay = L(s[1], s[3]), bx = L(s[2], s[4]), by = L(s[3], s[5]), cx = L(s[4], s[6]), cy = L(s[5], s[7]);
  const dx = L(ax, bx), dy = L(ay, by), ex = L(bx, cx), ey = L(by, cy), fx = L(dx, ex), fy = L(dy, ey);
  const ref = bezierSegRefs(W.length / 6, o.closed, o.parts)[si], i0 = 6 * ref.a, i1 = 6 * ref.b;
  W[i0 + 4] = ax; W[i0 + 5] = ay;
  W[i1 + 2] = cx; W[i1 + 3] = cy;
  W.splice(i0 + 6, 0, fx, fy, dx, dy, ex, ey); // o ponto novo entra logo depois de ref.a, no mesmo contorno
  S.ui.nodeEdit.active = ref.a + 1;
  const parts = o.parts && o.parts.map((n, k) => (k === ref.r ? n + 1 : n));
  exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, parts) }]);
}

// ---- os botões do painel Info para os pontos (no tablet não há tecla de apagar nem dois cliques fáceis)

// ponto novo no meio do trecho que sai do ponto em destaque (sem destaque: no trecho mais comprido)
export function addNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (o.nodes.length >= 11994) return toast('This curve already has too many points');
  const W = bezierWorld(o), segs = bezierSegments(W, o.closed, o.parts), act = S.ui.nodeEdit.active;
  if (!segs.length) return;
  const refs = bezierSegRefs(W.length / 6, o.closed, o.parts);
  let si = 0;
  if (act !== null) { si = refs.findIndex((r) => r.a === act); if (si < 0) si = Math.max(0, refs.findIndex((r) => r.b === act)); }
  if (act === null) {
    let best = -1;
    segs.forEach((s, i) => { const d = Math.hypot(s[6] - s[0], s[7] - s[1]); if (d > best) { best = d; si = i; } });
  }
  splitSegment(o, W, segs, si, 0.5);
}

// tira o nó i. Numa curva de vários contornos, um contorno que ficaria com menos de três
// pontos sai inteiro (um furo some, por exemplo). Devolve o patch, ou null se não dá.
function dropNode(o, i) {
  const W = bezierWorld(o), rings = bezierRings(W.length / 6, o.parts);
  if (rings.length > 1) {
    const k = rings.findIndex((r) => i >= r.s && i < r.s + r.c), r = rings[k], parts = o.parts.slice();
    if (r.c <= 3) { W.splice(6 * r.s, 6 * r.c); parts.splice(k, 1); toast('That outline was removed'); }
    else { W.splice(6 * i, 6); parts[k]--; }
    return nodesPatch(W, o.closed, parts);
  }
  if (W.length / 6 <= (o.closed ? 3 : 2)) { toast(o.closed ? 'A closed shape needs at least three points' : 'A line needs at least two points'); return null; }
  W.splice(6 * i, 6);
  return nodesPatch(W, o.closed, o.parts);
}

export function removeNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null) return toast('Tap a point first, then remove it');
  const p = dropNode(o, S.ui.nodeEdit.active);
  if (!p) return;
  S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id: o.id, p }]);
}

export function smoothNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null) return toast('Tap a point first');
  const W = bezierWorld(o);
  toggleSmooth(W, S.ui.nodeEdit.active, o.closed, o.parts);
  exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
}

// abrir ↔ fechar a forma (fechada, ela aceita preenchimento)
export function toggleClosed() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (bezierRings(o.nodes.length / 6, o.parts).length > 1) return toast('A shape with holes or several pieces stays closed');
  if (!o.closed && o.nodes.length < 18) return toast('A closed shape needs at least three points');
  exec([{ k: 'set', id: o.id, p: { closed: !o.closed, ...nodesPatch(bezierWorld(o), !o.closed) } }]);
  panels.info.refresh();
  refreshStyles();
}

function deleteNode() {
  const o = S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null || o.nodes.length <= 12) { exec([{ k: 'del', id: o.id }]); return select([]); } // sem ponto em destaque (ou só 2 pontos): apaga a curva
  const p = dropNode(o, S.ui.nodeEdit.active);
  if (!p) return;
  S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id: o.id, p }]);
}

// --------------------------------------------------------------- ponteiros
// Caneta e mouse desenham. Dois dedos fazem zoom e movem a tela. Depois que uma
// caneta aparece, um dedo sozinho também só move a tela (não risca sem querer).

const pointers = new Map(); // toques no canvas
// (S.ui.action, S.ui.actionPointer, S.ui.actionType: ver o estado, lá em cima)
// (S.ui.pinch, S.ui.uiDrag, S.ui.spaceDown: ver o estado, lá em cima)

export function cancelAction() {
  if (S.ui.action) S.ui.action.cancel();
  S.ui.action = null;
  S.ui.actionPointer = null;
}

function startAction(e) {
  let tool = S.tool;
  if (e.button === 1 || S.ui.spaceDown) tool = 'pan';
  else if (e.pointerType === 'touch' && !S.fingerDraws) tool = 'pan';
  else if (e.pointerType === 'pen' && (e.button === 5 || e.buttons & 32)) tool = 'eraser'; // borracha da caneta
  else if (e.button !== 0) return null;
  if (S.ui.pickingStyle && tool !== 'pan' || S.ui.pickingStyle && e.pointerType === 'touch') return pickStyleAction(e);
  if (S.ui.pickingObject && tool !== 'pan' || S.ui.pickingObject && e.pointerType === 'touch') return pickObjectAction(e);
  const pt = toWorld(e.clientX, e.clientY);
  switch (tool) {
    case 'pan': return panAction(e);
    case 'select': return selectAction(e);
    case 'pen': return penAction(e, pt);
    case 'eraser': return eraserAction(e);
    case 'text':
    case 'tex': return textAction(tool);
    case 'polyline':
    case 'bezier': return bezierAction(e);
    default: return shapeAction(tool, e, pt);
  }
}

function startPinch() {
  const [a, b] = [...pointers.values()].filter((p) => p.type === 'touch');
  S.ui.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, view: S.view };
}

const HOLD_MS = 450; // dedo parado esse tempo = "segurar"

svg.addEventListener('pointerdown', (e) => {
  if (S.ui.editing) closeEditor(true);
  if (S.ui.popup && !S.ui.popup.contains(e.target)) {
    // toque fora do menu só fecha o menu (não risca o desenho)
    e.preventDefault();
    closePopup();
    return;
  }
  if (S.ui.styleMove) { e.preventDefault(); finishStyleMove(e); return; }
  const h = findUI(e.target);
  if (h) {
    e.preventDefault();
    if (S.ui.uiDrag) {
      // um gesto anterior que nunca terminou (o "soltar" se perdeu: outra janela, menu do sistema,
      // tela cheia...) deixaria todas as paletas e aletas surdas. O mesmo ponteiro descendo de novo,
      // ou um primeiro dedo novo, prova que aquele gesto acabou: ele é cancelado e este segue.
      if (e.pointerId !== S.ui.uiDrag.id && !e.isPrimary) return; // segundo dedo enquanto o primeiro arrasta
      clearTimeout(S.ui.uiDrag.timer);
      const old = S.ui.uiDrag;
      S.ui.uiDrag = null;
      old.h.cancel?.();
    }
    const d = (S.ui.uiDrag = { id: e.pointerId, h, x: e.clientX, y: e.clientY, moved: false, held: false, ev: e });
    if (h.hold) {
      d.timer = setTimeout(() => {
        if (S.ui.uiDrag !== d || d.moved) return;
        d.held = true; // o resto deste gesto não conta mais como toque nem como arrasto
        // ...a não ser que o segurar comece um arrasto (aleta que volta a ser paleta)
        if (h.hold(d.ev) === 'drag') { d.held = false; d.moved = true; }
      }, HOLD_MS);
    }
    try { svg.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
    h.down?.(e);
    return;
  }
  e.preventDefault();
  try { svg.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (e.pointerType === 'pen' && S.fingerDraws) {
    S.fingerDraws = false;
    actionButtons.finger?.setActive(false);
    toast('Pen detected: the finger now pans and the pen draws');
  }
  const touches = [...pointers.values()].filter((p) => p.type === 'touch').length;
  if (e.pointerType === 'touch' && touches === 2 && S.ui.actionType !== 'pen') {
    cancelAction(); // o primeiro dedo tinha começado algo: desfaz e vira zoom
    startPinch();
    return;
  }
  if (S.ui.pinch || S.ui.action) return; // palma da mão apoiada enquanto a caneta desenha: ignora
  setEraseHover(new Set());
  S.ui.action = startAction(e);
  if (S.ui.action) { S.ui.actionPointer = e.pointerId; S.ui.actionType = e.pointerType; }
});

// Salto impossível do ponteiro: com o app em tela cheia no macOS, perto do alto da tela, chega às
// vezes um "pointermove" falso centenas de pixels longe, e logo depois o ponteiro volta. Esse
// salto transformava o toque numa aleta em arrasto (a aleta não abria) e fazia a paleta pular.
// Um salto grande só vale quando o movimento seguinte confirma que o ponteiro está mesmo lá.
const JUMP = 200;
const lastPos = new Map(); // ponteiro apertado → { x, y, odd: salto ainda não confirmado }
window.addEventListener('pointerdown', (e) => lastPos.set(e.pointerId, { x: e.clientX, y: e.clientY, odd: null }), true);
for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => {
  const q = lastPos.get(e.pointerId);
  // soltou lá onde o salto tinha levado: o salto era de verdade (movimento muito rápido) e entra antes do soltar
  if (q?.odd && t === 'pointerup' && Math.hypot(e.clientX - q.odd.x, e.clientY - q.odd.y) < JUMP) {
    svg.dispatchEvent(new PointerEvent('pointermove', { pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, clientX: q.odd.x, clientY: q.odd.y, buttons: 1, pressure: e.pressure || 0.5, tiltX: e.tiltX, tiltY: e.tiltY }));
  }
  lastPos.delete(e.pointerId);
}, true);
function bogusMove(e) {
  const q = lastPos.get(e.pointerId);
  if (!q) return false;
  const x = e.clientX, y = e.clientY;
  if (q.odd) {
    const ok = Math.hypot(x - q.odd.x, y - q.odd.y) < JUMP; // o ponteiro continuou lá: o salto era de verdade
    q.odd = null;
    if (!ok && Math.hypot(x - q.x, y - q.y) > JUMP) { q.odd = { x, y }; return true; }
  } else if (Math.hypot(x - q.x, y - q.y) > JUMP) { q.odd = { x, y }; return true; }
  q.x = x;
  q.y = y;
  return false;
}

svg.addEventListener('pointermove', (e) => {
  if (bogusMove(e)) return;
  if (S.ui.uiDrag && e.pointerId === S.ui.uiDrag.id) {
    const dx = e.clientX - S.ui.uiDrag.x, dy = e.clientY - S.ui.uiDrag.y;
    S.ui.uiDrag.ev = e;
    if (S.ui.uiDrag.held) return;
    if (!S.ui.uiDrag.moved && Math.hypot(dx, dy) > 8) { S.ui.uiDrag.moved = true; clearTimeout(S.ui.uiDrag.timer); }
    S.ui.uiDrag.h.move?.(e, dx, dy, S.ui.uiDrag.moved);
    return;
  }
  const p = pointers.get(e.pointerId);
  if (p) { p.x = e.clientX; p.y = e.clientY; }
  if (S.ui.pinch) {
    const t = [...pointers.values()].filter((q) => q.type === 'touch');
    if (t.length < 2) return;
    const [a, b] = t;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const v0 = S.ui.pinch.view, k = clamp((v0.k * d) / S.ui.pinch.d, 0.05, 40);
    // o ponto do desenho que estava entre os dedos continua entre os dedos
    const wx = (S.ui.pinch.cx - v0.x) / v0.k, wy = (S.ui.pinch.cy - v0.y) / v0.k;
    setView({ k, x: cx - wx * k, y: cy - wy * k });
    return;
  }
  if (e.pointerType !== 'touch' || S.ui.action) net.cursor(toWorld(e.clientX, e.clientY));
  if (S.ui.bez && !S.ui.action && e.pointerType !== 'touch') { S.ui.bez.hover = toWorld(e.clientX, e.clientY); drawBezier(); } // elástico até o ponteiro
  if (S.ui.action && e.pointerId === S.ui.actionPointer) {
    S.ui.action.move(e);
    keepAllAway({ x: e.clientX, y: e.clientY }); // Info, Shapes e Result saem do caminho do arrasto (objeto, ponto, alça, desenho)
  } else if (!S.ui.uiDrag) updateEraseHover(e);
  refreshCursor(e);
});

function pointerEnd(e, cancelled) {
  if (S.ui.uiDrag && e.pointerId === S.ui.uiDrag.id) {
    const d = S.ui.uiDrag;
    S.ui.uiDrag = null;
    clearTimeout(d.timer);
    if (cancelled || d.held) d.h.cancel?.();
    else {
      d.h.up?.(e, d.moved);
      if (!d.moved) d.h.tap?.(e);
    }
    return;
  }
  pointers.delete(e.pointerId);
  if (S.ui.action && e.pointerId === S.ui.actionPointer) {
    const a = S.ui.action;
    S.ui.action = null;
    S.ui.actionPointer = null;
    S.ui.actionType = null;
    if (cancelled) a.cancel(); else a.up(e);
    placePdfHandle(); // a alça "PDF" some durante o gesto
  }
  if (S.ui.pinch && ![...pointers.values()].some((p) => p.type === 'touch')) S.ui.pinch = null;
  updateEraseHover(cancelled ? null : e); // o que ficou debaixo da borracha depois de apagar
  refreshCursor(e);
}
svg.addEventListener('pointerleave', () => setEraseHover(new Set()));
svg.addEventListener('pointerup', (e) => pointerEnd(e, false));
svg.addEventListener('pointercancel', (e) => pointerEnd(e, true));
// o "soltar" que caiu fora do svg (a captura do ponteiro se perdeu): termina o gesto do mesmo jeito
for (const [t, c] of [['pointerup', false], ['pointercancel', true]]) window.addEventListener(t, (e) => { if (!svg.contains(e.target) && (S.ui.uiDrag?.id === e.pointerId || S.ui.actionPointer === e.pointerId || pointers.has(e.pointerId))) pointerEnd(e, c); });
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault());

svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) return zoomAt(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY, -60, 60) * 0.01));
  const unit = e.deltaMode === 1 ? 16 : 1;
  let dx = e.deltaX * unit, dy = e.deltaY * unit;
  if (e.shiftKey && !dx) { dx = dy; dy = 0; }
  setView({ k: S.view.k, x: S.view.x - dx, y: S.view.y - dy });
}, { passive: false });

// --------------------------------------------------------- caixa de texto
// Único pedaço que não é SVG: um <textarea> por cima, só enquanto se digita.

// (S.ui.editing: ver o estado, lá em cima)

// anchorBottom: em vez de crescer para baixo a partir de y, a caixa fica com a base presa nessa altura
export function openEditor({ x, y = 0, size, color = '#1e1e1e', value = '', single = false, width = null, mono = false, font = null, placeholder = '', anchorBottom = null, onInput = null, onTab = null, done }) {
  if (S.ui.editing) closeEditor(true);
  S.ui.editing = { done, single, width, anchorBottom, onInput, onTab, font: font && { ...font } };
  if (S.tool === 'text') showInfo(false); // texto novo: o Info mostra a letra enquanto se digita
  Object.assign(editor.style, {
    display: 'block', left: x + 'px', top: y + 'px', fontSize: size + 'px',
    color: color === '#ffffff' ? '#888' : color,
    fontFamily: mono ? 'ui-monospace, Menlo, Consolas, monospace' : font ? FONT_FAMILIES[font.family] : '',
    fontWeight: font?.bold ? 'bold' : '', fontStyle: font?.italic ? 'italic' : '',
    borderColor: '',
  });
  editor.placeholder = placeholder;
  editor.rows = 1;
  editor.value = value;
  fitEditor();
  editor.focus({ preventScroll: true });
  if (single) editor.select();
  queueOverlay();
}

function fitEditor() {
  const size = parseFloat(editor.style.fontSize);
  if (S.ui.editing.width) editor.style.width = S.ui.editing.width + 'px';
  else { editor.style.width = '10px'; editor.style.width = Math.max(editor.scrollWidth + size, size * 3) + 'px'; }
  editor.style.height = '10px';
  editor.style.height = editor.scrollHeight + 2 + 'px';
  if (S.ui.editing.anchorBottom !== null) editor.style.top = Math.max(4, S.ui.editing.anchorBottom - editor.offsetHeight) + 'px';
}

function closeEditor(commit) {
  if (!S.ui.editing) return;
  const e = S.ui.editing;
  S.ui.editing = null;
  if (S.tool === 'text') showInfo(false);
  editor.style.display = 'none';
  editor.blur();
  e.done(commit ? editor.value : null, e.font);
  queueOverlay();
}

editor.addEventListener('input', () => { fitEditor(); S.ui.editing?.onInput?.(editor.value); });
editor.addEventListener('blur', () => closeEditor(true));
editor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') closeEditor(false);
  else if (e.key === 'Tab' && S.ui.editing?.onTab) { e.preventDefault(); const go = S.ui.editing.onTab; closeEditor(true); go(e.shiftKey); }
  else if (e.key === 'Enter' && (S.ui.editing?.single || e.ctrlKey || e.metaKey)) { e.preventDefault(); closeEditor(true); }
  else if (S.ui.editing?.font && (e.ctrlKey || e.metaKey) && !e.altKey && /^[bi]$/i.test(e.key)) {
    // negrito / itálico do texto inteiro enquanto se digita
    e.preventDefault();
    const key = e.key.toLowerCase() === 'b' ? 'bold' : 'italic';
    S.ui.editing.font[key] = !S.ui.editing.font[key];
    editor.style.fontWeight = S.ui.editing.font.bold ? 'bold' : '';
    editor.style.fontStyle = S.ui.editing.font.italic ? 'italic' : '';
    fitEditor();
  }
});

function editText(o, at) {
  const size = o ? o.size : S.text.size;
  const st = o || styleFor('text');
  const pos = toScreen(o || at);
  const node = o && nodes.get(o.id);
  if (node) node.setAttribute('visibility', 'hidden');
  openEditor({
    x: pos.x - 3, y: pos.y - size * S.view.k * 0.1, size: size * S.view.k, color: st.stroke, value: o ? o.text : '',
    font: o ? textFont(o) : { family: S.text.font, bold: S.text.bold, italic: S.text.italic },
    done(value, font) {
      if (node) node.removeAttribute('visibility');
      if (value === null) return;
      const text = value.replace(/\s+$/, '');
      const f0 = o ? textFont(o) : null;
      if (o) {
        if (!S.doc.objects[o.id]) return;
        const p = {};
        if (text !== o.text) p.text = text;
        if (font.bold !== f0.bold) p.bold = font.bold;
        if (font.italic !== f0.italic) p.italic = font.italic;
        if (!text.trim()) { exec([{ k: 'del', id: o.id }]); select([]); }
        else if (Object.keys(p).length) exec([{ k: 'set', id: o.id, p }]);
      } else if (text.trim()) {
        const n = { id: uid(), type: 'text', ...newProps(), x: r2(at.x), y: r2(at.y), size, text, ...styleFor('text'), ...textStyleNew(), ...(font.bold ? { bold: true } : {}), ...(font.italic ? { italic: true } : {}) };
        if (!font.bold) delete n.bold;
        if (!font.italic) delete n.italic;
        if (addNew([n])) { leaveTextTool(); select([n.id], false); }
      }
    },
  });
}

// depois de criar um texto ou fórmula, a ferramenta volta para a seleção (a próxima tecla não
// vai parar num texto novo)
function leaveTextTool() { if (S.tool === 'text' || S.tool === 'tex') setTool('select'); }

// Fórmula LaTeX: digita-se o código numa caixa acima; a fórmula aparece desenhada
// embaixo, no lugar onde vai ficar, e é refeita a cada tecla.
function editTex(o, at, initial) {
  const size = o ? o.size : S.text.size;
  const st = o || styleFor('tex');
  const origin = o ? { x: o.x, y: o.y } : at;
  const node = o && nodes.get(o.id);
  if (node) node.setAttribute('visibility', 'hidden');
  const g = el('g', null, G.drafts);
  const fg = el('g', null, g);
  const errText = el('text', { fill: '#e03131', 'font-size': 13 / S.view.k }, g);
  const preview = { id: 'preview', type: 'tex', layer: S.layer, z: 0, x: origin.x, y: origin.y, size, rot: o?.rot || 0, stroke: st.stroke, fill: 'none', sw: 1, dash: 'solid', op: st.op, ...opGaps(st, false) };
  let last = o ? { src: o.tex, mj: o.mj } : { src: '' };
  let seq = 0, timer = 0;
  const show = (r) => {
    if (r.mj) { drawObject({ ...preview, tex: r.src, mj: r.mj }, fg); preview.mj = r.mj; }
    else if (!r.src) { fg.textContent = ''; fg._sig = null; preview.mj = null; }
    // com erro (fórmula pela metade), fica a última versão boa e o aviso em vermelho
    const h = preview.mj ? (preview.mj.vb[3] * size) / 1000 : 0;
    setAttrs(errText, { x: origin.x, y: origin.y + h + 18 / S.view.k });
    errText.textContent = r.error ? `LaTeX: ${r.error}` : '';
    if (S.ui.editing) editor.style.borderColor = r.error ? '#e03131' : '';
  };
  const render = async (value) => {
    const src = value.trim(), mine = ++seq;
    const r = src ? { src, ...(await renderTex(src)) } : { src };
    if (mine === seq) { last = r; if (g.isConnected) show(r); }
    return r;
  };
  if (o) show(last);
  const pos = toScreen(origin);
  openEditor({
    x: pos.x, anchorBottom: pos.y - 10, size: 16, mono: true, value: initial ?? (o ? o.tex : ''), placeholder: '\\frac{a}{b}',
    onInput(value) {
      clearTimeout(timer);
      timer = setTimeout(() => render(value), 120);
    },
    done(value) {
      clearTimeout(timer);
      const close = () => { g.remove(); if (node) node.removeAttribute('visibility'); };
      if (value === null) return close();
      const src = value.trim();
      if (!src) {
        close();
        if (o && S.doc.objects[o.id]) { exec([{ k: 'del', id: o.id }]); select([]); }
        return;
      }
      if (o && src === o.tex) return close();
      const commit = (r) => {
        close();
        if (!r.mj) {
          // código com erro: reabre a caixa para corrigir (Esc desiste)
          toast(`LaTeX: ${r.error}`);
          setTimeout(() => { if (!S.ui.editing) editTex(o, at, src); }, 0);
          return;
        }
        if (o) {
          if (S.doc.objects[o.id]) exec([{ k: 'set', id: o.id, p: { tex: src, mj: r.mj } }]);
        } else {
          const n = { id: uid(), type: 'tex', ...newProps(), x: r2(at.x), y: r2(at.y), size, tex: src, mj: r.mj, ...styleFor('tex') };
          if (addNew([n])) { leaveTextTool(); select([n.id], false); }
        }
      };
      if (last.src === src && (last.mj || last.error)) commit(last);
      else render(src).then(commit);
    },
  });
  if (initial !== undefined) render(initial);
}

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
const isPointTool = (t) => t === 'bezier' || t === 'polyline';

// ---- cursor do mouse: mostra o que o clique vai fazer: ver editor/cursor.js

// ---- paletas: o arranjo (quais existem, onde, que botões), arrastar botões e o menu: ver editor/palettes.js

// ---- botões de estilo (Copy style, conta-gotas): ver editor/style-buttons.js

// ---- botões de objeto (Copy object): ver editor/object-buttons.js

// ---- painel Info: setas, cantos, letras, polígono e os campos de posição, tamanho e ângulo: ver editor/info-panel.js


// ---- painel Styles: seção Pen e as paletas Styles (seções, ordem, grupos): ver editor/styles-panel.js

// ---- níveis: o painel Levels e levar a seleção para outro nível: ver editor/levels-panel.js

// ---- painéis Shapes e Result (as formas guardadas numa forma combinada): ver editor/shapes-panel.js

// ------------------------------------------------- indicadores e avisos

const chips = {};

function chipBg(parent, w, h) {
  return el('rect', { width: w, height: h, rx: h / 2, fill: 'var(--panel)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, parent);
}

function buildChips() {
  // embaixo à esquerda: sala, conexão e quem está online
  chips.room = el('g', null, G.top);
  chips.roomBg = chipBg(chips.room, 100, 34);
  chips.dot = el('circle', { cx: 17, cy: 17, r: 6 }, chips.room);
  chips.roomText = el('text', { x: 30, y: 21.5, 'font-size': 13, fill: 'var(--panel-text)', 'pointer-events': 'none' }, chips.room);
  chips.people = el('g', null, chips.room);
  el('title', null, chips.room).textContent = 'Tap to copy the link to this room';
  ui(chips.roomBg, {
    async tap() {
      try { await navigator.clipboard.writeText(location.href); toast('Room link copied'); }
      catch { toast(location.href); }
    },
  });
  // embaixo à direita: zoom
  chips.zoom = el('g', null, G.top);
  chipBg(chips.zoom, 132, 34);
  const zb = (x, name, f) => {
    const g = el('g', { transform: `translate(${x} 5)`, color: 'var(--panel-text)' }, chips.zoom);
    el('rect', { x: -5, y: -5, width: 34, height: 34, fill: 'transparent' }, g);
    g.appendChild(icon(name, { width: 2.4 }));
    ui(g, { tap: () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, f) });
  };
  zb(8, 'minus', 1 / 1.25);
  zb(100, 'plus', 1.25);
  chips.zoomText = el('text', { x: 66, y: 21.5, 'font-size': 13, fill: 'var(--panel-text)', 'text-anchor': 'middle' }, chips.zoom);
  const zt = el('rect', { x: 38, y: 0, width: 56, height: 34, fill: 'transparent' }, chips.zoom);
  el('title', null, zt).textContent = 'Back to 100%';
  ui(zt, { tap: () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / S.view.k) });
  if (focus) {
    // embaixo no meio: aviso de que esta aba mostra só um objeto, e o caminho de volta
    applyBg(); // sem cor de fundo escolhida, o papel desta aba fica levemente amarelado
    chips.focus = el('g', null, G.top);
    chips.focusBg = chipBg(chips.focus, 100, 34);
    chips.focusBg.setAttribute('fill', 'url(#gradOn)');
    chips.focusText = el('text', { x: 16, y: 21.5, 'font-size': 13, fill: 'var(--ink-on)', 'pointer-events': 'none' }, chips.focus);
    el('title', null, chips.focus).textContent = 'Tap to open the whole drawing in this tab';
    ui(chips.focusBg, { tap() { net.flush(); location.href = pageUrl({ room }); } });
  }
  chips.toast = el('g', { class: 'nohit', opacity: 0 }, G.top);
  chips.toastBg = el('rect', { height: 34, rx: 17, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, chips.toast);
  chips.toastText = el('text', { y: 21.5, 'font-size': 13, fill: 'var(--popup-text)', 'text-anchor': 'middle' }, chips.toast);
}

function avatar(parent, x, person, mine) {
  const g = el('g', { transform: `translate(${x} 17)` }, parent);
  el('title', null, g).textContent = mine ? `${person.name} (you) — tap to change your name` : person.name;
  el('circle', { r: 12, fill: person.color, stroke: 'white', 'stroke-width': mine ? 2.5 : 1 }, g);
  const t = el('text', { y: 4, 'font-size': 11, 'font-weight': 'bold', fill: 'white', 'text-anchor': 'middle', 'pointer-events': 'none' }, g);
  t.textContent = (person.name || '?').trim().slice(0, 2).toUpperCase();
  if (mine) {
    ui(g, {
      tap() {
        const m = g.getScreenCTM();
        openEditor({
          x: m.e - 14, y: m.f - 44, size: 15, value: S.me.name, single: true, width: 170,
          done(v) {
            if (!v || !v.trim()) return;
            S.me.name = v.trim().slice(0, 24);
            store.set('name', S.me.name);
            if (net.open) net.ws.send(JSON.stringify({ t: 'name', name: S.me.name }));
            updateChips();
          },
        });
      },
    });
  }
}

export function updateChips() {
  if (!chips.room) return;
  const H = window.innerHeight, W = window.innerWidth;
  chips.dot.setAttribute('fill', !S.online ? '#fa5252' : S.stale ? '#fd7e14' : '#40c057');
  chips.roomText.textContent = !S.online ? `${room} — ${LOCAL ? 'opening…' : 'offline'}` : S.stale ? `${room} — restart the server` : room;
  let x = 30 + chips.roomText.getComputedTextLength() + 22;
  chips.people.textContent = '';
  if (S.online) {
    avatar(chips.people, x, S.me, true);
    for (const p of S.peers.values()) { x += 28; avatar(chips.people, x, p, false); }
    x += 20;
  } else x -= 10;
  chips.roomBg.setAttribute('width', x);
  chips.room.setAttribute('transform', `translate(10 ${H - 44})`);
  chips.zoom.setAttribute('transform', `translate(${W - 142} ${H - 44})`);
  chips.zoomText.textContent = Math.round(S.view.k * 100) + '%';
  updateFocusChip();
}

let focusChipText = null;
function updateFocusChip() {
  if (!chips.focus) return;
  const n = Object.values(S.doc.objects).filter(inFocus).length;
  const text = (focus.missing ? 'The object in this tab was deleted' : focus.shape ? 'The shapes inside a combined shape' : focus.gid ? `This group only · ${n} objects` : 'This object only') + '  ·  show the whole drawing';
  if (text !== focusChipText) {
    focusChipText = chips.focusText.textContent = text;
    chips.focusBg.setAttribute('width', chips.focusText.getComputedTextLength() + 32);
  }
  const w = +chips.focusBg.getAttribute('width');
  chips.focus.setAttribute('transform', `translate(${Math.round((window.innerWidth - w) / 2)} ${window.innerHeight - 44})`);
}

let toastTimer = 0;
export function toast(text) {
  chips.toastText.textContent = text;
  const w = chips.toastText.getComputedTextLength() + 36;
  setAttrs(chips.toastBg, { x: -w / 2, width: w });
  // acima das paletas de baixo que passem pelo meio da tela
  let ty = window.innerHeight - 92;
  for (const s of S.ui.strips) {
    const b = s.back.getBoundingClientRect();
    if (b.top < ty + 17 && b.bottom > ty - 17 && b.left < (window.innerWidth + w) / 2 && b.right > (window.innerWidth - w) / 2) ty = Math.min(ty, b.top - 27);
  }
  chips.toast.setAttribute('transform', `translate(${window.innerWidth / 2} ${ty})`);
  chips.toast.setAttribute('opacity', 1);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => chips.toast.setAttribute('opacity', 0), 2600);
}

// abre o objeto (ou grupo) selecionado sozinho em outra aba do navegador
export function openIsolated() {
  const objs = selected();
  if (!objs.length) return toast('Select an object or a group to open in another tab');
  if (objs.length > 1 && !(objs[0].group && objs.every((o) => o.group === objs[0].group))) {
    return toast('Select a single object or a single group (for several, group them first: Ctrl+G)');
  }
  const url = pageUrl({ room, focus: objs[0].id });
  net.flush();
  if (!window.open(url, '_blank')) location.href = url; // o navegador barrou a aba nova: abre nesta
}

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

// ----------------------------------------------------------------- teclado

const KEY_TOOLS = { v: 'select', h: 'pan', p: 'pen', e: 'eraser', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', m: 'tex', b: 'bezier', y: 'polyline', g: 'polygon', s: 'star' };

window.addEventListener('keydown', (e) => {
  if (S.ui.editing || document.querySelector('dialog[open]')) return; // digitando num campo: as teclas não são atalhos
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (S.ui.bez) {
    // curva em construção: Enter termina, Esc desiste, apagar/desfazer tira o último ponto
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
  if (mod && k === 'c') { S.ui.clipboard = selected().map(clone); return; } // o resto no evento 'copy'
  if (mod && k === 'x' && S.sel.size) { e.preventDefault(); return cutSelection(); }
  if (mod && k === 'v') {
    // espera o evento de colar: se ele trouxer uma imagem, cola a imagem (ver 'paste')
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
  if (e.key === 'Escape') { closePopup(); cancelAction(); S.ui.styleMove = null; if (S.ui.pickingStyle) setPickStyle(false); if (S.ui.pickingObject) setPickObject(false); return select([]); }
  if (e.key.startsWith('Arrow') && S.sel.size) {
    e.preventDefault();
    const step = snapStep() || (e.shiftKey ? 10 : 1) / S.view.k; // com a grade ligada, anda de casa em casa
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
