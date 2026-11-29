// editor/state.js — o estado do editor, que todas as partes importam.
//
// As referências da página ($, svg, G), a sala e o modo (lidos do endereço), o estado S
// (o desenho, a seleção, o estilo, S.ui com o gesto em andamento...), a vista (zoom e
// deslocamento) e a lista das ferramentas. Só define coisas: quem liga tudo é o app.js.

import { aabb, newDoc, unionBox } from '../shared.js';
import { clamp, store } from '../ui.js';
import { updateChips } from './chips.js';
import { queueOverlay } from './selection.js';
import { inFocus, layerOf } from './render.js';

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
  // sendo digitado, a curva em construção, o menu aberto... Fica num objeto só para que todos os
  // módulos vejam e mudem o mesmo valor (uma variável importada não pode ser mudada por quem importa).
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
    pickingLock: false, // cadeado tocado sem seleção: o próximo toque num objeto o trava (ou destrava, se já estava travado)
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
