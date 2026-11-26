// shared.js — modelo do desenho, usado pelo navegador E pelo servidor.
//
// O desenho é um documento:
//   { v, layers: [ {id, name, visible, locked} ... ]   os NÍVEIS, do fundo para a frente:
//                                                      o último da lista é o nível 1
//        objects: { id: {id, type, layer, z, stroke, fill, sw, dash, op, ...geometria} } }
//
// Toda mudança é uma operação pequena (op). O servidor aplica as ops na ordem em
// que chegam e repassa aos outros; a última escrita vence, propriedade por
// propriedade (duas pessoas podem mexer no mesmo objeto: uma muda a cor, outra move).
//
//   {k:'add',  o}            cria (ou substitui) um objeto
//   {k:'set',  id, p}        altera propriedades
//   {k:'del',  id}           apaga
//   {k:'ladd', l, at}        cria nível na posição `at` da lista
//   {k:'lset', id, p}        nome / visível / bloqueada
//   {k:'ldel', id}           apaga o nível e seus objetos
//   {k:'lmove',id, to}       muda o nível de posição

export const MAX_OBJECTS = 20000;
export const MAX_LAYERS = 40;
export const FONT = 'Helvetica, Arial, sans-serif';
export const LINE_HEIGHT = 1.25;

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const isId = (v) => typeof v === 'string' && ID_RE.test(v);
export const isColor = (v) => typeof v === 'string' && COLOR_RE.test(v);
const num = (min = -1e7, max = 1e7) => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const bool = (v) => typeof v === 'boolean';
const paint = (v) => v === 'none' || isColor(v);
export const isPts = (v, max = 40000) =>
  Array.isArray(v) && v.length >= 2 && v.length <= max && v.length % 2 === 0 &&
  v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7);

// ---- fórmulas (LaTeX)
// A fórmula é guardada já desenhada: uma árvore de elementos SVG que o MathJax gerou
// no navegador de quem escreveu. Assim os outros (e o servidor, ao exportar) não
// precisam do MathJax. Como esse conteúdo vem de fora, cada nó e cada atributo é
// conferido contra uma lista do que é permitido.
//   mj = { vb: [x, y, largura, altura],  n: [ nó ... ] }     nó = [tag, {atributos}, filhos | "texto"]
const F_TAGS = new Set(['g', 'path', 'rect', 'svg', 'line', 'ellipse', 'circle', 'polygon', 'polyline', 'text']);
const F_NUM = /^[-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?$/;
const F_NUMS = /^[-+0-9.eE,\s]{0,5000}$/;
const F_PAINT = /^(?:none|#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,30})$/;
const F_ATTRS = {
  transform: /^[a-zA-Z0-9\s.,()+-]{0,300}$/,
  d: /^[MmLlHhVvCcSsQqTtAaZz0-9\s.,eE+-]{0,30000}$/,
  x: F_NUM, y: F_NUM, width: F_NUM, height: F_NUM, x1: F_NUM, y1: F_NUM, x2: F_NUM, y2: F_NUM,
  cx: F_NUM, cy: F_NUM, rx: F_NUM, ry: F_NUM, r: F_NUM,
  viewBox: F_NUMS, points: F_NUMS,
  fill: F_PAINT, stroke: F_PAINT,
  'stroke-width': F_NUM, 'stroke-dasharray': F_NUMS, 'stroke-linecap': /^(?:butt|round|square)$/,
  'font-size': /^[0-9.]{1,10}(?:px)?$/, 'font-family': /^[a-zA-Z0-9 ,-]{0,80}$/,
  'font-style': /^[a-z]{1,10}$/, 'font-weight': /^[a-z0-9]{1,10}$/,
};
export const FORMULA_TAGS = F_TAGS;
export const FORMULA_ATTRS = Object.keys(F_ATTRS);

export function isFormula(mj) {
  if (!mj || typeof mj !== 'object' || Object.keys(mj).length !== 2 || !Array.isArray(mj.vb) || !Array.isArray(mj.n)) return false;
  if (mj.vb.length !== 4 || !mj.vb.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7)) return false;
  if (mj.vb[2] <= 0 || mj.vb[3] <= 0) return false;
  let count = 0, chars = 0;
  const ok = (n, depth) => {
    if (!Array.isArray(n) || n.length !== 3 || !F_TAGS.has(n[0]) || depth > 80 || ++count > 6000) return false;
    const a = n[1];
    if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
    for (const k in a) {
      if (!Object.hasOwn(F_ATTRS, k) || typeof a[k] !== 'string' || !F_ATTRS[k].test(a[k])) return false;
      chars += a[k].length;
    }
    if (typeof n[2] === 'string') {
      chars += n[2].length;
      return n[0] === 'text' && n[2].length <= 300;
    }
    return n[0] !== 'text' && Array.isArray(n[2]) && n[2].every((c) => ok(c, depth + 1));
  };
  return mj.n.every((n) => ok(n, 0)) && chars <= 600000;
}

// Tipos de linha: traços e vãos em múltiplos da espessura (0 = ponto). As pontas são
// redondas, então cada traço ganha meia espessura de cada lado.
export const DASHES = {
  dash: [3, 3],
  longdash: [7, 3.5],
  shortdash: [1.5, 2.5],
  loose: [3, 6],
  dot: [0, 2.2],
  sparse: [0, 4.5],
  dashdot: [4, 2.5, 0, 2.5],
  dashdotdot: [4, 2.5, 0, 2.5, 0, 2.5],
  longshort: [7, 2.5, 2, 2.5],
};

export const HEADS = ['none', 'open', 'tri', 'dot', 'diamond', 'bar'];

export const HATCHES = ['solid', 'diag1', 'diag2', 'horiz', 'vert', 'cross', 'grid', 'dots', 'checker', 'zig'];

// Preenchimento em degradê: 'none' = cor lisa, 'linear' (na direção `gang`), 'radial' (do centro para a borda)
export const GRADS = ['none', 'linear', 'radial'];

export const BOPS = ['unite', 'subtract', 'intersect', 'exclude'];
const COMMON = {
  layer: isId,
  // Grupo: objetos com o mesmo `group` andam juntos ('' = sem grupo). O grupo não tem
  // registro próprio: é só esse vínculo.
  group: (v) => v === '' || isId(v),
  // Ângulo da moldura do grupo (graus), repetido em cada membro: depois de girar o grupo,
  // a moldura continua inclinada, como a de um objeto girado. Só a direção importa; o
  // tamanho e o centro saem dos membros.
  grot: num(-360, 360),
  // Cadeado de escala (o da moldura): true = as alças só ampliam por igual (x e y juntos). Num grupo, vai
  // repetido em cada membro, como o `grot`.
  slock: bool,
  // Forma combinada "viva" (unir/cruzar/subtrair sem perder as formas usadas): cada forma usada
  // continua no desenho, escondida, com `cmp` = id do resultado e `bop` = o que ela faz com as
  // de baixo dela (a de baixo de todas é a base). `boff` = fica fora da conta por enquanto.
  // O resultado é uma curva com `live: true`, refeita sempre que uma das formas muda.
  cmp: (v) => v === '' || isId(v),
  bop: (v) => BOPS.includes(v),
  boff: bool,
  // Preenchimento em duas camadas: o fundo (`fill`: cor lisa ou, com `grad`, degradê de `fill`
  // para `fill2` no ângulo `gang`) e, por cima, um padrão (`hatch`, com linhas a cada `hgap` px)
  // na cor `hcol`. `hcol` = '' é o formato antigo: o padrão usa a cor `fill` e não há fundo.
  hatch: (v) => HATCHES.includes(v),
  hgap: num(2, 200),
  hcol: (v) => v === '' || paint(v),
  grad: (v) => GRADS.includes(v),
  fill2: paint,
  gang: num(-360, 360),
  // Pontas do degradê, arrastadas no desenho: [x1, y1, x2, y2] em frações da caixa do objeto
  // (0 a 1 = de uma borda à outra; podem passar para fora). Linear: começo e fim. Radial: centro
  // e um ponto da borda. [] = automático (linear no ângulo `gang`, radial no meio da forma).
  gpts: (v) => Array.isArray(v) && (v.length === 0 || (v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 50))),
  z: num(-1e12, 1e12),
  stroke: paint,
  fill: paint,
  sw: num(0.1, 500),
  dash: (v) => v === 'solid' || Object.hasOwn(DASHES, v),
  op: num(0.02, 1),
};
const BOX = { x: num(), y: num(), w: num(0), h: num(0), rot: num(-360, 360) };
const PROPS = {
  // rr: raio dos cantos arredondados (0 = cantos vivos). Fica limitado a meia largura/altura.
  rect: { ...COMMON, ...BOX, rr: num(0, 1e5) },
  ellipse: { ...COMMON, ...BOX },
  path: { ...COMMON, ...BOX, pts: (v) => isPts(v) },
  // Curva de Bézier: `nodes` tem 6 números por nó — âncora (x, y), alça de entrada, alça de
  // saída — todos como pontos. Como no traço da caneta, mover/esticar muda só a caixa.
  bezier: {
    ...COMMON, ...BOX,
    nodes: (v) => isPts(v, 12000) && v.length >= 12 && v.length % 6 === 0,
    closed: bool,
    // Vários contornos numa curva só (o resultado de unir, subtrair ou cruzar formas, que pode
    // ter furos e pedaços soltos): quantos nós vai cada contorno, em ordem. Sem `parts` = um
    // contorno só. Um furo é o contorno que corre no sentido contrário ao de fora.
    parts: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 2000 && v.every((n) => Number.isInteger(n) && n >= 1),
    live: bool,
    // Polígono regular: número de lados (0 = curva comum). Os nós são os cantos; mudar o número
    // de lados refaz os nós. "Converter em forma" põe 0, e aí os pontos se editam como em qualquer curva.
    sides: (v) => Number.isInteger(v) && (v === 0 || (v >= 3 && v <= 100)),
    // Estrela: com `sides` = número de pontas, `star` = raio de dentro ÷ raio de fora (0 = polígono).
    // Os nós alternam ponta e vão, começando por uma ponta.
    star: (v) => v === 0 || (typeof v === 'number' && v >= 0.05 && v <= 0.99),
  },
  // Linha / seta. h1 e h2: ponta no começo e no fim. bend: curvatura (flecha do arco ÷ corda;
  // 0 = reta, acima de 0,5 o arco passa de meia volta). thick: largura do corpo de uma seta
  // grossa (0 = seta fina, só traço). `arrow` é o formato antigo: ponta aberta no fim.
  line: {
    ...COMMON, x1: num(), y1: num(), x2: num(), y2: num(), arrow: bool,
    h1: (v) => HEADS.includes(v), h2: (v) => HEADS.includes(v), bend: num(-5, 5), thick: num(0, 300), hs: num(0.2, 5),
  },
  text: {
    ...COMMON, x: num(), y: num(), rot: num(-360, 360), size: num(1, 5000),
    text: (v) => typeof v === 'string' && v.length <= 5000,
  },
  tex: {
    ...COMMON, x: num(), y: num(), rot: num(-360, 360), size: num(1, 5000),
    tex: (v) => typeof v === 'string' && v.length >= 1 && v.length <= 4000, // o código LaTeX
    mj: isFormula, // o desenho da fórmula
  },
};
const REQUIRED = {
  rect: ['x', 'y', 'w', 'h'],
  ellipse: ['x', 'y', 'w', 'h'],
  path: ['x', 'y', 'w', 'h', 'pts'],
  bezier: ['x', 'y', 'w', 'h', 'nodes'],
  line: ['x1', 'y1', 'x2', 'y2'],
  text: ['x', 'y', 'size', 'text'],
  tex: ['x', 'y', 'size', 'tex', 'mj'],
};
const DEFAULTS = { stroke: '#1e1e1e', fill: 'none', sw: 4, dash: 'solid', op: 1, z: 0 };

// propriedades de geometria de cada tipo (usadas para mover/redimensionar/desfazer)
export const GEO = {
  rect: ['x', 'y', 'w', 'h', 'rot'],
  ellipse: ['x', 'y', 'w', 'h', 'rot'],
  path: ['x', 'y', 'w', 'h', 'rot'],
  bezier: ['x', 'y', 'w', 'h', 'rot'],
  line: ['x1', 'y1', 'x2', 'y2'],
  text: ['x', 'y', 'size', 'rot'],
  tex: ['x', 'y', 'size', 'rot'],
};

export function cleanObject(o) {
  if (!o || typeof o !== 'object' || !isId(o.id) || !Object.hasOwn(PROPS, o.type)) return null;
  const spec = PROPS[o.type];
  const out = { id: o.id, type: o.type };
  for (const k in spec) {
    if (o[k] === undefined) continue;
    if (!spec[k](o[k])) return null;
    out[k] = o[k];
  }
  for (const k of REQUIRED[o.type]) if (out[k] === undefined) return null;
  if (out.layer === undefined) return null;
  for (const k in DEFAULTS) if (out[k] === undefined) out[k] = DEFAULTS[k];
  return out;
}

export function cleanPatch(type, p) {
  if (!p || typeof p !== 'object') return null;
  const spec = PROPS[type];
  const out = {};
  let n = 0;
  for (const k in p) {
    if (!Object.hasOwn(spec, k) || !spec[k](p[k])) return null;
    out[k] = p[k];
    n++;
  }
  return n ? out : null;
}

const LAYER_PROPS = {
  name: (v) => typeof v === 'string' && v.length >= 1 && v.length <= 60,
  visible: bool,
  locked: bool,
};

export function cleanLayer(l) {
  if (!l || typeof l !== 'object' || !isId(l.id)) return null;
  const out = { id: l.id, name: 'Level', visible: true, locked: false };
  for (const k in LAYER_PROPS) {
    if (l[k] === undefined) continue;
    if (!LAYER_PROPS[k](l[k])) return null;
    out[k] = l[k];
  }
  return out;
}

function cleanLayerPatch(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  let n = 0;
  for (const k in p) {
    if (!Object.hasOwn(LAYER_PROPS, k) || !LAYER_PROPS[k](p[k])) return null;
    out[k] = p[k];
    n++;
  }
  return n ? out : null;
}

export function newDoc() {
  return { v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: {} };
}

// Propriedades do desenho inteiro (op 'dset'). bg = cor de fundo: '#rrggbb' ou 'none'
// (transparente). Sem bg é o desenho de antes da opção: papel branco na tela, nada atrás
// no SVG/PDF/EPS/TikZ e branco no PNG/JPG.
// '' numa op tira a propriedade (volta ao padrão de antes: serve para desfazer).
const isBg = (v) => v === 'none' || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
const DOC_PROPS = { bg: (v) => v === '' || isBg(v) };
export const docBg = (doc) => (doc && isBg(doc.bg) ? doc.bg : '');

function cleanDocPatch(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  let n = 0;
  for (const k in p) {
    if (!Object.hasOwn(DOC_PROPS, k) || !DOC_PROPS[k](p[k])) return null;
    out[k] = p[k];
    n++;
  }
  return n ? out : null;
}

// Confere um documento lido do disco (ou recebido); devolve um documento válido.
export function cleanDoc(raw) {
  const doc = newDoc();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.layers)) return doc;
  const layers = [];
  const seen = new Set();
  for (const l of raw.layers.slice(0, MAX_LAYERS)) {
    const c = cleanLayer(l);
    if (c && !seen.has(c.id)) { seen.add(c.id); layers.push(c); }
  }
  if (layers.length) doc.layers = layers; else seen.add('base');
  if (isBg(raw.bg)) doc.bg = raw.bg;
  if (raw.objects && typeof raw.objects === 'object') {
    let n = 0;
    for (const id in raw.objects) {
      const o = cleanObject(raw.objects[id]);
      if (o && o.id === id && seen.has(o.layer) && n < MAX_OBJECTS) { doc.objects[id] = o; n++; }
    }
  }
  return doc;
}

export const layerIndex = (doc, id) => doc.layers.findIndex((l) => l.id === id);

// Aplica uma op. Devolve:
//   'ok'   aplicada
//   'gone' alvo não existe mais (corrida inofensiva: alguém apagou antes)
//   'bad'  inválida
export function applyOp(doc, op) {
  if (!op || typeof op !== 'object') return 'bad';
  switch (op.k) {
    case 'add': {
      const o = cleanObject(op.o);
      if (!o || layerIndex(doc, o.layer) < 0) return 'bad';
      if (!doc.objects[o.id] && Object.keys(doc.objects).length >= MAX_OBJECTS) return 'bad';
      doc.objects[o.id] = o;
      return 'ok';
    }
    case 'set': {
      if (!isId(op.id)) return 'bad';
      const o = doc.objects[op.id];
      if (!o) return 'gone';
      const p = cleanPatch(o.type, op.p);
      if (!p) return 'bad';
      if (p.layer !== undefined && layerIndex(doc, p.layer) < 0) return 'bad';
      Object.assign(o, p);
      return 'ok';
    }
    case 'del': {
      if (!isId(op.id)) return 'bad';
      if (!doc.objects[op.id]) return 'gone';
      delete doc.objects[op.id];
      return 'ok';
    }
    case 'ladd': {
      const l = cleanLayer(op.l);
      if (!l) return 'bad';
      if (layerIndex(doc, l.id) >= 0) return 'gone';
      if (doc.layers.length >= MAX_LAYERS) return 'bad';
      const at = Number.isInteger(op.at) ? Math.max(0, Math.min(doc.layers.length, op.at)) : doc.layers.length;
      doc.layers.splice(at, 0, l);
      return 'ok';
    }
    case 'lset': {
      const i = layerIndex(doc, op.id);
      if (i < 0) return 'gone';
      const p = cleanLayerPatch(op.p);
      if (!p) return 'bad';
      Object.assign(doc.layers[i], p);
      return 'ok';
    }
    case 'ldel': {
      const i = layerIndex(doc, op.id);
      if (i < 0) return 'gone';
      if (doc.layers.length <= 1) return 'bad';
      doc.layers.splice(i, 1);
      for (const id in doc.objects) if (doc.objects[id].layer === op.id) delete doc.objects[id];
      return 'ok';
    }
    case 'dset': {
      const p = cleanDocPatch(op.p);
      if (!p) return 'bad';
      for (const k in p) if (p[k] === '') delete doc[k]; else doc[k] = p[k];
      return 'ok';
    }
    case 'lmove': {
      const i = layerIndex(doc, op.id);
      if (i < 0) return 'gone';
      if (!Number.isInteger(op.to)) return 'bad';
      const to = Math.max(0, Math.min(doc.layers.length - 1, op.to));
      const [l] = doc.layers.splice(i, 1);
      doc.layers.splice(to, 0, l);
      return 'ok';
    }
    default:
      return 'bad';
  }
}

export const isLayerOp = (op) => op.k === 'ladd' || op.k === 'ldel' || op.k === 'lmove';

// ---------------------------------------------------------------- geometria

const boxCache = new WeakMap();
// caixa dos pontos originais de um traço (cacheada: os pontos nunca mudam no lugar)
export function ptsBox(pts) {
  let b = boxCache.get(pts);
  if (b) return b;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i] < x1) x1 = pts[i];
    if (pts[i] > x2) x2 = pts[i];
    if (pts[i + 1] < y1) y1 = pts[i + 1];
    if (pts[i + 1] > y2) y2 = pts[i + 1];
  }
  b = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  boxCache.set(pts, b);
  return b;
}

// ---- curvas de Bézier

// os trechos da curva: cada um é [p0x,p0y, c1x,c1y, c2x,c2y, p1x,p1y]
// Os contornos de uma curva: [{ s: primeiro nó, c: quantos nós }]. `parts` que não fecha a
// conta com os nós é ignorado (vira um contorno só). Com vários contornos, todos são fechados.
export function bezierRings(count, parts) {
  if (Array.isArray(parts) && parts.length > 1 && parts.reduce((a, b) => a + b, 0) === count) {
    let s = 0;
    return parts.map((c) => { const r = { s, c }; s += c; return r; });
  }
  return [{ s: 0, c: count }];
}

// os trechos (cúbicas) da curva, com os nós de onde cada um sai e chega
export function bezierSegRefs(count, closed, parts) {
  const rings = bezierRings(count, parts), shut = closed || rings.length > 1, out = [];
  rings.forEach(({ s, c }, r) => {
    for (let j = 0; j + 1 < c + (shut ? 1 : 0); j++) out.push({ a: s + j, b: s + ((j + 1) % c), r, j });
  });
  return out;
}

export function bezierSegments(n, closed, parts) {
  return bezierSegRefs(n.length / 6, closed, parts).map(({ a, b }) => {
    a *= 6; b *= 6;
    return [n[a], n[a + 1], n[a + 4], n[a + 5], n[b + 2], n[b + 3], n[b], n[b + 1]];
  });
}

export const cubicAt = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

const bezCache = new WeakMap();
// caixa justa da curva (pelos pontos extremos de cada trecho, não pelas alças)
export function bezBox(nodes, closed, parts) {
  const hit = bezCache.get(nodes);
  if (hit && hit.closed === !!closed && hit.parts === parts) return hit.box;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const see = (x, y) => { if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; };
  for (let i = 0; i < nodes.length; i += 6) see(nodes[i], nodes[i + 1]);
  for (const s of bezierSegments(nodes, closed, parts)) {
    for (const k of [0, 1]) { // eixo x, depois y: onde a derivada zera
      const p0 = s[k], p1 = s[2 + k], p2 = s[4 + k], p3 = s[6 + k];
      const a = p3 - 3 * p2 + 3 * p1 - p0, b = 2 * (p2 - 2 * p1 + p0), c = p1 - p0;
      const ts = [];
      if (Math.abs(a) < 1e-9) { if (Math.abs(b) > 1e-9) ts.push(-c / b); }
      else {
        const d = b * b - 4 * a * c;
        if (d >= 0) ts.push((-b + Math.sqrt(d)) / (2 * a), (-b - Math.sqrt(d)) / (2 * a));
      }
      for (const t of ts) {
        if (t > 0 && t < 1) see(cubicAt(s[0], s[2], s[4], s[6], t), cubicAt(s[1], s[3], s[5], s[7], t));
      }
    }
  }
  const box = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  bezCache.set(nodes, { closed: !!closed, parts, box });
  return box;
}

// nós na posição/tamanho atuais do objeto (sem a rotação, que vai no <g>)
export function bezierNodes(o) {
  const b = bezBox(o.nodes, o.closed, o.parts);
  const sx = b.w > 0 ? o.w / b.w : 1, sy = b.h > 0 ? o.h / b.h : 1;
  return o.nodes.map((v, i) => (i % 2 ? o.y + (v - b.y) * sy : o.x + (v - b.x) * sx));
}

export function bezierPath(n, closed, parts) {
  const rings = bezierRings(n.length / 6, parts), shut = closed || rings.length > 1;
  let d = '';
  for (const { s, c } of rings) {
    d += `M${r2(n[6 * s])} ${r2(n[6 * s + 1])}`;
    for (let j = 0; j + 1 < c + (shut ? 1 : 0); j++) {
      const a = 6 * (s + j), b = 6 * (s + ((j + 1) % c));
      d += `C${r2(n[a + 4])} ${r2(n[a + 5])} ${r2(n[b + 2])} ${r2(n[b + 3])} ${r2(n[b])} ${r2(n[b + 1])}`;
    }
    if (shut) d += 'Z';
  }
  return d;
}

// ---- linhas e setas

// pontas [começo, fim], aceitando o formato antigo (arrow: true = ponta aberta no fim)
export const lineHeads = (o) => [o.h1 ?? 'none', o.h2 ?? (o.arrow ? 'open' : 'none')];

// A linha central: um segmento, ou um arco de círculo que passa pelas duas pontas.
// Devolve o comprimento, `at(d)` = ponto a uma distância d do começo, e o ápice do arco.
export function lineCurve(o) {
  const dx = o.x2 - o.x1, dy = o.y2 - o.y1, c = Math.hypot(dx, dy);
  const ux = c ? dx / c : 1, uy = c ? dy / c : 0, nx = -uy, ny = ux;
  const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2, s = (o.bend || 0) * c;
  if (c < 1e-6 || Math.abs(s) < 1e-6) {
    return { len: c, arc: null, n: { x: nx, y: ny }, apex: { x: mx, y: my }, at: (d) => ({ x: o.x1 + ux * d, y: o.y1 + uy * d }) };
  }
  const r = (c * c / 4 + s * s) / (2 * Math.abs(s)), k = s - Math.sign(s) * r;
  const cx = mx + nx * k, cy = my + ny * k;
  const a1 = Math.atan2(o.y1 - cy, o.x1 - cx), a2 = Math.atan2(o.y2 - cy, o.x2 - cx), aA = Math.atan2(my + ny * s - cy, mx + nx * s - cx);
  const TAU = 2 * Math.PI, pos = (v) => ((v % TAU) + TAU) % TAU;
  const dir = pos(aA - a1) < pos(a2 - a1) ? 1 : -1; // sentido que vai do começo ao fim passando pelo ápice
  const theta = dir === 1 ? pos(a2 - a1) : pos(a1 - a2);
  return {
    len: theta * r, arc: { cx, cy, r, dir }, n: { x: nx, y: ny }, apex: { x: mx + nx * s, y: my + ny * s },
    at: (d) => { const a = a1 + (dir * d) / r; return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), a }; },
  };
}

// trecho da linha central entre as distâncias d0 e d1, como comandos de <path>
function curveTo(cv, d0, d1, k = 0, w = 0) {
  const p = offsetPoint(cv, d1, k, w);
  if (!cv.arc) return `L${r2(p.x)} ${r2(p.y)}`;
  const R = Math.max(0.01, cv.arc.r + (k * w) / 2);
  const large = Math.abs(d1 - d0) / cv.arc.r > Math.PI ? 1 : 0, sweep = (d1 > d0) === (cv.arc.dir === 1) ? 1 : 0;
  return `A${r2(R)} ${r2(R)} 0 ${large} ${sweep} ${r2(p.x)} ${r2(p.y)}`;
}

// ponto deslocado para um lado da linha central (k = +1 ou -1; no arco, +1 é o lado de fora)
function offsetPoint(cv, d, k = 0, w = 0) {
  const p = cv.at(d);
  if (!k) return p;
  if (!cv.arc) return { x: p.x + (cv.n.x * k * w) / 2, y: p.y + (cv.n.y * k * w) / 2 };
  const R = Math.max(0.01, cv.arc.r + (k * w) / 2);
  return { x: cv.arc.cx + R * Math.cos(p.a), y: cv.arc.cy + R * Math.sin(p.a) };
}

const pt = (p) => `${r2(p.x)} ${r2(p.y)}`;

// seta fina: o traço e, em cada ponta pedida, o desenho da ponta
function thinLine(o, cv, paintA) {
  const [h1, h2] = lineHeads(o), len = cv.len;
  // tamanho da ponta: proporcional à espessura do traço, vezes o ajuste da seta (hs; 1 = normal)
  const L = Math.min(Math.max(12, o.sw * 4) * (o.hs ?? 1), len * (h1 !== 'none' && h2 !== 'none' ? 0.45 : 0.9));
  const pull = (h) => (h === 'tri' ? L * 0.85 : h === 'diamond' ? L * 0.95 : 0); // ponta cheia: o traço para antes do bico
  const d0 = pull(h1), d1 = len - pull(h2);
  const els = [{ tag: 'path', a: { d: `M${pt(cv.at(d0))}${curveTo(cv, d0, d1)}`, ...paintA, fill: 'none' }, geo: ['d'] }];
  if (len < 0.5) return els;
  const solid = { ...paintA, 'stroke-dasharray': 'none' };
  for (const [h, tip, back] of [[h1, cv.at(0), cv.at(L)], [h2, cv.at(len), cv.at(len - L)]]) {
    if (h === 'none') continue;
    const d = Math.hypot(tip.x - back.x, tip.y - back.y) || 1, ux = (tip.x - back.x) / d, uy = (tip.y - back.y) / d;
    const P = (along, side) => pt({ x: tip.x - ux * along - uy * side, y: tip.y - uy * along + ux * side });
    if (h === 'open') {
      const a = L * Math.cos(0.5), b = L * Math.sin(0.5);
      els.push({ tag: 'path', a: { d: `M${P(a, b)}L${P(0, 0)}L${P(a, -b)}`, ...solid, fill: 'none' }, geo: ['d'] });
    } else if (h === 'tri') {
      els.push({ tag: 'path', a: { d: `M${P(0, 0)}L${P(L, L * 0.42)}L${P(L, -L * 0.42)}Z`, ...solid, fill: o.stroke }, geo: ['d'] });
    } else if (h === 'diamond') {
      els.push({ tag: 'path', a: { d: `M${P(0, 0)}L${P(L / 2, L * 0.32)}L${P(L, 0)}L${P(L / 2, -L * 0.32)}Z`, ...solid, fill: o.stroke }, geo: ['d'] });
    } else if (h === 'dot') {
      els.push({ tag: 'circle', a: { cx: r2(tip.x), cy: r2(tip.y), r: r2(L * 0.3), ...solid, fill: o.stroke }, geo: ['cx', 'cy', 'r'] });
    } else if (h === 'bar') {
      els.push({ tag: 'path', a: { d: `M${P(0, L * 0.45)}L${P(0, -L * 0.45)}`, ...solid, fill: 'none' }, geo: ['d'] });
    }
  }
  return els;
}

// seta grossa: um contorno fechado (corpo de largura `thick` + pontas em triângulo),
// que recebe traço e preenchimento como qualquer forma
function thickArrow(o, cv, paintA) {
  const [h1, h2] = lineHeads(o), has1 = h1 !== 'none', has2 = h2 !== 'none';
  const len = cv.len;
  // o corpo não pode ser mais largo do que a seta aguenta (seta curta, ou arco muito fechado)
  const w = Math.min(o.thick, len / 2.5, cv.arc ? cv.arc.r * 1.2 : Infinity);
  // ponta proporcional ao corpo, vezes o ajuste da seta (hs): comprimento, e quanto as asas passam do corpo
  const hs = o.hs ?? 1;
  const HL = Math.min(Math.max(w * 1.6, 12) * hs, len * (has1 && has2 ? 0.45 : 0.85)), HW = w * (0.5 + 0.75 * hs);
  const dS = has1 ? HL : 0, dE = has2 ? len - HL : len;
  // as duas "asas" e o bico de uma ponta; primeiro a asa do lado `k`
  const head = (tipD, baseD, k) => {
    const tip = cv.at(tipD), B = cv.at(baseD), side = offsetPoint(cv, baseD, 1, w);
    const d = Math.hypot(tip.x - B.x, tip.y - B.y) || 1;
    let nx = -(tip.y - B.y) / d, ny = (tip.x - B.x) / d;
    if (nx * (side.x - B.x) + ny * (side.y - B.y) < 0) { nx = -nx; ny = -ny; } // n aponta para o lado +1
    return `L${pt({ x: B.x + nx * HW * k, y: B.y + ny * HW * k })}L${pt(tip)}L${pt({ x: B.x - nx * HW * k, y: B.y - ny * HW * k })}`;
  };
  let d = `M${pt(offsetPoint(cv, dS, 1, w))}${curveTo(cv, dS, dE, 1, w)}`;
  if (has2) d += head(len, dE, 1);
  d += `L${pt(offsetPoint(cv, dE, -1, w))}${curveTo(cv, dE, dS, -1, w)}`;
  if (has1) d += head(0, dS, -1);
  return [{ tag: 'path', a: { d: d + 'Z', ...paintA }, geo: ['d'] }];
}

// quanto a ponta passa para fora da linha central (para a caixa do SVG exportado)
export function lineMargin(o) {
  const [h1, h2] = lineHeads(o), hs = o.hs ?? 1;
  if (o.thick > 0) return o.thick * (0.5 + 0.75 * hs) + o.sw / 2;
  return o.sw / 2 + (h1 !== 'none' || h2 !== 'none' ? Math.max(12, o.sw * 4) * hs * 0.5 : 0);
}

// Moldura da linha/seta: uma caixa deitada ao longo da corda (do começo ao fim) que envolve o
// desenho inteiro — arco, corpo grosso, pontas — com uma folga `pad`. Devolve o centro, o
// tamanho e o ângulo; é ela que recebe as alças de esticar e de girar.
export function lineFrame(o, pad = 0) {
  const dx = o.x2 - o.x1, dy = o.y2 - o.y1, c = Math.hypot(dx, dy);
  const ux = c > 1e-6 ? dx / c : 1, uy = c > 1e-6 ? dy / c : 0;
  const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2, hw = lineMargin(o), cv = lineCurve(o);
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const N = cv.arc ? 48 : 1;
  for (let i = 0; i <= N; i++) {
    const p = cv.at((cv.len * i) / N);
    // meia largura do desenho para cada lado, na direção perpendicular à curva
    const qx = cv.arc ? (p.x - cv.arc.cx) / cv.arc.r : cv.n.x, qy = cv.arc ? (p.y - cv.arc.cy) / cv.arc.r : cv.n.y;
    for (const k of [-1, 1]) {
      const X = p.x + qx * hw * k - mx, Y = p.y + qy * hw * k - my;
      const lx = X * ux + Y * uy, ly = -X * uy + Y * ux; // no referencial da corda
      if (lx < x1) x1 = lx; if (lx > x2) x2 = lx; if (ly < y1) y1 = ly; if (ly > y2) y2 = ly;
    }
  }
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  return {
    c: { x: mx + ux * cx - uy * cy, y: my + uy * cx + ux * cy },
    w: x2 - x1 + 2 * pad, h: y2 - y1 + 2 * pad, rot: (Math.atan2(uy, ux) * 180) / Math.PI,
  };
}

// Estica a linha/seta no referencial dela: fx ao longo da corda, fy para os lados. O
// comprimento segue fx; a largura do corpo grosso segue fy; a curvatura acompanha os dois
// (a flecha do arco cresce com fy, a corda com fx). O meio da corda fica onde está.
export function scaleLine(o, fx, fy) {
  const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2, hx = ((o.x2 - o.x1) / 2) * fx, hy = ((o.y2 - o.y1) / 2) * fx;
  const p = { x1: mx - hx, y1: my - hy, x2: mx + hx, y2: my + hy };
  if (o.bend) p.bend = Math.max(-4, Math.min(4, (o.bend * fy) / fx));
  if (o.thick > 0) p.thick = Math.max(1, Math.min(300, o.thick * fy));
  return p;
}

// O navegador mede texto de verdade; o servidor usa uma estimativa.
let textMeasurer = null;
export function setTextMeasurer(fn) { textMeasurer = fn; }

function textBox(o) {
  const m = textMeasurer && textMeasurer(o);
  if (m) return m;
  const lines = o.text.split('\n');
  let longest = 0;
  for (const l of lines) longest = Math.max(longest, l.length);
  return { x: o.x, y: o.y, w: Math.max(longest * o.size * 0.56, o.size * 0.3), h: lines.length * o.size * LINE_HEIGHT };
}

// caixa do objeto antes da rotação
export function localBox(o) {
  switch (o.type) {
    case 'line': {
      if (!o.bend) return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
      // seta curva: a caixa vem de pontos tomados ao longo do arco
      const cv = lineCurve(o);
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (let i = 0; i <= 32; i++) {
        const p = cv.at((cv.len * i) / 32);
        if (p.x < x1) x1 = p.x; if (p.x > x2) x2 = p.x; if (p.y < y1) y1 = p.y; if (p.y > y2) y2 = p.y;
      }
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    case 'text':
      return textBox(o);
    case 'tex': // o MathJax desenha com 1000 unidades por "em"
      return { x: o.x, y: o.y, w: (o.mj.vb[2] * o.size) / 1000, h: (o.mj.vb[3] * o.size) / 1000 };
    default:
      return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
}

export function rotatePoint(p, c, deg) {
  if (!deg) return { x: p.x, y: p.y };
  const a = (deg * Math.PI) / 180, s = Math.sin(a), co = Math.cos(a);
  const dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co };
}

export const boxCenter = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

// os 4 cantos já girados: nw, ne, se, sw
export function corners(o) {
  const b = localBox(o), c = boxCenter(b), r = o.rot || 0;
  return [
    rotatePoint({ x: b.x, y: b.y }, c, r),
    rotatePoint({ x: b.x + b.w, y: b.y }, c, r),
    rotatePoint({ x: b.x + b.w, y: b.y + b.h }, c, r),
    rotatePoint({ x: b.x, y: b.y + b.h }, c, r),
  ];
}

// caixa alinhada aos eixos que contém o objeto girado
export function aabb(o) {
  if (!o.rot) return localBox(o);
  const cs = corners(o);
  const xs = cs.map((p) => p.x), ys = cs.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function unionBox(a, b) {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

// raio dos cantos de um retângulo, já limitado ao que cabe nele
export const rectRadius = (o) => Math.max(0, Math.min(o.rr || 0, o.w / 2, o.h / 2));

// ---- espelhar
// Espelha o objeto numa reta que passa por c. A reta é um eixo da moldura de ângulo g (graus):
// axis 'x' = espelho horizontal (troca esquerda e direita: a reta é o eixo vertical da moldura),
// 'y' = espelho vertical (troca cima e baixo). Devolve as propriedades que mudam.
// Um objeto girado de r espelhado assim fica girado de 2g − r, com o desenho espelhado por
// dentro (no próprio referencial). Texto e fórmula só mudam de lugar e de ângulo: as letras
// não ficam ao contrário.
export function flipPatch(o, axis, c, g = 0) {
  const a = (g * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  const ref = (p) => {
    const dx = p.x - c.x, dy = p.y - c.y;
    let lx = dx * ux + dy * uy, ly = -dx * uy + dy * ux; // no referencial da moldura
    if (axis === 'x') lx = -lx; else ly = -ly;
    return { x: c.x + lx * ux - ly * uy, y: c.y + lx * uy + ly * ux };
  };
  const rd = (v) => Math.round(v * 100) / 100;
  const mirror = (r) => rd(((((2 * g - r + 180) % 360) + 360) % 360) - 180); // ângulo espelhado
  // a moldura do grupo também se espelha (num grupo sozinho, g = grot e ela fica igual)
  const gp = o.grot !== undefined ? { grot: mirror(o.grot) } : {};
  if (o.type === 'line') {
    const p1 = ref({ x: o.x1, y: o.y1 }), p2 = ref({ x: o.x2, y: o.y2 });
    const p = { x1: rd(p1.x), y1: rd(p1.y), x2: rd(p2.x), y2: rd(p2.y), ...gp };
    if (o.bend) p.bend = -o.bend; // o espelho inverte o lado para onde o arco se curva
    const k = axis === 'x' ? 0 : 1;
    if (o.gpts?.length === 4) p.gpts = o.gpts.map((v, i) => (i % 2 === k ? Math.round((1 - v) * 1e4) / 1e4 : v));
    if (o.grad === 'linear') { const ga = o.gang || 0; p.gang = rd(((((k ? -ga : 180 - ga) + 180) % 360) + 360) % 360 - 180); }
    return p;
  }
  const oc = boxCenter(localBox(o)), nc = ref(oc);
  const p = { x: rd(o.x + nc.x - oc.x), y: rd(o.y + nc.y - oc.y), rot: mirror(o.rot || 0), ...gp };
  const k = axis === 'x' ? 0 : 1; // índice par = x, ímpar = y
  if (o.type === 'path') {
    const b = ptsBox(o.pts), s = k ? 2 * b.y + b.h : 2 * b.x + b.w;
    p.pts = o.pts.map((v, i) => (i % 2 === k ? s - v : v));
  } else if (o.type === 'bezier') {
    const b = bezBox(o.nodes, o.closed, o.parts), s = k ? 2 * b.y + b.h : 2 * b.x + b.w;
    p.nodes = o.nodes.map((v, i) => (i % 2 === k ? s - v : v));
  }
  // hachura inclinada vira para o outro lado
  if (o.hatch === 'diag1') p.hatch = 'diag2';
  else if (o.hatch === 'diag2') p.hatch = 'diag1';
  // o degradê linear também se espelha (no referencial do objeto)
  if (o.grad === 'linear') { const ga = o.gang || 0; p.gang = rd(((((axis === 'x' ? 180 - ga : -ga) + 180) % 360) + 360) % 360 - 180); }
  if (o.gpts?.length === 4) p.gpts = o.gpts.map((v, i) => (i % 2 === k ? Math.round((1 - v) * 1e4) / 1e4 : v));
  return p;
}

// ---------------------------------------------------------- descrição em SVG

const r2 = (v) => Math.round(v * 100) / 100;

// O ladrilho (g × g) que, repetido, forma a hachura. Mesma forma de árvore das fórmulas:
// [tag, atributos, filhos].
export function hatchTile(kind, g, color) {
  const line = (d) => ['path', { d, stroke: color, 'stroke-width': r2(Math.min(4, Math.max(1, g * 0.14))), fill: 'none', 'stroke-linecap': 'square' }, []];
  const q = g / 4;
  const up = `M0 ${g}L${g} 0M${-q} ${q}L${q} ${-q}M${3 * q} ${5 * q}L${5 * q} ${3 * q}`; // ╱ (com as pontas que vazam dos cantos)
  const down = `M0 0L${g} ${g}M${-q} ${3 * q}L${q} ${5 * q}M${3 * q} ${-q}L${5 * q} ${q}`; // ╲
  switch (kind) {
    case 'diag1': return [line(up)];
    case 'diag2': return [line(down)];
    case 'horiz': return [line(`M0 ${g / 2}H${g}`)];
    case 'vert': return [line(`M${g / 2} 0V${g}`)];
    case 'cross': return [line(up + down)];
    case 'grid': return [line(`M0 ${g / 2}H${g}M${g / 2} 0V${g}`)];
    case 'dots': return [['circle', { cx: g / 2, cy: g / 2, r: r2(Math.max(0.8, g * 0.16)), fill: color }, []]];
    case 'checker': // xadrez: dois quadrados cheios por ladrilho
      return [['path', { d: `M0 0H${g / 2}V${g / 2}H0ZM${g / 2} ${g / 2}H${g}V${g}H${g / 2}Z`, fill: color, stroke: 'none' }, []]];
    case 'zig': return [line(`M0 ${3 * q}L${g / 2} ${q}L${g} ${3 * q}`)];
    default: return [];
  }
}

const canFill = (o) => o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

// As duas camadas do preenchimento de um objeto:
//   base: cor do fundo ('none' = sem fundo); grad: '' | 'linear' | 'radial'; c2: a outra cor do degradê
//   pat: tipo do padrão por cima ('' = nenhum); pcol: cor do padrão
export function fillLayers(o) {
  const hasPat = !!o.hatch && o.hatch !== 'solid';
  const old = hasPat && !o.hcol; // formato antigo: hachura na cor do preenchimento, sem fundo
  const base = old ? 'none' : o.fill;
  const pcol = hasPat ? (old ? o.fill : o.hcol) : 'none';
  const grad = base !== 'none' && (o.grad === 'linear' || o.grad === 'radial') && o.fill2 && o.fill2 !== 'none' ? o.grad : '';
  return { base, grad, c2: grad ? o.fill2 : base, pat: hasPat && pcol !== 'none' ? o.hatch : '', pcol };
}

// A caixa a que as pontas do degradê se referem (no espaço do objeto, antes da rotação). Na seta
// grossa, a linha do meio mais a largura do corpo e das pontas.
export function gradBox(o) {
  const b = localBox(o), m = o.type === 'line' ? lineMargin(o) : 0;
  return { x: b.x - m, y: b.y - m, w: Math.max(b.w + 2 * m, 1), h: Math.max(b.h + 2 * m, 1) };
}

// As pontas do degradê em frações da caixa: as do objeto ou, sem elas, as automáticas
// (linear: atravessa a caixa toda no ângulo `gang`; radial: do meio até a borda da elipse, ou
// até os cantos nas outras formas)
export function gradPts(o, kind = o.grad) {
  if (o.gpts?.length === 4) return o.gpts;
  if (kind === 'radial') return [0.5, 0.5, 0.5 + (o.type === 'ellipse' ? 0.5 : Math.SQRT1_2), 0.5];
  const b = gradBox(o), a = ((o.gang || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const he = (Math.abs(b.w * c) + Math.abs(b.h * s)) / 2;
  return [0.5 - (c * he) / b.w, 0.5 - (s * he) / b.h, 0.5 + (c * he) / b.w, 0.5 + (s * he) / b.h];
}

// Geometria do degradê, no espaço do objeto (antes da rotação: gira junto com ele).
//   linear: a reta (x1, y1) -> (x2, y2)
//   radial: círculo de raio 1 levado pela matriz m = [rx, 0, 0, ry, cx, cy] (elipse que acompanha
//   a proporção da caixa; o raio é a distância entre as pontas, em frações da caixa)
export function gradGeom(o, kind) {
  const b = gradBox(o), [u1, v1, u2, v2] = gradPts(o, kind);
  const x1 = b.x + u1 * b.w, y1 = b.y + v1 * b.h, x2 = b.x + u2 * b.w, y2 = b.y + v2 * b.h;
  if (kind === 'radial') {
    const r = Math.max(Math.hypot(u2 - u1, v2 - v1), 0.005);
    return { m: [r * b.w, 0, 0, r * b.h, x1, y1] };
  }
  if (Math.hypot(x2 - x1, y2 - y1) < 0.5) return { x1, y1, x2: x1 + 0.5, y2: y1 }; // pontas juntas: corte seco
  return { x1, y1, x2, y2 };
}

export function dashArray(o) {
  const d = Object.hasOwn(DASHES, o.dash) ? DASHES[o.dash] : null;
  return d ? d.map((v) => (v ? r2(v * o.sw) : 0.01)).join(' ') : 'none';
}

// pontos do traço na posição/tamanho atuais do objeto
export function pathPoints(o) {
  const b = ptsBox(o.pts);
  const sx = b.w > 0 ? o.w / b.w : 1, sy = b.h > 0 ? o.h / b.h : 1;
  const out = new Array(o.pts.length);
  for (let i = 0; i < o.pts.length; i += 2) {
    out[i] = o.x + (o.pts[i] - b.x) * sx;
    out[i + 1] = o.y + (o.pts[i + 1] - b.y) * sy;
  }
  return out;
}

// curva suave passando pelos pontos médios (quadráticas)
export function smoothPath(p) {
  const n = p.length / 2;
  if (n === 1) return `M${r2(p[0])} ${r2(p[1])}l0.01 0`;
  let d = `M${r2(p[0])} ${r2(p[1])}`;
  for (let i = 1; i < n - 1; i++) {
    const x = p[2 * i], y = p[2 * i + 1];
    d += `Q${r2(x)} ${r2(y)} ${r2((x + p[2 * i + 2]) / 2)} ${r2((y + p[2 * i + 3]) / 2)}`;
  }
  return d + `L${r2(p[2 * n - 2])} ${r2(p[2 * n - 1])}`;
}

// Descreve um objeto como elementos SVG:
//   { opacity, transform, els: [ {tag, a:{atributos}, geo:[atributos de geometria], lines?} ] }
// O navegador transforma isso em DOM; o servidor, em texto (exportação).
export function spec(o) {
  const paintA = {
    stroke: o.stroke,
    'stroke-width': o.sw,
    fill: o.fill,
    'stroke-dasharray': dashArray(o),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  const els = [];
  let under = null; // fundo que vai por baixo do padrão
  const fl = canFill(o) ? fillLayers(o) : null;
  if (fl) {
    paintA.fill = fl.base;
    if (fl.grad) {
      // Degradê: um <linearGradient>/<radialGradient> do próprio objeto
      const gg = gradGeom(o, fl.grad);
      const stops = [['stop', { offset: 0, 'stop-color': fl.base }, []], ['stop', { offset: 1, 'stop-color': fl.c2 }, []]];
      const a = fl.grad === 'radial'
        ? { id: `g-${o.id}`, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: 1, gradientTransform: `matrix(${gg.m.map((v) => +v.toFixed(4)).join(' ')})` }
        : { id: `g-${o.id}`, gradientUnits: 'userSpaceOnUse', x1: r2(gg.x1), y1: r2(gg.y1), x2: r2(gg.x2), y2: r2(gg.y2) };
      els.push({ tag: fl.grad === 'radial' ? 'radialGradient' : 'linearGradient', defs: true, geo: [], a, tree: stops, grad: { kind: fl.grad, c1: fl.base, c2: fl.c2, ...gg } });
      paintA.fill = `url(#g-${o.id})`;
    }
    if (fl.pat) {
      // Padrão: um <pattern> do próprio objeto, ancorado no canto dele (anda e gira junto).
      const g = o.hgap || 10;
      els.push({
        tag: 'pattern', defs: true, geo: [],
        a: { id: `h-${o.id}`, patternUnits: 'userSpaceOnUse', width: g, height: g, patternTransform: `translate(${r2(o.x ?? Math.min(o.x1, o.x2))} ${r2(o.y ?? Math.min(o.y1, o.y2))})` },
        tree: hatchTile(fl.pat, g, fl.pcol),
      });
      if (fl.base !== 'none') under = paintA.fill;
      paintA.fill = `url(#h-${o.id})`;
    }
  }
  switch (o.type) {
    case 'rect': {
      const rr = r2(rectRadius(o));
      els.push({ tag: 'rect', a: { x: r2(o.x), y: r2(o.y), width: r2(o.w), height: r2(o.h), rx: rr, ry: rr, ...paintA }, geo: ['x', 'y', 'width', 'height', 'rx', 'ry'] });
      break;
    }
    case 'ellipse':
      els.push({
        tag: 'ellipse',
        a: { cx: r2(o.x + o.w / 2), cy: r2(o.y + o.h / 2), rx: r2(o.w / 2), ry: r2(o.h / 2), ...paintA },
        geo: ['cx', 'cy', 'rx', 'ry'],
      });
      break;
    case 'path':
      els.push({ tag: 'path', a: { d: smoothPath(pathPoints(o)), ...paintA, fill: 'none' }, geo: ['d'] });
      break;
    case 'bezier':
      els.push({ tag: 'path', a: { d: bezierPath(bezierNodes(o), o.closed, o.parts), ...paintA, fill: o.closed ? paintA.fill : 'none' }, geo: ['d'] });
      break;
    case 'line': {
      const cv = lineCurve(o);
      els.push(...(o.thick > 0 && cv.len > 0.5 ? thickArrow(o, cv, paintA) : thinLine(o, cv, paintA)));
      break;
    }
    case 'text': {
      const lines = o.text.split('\n').map((t, i) => ({ x: r2(o.x), y: r2(o.y + o.size * (0.92 + LINE_HEIGHT * i)), t }));
      els.push({
        tag: 'text',
        a: { 'font-size': r2(o.size), 'font-family': FONT, fill: o.stroke === 'none' ? '#1e1e1e' : o.stroke, style: 'white-space:pre' },
        geo: [],
        lines,
      });
      break;
    }
  }
  if (under) {
    // fundo e padrão juntos: a mesma forma duas vezes, primeiro o fundo (sem traço), depois o padrão com o traço
    const i = els.findIndex((e) => !e.defs);
    if (i >= 0) els.splice(i, 0, { tag: els[i].tag, a: { ...els[i].a, fill: under, stroke: 'none' }, geo: els[i].geo, under: true });
  }
  if (o.type === 'tex') {
    const color = o.stroke === 'none' ? '#1e1e1e' : o.stroke;
    els.push({
      tag: 'g',
      a: {
        transform: `translate(${r2(o.x)} ${r2(o.y)}) scale(${+(o.size / 1000).toFixed(6)}) translate(${-o.mj.vb[0]} ${-o.mj.vb[1]})`,
        fill: color, stroke: color, 'stroke-width': 0,
      },
      geo: [],
      tree: o.mj.n,
    });
  }
  let transform;
  if (o.rot && o.type !== 'line') {
    const c = boxCenter(localBox(o));
    transform = `rotate(${r2(o.rot)} ${r2(c.x)} ${r2(c.y)})`;
  }
  return { opacity: o.op < 1 ? o.op : undefined, transform, els };
}

// members = false: sem as formas guardadas dentro de uma forma combinada (elas não aparecem
// no desenho nem nas exportações; só o resultado)
export function sortedObjects(doc, members = false) {
  const by = new Map(doc.layers.map((l) => [l.id, []]));
  for (const id in doc.objects) {
    const o = doc.objects[id];
    if (o.cmp && !members) continue;
    const arr = by.get(o.layer);
    if (arr) arr.push(o);
  }
  for (const arr of by.values()) arr.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
  return by;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const attrText = (a) => {
  let out = '';
  for (const k in a) out += ` ${k}="${esc(a[k])}"`;
  return out;
};
const treeText = ([tag, a, kids]) =>
  typeof kids === 'string' ? `<${tag}${attrText(a)}>${esc(kids)}</${tag}>`
    : kids.length ? `<${tag}${attrText(a)}>${kids.map(treeText).join('')}</${tag}>` : `<${tag}${attrText(a)}/>`;

// O desenho inteiro como um arquivo SVG (níveis viram <g>, que o Inkscape lê como camadas).
// A caixa do que é exportado: tudo o que está visível, mais uma margem, em números inteiros.
// É a mesma para todos os formatos (SVG, PDF, EPS, PNG, JPG), para que tenham o mesmo tamanho.
export function drawingBox(doc, margin = 20) {
  const by = sortedObjects(doc);
  let box = null;
  for (const l of doc.layers) {
    if (!l.visible) continue;
    for (const o of by.get(l.id)) {
      const b = aabb(o), m = o.type === 'text' || o.type === 'tex' ? 0 : o.type === 'line' ? lineMargin(o) : o.sw / 2;
      box = unionBox(box, { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
    }
  }
  if (!box) box = { x: 0, y: 0, w: 100, h: 100 };
  return { x: Math.floor(box.x - margin), y: Math.floor(box.y - margin), w: Math.ceil(box.w + 2 * margin), h: Math.ceil(box.h + 2 * margin) };
}

export function toSVG(doc, { margin = 20 } = {}) {
  const by = sortedObjects(doc);
  const { x, y, w, h } = drawingBox(doc, margin);
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">`,
  ];
  // fundo escolhido: um retângulo do tamanho da página, antes de tudo (fora dos níveis)
  const bg = docBg(doc);
  if (bg && bg !== 'none') out.push(`  <rect id="background" x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}"/>`);
  doc.layers.forEach((l, li) => {
    // nível 1 é o da frente, ou seja, o último a ser desenhado
    out.push(`  <g id="level-${esc(l.id)}" inkscape:groupmode="layer" inkscape:label="Level ${doc.layers.length - li}"${l.visible ? '' : ' display="none"'}>`);
    let open = ''; // grupo aberto: objetos vizinhos do mesmo grupo saem dentro de um <g>
    for (const o of by.get(l.id)) {
      const g = o.group || '';
      if (g !== open) {
        if (open) out.push('    </g>');
        if (g) out.push(`    <g data-group="${esc(g)}">`);
        open = g;
      }
      const s = spec(o);
      const ga = (s.opacity !== undefined ? ` opacity="${s.opacity}"` : '') + (s.transform ? ` transform="${s.transform}"` : '');
      const parts = s.els.map((e) => {
        const attrs = attrText(e.a);
        if (e.tree) return `<${e.tag}${attrs}>${e.tree.map(treeText).join('')}</${e.tag}>`;
        if (e.lines) {
          return `<text${attrs}>${e.lines.map((t) => `<tspan x="${t.x}" y="${t.y}">${esc(t.t)}</tspan>`).join('')}</text>`;
        }
        return `<${e.tag}${attrs}/>`;
      });
      out.push(ga || parts.length > 1 ? `    <g${ga}>${parts.join('')}</g>` : `    ${parts[0]}`);
    }
    if (open) out.push('    </g>');
    out.push('  </g>');
  });
  out.push('</svg>', '');
  return out.join('\n');
}
