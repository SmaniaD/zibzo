// shape-options.js — opções das formas: setas, cantos, letras, polígono e texto virando formas
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { store } from '../ui.js';
import { LINE_HEIGHT, bezBox, boxCenter, fillLayers, gradBox, gradPts, localBox, rotatePoint, textFont, textPaint } from '../shared.js';
import { enterNodeEdit, hasPoints } from './bezier.js';
import { formulaPieces, textGlyphs } from '../export.js';
import { selUnits } from './info-panel.js';
import { keepAllAway, panelBack } from './keep-away.js';
import { S, panels, r2, uid } from './state.js';
import { isTexty, loadFont } from './render.js';
import { beginTx, clone, convertible, curveOps, exec, isPoly, isStar, pick, sidesPatch, transient } from './ops.js';
import { select, selected } from './selection.js';
import { styleFor } from './commands.js';
import { toast } from './chips.js';

// ---- setas: o que o painel Info escolhe
// sides: 'end' | 'start' | 'both' | 'none'; head: formato da ponta; thick: seta grossa (corpo
// com contorno e preenchimento, largura tw); bend: curvatura (0 reta, 0,3 curva, 1,2 circular);
// hs: tamanho da ponta em relação ao traço (1 = normal)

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
// só o que foge do padrão vai para o objeto novo
export const textStyleNew = () => ({ ...(S.text.font !== 'sans' ? { font: S.text.font } : {}), ...(S.text.bold ? { bold: true } : {}), ...(S.text.italic ? { italic: true } : {}) });
export function setTextStyle(key, val) {
  S.text[key] = val;
  store.set('text', S.text);
  const ops = selected().filter((o) => o.type === 'text' && textFont(o)[key === 'font' ? 'family' : key] !== val).map((o) => ({ k: 'set', id: o.id, p: { [key]: val } }));
  if (ops.length) exec(ops);
  panels.info?.refresh();
}
export const SIDES_MAX = 24; // a barra vai até aqui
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
  const keep = pick(o, ['layer', 'z', 'group', 'grot', 'slock', 'op', 'so', 'fa', 'pa', 'dash', 'dl', 'dg', 'cmp', 'bop', 'boff']);
  const paint = tp.legacy
    // (a letra de sempre é pintada na cor do traço, com a opacidade dele, `so`: na forma ela vira
    // o preenchimento, então a opacidade vai para o fundo, `fa`)
    ? { stroke: 'none', fill: tp.color, sw: DEFAULTS_SW, so: 1, fa: o.so ?? 1, pa: 1 }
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
        // radial: o mesmo centro. O degradê radial é uma elipse na proporção da caixa, e a caixa de
        // uma letra não tem a proporção da do texto: o raio acerta na direção em que o texto é bem
        // maior que o pedaço (na horizontal, numa letra de uma linha), onde as letras se espalham.
        // (Antes, a média das duas direções deixava as letras longe do centro na cor de fora.)
        const rr = gAbs.r * Math.max(gAbs.B.w / Math.max(b.w, 1), gAbs.B.h / Math.max(b.h, 1));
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

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initShapeOptions() {
  S.arrow = { sides: 'end', head: 'open', thick: false, tw: 14, bend: 0, hs: 1, ...store.get('arrow', null) };

  // ---- retângulo: raio dos cantos (o painel Info mostra a barra)
  S.rect = { rr: 0, ...store.get('rect', null) };

  // ---- texto: família da letra, negrito e itálico (o painel Info mostra os botões). Vale para os
  // textos selecionados e para os próximos que forem escritos.
  S.text = { font: 'sans', bold: false, italic: false, size: 24, ...store.get('text', null) };

  // ---- polígono regular: número de lados (o painel Info mostra a barra)
  S.poly = { n: 5, ...store.get('poly', null) };

  // estrela: número de pontas e profundidade (raio de dentro ÷ raio de fora)
  S.star = { n: 5, k: 0.5, ...store.get('star', null) };
}
