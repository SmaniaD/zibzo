// commands.js — estilo e comandos: o estilo dos objetos novos, apagar, copiar, agrupar, espelhar, combinar, ordem
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { boxCenter, fillLayers, flipPatch, layerIndex, lineFrame, localBox, textPaint } from '../shared.js';
import { clamp, store } from '../ui.js';
import { refreshStyles } from './styles-panel.js';
import { toast } from './chips.js';
import { deleteNode, leaveNodeEdit, nodesPatch } from './bezier.js';
import { linkCopies } from './connectors-ui.js';
import { canCombine, combineSeq, loadPaper, membersOf } from '../boolean.js';
import { selFrame } from './actions.js';
import { S, focus, r2, uid } from './state.js';
import { addNew, curLevel, focusSlots, isTexty, layerOf, newProps, usable } from './render.js';
import { beginTx, clone, current, exec, imgOps, isLive, memberSlot, pick, transient } from './ops.js';
import { queueOverlay, select, selected } from './selection.js';

// ------------------------------------------------------- estilo e criação

// formas fechadas aceitam preenchimento

export const fillable = (o) => o.type === 'text' || o.type === 'tex' || o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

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
export const opGaps = (s, filled) => {
  const out = {};
  for (const k of filled ? ['so', 'fa', 'pa'] : ['so']) if (s[k] !== undefined && s[k] < 1) out[k] = s[k];
  return out;
};
// as opacidades que o objeto mostra, separadas: o `op` (formato antigo, o objeto inteiro) multiplicado
export const opacities = (o) => {
  const op = o.op ?? 1, r = (v) => Math.round(v * 1000) / 1000;
  return { so: r((o.so ?? 1) * op), fa: r((o.fa ?? 1) * op), pa: r((o.pa ?? 1) * op) };
};
// a opacidade com que um rascunho (traço sendo desenhado) aparece
export const draftOp = (st) => (st.op ?? 1) * (st.so ?? 1);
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
export const samples = (ev) => {
  const list = ev.getCoalescedEvents?.();
  return list && list.length ? list : [ev];
};
