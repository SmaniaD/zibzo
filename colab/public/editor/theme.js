// theme.js — tema da interface e cor de fundo do desenho
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { clamp, el, store, ui } from '../ui.js';
import { setLabels } from './lock-help.js';
import { aabb, bezBox, docBg } from '../shared.js';
import { $, G, S, actionButtons, colorpick, focus, r2, toWorld, uid } from './state.js';
import { addNew, drawObject, newProps } from './render.js';
import { exec, pushUndo, regularNodes, transient } from './ops.js';
import { net } from './net.js';
import { select } from './selection.js';
import { activeLayerOK } from './commands.js';
import { toast } from './chips.js';
import { lineStyle } from './shape-options.js';
import { GRID, alignPoint, alignTargets, clearGuides, drawGuides, snapPt } from './snap.js';
import { openPopup, restoreLayout } from './palettes.js';

// ---- tema da interface (as cores estão em variáveis no index.html; aqui só se troca o nome).
// O tema muda botões, painéis e etiquetas; papel, grade e desenho são iguais em todos.
// (o antigo 'classic', laranja, saiu; quem o tinha salvo cai no Dark, o padrão)

const THEMES = [['dark', 'Dark'], ['pro', 'Professional'], ['pastel', 'Pastel'], ['ocean', 'Ocean']];

export function setTheme(id) {
  S.theme = THEMES.some((t) => t[0] === id) ? id : 'dark';
  document.documentElement.setAttribute('data-theme', S.theme);
  store.set('theme', S.theme);
}

export function themeMenu() {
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

export function applyBg() {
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

export function bgMenu() {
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

export function setSnap(mode, say) {
  S.snap = GRID[mode] ? mode : 'off';
  store.set('snap', S.snap);
  const b = actionButtons.snap;
  if (b) { b.setIcon(S.snap === 'major' ? 'snapMajor' : 'snap'); b.setActive(S.snap !== 'off'); }
  if (say) toast(S.snap === 'minor' ? 'Snap to grid: small squares' : S.snap === 'major' ? 'Snap to grid: large squares' : 'Snap to grid: off');
}

export function snapAngle(from, to) {
  const a = Math.atan2(to.y - from.y, to.x - from.x), len = Math.hypot(to.x - from.x, to.y - from.y);
  const s = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
  return { x: from.x + Math.cos(s) * len, y: from.y + Math.sin(s) * len };
}

// o que um polígono ou estrela novo leva (com o que está escolhido no painel Info)
export const polyProps = (tool) => (tool === 'star'
  ? { closed: true, sides: S.star.n, star: S.star.k, nodes: regularNodes(S.star.n, 0, 1, undefined, 100, S.star.k) }
  : { closed: true, sides: S.poly.n, nodes: regularNodes(S.poly.n) });

export function shapeAction(tool, e, start) {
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
export function rdpKeep(pts, eps) {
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
export function simplify(pts, eps) {
  const keep = rdpKeep(pts, eps), out = [];
  for (let i = 0; i < keep.length; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}
