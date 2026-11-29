// ops.js — operações: mudar o desenho, desfazer/refazer, imagens, formas combinadas vivas, polígono, converter em forma
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { queueOverlay, select, selected, selectionChanged } from './selection.js';
import { applyBg } from './theme.js';
import { showInfo } from './shape-options.js';
import { GEO, applyOp, bezBox, bezierNodes, boxCenter, imageOf, layerIndex, localBox, rectRadius, rotatePoint } from '../shared.js';
import { ghDot } from './cloud.js';
import { queueShapesPanel } from './shapes-panel.js';
import { dataURLBlob } from '../images.js';
import { linkOps, relinkMoved } from './connectors-ui.js';
import { net } from './net.js';
import { toast } from './chips.js';
import { clamp } from '../ui.js';
import { nodesPatch } from './bezier.js';
import { compoundShape, loadPaper, membersOf } from '../boolean.js';
import { S, focus, pageUrl, r2, room } from './state.js';
import { curLevel, drawObject, inFocus, layerOf, metrics, nodeFor, nodes, placeObject, setLevel, showHide, syncFocus, syncLayers } from './render.js';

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

export function apply(op) {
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
export function imgLook(id) {
  const im = imageOf(S.doc, id) || seenImages.get(id);
  if (!im) return null;
  seenImages.set(id, im);
  let u = imgURLs.get(id);
  if (!u) { u = URL.createObjectURL(dataURLBlob(im.d)); imgURLs.set(id, u); }
  return { href: u, w: im.w, h: im.h };
}
// as ops que põem no desenho as imagens que estes objetos usam e que ele ainda não tem
export function imgOps(objs) {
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
export function sidesPatch(o, n, k = o.star || 0) {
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
export function curveOps(o) {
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
export function memberSlot() {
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
