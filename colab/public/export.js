// Mexendo — exportar em PDF e em EPS (PostScript encapsulado), vetoriais, sem bibliotecas.
//
// Os dois saem do mesmo lugar que o SVG: de `spec(o)`, que diz como cada objeto é desenhado.
// Primeiro o documento vira uma "cena" neutra (caminhos já em curvas de Bézier, cores em
// números, matrizes); depois cada formato escreve a cena na sua língua. Assim PDF e EPS têm
// as mesmas formas, na mesma ordem e no mesmo tamanho do SVG.
//
// Tamanho: 1 px do SVG vale 1/96 de polegada e 1 pt do PDF/EPS vale 1/72, então cada px vira
// 0,75 pt. A página tem exatamente a caixa do desenho (a mesma do SVG), sem papel sobrando.
//
// O que não tem como ser idêntico:
//   - texto usa a Helvetica padrão do PDF/PostScript (o SVG pede "Helvetica, Arial"), e só
//     os caracteres latinos (Windows-1252 no PDF, Latin-1 no EPS); o resto vira "?". Fórmulas
//     LaTeX não têm esse limite: já são contornos.
//   - EPS não tem transparência: a opacidade vira a cor misturada com branco.
//
// TikZ e LaTeX: o mesmo desenho escrito como uma tikzpicture. Aqui as fórmulas NÃO vão como
// contornos: vai o código LaTeX delas, para serem compostas pelo próprio documento, com as
// fontes dele; o texto comum também vira texto do LaTeX.
//
// Usado pelo servidor (/api/room/<nome>.pdf, .eps, .tikz e .tex) e pelo navegador (botão de baixar).

import { docBg, drawingBox, fillLayers, sortedObjects, spec } from './shared.js';

const PT = 0.75;

// ------------------------------------------------------------------ matrizes
// [a b c d e f]:  x' = a·x + c·y + e,  y' = b·x + d·y + f

const IDENT = [1, 0, 0, 1, 0, 0];
// mul(m, n): primeiro n, depois m (como dois transform="" seguidos no SVG)
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const isIdent = (m) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;

function parseTransform(str) {
  let m = IDENT;
  if (!str) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  for (let t; (t = re.exec(str));) {
    const v = t[2].trim().split(/[\s,]+/).map(Number);
    if (v.some((x) => !Number.isFinite(x))) continue;
    let n = IDENT;
    if (t[1] === 'matrix' && v.length === 6) n = v;
    else if (t[1] === 'translate') n = [1, 0, 0, 1, v[0], v[1] || 0];
    else if (t[1] === 'scale') n = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (t[1] === 'rotate') {
      const a = (v[0] * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), cx = v[1] || 0, cy = v[2] || 0;
      n = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    } else if (t[1] === 'skewX') n = [1, 0, Math.tan((v[0] * Math.PI) / 180), 1, 0, 0];
    else if (t[1] === 'skewY') n = [1, Math.tan((v[0] * Math.PI) / 180), 0, 1, 0, 0];
    m = mul(m, n);
  }
  return m;
}

// ---------------------------------------------------------------------- cores

const NAMED = {};
('aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,' +
  'blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,' +
  'chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,' +
  'darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,' +
  'darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,' +
  'darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,' +
  'dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,' +
  'gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,' +
  'indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,' +
  'lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,' +
  'lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,' +
  'lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,' +
  'mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,' +
  'mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,' +
  'oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,' +
  'paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,' +
  'purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,' +
  'seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,' +
  'snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,' +
  'wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32').split(',').forEach((e) => { const [k, v] = e.split(':'); NAMED[k] = v; });

// devolve [r, g, b] de 0 a 1, null para "sem pintura", ou undefined se não entendeu
function parseColor(v) {
  if (typeof v !== 'string') return undefined;
  v = v.trim().toLowerCase();
  if (v === 'none' || v === 'transparent') return null;
  let h = v[0] === '#' ? v.slice(1) : NAMED[v];
  if (!h || !/^[0-9a-f]+$/.test(h)) return undefined;
  if (h.length === 3 || h.length === 4) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6 && h.length !== 8) return undefined;
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

// ------------------------------------------------------------------- caminhos
// Tudo vira uma lista de ['M', x, y], ['L', x, y], ['C', x1, y1, x2, y2, x, y] e ['Z'].

// arco de elipse do SVG (rx ry giro grande sentido x y) em curvas de Bézier
function arcToCubics(x0, y0, rx, ry, phiDeg, large, sweep, x, y, out) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || (x0 === x && y0 === y)) { if (x0 !== x || y0 !== y) out.push(['L', x, y]); return; }
  const phi = (phiDeg * Math.PI) / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (k * rx * y1) / ry, cyp = (-k * ry * x1) / rx;
  const cx = cp * cxp - sp * cyp + (x0 + x) / 2, cy = sp * cxp + cp * cyp + (y0 + y) / 2;
  const ang = (ux, uy) => Math.atan2(uy, ux);
  const t1 = ang((x1 - cxp) / rx, (y1 - cyp) / ry);
  let dt = ang((-x1 - cxp) / rx, (-y1 - cyp) / ry) - t1;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), step = dt / n, t = (4 / 3) * Math.tan(step / 4);
  const P = (a) => [cx + rx * Math.cos(a) * cp - ry * Math.sin(a) * sp, cy + rx * Math.cos(a) * sp + ry * Math.sin(a) * cp];
  const D = (a) => [-rx * Math.sin(a) * cp - ry * Math.cos(a) * sp, -rx * Math.sin(a) * sp + ry * Math.cos(a) * cp];
  for (let i = 0; i < n; i++) {
    const a = t1 + i * step, b = a + step, p0 = P(a), p3 = P(b), d0 = D(a), d3 = D(b);
    out.push(['C', p0[0] + t * d0[0], p0[1] + t * d0[1], p3[0] - t * d3[0], p3[1] - t * d3[1], i === n - 1 ? x : p3[0], i === n - 1 ? y : p3[1]]);
  }
}

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function parsePath(d) {
  const out = [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, px = 0, py = 0, prev = '', cmd = '';
  const n = d.length;
  const skip = () => { while (i < n && (d[i] === ' ' || d[i] === ',' || d[i] === '\n' || d[i] === '\t' || d[i] === '\r')) i++; };
  const num = () => {
    skip();
    const m = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(d.slice(i, i + 40));
    if (!m) return NaN;
    i += m[0].length;
    return +m[0];
  };
  const flag = () => { skip(); const c = d[i]; if (c === '0' || c === '1') { i++; return +c; } return NaN; };
  while (i < n) {
    skip();
    if (i >= n) break;
    if (/[a-zA-Z]/.test(d[i])) cmd = d[i++];
    else if (!cmd) break;
    else if (cmd === 'M') cmd = 'L'; // pares que seguem um "M" são linhas
    else if (cmd === 'm') cmd = 'l';
    const C = cmd.toUpperCase(), rel = cmd !== C, need = ARGS[C];
    if (need === undefined) break;
    if (C === 'Z') { out.push(['Z']); x = sx; y = sy; prev = 'Z'; cmd = ''; continue; }
    const a = [];
    for (let k = 0; k < need; k++) a.push(C === 'A' && (k === 3 || k === 4) ? flag() : num());
    if (a.some((v) => Number.isNaN(v))) break;
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': x = a[0] + ox; y = a[1] + oy; sx = x; sy = y; out.push(['M', x, y]); break;
      case 'L': x = a[0] + ox; y = a[1] + oy; out.push(['L', x, y]); break;
      case 'H': x = a[0] + ox; out.push(['L', x, y]); break;
      case 'V': y = a[0] + oy; out.push(['L', x, y]); break;
      case 'C':
        out.push(['C', a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy, a[4] + ox, a[5] + oy]);
        px = a[2] + ox; py = a[3] + oy; x = a[4] + ox; y = a[5] + oy;
        break;
      case 'S': {
        const c1x = prev === 'C' ? 2 * x - px : x, c1y = prev === 'C' ? 2 * y - py : y;
        out.push(['C', c1x, c1y, a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy]);
        px = a[0] + ox; py = a[1] + oy; x = a[2] + ox; y = a[3] + oy;
        break;
      }
      case 'Q': case 'T': {
        const qx = C === 'Q' ? a[0] + ox : prev === 'Q' ? 2 * x - px : x, qy = C === 'Q' ? a[1] + oy : prev === 'Q' ? 2 * y - py : y;
        const ex = (C === 'Q' ? a[2] : a[0]) + ox, ey = (C === 'Q' ? a[3] : a[1]) + oy;
        out.push(['C', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
        px = qx; py = qy; x = ex; y = ey;
        break;
      }
      case 'A': arcToCubics(x, y, a[0], a[1], a[2], a[3], a[4], a[5] + ox, a[6] + oy, out); x = a[5] + ox; y = a[6] + oy; break;
    }
    prev = C === 'S' ? 'C' : C === 'T' ? 'Q' : C;
  }
  return out;
}

const KAPPA = 0.5522847498;
function ellipseSegs(cx, cy, rx, ry) {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [
    ['M', cx + rx, cy],
    ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
    ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
    ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
    ['Z'],
  ];
}

function shapeSegs(tag, a) {
  const N = (k) => +a[k] || 0;
  switch (tag) {
    case 'path': return parsePath(String(a.d || ''));
    case 'rect': {
      const x = N('x'), y = N('y'), w = N('width'), h = N('height');
      if (!(w > 0 && h > 0)) return [];
      // cantos arredondados (rx/ry): cada canto é um quarto de elipse em curva de Bézier
      const rx = Math.min(N('rx') || N('ry'), w / 2), ry = Math.min(N('ry') || N('rx'), h / 2);
      if (!(rx > 0 && ry > 0)) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
      const kx = rx * KAPPA, ky = ry * KAPPA, X = x + w, Y = y + h;
      return [
        ['M', x + rx, y], ['L', X - rx, y], ['C', X - rx + kx, y, X, y + ry - ky, X, y + ry],
        ['L', X, Y - ry], ['C', X, Y - ry + ky, X - rx + kx, Y, X - rx, Y],
        ['L', x + rx, Y], ['C', x + rx - kx, Y, x, Y - ry + ky, x, Y - ry],
        ['L', x, y + ry], ['C', x, y + ry - ky, x + rx - kx, y, x + rx, y], ['Z'],
      ];
    }
    case 'ellipse': return N('rx') > 0 && N('ry') > 0 ? ellipseSegs(N('cx'), N('cy'), N('rx'), N('ry')) : [];
    case 'circle': return N('r') > 0 ? ellipseSegs(N('cx'), N('cy'), N('r'), N('r')) : [];
    case 'line': return [['M', N('x1'), N('y1')], ['L', N('x2'), N('y2')]];
    case 'polygon': case 'polyline': {
      const v = String(a.points || '').trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      const out = [];
      for (let i = 0; i + 1 < v.length; i += 2) out.push([i ? 'L' : 'M', v[i], v[i + 1]]);
      if (tag === 'polygon' && out.length) out.push(['Z']);
      return out;
    }
    default: return [];
  }
}

// ----------------------------------------------------------------------- cena
// nós:  { t: 'q', m, clip?, kids }          salva o estado, aplica a matriz (e o recorte), desenha, restaura
//       { t: 'path', segs, fill, stroke, sw, dash, cap, join }     fill: null | [r,g,b] | { pat } | { grad }
//         grad: { kind: 'linear' | 'radial', c1, c2 ([r,g,b]), x1, y1, x2, y2 | m }  (no espaço do objeto)
//       { t: 'text', x, y, size, str, fill, font }
//       { t: 'alpha', op, kids }            um objeto com opacidade (o conjunto fica translúcido)

// estilo que um elemento SVG herda quando não diz nada
const SVG_DEFAULT = { fill: [0, 0, 0], stroke: null, sw: 1, dash: null, cap: 0, join: 0 };
const CAPS = { butt: 0, round: 1, square: 2 }, JOINS = { miter: 0, round: 1, bevel: 2 };

// paints: o que um fill="url(#id)" quer dizer (padrão ou degradê do próprio objeto)
function styleOf(a, inh, paints) {
  const s = { ...inh };
  if (a.fill !== undefined) {
    const u = typeof a.fill === 'string' && /^url\(#(.+)\)$/.exec(a.fill);
    if (u) { if (paints && paints[u[1]]) s.fill = paints[u[1]]; }
    else { const c = parseColor(a.fill); if (c !== undefined) s.fill = c; }
  }
  if (a.stroke !== undefined) { const c = parseColor(a.stroke); if (c !== undefined) s.stroke = c; }
  if (a['stroke-width'] !== undefined && Number.isFinite(+a['stroke-width'])) s.sw = +a['stroke-width'];
  if (a['stroke-dasharray'] !== undefined) {
    const v = String(a['stroke-dasharray']).trim().split(/[\s,]+/).map(Number);
    s.dash = v.length && v.every((n) => Number.isFinite(n) && n >= 0) && v.some((n) => n > 0) ? (v.length % 2 ? [...v, ...v] : v) : null;
  }
  if (a['stroke-linecap'] in CAPS) s.cap = CAPS[a['stroke-linecap']];
  if (a['stroke-linejoin'] in JOINS) s.join = JOINS[a['stroke-linejoin']];
  return s;
}

function pathNode(tag, a, st) {
  const segs = shapeSegs(tag, a);
  if (!segs.length) return null;
  const stroke = st.stroke && st.sw > 0 ? st.stroke : null;
  if (!st.fill && !stroke) return null;
  return { t: 'path', segs, fill: st.fill, stroke, sw: st.sw, dash: st.dash, cap: st.cap, join: st.join };
}

const fontOf = (a) => (/serif/i.test(a['font-family'] || '') && !/sans/i.test(a['font-family'] || '') ? 'F2' : 'F1');

// nó no formato [tag, atributos, filhos | "texto"] (fórmulas do MathJax e ladrilhos de hachura)
function treeNode([tag, a, kids], inh) {
  const st = styleOf(a, inh);
  if (a['font-size'] !== undefined && parseFloat(a['font-size']) > 0) st.size = parseFloat(a['font-size']);
  if (a['font-family'] !== undefined) st.font = fontOf(a);
  const m = parseTransform(a.transform);
  const wrap = (inner, extra) => (inner.length ? (isIdent(m) && !extra ? inner : [{ t: 'q', m, kids: inner, ...extra }]) : []);
  if (tag === 'g') return wrap(Array.isArray(kids) ? kids.flatMap((k) => treeNode(k, st)) : []);
  if (tag === 'svg') {
    // <svg> de dentro: uma janela (x, y, largura, altura) que mostra a viewBox inteira, sem
    // deformar, centrada, e corta o que passar
    const inner = Array.isArray(kids) ? kids.flatMap((k) => treeNode(k, st)) : [];
    const x = +a.x || 0, y = +a.y || 0, w = +a.width, h = +a.height;
    const vb = String(a.viewBox || '').trim().split(/[\s,]+/).map(Number);
    let vm = [1, 0, 0, 1, x, y], clip;
    if (w > 0 && h > 0) {
      clip = [x, y, w, h];
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
        const s = Math.min(w / vb[2], h / vb[3]);
        vm = [s, 0, 0, s, x + (w - vb[2] * s) / 2 - vb[0] * s, y + (h - vb[3] * s) / 2 - vb[1] * s];
      }
    }
    if (!inner.length) return [];
    return wrap([{ t: 'q', m: IDENT, clip, kids: [{ t: 'q', m: vm, kids: inner }] }]);
  }
  if (tag === 'text') {
    if (typeof kids !== 'string' || !kids || !st.fill || st.fill.pat) return [];
    return wrap([{ t: 'text', x: +a.x || 0, y: +a.y || 0, size: st.size || 16, str: kids, fill: st.fill, font: st.font || 'F1' }]);
  }
  const p = pathNode(tag, a, st);
  return p ? wrap([p]) : [];
}

function objectNode(o) {
  const s = spec(o);
  const kids = [];
  const paints = {};
  for (const e of s.els) {
    if (e.tag === 'pattern') {
      const g = +e.a.width, fl = fillLayers(o);
      // (kind e color servem ao TikZ, que redesenha a hachura linha por linha)
      paints[e.a.id] = { pat: { g, m: parseTransform(e.a.patternTransform), kids: e.tree.flatMap((k) => treeNode(k, SVG_DEFAULT)), kind: fl.pat, color: parseColor(fl.pcol) || [0, 0, 0] } };
      continue;
    }
    if (e.grad) {
      paints[e.a.id] = { grad: { ...e.grad, c1: parseColor(e.grad.c1) || [0, 0, 0], c2: parseColor(e.grad.c2) || [0, 0, 0] } };
      continue;
    }
    if (e.lines) {
      const fill = parseColor(e.a.fill) || [0, 0, 0];
      for (const l of e.lines) if (l.t) kids.push({ t: 'text', x: l.x, y: l.y, size: +e.a['font-size'], str: l.t, fill, font: 'F1' });
      continue;
    }
    if (e.tree) { kids.push(...treeNode([e.tag, e.a, e.tree], SVG_DEFAULT)); continue; }
    const p = pathNode(e.tag, e.a, styleOf(e.a, SVG_DEFAULT, paints));
    if (p) kids.push(p);
  }
  if (!kids.length) return null;
  const node = { t: 'q', m: parseTransform(s.transform), kids };
  if (o.type === 'tex') {
    // para quem exporta LaTeX: o código da fórmula e onde fica a linha de base dela
    const k = o.size / 1000;
    node.tex = { src: o.tex, x: o.x - o.mj.vb[0] * k, y: o.y - o.mj.vb[1] * k, size: o.size, fill: parseColor(o.stroke) || [0, 0, 0] };
  }
  return s.opacity !== undefined ? { t: 'alpha', op: s.opacity, kids: [node] } : node;
}

// o desenho inteiro: a caixa (a mesma do SVG) e os objetos na ordem em que são pintados
function scene(doc, margin) {
  const box = drawingBox(doc, margin), by = sortedObjects(doc), nodes = [];
  // fundo escolhido (doc.bg): um retângulo do tamanho da página, pintado antes de tudo.
  // Transparente ou sem escolha: nada atrás, como sempre foi.
  const bg = parseColor(docBg(doc)) || null;
  if (bg) {
    const { x, y, w, h } = box;
    nodes.push({ t: 'path', segs: [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']], fill: bg, stroke: null });
  }
  for (const l of doc.layers) {
    if (!l.visible) continue;
    for (const o of by.get(l.id)) { const n = objectNode(o); if (n) nodes.push(n); }
  }
  return { box, nodes, bg };
}

// Degradê no PDF/EPS: o dicionário do sombreamento (axial ou radial, cores nas pontas, sem
// cortar antes ou depois) e a matriz que leva o espaço dele para o de quem pinta.
// mix: ajuste das cores (o EPS mistura com branco para imitar a opacidade).
function shading(g, f, mix = (c) => c) {
  const fn = `<< /FunctionType 2 /Domain [0 1] /C0 [${mix(g.c1).map(f).join(' ')}] /C1 [${mix(g.c2).map(f).join(' ')}] /N 1 >>`;
  const coords = g.kind === 'radial' ? '0 0 0 0 0 1' : [g.x1, g.y1, g.x2, g.y2].map(f).join(' ');
  return `<< /ShadingType ${g.kind === 'radial' ? 3 : 2} /ColorSpace /DeviceRGB /Coords [${coords}] /Function ${fn} /Extend [true true] >>`;
}
const gradMatrix = (ctm, g) => (g.kind === 'radial' ? mul(ctm, g.m) : ctm);

// números sem notação científica e sem casas à toa
const f = (v) => String(+(+v).toFixed(3));
const f6 = (v) => String(+(+v).toFixed(6));
const mat = (m) => m.map(f6).join(' ');

// ------------------------------------------------------------------------ PDF

// Windows-1252 (a codificação WinAnsi do PDF): os caracteres fora do Latin-1
const CP1252 = { 0x20ac: 128, 0x201a: 130, 0x192: 131, 0x201e: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x2c6: 136, 0x2030: 137, 0x160: 138, 0x2039: 139, 0x152: 140, 0x17d: 142, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2dc: 152, 0x2122: 153, 0x161: 154, 0x203a: 155, 0x153: 156, 0x17e: 158, 0x178: 159 };
// para o EPS (Latin-1 puro): o parecido mais próximo
const LATIN1_NEAR = { 0x2018: 39, 0x2019: 39, 0x201c: 34, 0x201d: 34, 0x2013: 45, 0x2014: 45, 0x2022: 183, 0x2026: 46 };

// texto -> "(...)" com os bytes da codificação; tudo em ASCII, o resto em \ooo
function psString(str, table) {
  let out = '(';
  for (const ch of str) {
    const u = ch.codePointAt(0);
    let b = u === 9 ? 32 : u >= 32 && u < 127 ? u : u >= 160 && u <= 255 ? u : table[u];
    if (b === undefined) b = 63; // "?"
    if (b === 40 || b === 41 || b === 92) out += '\\' + String.fromCharCode(b);
    else if (b < 127) out += String.fromCharCode(b);
    else out += '\\' + b.toString(8).padStart(3, '0');
  }
  return out + ')';
}

function pdfPath(segs) {
  let s = '';
  for (const g of segs) {
    if (g[0] === 'M') s += `${f(g[1])} ${f(g[2])} m\n`;
    else if (g[0] === 'L') s += `${f(g[1])} ${f(g[2])} l\n`;
    else if (g[0] === 'C') s += `${f(g[1])} ${f(g[2])} ${f(g[3])} ${f(g[4])} ${f(g[5])} ${f(g[6])} c\n`;
    else s += 'h\n';
  }
  return s;
}

export function toPDF(doc, { margin = 20, title = 'drawing' } = {}) {
  const { box, nodes } = scene(doc, margin);
  const W = box.w * PT, H = box.h * PT;
  // do espaço do SVG (px, y para baixo) para o da página (pt, y para cima)
  const base = [PT, 0, 0, -PT, -box.x * PT, (box.y + box.h) * PT];

  const objs = []; // corpo de cada objeto do arquivo; o número é a posição + 1
  const add = (body) => objs.push(body);
  const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
  add(''); add(''); add(''); add(''); add(''); // 1 catálogo, 2 páginas, 3 página, 4 conteúdo, 5 recursos
  const RES = 5;
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); // 6 = F1
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>'); // 7 = F2
  const gs = new Map(), pats = [], forms = [];

  // `ctm`: matriz acumulada desde o espaço do SVG; a hachura precisa dela inteira, porque a
  // matriz de um padrão no PDF é contada a partir da página, não do ponto onde ele é usado
  const draw = (list, ctm) => {
    let s = '';
    for (const n of list) {
      if (n.t === 'q') {
        s += 'q\n';
        if (n.clip) s += `${n.clip.map(f).join(' ')} re W n\n`;
        if (!isIdent(n.m)) s += `${mat(n.m)} cm\n`;
        s += draw(n.kids, mul(ctm, n.m)) + 'Q\n';
      } else if (n.t === 'path') {
        if (n.fill && n.fill.pat) {
          const p = n.fill.pat;
          const id = add(stream(`/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ${f(p.g)} ${f(p.g)}] /XStep ${f(p.g)} /YStep ${f(p.g)} /Matrix [${mat(mul(base, mul(ctm, p.m)))}] /Resources << >>`, draw(p.kids, IDENT)));
          pats.push(id);
          s += `/Pattern cs /P${id} scn\n`;
        } else if (n.fill && n.fill.grad) {
          // degradê: um padrão de sombreamento (axial ou radial), preso ao espaço do objeto
          const id = add(`<< /PatternType 2 /Shading ${shading(n.fill.grad, f)} /Matrix [${mat(mul(base, gradMatrix(ctm, n.fill.grad)))}] >>`);
          pats.push(id);
          s += `/Pattern cs /P${id} scn\n`;
        } else if (n.fill) s += `${n.fill.map(f).join(' ')} rg\n`;
        if (n.stroke) s += `${n.stroke.map(f).join(' ')} RG ${f(n.sw)} w ${n.cap} J ${n.join} j [${n.dash ? n.dash.map(f).join(' ') : ''}] 0 d\n`;
        s += pdfPath(n.segs) + (n.fill && n.stroke ? 'B\n' : n.fill ? 'f\n' : 'S\n');
      } else if (n.t === 'text') {
        // o eixo y está invertido; a matriz do texto desvira as letras
        s += `BT /${n.font} ${f(n.size)} Tf ${n.fill.map(f).join(' ')} rg 1 0 0 -1 ${f(n.x)} ${f(n.y)} Tm ${psString(n.str, CP1252)} Tj ET\n`;
      }
    }
    return s;
  };

  // Na página: objetos opacos direto; um objeto translúcido vai num "formulário" que é um
  // grupo de transparência, pintado de uma vez com a opacidade (como o opacity de um <g>).
  let page = '', run = [];
  const flush = () => { if (run.length) { page += `q\n${mat(base)} cm\n${draw(run, IDENT)}Q\n`; run = []; } };
  for (const n of nodes) {
    if (n.t !== 'alpha') { run.push(n); continue; }
    flush();
    const key = f(n.op);
    if (!gs.has(key)) gs.set(key, add(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`));
    const id = add(stream(`/Type /XObject /Subtype /Form /BBox [0 0 ${f(W)} ${f(H)}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources ${RES} 0 R`, `q\n${mat(base)} cm\n${draw(n.kids, IDENT)}Q`));
    forms.push(id);
    page += `q /G${gs.get(key)} gs /X${id} Do Q\n`;
  }
  flush();

  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, '');
  const INFO = add(`<< /Title (${safe}) /Producer (Mexendo) >>`);
  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[1] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources ${RES} 0 R /Contents 4 0 R >>`;
  objs[3] = stream('', page);
  const dict = (prefix, ids) => ids.map((id) => `/${prefix}${id} ${id} 0 R`).join(' ');
  objs[4] = `<< /Font << /F1 6 0 R /F2 7 0 R >> /ExtGState << ${dict('G', [...gs.values()])} >> /Pattern << ${dict('P', pats)} >> /XObject << ${dict('X', forms)} >> >>`;

  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${INFO} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out; // só ASCII: pode ser gravado como texto
}

// ------------------------------------------------------------------------ EPS

export function toEPS(doc, { margin = 20, title = 'drawing' } = {}) {
  return epsOf(scene(doc, margin), title);
}

function epsOf({ box, nodes, bg }, title) {
  const W = box.w * PT, H = box.h * PT;
  const base = [PT, 0, 0, -PT, -box.x * PT, (box.y + box.h) * PT];
  // PostScript não tem transparência: a cor é misturada com o fundo (branco, se não houver
  // cor de fundo) na medida da opacidade
  const paper = bg || [1, 1, 1];
  const mix = (c, op) => c.map((v, i) => paper[i] * (1 - op) + op * v);
  const rgb = (c, op) => mix(c, op).map(f).join(' ');
  const path = (segs) => {
    let s = 'n\n';
    for (const g of segs) {
      if (g[0] === 'M') s += `${f(g[1])} ${f(g[2])} m\n`;
      else if (g[0] === 'L') s += `${f(g[1])} ${f(g[2])} l\n`;
      else if (g[0] === 'C') s += `${f(g[1])} ${f(g[2])} ${f(g[3])} ${f(g[4])} ${f(g[5])} ${f(g[6])} c\n`;
      else s += 'h\n';
    }
    return s;
  };
  const draw = (list, op) => {
    let s = '';
    for (const n of list) {
      if (n.t === 'alpha') s += draw(n.kids, op * n.op);
      else if (n.t === 'q') {
        s += 'gsave\n';
        if (n.clip) s += `${n.clip.map(f).join(' ')} rectclip\n`;
        if (!isIdent(n.m)) s += `[${mat(n.m)}] concat\n`;
        s += draw(n.kids, op) + 'grestore\n';
      } else if (n.t === 'path') {
        s += path(n.segs);
        let fill = '';
        if (n.fill && n.fill.pat) {
          const p = n.fill.pat;
          // o padrão fica preso ao espaço do objeto no momento em que é criado (gira junto)
          fill = `<< /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ${f(p.g)} ${f(p.g)}] /XStep ${f(p.g)} /YStep ${f(p.g)} /PaintProc { pop\n${draw(p.kids, op)}} >> [${mat(p.m)}] makepattern setpattern fill\n`;
        } else if (n.fill && n.fill.grad) {
          // degradê: recorta na forma e pinta o sombreamento (PostScript nível 3)
          const g = n.fill.grad;
          fill = `gsave clip [${mat(gradMatrix(IDENT, g))}] concat ${shading(g, f, (c) => mix(c, op))} shfill grestore\n`;
        } else if (n.fill) fill = `${rgb(n.fill, op)} rg fill\n`;
        const stroke = n.stroke ? `${rgb(n.stroke, op)} rg ${f(n.sw)} w ${n.cap} J ${n.join} j [${n.dash ? n.dash.map(f).join(' ') : ''}] 0 d stroke\n` : '';
        s += fill && stroke ? `gsave\n${fill}grestore\n${stroke}` : fill || stroke;
      } else if (n.t === 'text') {
        s += `gsave /${n.font} ${f(n.size)} selectfont ${rgb(n.fill, op)} rg ${f(n.x)} ${f(n.y)} translate 1 -1 scale 0 0 m ${psString(n.str, LATIN1_NEAR)} show grestore\n`;
      }
    }
    return s;
  };
  const latin = (name, as) => `/${name} findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding ISOLatin1Encoding def currentdict end /${as} exch definefont pop`;
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\%]/g, '');
  return [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${Math.ceil(W)} ${Math.ceil(H)}`,
    `%%HiResBoundingBox: 0 0 ${f(W)} ${f(H)}`,
    `%%Title: ${safe}`,
    '%%Creator: Mexendo',
    '%%LanguageLevel: 3', // nível 3 por causa dos degradês (shfill)
    '%%DocumentNeededResources: font Helvetica Times-Roman',
    '%%EndComments',
    '%%BeginProlog',
    '/n { newpath } bind def /m { moveto } bind def /l { lineto } bind def /c { curveto } bind def /h { closepath } bind def',
    '/rg { setrgbcolor } bind def /w { setlinewidth } bind def /J { setlinecap } bind def /j { setlinejoin } bind def /d { setdash } bind def',
    latin('Helvetica', 'F1'),
    latin('Times-Roman', 'F2'),
    '%%EndProlog',
    'gsave',
    `0 0 ${f(W)} ${f(H)} rectclip`,
    `[${mat(base)}] concat`,
    draw(nodes, 1) + 'grestore',
    'showpage',
    '%%EOF',
    '',
  ].join('\n');
}

// ----------------------------------------------------------------------- TikZ
// Uma tikzpicture com x = 0,75bp e y = -0,75bp: as coordenadas são os px do desenho (y para
// baixo, como no SVG) e o tamanho físico é o mesmo do PDF. As transformações (rotação etc.)
// já vão aplicadas nos números, para o arquivo não depender de nada além do TikZ básico.

const texColor = (c) => `{rgb,255:red,${Math.round(c[0] * 255)};green,${Math.round(c[1] * 255)};blue,${Math.round(c[2] * 255)}}`;
const TEX_ESC = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', _: '\\_', '%': '\\%', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}' };
// texto comum -> LaTeX: caracteres especiais escapados; espaços repetidos (e os do começo) preservados
const texText = (str) => str.replace(/[\\{}$&#_%^~<>|]/g, (c) => TEX_ESC[c]).replace(/\t/g, ' ').replace(/^ +| {2,}/g, (m) => '~'.repeat(m.length));

// As linhas (ou bolinhas, ou quadrados) de uma hachura que cobrem a caixa [x0, y0, x1, y1],
// no espaço do padrão: origem no canto do objeto, ladrilho de lado g. Mesma geometria de hatchTile.
function hatchShapes(kind, g, x0, y0, x1, y1) {
  const lines = [], polys = [], dots = [];
  const range = (a, b, f) => { for (let k = Math.ceil(a / g - 1e-9); k * g <= b + 1e-9; k++) f(k * g); };
  const H = () => range(y0 - g / 2, y1 - g / 2, (v) => lines.push([[x0, v + g / 2], [x1, v + g / 2]]));
  const V = () => range(x0 - g / 2, x1 - g / 2, (v) => lines.push([[v + g / 2, y0], [v + g / 2, y1]]));
  const up = () => range(x0 + y0, x1 + y1, (c) => lines.push([[c - y1, y1], [c - y0, y0]])); // ╱  x + y = c
  const down = () => range(x0 - y1, x1 - y0, (c) => lines.push([[c + y0, y0], [c + y1, y1]])); // ╲  x − y = c
  const cells = (f) => range(y0 - g, y1, (y) => range(x0 - g, x1, (x) => f(x, y)));
  switch (kind) {
    case 'horiz': H(); break;
    case 'vert': V(); break;
    case 'grid': H(); V(); break;
    case 'diag1': up(); break;
    case 'diag2': down(); break;
    case 'cross': up(); down(); break;
    case 'zig': range(y0 - g, y1, (y) => { const p = []; range(x0 - g, x1, (x) => p.push([x, y + 0.75 * g], [x + g / 2, y + 0.25 * g])); if (p.length) { p.push([p[p.length - 2][0] + g, y + 0.75 * g]); lines.push(p); } }); break;
    case 'dots': cells((x, y) => dots.push([x + g / 2, y + g / 2])); break;
    case 'checker': cells((x, y) => { for (const [a, b] of [[x, y], [x + g / 2, y + g / 2]]) polys.push([[a, b], [a + g / 2, b], [a + g / 2, b + g / 2], [a, b + g / 2]]); }); break;
    default:
  }
  return { lines, polys, dots };
}

export function toTikZ(doc, { margin = 20, title = 'drawing', standalone = false } = {}) {
  const { box, nodes } = scene(doc, margin);
  const n2 = (v) => String(+(+v).toFixed(2));
  const at = (m, x, y) => `(${n2(m[0] * x + m[2] * y + m[4])},${n2(m[1] * x + m[3] * y + m[5])})`;
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const bp = (v) => `${n2(v * PT)}bp`;
  const CAP = ['butt', 'round', 'rect'], JOIN = ['miter', 'round', 'bevel'];
  const pathOf = (segs, m) => {
    let s = '';
    for (const g of segs) {
      if (g[0] === 'M') s += (s ? ' ' : '') + at(m, g[1], g[2]);
      else if (g[0] === 'L') s += ` -- ${at(m, g[1], g[2])}`;
      else if (g[0] === 'C') s += ` .. controls ${at(m, g[1], g[2])} and ${at(m, g[3], g[4])} .. ${at(m, g[5], g[6])}`;
      else s += ' -- cycle';
    }
    return s;
  };
  const strokeOpts = (n, k) => {
    const o = [`draw=${texColor(n.stroke)}`, `line width=${bp(n.sw * k)}`];
    if (n.cap) o.push(`line cap=${CAP[n.cap]}`);
    if (n.join) o.push(`line join=${JOIN[n.join]}`);
    if (n.dash) o.push(`dash pattern=${n.dash.map((v, i) => `${i % 2 ? 'off' : 'on'} ${bp(v * k)}`).join(' ')}`);
    return o;
  };
  // texto e fórmulas: um nó preso pela linha de base, com o tamanho da fonte do desenho
  const textNode = (m, x, y, size, fill, body, family, pad) => {
    const rot = (-Math.atan2(m[1], m[0]) * 180) / Math.PI, fs = size * scaleOf(m) * PT;
    const opts = ['anchor=base west', 'inner sep=0pt', 'outer sep=0pt'];
    if (Math.abs(rot) > 0.005) opts.push(`rotate=${n2(rot)}`);
    opts.push(`text=${texColor(fill)}`, `font=\\fontsize{${n2(fs)}bp}{${n2(fs * 1.25)}bp}\\selectfont${family}`);
    return `${pad}\\node[${opts.join(', ')}] at ${at(m, x, y)} {${body}};\n`;
  };
  const draw = (list, ctm, pad) => {
    let s = '';
    for (const n of list) {
      if (n.t === 'alpha') {
        s += `${pad}\\begin{scope}[transparency group, opacity=${n2(n.op)}]\n${draw(n.kids, ctm, pad + '  ')}${pad}\\end{scope}\n`;
      } else if (n.t === 'q') {
        const m = mul(ctm, n.m);
        if (n.tex) { // a fórmula vai como LaTeX, não como contorno
          s += textNode(m, n.tex.x, n.tex.y, n.tex.size, n.tex.fill, `$\\displaystyle ${n.tex.src.replace(/\s*\n\s*/g, ' ').trim()}$`, '', pad);
        } else if (n.clip) {
          const [x, y, w, h] = n.clip;
          s += `${pad}\\begin{scope}\n${pad}  \\clip ${at(ctm, x, y)} -- ${at(ctm, x + w, y)} -- ${at(ctm, x + w, y + h)} -- ${at(ctm, x, y + h)} -- cycle;\n${draw(n.kids, m, pad + '  ')}${pad}\\end{scope}\n`;
        } else s += draw(n.kids, m, pad);
      } else if (n.t === 'path') {
        const d = pathOf(n.segs, ctm), k = scaleOf(ctm);
        if (n.fill && n.fill.pat) {
          // hachura: recorta na forma e risca por dentro; depois o contorno por cima
          const p = n.fill.pat, pm = mul(ctm, p.m), ox = p.m[4], oy = p.m[5];
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const g of n.segs) for (let i = 1; i + 1 < g.length; i += 2) { x0 = Math.min(x0, g[i] - ox); x1 = Math.max(x1, g[i] - ox); y0 = Math.min(y0, g[i + 1] - oy); y1 = Math.max(y1, g[i + 1] - oy); }
          const cells = ((x1 - x0) / p.g + 2) * ((y1 - y0) / p.g + 2), heavy = p.kind === 'dots' || p.kind === 'checker' || p.kind === 'zig';
          if (!(cells > 0) || (heavy ? cells : Math.sqrt(cells)) > 20000) {
            s += `${pad}% hatch too dense to draw piece by piece: shown as a tint\n${pad}\\fill[fill=${texColor(p.color)}, fill opacity=0.3] ${d};\n`;
          } else {
            const sh = hatchShapes(p.kind, p.g, x0, y0, x1, y1), lw = Math.min(4, Math.max(1, p.g * 0.14)), c = texColor(p.color), in2 = pad + '  ';
            s += `${pad}\\begin{scope}\n${in2}\\clip ${d};\n`;
            for (let i = 0; i < sh.lines.length; i += 60) s += `${in2}\\draw[draw=${c}, line width=${bp(lw * k)}] ${sh.lines.slice(i, i + 60).map((l) => l.map((q) => at(pm, q[0], q[1])).join(' -- ')).join(' ')};\n`;
            for (let i = 0; i < sh.polys.length; i += 60) s += `${in2}\\fill[fill=${c}] ${sh.polys.slice(i, i + 60).map((l) => l.map((q) => at(pm, q[0], q[1])).join(' -- ') + ' -- cycle').join(' ')};\n`;
            const r = Math.max(0.8, p.g * 0.16);
            for (let i = 0; i < sh.dots.length; i += 60) s += `${in2}\\fill[fill=${c}] ${sh.dots.slice(i, i + 60).map((q) => `${at(pm, q[0], q[1])} circle[radius=${bp(r * k)}]`).join(' ')};\n`;
            s += `${pad}\\end{scope}\n`;
          }
          if (n.stroke) s += `${pad}\\path[${strokeOpts(n, k).join(', ')}] ${d};\n`;
        } else if (n.fill && n.fill.grad) {
          // degradê: o sombreamento do TikZ, que se ajusta à caixa da forma. Linear: mesmo ângulo,
          // mas o começo e o fim são as bordas da caixa; radial: circular (aproximação)
          const g = n.fill.grad, o = [];
          if (g.kind === 'radial') o.push(`inner color=${texColor(g.c1)}`, `outer color=${texColor(g.c2)}`);
          else {
            const v = [g.x2 - g.x1, g.y2 - g.y1], dx = ctm[0] * v[0] + ctm[2] * v[1], dy = ctm[1] * v[0] + ctm[3] * v[1];
            const ang = (Math.atan2(dy, dx) * 180) / Math.PI; // na tela (y para baixo)
            o.push(`bottom color=${texColor(g.c1)}`, `top color=${texColor(g.c2)}`, `shading angle=${n2(-ang - 90)}`);
          }
          if (n.stroke) o.push(...strokeOpts(n, k));
          s += `${pad}\\path[${o.join(', ')}] ${d};\n`;
        } else {
          const o = n.fill ? [`fill=${texColor(n.fill)}`] : [];
          if (n.stroke) o.push(...strokeOpts(n, k));
          s += `${pad}\\path[${o.join(', ')}] ${d};\n`;
        }
      } else if (n.t === 'text') {
        s += textNode(ctm, n.x, n.y, n.size, n.fill, texText(n.str), n.font === 'F2' ? '\\rmfamily' : '\\sffamily', pad);
      }
    }
    return s;
  };
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[%\\{}]/g, '');
  const picture = [
    `\\begin{tikzpicture}[x=${PT}bp, y=-${PT}bp]`,
    `  % the page: same box as the SVG and PDF exports (${box.w} x ${box.h} px = ${n2(box.w * PT)} x ${n2(box.h * PT)} bp)`,
    `  \\useasboundingbox (${box.x},${box.y}) rectangle (${box.x + box.w},${box.y + box.h});`,
    draw(nodes, IDENT, '  ') + '\\end{tikzpicture}',
  ].join('\n');
  if (!standalone) {
    return [
      `% ${safe} - drawn with Mexendo. A TikZ picture: \\input{this file} in a document with \\usepackage{tikz}`,
      '% (and amsmath/amssymb if it has formulas). Text and formulas are typeset by your document, in its fonts;',
      '% the fonts must be scalable to any size: load lmodern (or fix-cm) if LaTeX warns about font sizes.',
      picture, '',
    ].join('\n');
  }
  return [
    `% ${safe} - drawn with Mexendo. Compile with pdflatex (or xelatex): the PDF has exactly the size of the drawing.`,
    '\\documentclass[tikz, border=0pt]{standalone}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage{lmodern}  % scalable fonts: text and formulas at the exact size of the drawing',
    '\\usepackage{helvet}   % plain text in Helvetica, as on the screen (remove to use the default sans serif)',
    '\\usepackage{amsmath, amssymb}',
    '\\begin{document}',
    picture,
    '\\end{document}', '',
  ].join('\n');
}

// -------------------------------------------------------------- LaTeX + PSfrag
// Duas peças: um EPS do desenho em que cada linha de texto e cada fórmula virou uma etiqueta
// curta (texto PostScript de verdade, "tx1", "eq2"...), e um .tex standalone que inclui esse
// EPS e troca cada etiqueta, com \psfrag, pelo texto ou pela fórmula composta pelo LaTeX. O
// usuário afina à mão fonte, tamanho e posição de cada \psfrag.
// Posição: o ponto de referência é o começo da linha de base, dos dois lados ([Bl][Bl]): é
// onde o texto da tela começa. A rotação não precisa ir no \psfrag: ele herda a inclinação
// com que a etiqueta foi escrita no PostScript.

export function toPSfrag(doc, { margin = 20, title = 'drawing', name = 'drawing' } = {}) {
  const sc = scene(doc, margin);
  const paper = sc.bg || [1, 1, 1];
  const labels = [];
  const n2 = (v) => String(+(+v).toFixed(2));
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  // troca, numa cópia da cena, cada texto e cada fórmula por uma etiqueta
  const walk = (list, ctm, op) => list.map((n) => {
    if (n.t === 'alpha') return { ...n, kids: walk(n.kids, ctm, op * n.op) };
    if (n.t === 'text') {
      const tag = `tx${labels.length + 1}`;
      labels.push({ tag, kind: 'text', str: n.str, m: ctm, size: n.size, fill: n.fill, op, font: n.font });
      return { ...n, str: tag };
    }
    if (n.t !== 'q') return n;
    const m = mul(ctm, n.m);
    if (n.tex) {
      const tag = `eq${labels.length + 1}`;
      labels.push({ tag, kind: 'tex', str: n.tex.src, m, size: n.tex.size, fill: n.tex.fill, op });
      return { ...n, kids: [{ t: 'text', x: n.tex.x, y: n.tex.y, size: n.tex.size, str: tag, fill: n.tex.fill, font: 'F1' }] };
    }
    return { ...n, kids: walk(n.kids, m, op) };
  });
  const eps = epsOf({ ...sc, nodes: walk(sc.nodes, IDENT, 1) }, title);

  const frags = labels.map((l) => {
    const c = l.fill.map((v, i) => paper[i] * (1 - l.op) + l.op * v);
    const fs = l.size * scaleOf(l.m) * PT;
    const font = `\\fontsize{${n2(fs)}bp}{${n2(fs * 1.25)}bp}\\selectfont`;
    const body = l.kind === 'tex' ? `$\\displaystyle ${l.str.replace(/\s*\n\s*/g, ' ').trim()}$` : `${l.font === 'F2' ? '\\rmfamily' : '\\sffamily'} ${texText(l.str)}`;
    const what = l.kind === 'tex' ? 'formula' : 'text';
    return `% ${what}\n\\psfrag{${l.tag}}[Bl][Bl]{\\color${texColorArg(c)}${font} ${body}}`;
  });
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[%\\{}]/g, '');
  const tex = [
    `% ${safe} - drawn with Mexendo. LaTeX + PSfrag: ${name}.eps has short tags (tx1, eq2, ...) where`,
    '% the texts and formulas go; each \\psfrag below replaces one tag by text typeset by LaTeX.',
    '% Edit them freely: \\psfrag{tag}[where on the LaTeX text][where on the tag][scale][rotation]{text}.',
    '% The reference point Bl = baseline, left (as on the screen); B,t,b,c x l,r,c also work.',
    '%',
    '% PSfrag does not work with pdflatex directly. Compile with latex + dvips + ps2pdf:',
    `%   latex ${name}.tex && dvips ${name}.dvi && ps2pdf ${name}.ps`,
    '% The page comes out with exactly the size of the drawing (do not use dvips -E: it gets the box wrong).',
    '% dvips may warn that Helvetica is "not in the mapping file": harmless, the tags are all replaced.',
    '% For pdflatex, the auto-pst-pdf package runs these steps for you (pdflatex -shell-escape).',
    '\\documentclass[border=0pt]{standalone}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage{lmodern}  % scalable fonts: text and formulas at the exact size of the drawing',
    '\\usepackage{helvet}   % plain text in Helvetica, as on the screen (remove to use the default sans serif)',
    '\\usepackage{amsmath, amssymb}',
    '\\usepackage{xcolor}',
    '\\usepackage{graphicx}',
    '\\usepackage{psfrag}',
    '\\begin{document}',
    ...frags,
    `\\includegraphics{${name}.eps}`,
    '\\end{document}', '',
  ].join('\n');
  return { eps, tex };
}
const texColorArg = (c) => `[RGB]{${c.map((v) => Math.round(v * 255)).join(',')}}`;

// Um .zip sem compressão (só "guardado"), para baixar vários arquivos de uma vez.
// files: [{ name, data: string (ASCII/UTF-8) | Uint8Array }] -> Uint8Array
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0;
  const now = new Date(), dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)), dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate());
  for (const f of files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, nm = enc.encode(f.name);
    let crc = 0xffffffff;
    for (const b of data) crc = CRC[(crc ^ b) & 0xff] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const head = (sig, extra) => {
      const h = new DataView(new ArrayBuffer(extra ? 46 : 30));
      let i = 0;
      const u32 = (v) => { h.setUint32(i, v, true); i += 4; }, u16 = (v) => { h.setUint16(i, v, true); i += 2; };
      u32(sig); if (extra) u16(20); u16(20); u16(0x800); u16(0); u16(dt); u16(dd); u32(crc); u32(data.length); u32(data.length); u16(nm.length); u16(0);
      if (extra) { u16(0); u16(0); u16(0); u32(0); u32(off); }
      return new Uint8Array(h.buffer);
    };
    const local = head(0x04034b50, false);
    parts.push(local, nm, data);
    central.push(head(0x02014b50, true), nm);
    off += local.length + nm.length + data.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
