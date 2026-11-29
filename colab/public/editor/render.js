// render.js — desenhar na tela: objetos viram elementos SVG, destaque de nível, aba de isolamento
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { FONTS, fontFaceCSS, fontsUsed, layerIndex, localBox, nibOf, setTextMeasurer, sortedObjects, spec, textFont } from '../shared.js';
import { clamp, el, setAttrs, store } from '../ui.js';
import { queueOverlay, select } from './selection.js';
import { memberLook, queueShapesPanel } from './shapes-panel.js';
import { exec, imgLook, isLive, memberSlot } from './ops.js';
import { canCombine, membersOf } from '../boolean.js';
import { net } from './net.js';
import { nextZ } from './commands.js';
import { toast } from './chips.js';
import { applyBg } from './theme.js';
import { G, S, focus, pageUrl, panels, params, r2, room, uid } from './state.js';

// --------------------------------------------------- objetos -> elementos

export const nodes = new Map(); // id do objeto -> <g>
const layerNodes = new Map(); // id da camada -> <g>
export const metrics = new Map(); // medidas reais dos textos, relativas ao tamanho da fonte
const fontSig = (o) => { const f = textFont(o); return `${f.family}${f.bold ? 'b' : ''}${f.italic ? 'i' : ''}`; };

export const layerOf = (id) => S.doc.layers[layerIndex(S.doc, id)];
function remeasureTexts() {
  for (const o of Object.values(S.doc.objects)) if (o.type === 'text' && nodes.has(o.id)) { metrics.delete(o.id); drawObject(o, nodes.get(o.id)); }
  queueOverlay();
}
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
export function loadFont(file) {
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
export const dimmed = (layerId) => hl.on && layerId !== S.layer;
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

export function showHide(o, g) {
  if (focus?.shape && o.id === focus.id) { g.classList.add('nopick'); g.style.opacity = '0.3'; }
  const want = inFocus(o) ? '' : 'none';
  if (g.style.display === want) return false;
  g.style.display = want;
  return want === ''; // acabou de aparecer
}

// Acompanha o objeto aberto: o grupo dele pode nascer, mudar ou sumir (aqui ou em outra aba).
export function syncFocus() {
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
export function focusSlots(n, front = true, skip = new Set()) {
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

export function nodeFor(o) {
  let g = nodes.get(o.id);
  if (!g) {
    g = el('g', { 'data-id': o.id });
    g._id = o.id;
    nodes.set(o.id, g);
  }
  return g;
}

// põe o <g> na camada certa, na ordem de z (empate: id)
export function placeObject(o, g) {
  const L = layerNodes.get(o.layer);
  if (!L) return;
  g._z = o.z;
  let ref = null;
  for (const c of L.children) {
    if (c !== g && (c._z > o.z || (c._z === o.z && c._id > o.id))) { ref = c; break; }
  }
  L.insertBefore(g, ref);
}

export function syncLayers() {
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

export function renderAll() {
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

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initRender() {
  // As fontes que vêm com o editor (public/fonts): o navegador só baixa as que algum texto usa.
  // Quando uma chega, os textos são medidos de novo (antes, a medida era da fonte de reserva).
  document.head.appendChild(document.createElement('style')).textContent = fontFaceCSS((id) => `fonts/${id}.otf`);
  document.fonts?.addEventListener('loadingdone', remeasureTexts);

  setTextMeasurer((o) => {
    const m = metrics.get(o.id);
    if (!m || m.text !== o.text || m.font !== fontSig(o)) return null;
    return { x: o.x + m.rx * o.size, y: o.y + m.ry * o.size, w: m.rw * o.size, h: m.rh * o.size };
  });
}
