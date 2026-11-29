// palettes.js — paletas: o arranjo (quais existem, onde, que botões), arrastar botões e o menu
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { Panel, Strip, animate, clamp, el, setAttrs, spreadTabs, store, ui } from '../ui.js';
import { styleDefs } from './style-buttons.js';
import { objDefs, setGrid } from './object-buttons.js';
import { makeButtons, setCursor, setTool } from './cursor.js';
import { makeStylePanels, resetStyleGroups } from './styles-panel.js';
import { buildLayersPanel } from './levels-panel.js';
import { buildInfoPanel } from './info-panel.js';
import { buildResultPanel, buildShapesPanel, resultGrip, resultSize, shapesGrip, shapesSize } from './shapes-panel.js';
import { loadPaper } from '../boolean.js';
import { G, S, actionButtons, buttons, focus, panels, uid } from './state.js';
import { toast } from './chips.js';
import { awayHooks } from './keep-away.js';

// ---- arranjo das paletas: quais existem, onde estão e que botões cada uma tem.
// Fica guardado neste navegador (localStorage) e é regravado a cada mudança.

export function saveLayout() {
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
export const stripLen = (s) => stripSize(s.buttons.length, s.horizontal, s.cols)[0];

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

export function addStrip(st) {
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

export function removeStrip(s) {
  s.destroy();
  S.ui.strips = S.ui.strips.filter((x) => x !== s);
}

export function buildPalettes() {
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
export const PW = 212, STYLE_H = 630;
export function panelHomes() {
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

export function layoutPalettes() {
  for (const s of S.ui.strips) { s.layout(); s.clampToView(); }
  for (const p of Object.values(panels)) { p.refresh(); p.clampToView(); }
  spreadTabs(); // aletas que ficariam umas em cima das outras na janela deste tamanho
}

// Segurar um botão e arrastar: ele descola da paleta e segue o dedo. Solto em cima de
// outra paleta, entra nela (no lugar tracejado); solto no vazio, vira uma paleta nova.
export function liftAction(btn, e, stay = null) {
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

export function closePopup() {
  S.ui.popup?.remove();
  S.ui.popup = null;
}

export function openPopup(x, y, items, RW = 250) {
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
export function freeSpot(x0, y0, w, h) {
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
export function restoreLayout() {
  store.set('layout', null);
  applyLayout(defaultLayout());
  resetStyleGroups();
  const h = panelHomes();
  for (const [id, p] of Object.entries(panels)) { if (h[id]) p.home = h[id]; p.reset(); }
  saveLayout();
  toast('Default palettes restored');
}
