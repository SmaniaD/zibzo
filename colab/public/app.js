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

const $ = (id) => document.getElementById(id);
const svg = $('everything');
const G = { canvas: $('Canvas'), layers: $('Layers'), drafts: $('Drafts'), overlay: $('Overlay'), menu: $('Menu'), top: $('Top') };
const editor = $('editor');
const colorpick = $('colorpick');
const filepick = $('filepick');

const COLORS = ['#1e1e1e', '#ffffff', '#e03131', '#f08c00', '#ffd43b', '#2f9e44', '#1971c2', '#9c36b5'];
const BLUE = 'var(--accent)'; // cor da seleção: vem do tema
const r2 = (v) => Math.round(v * 100) / 100;
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// ------------------------------------------------------------------- modo
//
// Com servidor (server.mjs): as salas e a colaboração passam pelo servidor, por WebSocket.
// Sem servidor (GitHub Pages, app instalado, offline): os desenhos ficam neste navegador e as
// abas se sincronizam entre si (localhub.js). Quem decide é public/mode.js, que o servidor
// substitui; ?mode=local ou ?mode=server forçam um dos dois (e os endereços que o editor monta
// para outras abas levam o ?mode junto: ver pageUrl). MODE e LOCAL são definidos logo abaixo.

// ------------------------------------------------------------------- sala

const params = new URLSearchParams(location.search);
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
const MODE = ['local', 'server'].includes(params.get('mode')) ? params.get('mode') : '';
const LOCAL = MODE === 'local' || (MODE !== 'server' && !window.ZIBZO_SERVER);
// endereço de outra sala/aba deste editor, mantendo o modo forçado (?mode=…)
const pageUrl = (q) => `${location.pathname}?${new URLSearchParams({ ...q, ...(MODE ? { mode: MODE } : {}) })}`;
// ?room=name (links antigos usavam ?sala= e a sala padrão se chamava "principal")
const legacyRoom = params.get('room') === null ? params.get('sala') : null;
// nome de sala: minúsculas, sem acentos, só letras, números, - e _
const roomName = (text) => String(text).toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'main';
const room = roomName(params.get('room') || (legacyRoom === 'principal' ? 'main' : legacyRoom) || 'main');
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
const focus = focusParam && /^[A-Za-z0-9_-]{1,40}$/.test(focusParam)
  ? { id: focusParam, gid: null, pending: null, missing: false, key: focusParam, shape: params.get('shape') === '1' } : null;
// focus.shape: a aba abre as formas guardadas dentro de uma forma combinada (?shape=1), para
// editar cada uma; o resultado aparece clarinho embaixo e se refaz a cada mudança
const viewKey = 'view.' + room + (focus ? '.' + focus.key : '');
document.title = focus ? `zibzo — ${room} › ${focus.shape ? 'shapes' : 'object'}` : `zibzo — ${room}`;

// ----------------------------------------------------------------- estado

const S = {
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

const panels = {}, toolButtons = {}, actionButtons = {};
const buttons = {}; // todos os botões, pelo nome; cada um mora em alguma paleta
// (S.ui.strips: ver o estado, lá em cima)

// ------------------------------------------------------------------ vista

const toWorld = (cx, cy) => ({ x: (cx - S.view.x) / S.view.k, y: (cy - S.view.y) / S.view.k });
const toScreen = (p) => ({ x: p.x * S.view.k + S.view.x, y: p.y * S.view.k + S.view.y });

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

function fitView() {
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

const nodes = new Map(); // id do objeto -> <g>
const layerNodes = new Map(); // id da camada -> <g>
const metrics = new Map(); // medidas reais dos textos, relativas ao tamanho da fonte
const fontSig = (o) => { const f = textFont(o); return `${f.family}${f.bold ? 'b' : ''}${f.italic ? 'i' : ''}`; };

const layerOf = (id) => S.doc.layers[layerIndex(S.doc, id)];

// As fontes que vêm com o editor (public/fonts): o navegador só baixa as que algum texto usa.
// Quando uma chega, os textos são medidos de novo (antes, a medida era da fonte de reserva).
document.head.appendChild(document.createElement('style')).textContent = fontFaceCSS((id) => `fonts/${id}.otf`);
function remeasureTexts() {
  for (const o of Object.values(S.doc.objects)) if (o.type === 'text' && nodes.has(o.id)) { metrics.delete(o.id); drawObject(o, nodes.get(o.id)); }
  queueOverlay();
}
document.fonts?.addEventListener('loadingdone', remeasureTexts);
// antes de exportar: as fontes carregadas e os textos medidos com elas
async function fontsReady() {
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
async function loadFonts(files) {
  const out = {};
  for (const [f, v] of await Promise.all(files.map(async (f) => [f, await loadFont(f)]))) if (v) out[f] = v;
  return out;
}
// @font-face com os arquivos dentro (data:), para o SVG e o PNG
async function embeddedFontCSS(doc) {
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

function buildTree(list, parent) {
  for (const [tag, attrs, kids] of list) {
    const node = el(tag, attrs, parent);
    if (typeof kids === 'string') node.textContent = kids;
    else buildTree(kids, node);
  }
}

const isTexty = (o) => o.type === 'text' || o.type === 'tex'; // tamanho de letra em vez de espessura

// ---- destaque de nível
// Só nesta tela: o nível ativo fica normal e os outros aparecem apagados (mais transparentes
// e mais cinzas, na medida do ajuste: de totalmente visíveis a invisíveis) e não respondem ao toque. Não muda o desenho nem trava nada para os outros
// colaboradores; desligar volta tudo como estava.

const hl = { on: false, amount: clamp(store.get('dim', 0.6), 0, 1) };
const dimmed = (layerId) => hl.on && layerId !== S.layer;
const usable = (l) => l.visible && !l.locked && !dimmed(l.id); // dá para selecionar o que há nele?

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
function applyDim(force = false) {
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
function queueDim() {
  if (dimQueued) return;
  dimQueued = true;
  requestAnimationFrame(() => { dimQueued = false; applyDim(); });
}

// Sincroniza o <g> de um objeto com a sua descrição (reaproveita os elementos).
function drawObject(o, g) {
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
const inFocus = (o) => {
  if (!focus) return !o.cmp;
  if (focus.shape) return o.id === focus.id || o.cmp === curLevel();
  return !o.cmp && (o.id === focus.id || (!!focus.gid && o.group === focus.gid));
};
// Na aba das formas, o nível aberto: a forma combinada cujas formas aparecem para editar. Começa
// na de fora (focus.id); escolher na árvore uma forma de dentro de outra abre aquele nível.
function curLevel() {
  let c = focus.cur && S.doc.objects[focus.cur];
  // só vale se for uma forma combinada que está (em qualquer profundidade) dentro da aberta
  for (let o = c, n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) if (o.id === focus.id) return isLive(c) ? c.id : focus.id;
  return focus.id;
}
function setLevel(id) {
  if (curLevel() === id) return;
  focus.cur = id;
  select([]);
  syncFocus();
  for (const m of membersOf(S.doc, curLevel())) { const g = nodes.get(m.id); if (g) drawObject(m, g); }
  queueShapesPanel();
}
// dá para tocar/selecionar? (na aba das formas, o resultado é só para ver)
const pickable = (o) => inFocus(o) && !o.lock && !(focus?.shape && o.id === focus.id);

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
function newProps() {
  if (focus?.shape) return { ...memberSlot(), cmp: curLevel(), bop: 'unite' };
  const slot = focus && focusSlots(1);
  if (!slot) return { layer: S.layer, z: nextZ() };
  if (!focus.gid && !focus.pending) focus.pending = uid();
  return { layer: slot.layer, z: slot.zs[0], group: focus.gid || focus.pending };
}

// Cria objetos. Na aba de isolamento, se o objeto aberto ainda estava sozinho, ele e os
// novos viram um grupo na mesma operação (um só "desfazer").
function addNew(list, pre = []) {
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

const clone = (v) => JSON.parse(JSON.stringify(v));

// ---- imagens (images.js lê os arquivos; shared.js guarda em doc.images)
// Na tela, cada imagem vira um endereço blob: (criado uma vez por imagem). `seenImages` lembra
// as imagens já vistas nesta aba, para uma cópia colada em outro desenho levar a sua junto.
const imgURLs = new Map(), seenImages = new Map();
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
const current = (o, k) => o[k] ?? (k === 'h2' && o.arrow ? 'open' : UNSET[k]);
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

function pushUndo(entry) {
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

function exec(ops, { undoable = true, members = true } = {}) {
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
function transient(ops) {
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
function undo() {
  const e = undoStack.pop();
  if (!e) return toast('Nothing to undo');
  redoStack.push(e);
  replay(e.undo);
}
function redo() {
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

const isLive = (o) => !!o && o.type === 'bezier' && !!o.live;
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
const isPoly = (o) => !!o && o.type === 'bezier' && o.sides > 0;
const isStar = (o) => isPoly(o) && o.star > 0;
// ângulo do 1º canto: no polígono, o lado de baixo fica deitado; na estrela, uma ponta para cima
const polyBase = (n, star) => -Math.PI / 2 + (star || n % 2 ? 0 : Math.PI / n);
// s = 1 normal, -1 espelhado; phi = giro em relação à posição de fábrica; k = raio de dentro da
// estrela ÷ raio de fora (0 = polígono)
function regularNodes(n, phi = 0, s = 1, c = { x: 0, y: 0 }, r = 100, k = 0) {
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
const convertible = (o) => !!o && (o.type === 'rect' || o.type === 'ellipse' || isPoly(o));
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
function openShapeTab(id) {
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
function breakCompound(rid, how) {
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

const pick = (o, keys) => {
  const p = {};
  for (const k of keys) p[k] = current(o, k);
  return p;
};
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);

// Transação de arrasto: lembra o "antes"; no fim vira UMA entrada de desfazer.
function beginTx(ids, keysOf = (o) => GEO[o.type]) {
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

const net = {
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
function withGroups(ids) {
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

function select(ids, adopt = true) {
  S.ui.nodeEdit = null;
  S.sel = withGroups(ids);
  // a seleção é toda travada ou toda livre: misturando, os travados ficam de fora
  const objs = selected();
  if (objs.some((o) => o.lock) && objs.some((o) => !o.lock)) for (const o of objs) if (o.lock) S.sel.delete(o.id);
  selectionChanged(adopt);
}

// quando a seleção muda, o painel de traço passa a mostrar o estilo dela
function selectionChanged(adopt = true) {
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

const selected = () => [...S.sel].map((id) => S.doc.objects[id]).filter(Boolean);

let overlayQueued = false;
function queueOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(renderOverlay);
}

const ov = { guides: el('g', { class: 'nohit' }, G.overlay), sel: el('g', null, G.overlay), marquee: el('g', { class: 'nohit' }, G.overlay), cursors: el('g', { class: 'nohit' }, G.overlay) };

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
const canDragOut = () => !!navigator.userAgentData && !navigator.userAgentData.mobile && !inAppWindow();
async function dragFileURL() { return ''; }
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

const scaleLocked = (objs) => objs.length > 0 && objs.every((o) => o.slock);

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
const frameCorners = (F) => boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
const normDeg = (r) => ((((r + 180) % 360) + 360) % 360) - 180;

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
const fillable = (o) => o.type === 'text' || o.type === 'tex' || o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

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
function lineStyle(tool, type) {
  if (tool === 'polygon' || tool === 'star') return styleFor('rect'); // forma fechada: aceita preenchimento
  if (type === 'rect' && S.rect.rr > 0) return { ...styleFor(type), rr: S.rect.rr };
  if (tool !== 'arrow') return styleFor(type);
  return { ...styleFor(S.arrow.thick ? 'rect' : 'line'), ...arrowProps() };
}

// (S.ui.arrowTx: ver o estado, lá em cima)
function setArrow(key, val, phase = 'set') {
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
function setCorner(rr, phase = 'set') {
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
const textStyleNew = () => ({ ...(S.text.font !== 'sans' ? { font: S.text.font } : {}), ...(S.text.bold ? { bold: true } : {}), ...(S.text.italic ? { italic: true } : {}) });
function setTextStyle(key, val) {
  S.text[key] = val;
  store.set('text', S.text);
  const ops = selected().filter((o) => o.type === 'text' && textFont(o)[key === 'font' ? 'family' : key] !== val).map((o) => ({ k: 'set', id: o.id, p: { [key]: val } }));
  if (ops.length) exec(ops);
  panels.info?.refresh();
}

// ---- polígono regular: número de lados (o painel Info mostra a barra)
S.poly = { n: 5, ...store.get('poly', null) };
const SIDES_MAX = 24; // a barra vai até aqui

// estrela: número de pontas e profundidade (raio de dentro ÷ raio de fora)
S.star = { n: 5, k: 0.5, ...store.get('star', null) };
const starMode = () => infoKind() === 'star';

let polyTx = null, polyBase0 = null;
// what: 'n' = lados/pontas, 'k' = profundidade da estrela
function setSides(n, phase = 'set', what = 'n') {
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
function endSidesDrag() {
  if (polyTx) polyTx.commit();
  polyTx = null; polyBase0 = null;
}

// botão "Convert to shape" do painel Info
function convertSelection() {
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

async function textToShapes(perLetter = false) {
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
function infoKind() {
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
function showInfo(refresh = true) {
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
function awayHooks(P) {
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

function styleFor(type) {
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
function textOutline(o, px) {
  const p = { ow: Math.min(0.5, Math.max(0, Math.round((px / o.size) * 10000) / 10000)) };
  if (textPaint(o).legacy) p.fill = o.stroke === 'none' ? '#1e1e1e' : o.stroke;
  return p;
}

const FILL_KEYS = new Set(['fill', 'grad', 'fill2', 'gang', 'hatch', 'hcol', 'hgap', 'hw']);

let styleTx = null;
// o que os botões de estilo mudam: a seleção; sem seleção, na aba de um objeto isolado, o próprio
// objeto (na aba das formas, a forma combinada que está aberta)
function styleTargets() {
  if (S.sel.size || !focus || focus.missing) return selected();
  const o = S.doc.objects[focus.shape ? curLevel() : focus.id];
  return o && usable(layerOf(o.layer)) ? [o] : [];
}
// phase: 'set' (clique), 'drag' (arrastando a barra), 'end'
function setStyle(key, val, phase = 'set') {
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
function endStyleDrag() {
  if (!styleTx) return;
  styleTx.commit();
  styleTx = null;
  refreshStyles();
}

function activeLayerOK() {
  if (focus?.missing) { toast('The object in this tab was deleted'); return false; }
  const l = layerOf((focus && focusSlots(1)?.layer) || S.layer);
  if (!l.visible) { toast('The active level is hidden'); return false; }
  if (l.locked) { toast('The active level is locked'); return false; }
  return true;
}

const nextZ = () => ++S.zmax;

function deleteSelection() {
  if (S.ui.nodeEdit) return deleteNode();
  if (!S.sel.size) return;
  if (exec([...S.sel].map((id) => ({ k: 'del', id })))) select([]);
}

function addCopies(objs, dx, dy, pool = S.doc) { // pool: de onde vêm as formas guardadas nas combinadas (colar de outro desenho)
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
function groupSelection() {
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

function ungroupSelection() {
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
function flipSelection(axis) {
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
async function combineSelection(kind) {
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
const duplicate = () => addCopies(selected(), 20 / S.view.k, 20 / S.view.k);

function reorder(front) {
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

function movePatch(type, b, dx, dy) {
  return type === 'line'
    ? { x1: r2(b.x1 + dx), y1: r2(b.y1 + dy), x2: r2(b.x2 + dx), y2: r2(b.y2 + dy) }
    : { x: r2(b.x + dx), y: r2(b.y + dy) };
}

// leva o objeto da caixa b0 para a caixa b1 (esticar)
function mapPatch(o, b0, b1) {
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

const objectAt = (target) => {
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
const GRID = { minor: 8, major: 80 };
const snapStep = () => GRID[S.snap] || 0;
const snapN = (v) => { const s = snapStep(); return s ? Math.round(v / s) * s : v; };
const snapPt = (p) => (snapStep() ? { x: snapN(p.x), y: snapN(p.y) } : p);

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
function alignTargets(skip = new Set(), layer = S.layer) {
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
function alignPoint(p, targets) {
  const tol = ALIGN_PX / S.view.k;
  const dx = bestSnap([p.x], targets, 'xs', tol), dy = bestSnap([p.y], targets, 'ys', tol);
  return { x: p.x + (dx ?? 0), y: p.y + (dy ?? 0), sx: dx !== null, sy: dy !== null };
}

function clearGuides() { ov.guides.textContent = ''; }

// desenha as guias da caixa `b` (mundo) em coordenadas de tela, sobre qualquer fundo:
// cada traço leva um contorno claro por baixo e a medida vai numa etiqueta cheia
function drawGuides(b, targets) {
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

function setAlign(on, say) {
  S.align = !!on;
  store.set('align', S.align);
  actionButtons.align?.setActive(S.align);
  if (!S.align) clearGuides();
  if (say) toast(S.align ? 'Align: snap to other objects, with guides' : 'Align: off');
}

// ---- tema da interface (as cores estão em variáveis no index.html; aqui só se troca o nome).
// O tema muda botões, painéis e etiquetas; papel, grade e desenho são iguais em todos.
// (o antigo 'classic', laranja, saiu; quem o tinha salvo cai no Dark, o padrão)
const THEMES = [['dark', 'Dark'], ['pro', 'Professional'], ['pastel', 'Pastel'], ['ocean', 'Ocean']];

function setTheme(id) {
  S.theme = THEMES.some((t) => t[0] === id) ? id : 'dark';
  document.documentElement.setAttribute('data-theme', S.theme);
  store.set('theme', S.theme);
}

function themeMenu() {
  const r = actionButtons.theme.g.getBoundingClientRect();
  const items = THEMES.map(([id, name]) => [`${id === S.theme ? '●' : '○'}  ${name}`, () => setTheme(id)]);
  items.push([`${S.labels ? '☑' : '☐'}  Show button names`, () => setLabels(!S.labels)]);
  items.push(['↺  Restore the default palettes', restoreLayout]);
  openPopup(r.left, r.bottom + 8, items);
}

// ---- cor de fundo do desenho (doc.bg): é do desenho, não do tema; vale para todos na sala,
// entra no desfazer e sai nas exportações. 'none' = transparente (xadrez na tela); sem
// escolha = o papel branco de sempre.
const BG_COLORS = ['#ffffff', '#f1f3f5', '#fff9db', '#e7f5ff', '#ced4da', '#495057', '#1e1e1e', '#0b2545'];

// luminância relativa (0 = preto, 1 = branco)
function luma(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function applyBg() {
  const bg = docBg(S.doc), solid = bg && bg !== 'none';
  $('paper').setAttribute('fill', bg === 'none' ? 'url(#checker)' : solid ? bg : focus ? 'var(--paper-focus)' : 'var(--paper)');
  document.body.style.background = solid ? bg : '';
  // a grade continua à vista: linhas claras num fundo escuro, escuras num fundo médio
  const st = document.documentElement.style, L = solid ? luma(bg) : 1;
  const grid = L < 0.18 ? ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.3)'] : L < 0.75 ? ['rgba(0,0,0,0.13)', 'rgba(0,0,0,0.26)'] : null;
  if (grid) { st.setProperty('--grid-minor', grid[0]); st.setProperty('--grid-major', grid[1]); }
  else { st.removeProperty('--grid-minor'); st.removeProperty('--grid-major'); }
  if (bgPop) drawBgPop();
}

let bgPop = null, bgPick = null; // o menu aberto; a cor que estava antes de abrir o seletor do sistema

function setBg(bg) {
  if (focus?.shape) return toast('Go back to the whole drawing to change its background');
  if (docBg(S.doc) === bg) return;
  exec([{ k: 'dset', p: { bg } }]);
}

function bgMenu() {
  const r = actionButtons.background.g.getBoundingClientRect();
  openPopup(r.left, r.bottom + 8, [], 216); // o fundo do menu é o mesmo dos outros; o conteúdo vem abaixo
  bgPop = S.ui.popup;
  drawBgPop();
}

function drawBgPop() {
  if (!bgPop || S.ui.popup !== bgPop) { bgPop = null; return; }
  const SZ = 36, GAP = 4, PAD = 12, cur = docBg(S.doc) || '#ffffff';
  const items = ['none', ...BG_COLORS, 'custom'];
  const isCustom = cur !== 'none' && !BG_COLORS.includes(cur);
  const W = PAD * 2 + 5 * SZ + 4 * GAP, H = 34 + Math.ceil(items.length / 5) * (SZ + GAP) + 26;
  bgPop.textContent = '';
  ui(el('rect', { width: W, height: H, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, bgPop), {});
  el('text', { x: PAD, y: 22, 'font-size': 13, 'font-weight': 'bold', fill: 'var(--popup-text)', 'pointer-events': 'none' }, bgPop).textContent = 'Drawing background';
  items.forEach((c, i) => {
    const g = el('g', { transform: `translate(${PAD + (i % 5) * (SZ + GAP)} ${34 + Math.floor(i / 5) * (SZ + GAP)})` }, bgPop);
    const on = c === 'custom' ? isCustom : c === cur;
    el('title', null, g).textContent = c === 'none' ? 'Transparent' : c === 'custom' ? 'Pick another color' : c;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: c === 'none' ? 'url(#checker)' : c === 'custom' ? (isCustom ? cur : 'url(#rainbow)') : c }, g);
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'none', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (on) el('rect', { x: 3, y: 3, width: SZ - 6, height: SZ - 6, rx: 5, fill: 'none', stroke: 'white', 'stroke-width': 1.5 }, g);
    if (c === 'custom' && !isCustom) el('path', { d: 'M18 11 V25 M11 18 H25', stroke: 'white', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    ui(g, {
      tap() {
        if (c !== 'custom') return setBg(c);
        if (focus?.shape) return toast('Go back to the whole drawing to change its background');
        // enquanto o seletor do sistema está aberto a cor só é mostrada (e mandada aos outros);
        // ao fechar, tudo vira um passo só do desfazer
        bgPick = docBg(S.doc);
        colorpick.value = isCustom ? cur : '#d0ebff';
        colorpick.oninput = () => transient([{ k: 'dset', p: { bg: colorpick.value } }]);
        colorpick.onchange = () => {
          const from = bgPick, to = colorpick.value;
          bgPick = null;
          transient([{ k: 'dset', p: { bg: to } }]);
          net.flush();
          colorpick.onchange = null;
          if (from !== to) pushUndo({ undo: [{ k: 'dset', p: { bg: from } }], redo: [{ k: 'dset', p: { bg: to } }] });
        };
        colorpick.click();
      },
    });
  });
  const note = cur === 'none' ? 'Transparent: shown as a checkerboard' : 'Also used in SVG, PDF, EPS, TikZ, PNG';
  el('text', { x: PAD, y: H - 10, 'font-size': 11, fill: 'var(--popup-text)', opacity: 0.75, 'pointer-events': 'none' }, bgPop).textContent = note;
  const r = actionButtons.background.g.getBoundingClientRect();
  bgPop.setAttribute('transform', `translate(${clamp(r.left, 6, window.innerWidth - W - 6)} ${clamp(r.bottom + 8, 6, window.innerHeight - H - 6)})`);
}

function setSnap(mode, say) {
  S.snap = GRID[mode] ? mode : 'off';
  store.set('snap', S.snap);
  const b = actionButtons.snap;
  if (b) { b.setIcon(S.snap === 'major' ? 'snapMajor' : 'snap'); b.setActive(S.snap !== 'off'); }
  if (say) toast(S.snap === 'minor' ? 'Snap to grid: small squares' : S.snap === 'major' ? 'Snap to grid: large squares' : 'Snap to grid: off');
}

function snapAngle(from, to) {
  const a = Math.atan2(to.y - from.y, to.x - from.x), len = Math.hypot(to.x - from.x, to.y - from.y);
  const s = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
  return { x: from.x + Math.cos(s) * len, y: from.y + Math.sin(s) * len };
}

// o que um polígono ou estrela novo leva (com o que está escolhido no painel Info)
const polyProps = (tool) => (tool === 'star'
  ? { closed: true, sides: S.star.n, star: S.star.k, nodes: regularNodes(S.star.n, 0, 1, undefined, 100, S.star.k) }
  : { closed: true, sides: S.poly.n, nodes: regularNodes(S.poly.n) });

function shapeAction(tool, e, start) {
  if (!activeLayerOK()) return null;
  const targets = alignTargets(), raw0 = start;
  start = snapPt(start);
  if (targets) { const a = alignPoint(raw0, targets); start = { x: a.sx ? a.x : start.x, y: a.sy ? a.y : start.y }; }
  const type = tool === 'arrow' ? 'line' : tool === 'polygon' || tool === 'star' ? 'bezier' : tool;
  const o = { id: uid(), type, ...newProps(), ...lineStyle(tool, type) };
  if (type === 'line') Object.assign(o, { x1: r2(start.x), y1: r2(start.y), x2: r2(start.x), y2: r2(start.y) });
  else Object.assign(o, { x: r2(start.x), y: r2(start.y), w: 0, h: 0 });
  // polígono: a caixa segue as proporções do polígono regular (com Shift, estica livre)
  const pb = type === 'bezier' ? (Object.assign(o, polyProps(tool)), bezBox(o.nodes, true)) : null;
  const g = el('g', null, G.drafts);
  let big = false;
  const update = (ev) => {
    const raw = toWorld(ev.clientX, ev.clientY);
    let p = snapPt(raw);
    // o canto que se puxa gruda nas bordas e nos centros dos outros (o ângulo com Shift vale mais)
    if (targets && !(type === 'line' && ev.shiftKey)) { const a = alignPoint(raw, targets); p = { x: a.sx ? a.x : p.x, y: a.sy ? a.y : p.y }; }
    if (type === 'line') {
      if (ev.shiftKey) p = snapAngle(start, p); // o ângulo certo vale mais que a grade
      o.x2 = r2(p.x);
      o.y2 = r2(p.y);
    } else {
      let w = p.x - start.x, h = p.y - start.y;
      if (pb && !ev.shiftKey) { const m = Math.max(Math.abs(w) / pb.w, Math.abs(h) / pb.h); w = Math.sign(w || 1) * pb.w * m; h = Math.sign(h || 1) * pb.h * m; }
      else if (ev.shiftKey && !pb) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      Object.assign(o, { x: r2(Math.min(start.x, start.x + w)), y: r2(Math.min(start.y, start.y + h)), w: r2(Math.abs(w)), h: r2(Math.abs(h)) });
    }
    if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 5) big = true;
    drawObject(o, g);
    if (targets) drawGuides(aabb(o), targets);
    net.draft(o);
  };
  return {
    move: update,
    up(ev) {
      update(ev);
      g.remove();
      clearGuides();
      // a figura nova fica selecionada (o Info mostra os dados dela); a ferramenta continua ativa
      if (big && addNew([o])) select([o.id]);
      net.draft(null);
    },
    cancel() { g.remove(); clearGuides(); net.draft(null); },
  };
}

// simplificação de Ramer–Douglas–Peucker (menos pontos, mesma forma): quais pontos ficam
function rdpKeep(pts, eps) {
  const n = pts.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  if (n < 3) return keep.fill(1);
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[2 * a], ay = pts[2 * a + 1], dx = pts[2 * b] - ax, dy = pts[2 * b + 1] - ay;
    const len = Math.hypot(dx, dy);
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      // pontas juntas (traço que volta ao começo): a distância até a ponta
      const d = len < 1e-9 ? Math.hypot(pts[2 * i] - ax, pts[2 * i + 1] - ay) : Math.abs((pts[2 * i] - ax) * dy - (pts[2 * i + 1] - ay) * dx) / len;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > eps) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return keep;
}
function simplify(pts, eps) {
  const keep = rdpKeep(pts, eps), out = [];
  for (let i = 0; i < keep.length; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}

// ---- caneta: a ponta, a suavização e as formas reconhecidas (painel Styles, seção Pen)
// nib: a ponta dos traços novos; nang: ângulo da pena (tinteiro); smooth: 0 (fiel à mão) a 1 (bem
// liso); shapes: segurar parado no fim do traço troca o rabisco pela forma perfeita;
// mem: a espessura (e a cor) de cada ponta, para voltar a ela ao trocar de ponta
S.pen = { nib: 'round', nang: 45, smooth: 0.35, shapes: true, mem: {}, ...store.get('pen', null) };
const savePen = () => store.set('pen', S.pen);
const NIB_NAMES = [['round', 'Round pen'], ['fountain', 'Fountain pen'], ['brush', 'Brush'], ['marker', 'Marker'], ['pencil', 'Pencil'], ['hl', 'Highlighter']];
const NIB_PRESET = { round: 4, fountain: 8, brush: 8, marker: 10, pencil: 1.5, hl: 18 };
const HL_OP = 0.4, HL_COLOR = '#ffd43b';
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
function bottomZ() {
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
function setEraseHover(ids) {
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
function objectUnder(ev) {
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
function selRot(objs) {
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
function selFrame(objs, rot = selRot(objs)) {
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
function dropAction(tool, e) {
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

function cancelBezier() {
  if (!S.ui.bez) return;
  S.ui.bez.g.remove();
  S.ui.bez = null;
  net.draft(null);
  queueOverlay();
  showInfo();
}

function popBezier() {
  S.ui.bez.nodes.length = Math.max(0, S.ui.bez.nodes.length - 6);
  if (S.ui.bez.nodes.length) drawBezier(); else cancelBezier();
}

function finishBezier(closed) {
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

function enterNodeEdit(id) {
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

function leaveNodeEdit() {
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
const nodesPatch = (W, closed, parts) => {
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
function addNode() {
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

function removeNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null) return toast('Tap a point first, then remove it');
  const p = dropNode(o, S.ui.nodeEdit.active);
  if (!p) return;
  S.ui.nodeEdit.active = null;
  exec([{ k: 'set', id: o.id, p }]);
}

function smoothNode() {
  const o = S.ui.nodeEdit && S.doc.objects[S.ui.nodeEdit.id];
  if (!o) return;
  if (S.ui.nodeEdit.active === null) return toast('Tap a point first');
  const W = bezierWorld(o);
  toggleSmooth(W, S.ui.nodeEdit.active, o.closed, o.parts);
  exec([{ k: 'set', id: o.id, p: nodesPatch(W, o.closed, o.parts) }]);
}

// abrir ↔ fechar a forma (fechada, ela aceita preenchimento)
function toggleClosed() {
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

function cancelAction() {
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
function openEditor({ x, y = 0, size, color = '#1e1e1e', value = '', single = false, width = null, mono = false, font = null, placeholder = '', anchorBottom = null, onInput = null, onTab = null, done }) {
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

const TOOLS = [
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
const DROPPABLE = new Set(['line', 'arrow', 'rect', 'ellipse', 'polygon', 'star', 'polyline', 'bezier', 'text', 'tex']);
// ferramentas que põem ponto a ponto (as duas fazem um objeto "bezier"; na polilinha os
// pontos são sempre cantos, e fechada ela é um polígono)
const isPointTool = (t) => t === 'bezier' || t === 'polyline';

// ---- cursor do mouse: mostra o que o clique vai fazer. Só mouse, trackpad e caneta
// pairando (no toque não há cursor). Desenhos no estilo dos ícones dos botões: traço
// escuro sobre contorno branco, para aparecer nos temas claros e no Dark. O ponto quente
// (hx, hy) fica na ponta da caneta, da borracha, do conta-gotas e da seta.
function makeCursor(body, [vx, vy, vs], [hx, hy], fallback, [wo, wi] = [6, 2.5]) {
  const ink = (w, c) => `<g color="${c}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="${vx} ${vy} ${vs} ${vs}">${ink(wo, '#fff')}${ink(wi, '#1b1b1b')}</svg>`;
  const k = 32 / vs;
  return `url("data:image/svg+xml,${encodeURIComponent(s)}") ${Math.round((hx - vx) * k)} ${Math.round((hy - vy) * k)}, ${fallback}`;
}
const curFill = (d) => `<path d="${d}" fill="currentColor"/>`; // cheio: escuro (branco no contorno)
const curPaper = (d) => `<path d="${d}" fill="#fff"/>`; // miolo branco
const curLine = (d) => `<path d="${d}"/>`;
const CURSORS = {
  pen: makeCursor(curPaper('M13 38 L15 29 L31 13 L37 19 L21 35 Z') + curFill('M13 38 L15 29 L21 35 Z') + curLine('M27 17 L33 23'), [9, 9, 32], [13, 38], 'crosshair'),
  eraser: makeCursor(curPaper('M12 31 L26 13 L38 22 L27 37 H18 Z') + curFill('M12 31 L19 22 L31 31 L27 37 H18 Z'), [9, 9, 32], [15, 34], 'cell'),
  dropper: makeCursor(curPaper('M29.5 18.5 L15.5 32.5 L13.5 38.5 L19.5 36.5 L33.5 22.5') + curFill('M31 11.5 a4.3 4.3 0 0 1 6.5 6.5 l-4.2 4.2 l-6.5 -6.5 Z'), [8, 8, 34], [13.5, 38.5], 'copy'),
  cross: makeCursor(curLine('M16 2 V12 M16 20 V30 M2 16 H12 M20 16 H30') + '<circle cx="16" cy="16" r="1" fill="currentColor"/>', [0, 0, 32], [16, 16], 'crosshair', [4.5, 1.5]),
  // cruz fina para pegar pontos com precisão (o centro fica livre para ver o ponto)
  fine: makeCursor(curLine('M16 1 V13 M16 19 V31 M1 16 H13 M19 16 H31'), [0, 0, 32], [16, 16], 'crosshair', [3, 1]),
  // arrastando o cadeado: mostra o que soltar faz (fechado = trava, aberto = destrava)
  lockAct: makeCursor('<rect x="8" y="15" width="16" height="13" rx="2.5" fill="currentColor"/>' + curLine('M11.5 15 V11 A4.5 4.5 0 0 1 20.5 11 V15'), [0, 0, 32], [16, 21], 'copy', [5, 2.4]),
  unlockAct: makeCursor('<rect x="8" y="15" width="16" height="13" rx="2.5" fill="currentColor"/>' + curLine('M11.5 15 V7.5 A4.5 4.5 0 0 1 20.5 7.5 V9'), [0, 0, 32], [16, 21], 'copy', [5, 2.4]),
  rotate: makeCursor(`<g transform="translate(16 16) scale(1.15) translate(-12 -12)">${curLine('M23 4 V10 H17 M20.49 15 a9 9 0 1 1 -2.12 -9.36 L23 10')}</g>`, [0, 0, 32], [16, 16], 'grab', [5.2, 2.2]),
  // sobre objeto travado: seta com cadeado fechado (mostra o estado; o toque seleciona)
  locked: makeCursor(curFill('M4 3 V21.4 L8.8 17.3 L11.8 24.1 L14.9 22.7 L11.8 16.3 L18.3 15.9 Z') + '<rect x="18" y="21" width="11" height="8" rx="1.5" fill="currentColor"/>' + curLine('M20.5 21 V18 A3 3 0 0 1 26.5 18 V21'), [0, 0, 32], [4, 3], 'pointer', [4, 1.6]),
};
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const HANDLE_DIR = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 }; // graus, y para baixo
let cursorNow = '', hoverAt = null;
function setCursor(c) { if (c !== cursorNow) { cursorNow = c; svg.style.cursor = c; } }
function selectCursor(t) {
  const n = t.closest?.('[data-n]')?.getAttribute('data-n');
  if (n && S.ui.nodeEdit) return n[0] === 'd' ? 'pointer' : CURSORS.fine; // pontos e pontos de controle: cruz fina
  const hg = t.closest?.('[data-h]'), h = hg?.getAttribute('data-h');
  if (h === 'rot') return CURSORS.rotate;
  if (h === 'lock' || h === 'unlock') return 'pointer';
  if (h && h in HANDLE_DIR) { // seta de redimensionar que acompanha a moldura girada
    const r = +(/rotate\(([-\d.e]+)/.exec(hg.getAttribute('transform') || '')?.[1] || 0);
    return RESIZE_CURSORS[Math.round((((HANDLE_DIR[h] + r) % 180) + 180) % 180 / 45) % 4];
  }
  if (h) return h === 'move' ? 'move' : CURSORS.fine; // pontas da linha, curvar, alças do degradê
  const o = S.doc.objects[objectAt(t)];
  if (!o) return 'default';
  if (o.lock) return CURSORS.locked;
  return pickable(o) ? 'move' : 'default';
}
function cursorAt(t, penEraser) {
  if (!t || findUI(t) || G.menu.contains(t) || G.top.contains(t)) return 'default'; // paletas e menus
  if (S.ui.spaceDown) return 'grab';
  if (S.ui.pickingStyle) return CURSORS.dropper;
  if (S.ui.pickingObject) return 'copy';
  switch (penEraser ? 'eraser' : S.tool) {
    case 'select': return selectCursor(t);
    case 'pan': return 'grab';
    case 'pen': return CURSORS.pen;
    case 'eraser': return S.doc.objects[objectAt(t)]?.lock ? 'not-allowed' : CURSORS.eraser; // travado: a borracha não apaga
    case 'text': case 'tex': return 'text';
    default: return CURSORS.cross;
  }
}
// sem evento: refaz no último lugar do ponteiro (troca de ferramenta, espaço, fim de gesto)
function refreshCursor(e) {
  if (e) {
    if (e.pointerType === 'touch') return;
    hoverAt = { x: e.clientX, y: e.clientY, pen: e.pointerType === 'pen' && !!(e.buttons & 32), t: e.target !== svg ? e.target : null };
  } else if (hoverAt) hoverAt.t = null;
  if (S.ui.action || S.ui.pinch || S.ui.uiDrag || S.ui.styleMove) return; // durante o gesto fica o cursor de quando começou
  const t = hoverAt ? hoverAt.t || document.elementFromPoint(hoverAt.x, hoverAt.y) : svg;
  setCursor(cursorAt(t, hoverAt?.pen));
}

function setTool(tool) {
  if (S.ui.bez && tool !== S.ui.bez.tool) finishBezier(false);
  const wasPen = S.tool === 'pen';
  S.tool = tool;
  if (wasPen !== (tool === 'pen')) refreshStyles(); // a seção Pen do painel Styles
  setEraseHover(new Set());
  for (const k in toolButtons) toolButtons[k].setActive(k === tool);
  if (S.ui.pickingStyle) setPickStyle(false);
  if (S.ui.pickingObject) setPickObject(false);
  refreshCursor();
  if (tool !== 'select') select([]);
  showInfo();
}

// o ponteiro que estava num botão (ou tampa) passa a comandar uma ação no lugar dele
function handOff(e, make) {
  clearTimeout(S.ui.uiDrag?.timer);
  S.ui.uiDrag = null;
  cancelAction();
  S.ui.action = make();
  if (S.ui.action) { S.ui.actionPointer = e.pointerId; S.ui.actionType = e.pointerType; }
}

function makeButtons() {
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
  act('undo', 'Undo (Ctrl+Z)', undo);
  act('redo', 'Redo (Ctrl+Shift+Z)', redo);
  act('duplicate', 'Duplicate selection (Ctrl+D)', duplicate);
  // o conta-gotas também pode ser arrastado até a figura (como os botões de figura); segurar parado continua movendo o botão
  actionButtons.copystyle = add('copystyle', {
    title: 'Copy style: tap this and then a figure, or drag this onto a figure; its style becomes a button (tap the button to apply, drag it onto a figure, hold for options)',
    tap: () => setPickStyle(!S.ui.pickingStyle),
    dragOut: (e) => handOff(e, () => pickDropAction(e)),
  });
  // "Copy object": a seleção (ou a figura tocada / onde ele é solto) vira um botão que põe cópias dela
  actionButtons.copyobject = add('copyobject', {
    title: 'Copy object: tap this with objects selected (or tap this and then a figure, or drag this onto a figure); a copy becomes a button named Object, showing it in miniature (tap the button to add an identical copy, drag it, or hold and drag it, onto the drawing to put the copy there, hold without moving for options)',
    tap: () => (S.sel.size ? copyObjectFrom([...S.sel]) : setPickObject(!S.ui.pickingObject)),
    dragOut: (e) => handOff(e, () => objectPickDropAction(e)),
  });
  act('group', 'Group selection (Ctrl+G)', groupSelection);
  act('ungroup', 'Ungroup (Ctrl+Shift+G)', ungroupSelection);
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
  act('finger', 'Finger draws (on) or only pans the canvas (off)', () => {
    S.fingerDraws = !S.fingerDraws;
    actionButtons.finger.setActive(S.fingerDraws);
    toast(S.fingerDraws ? 'Finger draws' : 'Finger only pans; the pen draws');
  });
  act('theme', 'Interface theme (and restore the default palettes)', themeMenu);
  act('isolate', 'Open the selected object or group alone in another tab', openIsolated);
  // o cadeado também pode ser arrastado até um objeto: trava esse (ou destrava, se já estava travado)
  actionButtons.lockobj = add('lockobj', {
    title: 'Lock / unlock the selection (Ctrl+Shift+L): a locked object can still be selected, but not moved, resized, restyled or erased. With nothing selected: unlock everything. Or drag this onto an object to lock it, or onto a locked one to unlock it',
    tap: lockSelection,
    dragOut: (e) => handOff(e, () => lockDropAction(e)),
  });
  if (LOCAL) act('library', 'Drawings on this device: new, open, rename, duplicate, delete, backup', openLibrary);
  act('import', 'Open a drawing: a file instead of this one or in a new tab, add a file into this drawing, or one kept on this device or in the cloud', openMenu);
  act('image', 'Add an image (PNG, JPG or the first page of a PDF). You can also paste one (Ctrl+V) or drop image files on the drawing', () => { if (activeLayerOK()) imagepick.click(); });
  act('github', 'Save to the cloud (GitHub or Dropbox): versions, auto-save, open a saved figure', ghMenu);
  act('export', 'Download the drawing: SVG, PDF, EPS, PNG or JPG', exportMenu);
  act('help', 'Help: what each button does, keyboard shortcuts and gestures (?)', openHelp);
  loadStyles(); // os botões de estilo vêm depois dos outros
  loadObjects(); // e os de objeto, depois deles
  setLabels(S.labels);
  actionButtons.finger.setActive(S.fingerDraws);
  setSnap(S.snap);
  setAlign(S.align);
  setTheme(S.theme);
  actionButtons.github.setActive(ghReady() && cloudCfg().auto);
  ghDot();
}

// ---- arranjo das paletas: quais existem, onde estão e que botões cada uma tem.
// Fica guardado neste navegador (localStorage) e é regravado a cada mudança.

function saveLayout() {
  store.set('layout', {
    v: 1,
    strips: S.ui.strips.map((s) => ({
      id: s.id, x: Math.round(s.x), y: Math.round(s.y), h: s.horizontal, o: s.open, b: s.buttons.map((b) => b.name),
      d: s.dock ? { s: s.dock.s, p: Math.round(s.dock.p), o: s.dock.o } : undefined, // aleta na borda da tela
      n: s.name || undefined, // nome da aleta
      c: s.cols > 1 ? s.cols : undefined, // mínimo de colunas
    })),
  });
}

// O arranjo de fábrica (desenhado pelo Daniel em 2026-11-27) tem três paletas, cada uma com nome
// (que aparece quando ela vira aleta ou está recolhida): Objects na vertical à esquerda, Modify na
// horizontal em cima e Config na horizontal embaixo; o painel Styles começa aberto à direita.
//  - Objects: selecionar, mover a vista, borracha e o que cria figuras;
//  - Modify: desfazer e o que age sobre a seleção, terminando no conta-gotas de estilo (os estilos copiados vão numa paleta ao lado);
//  - Config: o que configura o desenho e a tela (grade, fundo, salvar, abrir, baixar, ajuda, tema).
// Um botão novo que não esteja nestas listas vai para a Modify (antes do conta-gotas).
const DEFAULT_OBJECTS = ['select', 'pan', 'eraser', 'pen', 'ellipse', 'line', 'arrow', 'rect', 'polygon', 'star', 'polyline', 'bezier', 'text', 'tex', 'image'];
const DEFAULT_TOP = ['undo', 'redo', 'trash', 'duplicate', 'group', 'ungroup', 'flipH', 'flipV', 'unite', 'subtract', 'intersect', 'front', 'back', 'isolate', 'lockobj', 'copystyle', 'copyobject'];
const DEFAULT_BOTTOM = ['fit', 'grid', 'snap', 'align', 'background', 'finger', 'library', 'github', 'import', 'export', 'help', 'theme'];

// tamanho de uma paleta com n botões, como Strip.layout calcula: [comprimento, largura]
function stripSize(n, horizontal, cols = 1) {
  const avail = (horizontal ? window.innerWidth : window.innerHeight) - 16;
  let per = Math.min(cols, Math.max(n, 1));
  while (per < 4 && 55 + 55 * Math.ceil(Math.max(n, 1) / per) > avail) per++;
  return [55 + 55 * Math.ceil(Math.max(n, 1) / per), 55 * per - 5];
}
const stripLen = (s) => stripSize(s.buttons.length, s.horizontal, s.cols)[0];

function defaultLayout() {
  const acts = Object.keys(actionButtons), all = Object.keys(buttons);
  const listed = new Set([...DEFAULT_OBJECTS, ...DEFAULT_TOP, ...DEFAULT_BOTTOM]);
  const objects = DEFAULT_OBJECTS.filter((n) => all.includes(n));
  const config = DEFAULT_BOTTOM.filter((n) => all.includes(n));
  const modify = DEFAULT_TOP.filter((n) => all.includes(n));
  // botões que não estão nas listas (de uma versão mais nova): ferramentas vão para Objects,
  // ações para a Modify, antes do conta-gotas
  const extra = all.filter((n) => !listed.has(n) && !n.startsWith('style:') && Object.hasOwn(buttons, n) && !styleDefs.has(n) && !objDefs.has(n));
  for (const n of extra) {
    if (acts.includes(n)) modify.splice(modify.includes('copystyle') ? modify.indexOf('copystyle') : modify.length, 0, n);
    else objects.push(n);
  }
  const W = window.innerWidth, H = window.innerHeight;
  // Config embaixo, na horizontal: numa tela larga, na mesma linha da etiqueta da sala e do zoom;
  // senão, logo acima da etiqueta da sala (e aí a Objects termina antes dela)
  const [bLen, bSpan] = stripSize(config.length, true);
  let bx = Math.max(360, Math.round((W - bLen) / 2)), by = H - 10 - bSpan;
  const inline = !focus && bx + bLen <= W - 152 && bSpan <= 50;
  if (!inline) { bx = 10; by = H - 44 - 12 - bSpan; }
  // Objects à esquerda, na vertical; duas colunas se não couber numa só
  const floor = inline ? H - 45 : by - 15;
  const two = 65 + 55 * objects.length > floor;
  const x0 = two ? 140 : 75;
  // Modify em cima, na horizontal; numa tela estreita, em mais de uma fila
  const per = Math.max(4, Math.floor((W - x0 - 65) / 55));
  const rows = [];
  for (let i = 0; i < modify.length; i += per) rows.push(modify.slice(i, i + per));
  const out = [
    { id: 'tools', x: 10, y: 10, h: false, o: true, b: objects, n: 'Objects', c: two ? 2 : 1 },
    ...rows.map((b, i) => ({ id: i ? 'actions' + (i + 1) : 'actions', x: x0, y: 10 + 65 * i, h: true, o: true, b, n: i ? 'Modify ' + (i + 1) : 'Modify' })),
  ];
  // os estilos copiados: ao lado do conta-gotas, se couber antes dos painéis; senão, embaixo
  if (styleDefs.size) {
    const st = [...styleDefs.keys()], [sLen] = stripSize(st.length, true);
    const last = rows.length - 1, end = x0 + stripSize(rows[last].length, true)[0] + 15;
    const room = end + sLen <= W - 232;
    out.push({ id: 'styles', x: room ? end : x0, y: 10 + 65 * (room ? last : rows.length), h: true, o: true, b: st });
  }
  // os botões de objeto: numa paleta embaixo da Modify (e da dos estilos, se ela também ficou embaixo)
  if (objDefs.size) {
    const below = out.filter((p) => p.h && p.x === x0).length;
    out.push({ id: 'objbtns', x: x0, y: 10 + 65 * below, h: true, o: true, b: [...objDefs.keys()] });
  }
  out.push({ id: 'view', x: bx, y: by, h: true, o: true, b: config, n: 'Config' });
  return out;
}

// onde ficam, no arranjo atual, as paletas de cima e de baixo (para os painéis não ficarem por cima)
function stripBounds() {
  const H = window.innerHeight, W = window.innerWidth;
  let top = 60, bottom = H - 45;
  // à direita das paletas verticais encostadas no lado esquerdo
  const left = Math.max(75, ...S.ui.strips.filter((s) => !s.horizontal && !s.dock && s.x < W / 3).map((s) => s.x + s.span + 15));
  for (const s of S.ui.strips) {
    if (!s.horizontal) continue;
    if (s.y < H / 3) top = Math.max(top, s.y + s.span);
    // uma paleta de baixo que passa por cima da faixa do painel Info
    else if (s.x < left + 232 && s.x + stripLen(s) > left) bottom = Math.min(bottom, s.y - 10);
  }
  return { top, bottom, left, W, H };
}

// Confere o arranjo guardado: cada botão aparece uma vez só, e um botão que não
// estiver em nenhuma paleta (por exemplo, criado numa versão mais nova) volta para a primeira.
function loadLayout() {
  const saved = store.get('layout', null);
  if (!saved || !Array.isArray(saved.strips)) return defaultLayout();
  const seen = new Set(), out = [];
  for (const st of saved.strips.slice(0, 30)) {
    if (!st || typeof st.id !== 'string' || !Number.isFinite(st.x) || !Number.isFinite(st.y) || !Array.isArray(st.b)) continue;
    const b = st.b.filter((n) => typeof n === 'string' && Object.hasOwn(buttons, n) && !seen.has(n) && seen.add(n));
    out.push({ id: st.id.slice(0, 40), x: st.x, y: st.y, h: !!st.h, o: st.o !== false, b, d: st.d, n: typeof st.n === 'string' ? st.n : '', c: st.c });
  }
  if (!out.length) return defaultLayout();
  // Botões que o arranjo guardado não conhece (criados numa versão mais nova): cada um entra
  // logo depois do vizinho que tem na ordem de fábrica (a polilinha depois da elipse, por
  // exemplo); sem vizinho à vista, vai para a primeira paleta.
  const order = Object.keys(buttons);
  order.forEach((n, i) => {
    if (seen.has(n)) return;
    seen.add(n);
    for (let k = i - 1; k >= 0; k--) {
      const st = out.find((s) => s.b.includes(order[k]));
      if (st) { st.b.splice(st.b.indexOf(order[k]) + 1, 0, n); return; }
    }
    out[0].b.unshift(n);
  });
  return out;
}

function addStrip(st) {
  const s = new Strip(G.menu, { id: st.id, x: st.x ?? 0, y: st.y, horizontal: st.h, open: st.o, dock: st.d, name: st.n, cols: st.c, onChange: saveLayout, onHold: stripMenu });
  for (const name of st.b) s.insert(buttons[name]);
  s.layout();
  S.ui.strips.push(s);
  return s;
}

function applyLayout(list) {
  for (const s of S.ui.strips) s.destroy();
  S.ui.strips = [];
  list.forEach((st, i) => {
    const s = addStrip(st);
    if (st.x === null && i > 0) { s.x = S.ui.strips[i - 1].x + S.ui.strips[i - 1].span + 15; s.place(); }
  });
  for (const s of S.ui.strips) s.clampToView();
}

function removeStrip(s) {
  s.destroy();
  S.ui.strips = S.ui.strips.filter((x) => x !== s);
}

function buildPalettes() {
  makeButtons();
  applyLayout(loadLayout());
  const h = panelHomes();
  makeStylePanels(h); // a paleta Styles e as que saíram dela (seções arrastadas para fora)
  panels.layers = new Panel(G.menu, { id: 'layers', title: 'Levels', width: PW, ...h.layers, build: buildLayersPanel });
  panels.layers.onMoved = () => panels.layers.refresh(); // quantas linhas cabem depende de onde o painel está
  // painel de contexto (opções da seta): embaixo à esquerda, fora do caminho de quem desenha
  panels.info = new Panel(G.menu, { id: 'info', title: 'Info', width: PW, ...h.info, build: buildInfoPanel });
  panels.info.setShown(false);
  awayHooks(panels.info); // o desvio para não cobrir a seleção não é guardado
  if (focus?.shape) {
    panels.shapes = new Panel(G.menu, { id: 'shapes', title: 'Shapes', width: shapesSize.w, ...h.shapes, build: buildShapesPanel });
    shapesGrip();
    panels.result = new Panel(G.menu, { id: 'result', title: 'Result', width: resultSize.w, ...h.result, build: buildResultPanel });
    resultGrip();
    awayHooks(panels.shapes);
    awayHooks(panels.result);
    loadPaper().catch(() => toast('Could not load the shape tools'));
  }

  layoutPalettes();
  setTool(S.tool);
  setGrid(S.grid);
}

// Posições iniciais dos painéis, conforme o arranjo das paletas (depois cada pessoa arrasta para
// onde quiser; o navegador lembra):
//  - tela alta: à direita, Traço em cima e Níveis embaixo;
//  - tela larga mas não tão alta: lado a lado, para os níveis não ficarem espremidos;
//  - tela pequena: Traço começa recolhido e Níveis logo abaixo.
// Se as paletas de cima chegam até onde os painéis ficam, eles começam abaixo delas.
const PW = 212, STYLE_H = 630;
function panelHomes() {
  const W = window.innerWidth, H = window.innerHeight;
  const wide = W >= 940;
  const stack = H >= 70 + STYLE_H + 275; // sobra altura para uns cinco níveis embaixo
  const side = !stack && wide;
  const reach = side ? 2 * PW + 30 : PW + 20;
  const top = Math.max(wide ? 10 : 70, ...S.ui.strips.filter((s) => s.horizontal && s.y < H / 3 && s.x + stripLen(s) > W - reach).map((s) => s.y + s.span + 10));
  const B = stripBounds();
  // tela de celular: o Info não cabe ao lado dos painéis da direita; aí Níveis também começa
  // recolhido e o Info fica logo abaixo das duas tampas
  const narrow = B.left + PW + 10 > W - PW - 10;
  const h = {
    style: { x: W - PW - 10, y: top, open: W >= 600 }, // aberto, menos no celular
    layers: { x: side ? W - 2 * PW - 20 : W - PW - 10, y: stack ? top + STYLE_H : side ? top : top + 35, open: !narrow },
    info: { x: B.left, y: narrow ? top + 80 : Math.max(B.top + 15, B.bottom - 410), open: true },
  };
  if (focus?.shape) {
    const sy = Math.max(140, B.top + 15);
    h.shapes = { x: B.left, y: sy, open: true };
    h.result = { x: B.left + shapesSize.w + 10, y: sy, open: true };
    // o painel Info vai para o lado, embaixo da miniatura, para não cobrir a árvore
    h.info = { x: B.left + shapesSize.w + 10, y: sy + 215, open: true };
  }
  return h;
}

function layoutPalettes() {
  for (const s of S.ui.strips) { s.layout(); s.clampToView(); }
  for (const p of Object.values(panels)) { p.refresh(); p.clampToView(); }
  spreadTabs(); // aletas que ficariam umas em cima das outras na janela deste tamanho
}

// Segurar um botão e arrastar: ele descola da paleta e segue o dedo. Solto em cima de
// outra paleta, entra nela (no lugar tracejado); solto no vazio, vira uma paleta nova.
function liftAction(btn, e, stay = null) {
  const from = btn.strip, wasH = from.horizontal, x0 = e.clientX, y0 = e.clientY;
  const home = from.remove(btn);
  const ghost = el('g', { class: 'nohit' }, G.menu);
  setCursor('grabbing');
  const ring = el('rect', { x: -25, y: -25, width: 50, height: 50, rx: 10, fill: 'none', stroke: 'white', 'stroke-width': 3 }, ghost);
  ghost.appendChild(btn.g);
  btn.g.setAttribute('transform', 'scale(1.15) translate(-25 -25)');
  // pulso de destaque, como o do protótipo ao segurar o menu
  animate(500, (k) => setAttrs(ring, { transform: `scale(${1.15 + k})`, 'stroke-opacity': 0.9 * (1 - k) }));
  let target = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX} ${ev.clientY})`);
    target = [...S.ui.strips].reverse().find((s) => s.near(ev.clientX, ev.clientY)) || null;
    for (const s of S.ui.strips) s.setGap(s === target ? s.indexAt(ev.clientX, ev.clientY) : null);
  };
  const settle = () => {
    ghost.remove();
    for (const s of S.ui.strips) s.setGap(null);
  };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      // segurou e soltou sem arrastar (botão de estilo): volta para o lugar e abre o menu dele
      if (stay && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 12) { settle(); from.insert(btn, home); return stay(ev); }
      const index = target ? target.indexAt(ev.clientX, ev.clientY) : 0;
      const overPanel = Object.values(panels).some((p) => p.g.contains(document.elementFromPoint(ev.clientX, ev.clientY)));
      settle();
      if (target) target.insert(btn, index);
      else if (overPanel) from.insert(btn, home); // em cima de um painel não é lugar: volta
      else addStrip({ id: 'p' + uid(), x: ev.clientX - (wasH ? 55 : 25), y: ev.clientY - (wasH ? 25 : 55), h: wasH, o: true, b: [btn.name] }).clampToView();
      if (!from.buttons.length && S.ui.strips.length > 1) removeStrip(from); // paleta que ficou vazia some
      saveLayout();
    },
    cancel() { settle(); from.insert(btn, home); },
  };
}

// ---- menu das paletas (segurar o dedo numa tampa)

// (S.ui.popup: ver o estado, lá em cima)

function closePopup() {
  S.ui.popup?.remove();
  S.ui.popup = null;
}

function openPopup(x, y, items, RW = 250) {
  closePopup();
  const RH = 44;
  S.ui.popup = el('g', null, G.top);
  ui(el('rect', { width: RW, height: items.length * RH + 12, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, S.ui.popup), {});
  items.forEach(([text, run], i) => {
    const row = el('g', { transform: `translate(6 ${6 + i * RH})` }, S.ui.popup);
    el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, row);
    el('text', { x: 14, y: 25, 'font-size': 14, fill: 'var(--ink)', 'pointer-events': 'none' }, row).textContent = text;
    ui(row, { tap() { closePopup(); run(); } });
  });
  const px = clamp(x, 6, window.innerWidth - RW - 6), py = clamp(y, 6, window.innerHeight - items.length * RH - 18);
  S.ui.popup.setAttribute('transform', `translate(${px} ${py})`);
}

// procura, a partir de (x0, y0), um lugar onde a paleta nova não fique em cima de outra
function freeSpot(x0, y0, w, h) {
  const taken = [...S.ui.strips.map((s) => s.back), ...Object.values(panels).map((p) => p.g)].map((n) => n.getBoundingClientRect());
  const free = (x, y) => !taken.some((r) => x < r.right + 10 && x + w > r.left - 10 && y < r.bottom + 10 && y + h > r.top - 10);
  const W = window.innerWidth, H = window.innerHeight;
  for (let y = y0, row = 0; row < 14; row++, y = 10 + ((y - 10 + 65) % Math.max(65, H - h - 60))) {
    for (let x = row ? 10 : x0; x + w < W; x += 65) if (free(x, y)) return { x, y };
  }
  return { x: x0, y: y0 };
}

function stripMenu(s, e) {
  openPopup(e.clientX + 14, e.clientY + 14, [
    ['New palette', () => {
      const [w, h] = s.horizontal ? [110, 50] : [50, 110]; // tamanho de uma paleta vazia
      const spot = freeSpot(s.x + (s.horizontal ? 0 : s.span + 15), s.y + (s.horizontal ? s.span + 15 : 0), w, h);
      addStrip({ id: 'p' + uid(), ...spot, h: s.horizontal, o: true, b: [] }).clampToView();
      saveLayout();
      toast('Palette created: hold a button and drag it here');
    }],
    ['Delete this palette', () => {
      if (S.ui.strips.length <= 1) return toast('At least one palette must remain');
      const other = S.ui.strips.find((x) => x !== s);
      const moved = s.buttons.slice();
      for (const b of moved) { s.remove(b); other.insert(b); } // nenhum botão se perde
      removeStrip(s);
      other.clampToView();
      saveLayout();
      if (moved.length) toast(`Its ${moved.length} buttons moved to another palette`);
    }],
    // nome que aparece na aleta quando a paleta é guardada na borda da tela
    [s.name ? `Rename the tab (${s.name.length > 12 ? s.name.slice(0, 11) + '…' : s.name})` : 'Name the tab', () => {
      const t = prompt('Name shown on the tab when this palette is kept at a screen edge (empty = the icon of its first button)', s.name);
      if (t === null) return;
      s.setName(t);
      if (!s.dock) toast('Push the palette against a screen edge and wait to make it a tab');
    }],
    ['Restore the default palettes', restoreLayout],
  ]);
}

// volta ao arranjo de fábrica (paletas e painéis); os botões de estilo continuam, na paleta deles
function restoreLayout() {
  store.set('layout', null);
  applyLayout(defaultLayout());
  resetStyleGroups();
  const h = panelHomes();
  for (const [id, p] of Object.entries(panels)) { if (h[id]) p.home = h[id]; p.reset(); }
  saveLayout();
  toast('Default palettes restored');
}

// ---- botões de estilo
// O conta-gotas de estilo (botão "copystyle") copia o estilo de uma figura para um botão novo,
// que mora numa paleta como qualquer outro botão. Tocar no botão aplica o estilo à seleção;
// arrastá-lo para cima de uma figura aplica a ela (e ao grupo dela); segurá-lo abre o menu:
// escolher o que ele muda, mover para outra paleta, remover. Segurar e arrastar move o botão,
// como nos outros. Os botões ficam neste navegador, junto com o arranjo das paletas.
//   def = { id, s: { stroke, sw | size, dash, dl, dg, op, fill, grad, fill2, gang, hatch, hgap, hcol, h1, h2, hs }, a: [aspectos] }

const STYLE_ASPECTS = [
  ['stroke', 'Stroke color'], ['sw', 'Thickness (text: letter outline)'], ['dash', 'Line type and dash spacing'], ['op', 'Opacity'],
  ['fill', 'Fill color'], ['grad', 'Gradient'], ['hatch', 'Pattern and its color'], ['heads', 'Arrowheads'],
  ['thick', 'Thick arrow body width'], ['rr', 'Rounded corners'], ['font', 'Font, bold and italic'], ['nib', 'Pen tip'],
];
const styleDefs = new Map(); // nome do botão ('style:<id>') -> def
const saveStyles = () => store.set('styles', [...styleDefs.values()]);
// os aspectos que um estilo tem como mudar (um traço não tem preenchimento; só a seta tem pontas)
const styleHas = (s, k) => (k === 'fill' || k === 'grad' || k === 'hatch' ? 'fill' in s : k === 'heads' ? 'h1' in s : k === 'thick' ? 'thick' in s : k === 'rr' ? 'rr' in s : k === 'font' ? 'font' in s : k === 'nib' ? 'nib' in s : k === 'sw' ? 'sw' in s || 'size' in s : true);

// (S.ui.pickingStyle: ver o estado, lá em cima)
// (S.ui.styleMove: ver o estado, lá em cima)

function setPickStyle(on) {
  S.ui.pickingStyle = on;
  if (on && S.ui.pickingObject) setPickObject(false);
  actionButtons.copystyle?.setActive(on);
  refreshCursor();
  if (on) toast('Tap a figure to copy its style');
}

function captureStyle(o) {
  const s = { stroke: o.stroke, dash: o.dash || 'solid', dl: o.dl ?? 1, dg: o.dg ?? 1, op: o.op ?? 1, so: o.so ?? 1, fa: o.fa ?? 1, pa: o.pa ?? 1 };
  if (isTexty(o)) s.size = o.size; else s.sw = o.sw;
  if (isTexty(o)) s.sw = o.ow > 0 ? Math.round(o.ow * o.size * 100) / 100 : 0; // contorno das letras
  const a = ['stroke', 'sw', 'dash', 'op'];
  if (fillable(o)) {
    // o preenchimento em duas camadas (fundo e padrão), já no formato novo
    const fl = fillLayers(o);
    Object.assign(s, { fill: fl.base, grad: fl.grad || 'none', fill2: o.fill2 && o.fill2 !== 'none' ? o.fill2 : '#ffffff', gang: o.gang || 0, gpts: o.gpts || [], hatch: fl.pat || 'solid', hgap: o.hgap || 10, hw: o.hw || 0, hcol: fl.pat ? fl.pcol : '#1e1e1e' });
    a.push('fill', 'grad', 'hatch');
  }
  if (o.type === 'line') {
    const [h1, h2] = lineHeads(o);
    Object.assign(s, { h1, h2, hs: o.hs ?? 1, thick: o.thick || 0 });
    a.push('heads', 'thick');
  }
  if (o.type === 'rect') { s.rr = o.rr || 0; a.push('rr'); }
  if (o.type === 'path') { s.nib = nibOf(o); s.nang = o.nang ?? 45; a.push('nib'); }
  if (o.type === 'image') s.fo = o.fo ?? 1; // a opacidade da moldura vai junto com a opacidade
  if (o.type === 'text') {
    const f = textFont(o);
    Object.assign(s, { font: f.family, bold: f.bold, italic: f.italic });
    a.push('font');
  }
  return { s, a };
}

// a figura debaixo do ponteiro; sem acerto no contorno (forma vazada), a menor cuja caixa contém o ponto
function figureAt(ev) {
  const id = objectUnder(ev);
  if (id) return id;
  const p = toWorld(ev.clientX, ev.clientY);
  let best = null, area = Infinity;
  for (const o of Object.values(S.doc.objects)) {
    const g = nodes.get(o.id);
    if (!g || g.style.display === 'none' || g.classList.contains('nopick') || !pickable(o) || !usable(layerOf(o.layer))) continue;
    const b = aabb(o), a = b.w * b.h;
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && a < area) { best = o.id; area = a; }
  }
  return best;
}

const visible = (o) => isTexty(o) || o.type === 'image' || o.stroke !== 'none' || (fillable(o) && (() => { const fl = fillLayers(o); return fl.base !== 'none' || !!fl.pat; })());

// o que muda no objeto o para ele ficar com o estilo (só os aspectos escolhidos)
function styleOnto(o, s, a) {
  const on = (k) => a.includes(k) && styleHas(s, k);
  const p = {};
  if (on('stroke')) {
    p.stroke = s.stroke;
    // de um texto para outro, o contorno das letras vai junto com a cor do traço
  }
  if (on('op')) p.op = s.op;
  if (on('op') && o.type === 'image' && 'fo' in s) p.fo = s.fo;
  // as opacidades do traço, do fundo e do padrão (um botão de antes delas só tem o `op`)
  if (on('op') && o.type !== 'image' && 'so' in s) Object.assign(p, { so: s.so, ...(fillable({ ...o, ...p }) ? { fa: s.fa, pa: s.pa } : {}) });
  // tipo de linha e espaçamento do tracejado (nos textos e fórmulas, o do contorno das letras)
  if (on('dash')) Object.assign(p, { dash: s.dash, dl: s.dl ?? 1, dg: s.dg ?? 1 });
  // espessura de traço vai para traços; tamanho de letra, para textos
  // espessura: traço nas formas, contorno das letras nos textos, tamanho nas fórmulas
  if (on('sw')) {
    if (isTexty(o)) { if ('sw' in s) Object.assign(p, s.sw > 0 ? textOutline({ ...o, ...p }, s.sw) : { ow: 0 }); }
    else if (s.sw) p.sw = s.sw;
  }
  // seta grossa: a largura do corpo (0 = seta fina); retângulo: o raio dos cantos
  if (o.type === 'line' && on('thick')) p.thick = s.thick;
  if (o.type === 'rect' && on('rr')) p.rr = s.rr;
  if (o.type === 'path' && on('nib')) { p.nib = s.nib; if (s.nib === 'fountain') p.nang = s.nang ?? 45; }
  // (a seta que fica grossa passa a ter preenchimento)
  if (fillable({ ...o, ...p }) && (on('fill') || on('grad') || on('hatch'))) {
    // formato antigo (hachura na cor do preenchimento, sem fundo): passa para o de duas camadas
    if (o.hatch && o.hatch !== 'solid' && !o.hcol) { p.hcol = o.fill; p.fill = 'none'; }
    if (on('fill')) p.fill = s.fill;
    if (on('grad')) {
      p.grad = s.grad;
      if (s.grad !== 'none') Object.assign(p, { fill2: s.fill2, gang: s.gang });
      const gp = s.grad !== 'none' && s.gpts?.length === 4 ? s.gpts : [];
      if (gp.length || o.gpts?.length) p.gpts = gp;
    }
    if (on('hatch')) { p.hatch = s.hatch; if (s.hatch !== 'solid') Object.assign(p, { hgap: s.hgap, hcol: s.hcol, ...('hw' in s ? { hw: s.hw } : {}) }); }
  }
  if (o.type === 'line' && on('heads')) Object.assign(p, { h1: s.h1, h2: s.h2, hs: s.hs });
  if (o.type === 'text' && on('font')) Object.assign(p, { font: s.font, bold: !!s.bold, italic: !!s.italic });
  // não deixa o objeto ficar invisível (sem traço, sem fundo e sem padrão): aí o traço fica como estava
  if (!visible({ ...o, ...p })) { delete p.stroke; if (!visible({ ...o, ...p })) return null; }
  for (const k of Object.keys(p)) if (current(o, k) === p[k]) delete p[k];
  return Object.keys(p).length ? p : null;
}

// aplica o estilo do botão `name` aos objetos `ids` (um passo só no desfazer)
function applyStyle(name, ids, adopt) {
  const d = styleDefs.get(name);
  if (!d) return false;
  const ops = [];
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (!o || !usable(layerOf(o.layer))) continue;
    const p = styleOnto(o, d.s, d.a);
    if (p) ops.push({ k: 'set', id, p });
  }
  if (!ops.length) { toast('Nothing to change: it already has this style'); return false; }
  exec(ops);
  if (adopt) selectionChanged(); // o painel de traço mostra o estilo novo
  return true;
}

// a miniatura do estilo, numa caixa 50×50 (o desenho do botão)
function stylePreview(parent, d, key) {
  const { s, a } = d, on = (k) => a.includes(k) && styleHas(s, k);
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  const art = el('g', { opacity: on('op') ? s.op * ('fill' in s ? 1 : s.so ?? 1) : 1 }, g);
  // o que o botão não muda aparece neutro (cinza, fino, contínuo, sem preenchimento)
  const stroke = on('stroke') ? s.stroke : '#adb5bd';
  const w = on('sw') && s.sw ? clamp(s.sw, 1, 7) : 2;
  const line = {
    fill: 'none', stroke, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'stroke-dasharray': on('dash') && s.dash !== 'solid' ? dashArray({ dash: s.dash, dl: s.dl, dg: s.dg, sw: w }) : null,
  };
  if ('fill' in s) {
    const box = { x: 12, y: 12, width: 26, height: 26, rx: 3 };
    let base = on('fill') ? s.fill : 'none';
    if (base !== 'none' && on('grad') && s.grad !== 'none') {
      const id = `sty-${key}-g`, c = Math.cos((s.gang * Math.PI) / 180), n = Math.sin((s.gang * Math.PI) / 180);
      const gr = el(s.grad === 'linear' ? 'linearGradient' : 'radialGradient', s.grad === 'linear' ? { id, x1: r2(0.5 - c / 2), y1: r2(0.5 - n / 2), x2: r2(0.5 + c / 2), y2: r2(0.5 + n / 2) } : { id }, g);
      el('stop', { offset: 0, 'stop-color': base }, gr);
      el('stop', { offset: 1, 'stop-color': s.fill2 === 'none' ? '#ffffff' : s.fill2 }, gr);
      base = `url(#${id})`;
    }
    const al = (k) => (on('op') && s[k] < 1 ? s[k] : null);
    el('rect', { ...box, fill: base, 'fill-opacity': al('fa') }, art);
    if (on('hatch') && s.hatch !== 'solid' && s.hcol !== 'none') {
      const id = `sty-${key}-p`;
      buildTree(hatchTile(s.hatch, 6, s.hcol), el('pattern', { id, patternUnits: 'userSpaceOnUse', width: 6, height: 6 }, g));
      el('rect', { ...box, fill: `url(#${id})`, 'fill-opacity': al('pa') }, art);
    }
    el('rect', { ...box, ...line, 'stroke-opacity': al('so') }, art);
  } else if (s.size) {
    el('text', { x: 25, y: 32, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': on('font') ? (s.bold ? 'bold' : 'normal') : 'bold', 'font-style': on('font') && s.italic ? 'italic' : 'normal', 'font-family': FONT_FAMILIES[on('font') ? s.font : 'sans'] || FONT_FAMILIES.sans, fill: stroke === 'none' ? '#1e1e1e' : stroke }, art).textContent = 'Aa';
  } else if (on('nib') && s.nib && s.nib !== 'round') {
    // traço com ponta: a miniatura da ponta, na cor do traço
    const box = el('g', { transform: 'translate(5 8)' }, art);
    nibSample(box, s.nib, 40, 34, stroke, s.nang ?? 45);
  } else {
    el('path', { d: 'M13 37 L37 13', ...line }, art);
    const solid = { ...line, 'stroke-dasharray': null, 'stroke-width': Math.min(w, 3) };
    if (on('heads') && s.h2 !== 'none') el('path', { d: 'M28 13 H37 V22', ...solid }, art);
    if (on('heads') && s.h1 !== 'none') el('path', { d: 'M13 28 V37 H22', ...solid }, art);
  }
  return g;
}

function styleTitle(d) {
  const what = STYLE_ASPECTS.filter(([k]) => d.a.includes(k) && styleHas(d.s, k)).map(([, t]) => t.toLowerCase()).join(', ');
  return `Style (${what}): tap to apply to the selection, drag onto a figure, hold for options`;
}

function addStyleButton(d) {
  const name = 'style:' + d.id;
  const b = button({
    icon: null,
    title: styleTitle(d),
    tap: () => (S.sel.size ? applyStyle(name, [...S.sel], true) : toast('Select figures first, or drag this style onto a figure')),
    dragOut: (e) => handOff(e, () => styleDropAction(name, e)),
    // segurar: o botão descola (dá para levá-lo a outra paleta); soltando no mesmo lugar, abre o menu
    hold: (e) => handOff(e, () => liftAction(b, e, (ev) => styleMenu(name, ev))),
  });
  b.name = name;
  b.preview = stylePreview(b.g, d, d.id + 'b');
  styleDefs.set(name, d);
  buttons[name] = b;
  styleLabel(b);
  return b;
}

// com os nomes dos botões ligados, o botão de estilo se chama "Style" e a amostra encolhe e sobe,
// como os ícones dos outros botões
function styleLabel(b) {
  b.setLabel(S.labels ? 'Style' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}

function redrawStyleButton(name) {
  const b = buttons[name], d = styleDefs.get(name);
  b.preview.remove();
  b.preview = stylePreview(b.g, d, d.id + 'b');
  styleLabel(b);
  b.g.querySelector('title').textContent = styleTitle(d);
}

// os botões guardados neste navegador (conferidos: o armazenamento pode ter qualquer coisa)
function loadStyles() {
  const list = store.get('styles', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, 200)) {
    if (!d || typeof d.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(d.id) || !d.s || typeof d.s !== 'object' || !Array.isArray(d.a)) continue;
    addStyleButton({ id: d.id, s: d.s, a: d.a.filter((k) => STYLE_ASPECTS.some(([x]) => x === k)) });
  }
}

// a paleta dos estilos: a do botão de estilo mais recente; se não houver, uma nova perto do conta-gotas
function styleStrip() {
  for (const name of [...styleDefs.keys()].reverse()) if (buttons[name]?.strip) return buttons[name].strip;
  const c = actionButtons.copystyle, r = c.g.getBoundingClientRect(), H = c.strip ? c.strip.horizontal : true;
  // logo depois da paleta do conta-gotas (na mesma fila); se não couber, procura embaixo
  const spot = c.strip
    ? freeSpot(Math.round(c.strip.x + (H ? stripLen(c.strip) + 15 : 0)), Math.round(c.strip.y + (H ? 0 : stripLen(c.strip) + 15)), H ? 110 : 50, H ? 50 : 110)
    : freeSpot(Math.round(r.left), Math.round(r.bottom + 15), H ? 110 : 50, H ? 50 : 110);
  return addStrip({ id: 'p' + uid(), ...spot, h: H, o: true, b: [] });
}

function copyStyleFrom(o) {
  const strip = styleStrip();
  const b = addStyleButton({ id: uid(), ...captureStyle(o) });
  strip.insert(b);
  strip.clampToView();
  saveStyles();
  saveLayout();
  toast('Style copied: tap it to apply to the selection, or drag it onto a figure');
}

// conta-gotas ligado: toque numa figura copia o estilo dela
function pickStyleAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const o = S.doc.objects[figureAt(ev)];
      if (!o) return toast('Tap a figure to copy its style');
      setPickStyle(false);
      copyStyleFrom(o);
    },
    cancel() {},
  };
}

// contorno, na tela, de um conjunto de objetos (a figura que o arrasto vai atingir)
function outlineOn(poly, objs) {
  if (!objs.length) return poly.setAttribute('visibility', 'hidden');
  const pts = frameCorners(selFrame(objs)).map(toScreen);
  setAttrs(poly, { visibility: 'visible', points: pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ') });
}
// a figura debaixo do ponteiro durante um arrasto vindo das paletas (nada se o ponteiro está numa paleta)
function dragFigure(ev) {
  const top = document.elementFromPoint(ev.clientX, ev.clientY);
  return top && (G.menu.contains(top) || G.top.contains(top)) ? null : figureAt(ev);
}

// arrastar o conta-gotas até uma figura: o estilo dela vira um botão
function pickDropAction(e) {
  if (S.ui.pickingStyle) setPickStyle(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('copystyle'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let id = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    id = dragFigure(ev);
    outlineOn(hi, id && S.doc.objects[id] ? [S.doc.objects[id]] : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (id && S.doc.objects[id]) copyStyleFrom(S.doc.objects[id]);
      else toast('Drop the eyedropper on a figure to copy its style');
    },
    cancel: done,
  };
}

// arrastar o botão de estilo para uma figura: ela (e o grupo dela) fica com o estilo
function styleDropAction(name, e) {
  const d = styleDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  stylePreview(ghost, d, d.id + 'd');
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let ids = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    const id = top && (G.menu.contains(top) || G.top.contains(top)) ? null : figureAt(ev);
    ids = id ? [...withGroups([id])] : null;
    const objs = ids ? ids.map((i) => S.doc.objects[i]).filter(Boolean) : [];
    if (!objs.length) return hi.setAttribute('visibility', 'hidden');
    const pts = frameCorners(selFrame(objs)).map(toScreen);
    setAttrs(hi, { visibility: 'visible', points: pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ') });
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (ids) applyStyle(name, ids, ids.some((i) => S.sel.has(i)));
      else toast('Drop the style on a figure');
    },
    cancel: done,
  };
}

// menu do botão de estilo (segurar o botão e soltar sem arrastar)
function styleMenu(name, ev) {
  const items = [];
  if (S.sel.size) items.push(['Apply to the selection', () => applyStyle(name, [...S.sel], true)]);
  items.push(
    ['Choose what it changes…', () => styleEditor(name, ev.clientX + 14, ev.clientY + 14)],
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this style', () => removeStyle(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}

// editar: cada aspecto é uma linha com o valor que o botão guarda (cor, espessura, tipo de linha…);
// as linhas ligadas ficam destacadas, como o nível ativo no painel Levels. Tocar liga/desliga.
const HEAD_NAME = { none: 'None', open: 'Open', tri: 'Triangle', dot: 'Dot', diamond: 'Diamond', bar: 'Bar' };
function styleValue(s, k) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  switch (k) {
    case 'stroke': return { text: colorName(s.stroke), colors: [s.stroke] };
    case 'sw': return { text: s.size ? (s.sw > 0 ? `Letter outline ${s.sw} px` : 'No letter outline') : `${s.sw} px` };
    case 'dash': return { text: nameOf(LINE_BUTTONS, s.dash) + (s.dash !== 'solid' ? spacingText(s) : ''), dash: s.dash, dl: s.dl, dg: s.dg };
    case 'op': {
      const v = ['so', 'fa', 'pa'].map((k) => (s[k] ?? 1) * s.op);
      return { text: 'fill' in s && (v[1] !== v[0] || v[2] !== v[0]) ? `Stroke ${pct(v[0])} · Fill ${pct(v[1])} · Pattern ${pct(v[2])}` : pct(v[0]) };
    }
    case 'fill': return { text: colorName(s.fill), colors: [s.fill] };
    case 'grad': return s.grad === 'none' ? { text: 'None' } : { text: (s.grad === 'linear' ? (s.gpts?.length === 4 ? 'Linear' : `Linear ${s.gang}°`) : 'Radial') + (s.gpts?.length === 4 ? ' · own dots' : ''), colors: [s.fill, s.fill2] };
    case 'hatch': return s.hatch === 'solid' ? { text: 'None' } : { text: `${nameOf(HATCH_BUTTONS, s.hatch)} · ${s.hgap} px${s.hw > 0 ? ` · lines ${s.hw} px` : ''}`, colors: [s.hcol] };
    case 'heads': return { text: `Start ${HEAD_NAME[s.h1] || s.h1} · End ${HEAD_NAME[s.h2] || s.h2}${s.hs !== 1 ? ` · ×${s.hs}` : ''}` };
    case 'thick': return { text: s.thick > 0 ? `${r2(s.thick)} px` : 'Thin arrow' };
    case 'rr': return { text: s.rr > 0 ? `Radius ${r2(s.rr)} px` : 'Square corners' };
    default: return { text: '' };
  }
}

function styleEditor(name, x, y) {
  const d = styleDefs.get(name);
  if (!d) return;
  closePopup();
  const RW = 340, RH = 40, TOP = 30;
  const list = STYLE_ASPECTS.filter(([k]) => styleHas(d.s, k));
  const H = TOP + (list.length + 1) * RH + 10;
  S.ui.popup = el('g', null, G.top);
  ui(el('rect', { width: RW, height: H, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, S.ui.popup), {});
  el('text', { x: 14, y: 20, 'font-size': 12, fill: 'var(--popup-text)', opacity: 0.8, 'pointer-events': 'none' }, S.ui.popup).textContent = 'Highlighted = what this style changes (tap to switch)';
  const toggle = (k) => {
    if (d.a.includes(k)) {
      if (d.a.filter((x2) => styleHas(d.s, x2)).length <= 1) return toast('A style must change at least one thing');
      d.a = d.a.filter((x2) => x2 !== k);
    } else d.a = STYLE_ASPECTS.map(([x2]) => x2).filter((x2) => x2 === k || d.a.includes(x2));
    saveStyles();
    redrawStyleButton(name);
    styleEditor(name, x, y);
  };
  list.forEach(([k, title], i) => {
    const on = d.a.includes(k), v = styleValue(d.s, k);
    const row = el('g', { transform: `translate(6 ${TOP + i * RH})`, color: on ? 'var(--ink-on)' : 'var(--row-text)' }, S.ui.popup);
    el('title', null, row).textContent = `${title}: ${on ? 'changed by this style (tap to leave it alone)' : 'left alone (tap to change it too)'}`;
    el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: on ? 'url(#gradOn)' : 'var(--row)', stroke: 'var(--on-edge)', 'stroke-width': on ? 2 : 0 }, row);
    const fade = on ? 1 : 0.6;
    el('text', { x: 12, y: 23, 'font-size': 13.5, 'font-weight': on ? 'bold' : 'normal', fill: 'currentColor', opacity: fade, 'pointer-events': 'none' }, row).textContent = title;
    const val = el('text', { x: RW - 24, y: 23, 'font-size': 13, 'text-anchor': 'end', fill: 'currentColor', opacity: fade, 'pointer-events': 'none' }, row);
    val.textContent = v.text;
    let vx = RW - 24 - (val.getComputedTextLength?.() || v.text.length * 7) - 8;
    if (v.dash) {
      // amostra do tipo de linha
      el('line', { x1: vx - 34, y1: 18, x2: vx, y2: 18, stroke: 'currentColor', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: fade, 'stroke-dasharray': v.dash === 'solid' ? null : dashArray({ dash: v.dash, dl: v.dl, dg: v.dg, sw: 2.5 }), 'pointer-events': 'none' }, row);
    }
    for (const c of (v.colors || []).slice().reverse()) {
      vx -= 16;
      el('rect', { x: vx, y: 10, width: 16, height: 16, rx: 3, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1, opacity: on ? 1 : 0.7, 'pointer-events': 'none' }, row);
      if (c === 'none') el('path', { d: `M${vx + 2} 24 L${vx + 14} 12`, stroke: '#e03131', 'stroke-width': 1.6, 'pointer-events': 'none' }, row);
      vx -= 4;
    }
    ui(row, { tap: () => toggle(k) });
  });
  const done = el('g', { transform: `translate(6 ${TOP + list.length * RH})` }, S.ui.popup);
  el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, done);
  el('text', { x: (RW - 12) / 2, y: 23, 'font-size': 14, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'var(--ink)', 'pointer-events': 'none' }, done).textContent = 'Done';
  ui(done, { tap: closePopup });
  const px = clamp(x, 6, window.innerWidth - RW - 6), py = clamp(y, 6, window.innerHeight - H - 6);
  S.ui.popup.setAttribute('transform', `translate(${px} ${py})`);
}

function removeStyle(name) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  styleDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveStyles();
  saveLayout();
  toast('Style removed');
}

// "Move to another palette": o toque seguinte escolhe a paleta (ou um lugar vazio: paleta nova)
function finishStyleMove(e) {
  const b = buttons[S.ui.styleMove];
  S.ui.styleMove = null;
  if (!b?.strip) return;
  const from = b.strip, home = from.buttons.indexOf(b);
  const target = [...S.ui.strips].reverse().find((s) => s.near(e.clientX, e.clientY)) || null;
  const overPanel = Object.values(panels).some((p) => p.g.contains(document.elementFromPoint(e.clientX, e.clientY)));
  if (overPanel && !target) return toast('Not moved: tap a palette or an empty spot');
  const index = target ? target.indexAt(e.clientX, e.clientY) : 0;
  from.remove(b);
  if (target) target.insert(b, target === from && index > home ? index - 1 : index);
  else addStrip({ id: 'p' + uid(), x: e.clientX - 25, y: e.clientY - 25, h: from.horizontal, o: true, b: [b.name] }).clampToView();
  if (!from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveLayout();
}

// ---- botões de objeto
// O botão "Copy object" (Modify) guarda uma cópia da seleção (ou da figura tocada / onde ele é
// solto, com o grupo dela) num botão novo, chamado "Object", cujo desenho é a miniatura dela.
// Tocar no botão põe uma cópia idêntica no meio da tela; arrastá-lo até o desenho põe a cópia
// onde ele for solto; segurá-lo abre o menu (pôr no meio, trocar pela seleção, mover para outra
// paleta, remover). Ficam neste navegador: os objetos e a miniatura no localStorage
// (`mexendo.objbtns`), as imagens que eles usam no IndexedDB (zibzo-objects), pelo hash.
//   def = { id, objs: [objetos, com as formas guardadas nas combinadas], th: miniatura (PNG), im?: imagens (sem IndexedDB) }

const objDefs = new Map(); // nome do botão ('obj:<id>') -> def
// (S.ui.pickingObject: ver o estado, lá em cima)

// as imagens dos botões de objeto, no IndexedDB (uma imagem grande não cabe no localStorage)
let objDBp = null;
function objDB() {
  return (objDBp ||= new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('zibzo-objects', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('images');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
}
async function objImages(mode, fn) {
  const db = await objDB();
  return new Promise((ok, fail) => {
    const t = db.transaction('images', mode), out = fn(t.objectStore('images'));
    t.oncomplete = () => ok(out);
    t.onerror = t.onabort = () => fail(t.error);
  });
}
const usedImages = (objs) => [...new Set(objs.filter((o) => o.type === 'image' && typeof o.img === 'string').map((o) => o.img))];

function saveObjects() {
  try { localStorage.setItem('mexendo.objbtns', JSON.stringify([...objDefs.values()])); return true; } catch { return false; }
}

// a figura e o grupo dela, com as formas guardadas nas combinadas
function objectsWithMembers(ids) {
  const out = [], seen = new Set();
  const add = (o) => { if (!o || seen.has(o.id)) return; seen.add(o.id); out.push(o); for (const m of membersOf(S.doc, o.id)) add(m); };
  for (const id of ids) add(S.doc.objects[id]);
  return out;
}

// a miniatura: o desenho dos objetos num PNG de até 96 px (o botão mostra 40×40)
async function objectThumb(objs) {
  await fontsReady();
  const doc = selectionDoc(objs), box = drawingBox(doc, 4);
  const k = 96 / Math.max(box.w, box.h);
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (objs.some((o) => o.type === 'image')) await new Promise((r) => setTimeout(r, 250)); // o Safari ainda abrindo as imagens
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

// o desenho do botão: a miniatura numa caixa clara de 40×40
function objectPreview(parent, d) {
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  if (d.th) el('image', { href: d.th, x: 8, y: 8, width: 34, height: 34, preserveAspectRatio: 'xMidYMid meet' }, g);
  return g;
}
function objectLabel(b) {
  b.setLabel(S.labels ? 'Object' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}
const OBJ_TITLE = 'Object: tap to add a copy in the middle of the screen; drag it (or hold and drag it) onto the drawing to put the copy there; hold without moving for options';

function addObjectButton(d) {
  const name = 'obj:' + d.id;
  const b = button({
    icon: null,
    title: OBJ_TITLE,
    tap: () => dropObjectCopy(name, null),
    dragOut: (e) => handOff(e, () => objectDropAction(name, e)),
    // segurar e arrastar também põe a cópia onde soltar; segurar e soltar sem mexer abre o menu
    hold: (e) => handOff(e, () => objectDropAction(name, e, true)),
  });
  b.name = name;
  b.preview = objectPreview(b.g, d);
  objDefs.set(name, d);
  buttons[name] = b;
  objectLabel(b);
  return b;
}
function redrawObjectButton(name) {
  const b = buttons[name], d = objDefs.get(name);
  b.preview.remove();
  b.preview = objectPreview(b.g, d);
  objectLabel(b);
}

function loadObjects() {
  const list = store.get('objbtns', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, 200)) {
    if (!d || typeof d.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(d.id) || !Array.isArray(d.objs) || !d.objs.length) continue;
    const objs = d.objs.filter((o) => o && typeof o === 'object' && typeof o.id === 'string' && typeof o.type === 'string');
    if (!objs.length) continue;
    addObjectButton({ id: d.id, objs, th: typeof d.th === 'string' && d.th.startsWith('data:image/') ? d.th : '', ...(d.im && typeof d.im === 'object' ? { im: d.im } : {}) });
  }
}

function setPickObject(on) {
  S.ui.pickingObject = on;
  if (on && S.ui.pickingStyle) setPickStyle(false);
  actionButtons.copyobject?.setActive(on);
  refreshCursor();
  if (on) toast('Tap a figure to keep a copy of it in a button (or select objects first)');
}

// a paleta dos botões de objeto: a do mais recente; se não houver, uma nova perto do "Copy object"
function objectStrip() {
  for (const name of [...objDefs.keys()].reverse()) if (buttons[name]?.strip) return buttons[name].strip;
  const c = actionButtons.copyobject, r = c.g.getBoundingClientRect(), H = c.strip ? c.strip.horizontal : true;
  const spot = c.strip
    ? freeSpot(Math.round(c.strip.x + (H ? 0 : c.strip.span + 15)), Math.round(c.strip.y + (H ? c.strip.span + 15 : 0)), H ? 110 : 50, H ? 50 : 110)
    : freeSpot(Math.round(r.left), Math.round(r.bottom + 15), H ? 110 : 50, H ? 50 : 110);
  return addStrip({ id: 'p' + uid(), ...spot, h: H, o: true, b: [] });
}

// guarda os objetos (e as imagens deles) no botão `name` (novo, se ele não existir)
async function storeObject(objs, name = null) {
  if (!objs.length) return;
  const copy = objs.map(clone);
  for (const o of copy) delete o.lock; // a cópia nasce livre
  if (JSON.stringify(copy).length > 2e6) return toast('Too big for a button: select fewer objects');
  let th = '';
  try { th = await objectThumb(copy); } catch { th = ''; }
  const d = { id: name ? objDefs.get(name).id : uid(), objs: copy, th };
  const imgs = usedImages(copy).map((id) => [id, imageOf(S.doc, id) || seenImages.get(id)]).filter(([, im]) => im);
  if (imgs.length) {
    try { await objImages('readwrite', (st) => { for (const [id, im] of imgs) st.put({ d: im.d, w: im.w, h: im.h }, id); }); }
    catch { d.im = Object.fromEntries(imgs.map(([id, im]) => [id, { d: im.d, w: im.w, h: im.h }])); } // sem IndexedDB: junto do botão
  }
  const old = name && objDefs.get(name);
  if (old) { objDefs.set(name, d); redrawObjectButton(name); }
  else {
    const strip = objectStrip(), b = addObjectButton(d);
    name = b.name;
    strip.insert(b);
    strip.clampToView();
  }
  if (!saveObjects()) {
    // não coube no armazenamento do navegador: desfaz
    if (old) { objDefs.set(name, old); redrawObjectButton(name); } else removeObject(name, true);
    saveObjects();
    return toast('Not enough room in this browser for this object button');
  }
  saveLayout();
  pruneObjectImages();
  toast(old ? 'Object button replaced' : 'Object kept: tap the new button to add a copy, or drag it onto the drawing');
}

function copyObjectFrom(ids) {
  setPickObject(false);
  const objs = objectsWithMembers(ids);
  if (!objs.length) return toast('Select objects first, or tap Copy object and then a figure');
  storeObject(objs);
}

// as imagens que nenhum botão usa mais saem do IndexedDB
function pruneObjectImages() {
  const keep = new Set([...objDefs.values()].flatMap((d) => usedImages(d.objs)));
  objImages('readwrite', (st) => {
    const r = st.getAllKeys();
    r.onsuccess = () => { for (const k of r.result) if (!keep.has(k)) st.delete(k); };
  }).catch(() => {});
}

// as imagens que os objetos usam, para a cópia levar junto (do botão, do IndexedDB ou deste desenho)
async function objectImages(d) {
  const out = {}, missing = [];
  for (const id of usedImages(d.objs)) {
    const im = d.im?.[id] || imageOf(S.doc, id) || seenImages.get(id);
    if (im) out[id] = im; else missing.push(id);
  }
  if (missing.length) {
    try {
      await objImages('readonly', (st) => {
        for (const id of missing) { const r = st.get(id); r.onsuccess = () => { if (r.result?.d) out[id] = r.result; }; }
      });
    } catch { /* sem IndexedDB */ }
  }
  return out;
}

// põe uma cópia dos objetos do botão com o centro em `at` (no mundo; null = meio da tela)
async function dropObjectCopy(name, at) {
  const d = objDefs.get(name);
  if (!d || !activeLayerOK()) return;
  if (S.ui.pickingObject) setPickObject(false);
  const images = await objectImages(d);
  // um objeto cuja imagem se perdeu (armazenamento do navegador limpo) fica de fora
  const objs = d.objs.filter((o) => o.type !== 'image' || images[o.img]);
  if (objs.length < d.objs.length) toast(objs.length ? 'Some images of this object were lost in this browser' : 'The image of this object was lost in this browser');
  if (!objs.length) return;
  pasteZibzo({ objects: objs, images, room: null }, at || toWorld(window.innerWidth / 2, window.innerHeight / 2));
}

// arrastar o botão de objeto até o desenho: a cópia fica onde ele for solto
function objectDropAction(name, e, held = false) {
  const d = objDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  objectPreview(ghost, d);
  setCursor('copy');
  let at = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 25})`);
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    const overPanel = Object.values(panels).some((p) => p.g.contains(top));
    at = top && (G.menu.contains(top) || G.top.contains(top) || overPanel) ? null : toWorld(ev.clientX, ev.clientY);
  };
  const done = () => ghost.remove();
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (held && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) return objectMenu(name, ev);
      if (at) dropObjectCopy(name, at);
      else if (!held) toast('Drop the object on the drawing');
    },
    cancel: done,
  };
}

// "Copy object" ligado: o toque numa figura guarda ela (e o grupo dela)
function pickObjectAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const id = figureAt(ev);
      if (!id) return toast('Tap a figure to keep a copy of it in a button');
      copyObjectFrom([...withGroups([id])]);
    },
    cancel() {},
  };
}

// arrastar o "Copy object" até uma figura: ela (e o grupo dela) vira um botão
function objectPickDropAction(e) {
  if (S.ui.pickingObject) setPickObject(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('copyobject'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let ids = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    const id = dragFigure(ev);
    ids = id && S.doc.objects[id] ? [...withGroups([id])] : null;
    outlineOn(hi, ids ? ids.map((i) => S.doc.objects[i]).filter(Boolean) : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (ids) copyObjectFrom(ids);
      else toast('Drop Copy object on a figure to keep a copy of it in a button');
    },
    cancel: done,
  };
}

function objectMenu(name, ev) {
  const items = [['Add a copy in the middle', () => dropObjectCopy(name, null)]];
  if (S.sel.size) items.push(['Replace with the selection', () => storeObject(selectionObjects(), name)]);
  items.push(
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this object button', () => removeObject(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}

function removeObject(name, quiet = false) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  objDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  if (quiet) return;
  saveObjects();
  saveLayout();
  pruneObjectImages();
  toast('Object button removed');
}

function setGrid(on) {
  S.grid = on;
  store.set('grid', on);
  $('gridRect').setAttribute('visibility', on ? 'visible' : 'hidden');
  actionButtons.grid?.setActive(on);
}

const label = (parent, x, y, text, attrs) => {
  const t = el('text', { x, y, 'font-size': 11, fill: 'var(--panel-text)', 'pointer-events': 'none', ...attrs }, parent);
  t.textContent = text;
  return t;
};

// espessura: a barra é quadrática (mais precisão nos traços finos)
const swFromT = (t) => Math.round((1 + 59 * t * t) * 2) / 2;
const tFromSw = (sw) => Math.sqrt(clamp((sw - 1) / 59, 0, 1));

function swatchRow(body, y, key, pad, noNone = false) {
  const SZ = 36, GAP = 4;
  const current = S.style[key];
  const items = [noNone ? '#868e96' : 'none', ...COLORS, 'custom']; // cor que não pode faltar: cinza no lugar de "sem cor"
  const isCustom = !items.includes(current);
  items.forEach((c, i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    const on = c === 'custom' ? isCustom : c === current;
    el('title', null, g).textContent = c === 'none' ? 'No color' : c === 'custom' ? 'Pick another color' : c;
    // a cor numa peça e a borda em outra
    el('rect', { width: SZ, height: SZ, rx: 7, fill: c === 'none' ? 'white' : c === 'custom' ? (isCustom ? current : 'url(#rainbow)') : c }, g);
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'none', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (on) el('rect', { x: 3, y: 3, width: SZ - 6, height: SZ - 6, rx: 5, fill: 'none', stroke: 'white', 'stroke-width': 1.5 }, g);
    if (c === 'none') el('path', { d: `M6 ${SZ - 6} L${SZ - 6} 6`, stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    if (c === 'custom' && !isCustom) el('path', { d: 'M18 11 V25 M11 18 H25', stroke: 'white', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    ui(g, {
      tap() {
        if (c !== 'custom') return setStyle(key, c);
        colorpick.value = isCustom ? current.slice(0, 7) : '#1971c2';
        colorpick.oninput = () => setStyle(key, colorpick.value);
        colorpick.onchange = null; // (o seletor do fundo usa o onchange)
        colorpick.click();
      },
    });
  });
  return y + 2 * (SZ + GAP);
}

const HATCH_BUTTONS = [
  ['solid', 'No pattern'], ['diag1', 'Hatch /'], ['diag2', 'Hatch \\'], ['horiz', 'Horizontal hatch'], ['vert', 'Vertical hatch'],
  ['cross', 'Cross hatch'], ['grid', 'Grid'], ['checker', 'Checkerboard'], ['dots', 'Dots'], ['zig', 'Zigzag'],
];

const HGAP = [3, 60]; // menor e maior espaçamento da barra

function setHatch(kind) {
  // padrão sem cor não apareceria: usa a cor do traço
  if (kind !== 'solid' && S.style.hcol === 'none') S.style.hcol = S.style.stroke === 'none' ? '#1e1e1e' : S.style.stroke;
  if (kind !== 'solid' && S.style.hatch === 'solid') fillTarget = 'hcol'; // a próxima cor escolhida pinta o padrão
  setStyle('hatch', kind);
}

// Tipo do fundo: cor lisa ou degradê (linear, radial)
const GRAD_BUTTONS = [['none', 'Solid color'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']];
// qual cor a grade de cores do preenchimento está mudando: 'fill' (fundo ou começo do degradê) ou
// 'fill2' (fim do degradê) ou 'hcol' (padrão)
let fillTarget = 'stroke';

function setGrad(kind) {
  // degradê sem cor de começo não apareceria: usa a cor do traço
  if (kind !== 'none' && S.style.fill === 'none') setStyle('fill', S.style.stroke === 'none' || S.style.stroke === S.style.fill2 ? '#1971c2' : S.style.stroke);
  if (kind !== 'none' && S.style.grad === 'none') fillTarget = 'fill2';
  if (kind !== S.style.grad) S.style.gpts = [];
  setStyle('grad', kind);
}

// Inverte as cores do degradê (começo <-> fim) no estilo e nos objetos selecionados
function invertGrad() {
  const st = S.style;
  if (st.fill !== 'none' && st.fill2 !== 'none') [st.fill, st.fill2] = [st.fill2, st.fill];
  store.set('style', st);
  const ops = [];
  for (const o of selected()) {
    if (!fillable(o)) continue;
    const fl = fillLayers(o);
    if (fl.grad) ops.push({ k: 'set', id: o.id, p: { fill: fl.c2, fill2: fl.base } });
  }
  if (ops.length) exec(ops);
  refreshStyles();
}

function gradRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  GRAD_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + i * (SZ + GAP)} ${y})` }, body);
    const on = kind === S.style.grad;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    let fill = '#1b1b1b';
    if (kind !== 'none') {
      const id = 'ui-g-' + kind, grad = el(kind === 'linear' ? 'linearGradient' : 'radialGradient', { id }, g);
      el('stop', { offset: 0, 'stop-color': '#1b1b1b' }, grad);
      el('stop', { offset: 1, 'stop-color': '#e9ecef' }, grad);
      fill = `url(#${id})`;
    }
    el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
    ui(g, { tap: () => setGrad(kind) });
  });
  return y + SZ + GAP;
}

// Abas da grade de cores do preenchimento (só quando há mais de uma cor para escolher)
// Abas da seção Colors: qual cor a grade muda. O traço sempre; com preenchimento, o fundo (ou, com
// degradê, o começo e o fim, com o botão de inverter entre eles) e o padrão, se houver.
function colorTargets(body, y, pad, inner, withFill) {
  const st = S.style, grad = withFill && st.grad !== 'none', pat = withFill && st.hatch !== 'solid';
  const list = [['stroke', 'Stroke'], ...(withFill ? [['fill', grad ? 'Start' : 'Background']] : []), ...(grad ? [['fill2', 'End']] : []), ...(pat ? [['hcol', 'Pattern']] : [])];
  if (!list.some(([k]) => k === fillTarget)) fillTarget = 'stroke';
  if (list.length < 2) return y;
  // duas abas por linha (os nomes não cabem em três); com degradê, a segunda linha é começo, inverter
  // e fim, perto das duas cores, e o padrão vai ao lado do traço
  const GAP = 4, INV = 26;
  const find = (k) => list.find((it) => it[0] === k);
  const rows = grad ? [[find('stroke'), ...(pat ? [find('hcol')] : [])], [find('fill'), find('fill2')]] : [list.slice(0, 2), ...(list.length > 2 ? [list.slice(2)] : [])];
  const tab = ([key, text], x, ty, w) => {
    const on = key === fillTarget, c = st[key];
    const g = el('g', { transform: `translate(${r2(x)} ${ty})` }, body);
    el('title', null, g).textContent = key === 'stroke' ? 'Stroke color (lines, outlines, pen, plain text)' : key === 'fill' ? (grad ? 'Gradient start color' : 'Fill background color') : key === 'fill2' ? 'Gradient end color' : 'Pattern color';
    el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
    el('rect', { x: 6, y: 7, width: 12, height: 12, rx: 3, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1 }, g);
    if (c === 'none') el('path', { d: 'M7 18L17 8', stroke: '#e03131', 'stroke-width': 1.5 }, g);
    el('text', { x: 23, y: 17.5, 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
    ui(g, { tap: () => { fillTarget = key; refreshStyles(); } });
  };
  rows.forEach((row, r) => {
    const ty = y + r * (26 + GAP);
    if (grad && r === 1) {
      const w = (inner - INV - 2 * GAP) / 2;
      tab(row[0], pad, ty, w);
      const g = el('g', { transform: `translate(${r2(pad + w + GAP)} ${ty})` }, body);
      el('title', null, g).textContent = 'Swap the gradient colors (start <-> end)';
      el('rect', { width: INV, height: 26, rx: 6, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
      // duas setas em sentidos opostos
      el('path', { d: 'M5 10H19M15 6L19 10L15 14M19 17H5M9 13L5 17L9 21', fill: 'none', stroke: '#1b1b1b', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
      ui(g, { tap: invertGrad });
      tab(row[1], pad + w + INV + 2 * GAP, ty, w);
    } else {
      const w = (inner - GAP * (row.length - 1)) / row.length;
      row.forEach((it, i) => tab(it, pad + i * (w + GAP), ty, w));
    }
  });
  return y + rows.length * (26 + GAP) + 4;
}

function hatchRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  HATCH_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    const on = kind === S.style.hatch;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (kind === 'solid') el('path', { d: `M8 ${SZ - 8} L${SZ - 8} 8`, stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g); // sem padrão
    else {
      const id = 'ui-h-' + kind;
      buildTree(hatchTile(kind, 8, '#1b1b1b'), el('pattern', { id, patternUnits: 'userSpaceOnUse', width: 8, height: 8 }, g));
      el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill: `url(#${id})`, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
    }
    ui(g, { tap: () => setHatch(kind) });
  });
  return y + 2 * (SZ + GAP);
}

// ---- painel Info (setas)

const INFO = {
  sides: [['end', 'Arrowhead at the end'], ['start', 'Arrowhead at the start'], ['both', 'Arrowheads at both ends'], ['none', 'No arrowhead']],
  head: [['open', 'Open head'], ['tri', 'Filled triangle'], ['diamond', 'Diamond head'], ['dot', 'Dot head'], ['bar', 'Bar head']],
  body: [[false, 'Thin arrow'], [true, 'Thick arrow: outline and fill come from the Styles panel']],
  path: [[0, 'Straight'], [0.3, 'Curved'], [1.2, 'Circular']],
};

// botão com texto, para os painéis
function textButton(parent, x, y, w, text, tap, title) {
  const g = el('g', { transform: `translate(${x} ${y})` }, parent);
  if (title) el('title', null, g).textContent = title;
  el('rect', { width: w, height: 32, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.88, stroke: 'var(--off-edge)', 'stroke-width': 'var(--off-edge-w)' }, g);
  el('text', { x: w / 2, y: 21, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'var(--ink)', 'pointer-events': 'none' }, g).textContent = text;
  ui(g, { tap });
  return g;
}

function buildPointsPanel(body, width, kind) {
  const pad = 8, inner = width - 2 * pad, half = (inner - 6) / 2;
  let y = 16;
  const rows = (title, list) => {
    label(body, pad, y, title);
    y += 7;
    let col = 0; // botões em duas colunas; os marcados como largos ocupam a linha inteira
    list.forEach(([text, tap, tip, wide], i) => {
      const full = wide || (col === 0 && i === list.length - 1);
      if (full && col === 1) { y += 38; col = 0; }
      textButton(body, pad + (full ? 0 : col * (half + 6)), y, full ? inner : half, text, tap, tip);
      if (full || col === 1) { y += 38; col = 0; } else col = 1;
    });
    if (col === 1) y += 38;
    y += 8;
  };
  if (kind === 'draw') {
    rows(S.ui.bez.tool === 'polyline' ? 'Polyline' : 'Curve', [
      ['Finish', () => finishBezier(false), 'Finish here (Enter)'],
      ['Close shape', () => finishBezier(true), 'Join the last point to the first and finish'],
      ['Undo point', () => { popBezier(); showInfo(); }, 'Remove the last point (Backspace)'],
      ['Cancel', cancelBezier, 'Give up this shape (Esc)'],
    ]);
    label(body, pad, y + 4, 'Tap the drawing to place the points', { 'fill-opacity': 0.7 });
    return y + 14;
  }
  if (kind === 'points' && isLive(selected()[0])) {
    const o = selected()[0];
    rows('Combined shape', [
      ['Edit shapes', () => openShapeTab(o.id), 'Open the shapes it is made of in another tab, to change them or how they combine (or double-tap it)'],
      ['Separate', () => breakCompound(o.id, 'release'), 'Undo the combination: the shapes become separate objects again'],
      ['Make plain curve', () => breakCompound(o.id, 'flatten'), 'Keep only the result, as an ordinary curve (its points can then be edited)'],
    ]);
    return y - 8;
  }
  if (kind === 'points') {
    const o = selected()[0];
    rows(o.type === 'path' ? 'Pen stroke' : 'Points', [
      ['Edit points', () => enterNodeEdit(o.id), o.type === 'path' ? 'Turn the stroke into a curve with few points and edit them' : 'Show the points of this shape (or double-tap it)'],
    ]);
    return y - 8;
  }
  const o = S.doc.objects[S.ui.nodeEdit.id];
  rows('Points', [
    ['Add point', addNode, 'New point in the middle of the stretch after the highlighted point (or double-tap the line where you want it)'],
    ['Remove point', removeNode, 'Remove the highlighted point (Delete)'],
    ['Corner ↔ smooth', smoothNode, 'Make the highlighted point a corner or a smooth point (or double-tap it)', true],
    [o && o.closed ? 'Open shape' : 'Close shape', toggleClosed, 'Join the last point to the first, or separate them'],
    ['Done', leaveNodeEdit, 'Stop editing the points (Esc)'],
  ]);
  return y - 8;
}

// raio dos cantos: 0 a 120 px, com mais precisão nos valores pequenos
const rrFromT = (t) => Math.round(120 * t * t);
const tFromRr = (r) => Math.sqrt(clamp(r / 120, 0, 1));

function buildRectPanel(body, width) {
  const pad = 8, inner = width - 2 * pad;
  let y = 16;
  const text = () => (S.rect.rr > 0 ? `Corner radius ${S.rect.rr} px` : 'Corner radius: square corners');
  const t = label(body, pad, y, text());
  const sl = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) { if (S.ui.rectTx) { S.ui.rectTx.commit(); S.ui.rectTx = null; } return; }
      setCorner(rrFromT(v), phase);
      t.textContent = text();
    },
  });
  sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  sl.render(tFromRr(S.rect.rr));
  body.appendChild(sl.g);
  y += 54;
  // atalhos: cantos vivos e alguns raios comuns
  const presets = [[0, 'Square'], [8, '8'], [16, '16'], [32, '32']], bw = (inner - 6 * (presets.length - 1)) / presets.length;
  presets.forEach(([rr, name], i) => textButton(body, pad + i * (bw + 6), y - 6, bw, name, () => { setCorner(rr); panels.info.refresh(); }, rr ? `Corner radius ${rr} px` : 'Square corners'));
  return convertButton(body, width, y + 34) - 6;
}

// Imagem: o tamanho original em pixels, voltar às proporções dela e baixar o arquivo
function buildImagePanel(body, width) {
  const pad = 8, inner = width - 2 * pad, list = selected().filter((o) => o.type === 'image');
  const one = list.length === 1 ? imageOf(S.doc, list[0].img) : null;
  let y = 16;
  const bytes = one ? one.d.length * 0.75 : 0, size = bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
  label(body, pad, y, one ? `Image ${one.w} × ${one.h} px (${one.d.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG'}, ${size})` : `${list.length} images`);
  y += 10;
  textButton(body, pad, y, inner, 'Original proportions', () => {
    // mantém a largura e o centro; a altura volta à proporção da imagem
    const ops = [];
    for (const o of list) {
      const im = imageOf(S.doc, o.img);
      if (!im) continue;
      const h = r2((o.w * im.h) / im.w);
      if (Math.abs(h - o.h) > 0.01) ops.push({ k: 'set', id: o.id, p: { h, y: r2(o.y + (o.h - h) / 2) } });
    }
    if (ops.length) exec(ops); else toast('Already in the original proportions');
  }, 'Make the height match the width as in the original image (the center stays)');
  y += 40;
  if (one) {
    textButton(body, pad, y, inner, 'Save image file', () => {
      const f = imageFile(one);
      saveFile([dataURLBlob(one.d)], f.kind === 'jpeg' ? 'image/jpeg' : 'image/png', f.kind === 'jpeg' ? 'jpg' : 'png');
    }, 'Download the image as it is stored in the drawing');
    y += 40;
  }
  return y - 6;
}

// botão de converter em forma editável, embaixo das opções (só com algo convertível selecionado)
function convertButton(body, width, y) {
  const list = selected().filter(convertible);
  if (!list.length) return y;
  const name = list.every(isStar) ? 'star' : list.every(isPoly) ? 'polygon' : list.every((o) => o.type === 'ellipse') ? 'ellipse' : list.every((o) => o.type === 'rect') ? 'rectangle' : 'shape';
  textButton(body, 8, y, width - 16, 'Convert to shape', convertSelection,
    `Turn the ${name}${list.length > 1 ? 's' : ''} into an ordinary closed curve whose points you can move, add and remove`);
  return y + 40;
}

// sides: barra de 3 a 24 lados, e atalhos
function buildPolyPanel(body, width) {
  const pad = 8, inner = width - 2 * pad;
  let y = 16;
  const text = () => `Sides: ${S.poly.n}${S.poly.n === 3 ? ' (triangle)' : S.poly.n === 4 ? ' (square)' : ''}`;
  const t = label(body, pad, y, text());
  const sl = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) return endSidesDrag();
      setSides(3 + Math.round(v * (SIDES_MAX - 3)), phase);
      t.textContent = text();
    },
  });
  sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  sl.render((clamp(S.poly.n, 3, SIDES_MAX) - 3) / (SIDES_MAX - 3));
  body.appendChild(sl.g);
  y += 54;
  const presets = [3, 4, 5, 6, 8], bw = (inner - 6 * (presets.length - 1)) / presets.length;
  presets.forEach((n, i) => textButton(body, pad + i * (bw + 6), y - 6, bw, String(n), () => { setSides(n); panels.info.refresh(); }, `${n} sides`));
  return convertButton(body, width, y + 34) - 6;
}

// estrela: pontas (3 a 24) e profundidade (raio de dentro de 10% a 90% do de fora)
function buildStarPanel(body, width) {
  const pad = 8, inner = width - 2 * pad;
  let y = 16;
  const bar = (text, t0, set, end) => {
    const t = label(body, pad, y, text());
    const sl = slider({ w: inner, set: (v, phase) => { if (v === null) return end(); set(v, phase); t.textContent = text(); } });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render(t0);
    body.appendChild(sl.g);
    y += 54;
  };
  bar(() => `Points: ${S.star.n}`, (clamp(S.star.n, 3, SIDES_MAX) - 3) / (SIDES_MAX - 3), (v, ph) => setSides(3 + Math.round(v * (SIDES_MAX - 3)), ph), endSidesDrag);
  const presets = [4, 5, 6, 8, 12], bw = (inner - 6 * (presets.length - 1)) / presets.length;
  presets.forEach((n, i) => textButton(body, pad + i * (bw + 6), y - 6, bw, String(n), () => { setSides(n); panels.info.refresh(); }, `${n} points`));
  y += 42;
  bar(() => `Inner radius ${Math.round(S.star.k * 100)}% (lower = sharper)`, (clamp(S.star.k, 0.1, 0.9) - 0.1) / 0.8,
    (v, ph) => setSides(Math.round((0.1 + v * 0.8) * 100) / 100, ph, 'k'), endSidesDrag);
  return convertButton(body, width, y - 6) - 6;
}

// texto: três famílias (cada botão escreve "Aa" na própria letra) e os botões de negrito e itálico
function buildTextPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, T = S.text, H = 40;
  let y = 16;
  const tile = (x, w, on, tip, txt, attrs, tap) => {
    const g = el('g', { transform: `translate(${x} ${y})` }, body);
    el('title', null, g).textContent = tip;
    el('rect', { width: w, height: H, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    el('text', { x: w / 2, y: 27, 'font-size': 20, 'text-anchor': 'middle', fill: '#1b1b1b', 'pointer-events': 'none', ...attrs }, g).textContent = txt;
    ui(g, { tap });
  };
  label(body, pad, y, 'Font');
  y += 7;
  // uma peça por família, três por linha: "Aa" na própria letra e o nome embaixo
  const fams = Object.keys(FONTS), fw = (inner - 12) / 3;
  const SAMPLE = { symbol: 'Ab', dingbats: '4n' }; // na Symbol, "Ab" é Αβ; na Dingbats, "4n" é ✔■
  const SHORT = { sans: 'Helvetica', serif: 'Times', mono: 'Courier', schoolbook: 'Schoolbook', avantgarde: 'Avant Garde', chancery: 'Chancery', lmodern: 'Latin Mod.', dingbats: 'Dingbats' };
  fams.forEach((f, i) => {
    if (i && i % 3 === 0) y += H + 6;
    tile(pad + (i % 3) * (fw + 6), fw, T.font === f, FONTS[f].name + (FONTS[f].sym ? ' (symbols: each letter is a symbol)' : ''), SAMPLE[f] || 'Aa', { 'font-family': FONT_FAMILIES[f], 'font-size': 17, y: 21 }, () => setTextStyle('font', f));
    el('text', { x: pad + (i % 3) * (fw + 6) + fw / 2, y: y + 35, 'font-size': 9.5, 'text-anchor': 'middle', fill: '#52606d', 'pointer-events': 'none' }, body).textContent = SHORT[f] || FONTS[f].name;
  });
  y += H + 20;
  label(body, pad, y, 'Style');
  y += 7;
  // família de uma face só (Zapf Chancery, Symbol, Zapf Dingbats): sem negrito nem itálico
  const one = (FONTS[T.font] || FONTS.sans).faces === 1;
  const sw = (inner - 6) / 2, fam = FONT_FAMILIES[T.font] || FONT_FAMILIES.sans, dim = one ? { opacity: 0.35 } : {};
  const why = one ? ` — ${(FONTS[T.font] || FONTS.sans).name} has a single style` : '';
  tile(pad, sw, !one && T.bold, 'Bold (Ctrl+B while typing)' + why, 'Bold', { 'font-family': one ? FONT_FAMILIES.sans : fam, 'font-weight': 'bold', ...dim }, () => !one && setTextStyle('bold', !T.bold));
  tile(pad + sw + 6, sw, !one && T.italic, 'Italic (Ctrl+I while typing)' + why, 'Italic', { 'font-family': one ? FONT_FAMILIES.sans : fam, 'font-style': 'italic', ...dim }, () => !one && setTextStyle('italic', !T.italic));
  y += H + 14;
  if (selected().some((o) => o.type === 'text')) y = convertTextButtons(body, pad, inner, y, 'text');
  return y - 6;
}

// texto/fórmula -> formas: tudo numa forma só, ou uma por letra/símbolo (agrupadas)
function convertTextButtons(body, pad, inner, y, what) {
  y += 6;
  label(body, pad, y, 'Convert to shapes');
  const bw = (inner - 6) / 2, why = `with the same fill, gradient, pattern and outline. The ${what} can no longer be edited as ${what}.`;
  textButton(body, pad, y + 6, bw, 'One shape', () => textToShapes(false), `Turn the whole ${what} into a single shape ${why}`);
  textButton(body, pad + bw + 6, y + 6, bw, what === 'text' ? 'Each letter' : 'Each symbol', () => textToShapes(true), `Turn each ${what === 'text' ? 'letter' : 'symbol'} into its own shape, all in one group, ${why}`);
  return y + 52;
}

// fórmula selecionada: os botões de converter em formas
function buildTexPanel(body, width) {
  return convertTextButtons(body, 8, width - 16, 10, 'formula') - 6;
}

function buildInfoPanel(body, width) {
  geoFields = new Map();
  const objs = !S.ui.bez && !S.ui.nodeEdit ? selected() : [];
  if (objs.length && objs.every((o) => o.lock)) return buildLockedInfo(body, width, objs);
  const top = objs.length ? buildGeoSection(body, width, objs) : 0;
  const kind = infoKind();
  if (kind === null) return top;
  if (!top) return buildInfoKind(body, width);
  el('line', { x1: 8, x2: width - 8, y1: top + 2, y2: top + 2, stroke: 'var(--tile-edge)', 'stroke-width': 1 }, body);
  return top + buildInfoKind(el('g', { transform: `translate(0 ${top})` }, body), width);
}

// seleção travada: os números só para ver, e o cadeado fechado que destrava
function buildLockedInfo(body, width, objs) {
  const pad = 8, inner = width - 2 * pad;
  const g = el('g', { transform: `translate(${pad} 8)`, color: 'white' }, body);
  el('title', null, g).textContent = 'Locked: nothing can be changed. Tap to unlock';
  el('rect', { width: inner, height: 40, rx: 8, fill: '#e8590c' }, g);
  const ic = icon('lockobj', { width: 3 });
  ic.setAttribute('transform', 'translate(4 1) scale(0.76)');
  g.appendChild(ic);
  el('text', { x: 46, y: 17, 'font-size': 12.5, 'font-weight': 'bold', fill: 'white', 'pointer-events': 'none' }, g).textContent = objs.length === 1 ? 'Locked' : `${objs.length} objects locked`;
  el('text', { x: 46, y: 32, 'font-size': 11, fill: 'white', 'pointer-events': 'none' }, g).textContent = 'Tap to unlock';
  ui(g, { tap: lockSelection });
  const G0 = geoOf(objs);
  const row = (y, items) => items.forEach(([k, name], i) => {
    const t = label(body, pad + i * (inner / 3), y, `${name} ${fmtGeo(k, G0[k])}`, { opacity: 0.75 });
    geoFields.set(k, { set textContent(v) { t.textContent = `${name} ${v}`; }, get textContent() { return t.textContent.slice(name.length + 1); } });
  });
  row(66, [['x', 'X'], ['y', 'Y'], ['rot', '∠']]);
  row(84, G0.line ? [['w', 'L'], ['lvl', 'Lv']] : [['w', 'W'], ['h', 'H'], ['lvl', 'Lv']]);
  return 94;
}

// ---- posição, tamanho e ângulo digitados
// X e Y: o canto de cima à esquerda da caixa reta que envolve a seleção (a que as guias usam).
// Largura e altura: as da caixa do objeto antes de girar (vários objetos, ou um grupo: a moldura
// do conjunto). Ângulo: o do objeto, ou o da moldura do grupo; numa seleção solta, a moldura é
// sempre reta, então o ângulo digitado gira tudo esse tanto. Linha/seta: comprimento e ângulo.
let geoFields = new Map(); // chave -> <text> com o valor (atualizado ao mover, ver renderOverlay)

// nível da seleção (1 = o da frente); NaN se estiver em níveis diferentes
function selLevel(objs) {
  const s = new Set(objs.map((o) => levelOf(o.layer)));
  return s.size === 1 ? [...s][0] : NaN;
}
function geoOf(objs) {
  const g = geoBox(objs);
  if (g) g.lvl = selLevel(objs);
  return g;
}
function geoBox(objs) {
  if (!objs.length) return null;
  let bb = null;
  for (const o of objs) bb = unionBox(bb, aabb(o));
  if (objs.length === 1 && objs[0].type === 'line') {
    const o = objs[0];
    return { line: true, x: bb.x, y: bb.y, w: Math.hypot(o.x2 - o.x1, o.y2 - o.y1), h: 0, rot: (Math.atan2(o.y2 - o.y1, o.x2 - o.x1) * 180) / Math.PI };
  }
  if (objs.length === 1) { const b = localBox(objs[0]); return { x: bb.x, y: bb.y, w: b.w, h: b.h, rot: objs[0].rot || 0 }; }
  const F = selFrame(objs);
  return { x: bb.x, y: bb.y, w: F.w, h: F.h, rot: F.rot };
}

const fmtNum = (v) => String(Math.round(v * 100) / 100 + 0); // + 0: sem "-0"
const fmtGeo = (k, v) => (k === 'lvl' ? (Number.isFinite(v) ? String(v) : '–') : k === 'rot' ? fmtNum(v) + '°' : fmtNum(v));

// conta simples digitada no campo ("120+15", "1,5*40"); null se não for número
function evalNum(text) {
  const t = String(text).trim().replace(/,/g, '.').replace(/°|px|\s/g, '');
  if (!t || !/^[-+*/().\d]+$/.test(t)) return null;
  try {
    const v = Function(`"use strict"; return (${t});`)();
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch { return null; }
}

function setGeo(key, v) {
  const objs = selected(), G0 = geoOf(objs);
  if (!G0) return;
  if (key === 'lvl') return setSelLevel(objs, v);
  const set = (ops) => { if (ops.length) exec(ops); };
  if (key === 'x' || key === 'y') {
    const dx = key === 'x' ? v - G0.x : 0, dy = key === 'y' ? v - G0.y : 0;
    if (Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005) return;
    return set(objs.map((o) => ({ k: 'set', id: o.id, p: movePatch(o.type, o, dx, dy) })));
  }
  if (key === 'rot') {
    const d = v - G0.rot;
    if (Math.abs(d) < 0.005) return;
    if (G0.line) {
      const o = objs[0], c = lineFrame(o).c, a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
      return set([{ k: 'set', id: o.id, p: { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) } }]);
    }
    if (objs.length === 1) return set([{ k: 'set', id: objs[0].id, p: { rot: Math.round(normDeg(v) * 100) / 100 } }]);
    // como girar a moldura (groupRotateAction): cada um gira em torno do centro do conjunto
    const c = selFrame(objs).c;
    const isGroup = !!objs[0].group && objs.every((o) => o.group === objs[0].group);
    const grot = Math.round(normDeg(v) * 100) / 100;
    return set(objs.map((o) => {
      let p;
      if (o.type === 'line') {
        const a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
        p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) };
      } else {
        const oc = boxCenter(localBox(o)), nc = rotatePoint(oc, c, d);
        p = { x: r2(o.x + nc.x - oc.x), y: r2(o.y + nc.y - oc.y), rot: Math.round(normDeg((o.rot || 0) + d) * 100) / 100 };
      }
      if (isGroup) p.grot = grot;
      return { k: 'set', id: o.id, p };
    }));
  }
  // largura / altura (ou o comprimento da linha)
  if (!(v > 0)) return toast('Type a size larger than 0');
  if (G0.line) {
    const o = objs[0], L = G0.w;
    if (!(L > 0)) return;
    const f = v / L;
    return set([{ k: 'set', id: o.id, p: { x2: r2(o.x1 + (o.x2 - o.x1) * f), y2: r2(o.y1 + (o.y2 - o.y1) * f) } }]);
  }
  const single = objs.length === 1;
  const F = single ? null : selFrame(objs);
  const rot = single ? objs[0].rot || 0 : F.rot;
  const b0 = single ? localBox(objs[0]) : { x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h };
  const old = key === 'w' ? b0.w : b0.h;
  if (!(old > 0)) return toast(key === 'w' ? 'This has no width to stretch' : 'This has no height to stretch');
  // como nas alças: texto, cadeado fechado e conjunto com algo girado só mudam por igual
  const uniform = objs.some(isTexty) || scaleLocked(objs) || (!single && (rot || objs.some((o) => o.rot)));
  let w = b0.w, h = b0.h;
  if (key === 'w') { w = v; if (uniform) h = b0.h * (v / b0.w); } else { h = v; if (uniform) w = b0.w * (v / b0.h); }
  // o canto de cima à esquerda (no referencial do objeto) fica parado
  const c = rotatePoint({ x: b0.x + w / 2, y: b0.y + h / 2 }, boxCenter(b0), rot);
  const b1 = { x: c.x - w / 2, y: c.y - h / 2, w, h };
  set(objs.map((o) => ({ k: 'set', id: o.id, p: mapPatch(o, b0, b1) })));
}

// leva a seleção para o nível n (1 = o da frente), por cima do que já está lá
function setSelLevel(objs, n) {
  const L = S.doc.layers;
  if (!Number.isInteger(n) || n < 1 || n > L.length) return toast(L.length === 1 ? 'There is only level 1 (create levels in the Levels panel)' : `Type a level from 1 to ${L.length}`);
  const target = L[L.length - n];
  if (target.locked || !target.visible) return toast(`Level ${n} is hidden or locked`);
  const ops = objs.filter((o) => o.layer !== target.id).sort((a, b) => a.z - b.z).map((o) => ({ k: 'set', id: o.id, p: { layer: target.id, z: nextZ() } }));
  if (!ops.length) return;
  exec(ops);
  S.layer = target.id;
  panels.layers?.refresh();
  toast(`${objs.length === 1 ? 'Object' : objs.length + ' objects'} moved to level ${n}`);
}

function editGeo(key) {
  const t = geoFields.get(key);
  if (!t) return;
  const r = t.parentNode.querySelector('rect').getBoundingClientRect();
  const order = [...geoFields.keys()];
  openEditor({
    x: r.left + 2, y: r.top + 3, size: 13, value: t.textContent.replace('°', ''), single: true, width: r.width - 6,
    // Tab / Shift+Tab: o próximo campo (o painel já foi refeito com o valor novo)
    onTab: (back) => editGeo(order[(order.indexOf(key) + (back ? order.length - 1 : 1)) % order.length]),
    done(value) {
      if (value === null) return;
      const n = evalNum(value);
      if (n === null) { if (value.trim()) toast('Type a number'); return; }
      setGeo(key, n);
      panels.info?.refresh();
    },
  });
}

function updateGeoFields() {
  if (!geoFields.size || !panels.info?.shown) return;
  const G0 = geoOf(selected());
  if (!G0) return;
  for (const [k, t] of geoFields) { const s = fmtGeo(k, G0[k]); if (t.textContent !== s) t.textContent = s; }
}

// as peças da seleção: um grupo inteiro conta como uma peça só
function selUnits() {
  const m = new Map();
  for (const o of selected()) {
    const key = o.group && o.group !== focus?.gid ? 'g:' + o.group : o.id;
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(o);
  }
  return [...m.values()].map((objs) => {
    let b = null;
    for (const o of objs) b = unionBox(b, aabb(o));
    return { objs, b };
  });
}

// alinhar as peças pela caixa que envolve todas: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
function alignSelection(how) {
  const U = selUnits();
  if (U.length < 2) return toast('Select two or more objects to align them');
  let B = null;
  for (const u of U) B = unionBox(B, u.b);
  const ops = [];
  for (const u of U) {
    const b = u.b;
    const dx = how === 'left' ? B.x - b.x : how === 'right' ? B.x + B.w - b.x - b.w : how === 'hcenter' ? B.x + B.w / 2 - b.x - b.w / 2 : 0;
    const dy = how === 'top' ? B.y - b.y : how === 'bottom' ? B.y + B.h - b.y - b.h : how === 'vcenter' ? B.y + B.h / 2 - b.y - b.h / 2 : 0;
    if (Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005) continue;
    for (const o of u.objs) ops.push({ k: 'set', id: o.id, p: movePatch(o.type, o, dx, dy) });
  }
  if (!ops.length) return toast('Already aligned');
  exec(ops);
}

// distribuir: a primeira e a última peça ficam; as do meio passam a ter o mesmo vão entre si
function distributeSelection(axis) {
  const U = selUnits();
  if (U.length < 3) return toast('Select three or more objects to distribute them');
  const X = axis === 'x', pos = (u) => (X ? u.b.x : u.b.y), size = (u) => (X ? u.b.w : u.b.h);
  U.sort((a, c) => pos(a) + size(a) / 2 - pos(c) - size(c) / 2);
  const first = U[0], last = U[U.length - 1];
  const gap = (pos(last) + size(last) - pos(first) - U.reduce((t, u) => t + size(u), 0)) / (U.length - 1);
  const ops = [];
  let at = pos(first) + size(first) + gap;
  for (const u of U.slice(1, -1)) {
    const d = at - pos(u);
    at += size(u) + gap;
    if (Math.abs(d) < 0.005) continue;
    for (const o of u.objs) ops.push({ k: 'set', id: o.id, p: movePatch(o.type, o, X ? d : 0, X ? 0 : d) });
  }
  if (!ops.length) return toast('Already evenly spaced');
  exec(ops);
}

const ALIGNS = [['alLeft', 'left', 'Align left edges'], ['alCenter', 'hcenter', 'Align centers (vertical line)'], ['alRight', 'right', 'Align right edges'],
  ['alTop', 'top', 'Align top edges'], ['alMiddle', 'vcenter', 'Align middles (horizontal line)'], ['alBottom', 'bottom', 'Align bottom edges']];

function buildGeoSection(body, width, objs) {
  const pad = 8, inner = width - 2 * pad, col = (inner - 12) / 3;
  const G0 = geoOf(objs), units = selUnits().length;
  let y = 16;
  label(body, pad, y, objs.length === 1 ? 'Position and size' : units > 1 ? `Position and size (${units} objects)` : 'Position and size (group)');
  y += 7;
  const field = (key, i, name, tip) => {
    const g = el('g', { transform: `translate(${pad + i * (col + 6)} ${y})` }, body);
    el('title', null, g).textContent = tip + ' — tap to type a number (or a sum like 120+15); Tab goes to the next field';
    el('text', { x: 0, y: 17, 'font-size': name.length > 1 ? 9 : 12, 'font-weight': 'bold', fill: 'var(--panel-text)', 'pointer-events': 'none' }, g).textContent = name;
    el('rect', { x: 13, y: 0, width: col - 13, height: 25, rx: 5, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
    const t = el('text', { x: 18, y: 17, 'font-size': 12, fill: '#1b1b1b', 'pointer-events': 'none' }, g);
    t.textContent = fmtGeo(key, G0[key]);
    geoFields.set(key, t);
    ui(g, { tap: () => editGeo(key) });
  };
  field('x', 0, 'X', 'Left edge (px)');
  field('y', 1, 'Y', 'Top edge (px; grows downward)');
  field('rot', 2, '∠', objs.length > 1 && !selRot(objs) && units > 1 ? 'Rotate the selection by this angle (degrees)' : 'Angle (degrees, clockwise)');
  y += 31;
  if (G0.line) field('w', 0, 'L', 'Length of the line (px)');
  else { field('w', 0, 'W', 'Width (px)'); field('h', 1, 'H', 'Height (px)'); }
  field('lvl', 2, 'Lv', `Level (1 = the front one, ${S.doc.layers.length} = the back one); type a number to move the selection there`);
  y += 25 + 8;
  if (units < 2) return y;
  // alinhar e distribuir (várias peças; um grupo conta como uma)
  y += 10;
  label(body, pad, y, units > 2 ? 'Align and distribute' : 'Align');
  y += 7;
  const S6 = (inner - 5 * 4) / 6;
  const tile = (x, w, ic, tip, tap) => {
    const g = el('g', { transform: `translate(${x} ${y})`, color: '#1b1b1b' }, body);
    el('title', null, g).textContent = tip;
    el('rect', { width: w, height: 30, rx: 6, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
    const i = icon(ic, { width: 2 });
    i.setAttribute('transform', `translate(${(w - 24) / 2} 3)`);
    g.appendChild(i);
    ui(g, { tap });
  };
  ALIGNS.forEach(([ic, how, tip], i) => tile(pad + i * (S6 + 4), S6, ic, tip, () => alignSelection(how)));
  y += 30;
  if (units > 2) {
    y += 6;
    const half = (inner - 4) / 2;
    tile(pad, half, 'distH', 'Distribute horizontally: the same gap between neighbours (the leftmost and rightmost stay)', () => distributeSelection('x'));
    tile(pad + half + 4, half, 'distV', 'Distribute vertically: the same gap between neighbours (the top and bottom ones stay)', () => distributeSelection('y'));
    y += 30;
  }
  return y + 8;
}

function buildInfoKind(body, width) {
  const kindNow = infoKind();
  if (kindNow === 'star') return buildStarPanel(body, width);
  if (kindNow === 'poly') return buildPolyPanel(body, width);
  if (kindNow === 'shape') { label(body, 8, 16, 'Shape'); return convertButton(body, width, 23) - 6; }
  if (kindNow === 'rect') return buildRectPanel(body, width);
  if (kindNow === 'text') return buildTextPanel(body, width);
  if (kindNow === 'tex') return buildTexPanel(body, width);
  if (kindNow === 'image') return buildImagePanel(body, width);
  if (kindNow && kindNow !== 'arrow') return buildPointsPanel(body, width, kindNow);
  const pad = 8, inner = width - 2 * pad, A = S.arrow, SZ = 36;
  let y = 16;
  // cada opção é um botão com a miniatura da própria seta
  const row = (title, items, isOn, pick, sample) => {
    label(body, pad, y, title);
    y += 7;
    items.forEach(([val, tip], i) => {
      const on = isOn(val);
      const g = el('g', { transform: `translate(${pad + i * (SZ + 4)} ${y})` }, body);
      el('title', null, g).textContent = tip;
      el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
      const o = { id: 'mini', type: 'line', layer: 'x', z: 0, x1: 7, y1: 27, x2: 29, y2: 9, stroke: '#1b1b1b', fill: 'none', sw: 1.6, dash: 'solid', op: 1, h1: 'none', h2: 'none', ...sample(val) };
      const mini = el('g', { class: 'nohit' }, g);
      drawObject(o, mini);
      ui(g, { tap: () => pick(val) });
    });
    y += SZ + 20;
  };
  const side = (v) => ({ h1: v === 'start' || v === 'both' ? 'open' : 'none', h2: v === 'end' || v === 'both' ? 'open' : 'none' });
  row('Arrowheads', INFO.sides, (v) => v === A.sides, (v) => setArrow('sides', v), side);
  if (!A.thick) row('Head shape', INFO.head, (v) => v === A.head, (v) => { if (A.sides === 'none') S.arrow.sides = 'end'; setArrow('head', v); }, (v) => ({ h2: v }));
  row('Body', INFO.body, (v) => v === A.thick, (v) => setArrow('thick', v), (v) => (v ? { h2: 'tri', thick: 6, fill: '#bbbbbb', sw: 1.2 } : { h2: 'open' }));
  if (A.thick) {
    const t = label(body, pad, y, `Body width ${Math.round(A.tw)} px`);
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (S.ui.arrowTx) { S.ui.arrowTx.commit(); S.ui.arrowTx = null; } return; }
        setArrow('tw', Math.round(4 + v * 76), phase);
        t.textContent = `Body width ${Math.round(S.arrow.tw)} px`;
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render((A.tw - 4) / 76);
    body.appendChild(sl.g);
    y += 54;
  }
  if (A.sides !== 'none') {
    // tamanho da ponta em relação ao traço (ou ao corpo, na seta grossa): 40% a 300%
    const pct = () => `Head size ${Math.round(S.arrow.hs * 100)}%`;
    const t = label(body, pad, y, pct());
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (S.ui.arrowTx) { S.ui.arrowTx.commit(); S.ui.arrowTx = null; } return; }
        setArrow('hs', Math.round((0.4 + v * 2.6) * 20) / 20, phase);
        t.textContent = pct();
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render((A.hs - 0.4) / 2.6);
    body.appendChild(sl.g);
    y += 54;
  }
  const kind = (b) => (Math.abs(b) < 0.02 ? 0 : Math.abs(b) < 0.75 ? 0.3 : 1.2);
  row('Path', INFO.path, (v) => v === kind(A.bend), (v) => setArrow('bend', v),
    (v) => (v === 1.2 ? { x1: 12, y1: 10, x2: 24, y2: 10, bend: 1.2, h2: 'open' } : { bend: v, h2: 'open' }));
  return y - 6;
}

const LINE_BUTTONS = [
  ['solid', 'Solid line'], ['dash', 'Dashed'], ['longdash', 'Long dashes'], ['shortdash', 'Short dashes'], ['loose', 'Spaced dashes'],
  ['dot', 'Dotted'], ['sparse', 'Spaced dots'], ['dashdot', 'Dash-dot'], ['dashdotdot', 'Dash-dot-dot'], ['longshort', 'Long-short dashes'],
];

// Espaçamento do tracejado (fatores `dl` do traço e `dg` do vão, 0,2 a 5, 1 = o desenho do tipo de
// linha). A barra é logarítmica: o meio é 1, as pontas dividem ou multiplicam por 5.
const DSPACE = [0.2, 5];
const dspaceAt = (t) => {
  const v = DSPACE[0] * (DSPACE[1] / DSPACE[0]) ** t;
  return Math.abs(v - 1) < 0.04 ? 1 : Math.round(v * (v < 1 ? 20 : 10)) / (v < 1 ? 20 : 10);
};
const dspaceT = (v) => Math.log((v || 1) / DSPACE[0]) / Math.log(DSPACE[1] / DSPACE[0]);
const fmtX = (v) => `×${+(v || 1).toFixed(2)}`;
// o tipo de linha tem traços (não só pontos)?
const hasDashes = (dash) => (DASHES[dash] || []).some((v, i) => i % 2 === 0 && v > 0);
// resumo no título da seção (pouco espaço): com espaçamento próprio e nome comprido, só os fatores
const dashSum = (s) => {
  const name = nameOf(LINE_BUTTONS, s.dash), sp = s.dash !== 'solid' ? spacingText(s).slice(3) : '';
  return !sp ? name : name.length + sp.length <= 19 ? `${name} · ${sp}` : sp;
};
const spacingText = (s) => [hasDashes(s.dash) && (s.dl ?? 1) !== 1 ? `dash ${fmtX(s.dl)}` : '', (s.dg ?? 1) !== 1 ? `gap ${fmtX(s.dg)}` : ''].filter(Boolean).map((t) => ` · ${t}`).join('');

function hatchSpacing(body, y, pad, inner) {
  const gapText = label(body, pad, y, `Pattern spacing ${S.style.hgap} px`);
  const s0 = slider({
    w: inner,
    set: (t, phase) => {
      if (t === null) return endStyleDrag();
      setStyle('hgap', Math.round(HGAP[0] + (HGAP[1] - HGAP[0]) * t), phase);
      gapText.textContent = `Pattern spacing ${S.style.hgap} px`;
    },
  });
  s0.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  s0.render((S.style.hgap - HGAP[0]) / (HGAP[1] - HGAP[0]));
  body.appendChild(s0.g);
  return y + 54;
}

// Seções do painel Styles: cada uma pode ser recolhida (tocar o título). Recolhida, mostra só o
// título e um resumo do valor atual. Quais estão recolhidas fica guardado no navegador.
const styleFold = { ...store.get('styleFold', null) };
const nameOf = (list, key) => (list.find(([k]) => k === key) || [, key])[1];

// título de uma seção: seta (aberta/recolhida), nome, e à direita o resumo (texto e amostras de cor)
function styleSection(body, y, width, key, title, sum) {
  const pad = 8, open = !styleFold[key];
  const g = el('g', { transform: `translate(0 ${y})`, class: 'fold' }, body);
  el('title', null, g).textContent = `${title}: tap to ${open ? 'collapse' : 'expand'}; drag to change the order, or out of the panel for a palette of its own`;
  el('rect', { x: pad - 4, y: -14, width: width - 2 * pad + 8, height: 20, rx: 5, fill: 'var(--panel-text)', 'fill-opacity': 0.06 }, g);
  el('path', {
    d: open ? `M${pad} -7 L${pad + 4} -3 L${pad + 8} -7` : `M${pad + 2} -9 L${pad + 6} -5 L${pad + 2} -1`,
    fill: 'none', stroke: 'var(--panel-text)', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none',
  }, g);
  label(g, pad + 13, 0, title, { 'font-weight': 'bold' });
  const s = sum || {};
  const text = label(g, width - pad, 0, s.text || '', { 'text-anchor': 'end', opacity: 0.85 });
  // amostras de cor, à esquerda do texto
  let x = width - pad - (s.text ? text.getComputedTextLength?.() || s.text.length * 6 : 0) - (s.text ? 6 : 0);
  for (const c of (s.colors || []).slice().reverse()) {
    x -= 12;
    el('rect', { x, y: -9, width: 10, height: 10, rx: 2, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1, 'pointer-events': 'none' }, g);
    if (c === 'none') el('path', { d: `M${x + 1} 0L${x + 9} -8`, stroke: '#e03131', 'stroke-width': 1.5, 'pointer-events': 'none' }, g);
    x -= 3;
  }
  curStyle?.push({ key, g });
  ui(g, {
    tap() {
      if (open) styleFold[key] = true; else delete styleFold[key];
      store.set('styleFold', styleFold);
      refreshStyles();
    },
    ...secDrag(key, title),
  });
  return { open, g, text, y: open ? y + 7 : y + 16 };
}

const colorName = (c) => (c === 'none' ? 'None' : c);

// ---- seção Pen do painel Styles: a ponta, o ângulo da pena, a suavização e as formas
// Com traços de caneta selecionados, a ponta e o ângulo mudam neles; sem seleção, valem para os
// próximos traços (e cada ponta lembra a sua espessura; o marca-texto, a sua cor).
function setNib(nib, targets) {
  if (targets.length) {
    const ops = [];
    for (const o of targets) {
      if (nibOf(o) === nib) continue;
      const p = { nib };
      if (nib === 'fountain' && o.nang === undefined) p.nang = S.pen.nang;
      // virar marca-texto: fica semitransparente e vai para trás
      if (nib === 'hl') { if ((o.op ?? 1) > HL_OP) p.op = HL_OP; p.z = bottomZ(); }
      ops.push({ k: 'set', id: o.id, p });
    }
    S.pen.nib = nib;
    savePen();
    if (ops.length) exec(ops);
    refreshStyles();
    return;
  }
  const old = S.pen.nib;
  if (nib === old) return;
  S.pen.mem[old] = { sw: S.style.sw };
  if (old === 'hl') S.pen.hlc = S.style.stroke;
  else S.pen.ink = S.style.stroke;
  S.style.sw = S.pen.mem[nib]?.sw ?? NIB_PRESET[nib];
  if (nib === 'hl') S.style.stroke = S.pen.hlc || HL_COLOR;
  else if (old === 'hl') S.style.stroke = S.pen.ink || '#1e1e1e';
  store.set('style', S.style);
  S.pen.nib = nib;
  savePen();
  refreshStyles();
}

let nangTx = null;
function setNang(v, phase, targets) {
  S.pen.nang = v;
  savePen();
  const list = targets.filter((o) => nibOf(o) === 'fountain');
  const ops = list.map((o) => ({ k: 'set', id: o.id, p: { nang: v } }));
  if (phase === 'set') { if (ops.length) exec(ops); return; }
  if (!nangTx) nangTx = beginTx(list.map((o) => o.id), () => ['nang']);
  transient(ops);
  if (phase === 'end') { nangTx.commit(); nangTx = null; }
}

// a miniatura de uma ponta (um S), na caixa w×h
function nibSample(parent, nib, w, h, color, nang = 45) {
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push(r2(6 + t * (w - 12)), r2(h / 2 - Math.sin(t * Math.PI * 2) * (h / 2 - 8)));
  }
  const o = { type: 'path', nib, nang, pts, ...ptsBox(pts), sw: nib === 'hl' ? 9 : nib === 'pencil' ? 1.6 : nib === 'marker' ? 5 : nib === 'round' ? 2.5 : 5.5 };
  const ink = nib === 'hl' ? HL_COLOR : color;
  if (nib === 'round') return el('path', { d: smoothPath(pts), fill: 'none', stroke: ink, 'stroke-width': o.sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, parent);
  return el('path', {
    d: nibOutline(o), fill: ink, 'fill-opacity': nib === 'hl' ? 0.6 : null, 'pointer-events': 'none',
    stroke: nib === 'fountain' ? ink : 'none', 'stroke-width': nib === 'fountain' ? 0.5 : null,
    filter: nib === 'pencil' ? 'url(#pencilTex)' : null,
  }, parent);
}

function penSection(body, y, width, targets) {
  const pad = 8, inner = width - 2 * pad;
  const cur = targets.length ? nibOf(targets[0]) : S.pen.nib;
  const nang = targets.find((o) => nibOf(o) === 'fountain')?.nang ?? S.pen.nang;
  const sec = styleSection(body, y, width, 'pen', 'Pen', { text: nameOf(NIB_NAMES, cur) });
  if (!sec.open) return sec.y + 10;
  y = sec.y;
  const TW = (inner - 8) / 3, TH = 34;
  NIB_NAMES.forEach(([nib, title], i) => {
    const on = cur === nib;
    const g = el('g', { transform: `translate(${pad + (i % 3) * (TW + 4)} ${y + Math.floor(i / 3) * (TH + 4)})` }, body);
    el('title', null, g).textContent = title;
    el('rect', { width: TW, height: TH, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    nibSample(g, nib, TW, TH, '#1b1b1b', nib === 'fountain' ? nang : 45);
    ui(g, { tap: () => setNib(nib, targets) });
  });
  y += 2 * (TH + 4) + 14;
  if (cur === 'fountain') {
    const t = label(body, pad, y, `Nib angle ${Math.round(nang)}°`);
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (nangTx) { nangTx.commit(); nangTx = null; } return; }
        setNang(Math.round(v * 180), phase, targets);
        t.textContent = `Nib angle ${Math.round(S.pen.nang)}°`;
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render(nang / 180);
    body.appendChild(sl.g);
    y += 54;
  }
  // suavização dos traços novos: à esquerda fiel à mão, à direita bem liso (e com menos pontos)
  const smText = () => `Smoothing ${Math.round(S.pen.smooth * 100)}%`;
  const t2 = label(body, pad, y, smText());
  el('title', null, t2).textContent = 'For new strokes: left = faithful to the hand, right = smoother, with fewer points';
  const s2 = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) return;
      S.pen.smooth = Math.round(v * 20) / 20;
      savePen();
      t2.textContent = smText();
    },
  });
  s2.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  s2.render(S.pen.smooth);
  body.appendChild(s2.g);
  y += 50;
  // reconhecimento de formas: liga/desliga
  const g = el('g', { transform: `translate(${pad} ${y - 12})`, class: 'fold' }, body);
  el('title', null, g).textContent = 'Draw a line, circle, ellipse, rectangle or triangle and hold still at the end: it becomes the perfect shape';
  el('rect', { width: inner, height: 22, fill: 'transparent' }, g);
  el('rect', { x: 0, y: 3, width: 16, height: 16, rx: 4, fill: S.pen.shapes ? 'var(--pick)' : 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  if (S.pen.shapes) el('path', { d: 'M4 11 L7 14.5 L12.5 7', fill: 'none', stroke: 'white', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
  label(g, 22, 15, 'Hold at the end: perfect shape');
  ui(g, { tap() { S.pen.shapes = !S.pen.shapes; savePen(); refreshStyles(); } });
  return y + 20;
}

// As seções do painel Styles. Cada uma desenha a partir de y (a linha do título dela) e devolve
// o y do título da seguinte; assim a ordem delas, e em qual paleta Styles cada uma mora, pode ser
// de cada pessoa (ver styleGroups).
// só imagens selecionadas: elas não têm preenchimento (nem fundo, degradê ou padrão)
const styleNoFill = () => { const t = styleTargets(); return t.length > 0 && t.every((o) => o.type === 'image'); };
const styleSecs = {
  colors(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // cores: uma grade só; as abas escolhem qual cor ela muda (traço, fundo ou começo e fim do
    // degradê, padrão), como as abas da opacidade
    const colorList = [st.stroke, ...(noFill ? [] : [st.fill, ...(st.grad !== 'none' ? [st.fill2] : []), ...(st.hatch !== 'solid' ? [st.hcol] : [])])];
    sec = styleSection(body, y, width, 'colors', 'Colors', { colors: colorList });
    if (sec.open) {
      // (só traços sem preenchimento possível selecionados, como linhas finas: só a aba do traço)
      const t = styleTargets();
      y = colorTargets(body, sec.y, pad, inner, !noFill && (!t.length || t.some(fillable)));
      y = swatchRow(body, y, fillTarget, pad, fillTarget === 'fill2' || fillTarget === 'hcol') + 16;
    } else y = sec.y + 10;
    return y;
  },
  stroke(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // espessura: uma barra só, com abas como as de Colors e Opacity: a do traço (num texto, a do
    // contorno das letras) e, havendo um padrão de linhas ou bolinhas, a das linhas do padrão
    const swList = [['sw', 'Stroke', 'Thickness of the stroke (text: letter outline)'], ...(patLines() ? [['hw', 'Pattern', 'Thickness of the pattern lines (and size of its dots)']] : [])];
    if (!swList.some(([k]) => k === swTarget)) swTarget = 'sw';
    const hwNow = () => r2(hatchWidth(S.style.hgap || 10, S.style.hw));
    const swVal = (k) => (k === 'hw' ? hwNow() : S.style.sw);
    const strokeSum = () => `${S.style.sw} px${swList.length > 1 ? ` · P ${S.style.hw > 0 ? '' : 'auto '}${hwNow()} px` : ''}`;
    sec = styleSection(body, y, width, 'stroke', 'Thickness', { text: strokeSum() });
    const strokeText = sec.text;
    if (sec.open) {
      y = sec.y;
      if (swList.length > 1) {
        const GAP = 4, w = (inner - GAP) / 2;
        swList.forEach(([key, text, tip], i) => {
          const on = key === swTarget;
          const g = el('g', { transform: `translate(${r2(pad + i * (w + GAP))} ${y})` }, body);
          el('title', null, g).textContent = tip;
          el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
          el('text', { x: r2(w / 2), y: 17.5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
          ui(g, { tap: () => { swTarget = key; refreshStyles(); } });
        });
        y += 26 + 16;
      } else y += 16;
      // espessura, com amostra ao lado do nome (do traço, ou de uma linha do padrão na cor dele)
      const swName = () => (swTarget === 'hw' ? `Pattern lines ${S.style.hw > 0 ? '' : '(auto) '}${hwNow()} px` : `Thickness ${S.style.sw} px`);
      const swLabel = label(body, pad, y, swName());
      const sample = el('line', { x1: pad + 130, x2: width - pad - 6, 'stroke-linecap': 'round', 'pointer-events': 'none' }, body);
      const showSw = () => {
        const s = S.style, pat = swTarget === 'hw', c = pat ? s.hcol : s.stroke;
        swLabel.textContent = swName();
        strokeText.textContent = strokeSum();
        setAttrs(sample, {
          y1: y - 4, y2: y - 4, stroke: c === 'none' || c === '#1e1e1e' ? 'var(--panel-text)' : c, 'stroke-opacity': c === 'none' ? 0.25 : 1,
          // amostra: com linha interrompida a espessura é limitada, para o desenho dela caber
          'stroke-width': pat ? Math.min(hwNow(), 10) : Math.min(s.sw, s.dash === 'solid' ? 10 : 4),
          'stroke-dasharray': pat || s.dash === 'solid' ? null : dashArray({ dash: s.dash, dl: s.dl, dg: s.dg, sw: Math.min(s.sw, 4) }),
        });
      };
      showSw();
      const s1 = slider({
        w: inner,
        set: (t, phase) => {
          if (t === null) return endStyleDrag();
          setStyle(swTarget, swFromT(t), phase);
          showSw();
        },
      });
      s1.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
      s1.render(tFromSw(swVal(swTarget)));
      body.appendChild(s1.g);
      y += 52;
      // padrão com a espessura escolhida: volta à automática (acompanha o espaçamento)
      if (swTarget === 'hw' && S.style.hw > 0) {
        const g = el('g', { transform: `translate(${pad} ${y - 14})`, class: 'fold' }, body);
        el('title', null, g).textContent = 'The pattern lines follow the pattern spacing again';
        el('rect', { width: inner, height: 20, fill: 'transparent' }, g);
        label(g, 0, 14, '↺ Automatic (follows the spacing)').setAttribute('opacity', 0.8);
        ui(g, { tap: () => setStyle('hw', 0) });
        y += 26;
      }
    } else y = sec.y + 10;
    return y;
  },
  pen(body, y, width) {
    // caneta: com a ferramenta Pen ou com traços de caneta selecionados
    const penTargets = styleTargets().filter((o) => o.type === 'path');
    return S.tool === 'pen' || penTargets.length ? penSection(body, y, width, penTargets) : y;
  },
  fill(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // preenchimento: o fundo (cor lisa ou degradê) e o padrão por cima, com uma grade de cores só;
    // as abas escolhem qual cor ela muda (fundo ou começo do degradê, fim do degradê, padrão)
    const PAT_SHORT = { diag1: 'Hatch /', diag2: 'Hatch \\', horiz: 'Horizontal', vert: 'Vertical', cross: 'Cross', grid: 'Grid', checker: 'Checker', dots: 'Dots', zig: 'Zigzag' };
    const fillSum = () => {
      const s = S.style, pat = s.hatch !== 'solid' ? PAT_SHORT[s.hatch] || s.hatch : '';
      const base = s.grad === 'linear' ? (pat ? 'Linear' : `Linear ${s.gang}°`) : s.grad === 'radial' ? 'Radial' : pat ? '' : colorName(s.fill);
      return [base, pat].filter(Boolean).join(' · ');
    };
    sec = noFill ? { open: false, y: y - 10 } : styleSection(body, y, width, 'fill', 'Fill', { text: fillSum() });
    if (sec.open) {
      const fillText = sec.text;
      y = gradRow(body, sec.y, pad) + 14;
      label(body, pad, y, 'Pattern on top');
      y = hatchRow(body, y + 7, pad) + 14;
      if (st.grad !== 'none') {
        // a direção e o tamanho do degradê se ajustam no próprio desenho, pelas bolinhas
        const t = label(body, pad, y, 'Drag the gradient dots on the drawing');
        t.setAttribute('opacity', 0.75);
        y += st.hatch !== 'solid' ? 16 : 26;
      }
      if (st.hatch !== 'solid') {
        const gapText = label(body, pad, y, `Pattern spacing ${st.hgap} px`);
        const s0 = slider({
          w: inner,
          set: (t, phase) => {
            if (t === null) return endStyleDrag();
            setStyle('hgap', Math.round(HGAP[0] + (HGAP[1] - HGAP[0]) * t), phase);
            gapText.textContent = `Pattern spacing ${S.style.hgap} px`;
          },
        });
        s0.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
        s0.render((st.hgap - HGAP[0]) / (HGAP[1] - HGAP[0]));
        body.appendChild(s0.g);
        y += 54;
      }
      y += 2;
    } else y = sec.y + 10;
    return y;
  },
  dash(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // tipos de linha, no mesmo formato dos tipos de preenchimento
    sec = styleSection(body, y, width, 'dash', 'Line type', { text: dashSum(st) });
    if (sec.open) {
      y = sec.y;
      LINE_BUTTONS.forEach(([dash, title], i) => {
        const on = st.dash === dash, SZ = 36;
        const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + 4)} ${y + Math.floor(i / 5) * (SZ + 4)})` }, body);
        el('title', null, g).textContent = title;
        el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
        // amostra em diagonal: cabe mais do desenho da linha no botão
        el('line', { x1: 6, y1: 30, x2: 30, y2: 6, stroke: '#1b1b1b', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-dasharray': dashArray({ dash, sw: 2 }) }, g);
        ui(g, { tap: () => setStyle('dash', dash) });
      });
      y += 2 * 40 + 16;
      // espaçamento: comprimento dos traços e dos vãos, em relação ao desenho do tipo de linha
      if (st.dash !== 'solid') {
        const dashText = sec.text;
        const rows = [...(hasDashes(st.dash) ? [['dl', 'Dash length']] : []), ['dg', 'Gap']];
        for (const [key, name] of rows) {
          const t0 = label(body, pad, y, `${name} ${fmtX(st[key])}`);
          const sl = slider({
            w: inner,
            set: (t, phase) => {
              if (t === null) return endStyleDrag();
              setStyle(key, dspaceAt(t), phase);
              t0.textContent = `${name} ${fmtX(S.style[key])}`;
              dashText.textContent = dashSum(S.style);
            },
          });
          sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
          sl.render(dspaceT(st[key]));
          body.appendChild(sl.g);
          y += 54;
        }
      }
    } else y = sec.y + 10;
    return y;
  },
  op(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // opacidade: uma barra só; as abas escolhem o que ela muda (traço, fundo, padrão), como as da
    // grade de cores do preenchimento. Numa imagem: a imagem e a moldura.
    const list = opTabs(), pct = (v) => `${Math.round(v * 100)}%`;
    if (!list.some(([k]) => k === opTarget)) opTarget = list[0][0];
    const opVal = (k) => (k === 'fo' ? S.style.fo ?? 1 : S.style[k] ?? 1);
    const opSum = () => (list.every(([k]) => opVal(k) === opVal(list[0][0])) ? pct(opVal(list[0][0])) : list.map(([k, t]) => `${t[0]} ${pct(opVal(k))}`).join(' · '));
    sec = styleSection(body, y, width, 'op', 'Opacity', { text: opSum() });
    if (!sec.open) return sec.y + 10;
    const opText = sec.text;
    y = sec.y;
    if (list.length > 1) {
      const GAP = 4, w = (inner - GAP * (list.length - 1)) / list.length;
      list.forEach(([key, text, tip], i) => {
        const on = key === opTarget;
        const g = el('g', { transform: `translate(${r2(pad + i * (w + GAP))} ${y})` }, body);
        el('title', null, g).textContent = tip;
        el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
        el('text', { x: r2(w / 2), y: 17.5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
        ui(g, { tap: () => { opTarget = key; refreshStyles(); } });
      });
      y += 26 + 14;
    }
    const s2 = slider({
      w: inner,
      set: (t, phase) => {
        if (t === null) return endStyleDrag();
        setStyle(opTarget, Math.max(opTarget === 'fo' ? 0 : 0.05, Math.round(t * 20) / 20), phase);
        opText.textContent = opSum();
      },
    });
    s2.g.setAttribute('transform', `translate(${pad} ${y})`);
    s2.render(opVal(opTarget));
    body.appendChild(s2.g);
    return y + 44;
  },
};

// ---- as paletas Styles: arrastar o título de uma seção muda a ordem dela; solta fora dos painéis,
// ela vira uma paleta Styles só dela (que pode virar aleta como as outras); solta em outra paleta
// Styles, entra nela, no lugar marcado. Arrastar uma paleta Styles pela tampa e soltá-la em cima de
// outra junta as duas. Todas as paletas Styles são iguais: o nome vem das seções que têm
// ("Styles: Colors and Thickness"), e a que fica vazia some.
// Guardado no navegador: [{ id: 'style' | 'style-<uid>', s: [seções, na ordem] }];
// a posição de cada paleta fica com ela (pal.<id>), como a dos outros painéis.
const STYLE_SECS = [['colors', 'Colors'], ['stroke', 'Thickness'], ['pen', 'Pen'], ['fill', 'Fill'], ['dash', 'Line type'], ['op', 'Opacity']];
const secName = (k) => nameOf(STYLE_SECS, k);
const defaultStyleGroups = () => [{ id: 'style', s: STYLE_SECS.map(([k]) => k) }];
function loadStyleGroups() {
  const keys = STYLE_SECS.map(([k]) => k), seen = new Set(), out = [];
  for (const g of store.get('styleGroups', null) || []) {
    if (!g || typeof g.id !== 'string' || !/^style(-[\w-]+)?$/.test(g.id) || !Array.isArray(g.s) || out.some((x) => x.id === g.id)) continue;
    const s = g.s.filter((k) => keys.includes(k) && !seen.has(k));
    for (const k of s) seen.add(k);
    if (s.length) out.push({ id: g.id, s });
  }
  if (!out.length) return defaultStyleGroups();
  // seção que não está em nenhuma (nova, de uma versão mais nova): entra na primeira paleta, perto
  // do lugar dela na ordem de fábrica
  const first = out[0];
  keys.forEach((k, i) => {
    if (seen.has(k)) return;
    const at = first.s.findIndex((x) => keys.indexOf(x) > i);
    first.s.splice(at < 0 ? first.s.length : at, 0, k);
  });
  return out;
}
let styleGroups = loadStyleGroups();
// o nome: "Styles" com todas as seções; senão "Styles: Colors and Thickness" (encurtado na tampa
// se não couber; a aleta mostra o nome inteiro)
const styleGroupTitle = (g) => {
  if (STYLE_SECS.every(([k]) => k === 'pen' || g.s.includes(k))) return 'Styles'; // (a Pen só aparece com a caneta: não conta)
  const n = g.s.map(secName);
  return 'Styles: ' + (n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0] || '');
};
// tudo que muda o estilo refaz todas as paletas Styles
function refreshStyles() {
  for (const g of styleGroups) panels[g.id]?.refresh();
}

let curStyle = null; // a paleta Styles sendo desenhada (os títulos das seções se registram nela)
function buildStyleGroup(id, body, width) {
  const g = styleGroups.find((x) => x.id === id) || { id, s: [] }, P = panels[id];
  curStyle = [];
  let y = 18;
  for (const k of g.s) y = styleSecs[k](body, y, width);
  const heads = curStyle;
  curStyle = null;
  if (P) P.heads = heads;
  // paleta só com seções que agora não aparecem (como a Pen, sem a caneta): some junto
  if (P?.setShown(heads.length > 0) && heads.length) P.fitTitle();
  if (!heads.length) return 32;
  return y - 6;
}

function makeStylePanel(g, x, y, open = true) {
  const P = new Panel(G.menu, { id: g.id, title: styleGroupTitle(g), width: PW, x, y, open, build: (body, w) => buildStyleGroup(g.id, body, w) });
  panels[g.id] = P;
  P.onMoved = () => joinIfOver(P);
  return P;
}

// a primeira fica no lugar de fábrica do painel Styles; as outras, à esquerda dela (até cada uma
// ter o seu lugar guardado)
function makeStylePanels(h) {
  styleGroups.forEach((g, i) => makeStylePanel(g, Math.max(0, h.style.x - i * (PW + 10)), h.style.y, i ? true : h.style.open));
}

function dropStylePanel(id) {
  panels[id]?.destroy();
  delete panels[id];
  store.set('pal.' + id, null);
}

function saveStyleGroups() {
  for (const g of styleGroups.filter((x) => !x.s.length)) dropStylePanel(g.id);
  styleGroups = styleGroups.filter((x) => x.s.length);
  store.set('styleGroups', styleGroups);
  for (const g of styleGroups) panels[g.id]?.setTitle(styleGroupTitle(g));
  refreshStyles();
}

// uma paleta Styles solta (pela tampa) em cima de outra: as seções dela vão para o fim da outra
function joinIfOver(P) {
  const src = styleGroups.find((g) => panels[g.id] === P);
  if (!src || P.dock) return;
  const cx = P.x + P.width / 2, cy = P.y + 12;
  const dst = [...styleGroups].reverse().find((g) => {
    const Q = panels[g.id];
    if (g === src || !Q || !Q.shown || Q.g.style.display === 'none') return false;
    const r = Q.g.getBoundingClientRect();
    return cx > r.left + 10 && cx < r.right - 10 && cy > r.top + 4 && cy < r.bottom - 4;
  });
  if (!dst) return;
  dst.s.push(...src.s);
  src.s = [];
  saveStyleGroups();
  toast(`Joined: ${styleGroupTitle(dst)}`);
}

// "restaurar as paletas": todas as seções voltam para uma paleta Styles só, na ordem de fábrica
function resetStyleGroups() {
  for (const g of styleGroups) if (g.id !== 'style') dropStylePanel(g.id);
  styleGroups = defaultStyleGroups();
  store.set('styleGroups', null);
  if (!panels.style) {
    const h = panelHomes();
    makeStylePanel(styleGroups[0], h.style.x, h.style.y, h.style.open);
  }
  panels.style.setTitle('Styles');
}

// o arrasto do título de uma seção (o toque, sem arrastar, recolhe ou abre a seção)
function secDrag(key, title) {
  let d = null;
  return {
    move(e, dx, dy, moved) {
      if (!moved) return;
      if (!d) d = startSecDrag(key, title);
      d.track(e);
    },
    up(e) { if (d) { d.track(e); d.drop(e); d = null; } },
    cancel() { if (d) { d.end(); d = null; } },
  };
}

function startSecDrag(key, title) {
  // o título que vai junto com o ponteiro, com a cara das tampas e dos menus
  const ghost = el('g', { class: 'nohit' }, G.top);
  el('rect', { width: PW - 16, height: 24, rx: 6, fill: 'url(#gradOff)', stroke: 'var(--pick)', 'stroke-width': 2 }, ghost);
  el('text', { x: 12, y: 16.5, 'font-size': 12, 'font-weight': 'bold', 'font-family': 'Helvetica, Arial, sans-serif', fill: 'var(--ink)' }, ghost).textContent = title;
  const mark = el('line', { class: 'nohit', stroke: 'var(--pick)', 'stroke-width': 3, 'stroke-linecap': 'round', visibility: 'hidden' }, G.top);
  let at = null; // { g: a paleta (grupo), i: posição } onde a seção entraria
  const inside = (r, x, y, m = 6) => r.width > 0 && x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
  const track = (ev) => {
    const x = ev.clientX, y = ev.clientY;
    ghost.setAttribute('transform', `translate(${x - 30} ${y + 10})`); // embaixo do ponteiro: a marca de onde entra fica à vista
    setCursor('grabbing');
    at = null;
    for (const g of [...styleGroups].reverse()) {
      const P = panels[g.id];
      if (!P || !P.shown) continue;
      const body = P.g.style.display !== 'none' ? P.g.getBoundingClientRect() : null;
      const tab = P.tab && P.tab.g.style.display !== 'none' ? P.tab.g.getBoundingClientRect() : null;
      const onBody = body && inside(body, x, y), onTab = tab && inside(tab, x, y);
      if (!onBody && !onTab) continue;
      // em cima de uma seção: entra antes dela se o ponteiro está na metade de cima
      let i = g.s.length, ly = body ? body.bottom - 5 : tab.bottom + 3, r = body || tab;
      if (onBody && P.t > 0.5) {
        for (const h of P.heads || []) {
          const hr = h.g.getBoundingClientRect();
          if (hr.top + hr.height / 2 > y) { i = g.s.indexOf(h.key); ly = hr.top - 4; break; }
        }
      }
      at = { g, i };
      setAttrs(mark, { x1: r.left + 8, x2: r.right - 8, y1: ly, y2: ly, visibility: 'visible' });
      return;
    }
    mark.setAttribute('visibility', 'hidden');
  };
  const end = () => { ghost.remove(); mark.remove(); };
  const drop = (ev) => {
    end();
    const src = styleGroups.find((g) => g.s.includes(key));
    if (!src) return;
    const from = src.s.indexOf(key);
    if (at) {
      let i = at.i;
      if (at.g === src && from < i) i--;
      if (at.g === src && i === from) return;
      src.s.splice(from, 1);
      at.g.s.splice(i, 0, key);
      return saveStyleGroups();
    }
    // fora: em cima de outra paleta ou painel não é lugar
    const t = document.elementFromPoint(ev.clientX, ev.clientY);
    if (t && (G.menu.contains(t) || G.top.contains(t))) return toast('Drop the section on an empty spot, or on a Styles palette');
    const px = ev.clientX - 30, py = ev.clientY - 12;
    if (src.s.length === 1) {
      // a única seção da paleta: é a paleta que muda de lugar
      const P = panels[src.id];
      P.undock(true);
      Object.assign(P, { x: px, y: py, open: true, t: 1 });
      P.layout();
      P.clampToView();
      P.save();
      return;
    }
    src.s.splice(from, 1);
    const g = { id: 'style-' + uid(), s: [key] };
    styleGroups.push(g);
    const P = makeStylePanel(g, px, py);
    saveStyleGroups();
    P.clampToView();
    P.save(); // o lugar dela fica guardado, como o dos outros painéis
    if (!store.get('styleSplitTip', false)) {
      store.set('styleSplitTip', true);
      toast('New Styles palette: drag a section title onto another Styles palette to join them');
    }
  };
  return { track, drop, end };
}

// A aba Pattern da espessura: há um padrão de linhas ou bolinhas (o xadrez não tem espessura)
let swTarget = 'sw';
function patLines() {
  const t = styleTargets(), ok = (k) => !!k && k !== 'solid' && k !== 'checker';
  if (t.length) return t.some((o) => fillable(o) && ok(fillLayers(o).pat));
  return ok(S.style.hatch) && S.style.hcol !== 'none';
}

// As abas da opacidade: o traço sempre; o fundo e o padrão quando há (na seleção ou, sem
// seleção, no estilo das formas novas). Só imagens: a imagem e a moldura.
let opTarget = 'so';
function opTabs() {
  const t = styleTargets();
  if (t.length && t.every((o) => o.type === 'image')) return [['op', 'Image', 'Opacity of the image (and its frame)'], ['fo', 'Frame', 'Opacity of the frame, on its own']];
  const st = S.style, fls = t.filter(fillable).map((o) => fillLayers(o));
  const base = t.length ? fls.some((f) => f.base !== 'none') : st.fill !== 'none';
  const pat = t.length ? fls.some((f) => f.pat) : st.hatch !== 'solid' && st.hcol !== 'none';
  return [
    ['so', 'Stroke', 'Opacity of the stroke (lines, outlines, pen strokes, plain text)'],
    ...(base ? [['fa', 'Fill', 'Opacity of the fill background (color or gradient)']] : []),
    ...(pat ? [['pa', 'Pattern', 'Opacity of the pattern on top of the fill']] : []),
  ];
}

let layerScroll = 0, layerShown = null;

// Níveis: 1 é o da frente; quanto maior o número, mais ao fundo. No documento eles são a
// lista `layers` (do fundo para a frente), então o número é só a posição contada de trás.
const levelOf = (layerId) => S.doc.layers.length - layerIndex(S.doc, layerId);

// Leva a seleção um nível para o fundo (ou para a frente). Passando do último, cria o nível
// seguinte. Sem seleção, é o nível ativo inteiro que troca de lugar com o vizinho.
function shiftLevel(deeper) {
  const L = S.doc.layers, objs = selected().sort((a, b) => a.z - b.z);
  if (!objs.length) {
    const i = layerIndex(S.doc, S.layer), to = deeper ? i - 1 : i + 1;
    if (to < 0 || to >= L.length) return toast(deeper ? 'This is already the deepest level' : 'This is already level 1');
    exec([{ k: 'lmove', id: S.layer, to }]);
    return toast(`This whole level is now level ${levelOf(S.layer)}`);
  }
  let zmin = Infinity, fresh = null, blocked = false;
  for (const id in S.doc.objects) zmin = Math.min(zmin, S.doc.objects[id].z);
  const sets = [];
  objs.forEach((o, k) => {
    const to = layerIndex(S.doc, o.layer) + (deeper ? -1 : 1);
    if (to >= L.length) return; // já está no nível 1
    if (to >= 0 && (L[to].locked || !L[to].visible)) { blocked = true; return; }
    if (to < 0) fresh = fresh || uid();
    // indo para o fundo, chega por cima do que há no nível de baixo; para a frente, por baixo
    sets.push({ k: 'set', id: o.id, p: { layer: to < 0 ? fresh : L[to].id, z: deeper ? nextZ() : zmin - objs.length + k } });
  });
  if (!sets.length) return toast(blocked ? 'The target level is hidden or locked' : 'The selection is already on level 1');
  const ops = fresh ? [{ k: 'ladd', l: { id: fresh, name: 'Level', visible: true, locked: false }, at: 0 }, ...sets] : sets;
  if (!exec(ops)) return toast('Level limit reached');
  S.layer = sets[0].p.layer;
  panels.layers.refresh();
  queueOverlay();
  toast(`${sets.length === 1 ? 'Object' : sets.length + ' objects'} moved to level ${levelOf(S.layer)}`);
}

// ---- painel Shapes (só na aba das formas de uma forma combinada)
// Como o painel de níveis: as formas da frente para trás; cada uma com o olho (entra ou não na
// conta) e a sua operação com as de baixo (tocar troca: unir → subtrair → cruzar → excluir).
// Tocar a linha seleciona a forma. "Destacar" apaga as outras e deixa só a escolhida tocável.

const shl = { on: false };
const BOP_LABEL = { unite: 'Unite', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };
const BOP_ICON = { unite: 'opUnite', subtract: 'opSubtract', intersect: 'opIntersect', exclude: 'opExclude' };
const shapeName = (o) => (isLive(o) ? 'Combined shape' : o.type === 'rect' ? (o.rr > 0 ? 'Rounded rectangle' : 'Rectangle')
  : o.type === 'ellipse' ? (Math.abs(o.w - o.h) < 0.5 ? 'Circle' : 'Ellipse') : o.type === 'line' ? 'Thick arrow' : isStar(o) ? `Star (${o.sides} points)` : isPoly(o) ? (o.sides === 3 ? 'Triangle' : `Polygon (${o.sides} sides)`) : o.type === 'bezier' ? 'Curve' : o.type);

// como uma forma guardada aparece na aba das formas: só o contorno (a cor é a do resultado)
function memberLook(o, g) {
  const act = S.sel.has(o.id), faded = shl.on && !act;
  if (g) g.classList.toggle('nopick', faded);
  return { ...o, fill: 'none', hatch: 'solid', grad: 'none', stroke: o.boff ? '#8a94a0' : act ? '#e8590c' : '#0667C2', sw: act ? 3 : 2, dash: o.boff ? 'dash' : 'solid', op: faded ? 0.15 : 1 };
}

let shapesQueued = false;
function queueShapesPanel() {
  if (shapesQueued) return;
  shapesQueued = true;
  requestAnimationFrame(() => {
    shapesQueued = false;
    for (const m of membersOf(S.doc, curLevel())) { const g = nodes.get(m.id); if (g) drawObject(m, g); }
    panels.shapes?.refresh();
    panels.result?.refresh();
  });
}

function toggleButton(body, x, y, w, text, title, on, tap) {
  const b = el('g', { transform: `translate(${x} ${y})` }, body);
  el('title', null, b).textContent = title;
  el('rect', { width: w, height: 32, rx: 7, fill: on ? 'url(#gradOn)' : 'url(#gradOff)', 'fill-opacity': on ? 1 : 0.88, stroke: 'var(--on-edge)', 'stroke-width': on ? 2 : 0 }, b);
  el('text', { x: w / 2, y: 21, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle', fill: on ? 'var(--ink-on)' : 'var(--ink)', 'pointer-events': 'none' }, b).textContent = text;
  ui(b, { tap });
}

// as linhas da árvore: a forma de fora, e embaixo dela as formas de cada forma combinada aberta
const shapeOpen = new Set();
function shapeRows() {
  const rows = [], root = S.doc.objects[focus.id];
  // o caminho até o nível aberto fica sempre aberto
  for (let o = S.doc.objects[curLevel()], n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) shapeOpen.add(o.id);
  const walk = (rid, depth) => {
    const ms = membersOf(S.doc, rid).reverse(); // a da frente primeiro, como nos níveis
    ms.forEach((m, i) => {
      rows.push({ m, depth, parent: rid, base: i === ms.length - 1, above: i > 0 ? ms[i - 1] : null });
      if (isLive(m) && shapeOpen.has(m.id)) walk(m.id, depth + 1);
    });
  };
  rows.push({ m: root, depth: 0, parent: null, base: false, root: true });
  walk(root.id, 1);
  return rows;
}

let shapeScroll = 0, rowHits = [], opPick = null;
const BOP_SYM = { unite: '∪', subtract: '−', intersect: '∩', exclude: '⊕' };

// Arrastar a forma A sobre a forma B: nasce uma forma combinada nova no lugar de B (mesmo nível,
// mesma operação), com B embaixo e A em cima, unidas; tocar o símbolo entre elas troca a operação.
// Soltar sobre "Result" leva A para o topo do nível de fora.
function forkShapes(A, row) {
  const B = row.m, from = A.cmp;
  if (membersOf(S.doc, from).length <= 1) return toast('That would leave a combined shape empty');
  if (row.root) {
    if (from === focus.id) return;
    const top = membersOf(S.doc, focus.id).pop();
    exec([{ k: 'set', id: A.id, p: { cmp: focus.id, bop: 'unite', z: (top?.z ?? 0) + 1, layer: B.layer } }]);
    return;
  }
  if (isLive(A) && isInside(B.id, A.id)) return toast('A shape cannot go inside itself');
  const c = boxCenter(localBox(B)), pt = [c.x, c.y, c.x, c.y, c.x, c.y];
  const C = {
    id: uid(), type: 'bezier', layer: B.layer, z: B.z, closed: true, live: true, cmp: B.cmp, bop: current(B, 'bop'), boff: false,
    ...pick(B, ['stroke', 'fill', 'sw', 'dash', 'dl', 'dg', 'op']), ...nodesPatch([...pt, ...pt], true, [2]),
  };
  exec([
    { k: 'add', o: C },
    { k: 'set', id: B.id, p: { cmp: C.id, bop: 'unite', z: 1 } },
    { k: 'set', id: A.id, p: { cmp: C.id, bop: 'unite', z: 2, layer: B.layer, group: '' } },
  ]);
  shapeOpen.add(C.id);
  queueShapesPanel();
  toast('New branch: tap the blue symbol between the two shapes to choose the operation');
}
function buildShapesPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, RH = 38;
  let y = 8;
  const R = S.doc.objects[focus.id];
  if (!isLive(R)) { label(body, pad, y + 14, 'Not a combined shape anymore'); return y + 30; }
  const cur = curLevel(), rows = shapeRows();
  const act = Object.values(S.doc.objects).find((o) => S.sel.has(o.id) && o.cmp === cur);
  const top = panels.shapes ? panels.shapes.y : 140;
  const maxRows = shapesSize.h ? clamp(Math.floor((shapesSize.h + 4) / RH), 2, 60) : clamp(Math.floor((window.innerHeight - top - 250) / RH), 3, 14), maxScroll = Math.max(0, rows.length - maxRows);
  shapeScroll = clamp(shapeScroll, 0, maxScroll);
  if (maxScroll) {
    const track = maxRows * RH - 4;
    el('rect', { x: width - 5, y: y + (shapeScroll / rows.length) * track, width: 3, height: (maxRows / rows.length) * track, rx: 1.5, fill: 'var(--panel-text)', 'fill-opacity': 0.6 }, body);
  }
  rowHits = [];
  shapesListH = maxRows * RH;
  // A árvore: cada nível tem a sua coluna à esquerda (mais larga quando o painel é largo), com
  // uma linha ligando as formas do nível e, nela, o símbolo da operação entre uma forma e as de baixo.
  // A largura que sobra além do texto das linhas é dividida entre as profundidades: com o painel
  // largo, cada nível vai mais para a direita e os símbolos crescem.
  const maxDepth = Math.max(1, ...rows.map((r) => Math.min(r.depth, 6)));
  // As formas ficam todas encostadas à direita, com largura fixa; todo o resto da largura é da
  // árvore, dividida em uma faixa por profundidade (como um dendrograma).
  const RW = clamp(inner - 34 * maxDepth, 172, 200), B = (inner - RW) / maxDepth, BR = clamp(Math.round(B * 0.3), 9, RH / 2 - 2);
  const linesG = el('g', { 'pointer-events': 'none' }, body), y0 = y;
  let pickAt = null;
  for (const r of rows.slice(shapeScroll, shapeScroll + maxRows)) {
    r.y = y;
    const { m } = r, on = r.root ? false : S.sel.has(m.id), level = isLive(m) && m.id === cur;
    const ind = r.root ? 0 : inner - RW;
    const row = el('g', { transform: `translate(${pad} ${y})`, color: on ? 'var(--ink-on)' : 'var(--row-text)' }, body);
    const bg = el('g', null, row);
    el('rect', { x: ind, width: inner - ind, height: RH - 4, rx: 7, fill: on ? 'url(#gradOn)' : 'var(--row)', stroke: level ? '#e8590c' : 'var(--on-edge)', 'stroke-width': on || level ? 2 : 0 }, bg);
    const tx = ind + (r.root ? 30 : 48);
    el('text', { x: tx, y: 15, 'font-size': 12, fill: 'currentColor', 'pointer-events': 'none', 'font-weight': on || level ? 'bold' : 'normal', opacity: m.boff ? 0.45 : 1 }, bg)
      .textContent = r.root ? 'Result' : shapeName(m);
    el('text', { x: tx, y: 29, 'font-size': 10.5, fill: 'currentColor', 'pointer-events': 'none', opacity: 0.75 }, bg)
      .textContent = r.root ? (level ? 'editing its shapes' : 'tap to edit its shapes') : (r.base ? 'base' : 'with the shapes below') + (level ? ' · editing inside' : '');
    rowHits.push({ y, r });
    let s0 = 0;
    ui(bg, {
      down() { s0 = shapeScroll; },
      move(e, dx, dy, moved) {
        const to = clamp(s0 - Math.round(dy / RH), 0, maxScroll);
        if (moved && to !== shapeScroll) { shapeScroll = to; panels.shapes.refresh(); }
      },
      tap() {
        if (r.root) return setLevel(focus.id);
        // a forma escolhida pode estar em qualquer profundidade: o nível dela passa a ser o aberto
        setLevel(r.parent);
        select([m.id], false);
      },
    });
    const small = (x, ic, title, tap) => {
      const g = el('g', { transform: `translate(${x} 5)` }, row);
      el('title', null, g).textContent = title;
      el('rect', { x: -3, y: -5, width: 28, height: RH - 4, fill: 'transparent' }, g);
      g.appendChild(icon(ic, { width: 2 }));
      ui(g, { tap });
    };
    if (isLive(m) && !r.root) {
      // triângulo: abre/fecha as formas de dentro na árvore
      const g = el('g', { transform: `translate(${ind + 2} 0)` }, row);
      el('title', null, g).textContent = shapeOpen.has(m.id) ? 'Hide the shapes inside' : 'Show the shapes inside';
      el('rect', { width: 14, height: RH - 4, fill: 'transparent' }, g);
      el('path', { d: shapeOpen.has(m.id) ? 'M2 13 L12 13 L7 20 Z' : 'M4 10 L11 16.5 L4 23 Z', fill: 'currentColor' }, g);
      ui(g, { tap() { if (shapeOpen.has(m.id)) { shapeOpen.delete(m.id); if (curLevel() !== focus.id && isInside(curLevel(), m.id)) setLevel(m.cmp); } else shapeOpen.add(m.id); panels.shapes.refresh(); } });
    }
    if (!r.root) {
      small(ind + 18, m.boff ? 'eyeoff' : 'eye', m.boff ? 'Use this shape again' : 'Leave this shape out for now', () => exec([{ k: 'set', id: m.id, p: { boff: !m.boff } }]));
      // alça para arrastar a forma sobre outra: as duas viram um par novo, no lugar da de baixo
      const gr = el('g', { transform: `translate(${inner - 20} 0)` }, row);
      el('title', null, gr).textContent = 'Drag onto another shape to pair them in a new branch (or onto Result to bring it to the top)';
      el('rect', { width: 20, height: RH - 4, fill: 'transparent' }, gr);
      for (const [dx2, dy2] of [[7, 11], [13, 11], [7, 17], [13, 17], [7, 23], [13, 23]]) el('circle', { cx: dx2, cy: dy2, r: 1.6, fill: 'currentColor', 'pointer-events': 'none' }, gr);
      let ghost = null, start = 0, target = null;
      ui(gr, {
        down() { start = rowHits.find((h) => h.r === r)?.y ?? 0; },
        move(e, dx, dy, moved) {
          if (!moved) return;
          if (!ghost) ghost = el('rect', { x: pad, width: inner, height: RH - 4, rx: 7, fill: 'none', stroke: '#e8590c', 'stroke-width': 2.5, 'stroke-dasharray': '5 3', 'pointer-events': 'none' }, body);
          const yy = start + RH / 2 + dy, hit = rowHits.find((h) => yy >= h.y && yy < h.y + RH);
          target = hit && hit.r !== r ? hit.r : null;
          ghost.setAttribute('visibility', target ? 'visible' : 'hidden');
          if (target) ghost.setAttribute('y', target.y ?? hit.y);
        },
        up() {
          ghost?.remove(); ghost = null;
          if (target) forkShapes(m, target);
          target = null;
        },
      });
    }
    y += RH;
  }
  // A árvore, estritamente binária: num nível com as formas A, B, C (A na frente) o resultado é
  // A op (B op C), então cada símbolo é um nó com exatamente dois ramos — a forma dele em cima e,
  // embaixo, o nó seguinte (ou a forma da base). Os nós de um nível ocupam a coluna à esquerda das
  // formas dele, o de fora mais à esquerda.
  const listTop = y0, listBot = y0 + maxRows * RH - 4, cy = (v) => clamp(v, listTop, listBot);
  const levels = new Map();
  rows.forEach((r, k) => { if (!r.root) (levels.get(r.parent) || levels.set(r.parent, []).get(r.parent)).push({ r, yb: y0 + (k - shapeScroll) * RH + 17 }); });
  const line = { stroke: '#4dabf7', 'stroke-width': Math.max(2.5, BR / 5), 'stroke-linecap': 'round' };
  const seg = (x1, y1, x2, y2) => { if ((y1 < listTop && y2 < listTop) || (y1 > listBot && y2 > listBot)) return; el('line', { x1, y1: cy(y1), x2, y2: cy(y2), ...line }, linesG); };
  const ybOf = {};
  rows.forEach((r, k) => { ybOf[r.m.id] = y0 + (k - shapeScroll) * RH + 17; });
  const xr = pad + inner - RW; // borda esquerda das formas
  for (const [pid, list] of levels) {
    const n = list.length, d = Math.min(list[0].r.depth, 6), bs = pad + (d - 1) * B, off = Math.min(14, B * 0.2);
    const col = (B - off) / Math.max(1, n - 1), br = clamp(Math.min(BR, col / 2 - 1), 7, BR);
    let ax = xr, ay = list[n - 1].yb; // a base
    for (let i = n - 2; i >= 0; i--) {
      const a = list[i].r.m, x = bs + off + col * (i + 0.5), top = list[i].yb, bot = ay, mid = (top + bot) / 2;
      seg(x, top, xr, top); seg(x, bot, ax, bot); seg(x, top, x, bot);
      ax = x; ay = mid;
      if (mid < listTop || mid > listBot) continue;
      const c = a.boff ? null : a.bop || 'unite', picking = opPick === a.id;
      const g = el('g', { transform: `translate(${x} ${mid})` }, body);
      el('title', null, g).textContent = c ? `${shapeName(a)} ${BOP_LABEL[c].toLowerCase()} the shapes below — tap to choose another operation` : 'The shape above is left out';
      el('circle', { r: br + 4, fill: 'transparent' }, g); // área de toque
      el('circle', { r: br, fill: c ? '#0667C2' : '#8a94a0', stroke: picking ? '#e8590c' : 'white', 'stroke-width': picking ? 2.5 : 1.5 }, g);
      el('text', { y: br * 0.5, 'font-size': br * 1.45, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'white', 'pointer-events': 'none' }, g).textContent = BOP_SYM[a.bop || 'unite'];
      ui(g, { tap() { opPick = picking ? null : a.id; panels.shapes.refresh(); } });
      if (picking) pickAt = { a, x, y: mid };
    }
    // o resultado do nível sobe até a forma combinada de que ele é feito (ou até "Result")
    const xc = bs + off / 2;
    if (pid in ybOf) { seg(xc, ybOf[pid], xc, ay); seg(xc, ay, ax, ay); }
  }
  // escolha da operação: as quatro, lado a lado, ao lado do símbolo tocado
  if (pickAt) {
    const pr = Math.max(BR, 13), n = BOPS.length, cw = Math.max(2 * pr + 6, 56), w = n * cw + 6, h = 2 * pr + 24;
    const px = clamp(pickAt.x + BR + 6, 2, width - w - 2), py = pickAt.y - h / 2;
    const pg = el('g', { transform: `translate(${px} ${py})` }, body);
    el('rect', { width: w, height: h, rx: 9, fill: 'var(--panel)', stroke: '#e8590c', 'stroke-width': 2 }, pg);
    ui(pg.firstChild, {}); // o fundo engole o toque
    BOPS.forEach((op, i) => {
      const on = (pickAt.a.bop || 'unite') === op, g = el('g', { transform: `translate(${3 + cw / 2 + i * cw} ${pr + 5})` }, pg);
      el('title', null, g).textContent = BOP_LABEL[op];
      el('circle', { r: pr, fill: on ? '#e8590c' : '#0667C2', stroke: 'white', 'stroke-width': 1.5 }, g);
      el('text', { y: pr * 0.5, 'font-size': pr * 1.45, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'white', 'pointer-events': 'none' }, g).textContent = BOP_SYM[op];
      el('text', { y: pr + 13, 'font-size': 11, 'text-anchor': 'middle', fill: 'var(--panel-text)', 'pointer-events': 'none' }, g).textContent = BOP_LABEL[op];
      ui(g, { tap() { opPick = null; if (!on) exec([{ k: 'set', id: pickAt.a.id, p: { bop: op, boff: false } }]); else panels.shapes.refresh(); } });
    });
  }
  y += 4;
  // trocar a ordem: a da frente age sobre as de baixo
  const swap = (dir) => {
    if (!act) return toast('Tap a shape in the list first');
    const order = membersOf(S.doc, cur), i = order.findIndex((o) => o.id === act.id), j = i + dir;
    if (j < 0 || j >= order.length) return;
    const other = order[j];
    let za = other.z, zb = act.z;
    if (za === zb) za += dir * 1e-3;
    exec([{ k: 'set', id: act.id, p: { z: za } }, { k: 'set', id: other.id, p: { z: zb } }]);
  };
  const btns = [
    ['up', 'Move the selected shape up the list (it then acts on more shapes)', () => swap(1)],
    ['down', 'Move the selected shape down the list', () => swap(-1)],
    ['bin', 'Remove the selected shape from the combined shape', () => {
      if (!act) return toast('Tap a shape in the list first');
      if (membersOf(S.doc, cur).length <= 1) return toast('A combined shape needs at least one shape');
      exec([{ k: 'del', id: act.id }]);
    }],
  ];
  const bw = (inner - 2 * 4) / 3;
  btns.forEach(([name, title, tap], j) => {
    const b = button({ icon: name, title, tap, w: bw, h: 34, small: true });
    b.g.setAttribute('transform', `translate(${pad + j * (bw + 4)} ${y})`);
    body.appendChild(b.g);
  });
  y += 34 + 6;
  toggleButton(body, pad, y, inner, shl.on ? 'Selected shape highlighted' : 'Highlight selected shape',
    'Only the selected shape stays bright and touchable; the others fade (on this screen only)', shl.on,
    () => { shl.on = !shl.on; queueShapesPanel(); });
  y += 38;
  const nested = cur !== focus.id;
  toggleButton(body, pad, y, inner, nested ? 'Separate this level' : 'Separate shapes',
    nested ? 'The shapes of the level being edited move up into the shape that holds it' : 'Undo the combination: the shapes become separate objects again', false, () => breakCompound(cur, 'release'));
  y += 38;
  toggleButton(body, pad, y, inner, 'Make plain curve', nested ? 'The level being edited becomes an ordinary curve' : 'Keep only the result, as an ordinary curve', false, () => breakCompound(cur, 'flatten'));
  y += 32;
  shapesGripEl?.setAttribute('transform', `translate(${width - 3} ${30 + y + 8 - 3})`); // no canto de baixo à direita
  // as bordas da direita e de baixo também redimensionam (só na largura / só na altura)
  if (shapesEdges) {
    setAttrs(shapesEdges.r, { x: width - 5, y: 30, width: 10, height: y + 8 - 16 });
    setAttrs(shapesEdges.b, { x: 0, y: 30 + y + 8 - 5, width: width - 16, height: 10 });
  }
  return y + 8;
}

// Tamanho do painel Shapes: largura e altura da lista (quantas linhas aparecem), mudando
// ao arrastar o cantinho de baixo à direita; fica guardado neste navegador.
const shapesSize = (() => {
  const v = store.get('shapesSize', null);
  return { w: clamp(+v?.w || 340, 190, 900), h: v?.h ? clamp(+v.h, 72, 2000) : null };
})();
let shapesGripEl = null, shapesListH = 0, shapesEdges = null;
function shapesGrip() {
  const P = panels.shapes;
  const edge = (cursor, mode) => {
    const r = el('rect', { fill: 'transparent', style: `cursor:${cursor}` }, P.wrap);
    el('title', null, r).textContent = mode === 'w' ? 'Drag to make the panel wider or narrower' : 'Drag to show more or fewer rows';
    let w0 = 0, h0 = 0;
    ui(r, {
      down() { w0 = shapesSize.w; h0 = shapesListH; },
      move(e, dx, dy) { resizeShapes(mode === 'w' ? w0 + dx : w0, mode === 'h' ? h0 + dy : h0); },
      up() { store.set('shapesSize', shapesSize); panels.result?.save(); },
    });
    return r;
  };
  shapesEdges = { r: edge('ew-resize', 'w'), b: edge('ns-resize', 'h') };
  shapesGripEl = el('g', { class: 'grip' }, P.wrap);
  el('title', null, shapesGripEl).textContent = 'Drag to resize the Shapes panel';
  el('rect', { x: -22, y: -22, width: 26, height: 26, fill: 'transparent' }, shapesGripEl);
  el('path', { d: 'M-2 -14 L-14 -2 M-2 -8 L-8 -2', stroke: '#7b8794', 'stroke-width': 2, 'stroke-linecap': 'round', 'pointer-events': 'none' }, shapesGripEl);
  let w0 = 0, h0 = 0;
  ui(shapesGripEl, {
    down() { w0 = shapesSize.w; h0 = shapesListH; },
    move(e, dx, dy) { resizeShapes(w0 + dx, h0 + dy); },
    up() { store.set('shapesSize', shapesSize); panels.result?.save(); },
  });
  shapesGripEl.style.cursor = 'nwse-resize';
  P.refresh();
}
function resizeShapes(w, h) {
  const P = panels.shapes;
  shapesSize.w = Math.round(clamp(w, 190, Math.min(900, window.innerWidth - P.x - 4)));
  shapesSize.h = Math.round(clamp(h, 72, 2000));
  P.setWidth(shapesSize.w);
  // os painéis logo à direita (Result, Info) abrem espaço em vez de ficar por cima
  for (const Q of [panels.result, panels.info]) {
    if (Q && Q.x >= P.x && Q.x < P.x + shapesSize.w + 10) { Q.x = P.x + shapesSize.w + 10; Q.clampToView(); }
  }
}

// `id` está dentro de `rid` (em qualquer profundidade)?
function isInside(id, rid) {
  for (let o = S.doc.objects[id], n = 0; o && n < 50; o = S.doc.objects[o.cmp], n++) if (o.cmp === rid) return true;
  return false;
}

// painel Result: o resultado em miniatura, para ver o efeito enquanto mexe nas formas.
// O tamanho muda arrastando o cantinho de baixo à direita, e fica guardado neste navegador.
const resultSize = (() => {
  const v = store.get('resultSize', null);
  return { w: clamp(+v?.w || 212, 150, 1200), h: clamp(+v?.h || 150, 80, 1000) };
})();
let gripEl = null;
function resultGrip() {
  const P = panels.result;
  gripEl = el('g', { class: 'grip' }, P.wrap);
  el('title', null, gripEl).textContent = 'Drag to resize the preview';
  el('rect', { x: -22, y: -22, width: 26, height: 26, fill: 'transparent' }, gripEl);
  el('path', { d: 'M-2 -14 L-14 -2 M-2 -8 L-8 -2', stroke: '#7b8794', 'stroke-width': 2, 'stroke-linecap': 'round', 'pointer-events': 'none' }, gripEl);
  let w0 = 0, h0 = 0;
  ui(gripEl, {
    down() { w0 = resultSize.w; h0 = resultSize.h; },
    move(e, dx, dy) {
      resultSize.w = Math.round(clamp(w0 + dx, 150, Math.min(1200, window.innerWidth - P.x - 4)));
      resultSize.h = Math.round(clamp(h0 + dy, 80, Math.min(1000, window.innerHeight - P.y - 70)));
      P.setWidth(resultSize.w);
    },
    up() { store.set('resultSize', resultSize); },
  });
  P.refresh();
}

function buildResultPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, H = resultSize.h;
  // o cantinho de redimensionar fica no canto de baixo à direita da miniatura
  gripEl?.setAttribute('transform', `translate(${width - pad - 2} ${30 + 8 + H - 2})`);
  const R = S.doc.objects[focus.id];
  if (!isLive(R)) { label(body, pad, 22, 'Not a combined shape anymore'); return 38; }
  el('rect', { x: pad, y: 8, width: inner, height: H, rx: 7, fill: 'var(--paper, #fff)', stroke: 'var(--on-edge)', 'stroke-width': 1 }, body);
  const b = aabb(R);
  if (b.w > 0 && b.h > 0) {
    const sw = R.stroke && R.stroke !== 'none' ? +R.sw || 0 : 0; // o traço grosso também cabe
    const k = Math.min((inner - 16) / (b.w + sw), (H - 16) / (b.h + sw));
    const g = el('g', { transform: `translate(${r2(pad + inner / 2)} ${r2(8 + H / 2)}) scale(${k}) translate(${r2(-(b.x + b.w / 2))} ${r2(-(b.y + b.h / 2))})`, 'pointer-events': 'none' }, body);
    const s = spec(R), inner2 = el('g', { transform: s.transform, opacity: s.opacity }, g);
    // a miniatura é o resultado como no desenho: degradê, padrão, espessura e tracejado (em
    // escala). Os degradês/padrões ganham ids próprios para não depender dos da tela.
    const sfx = '-res', fix = (v) => (typeof v === 'string' ? v.replace(/url\(#([^)]+)\)/g, `url(#$1${sfx})`) : v);
    for (const e of s.els) {
      if (e.lines || e.box) continue;
      const a = {};
      for (const [k, v] of Object.entries(e.a)) a[k] = k === 'id' ? v + sfx : fix(v);
      const m = el(e.tag, a, inner2);
      if (e.tree) buildTree(e.tree, m);
    }
  }
  return 8 + H + 10;
}

function buildLayersPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, RH = 38;
  let y = 8;
  const all = S.doc.layers.slice().reverse(); // nível 1 (o da frente) aparece primeiro
  // só cabem algumas linhas até o fim da tela; o resto rola arrastando a lista
  const top = panels.layers ? panels.layers.y : 440;
  applyDim(); // o destaque acompanha o nível ativo, e toda troca de nível ativo passa por aqui
  const maxRows = clamp(Math.floor((window.innerHeight - top - 130 - (hl.on ? 56 : 0)) / RH), 2, 12);
  const maxScroll = Math.max(0, all.length - maxRows);
  const ai = all.findIndex((l) => l.id === S.layer);
  if (layerShown !== S.layer) {
    // o nível ativo mudou: garante que ele aparece
    if (ai < layerScroll) layerScroll = ai;
    if (ai >= layerScroll + maxRows) layerScroll = ai - maxRows + 1;
    layerShown = S.layer;
  }
  layerScroll = clamp(layerScroll, 0, maxScroll);
  if (maxScroll) {
    const track = maxRows * RH - 4;
    el('rect', { x: width - 5, y: y + (layerScroll / all.length) * track, width: 3, height: (maxRows / all.length) * track, rx: 1.5, fill: 'var(--panel-text)', 'fill-opacity': 0.6 }, body);
  }
  for (const l of all.slice(layerScroll, layerScroll + maxRows)) {
    const active = l.id === S.layer;
    const row = el('g', { transform: `translate(${pad} ${y})`, color: active ? 'var(--ink-on)' : 'var(--row-text)' }, body);
    const bg = el('g', null, row);
    el('rect', { width: inner, height: RH - 4, rx: 7, fill: active ? 'url(#gradOn)' : 'var(--row)', stroke: 'var(--on-edge)', 'stroke-width': active ? 2 : 0 }, bg);
    const name = el('text', {
      x: 74, y: 22, 'font-size': 13, fill: 'currentColor', 'pointer-events': 'none',
      'font-weight': active ? 'bold' : 'normal', opacity: l.visible ? 1 : 0.45,
    }, bg);
    name.textContent = `Level ${levelOf(l.id)}`;
    let scroll0 = 0;
    ui(bg, {
      down() { scroll0 = layerScroll; },
      move(e, dx, dy, moved) {
        const to = clamp(scroll0 - Math.round(dy / RH), 0, maxScroll);
        if (moved && to !== layerScroll) { layerScroll = to; panels.layers.refresh(); }
      },
      tap() { S.layer = l.id; panels.layers.refresh(); },
    });
    const small = (x, name2, title, tap) => {
      const g = el('g', { transform: `translate(${x} 5)` }, row);
      el('title', null, g).textContent = title;
      el('rect', { x: -3, y: -5, width: 32, height: RH - 4, fill: 'transparent' }, g);
      g.appendChild(icon(name2, { width: 2 }));
      ui(g, { tap });
    };
    small(6, l.visible ? 'eye' : 'eyeoff', l.visible ? 'Hide level' : 'Show level', () => exec([{ k: 'lset', id: l.id, p: { visible: !l.visible } }]));
    small(40, l.locked ? 'lock' : 'unlock', l.locked ? 'Unlock level' : 'Lock level', () => exec([{ k: 'lset', id: l.id, p: { locked: !l.locked } }]));
    y += RH;
  }
  y += 4;
  const btns = [
    ['plus', 'New level (deepest)', () => {
      const id = uid();
      if (exec([{ k: 'ladd', l: { id, name: 'Level', visible: true, locked: false }, at: 0 }])) S.layer = id;
      else toast('Level limit reached');
      panels.layers.refresh();
    }],
    ['up', 'One level forward: the selection (with nothing selected, the whole active level) — PageUp', () => shiftLevel(false)],
    ['down', 'One level back: the selection (with nothing selected, the whole active level) — PageDown', () => shiftLevel(true)],
    ['into', 'Move selection to the active level', () => {
      const ops = selected().filter((o) => o.layer !== S.layer).map((o) => ({ k: 'set', id: o.id, p: { layer: S.layer, z: nextZ() } }));
      if (!ops.length) return toast('Select objects from another level, then tap the target level');
      if (activeLayerOK()) exec(ops);
    }],
    ['bin', 'Delete the active level and everything in it', () => {
      if (S.doc.layers.length <= 1) return toast('The drawing needs at least one level');
      exec([{ k: 'ldel', id: S.layer }]);
    }],
  ];
  const bw = (inner - 4 * 4) / 5;
  btns.forEach(([name, title, tap], j) => {
    const b = button({ icon: name, title, tap, w: bw, h: 34, small: true });
    b.g.setAttribute('transform', `translate(${pad + j * (bw + 4)} ${y})`);
    body.appendChild(b.g);
  });
  y += 34 + 6;

  // destaque: só o nível ativo fica vivo; os outros apagam e não respondem ao toque
  const hb = el('g', { transform: `translate(${pad} ${y})` }, body);
  el('title', null, hb).textContent = 'Highlight the active level: the others are dimmed and locked, on this screen only';
  el('rect', { width: inner, height: 32, rx: 7, fill: hl.on ? 'url(#gradOn)' : 'url(#gradOff)', 'fill-opacity': hl.on ? 1 : 0.88, stroke: 'var(--on-edge)', 'stroke-width': hl.on ? 2 : 0 }, hb);
  el('text', { x: inner / 2, y: 21, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle', fill: hl.on ? 'var(--ink-on)' : 'var(--ink)', 'pointer-events': 'none' }, hb)
    .textContent = hl.on ? `Level ${levelOf(S.layer)} highlighted` : 'Highlight this level';
  ui(hb, { tap() { hl.on = !hl.on; applyDim(); panels.layers.refresh(); } });
  y += 32;
  if (hl.on) {
    y += 20;
    const text = () => (hl.amount <= 0 ? 'Other levels: fully visible' : hl.amount >= 1 ? 'Other levels: hidden' : `Dim other levels ${Math.round(hl.amount * 100)}%`);
    const t = label(body, pad, y, text());
    const sd = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) return;
        hl.amount = Math.round(v * 20) / 20;
        t.textContent = text();
        queueDim();
        if (phase === 'end') store.set('dim', hl.amount);
      },
    });
    sd.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sd.render(hl.amount);
    body.appendChild(sd.g);
    y += 40;
  }
  return y + 8;
}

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

function updateChips() {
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
function toast(text) {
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
function openIsolated() {
  const objs = selected();
  if (!objs.length) return toast('Select an object or a group to open in another tab');
  if (objs.length > 1 && !(objs[0].group && objs.every((o) => o.group === objs[0].group))) {
    return toast('Select a single object or a single group (for several, group them first: Ctrl+G)');
  }
  const url = pageUrl({ room, focus: objs[0].id });
  net.flush();
  if (!window.open(url, '_blank')) location.href = url; // o navegador barrou a aba nova: abre nesta
}

// ---- baixar o desenho. Todos os formatos têm a mesma caixa (a do SVG): SVG, PDF e EPS são
// vetoriais; PNG e JPG são o próprio SVG pintado pelo navegador numa tela.

// na aba de isolamento sai só o que está aberto
const exportDoc = () => (focus ? { ...S.doc, objects: Object.fromEntries(Object.entries(S.doc.objects).filter(([, o]) => inFocus(o))) } : S.doc);

function saveFile(parts, type, ext, note = '') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type }));
  a.download = room + (focus ? '-object' : '') + '.' + ext;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${a.download} downloaded${note}`);
}

async function exportSVG() { await fontsReady(); const doc = exportDoc(); saveFile([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], 'image/svg+xml', 'svg'); }
async function exportPDF() { await fontsReady(); const doc = exportDoc(); saveFile([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], 'application/pdf', 'pdf'); }
async function exportEPS() { await fontsReady(); const doc = exportDoc(); saveFile([toEPS(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.pfa')) })], 'application/postscript', 'eps'); }
// TikZ: só a figura, para dar \input num documento; LaTeX: um .tex completo, que compila sozinho
// Com imagens: um .zip com o arquivo e as imagens (o includegraphics procura ao lado dele)
async function exportTikZ(standalone) {
  await fontsReady();
  const ext = standalone ? 'tex' : 'tikz', name = (room + (focus ? '-object' : '')).replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing', files = [];
  const text = toTikZ(exportDoc(), { title: room, standalone, files, imgBase: name });
  if (!files.length) return saveFile([text], 'text/plain', ext);
  saveFile([zipStore([{ name: `${name}.${ext}`, data: text }, ...files])], 'application/zip', 'zip', ` (${name}.${ext} + ${files.length} image${files.length === 1 ? '' : 's'})`);
}
// LaTeX + PSfrag: um .zip com o EPS (textos e fórmulas trocados por etiquetas) e o .tex que
// as substitui com \psfrag; os dois com o mesmo nome, simples, para o \includegraphics achar
async function exportPSfrag() {
  await fontsReady();
  const name = (room + (focus ? '-object' : '')).replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing';
  const doc = exportDoc();
  // fontes: só para os textos com degradê, padrão ou contorno, que continuam desenhados no EPS
  const { eps, tex } = toPSfrag(doc, { title: room, name, fonts: await loadFonts(fontFiles(doc, '.pfa')) });
  saveFile([zipStore([{ name: `${name}.tex`, data: tex }, { name: `${name}.eps`, data: eps }])], 'application/zip', 'zip', ` (${name}.tex + ${name}.eps, compile with latex + dvips)`);
}

// PNG ou JPG; scale = pontos por px do desenho. O fundo é o do desenho: a cor escolhida (que
// já vem no SVG), transparente se o fundo escolhido for transparente, ou branco, como o papel
// do editor, se nada foi escolhido. JPG não tem transparência: fica branco. A opção "fundo
// transparente" do menu tira qualquer fundo.
async function exportImage(kind, scale, transparent = false) {
  await fontsReady();
  let doc = exportDoc();
  if (transparent) doc = { ...doc, bg: 'none' };
  else if (docBg(doc) === 'none') transparent = true;
  const box = drawingBox(doc);
  // as telas de pintura dos navegadores têm limite de tamanho (o do iPad é o mais apertado)
  const k = Math.min(scale, 8192 / box.w, 8192 / box.h, Math.sqrt(16e6 / (box.w * box.h)));
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  const img = new Image();
  const fail = () => { URL.revokeObjectURL(url); toast('Could not create the image'); };
  // com imagens dentro do SVG, um respiro antes de pintar (o Safari pode ainda estar abrindo as imagens)
  img.onload = () => setTimeout(() => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    const g = c.getContext('2d');
    if (!transparent || kind === 'jpg') { g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    c.toBlob((b) => (b ? saveFile([b], b.type, kind, ` (${c.width} × ${c.height}${k < scale ? ', reduced to fit' : ''})`) : fail()), kind === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
  }, Object.keys(doc.images || {}).length ? 250 : 0);
  img.onerror = fail;
  img.src = url;
}

// ---- formato próprio (.zibzo): o documento como ele é, para abrir de novo aqui ou no
// zibzo de outra pessoa. É JSON: { format, version, room, saved, doc }. Os arquivos antigos
// (.mexendo, formato 'mexendo-drawing') continuam abrindo.
const FILE_FORMAT = 'zibzo-drawing';
const FILE_EXT = 'zibzo';
const OLD_EXT = 'mexendo';
const isDrawingFile = (raw) => !!raw && (raw.format === FILE_FORMAT || raw.format === 'mexendo-drawing');

function exportNative() {
  // (cleanDoc: só as imagens que os objetos usam)
  saveFile([JSON.stringify({ format: FILE_FORMAT, version: 1, room, saved: new Date().toISOString(), doc: cleanDoc(exportDoc()) })], 'application/json', FILE_EXT);
}

// Abrir um arquivo ACRESCENTA o desenho dele a este (numa sala vazia, dá o desenho do arquivo).
// Tudo ganha identificadores novos, então abrir o mesmo arquivo duas vezes dá duas cópias. O
// nível N do arquivo vai para o nível N daqui; os níveis que faltarem são criados no fundo.
// Também aceita o .json que o servidor entrega em /api/room/<sala>.json.
function importDrawing(text) {
  if (focus) return toast('Go back to the whole drawing to open a file');
  let raw;
  try { raw = JSON.parse(text); } catch { raw = null; }
  const src = isDrawingFile(raw) ? raw.doc : raw;
  if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects || typeof src.objects !== 'object') return toast('This is not a zibzo drawing file');
  const doc = cleanDoc(src); // a mesma conferência que o servidor faz: o que não for válido fica de fora
  const by = sortedObjects(doc, true), total = Object.keys(doc.objects).length;
  if (!total) return toast('The file has no objects');
  if (Object.keys(S.doc.objects).length + total > MAX_OBJECTS) return toast('Too many objects: the file does not fit in this drawing');
  const wasEmpty = !Object.keys(S.doc.objects).length;
  const ops = [], here = S.doc.layers.map((l) => l.id), shift = here.length - doc.layers.length, target = [];
  doc.layers.forEach((l, i) => { target[i] = i + shift >= 0 ? here[i + shift] : uid(); });
  // os níveis novos entram um a um no fundo; começando pelo mais raso deles, o mais fundo termina embaixo
  for (let i = Math.min(doc.layers.length, -shift) - 1; i >= 0; i--) {
    ops.push({ k: 'ladd', l: { id: target[i], name: doc.layers[i].name, visible: doc.layers[i].visible, locked: doc.layers[i].locked }, at: 0 });
  }
  const groups = new Map(), ids = [], newId = new Map();
  for (const id in doc.objects) newId.set(id, uid());
  doc.layers.forEach((l, i) => {
    for (const o of by.get(l.id)) {
      const c = clone(o);
      c.id = newId.get(o.id); c.layer = target[i];
      if (c.cmp) c.cmp = newId.get(c.cmp) || ''; c.z = nextZ(); // na ordem em que eram pintados, por cima do que já existe no nível
      if (c.group) { if (!groups.has(c.group)) groups.set(c.group, uid()); c.group = groups.get(c.group); }
      ids.push(c.id);
      ops.push({ k: 'add', o: c });
    }
  });
  // as imagens do arquivo (antes dos objetos que as usam), as que este desenho ainda não tem
  const imgs = Object.entries(doc.images || {}).filter(([id]) => !imageOf(S.doc, id));
  for (const [id, im] of imgs) seenImages.set(id, im);
  ops.unshift(...imgs.map(([id, im]) => ({ k: 'img', id, im })));
  // num desenho vazio, o fundo escolhido no arquivo vem junto
  if (wasEmpty && docBg(doc) && docBg(doc) !== docBg(S.doc)) ops.unshift({ k: 'dset', p: { bg: docBg(doc) } });
  // em pedaços, para nenhuma mensagem ao servidor passar do limite (cada pedaço é um passo do desfazer)
  let part = [], size = 0;
  const flush = () => { if (part.length) exec(part); part = []; size = 0; };
  for (const op of ops) {
    const n = JSON.stringify(op).length;
    if (size + n > 400000) flush();
    part.push(op); size += n;
  }
  flush();
  const got = ids.filter((id) => S.doc.objects[id]);
  setTool('select');
  select(got.filter((id) => usable(layerOf(S.doc.objects[id].layer)) && inFocus(S.doc.objects[id])));
  if (wasEmpty) fitView();
  toast(got.length === total ? `${got.length} object${got.length === 1 ? '' : 's'} added from the file` : `${got.length} of ${total} objects added from the file`);
}

filepick.onchange = () => {
  const file = filepick.files && filepick.files[0];
  if (file) file.text().then(importDrawing, () => toast('Could not read the file'));
  filepick.value = ''; // para o mesmo arquivo poder ser aberto de novo
};

// ---- Open (o botão "import"): um arquivo no lugar deste desenho (que continua guardado), numa
// aba nova, ou acrescentado a este; e os desenhos deste aparelho ou da nuvem
const openpick = Object.assign(document.createElement('input'), { id: 'openpick', type: 'file', accept: '.zibzo,.mexendo,.json,application/json' });
openpick.style.display = 'none';
document.body.appendChild(openpick);
let openWhere = 'here';
const openSpot = () => { const r = actionButtons.import.g.getBoundingClientRect(); return [r.left, r.bottom + 8]; };
function openMenu() {
  const pick = (where) => () => { openWhere = where; openpick.value = ''; openpick.click(); };
  const items = [
    ['Open a file, closing this drawing', pick('here')],
    ['Open a file in a new tab', pick('tab')],
    ['Add a file into this drawing', () => { filepick.value = ''; filepick.click(); }],
  ];
  if (LOCAL) items.push(['Drawings on this device…', openLibrary]);
  if (ghReady()) items.push([`Saved on ${cloudName()}…  (new tab)`, ghList]);
  openPopup(...openSpot(), items, 300);
}
// com servidor: uma sala vazia com o nome do arquivo (nome, nome-2, nome-3...)
async function freeRoom(base) {
  for (let i = 1; i < 40; i++) {
    const name = i === 1 ? base : `${base.slice(0, 60)}-${i}`;
    if (name === room) continue;
    try {
      const r = await fetch(`api/room/${name}.json`, { cache: 'no-store' });
      const d = r.ok ? await r.json() : null;
      if (!d || !Object.keys(d.objects || {}).length) return name;
    } catch { return name; }
  }
  return roomName(`${base.slice(0, 50)}-${Date.now().toString(36)}`);
}
openpick.onchange = async () => {
  const file = openpick.files && openpick.files[0], where = openWhere;
  openpick.value = '';
  if (!file) return;
  let text = '', raw = null;
  try { text = await file.text(); raw = JSON.parse(text); } catch { raw = null; }
  const src = isDrawingFile(raw) ? raw.doc : raw;
  if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects || typeof src.objects !== 'object') return toast(`${file.name} is not a zibzo drawing file`);
  const base = file.name.replace(/\.(zibzo|mexendo|json)$/i, '');
  const title = (isDrawingFile(raw) && raw.title) || base;
  try {
    let target, big = false;
    // sem servidor: vira um desenho da biblioteca; com servidor: a sala nova pega o arquivo ao abrir (como no ghOpen)
    if (LOCAL) target = await createDrawing(roomName(base), title, cleanDoc(src));
    else {
      target = await freeRoom(roomName(base));
      const pend = { text, path: null };
      store.set('pending.' + target, pend);
      if (!store.get('pending.' + target, null)) { if (!handOver(target, pend)) throw new Error('The drawing is too large to hand over to another page'); big = true; }
    }
    const url = pageUrl(big ? { room: target, handoff: 1 } : { room: target });
    net.flush();
    // a entrega por mensagem precisa desta página viva: um desenho grande abre numa aba nova
    if (where === 'here' && !big) { location.href = url; return; }
    if (window.open(url, '_blank')) return toast(`"${title}" opened in a new tab`);
    // o navegador barrou a aba nova (passou tempo desde o toque): mais um toque abre
    openPopup(...openSpot(), [[`Open "${title.slice(0, 24)}" in a new tab`, () => { if (!window.open(url, '_blank')) location.href = url; }]], 300);
  } catch (e) { toast(e && e.message ? e.message : String(e)); }
};
// também dá para arrastar o arquivo para cima do desenho
window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
  if (!files.length) return;
  e.preventDefault();
  // imagens (PNG, JPG, PDF...) entram onde foram soltas; um desenho (.zibzo) é acrescentado
  const imgs = files.filter(isImageFile);
  if (imgs.length) return insertImages(imgs, toWorld(e.clientX, e.clientY));
  files[0].text().then(importDrawing, () => toast('Could not read the file'));
});

// ---- imagens: colar (Ctrl+V), arrastar arquivos para o desenho ou o botão Image
const imagepick = Object.assign(document.createElement('input'), { id: 'imagepick', type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/gif,image/webp,application/pdf,image/svg+xml,.png,.jpg,.jpeg,.pdf,.svg' });
imagepick.style.display = 'none';
document.body.appendChild(imagepick);
imagepick.onchange = () => {
  const files = [...(imagepick.files || [])];
  imagepick.value = '';
  if (files.length) insertImages(files, null);
};

// Cada arquivo vira uma imagem do desenho e um objeto. `at`: o centro (em coordenadas do desenho);
// null = o meio da tela. Do tamanho natural, mas cabendo em ~60% da tela; com o cadeado das
// proporções fechado (esticar não deforma; dá para abrir no cadeado da moldura).
let imageBusy = 0;
async function insertImages(files, at) {
  if (!activeLayerOK()) return;
  if (focus?.shape) return toast('Images cannot join a combined shape');
  const made = [];
  let step = 0;
  imageBusy++;
  try {
    for (const f of files) {
      toast(`Reading ${f.name || 'the image'}…`);
      let r;
      try { r = await readImage(f); } catch (e) { toast(`Could not read ${f.name || 'the image'}: ${e && e.message ? e.message : e}`); continue; }
      const id = imageId(r.d), im = { d: r.d, w: r.w, h: r.h };
      seenImages.set(id, im);
      const k = Math.min(1, (0.6 * window.innerWidth) / S.view.k / r.dw, (0.6 * window.innerHeight) / S.view.k / r.dh);
      const w = r2(r.dw * k), h = r2(r.dh * k), c = at || toWorld(window.innerWidth / 2, window.innerHeight / 2);
      const o = {
        id: uid(), type: 'image', ...newProps(), img: id, x: r2(c.x - w / 2 + step), y: r2(c.y - h / 2 + step), w, h, slock: true,
        stroke: 'none', fill: 'none', sw: S.style.sw, dash: 'solid', op: 1,
      };
      step += 20 / S.view.k;
      if (!addNew([o], imageOf(S.doc, id) ? [] : [{ k: 'img', id, im }])) { toast('Could not add the image (too large for this drawing?)'); continue; }
      made.push(o.id);
      if (r.pages > 1) toast(`PDF with ${r.pages} pages: only the first page was added`);
    }
  } finally { imageBusy--; }
  if (made.length) {
    setTool('select');
    select(made.filter((id) => S.doc.objects[id]));
    toast(made.length === 1 ? 'Image added: drag the corners to resize (the padlock on the frame keeps the proportions)' : `${made.length} images added`);
  }
}

// ---- copiar e colar com outros programas (a área de transferência do sistema)
// Copiar (Ctrl+C, ou o menu do botão direito) põe na área de transferência, de uma vez:
//   - os objetos no formato do zibzo (JSON, num comentário do text/html): colando em outro
//     desenho, outra aba ou outro computador, eles voltam editáveis, com as imagens;
//   - uma imagem PNG da seleção (2×, fundo transparente), para colar em qualquer programa;
//   - o SVG da seleção, onde o navegador deixa (Chrome, Edge);
//   - como texto: os textos selecionados, ou "zibzo: N objetos".
// PDF na área de transferência nenhum navegador deixa pôr: o menu tem "Save selection as PDF".
// Colar: objetos do zibzo > imagens (PNG, JPG, PDF, SVG: viram uma imagem) > SVG em texto >
// texto (vira um objeto de texto). Sem nada disso, Ctrl+V cola o que foi copiado aqui.
const CLIP_TAG = 'zibzo-clip';
const b64utf8 = (s) => { const u = new TextEncoder().encode(s); let b = ''; for (let i = 0; i < u.length; i += 0x8000) b += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(b); };
const utf8b64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
const readDataURL = (blob) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(blob); });

// a seleção e as formas guardadas nas combinadas que estão nela
function selectionObjects() {
  const out = [], seen = new Set();
  const add = (o) => { if (seen.has(o.id)) return; seen.add(o.id); out.push(o); for (const m of membersOf(S.doc, o.id)) add(m); };
  selected().forEach(add);
  return out;
}
const selectionDoc = (objs) => ({ ...S.doc, bg: 'none', objects: Object.fromEntries(objs.map((o) => [o.id, o])) });

// o SVG pintado numa tela -> PNG (Blob)
async function selectionPNG(doc, scale = 2) {
  await fontsReady();
  const box = drawingBox(doc);
  const k = Math.min(scale, 4096 / box.w, 4096 / box.h, Math.sqrt(8e6 / (box.w * box.h)));
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (Object.values(doc.objects).some((o) => o.type === 'image')) await new Promise((r) => setTimeout(r, 250)); // o Safari ainda abrindo as imagens
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('could not create the image'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

// e: o evento 'copy' (Ctrl+C) ou null (recortar pelo teclado). Devolve false sem seleção.
function copyToClipboard(e) {
  const objs = selectionObjects();
  if (!objs.length) return false;
  S.ui.clipboard = selected().map(clone);
  const images = {};
  for (const o of objs) if (o.type === 'image' && imageOf(S.doc, o.img)) images[o.img] = imageOf(S.doc, o.img);
  const json = JSON.stringify({ format: CLIP_TAG, version: 1, room, objects: objs.map(clone), images });
  const doc = selectionDoc(objs), box = drawingBox(doc);
  const texts = objs.filter((o) => o.type === 'text' && !o.cmp).sort((a, b) => a.y - b.y || a.x - b.x).map((o) => o.text).join('\n');
  const label = texts || `zibzo: ${S.sel.size} object${S.sel.size === 1 ? '' : 's'}`;
  const html = (png) => `<meta charset="utf-8"><!--${CLIP_TAG}:${b64utf8(json)}-->` + (png ? `<img src="${png}" width="${Math.round(box.w)}" height="${Math.round(box.h)}" alt="zibzo drawing">` : '');
  // já no evento (todo navegador): o texto e os objetos; a imagem vem logo depois, se der
  if (e && e.clipboardData) {
    e.clipboardData.setData('text/plain', label);
    e.clipboardData.setData('text/html', html(''));
    e.preventDefault();
  }
  if (!navigator.clipboard?.write || !window.ClipboardItem) return true;
  const png = selectionPNG(doc);
  const parts = {
    'text/plain': new Blob([label], { type: 'text/plain' }),
    'text/html': png.then(readDataURL, () => '').then((d) => new Blob([html(d)], { type: 'text/html' })),
    'image/png': png,
  };
  if (ClipboardItem.supports?.('image/svg+xml')) parts['image/svg+xml'] = fontsReady().then(() => embeddedFontCSS(doc)).then((fontCSS) => new Blob([toSVG(doc, { fontCSS })], { type: 'image/svg+xml' }));
  let item;
  try { item = new ClipboardItem(parts); } catch { return true; }
  navigator.clipboard.write([item]).catch(() => {
    // sem a imagem (o navegador recusou): pelo menos o texto e os objetos
    if (e) return;
    navigator.clipboard.write([new ClipboardItem({ 'text/plain': parts['text/plain'], 'text/html': new Blob([html('')], { type: 'text/html' }) })]).catch(() => toast('The browser did not allow copying to the clipboard'));
  });
  return true;
}
function copySelection() {
  if (!S.sel.size) return;
  // pelo evento 'copy' (funciona em todo navegador, dentro do toque)
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  if (!ok) copyToClipboard(null);
  toast(S.sel.size === 1 ? 'Copied: paste here, in another drawing or in another program' : `${S.sel.size} objects copied`);
}
function cutSelection() {
  if (!S.sel.size || !copyToClipboard(null)) return;
  deleteSelection();
}

// o que veio da área de transferência: { html, text, svg, files }; at = onde (null = meio da tela)
function clipPayload(html) {
  const m = html && new RegExp(`<!--${CLIP_TAG}:([A-Za-z0-9+/=]+)-->`).exec(html);
  if (!m) return null;
  try { const d = JSON.parse(utf8b64(m[1])); return d && d.format === CLIP_TAG && Array.isArray(d.objects) ? d : null; } catch { return null; }
}
const looksSvg = (t) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(t || '');
function pasteZibzo(d, at) {
  if (!activeLayerOK()) return;
  for (const [id, im] of Object.entries(d.images || {})) if (im && typeof im.d === 'string' && !seenImages.has(id)) seenImages.set(id, { d: im.d, w: im.w, h: im.h });
  const pool = { objects: {} };
  for (const o of d.objects) if (o && typeof o.id === 'string' && !Object.hasOwn(pool.objects, o.id)) pool.objects[o.id] = o;
  const tops = Object.values(pool.objects).filter((o) => !o.cmp || !pool.objects[o.cmp]);
  if (!tops.length) return;
  let dx = 20 / S.view.k, dy = 20 / S.view.k;
  // de outro desenho (ou no menu, num ponto): o centro das cópias vai para o meio da tela / o ponto
  if (at || d.room !== room) {
    const b = drawingBox({ ...S.doc, objects: Object.fromEntries(tops.map((o) => [o.id, o])) }, 0);
    const c = at || toWorld(window.innerWidth / 2, window.innerHeight / 2);
    dx = r2(c.x - (b.x + b.w / 2));
    dy = r2(c.y - (b.y + b.h / 2));
  }
  addCopies(tops, dx, dy, pool);
}
function pasteText(text, at) {
  if (!activeLayerOK()) return;
  if (focus?.shape) return toast('Text cannot join a combined shape');
  const t = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, 5000);
  if (!t.trim()) return;
  const c = at || toWorld(window.innerWidth / 2, window.innerHeight / 2);
  const n = { id: uid(), type: 'text', ...newProps(), x: r2(c.x), y: r2(c.y), size: S.text.size, text: t, ...styleFor('text'), ...textStyleNew() };
  if (addNew([n])) { setTool('select'); select([n.id], false); toast('Text pasted: double-click it to edit'); }
}
function pasteFrom(src, at) {
  const d = clipPayload(src.html);
  if (d) return pasteZibzo(d, at);
  if (src.files.length) return insertImages(src.files, at);
  const svgText = src.svg || (looksSvg(src.text) ? src.text : '');
  if (svgText) return insertImages([new File([svgText], 'pasted.svg', { type: 'image/svg+xml' })], at);
  if (src.text && src.text.trim()) return pasteText(src.text, at);
  if (S.ui.clipboard.length) return addCopies(S.ui.clipboard, 20 / S.view.k, 20 / S.view.k);
  toast('Nothing to paste');
}
// Colar pelo menu: o navegador pede licença para ler a área de transferência (no Safari, um
// botão "Colar"). Recusou ou não sabe: cola o que foi copiado aqui.
async function pasteMenu(at) {
  const src = { html: '', text: '', svg: '', files: [] };
  try {
    if (!navigator.clipboard?.read) throw new Error('no read');
    for (const it of await navigator.clipboard.read()) {
      for (const type of it.types) {
        const get = () => it.getType(type);
        if (type === 'text/html') src.html ||= await (await get()).text();
        else if (type === 'text/plain') src.text ||= await (await get()).text();
        else if (type === 'image/svg+xml') src.svg ||= await (await get()).text();
        else if (/^image\/|^application\/pdf$/.test(type)) {
          const b = await get(), f = new File([b], 'pasted.' + (type.split('/')[1] || 'png'), { type });
          if (isImageFile(f)) src.files.push(f);
        }
      }
    }
  } catch {
    if (S.ui.clipboard.length) return addCopies(S.ui.clipboard, 20 / S.view.k, 20 / S.view.k);
    return toast('The browser did not allow reading the clipboard: use Ctrl+V (⌘V)');
  }
  // o PNG que acompanha os nossos objetos não entra como imagem
  if (clipPayload(src.html)) src.files = [];
  pasteFrom(src, at);
}

// (S.ui.internalPaste: ver o estado, lá em cima)
document.addEventListener('paste', (e) => {
  if (S.ui.editing || document.querySelector('dialog[open]')) return;
  const t = document.activeElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const cd = e.clipboardData;
  if (!cd) return;
  const html = cd.getData('text/html'), text = cd.getData('text/plain');
  const files = clipPayload(html) ? [] : [...(cd.files || [])].filter(isImageFile);
  if (!files.length && cd.items) for (const it of cd.items) if (it.kind === 'file') { const f = it.getAsFile(); if (f && isImageFile(f)) files.push(f); }
  const svgItem = cd.items && [...cd.items].find((it) => it.kind === 'string' && it.type === 'image/svg+xml');
  if (!clipPayload(html) && !files.length && !svgItem && !(text && text.trim())) return; // nada: o Ctrl+V cola a cópia interna
  e.preventDefault();
  clearTimeout(S.ui.internalPaste); // o que veio de fora ganha da cópia interna
  S.ui.internalPaste = 0;
  const src = { html, text, svg: cd.getData('image/svg+xml'), files };
  if (svgItem && !src.svg && !files.length && !clipPayload(html)) svgItem.getAsString((s) => pasteFrom({ ...src, svg: s }, null));
  else pasteFrom(src, null);
});
document.addEventListener('copy', (e) => {
  if (S.ui.editing || document.querySelector('dialog[open]') || !S.sel.size) return;
  const t = document.activeElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  copyToClipboard(e);
});

// a seleção num PDF (o PDF na área de transferência os navegadores não deixam)
async function exportSelectionPDF() {
  const objs = selectionObjects();
  if (!objs.length) return;
  await fontsReady();
  const doc = selectionDoc(objs);
  saveFile([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], 'application/pdf', 'pdf');
}

// Arrastar a seleção como PDF para outro programa (Pages, Keynote, Word, Finder, área de trabalho),
// como no LaTeXiT. O PDF é feito antes (o arrasto não espera nada) e aparece numa etiqueta que se
// arrasta para fora do navegador: o Chrome e o Edge entregam um arquivo .pdf (DownloadURL). No
// Safari e no Firefox isso não existe: tocar na etiqueta baixa o PDF.
let dragChip = null;
function closeDragChip() {
  if (!dragChip) return;
  const { div, url } = dragChip;
  dragChip = null;
  div.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// whole: o desenho inteiro (como Download → PDF, com o fundo); senão só a seleção
async function dragOutPDF(x, y, whole = false) {
  const objs = whole ? null : selectionObjects();
  if (whole ? !Object.values(exportDoc().objects).some((o) => !o.cmp) : !objs.length) return toast('The drawing is empty');
  closeDragChip();
  await fontsReady();
  const doc = whole ? exportDoc() : selectionDoc(objs);
  const blob = new Blob([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], { type: 'application/pdf' });
  const name = ((room || 'drawing').replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing') + (whole ? (focus ? '-object' : '') : '-selection') + '.pdf';
  const url = URL.createObjectURL(blob), drag = await dragFileURL(blob);
  const div = document.createElement('div');
  div.style.cssText = `position:fixed;z-index:50;left:${clamp(x, 8, window.innerWidth - 300)}px;top:${clamp(y, 8, window.innerHeight - 80)}px;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:var(--popup);color:var(--popup-text);font:14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3);user-select:none;-webkit-user-select:none`;
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.draggable = true;
  a.title = 'Drag this to Pages, Keynote, Word, the Finder or the desktop; click to download';
  a.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;cursor:grab';
  a.innerHTML = '<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true"><path d="M2 1h12l6 6v18H2z" fill="#fff"/><path d="M14 1v6h6" fill="none" stroke="#0667C2" stroke-width="1.5"/><text x="11" y="20" font-size="7" font-weight="bold" text-anchor="middle" fill="#c00" font-family="sans-serif">PDF</text></svg>';
  a.appendChild(document.createTextNode(name));
  a.addEventListener('dragstart', (e) => {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `application/pdf:${name}:${drag || url}`);
  });
  a.addEventListener('dragend', (e) => { if (e.dataTransfer && e.dataTransfer.dropEffect !== 'none') toast('PDF handed over'); });
  a.addEventListener('click', () => setTimeout(closeDragChip, 500));
  const hint = document.createElement('span');
  hint.textContent = 'drag out';
  hint.style.opacity = '0.75';
  const x0 = document.createElement('button');
  x0.textContent = '×';
  x0.title = 'Close';
  x0.style.cssText = 'border:0;background:none;color:inherit;font-size:20px;cursor:pointer;padding:0 4px';
  x0.onclick = closeDragChip;
  div.append(a, hint, x0);
  document.body.appendChild(div);
  dragChip = { div, url };
  toast('Drag the PDF label to another program (Chrome/Edge); in Safari or Firefox, click it to download');
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDragChip(); });
svg.addEventListener('pointerdown', closeDragChip);

// ---- menu do botão direito (no tablet: segurar o dedo parado no desenho)
function contextMenu(x, y) {
  const id = objectAt(document.elementFromPoint(x, y));
  const o = id && S.doc.objects[id];
  if (o && !S.sel.has(id) && (pickable(o) || (o.lock && inFocus(o))) && usable(layerOf(o.layer))) select([id]);
  const at = toWorld(x, y), objs = selected(), n = objs.length;
  const items = [];
  if (n) items.push(['Cut  (Ctrl+X)', cutSelection], ['Copy  (Ctrl+C)', copySelection]);
  items.push(['Paste  (Ctrl+V)', () => pasteMenu(at)]);
  if (Object.values(S.doc.objects).length) items.push(!canDragOut() ? ['Save whole drawing as PDF', exportPDF] : ['Drag whole drawing as PDF…', () => dragOutPDF(x, y, true)]);
  if (n) {
    items.push(['Duplicate  (Ctrl+D)', duplicate], ['Delete', deleteSelection], ['Bring to front', () => reorder(true)], ['Send to back', () => reorder(false)]);
    if (objs[0].group && objs.every((q) => q.group === objs[0].group)) items.push(['Ungroup  (Ctrl+Shift+G)', ungroupSelection]);
    else if (n > 1) items.push(['Group  (Ctrl+G)', groupSelection]);
    items.push([objs.every((q) => q.lock) ? 'Unlock' : 'Lock  (Ctrl+Shift+L)', lockSelection]);
    if (o || n === 1) items.push(['Copy style', () => copyStyleFrom(o && S.sel.has(o.id) ? o : objs[0])]);
    items.push(['Copy object (make a button)', () => copyObjectFrom([...S.sel])]);
    if (canDragOut()) items.push(['Drag selection as PDF…', () => dragOutPDF(x, y)]);
    items.push(['Save selection as PDF', exportSelectionPDF]);
  }
  openPopup(x + 4, y + 4, items, 250);
}
let lastTouch = 0, longPress = null;
// o menu só sobre o desenho: nas paletas, aletas e painéis, nada. O alvo do evento não serve (a
// paleta captura o ponteiro e o evento chega como se fosse do svg): vale o que está debaixo do ponto.
const overUI = (t) => !t || !svg.contains(t) || !!findUI(t) || G.menu.contains(t) || G.top.contains(t);
function onCanvas(x, y) {
  if (Date.now() - uiDownAt < 1500) return false; // o botão foi apertado numa paleta (ela pode ter se redesenhado)
  return !overUI(document.elementFromPoint(x, y));
}
// onde o botão (direito) desceu, antes de a paleta capturar o ponteiro
let uiDownAt = 0;
window.addEventListener('pointerdown', (e) => { uiDownAt = overUI(e.target) || overUI(document.elementFromPoint(e.clientX, e.clientY)) ? Date.now() : 0; }, true);
svg.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (Date.now() - lastTouch < 900 || !onCanvas(e.clientX, e.clientY)) return; // o dedo: ver abaixo
  if (S.ui.editing) return;
  contextMenu(e.clientX, e.clientY);
});
// segurar o dedo parado (sem mexer) no desenho, com a seta de selecionar ou o dedo movendo a tela
window.addEventListener('pointerdown', (e) => {
  if (longPress) { clearTimeout(longPress.timer); longPress = null; }
  if (e.pointerType !== 'touch') return;
  lastTouch = Date.now();
  if (!svg.contains(e.target) || !onCanvas(e.clientX, e.clientY) || S.ui.popup || S.ui.editing) return;
  if (S.tool !== 'select' && S.fingerDraws) return;
  const lp = { id: e.pointerId, x: e.clientX, y: e.clientY };
  lp.timer = setTimeout(() => {
    if (longPress !== lp || S.ui.pinch) return;
    longPress = null;
    if (S.ui.action && S.ui.actionPointer === lp.id) cancelAction();
    contextMenu(lp.x, lp.y);
  }, 600);
  longPress = lp;
}, true);
window.addEventListener('pointermove', (e) => {
  if (longPress && e.pointerId === longPress.id && Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > 10) { clearTimeout(longPress.timer); longPress = null; }
}, true);
for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => {
  if (e.pointerType === 'touch') lastTouch = Date.now();
  if (longPress && e.pointerId === longPress.id) { clearTimeout(longPress.timer); longPress = null; }
}, true);

// ---- GitHub: as figuras num repositório da pessoa, um commit por gravação (ver github.js)
// Ajustes guardados só neste navegador: repositório, pasta, ramo, token, e as duas opções.
const gh = {
  cfg: { repo: '', dir: 'figures', branch: '', token: '', svg: true, auto: false, every: 5, ...store.get('github', null) },
  shas: store.get('ghsha', null) || {}, // o último estado de cada arquivo que este navegador viu ou gravou
  lastText: null, // o desenho como estava na última gravação (para saber se mudou)
  savedRev: -1, // S.rev do desenho que está no GitHub (-1: ainda não se sabe)
  known: false, // já se conferiu com o GitHub nesta sessão?
  busy: false, lastTry: Date.now(), warned: '', dot: null, dotState: '',
};
// ---- Dropbox: a outra nuvem (ver dropbox.js). O botão, a bolinha, o menu e a gravação são os
// mesmos; só muda com quem se fala. `cloudKind` diz qual das duas está em uso neste navegador.
const dbx = { cfg: { appKey: DROPBOX_APP_KEY, dir: '', refresh: '', access: '', expires: 0, account: '', who: '', svg: true, auto: false, every: 5, ...store.get('dropbox', null) } };
if (!dbx.cfg.appKey) dbx.cfg.appKey = DROPBOX_APP_KEY;
const dbxStore = () => store.set('dropbox', dbx.cfg);
let cloudKind = store.get('cloud', 'github') === 'dropbox' ? 'dropbox' : 'github';
const isDbx = () => cloudKind === 'dropbox';
const cloudCfg = () => (isDbx() ? dbx.cfg : gh.cfg);
const cloudName = () => (isDbx() ? 'Dropbox' : 'GitHub');
const cloudApi = () => (isDbx() ? dropbox(dbx.cfg, dbxStore) : github(gh.cfg));
const ghReady = () => (isDbx() ? !!(dbx.cfg.appKey && dbx.cfg.refresh) : !!(gh.cfg.repo && gh.cfg.token));
const ghPath = (ext, name = room) => (cloudCfg().dir ? cloudCfg().dir + '/' : '') + name + '.' + ext;
const ghKey = (path) => (isDbx() ? `dropbox:${dbx.cfg.account}/${path}` : `${gh.cfg.repo}@${gh.cfg.branch}/${path}`);
// Lido e gravado sempre no armazenamento (não só na memória): outra aba do mesmo navegador
// pode ter gravado nesse meio tempo, e a aba que assume a gravação automática precisa saber.
const ghRemember = (path, sha) => { gh.shas = { ...store.get('ghsha', null), [ghKey(path)]: sha }; store.set('ghsha', gh.shas); };
const ghKnownSha = (path) => (store.get('ghsha', null) || {})[ghKey(path)];

// ---- Uma aba só grava sozinha. Com a mesma figura aberta em várias abas deste navegador, a
// gravação automática (GitHub ou Dropbox) fica com uma delas: a que tem o "turno", um registro
// no localStorage {id da aba, quando} renovado a cada volta do relógio. Se a aba fecha, ela larga
// o turno; se morre sem largar, o turno vence em 90 s (abas escondidas só andam ~1 vez por minuto)
// e outra aba assume. Não usa navigator.locks: ele não existe em http na rede local (o tablet).
const TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
const LEAD_TTL = 90000;
const leads = {}; // nome do turno ('cloud') -> chave que esta aba tem agora
function tabLetGo(name) {
  const k = leads[name];
  if (!k) return;
  try { if (store.get(k, null)?.id === TAB_ID) localStorage.removeItem('mexendo.' + k); } catch { /* sem armazenamento */ }
  leads[name] = '';
}
// `active`: esta aba quer gravar sozinha agora? Devolve se ela tem o turno de `key`.
function tabLead(name, key, active) {
  if (!active) { tabLetGo(name); return false; }
  if (leads[name] && leads[name] !== key) tabLetGo(name); // mudou de figura ou de nuvem
  const now = Date.now(), cur = store.get(key, null);
  if (cur && cur.id !== TAB_ID && now - cur.t < LEAD_TTL) return false; // outra aba viva tem o turno
  store.set(key, { id: TAB_ID, t: now });
  if (store.get(key, null)?.id !== TAB_ID) return false; // outra aba pegou no mesmo instante
  leads[name] = key;
  return true;
}
addEventListener('pagehide', () => { for (const name in leads) tabLetGo(name); });
const ghLeadKey = () => (isDbx() ? 'dblead:' : 'ghlead:') + ghKey(ghPath(FILE_EXT));
const ghLead = () => tabLead('cloud', ghLeadKey(), !!(cloudCfg().auto && ghReady() && !focus));

// Avisa as outras abas que esta figura está gravada na nuvem assim (o hash do desenho), para a
// bolinha delas ficar verde e o relógio delas recomeçar a contar.
function ghHash(text) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36) + ':' + text.length; }
function ghTellTabs(path, docText) { store.set('ghsaved', { key: ghKey(path), h: ghHash(docText), t: Date.now(), tab: TAB_ID }); }
addEventListener('storage', (e) => {
  if (!e.newValue) return;
  let v;
  try { v = JSON.parse(e.newValue); } catch { return; }
  if (e.key === 'mexendo.github' || e.key === 'mexendo.dropbox' || e.key === 'mexendo.cloud') {
    // ajustes mudados em outra aba (ligar/desligar a gravação automática, trocar de nuvem, chave renovada)
    if (e.key === 'mexendo.github') gh.cfg = { ...gh.cfg, ...v };
    else if (e.key === 'mexendo.dropbox') dbx.cfg = { ...dbx.cfg, ...v };
    else {
      const kind = v === 'dropbox' ? 'dropbox' : 'github';
      if (kind === cloudKind) return;
      cloudKind = kind;
      Object.assign(gh, { lastText: null, savedRev: -1, known: false, warned: '', lastTry: Date.now() });
      ghCheck();
    }
    actionButtons.github?.setActive(ghReady() && cloudCfg().auto);
    gh.dotState = '?';
    ghDot();
  } else if (e.key === 'mexendo.ghsaved') {
    if (!v || v.tab === TAB_ID || !ghReady() || focus || v.key !== ghKey(ghPath(FILE_EXT))) return;
    gh.lastTry = Math.max(gh.lastTry, v.t || 0);
    if (gh.busy) return;
    const docText = canonical(S.doc);
    if (ghHash(docText) === v.h) { gh.lastText = docText; ghSaved(S.rev); }
  }
});
// A bolinha no canto do botão da nuvem diz como a figura está em relação ao GitHub:
//   verde = gravada lá;  vermelha = há mudanças que ainda não foram gravadas;
//   laranja = gravando agora;  cinza = ainda não conferiu.  Sem ajustes, não aparece.
const GH_DOT = {
  saved: ['#2f9e44', 'Saved to %'],
  dirty: ['#e03131', 'Changes not saved to % yet'],
  busy: ['#f08c00', 'Saving to %…'],
  unknown: ['#868e96', 'Not checked against % yet'],
};
function ghDot(flash = false) {
  const b = actionButtons.github;
  if (!b) return;
  const state = !ghReady() || focus ? '' : gh.busy ? 'busy' : !gh.known ? 'unknown' : S.rev === gh.savedRev ? 'saved' : 'dirty';
  if (state === gh.dotState && !flash) return; // chamada a cada mudança do desenho: só mexe na tela quando o estado muda
  gh.dotState = state;
  if (!gh.dot) {
    gh.dot = el('g', { transform: 'translate(41 9)', 'pointer-events': 'none' }, b.g);
    gh.dotTip = el('title', null, gh.dot);
    gh.dotCircle = el('circle', { r: 6.5, stroke: 'white', 'stroke-width': 2 }, gh.dot);
  }
  gh.dot.setAttribute('display', state ? 'inline' : 'none');
  gh.dot.setAttribute('data-state', state);
  if (!state) return;
  gh.dotCircle.setAttribute('fill', GH_DOT[state][0]);
  gh.dotTip.textContent = GH_DOT[state][1].replace('%', cloudName());
  if (flash) { // acabou de gravar: a bolinha cresce por um instante
    gh.dotCircle.setAttribute('r', 10);
    setTimeout(() => gh.dotCircle.setAttribute('r', 6.5), 700);
  }
}
// marca que o desenho de número `rev` é o que está no GitHub
function ghSaved(rev, flash = false) { gh.savedRev = rev; gh.known = true; ghDot(flash); }

// ao abrir a sala (e ao mudar os ajustes): a figura que está no GitHub é igual a esta?
async function ghCheck() {
  if (!ghReady() || focus || gh.busy) return ghDot();
  const rev = S.rev, docText = canonical(S.doc), path = ghPath(FILE_EXT), kind = cloudKind;
  try {
    const remote = await cloudApi().read(path);
    if (kind !== cloudKind) return null; // trocaram de nuvem enquanto a resposta vinha
    let same = false;
    if (remote) try { same = canonical(JSON.parse(remote.text).doc) === docText; } catch { /* não é um arquivo nosso */ }
    if (same) { gh.lastText = docText; ghRemember(path, remote.sha); ghTellTabs(path, docText); return ghSaved(rev); }
    gh.known = true; // conferido: o que está lá é diferente (ou não há nada lá)
    return ghDot();
  } catch { return ghDot(); } // sem conexão ou token recusado: continua "não conferido"
}

const ghSpot = () => { const r = actionButtons.github.g.getBoundingClientRect(); return [r.left, r.bottom + 8]; };

// Grava a figura. `auto`: chamada do relógio (não pergunta nada, não insiste);
// `replace`: a pessoa já respondeu que quer substituir a versão que está lá.
async function saveToGitHub({ auto = false, replace = false } = {}) {
  if (focus) return auto ? null : toast(`Go back to the whole drawing to save it to ${cloudName()}`);
  if (!ghReady()) return auto ? null : openGitHubDialog();
  if (gh.busy) return null;
  const rev = S.rev, docText = canonical(S.doc);
  if (docText === gh.lastText) { ghSaved(rev); return auto ? null : toast(`No changes since the last save to ${cloudName()}`); }
  // o que vai ser gravado é o desenho deste instante, mesmo que ele mude enquanto o GitHub responde
  const n = Object.keys(S.doc.objects).length;
  const fileText = repoFile(room, S.doc, new Date().toISOString()), svgText = cloudCfg().svg ? toSVG(S.doc) : null;
  gh.busy = true;
  gh.lastTry = Date.now();
  ghDot();
  try {
    const api = cloudApi(), path = ghPath(FILE_EXT);
    const remote = await api.read(path);
    if (remote) {
      let same = false;
      try { same = canonical(JSON.parse(remote.text).doc) === docText; } catch { /* arquivo que não é nosso: será substituído se a pessoa quiser */ }
      if (same) { gh.lastText = docText; ghRemember(path, remote.sha); ghTellTabs(path, docText); gh.busy = false; ghSaved(rev); return auto ? null : toast(`${cloudName()} already has this version`); }
      // Mudou lá desde a última vez que este navegador gravou (ou nunca gravou): outra pessoa,
      // outro aparelho, ou uma figura diferente com o mesmo nome. Só a pessoa decide.
      if (!replace && remote.sha !== ghKnownSha(path)) {
        if (!auto) return ghAskReplace();
        if (gh.warned !== remote.sha) { gh.warned = remote.sha; toast(`${cloudName()} has another version of this figure: use "Save to ${cloudName()} now" to decide`); }
        return null;
      }
    }
    const w = await api.write(path, fileText, `${room}: ${auto ? 'auto-save' : 'save'} (${n} object${n === 1 ? '' : 's'})`, remote ? remote.sha : undefined);
    ghRemember(path, w.sha);
    ghTellTabs(path, docText);
    gh.lastText = docText;
    gh.warned = '';
    gh.busy = false;
    ghSaved(rev, true); // a bolinha fica verde e pisca
    if (svgText !== null) {
      try {
        const sp = ghPath('svg'), old = await api.read(sp);
        if (!old || old.text !== svgText) await api.write(sp, svgText, `${room}: SVG copy`, old ? old.sha : undefined);
      } catch (e) { return toast(`Saved to ${cloudName()}, but the SVG copy failed: ${e.message}`); }
    }
    return toast(`${auto ? 'Auto-saved' : 'Saved'} to ${cloudName()}${isDbx() ? '' : ` (commit ${w.commit.slice(0, 7)})`}`);
  } catch (e) {
    return toast(e.status === 409 || e.status === 422 ? `The figure changed on ${cloudName()} this very moment: try again` : (auto ? `Auto-save to ${cloudName()} failed: ` : '') + e.message);
  } finally {
    gh.busy = false;
    gh.known = true;
    ghDot();
  }
}

function ghAskReplace() {
  toast(`${cloudName()} has another version of this figure (saved elsewhere). Its history is kept either way.`);
  openPopup(...ghSpot(), [
    [`Replace the version on ${cloudName()}`, () => saveToGitHub({ replace: true })],
    ['Cancel', () => {}],
  ], 300);
}

// a cada 5 minutos, se a opção estiver ligada e o desenho tiver mudado; só na aba que tem o turno
setInterval(() => {
  const every = Math.max(0.01, +cloudCfg().every || 5) * 60000;
  if (ghLead() && S.online && Date.now() - gh.lastTry >= every) saveToGitHub({ auto: true });
}, Math.min(30000, Math.max(250, ((+cloudCfg().every || 5) * 60000) / 4)));

// Abre uma figura do repositório (ou uma versão antiga dela) numa aba nova, numa sala própria.
// A aba é aberta já no toque (senão o navegador barra) e recebe o endereço quando o arquivo chega.
// `tag` distingue a sala de cada versão (as revisões do Dropbox começam todas parecidas: lá vai a data).
// `ext`: os arquivos antigos (.mexendo) abrem também; a figura passa a ser gravada como .zibzo.
function ghOpen(name, sha, tag = sha ? sha.slice(0, 7) : '', ext = FILE_EXT) {
  const target = roomName(sha ? `${name}-${tag}` : name);
  const tab = window.open('', '_blank');
  cloudApi().read(ghPath(ext, name), sha).then((f) => {
    if (!f) throw new Error(`That file is no longer on ${cloudName()}`);
    // a sala nova pega o arquivo daqui ao abrir; se for a própria figura (não uma versão), continua a história dela
    const pend = { text: f.text, path: sha || ext !== FILE_EXT ? null : ghPath(FILE_EXT, name), sha: f.sha };
    store.set('pending.' + target, pend);
    // grande demais para o localStorage (com imagens): a aba nova pede o arquivo a esta por mensagem
    let big = false;
    if (!store.get('pending.' + target, null)) { if (!handOver(target, pend)) throw new Error('The figure is too large to hand over to a new tab'); big = true; }
    const url = pageUrl(big ? { room: target, handoff: 1 } : { room: target });
    if (tab) tab.location = url; else location.href = url;
  }).catch((e) => { if (tab) tab.close(); toast(e.message); });
}

// ao abrir uma sala: há um arquivo do GitHub esperando por ela?
// a figura grande que outra aba guardou para esta sala (ver ghOpen)
const handoffs = new Map();
let handoffCh = null;
function handOver(target, pend) {
  if (!('BroadcastChannel' in window)) return false;
  if (!handoffCh) {
    handoffCh = new BroadcastChannel('zibzo-handoff');
    handoffCh.onmessage = (e) => {
      const m = e.data;
      if (m && m.ask && handoffs.has(m.ask)) { handoffCh.postMessage({ give: m.ask, p: handoffs.get(m.ask) }); handoffs.delete(m.ask); }
    };
  }
  handoffs.set(target, pend);
  return true;
}
function ghPending() {
  const p = store.get('pending.' + room, null);
  if (!p) {
    if (!new URLSearchParams(location.search).has('handoff') || !('BroadcastChannel' in window)) return;
    const ch = new BroadcastChannel('zibzo-handoff');
    const t = setTimeout(() => ch.close(), 10000);
    ch.onmessage = (e) => { if (e.data && e.data.give === room) { clearTimeout(t); ch.close(); usePending(e.data.p); } };
    ch.postMessage({ ask: room });
    return;
  }
  store.set('pending.' + room, null);
  usePending(p);
}
function usePending(p) {
  if (Object.keys(S.doc.objects).length) return toast('This room already has a drawing: the saved figure was not loaded');
  importDrawing(p.text);
  if (p.path) { ghRemember(p.path, p.sha); gh.lastText = canonical(S.doc); ghSaved(S.rev); }
}

const ghWhen = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); };

async function ghHistory() {
  const at = ghSpot();
  try {
    const list = await cloudApi().history(ghPath(FILE_EXT), 10);
    if (!list.length) return toast(`This figure has no versions on ${cloudName()} yet`);
    toast('Tap a version to open it in another tab');
    return openPopup(...at, list.map((c) => [`${ghWhen(c.date)}  ·  ${c.message.replace(room + ': ', '')}`, () => ghOpen(room, c.sha, isDbx() ? c.date.replace(/\D/g, '').slice(0, 14) : undefined)]), 340);
  } catch (e) { return toast(e.message); }
}

async function ghList() {
  const at = ghSpot();
  try {
    // .zibzo, e os .mexendo antigos que ainda não têm um .zibzo com o mesmo nome
    const files = new Map();
    for (const f of await cloudApi().list(cloudCfg().dir)) {
      const m = /^(.+)\.(zibzo|mexendo)$/.exec(f.name);
      if (m && (m[2] === FILE_EXT || !files.has(m[1]))) files.set(m[1], m[2]);
    }
    const all = [...files.keys()].sort();
    if (!all.length) return toast(`No figures in that folder on ${cloudName()} yet`);
    if (all.length > 12) toast(`Showing 12 of the ${all.length} figures`);
    return openPopup(...at, all.slice(0, 12).map((name) => [name + (name === room ? '  (this one)' : files.get(name) === OLD_EXT ? '  (.mexendo)' : ''), () => ghOpen(name, undefined, '', files.get(name))]), 300);
  } catch (e) { return toast(e.message); }
}

function ghMenu() {
  if (!ghReady()) return openGitHubDialog();
  return openPopup(...ghSpot(), [
    [`Save to ${cloudName()} now`, () => saveToGitHub()],
    ['Versions of this figure…', ghHistory],
    [`Open a figure from ${cloudName()}…`, ghList],
    [`Auto-save every 5 min: ${cloudCfg().auto ? 'on' : 'off'}`, () => { const c = cloudCfg(); c.auto = !c.auto; ghStore(); toast(c.auto ? 'Auto-save on: every 5 minutes, when the drawing has changed' : 'Auto-save off'); }],
    ['Settings (GitHub or Dropbox)…', openGitHubDialog],
  ], 290);
}

function ghStore() {
  store.set('github', gh.cfg);
  dbxStore();
  store.set('cloud', cloudKind);
  actionButtons.github?.setActive(ghReady() && cloudCfg().auto);
  gh.dotState = '?'; // o nome da nuvem pode ter mudado: refaz a bolinha e a dica dela
  ghDot();
}

// volta ao estado "ainda não conferido" depois de mudar de nuvem ou de ajustes
function cloudReset() {
  gh.lastText = null;
  gh.savedRev = -1;
  gh.known = false;
  gh.warned = '';
  gh.lastTry = Date.now();
  ghStore();
  ghCheck();
}

// Fim da entrada no Dropbox: troca o código pelas chaves e passa a usar o Dropbox.
// `login` é o que foi guardado no começo (dropboxLoginUrl) mais os ajustes escolhidos.
async function dbxConnect(code, login) {
  const cfg = { ...dbx.cfg, appKey: login.appKey, dir: login.dir, svg: !!login.svg, auto: !!login.auto, refresh: '', access: '', expires: 0, who: '' };
  await dropboxLogin(cfg, code, login);
  try { cfg.who = (await dropbox(cfg).check()).name; } catch { /* ligou, só não disse o nome */ }
  dbx.cfg = cfg;
  cloudKind = 'dropbox';
  cloudReset();
  toast(`Dropbox connected${cfg.who ? ' as ' + cfg.who : ''}: figures go to the app's folder${cfg.dir ? ', in ' + cfg.dir : ''}`);
}
// ao abrir a página: a pessoa está voltando da entrada no Dropbox?
async function dbxReturn() {
  const b = S.ui.dbxBack;
  if (!b) return null;
  S.ui.dbxBack = null;
  store.set('dbxlogin', null);
  if (!b.code) return toast(`Dropbox was not connected${b.error ? ': ' + b.error : ''}`);
  try { return await dbxConnect(b.code, b); } catch (e) { return toast(e.message); }
}

// a janela de ajustes (HTML): qual das nuvens, os campos de cada uma e as duas opções
const ghDialog = $('ghDialog'), ghForm = $('ghForm'), ghStatus = $('ghStatus');
let dbxLoginNow = null; // entrada pelo código colado: o que foi pedido ao Dropbox, à espera do código
function ghShowKind() {
  const d = ghForm.elements.kind.value === 'dropbox';
  $('ghPart').style.display = d ? 'none' : '';
  $('dbxPart').style.display = d ? '' : 'none';
  ghForm.querySelector('[data-do=connect]').style.display = dropboxCanRedirect() ? '' : 'none';
  $('dbxCodeRow').style.display = dbxLoginNow ? '' : 'none';
  // o endereço de volta tem de estar cadastrado no app, letra por letra: mostra qual é
  $('dbxBack').textContent = dropboxCanRedirect() ? `"Connect to Dropbox" only works if the app's Redirect URIs (Settings tab) has exactly: ${location.origin + location.pathname} — "Connect with a code" needs none.` : '';
  $('dbxWho').textContent = dbx.cfg.refresh ? `Connected${dbx.cfg.who ? ' as ' + dbx.cfg.who : ''}.` : 'Not connected yet.';
}
function openGitHubDialog() {
  const f = ghForm.elements;
  f.kind.value = cloudKind;
  f.repo.value = gh.cfg.repo;
  f.dir.value = gh.cfg.dir;
  f.branch.value = gh.cfg.branch;
  f.token.value = '';
  f.token.placeholder = gh.cfg.token ? '(saved: leave empty to keep it)' : 'github_pat_...';
  f.appKey.value = dbx.cfg.appKey;
  f.dbxDir.value = dbx.cfg.dir;
  f.code.value = '';
  dbxLoginNow = null;
  f.svg.checked = !!cloudCfg().svg;
  f.auto.checked = !!cloudCfg().auto;
  ghStatus.textContent = '';
  ghStatus.className = '';
  ghShowKind();
  ghDialog.showModal();
}
function ghFormCfg() {
  const f = ghForm.elements, repo = parseRepo(f.repo.value);
  if (!repo) return { error: 'Write the repository as user/name' };
  const token = f.token.value.trim() || gh.cfg.token;
  if (!token) return { error: 'Paste the access token' };
  return { cfg: { ...gh.cfg, repo, dir: cleanDir(f.dir.value), branch: f.branch.value.trim(), token, svg: f.svg.checked, auto: f.auto.checked } };
}
const ghSay = (text, bad = false) => { ghStatus.textContent = text; ghStatus.className = bad ? 'bad' : ''; };
ghForm.addEventListener('submit', (e) => e.preventDefault());
ghForm.addEventListener('change', (e) => { if (e.target.name === 'kind') { ghSay(''); ghShowKind(); } });
ghForm.addEventListener('click', async (e) => {
  const what = e.target.closest('button')?.getAttribute('data-do');
  if (!what) return;
  if (what === 'cancel') return ghDialog.close();
  const toDropbox = ghForm.elements.kind.value === 'dropbox';
  if (what === 'forget') {
    if (toDropbox) {
      if (dbx.cfg.refresh) dropbox({ ...dbx.cfg }).revoke().catch(() => {}); // avisa o Dropbox, se der
      Object.assign(dbx.cfg, { refresh: '', access: '', expires: 0, who: '', auto: false });
    } else {
      gh.cfg.token = '';
      gh.cfg.auto = false;
    }
    ghStore();
    ghDialog.close();
    return toast(toDropbox ? 'Dropbox disconnected: its keys were removed from this browser' : 'GitHub disconnected: the token was removed from this browser');
  }
  if (toDropbox) return dbxDialogDo(what);
  const r = ghFormCfg();
  if (r.error) return ghSay(r.error, true);
  if (what === 'test') {
    ghSay('Asking GitHub…');
    try {
      const info = await github(r.cfg).check();
      if (info.canPush === false) return ghSay(`${info.name} was found, but this token cannot write to it`, true);
      return ghSay(`OK: ${info.name} (${info.private ? 'private' : 'public'}), branch ${r.cfg.branch || info.branch}`);
    } catch (err) { return ghSay(err.message, true); }
  }
  gh.cfg = r.cfg;
  cloudKind = 'github';
  cloudReset();
  ghDialog.close();
  return toast(`GitHub: figures go to ${gh.cfg.repo}${gh.cfg.dir ? '/' + gh.cfg.dir : ''}`);
});

// os botões da janela quando a nuvem escolhida é o Dropbox
async function dbxDialogDo(what) {
  const f = ghForm.elements, appKey = f.appKey.value.trim(), dir = cleanDir(f.dbxDir.value);
  if (!/^[a-z0-9]{6,40}$/i.test(appKey)) return ghSay('Paste the App key of your Dropbox app', true);
  const want = { appKey, dir, svg: f.svg.checked, auto: f.auto.checked };
  if (what === 'connect' || what === 'code') {
    // 'connect': o Dropbox devolve a pessoa para cá;  'code': ele mostra um código para colar
    const back = what === 'connect' ? location.origin + location.pathname : '';
    const tab = back ? null : window.open('', '_blank'); // aberta já no toque, senão o navegador barra
    let l;
    try { l = await dropboxLoginUrl({ ...dbx.cfg, appKey }, back); } catch (err) { if (tab) tab.close(); return ghSay(err.message, true); }
    const login = { ...want, verifier: l.verifier, state: l.state, redirect: l.redirect, room, mode: MODE };
    if (back) {
      store.set('dbxlogin', login);
      net.flush();
      location.href = l.url;
      return null;
    }
    dbxLoginNow = login;
    if (tab) { tab.opener = null; tab.location = l.url; }
    $('dbxLink').href = l.url;
    f.code.value = '';
    ghShowKind();
    f.code.focus();
    return ghSay(`${tab ? 'Allow the access in the Dropbox tab' : 'Open the Dropbox page (link above) and allow the access'}, then paste the code here and press Save settings`);
  }
  if (what === 'test') {
    if (!dbx.cfg.refresh) return ghSay('Connect to Dropbox first', true);
    ghSay('Asking Dropbox…');
    try {
      const api = dropbox(dbx.cfg, dbxStore), info = await api.check();
      const n = (await api.list(dir)).filter((i) => /\.(zibzo|mexendo)$/.test(i.name)).length;
      return ghSay(`OK: ${info.name}, ${n} figure${n === 1 ? '' : 's'} in ${dir ? 'the folder ' + dir : "the app's folder"}`);
    } catch (err) { return ghSay(err.message, true); }
  }
  const code = f.code.value.trim();
  if (dbxLoginNow && code) {
    ghSay('Asking Dropbox…');
    try { await dbxConnect(code, { ...dbxLoginNow, ...want }); } catch (err) { return ghSay(err.message, true); }
    dbxLoginNow = null;
    return ghDialog.close();
  }
  if (!dbx.cfg.refresh) return ghSay(dbxLoginNow ? 'Paste the code shown by Dropbox' : 'Connect to Dropbox first', true);
  if (appKey !== dbx.cfg.appKey) return ghSay('The App key changed: connect again', true);
  Object.assign(dbx.cfg, want);
  cloudKind = 'dropbox';
  cloudReset();
  ghDialog.close();
  return toast(`Dropbox: figures go to the app's folder${dir ? ', in ' + dir : ''}`);
}

function exportMenu() {
  const r = actionButtons.export.g.getBoundingClientRect();
  openPopup(r.left, r.bottom + 8, [
    ['zibzo file  (to open again)', exportNative],
    ['SVG  (vector)', exportSVG],
    ['PDF  (vector, same size)', exportPDF],
    ['EPS  (vector)', exportEPS],
    ['TikZ  (to \\input in LaTeX)', () => exportTikZ(false)],
    ['LaTeX  (standalone file)', () => exportTikZ(true)],
    ['LaTeX + PSfrag  (.tex + .eps, zip)', exportPSfrag],
    ['PNG', () => exportImage('png', 1)],
    ['PNG  3× resolution', () => exportImage('png', 3)],
    ['JPG', () => exportImage('jpg', 1)],
    ['JPG  3× resolution', () => exportImage('jpg', 3)],
    ['PNG  3×, transparent background', () => exportImage('png', 3, true)],
  ]);
}

// ---------------------------------------------------- biblioteca (sem servidor)
//
// Os desenhos deste aparelho (library.js): novo, abrir, renomear, duplicar, baixar, lixeira,
// abrir arquivos como desenhos novos e um backup .zip de todos. Cada desenho é uma sala.

const libDialog = $('libDialog'), libForm = $('libForm'), libPick = $('libPick');
const libSay = (text, bad = false) => { $('libStatus').textContent = text; $('libStatus').className = bad ? 'bad' : ''; };
const libWhen = (t) => new Date(t).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const libGo = (id) => { net.flush(); location.href = pageUrl({ room: id }); };
const libThumbs = new Map(); // id -> { updated, url }

function libThumb(r) {
  const have = libThumbs.get(r.id);
  if (have && have.updated === r.updated) return have.url;
  let url = '';
  try {
    if (r.doc && Object.keys(r.doc.objects || {}).length) {
      const doc = cleanDoc(r.doc);
      url = URL.createObjectURL(new Blob([toSVG(doc)], { type: 'image/svg+xml' }));
    }
  } catch { url = ''; }
  if (have?.url) URL.revokeObjectURL(have.url);
  libThumbs.set(r.id, { updated: r.updated, url });
  return url;
}

function libButton(parent, text, fn, title = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (title) b.title = title;
  b.onclick = (e) => { e.preventDefault(); fn(); };
  parent.appendChild(b);
  return b;
}

function libCard(r, trash) {
  const card = document.createElement('div');
  card.className = 'libcard' + (r.id === room ? ' here' : '');
  const thumb = document.createElement('button');
  thumb.type = 'button';
  thumb.className = 'libthumb';
  const url = libThumb(r);
  if (url) thumb.style.backgroundImage = `url("${url}")`; else thumb.classList.add('empty');
  thumb.title = trash ? 'In the trash' : 'Open';
  if (!trash) thumb.onclick = () => (r.id === room ? libDialog.close() : libGo(r.id));
  card.appendChild(thumb);
  const info = document.createElement('div');
  info.className = 'libinfo';
  const b = document.createElement('b');
  b.textContent = r.title || r.id;
  b.title = r.title || r.id;
  const n = Object.keys(r.doc?.objects || {}).length;
  const span = document.createElement('span');
  span.textContent = trash ? `deleted ${libWhen(r.deleted)}` : `${libWhen(r.updated)} · ${n} object${n === 1 ? '' : 's'}${r.id === room ? ' · open here' : ''}`;
  info.append(b, span);
  card.appendChild(info);
  const acts = document.createElement('div');
  acts.className = 'libacts';
  if (trash) {
    libButton(acts, 'Restore', () => updateDrawing(r.id, { deleted: undefined }).then(libRender));
    libButton(acts, 'Delete forever', () => {
      if (!confirm(`Delete "${r.title || r.id}" forever? This cannot be undone.`)) return;
      removeDrawing(r.id).then(libRender);
    });
  } else {
    libButton(acts, 'Open', () => (r.id === room ? libDialog.close() : libGo(r.id)));
    libButton(acts, 'New tab', () => window.open(pageUrl({ room: r.id }), '_blank'), 'Open in another tab (the tabs stay in sync)');
    libButton(acts, 'Rename', () => {
      const t = prompt('New name of the drawing', r.title || r.id);
      if (t && t.trim()) updateDrawing(r.id, { title: t.trim().slice(0, 80) }).then(libRender);
    });
    libButton(acts, 'Duplicate', async () => {
      const id = await createDrawing(roomName((r.title || r.id) + '-copy'), `${r.title || r.id} (copy)`, r.doc);
      libRender();
      libSay(`Copy created: ${id}`);
    });
    libButton(acts, 'Download', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ format: FILE_FORMAT, version: 1, room: r.id, title: r.title, saved: new Date(r.updated).toISOString(), doc: r.doc })], { type: 'application/json' }));
      a.download = `${r.id}.${FILE_EXT}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, `Download as a .${FILE_EXT} file`);
    libButton(acts, 'Delete', () => updateDrawing(r.id, { deleted: Date.now() }).then(() => { libRender(); libSay(`"${r.title || r.id}" went to the trash (kept for ${TRASH_DAYS} days)`); }));
  }
  card.appendChild(acts);
  return card;
}

let libList = [];
async function libRender() {
  if (!libDialog.open) return;
  try { libList = await listDrawings(); } catch (e) { return libSay(e.message, true); }
  const live = libList.filter((r) => !r.deleted).sort((a, b) => b.updated - a.updated);
  const gone = libList.filter((r) => r.deleted).sort((a, b) => b.deleted - a.deleted);
  const list = $('libList'), trash = $('libTrash');
  list.textContent = '';
  trash.textContent = '';
  for (const r of live) list.appendChild(libCard(r, false));
  for (const r of gone) trash.appendChild(libCard(r, true));
  if (!live.length) list.textContent = 'No drawings yet.';
  $('libTrashBox').hidden = !gone.length;
  $('libTrashBox').querySelector('summary').textContent = `Trash (${gone.length})`;
}

async function openLibrary() {
  libSay('');
  libForm.elements.title.value = '';
  libDialog.showModal();
  libRender();
  const kept = await keepStorage();
  $('libKeep').textContent = kept === true ? 'The drawings are kept in this browser (it will not erase them to free space). Save to the cloud or back up to keep copies elsewhere.'
    : 'The browser may erase these drawings if it runs short of space or, on Safari, after 7 days without a visit. Install zibzo as an app, save to the cloud, or back up.';
  $('libInstall').hidden = !installPrompt;
}

onLibraryChange(() => libRender());

async function libImport(files) {
  let made = 0, last = '';
  for (const file of files) {
    try {
      const raw = JSON.parse(await file.text());
      const src = isDrawingFile(raw) ? raw.doc : raw;
      if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects) throw new Error('not a drawing');
      const base = file.name.replace(/\.(zibzo|mexendo|json)$/i, '');
      last = await createDrawing(roomName(base), (isDrawingFile(raw) && raw.title) || base, cleanDoc(src));
      made++;
    } catch { libSay(`${file.name} is not a zibzo drawing file`, true); }
  }
  if (made) { libRender(); libSay(made === 1 ? `Created the drawing ${last}` : `Created ${made} drawings`); }
}
libPick.onchange = () => { if (libPick.files?.length) libImport([...libPick.files]); libPick.value = ''; };

libForm.addEventListener('submit', (e) => e.preventDefault());
libForm.addEventListener('click', async (e) => {
  const what = e.target.closest('button')?.getAttribute('data-do');
  if (!what) return;
  if (what === 'close') return libDialog.close();
  if (what === 'import') return libPick.click();
  if (what === 'install') return installApp();
  if (what === 'new') {
    const title = libForm.elements.title.value.trim().slice(0, 80) || 'Untitled';
    const id = await createDrawing(roomName(title === 'Untitled' ? 'drawing' : title), title, newDoc());
    return libGo(id);
  }
  if (what === 'backup') {
    const all = libList.filter((r) => !r.deleted);
    if (!all.length) return libSay('There is nothing to back up yet');
    const files = all.map((r) => ({ name: `${r.id}.${FILE_EXT}`, data: JSON.stringify({ format: FILE_FORMAT, version: 1, room: r.id, title: r.title, saved: new Date(r.updated).toISOString(), doc: r.doc }) }));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([zipStore(files)], { type: 'application/zip' }));
    a.download = `zibzo-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return libSay(`${a.download}: ${all.length} drawing${all.length === 1 ? '' : 's'}. "Open files as new drawings" brings them back (unzip first).`);
  }
  return null;
});

// ---- app instalável e offline (service worker, só sem servidor)
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (libDialog.open) $('libInstall').hidden = false; });
async function installApp() {
  if (!installPrompt) return libSay('Use the browser menu to install (on iPad: Share, then Add to Home Screen)');
  installPrompt.prompt();
  const r = await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  $('libInstall').hidden = true;
  if (r?.outcome === 'accepted') libSay('zibzo is installed: it opens from the dock / home screen and works offline');
}

if (LOCAL) {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    const hadWorker = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('zibzo: no offline mode', e));
    // versão nova publicada: avisa uma vez (o código novo vale a partir do próximo carregamento)
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) toast('zibzo was updated: reload the page to use the new version'); });
  }
  // voltou do cache de páginas do navegador (botão voltar): recarrega para a sincronização das abas recomeçar
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
  if (!canSyncTabs) setTimeout(() => toast('Here the tabs of the same drawing do not sync (this needs https or localhost)'), 1500);
  // Um server.mjs antigo (iniciado antes desta versão) entrega o mode.js de "sem servidor": a página
  // cairia aqui, com os desenhos do navegador e não os do servidor. Se há um servidor respondendo, avisa.
  if (!params.has('mode') && location.protocol === 'http:') { // o server.mjs é http; o GitHub Pages, https
    fetch('api/room/main.json', { cache: 'no-store' }).then((r) => {
      if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
        S.stale = S.oldServer = true;
        updateChips();
        toast('The zibzo server here runs an old version: stop it (Ctrl+C) and start it again, then reload');
      }
    }).catch(() => {});
  }
  // o nome dado na biblioteca vai para o título da aba
  if (!focus) getDrawing(room).then((r) => { if (r?.title && r.title !== room) document.title = `${r.title} — zibzo`; }).catch(() => {});
}

// ------------------------------------------------------- travar objetos
// Travado (`lock`), o objeto continua no desenho e sai nas exportações, mas não dá para
// selecionar, mover nem apagar com a borracha: o toque passa direto para o que está embaixo
// (bom para um fundo ou um contorno em que se desenha por cima). O botão do cadeado trava a
// seleção; com nada selecionado, destrava tudo o que está à vista e seleciona o que destravou.
function lockSelection() {
  const objs = selected();
  if (objs.length && objs.every((o) => o.lock)) {
    exec(objs.map((o) => ({ k: 'set', id: o.id, p: { lock: false } })));
    select(objs.map((o) => o.id));
    return toast(objs.length === 1 ? 'Unlocked' : `${objs.length} objects unlocked`);
  }
  if (objs.length) {
    exec(objs.map((o) => ({ k: 'set', id: o.id, p: { lock: true } })));
    select(objs.map((o) => o.id));
    return toast(`${objs.length === 1 ? 'Locked' : objs.length + ' objects locked'}: it can be selected but not changed; tap the padlock to unlock`);
  }
  const locked = Object.values(S.doc.objects).filter((o) => o.lock && inFocus(o) && usable(layerOf(o.layer)));
  if (!locked.length) return toast('Nothing is locked. Select objects and tap the padlock to lock them');
  exec(locked.map((o) => ({ k: 'set', id: o.id, p: { lock: false } })));
  setTool('select');
  select(locked.map((o) => o.id));
  toast(locked.length === 1 ? '1 object unlocked' : `${locked.length} objects unlocked`);
}

// o grupo inteiro trava e destrava junto
function lockMates(o) {
  if (!o.group || o.group === focus?.gid) return [o];
  return Object.values(S.doc.objects).filter((m) => m.group === o.group && inFocus(m) && usable(layerOf(m.layer)));
}

// o objeto travado debaixo do ponteiro (o toque atravessa os travados, então vai pela caixa: a menor que contém o ponto)
function lockedAt(ev) {
  const p = toWorld(ev.clientX, ev.clientY);
  let best = null, area = Infinity;
  for (const o of Object.values(S.doc.objects)) {
    if (!o.lock || !inFocus(o) || !usable(layerOf(o.layer))) continue;
    const b = aabb(o), a = b.w * b.h;
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && a < area) { best = o.id; area = a; }
  }
  return best;
}

// figureAt pula os travados; aqui vale qualquer objeto debaixo do ponteiro (fora das paletas)
function objectUnderDrag(ev) {
  const top = document.elementFromPoint(ev.clientX, ev.clientY);
  if (top && (G.menu.contains(top) || G.top.contains(top))) return null;
  const id = objectUnder(ev);
  return id && S.doc.objects[id]?.lock ? id : null;
}

// arrastar o cadeado da paleta até um objeto: solto num objeto livre, trava; num travado, destrava
function lockDropAction(e) {
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('lockobj'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let id = null, unlock = false;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    id = dragFigure(ev) || objectUnderDrag(ev);
    unlock = !!(id && S.doc.objects[id]?.lock);
    if (!id) {
      const top = document.elementFromPoint(ev.clientX, ev.clientY);
      if (!(top && (G.menu.contains(top) || G.top.contains(top)))) { id = lockedAt(ev); unlock = !!id; }
    }
    // travar: contorno azul tracejado; destravar: laranja
    hi.setAttribute('stroke', unlock ? '#e8590c' : BLUE);
    setCursor(!id ? 'copy' : unlock ? CURSORS.unlockAct : CURSORS.lockAct); // o cursor diz o que soltar aqui faz
    outlineOn(hi, id && S.doc.objects[id] ? lockMates(S.doc.objects[id]) : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      const o = id && S.doc.objects[id];
      if (!o) return toast('Drop the padlock on an object to lock it, or on a locked one to unlock it');
      const mates = lockMates(o), ids = new Set(mates.map((m) => m.id));
      exec(mates.map((m) => ({ k: 'set', id: m.id, p: { lock: !unlock } })));
      if (unlock) { setTool('select'); select([...ids]); }
      else { setTool('select'); select([...ids]); }
      toast(unlock ? 'Unlocked' : 'Locked: it can be selected but not changed');
    },
    cancel: done,
  };
}

// ------------------------------------------------- nomes dos botões e ajuda
// Nome curto de cada botão, para mostrar embaixo do ícone (opção no menu do tema e na ajuda).
const SHORT = {
  select: 'Select', pan: 'Pan', pen: 'Pen', eraser: 'Eraser', line: 'Line', arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Ellipse',
  polygon: 'Polygon', star: 'Star', polyline: 'Polyline', bezier: 'Curve', text: 'Text', tex: 'Formula', image: 'Image',
  undo: 'Undo', redo: 'Redo', duplicate: 'Duplicate', copystyle: 'Copy style', copyobject: 'Copy object', group: 'Group', ungroup: 'Ungroup',
  flipH: 'Flip H', flipV: 'Flip V', unite: 'Unite', intersect: 'Intersect', subtract: 'Subtract', trash: 'Delete',
  front: 'To front', back: 'To back', lockobj: 'Lock', isolate: 'Open alone', fit: 'Fit', grid: 'Grid', background: 'Background',
  snap: 'Snap', align: 'Guides', finger: 'Finger', theme: 'Theme', library: 'Library', import: 'Open', github: 'Cloud',
  export: 'Export', help: 'Help',
};

function setLabels(on) {
  S.labels = !!on;
  store.set('btnNames', S.labels);
  for (const [name, b] of Object.entries(buttons)) {
    if (styleDefs.has(name)) styleLabel(b); // botões criados com o Copy style
    else if (objDefs.has(name)) objectLabel(b); // e com o Copy object
    else b.setLabel?.(S.labels ? SHORT[name] || '' : '');
  }
  const box = document.getElementById('helpLabels');
  if (box) box.checked = S.labels;
}

const HELP_KEYS = [
  ['V H P E', 'Select, pan, pen, eraser'],
  ['L A R O', 'Line, arrow, rectangle, ellipse'],
  ['G S Y B', 'Polygon, star, polyline, Bézier curve'],
  ['T M', 'Text, LaTeX formula'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo (also Ctrl+Y)'],
  ['Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+D', 'Copy / cut / paste / duplicate (also with other programs: images, SVG, PDF, text)'],
  ['Right-click (tablet: hold the finger still)', 'Menu: cut, copy, paste, duplicate, delete, order, group, lock, copy style, copy object, save selection as PDF'],
  ['Ctrl+V with an image copied', 'Paste the image (a screenshot, or an image or PNG/JPG/PDF file copied in another program)'],
  ['Ctrl+A', 'Select everything on the levels you can edit'],
  ['Ctrl+G / Ctrl+Shift+G', 'Group / ungroup'],
  ['Ctrl+Shift+L', 'Lock the selection (with nothing selected: unlock all)'],
  ['Delete, Backspace', 'Delete the selection'],
  ['Arrow keys', 'Move the selection 1 px (Shift: 10 px; with snap on: one grid square)'],
  ['[ / ]', 'Send back / bring to front'],
  ['Page Up / Page Down', 'Move the selection one level forward / back'],
  ['Shift+H / Shift+V', 'Flip horizontally / vertically'],
  ['Shift+U / Shift+I / Shift+S', 'Unite / intersect / subtract shapes'],
  ['+ / − / 0', 'Zoom in / out / fit the drawing'],
  ['Space + drag', 'Pan the canvas'],
  ['Esc', 'Deselect, cancel'],
  ['Enter', 'Finish a curve or polyline'],
  ['Ctrl+B / Ctrl+I', 'Bold / italic while typing a text'],
  ['Tab', 'Next number field in the Info panel'],
  ['?', 'This help'],
];
const HELP_GESTURES = [
  ['Mouse pointer', 'Its shape shows what a click will do: pen, eraser, a cross for shapes and lines, an I-beam for text, a hand to pan (also while holding Space), arrows on the handles, a closed padlock over a locked object (while dragging the padlock button: closed = it will lock, open = it will unlock), the eyedropper while copying a style. Only with a mouse, trackpad or a hovering pen'],
  ['Two fingers', 'Pinch to zoom and drag to pan (tablet)'],
  ['Pen and finger', 'With a pen, the finger only pans; the Finger button changes that'],
  ['Double tap', 'On a text or formula: edit it. On a curve, polyline or pen stroke: edit its points'],
  ['Pen tips', 'Styles > Pen: round pen, fountain pen (with nib angle), brush (tapers; thicker with more pen pressure), marker, pencil, highlighter (wide, see-through, behind the other objects); Smoothing: faithful to the hand or smoother with fewer points'],
  ['Hold still at the end of a pen stroke', 'A line, circle, ellipse, rectangle or triangle drawn by hand becomes the perfect, editable shape; move on to keep the stroke (switch it off in Styles > Pen)'],
  ['Drag a shape button', 'Drop that shape (or a sample) right where you let go'],
  ['Magnets of a line or arrow', 'A selected line or arrow shows a small magnet beyond each end. Drag a magnet onto an object to link that end to it (the line does not move); from then on the end follows the object, keeping its distance, when the object moves, turns or changes size. A linked magnet is green: drag it to another object, or tap it (or drop it on empty space) to unlink'],
  ['Drop image files', 'PNG, JPG or PDF files dropped on the drawing become images there (a PDF gives its first page)'],
  ['Drag the padlock button', 'Onto an object: lock it. Onto a locked object: unlock it'],
  ['Locked object', 'Tap it to select it (it shows a closed padlock); tap the padlock, here or in the Info panel, to unlock it'],
  ['Hold a button', 'Lift it and drag it to another palette, or to an empty spot for a new palette'],
  ['Hold a palette end', 'Create or delete palettes, name its tab, restore the default ones'],
  ['Hold the last end and drag', 'Make a palette longer or shorter: its buttons rearrange in more or fewer columns'],
  ['Push a palette to an edge', 'Drag a palette or panel against a screen edge and wait: it becomes a tab'],
  ['Tap a tab', 'Open or close its palette, like a drawer'],
  ['Drag a Styles section title', 'Change the order of the sections (Colors, Thickness, Fill...); drop it outside the panels for a Styles palette with only that section, or on another Styles palette to join them'],
  ['Drop a Styles palette on another', 'Drag it by its title bar onto another Styles palette: their sections join in one. Restore the default palettes puts all sections back in one Styles palette'],
  ['Hold a tab', 'Turn it back into a floating palette and drag it where you want'],
  ['Shift while dragging', 'Keep proportions, move on one axis, rotate in 15° steps'],
  ['Padlock on the frame', 'Lock the proportions of the selection (resizing keeps the shape)'],
  ['Info panel', 'Type position, size and angle; align and distribute several objects'],
];

function openHelp() {
  const dlg = document.getElementById('helpDialog');
  if (!dlg) return;
  store.set('helpSeen', true);
  const list = document.getElementById('helpButtons');
  list.textContent = '';
  // os botões que existem nesta página, com o ícone, o nome e o que fazem (o mesmo texto da dica)
  for (const [name, b] of Object.entries(buttons)) {
    if (!SHORT[name]) continue; // botões de estilo copiado: não são fixos
    const row = document.createElement('div');
    row.className = 'hbtn';
    const ic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ic.setAttribute('viewBox', '0 0 50 50');
    ic.appendChild(icon(name));
    const tx = document.createElement('div');
    const strong = document.createElement('b');
    strong.textContent = SHORT[name];
    tx.append(strong, ' ' + (b.g.querySelector('title')?.textContent || ''));
    row.append(ic, tx);
    list.appendChild(row);
  }
  const fill = (id, rows) => {
    const t = document.getElementById(id);
    t.textContent = '';
    for (const [k, v] of rows) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'), b = document.createElement('td');
      a.textContent = k;
      b.textContent = v;
      tr.append(a, b);
      t.appendChild(tr);
    }
  };
  fill('helpKeys', HELP_KEYS);
  fill('helpGestures', HELP_GESTURES);
  document.getElementById('helpLabels').checked = S.labels;
  closePopup();
  dlg.showModal();
}
{
  const dlg = document.getElementById('helpDialog');
  dlg?.querySelector('[data-do="close"]')?.addEventListener('click', () => dlg.close());
  dlg?.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // tocar fora fecha
  document.getElementById('helpLabels')?.addEventListener('change', (e) => setLabels(e.target.checked));
}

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
