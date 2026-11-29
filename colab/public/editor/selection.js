// selection.js — seleção: selecionar, a moldura com as alças, a alça PDF e as alças do degradê
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { clamp, el, store } from '../ui.js';
import { queueShapesPanel } from './shapes-panel.js';
import { showInfo } from './shape-options.js';
import { fillable, opacities } from './commands.js';
import { refreshStyles } from './styles-panel.js';
import { GEO, boxCenter, corners, fillLayers, gradBox, gradPts, lineCurve, lineFrame, lineHeads, localBox, nibOf, rotatePoint, textFont } from '../shared.js';
import { selectionDoc, selectionObjects } from './clipboard.js';
import { fontFiles, toPDF } from '../export.js';
import { toast, updateFocusChip } from './chips.js';
import { updateGeoFields } from './info-panel.js';
import { drawBezierMarks } from './bezier.js';
import { selFrame } from './actions.js';
import { magnets } from './connectors-ui.js';
import { BLUE, G, S, focus, panels, r2, room, toScreen, toWorld } from './state.js';
import { fontsReady, isTexty, layerOf, loadFonts, usable } from './render.js';
import { beginTx, exec, isPoly, transient } from './ops.js';

// --------------------------------------------------------------- seleção

// Quem é de um grupo traz o grupo inteiro: tocar em um seleciona todos.

export let ov; // valem depois do initSelection()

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
export function placePdfHandle() {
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

export function toggleScaleLock() {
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
export function gradAction(which, e) {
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
export const framePad = () => 22 / S.view.k;
export const LINE_KEYS = ['x1', 'y1', 'x2', 'y2', 'bend', 'thick', 'c1', 'c2'];
export const geoKeys = (o) => (o.type === 'line' ? LINE_KEYS : GEO[o.type]);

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

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initSelection() {
  ov = { guides: el('g', { class: 'nohit' }, G.overlay), sel: el('g', null, G.overlay), marquee: el('g', { class: 'nohit' }, G.overlay), cursors: el('g', { class: 'nohit' }, G.overlay) };
}
