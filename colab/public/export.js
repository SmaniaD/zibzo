// zibzo — exportar em PDF e em EPS (PostScript encapsulado), vetoriais, sem bibliotecas.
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

import { FONTS, UNI2SYM, charWidth, docBg, drawingBox, faceId, fillLayers, hatchDot, hatchWidth, imageLookup, imageOf, setFormulaFlattener, sortedObjects, spec, textFont, textPaint } from './shared.js';
import { unzlibSync, zlibSync } from './vendor/fflate/fflate.js';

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

// As peças de uma fórmula como contornos, para "converter em formas": uma por elemento do
// desenho do MathJax (cada símbolo, cada traço de fração), no espaço do objeto antes da
// rotação. color: a cor própria da peça (\color{...}), ou null = a da fórmula.
// segs no formato de shapeSegs (M, L, C, Z); as linhas viram retângulos da espessura delas.
export function formulaPieces(o) {
  const out = [];
  const k = o.size / 1000;
  const top = mul([1, 0, 0, 1, o.x, o.y], mul([k, 0, 0, k, 0, 0], [1, 0, 0, 1, -o.mj.vb[0], -o.mj.vb[1]]));
  const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const walk = ([tag, a, kids], m, color, sw) => {
    m = mul(m, parseTransform(a.transform));
    // (a cor vai como #rrggbb: o \color do MathJax pode vir com nome, "red", que o desenho não aceita)
    if (a.fill !== undefined) { const c = parseColor(a.fill); if (c !== undefined) color = c ? '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('') : null; }
    if (a['stroke-width'] !== undefined && Number.isFinite(+a['stroke-width'])) sw = +a['stroke-width'];
    if (tag === 'g') { if (Array.isArray(kids)) for (const c of kids) walk(c, m, color, sw); return; }
    if (tag === 'svg') {
      const x = +a.x || 0, y = +a.y || 0, w = +a.width, h = +a.height;
      const vb = String(a.viewBox || '').trim().split(/[\s,]+/).map(Number);
      let vm = [1, 0, 0, 1, x, y];
      if (w > 0 && h > 0 && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
        const sc = Math.min(w / vb[2], h / vb[3]);
        vm = [sc, 0, 0, sc, x + (w - vb[2] * sc) / 2 - vb[0] * sc, y + (h - vb[3] * sc) / 2 - vb[1] * sc];
      }
      if (Array.isArray(kids)) for (const c of kids) walk(c, mul(m, vm), color, sw);
      return;
    }
    if (tag === 'text') return;
    let segs = shapeSegs(tag, a);
    if (tag === 'line' || tag === 'polyline') {
      // traço sem área: vira uma faixa da espessura dele
      if (!(sw > 0) || segs.length < 2) return;
      const [, x1, y1] = segs[0], [, x2, y2] = segs[segs.length - 1], len = Math.hypot(x2 - x1, y2 - y1);
      if (!len) return;
      const nx = (-(y2 - y1) / len) * (sw / 2), ny = ((x2 - x1) / len) * (sw / 2);
      segs = [['M', x1 + nx, y1 + ny], ['L', x2 + nx, y2 + ny], ['L', x2 - nx, y2 - ny], ['L', x1 - nx, y1 - ny], ['Z']];
    }
    if (!segs.length) return;
    const t = segs.map((g) => {
      if (g[0] === 'Z') return g;
      const r = [g[0]];
      for (let i = 1; i + 1 < g.length; i += 2) r.push(...ap(m, g[i], g[i + 1]));
      return r;
    });
    out.push({ segs: t, color });
  };
  for (const n of o.mj.n) walk(n, top, null, 0);
  return out;
}

// a fórmula inteira como um caminho só, para shared.js desenhar a fórmula com estilo
const nf = (v) => String(Math.round(v * 100) / 100);
setFormulaFlattener((mj) => formulaPieces({ mj, size: 1000, x: 0, y: 0 }).map((p) => p.segs.map((g) => g[0] + g.slice(1).map(nf).join(' ')).join('')).join(''));

// ----------------------------------------------------------------------- cena
// nós:  { t: 'q', m, clip?, kids }          salva o estado, aplica a matriz (e o recorte), desenha, restaura
//       { t: 'path', segs, fill, stroke, sw, dash, cap, join }     fill: null | [r,g,b] | { pat } | { grad }
//         grad: { kind: 'linear' | 'radial', c1, c2 ([r,g,b]), x1, y1, x2, y2 | m }  (no espaço do objeto)
//       { t: 'text', x, y, size, str, fill, font, stroke?, sw, dash, cap, join, pair? }
//         fill como o do path (cor, { pat }, { grad } ou null = vazada); stroke = contorno das letras.
//         pair: metade de um par fundo + padrão (o mesmo texto duas vezes)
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

// As 12 fontes padrão do PDF/PostScript e as de símbolos (nenhuma precisa ir dentro do
// arquivo). O nome curto (F1...) é o do recurso no PDF e da fonte no EPS; F1 e F2 continuam
// Helvetica e Times. Fsymbol também dá os gregos e símbolos que a fonte do texto não tem.
const PS_FONTS = {
  F1: 'Helvetica', F2: 'Times-Roman', F3: 'Helvetica-Bold', F4: 'Helvetica-Oblique', F5: 'Helvetica-BoldOblique',
  F6: 'Times-Bold', F7: 'Times-Italic', F8: 'Times-BoldItalic', F9: 'Courier', F10: 'Courier-Bold', F11: 'Courier-Oblique', F12: 'Courier-BoldOblique',
};
const SYM_FONTS = { Fsymbol: 'Symbol', Fdingbats: 'ZapfDingbats' };
// As fontes que vêm com o editor (public/fonts/<id>.otf e .pfa): nome da fonte; a padrão
// parecida, usada quando o arquivo não veio; caixa, subida, descida, altura das maiúsculas,
// inclinação, haste e marcas, para o FontDescriptor do PDF. Gerado dos próprios arquivos.
const FACES = {
  'palatino-r': ['TeXGyrePagella-Regular', 'Palatino-Roman', [-40, -283, 1000, 939], 726, -281, 692, 0, 84, 32],
  'palatino-b': ['TeXGyrePagella-Bold', 'Palatino-Bold', [-16, -267, 1000, 926], 720, -258, 681, 0, 122, 32],
  'palatino-i': ['TeXGyrePagella-Italic', 'Palatino-Italic', [-162, -276, 1057, 937], 733, -276, 692, -10, 60, 96],
  'palatino-bi': ['TeXGyrePagella-BoldItalic', 'Palatino-BoldItalic', [-131, -271, 1093, 938], 726, -271, 681, -10, 90, 96],
  'bookman-r': ['TeXGyreBonum-Regular', 'Bookman-Light', [-109, -241, 1266, 902], 772, -228, 681, 0, 95, 32],
  'bookman-b': ['TeXGyreBonum-Bold', 'Bookman-Demi', [-94, -248, 1346, 944], 787, -213, 681, 0, 162, 32],
  'bookman-i': ['TeXGyreBonum-Italic', 'Bookman-LightItalic', [-200, -221, 1269, 888], 788, -212, 681, -10.3, 93, 96],
  'bookman-bi': ['TeXGyreBonum-BoldItalic', 'Bookman-DemiItalic', [-231, -218, 1333, 940], 787, -213, 681, -10.3, 168, 96],
  'schoolbook-r': ['TeXGyreSchola-Regular', 'NewCenturySchlbk-Roman', [-82, -270, 1000, 961], 798, -202, 722, 0, 94, 32],
  'schoolbook-b': ['TeXGyreSchola-Bold', 'NewCenturySchlbk-Bold', [-82, -264, 1000, 982], 798, -202, 722, 0, 157, 32],
  'schoolbook-i': ['TeXGyreSchola-Italic', 'NewCenturySchlbk-Italic', [-166, -267, 1077, 957], 798, -202, 722, -15, 86, 96],
  'schoolbook-bi': ['TeXGyreSchola-BoldItalic', 'NewCenturySchlbk-BoldItalic', [-170, -258, 1151, 976], 798, -202, 722, -15, 155, 96],
  'avantgarde-r': ['TeXGyreAdventor-Regular', 'AvantGarde-Book', [-77, -249, 1151, 992], 739, -192, 739, 0, 74, 32],
  'avantgarde-b': ['TeXGyreAdventor-Bold', 'AvantGarde-Demi', [-78, -256, 1248, 1027], 739, -185, 739, 0, 133, 32],
  'avantgarde-i': ['TeXGyreAdventor-Italic', 'AvantGarde-BookOblique', [-111, -249, 1245, 992], 739, -192, 739, -10.5, 74, 96],
  'avantgarde-bi': ['TeXGyreAdventor-BoldItalic', 'AvantGarde-DemiOblique', [-74, -256, 1251, 1027], 739, -185, 739, -10.5, 128, 96],
  'chancery-r': ['TeXGyreChorus-MediumItalic', 'ZapfChancery-MediumItalic', [-133, -266, 1078, 817], 752, -248, 573, -14, 77, 96],
  'lmodern-r': ['LMRoman10-Regular', 'Times-Roman', [-40, -250, 1087, 909], 806, -194, 683, 0, 69, 32],
  'lmodern-b': ['LMRoman10-Bold', 'Times-Bold', [-56, -250, 1231, 909], 806, -194, 686, 0, 114, 32],
  'lmodern-i': ['LMRoman10-Italic', 'Times-Italic', [-47, -250, 1124, 906], 806, -194, 683, -14.0362, 56, 96],
  'lmodern-bi': ['LMRoman10-BoldItalic', 'Times-BoldItalic', [-60, -250, 1274, 918], 806, -194, 686, -14.0362, 96, 96],
};
const FONT_KEY = { sans: ['F1', 'F3', 'F4', 'F5'], serif: ['F2', 'F6', 'F7', 'F8'], mono: ['F9', 'F10', 'F11', 'F12'] };
// a chave (nome do recurso) de família + negrito + itálico; as que vêm com o editor: F<arquivo>
const keyOf = (f) => (FONT_KEY[f.family] ? FONT_KEY[f.family][(f.bold ? 1 : 0) + (f.italic ? 2 : 0)] : 'F' + faceId(f));
// família, negrito e itálico de cada chave (para o TikZ)
const FONT_OF_KEY = {};
for (const fam in FONTS) for (let i = 0; i < FONTS[fam].faces; i++) { const f = { family: fam, bold: !!(i & 1), italic: !!(i & 2) }; FONT_OF_KEY[keyOf(f)] = f; }
const fontOf = (a) => {
  const fam = String(a['font-family'] || ''), w = String(a['font-weight'] || ''), st = String(a['font-style'] || '');
  const family = Object.keys(FONTS).find((k) => FONTS[k].css === fam) || (/courier|mono/i.test(fam) ? 'mono' : /times|serif/i.test(fam) && !/sans/i.test(fam) ? 'serif' : 'sans');
  const bold = w === 'bold' || w === 'bolder' || +w >= 600, italic = st === 'italic' || st === 'oblique';
  return keyOf(textFont({ font: family, bold, italic }));
};
// o arquivo da face de uma chave (null: fonte padrão)
const faceOfKey = (k) => (FONT_OF_KEY[k] && FONTS[FONT_OF_KEY[k].family].web && !FONTS[FONT_OF_KEY[k].family].sym ? faceId(FONT_OF_KEY[k]) : null);
// Os arquivos de fonte de que o PDF ou o EPS do desenho precisa ('.otf' no PDF, '.pfa' no EPS),
// para quem exporta carregar antes e passar em { fonts: { arquivo: conteúdo } }.
export function fontFiles(doc, ext) {
  const out = new Set();
  for (const o of Object.values(doc.objects)) {
    if (o.type !== 'text') continue;
    const id = faceOfKey(keyOf(textFont(o)));
    if (id) out.add(id + ext);
  }
  return [...out];
}
// Divide uma linha em pedaços de uma fonte só, com os bytes de cada caractere: o que a fonte do
// texto não tem e a Symbol tem (grego, símbolos) vai na Symbol; o resto que falta, "?".
function textRuns(str, key, table) {
  const fam = FONT_OF_KEY[key]?.family, sym = fam && FONTS[fam].sym;
  const runs = [];
  for (const ch of str) {
    const u = ch.codePointAt(0);
    let k = key, b;
    if (sym) b = u === 9 ? 32 : u < 256 ? u : 63;
    else {
      b = u === 9 ? 32 : u >= 32 && u < 127 ? u : u >= 160 && u <= 255 ? u : table[u];
      if (b === undefined && UNI2SYM.has(ch)) { k = 'Fsymbol'; b = UNI2SYM.get(ch); }
      if (b === undefined) b = 63;
    }
    const last = runs[runs.length - 1];
    if (last && last.key === k) last.bytes.push(b);
    else runs.push({ key: k, bytes: [b] });
  }
  return runs;
}

// As letras de um texto, como o PDF as escreve: por linha, o arquivo de fonte (public/fonts) e o
// caractere a procurar nele. Para "converter texto em formas", que lê o contorno de cada letra.
// Helvetica, Times e Courier: as TeX Gyre de mesmas métricas (outline-<família>-<estilo>.otf).
const STY_OF = (f) => (f.bold ? (f.italic ? 'bi' : 'b') : f.italic ? 'i' : 'r');
let CP1252_BACK = null; // código -> Unicode (montado no primeiro uso)
export function textGlyphs(o) {
  CP1252_BACK ||= Object.fromEntries(Object.entries(CP1252).map(([u, c]) => [c, +u]));
  const key = keyOf(textFont(o));
  const fileOf = (k) => {
    if (k === 'Fsymbol') return 'symbol';
    const f = FONT_OF_KEY[k] || FONT_OF_KEY.F1;
    return FONT_KEY[f.family] ? `outline-${f.family}-${STY_OF(f)}` : faceId(f);
  };
  return o.text.split('\n').map((line) => {
    const items = [];
    for (const r of textRuns(line, key, CP1252)) {
      const file = fileOf(r.key), sym = r.key === 'Fsymbol' || FONTS[(FONT_OF_KEY[r.key] || {}).family]?.sym;
      for (const b of r.bytes) items.push({ file, ch: String.fromCharCode(sym || b < 128 || b >= 160 ? b : CP1252_BACK[b] || 63) });
    }
    return items;
  });
}

// nó no formato [tag, atributos, filhos | "texto"] (fórmulas do MathJax e ladrilhos de hachura)
// paints: degradê/padrão do objeto (url(#...)), para as fórmulas com estilo
function treeNode([tag, a, kids], inh, paints) {
  const st = styleOf(a, inh, paints);
  if (a['font-size'] !== undefined && parseFloat(a['font-size']) > 0) st.size = parseFloat(a['font-size']);
  if (a['font-family'] !== undefined || a['font-weight'] !== undefined || a['font-style'] !== undefined) {
    st.fontA = { ...inh.fontA, ...['font-family', 'font-weight', 'font-style'].reduce((o, k) => (a[k] !== undefined ? { ...o, [k]: a[k] } : o), {}) };
    st.font = fontOf(st.fontA);
  }
  const m = parseTransform(a.transform);
  const wrap = (inner, extra) => (inner.length ? (isIdent(m) && !extra ? inner : [{ t: 'q', m, kids: inner, ...extra }]) : []);
  if (tag === 'g') return wrap(Array.isArray(kids) ? kids.flatMap((k) => treeNode(k, st, paints)) : []);
  if (tag === 'svg') {
    // <svg> de dentro: uma janela (x, y, largura, altura) que mostra a viewBox inteira, sem
    // deformar, centrada, e corta o que passar
    const inner = Array.isArray(kids) ? kids.flatMap((k) => treeNode(k, st, paints)) : [];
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

// ---------------------------------------------------------------- imagens
// No PDF e no EPS a imagem vai dentro do arquivo: o JPEG como está (DCTDecode, os dois leem
// JPEG), o PNG aberto em pixels (cor + transparência separadas, comprimidas com Flate).

const b64bytes = (s) => {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
// os bytes do arquivo da imagem e o tipo ('png' | 'jpeg')
export function imageFile(im) {
  const c = im.d.indexOf(',');
  return { kind: im.d.startsWith('data:image/jpeg') ? 'jpeg' : 'png', bytes: b64bytes(im.d.slice(c + 1)) };
}
function jpegInfo(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}
// PNG -> { w, h, rgb (3 bytes por pixel), alpha (1 byte por pixel, ou null se é toda opaca) }
function decodePNG(b) {
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b.length < 33 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  let i = 8, w = 0, h = 0, depth = 8, ct = 6, il = 0, plte = null, trns = null, size = 0;
  const idat = [];
  while (i + 8 <= b.length) {
    const len = u32(i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]), data = b.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') { w = u32(i + 8); h = u32(i + 12); depth = data[8]; ct = data[9]; il = data[12]; }
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') { idat.push(data); size += len; }
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!w || !h || !ch || il || ![1, 2, 4, 8, 16].includes(depth) || (ct === 3 && !plte)) return null;
  const all = new Uint8Array(size);
  let p = 0;
  for (const d of idat) { all.set(d, p); p += d.length; }
  let raw;
  try { raw = unzlibSync(all); } catch { return null; }
  const stride = Math.ceil((w * ch * depth) / 8), bpp = Math.max(1, (ch * depth) >> 3);
  if (raw.length < (stride + 1) * h) return null;
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride, up = o - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, u = y ? px[up + x] : 0, c = x >= bpp && y ? px[up + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += u;
      else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[o + x] = v & 255;
    }
  }
  const max = (1 << depth) - 1;
  // amostra c do pixel x da linha y, em 0..255 (no índice da paleta, o número cru)
  const at = (y, x, c, idx = false) => {
    if (depth === 8) return px[y * stride + x * ch + c];
    if (depth === 16) return px[y * stride + (x * ch + c) * 2];
    const bit = (x * ch + c) * depth, v = (px[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
    return idx ? v : Math.round((v * 255) / max);
  };
  const rgb = new Uint8Array(w * h * 3), alpha = new Uint8Array(w * h);
  let clear = false;
  const key = trns && (ct === 0 || ct === 2) ? (ct === 0 ? [trns[1]] : [trns[1], trns[3], trns[5]]) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    let r, g, bl, al = 255;
    if (ct === 3) { const n = at(y, x, 0, true); r = plte[3 * n]; g = plte[3 * n + 1]; bl = plte[3 * n + 2]; if (trns && n < trns.length) al = trns[n]; }
    else if (ct === 0 || ct === 4) { r = g = bl = at(y, x, 0); if (ct === 4) al = at(y, x, 1); else if (key && depth === 8 && r === key[0]) al = 0; }
    else { r = at(y, x, 0); g = at(y, x, 1); bl = at(y, x, 2); if (ct === 6) al = at(y, x, 3); else if (key && depth === 8 && r === key[0] && g === key[1] && bl === key[2]) al = 0; }
    rgb[3 * k] = r; rgb[3 * k + 1] = g; rgb[3 * k + 2] = bl; alpha[k] = al;
    if (al < 255) clear = true;
  }
  return { w, h, rgb, alpha: clear ? alpha : null };
}
// a imagem pronta para o PDF/EPS (guardada: abrir um PNG grande custa); null = não deu para ler
const pixCache = new Map();
function imagePixels(id, im) {
  if (pixCache.has(id)) return pixCache.get(id);
  const f = imageFile(im);
  let px = null;
  if (f.kind === 'jpeg') { const j = jpegInfo(f.bytes); if (j && (j.comps === 1 || j.comps === 3)) px = { jpeg: f.bytes, w: j.w, h: j.h, comps: j.comps }; }
  else { const d = decodePNG(f.bytes); if (d) px = { ...d, comps: 3, z: zlibSync(d.rgb), za: d.alpha && zlibSync(d.alpha) }; }
  if (pixCache.size > 8) pixCache.delete(pixCache.keys().next().value);
  pixCache.set(id, px);
  return px;
}

// Opacidade de cada parte (fill-opacity, stroke-opacity do elemento): o preenchimento e o traço
// viram dois nós, cada um num grupo com a sua opacidade (o traço por cima), como o SVG pinta
function partAlpha(n, a) {
  const fo = a['fill-opacity'] != null ? +a['fill-opacity'] : 1, so = a['stroke-opacity'] != null ? +a['stroke-opacity'] : 1;
  if (!(fo < 1) && !(so < 1)) return [n];
  const wrap = (k, op) => (op < 1 ? { t: 'alpha', op, kids: [k] } : k);
  if (!n.fill || !n.stroke) return [wrap(n, n.fill ? fo : so)];
  // (um texto partido não vira etiqueta do PSfrag, e o TikZ escreve só a metade do preenchimento)
  const half = (k) => (n.t === 'text' ? { split: k, ...(k === 'fill' ? { ostroke: n.stroke } : {}) } : {});
  return [wrap({ ...n, stroke: null, ...half('fill') }, fo), wrap({ ...n, fill: null, ...half('stroke') }, so)];
}

function objectNode(o, img) {
  if (o.type === 'image') return imageNodes(o, img);
  const s = spec(o);
  const kids = [];
  const paints = {};
  for (const e of s.els) {
    if (e.tag === 'pattern') {
      const g = +e.a.width, fl = fillLayers(o);
      // (kind e color servem ao TikZ, que redesenha a hachura linha por linha)
      paints[e.a.id] = { pat: { g, m: parseTransform(e.a.patternTransform), kids: e.tree.flatMap((k) => treeNode(k, SVG_DEFAULT)), kind: fl.pat, hw: o.hw, color: parseColor(fl.pcol) || [0, 0, 0] } };
      continue;
    }
    if (e.grad) {
      paints[e.a.id] = { grad: { ...e.grad, c1: parseColor(e.grad.c1) || [0, 0, 0], c2: parseColor(e.grad.c2) || [0, 0, 0] } };
      continue;
    }
    if (e.lines) {
      // a letra pode ter preenchimento (cor, degradê, padrão ou nada) e contorno, como uma forma
      const st = styleOf(e.a, { ...SVG_DEFAULT, fill: [0, 0, 0] }, paints);
      const stroke = st.stroke && st.sw > 0 ? st.stroke : null;
      if (!st.fill && !stroke) continue;
      const font = fontOf(e.a), pair = s.els.some((x) => x.under);
      for (const l of e.lines) {
        if (l.t) kids.push(...partAlpha({ t: 'text', x: l.x, y: l.y, size: +e.a['font-size'], str: l.t, fill: st.fill, font, stroke, sw: st.sw, dash: st.dash, cap: st.cap, join: st.join, ...(pair ? { pair: true } : {}) }, e.a));
      }
      continue;
    }
    if (e.tree) { kids.push(...treeNode([e.tag, e.a, e.tree], SVG_DEFAULT, paints)); continue; }
    const p = pathNode(e.tag, e.a, styleOf(e.a, SVG_DEFAULT, paints));
    // (a fórmula com estilo é um caminho com transform próprio)
    if (p) kids.push(...(e.a.transform ? [{ t: 'q', m: parseTransform(e.a.transform), kids: partAlpha(p, e.a) }] : partAlpha(p, e.a)));
  }
  if (!kids.length) return null;
  const node = { t: 'q', m: parseTransform(s.transform), kids };
  if (o.type === 'tex') {
    // para quem exporta LaTeX: o código da fórmula e onde fica a linha de base dela
    const k = o.size / 1000;
    // styled: com preenchimento/contorno (o LaTeX não reproduz: o PSfrag a deixa desenhada no EPS);
    // fill: a cor única para o LaTeX (TikZ), como no texto
    const tp = textPaint(o), fl = fillLayers(o), col = (c) => parseColor(c) || [0, 0, 0];
    // (com padrão vai a cor do padrão, como no texto: o fundo, muitas vezes claro, fazia a fórmula
    // sumir; preenchimento claro com contorno escuro: a cor do contorno)
    let fill = tp.legacy ? col(tp.color)
      : fl.pat ? col(fl.pcol)
        : fl.grad ? col(fl.base).map((v, i) => (v + col(fl.c2)[i]) / 2)
          : fl.base !== 'none' ? col(fl.base) : col(o.stroke);
    const lum = (k) => 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2], ol = !tp.legacy && o.ow > 0 && parseColor(o.stroke);
    if (ol && lum(fill) > 0.6 && lum(ol) < lum(fill) - 0.25) fill = ol;
    node.tex = { src: o.tex, x: o.x - o.mj.vb[0] * k, y: o.y - o.mj.vb[1] * k, size: o.size, fill, styled: !tp.legacy };
  }
  return s.opacity !== undefined ? { t: 'alpha', op: s.opacity, kids: [node] } : node;
}

// A imagem e a moldura são dois nós, cada um com a sua opacidade (como em spec: a moldura
// translúcida pinta por cima da imagem)
function imageNodes(o, img) {
  const s = spec(o, img), m = parseTransform(s.transform), out = [];
  const wrap = (kid, op) => { const q = { t: 'q', m, kids: [kid] }; return op < 1 ? { t: 'alpha', op, kids: [q] } : q; };
  const op = o.op < 1 ? o.op : 1;
  if (imageOf(img.doc, o.img)) out.push(wrap({ t: 'img', id: o.img, x: o.x, y: o.y, w: o.w, h: o.h, flip: !!o.flip }, op));
  const fr = s.els.find((e) => e.tag === 'rect');
  const p = fr && pathNode('rect', fr.a, styleOf(fr.a, SVG_DEFAULT, {}));
  if (p) out.push(wrap(p, (o.fo ?? 1) * op));
  return out;
}

// o desenho inteiro: a caixa (a mesma do SVG) e os objetos na ordem em que são pintados
function scene(doc, margin) {
  const box = drawingBox(doc, margin), by = sortedObjects(doc), nodes = [], img = Object.assign(imageLookup(doc), { doc });
  // fundo escolhido (doc.bg): um retângulo do tamanho da página, pintado antes de tudo.
  // Transparente ou sem escolha: nada atrás, como sempre foi.
  const bg = parseColor(docBg(doc)) || null;
  if (bg) {
    const { x, y, w, h } = box;
    nodes.push({ t: 'path', segs: [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']], fill: bg, stroke: null });
  }
  for (const l of doc.layers) {
    if (!l.visible) continue;
    for (const o of by.get(l.id)) { const n = objectNode(o, img); if (Array.isArray(n)) nodes.push(...n); else if (n) nodes.push(n); }
  }
  return { box, nodes, bg, doc };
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
// No EPS, a mesma codificação (Windows-1252), montada a partir da ISOLatin1Encoding: os nomes
// dos glifos que mudam (o resto do Latin-1 é igual)
const WIN_NAMES = { 39: 'quotesingle', 45: 'hyphen', 96: 'grave', 128: 'Euro', 130: 'quotesinglbase', 131: 'florin', 132: 'quotedblbase', 133: 'ellipsis', 134: 'dagger', 135: 'daggerdbl', 136: 'circumflex', 137: 'perthousand', 138: 'Scaron', 139: 'guilsinglleft', 140: 'OE', 142: 'Zcaron', 145: 'quoteleft', 146: 'quoteright', 147: 'quotedblleft', 148: 'quotedblright', 149: 'bullet', 150: 'endash', 151: 'emdash', 152: 'tilde', 153: 'trademark', 154: 'scaron', 155: 'guilsinglright', 156: 'oe', 158: 'zcaron', 159: 'Ydieresis' };
const WIN_ENC = `/WinAnsiEnc ISOLatin1Encoding dup length array copy def ${[129, 141, 143, 144, 157].map((c) => `WinAnsiEnc ${c} /.notdef put`).join(' ')} ${Object.entries(WIN_NAMES).map(([c, n]) => `WinAnsiEnc ${c} /${n} put`).join(' ')}`;

// bytes -> "(...)"; tudo em ASCII, o resto em \ooo
function psBytes(bytes) {
  let out = '(';
  for (const b of bytes) {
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

// Uma fonte que vem com o editor, dentro do PDF: o CFF de dentro do .otf (só as letras latinas),
// com as larguras e a codificação WinAnsi, como as padrão. Sem o arquivo: a padrão parecida.
function embedFont(add, id, fonts) {
  const [name, std, bbox, asc, desc, cap, ia, stemv, flags] = FACES[id];
  const otf = fonts[id + '.otf'];
  const cff = otf && cffOf(otf);
  if (!cff) return add(`<< /Type /Font /Subtype /Type1 /BaseFont /${std} /Encoding /WinAnsiEncoding >>`);
  const data = ascii85(cff);
  const file = add(`<< /Subtype /Type1C /Filter /ASCII85Decode /Length ${data.length} >>\nstream\n${data}\nendstream`);
  const fd = add(`<< /Type /FontDescriptor /FontName /${name} /Flags ${flags} /FontBBox [${bbox.join(' ')}] /ItalicAngle ${f(ia)} /Ascent ${asc} /Descent ${desc} /CapHeight ${cap} /StemV ${stemv} /FontFile3 ${file} 0 R >>`);
  const widths = [];
  for (let c = 32; c <= 255; c++) {
    const u = c < 128 || c >= 160 ? c : +Object.keys(CP1252).find((k) => CP1252[k] === c);
    widths.push((u && charWidth(id, String.fromCodePoint(u))) || 0);
  }
  return add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /FirstChar 32 /LastChar 255 /Widths [${widths.join(' ')}] /Encoding /WinAnsiEncoding /FontDescriptor ${fd} 0 R >>`);
}
// a tabela 'CFF ' de um OpenType (bytes)
function cffOf(otf) {
  const b = otf instanceof Uint8Array ? otf : new Uint8Array(otf);
  const u16 = (i) => (b[i] << 8) | b[i + 1], u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b.length < 12) return null;
  for (let t = 0, n = u16(4); t < n; t++) {
    const r = 12 + 16 * t;
    if (String.fromCharCode(b[r], b[r + 1], b[r + 2], b[r + 3]) === 'CFF ') return b.subarray(u32(r + 8), u32(r + 8) + u32(r + 12));
  }
  return null;
}
// bytes -> ASCII85 (o PDF continua só com ASCII), em linhas de 76
function ascii85(b) {
  let out = '', line = 0;
  const put = (s) => { for (const c of s) { out += c; if (++line === 76) { out += '\n'; line = 0; } } };
  for (let i = 0; i < b.length; i += 4) {
    const n = Math.min(4, b.length - i);
    let v = 0;
    for (let j = 0; j < 4; j++) v = v * 256 + (j < n ? b[i + j] : 0);
    if (v === 0 && n === 4) { put('z'); continue; }
    const d = [];
    for (let j = 0; j < 5; j++) { d.unshift(String.fromCharCode(33 + (v % 85))); v = Math.floor(v / 85); }
    put(d.slice(0, n + 1).join(''));
  }
  return out + '~>';
}

// ASCII85 rápido, para imagens (megabytes): os bytes de saída num Uint8Array, linhas de 76
function a85(b) {
  const out = new Uint8Array(Math.ceil(b.length / 4) * 5 + Math.ceil(b.length / 60) + 4);
  let o = 0, col = 0;
  const put = (c) => { out[o++] = c; if (++col === 76) { out[o++] = 10; col = 0; } };
  for (let i = 0; i < b.length; i += 4) {
    const n = Math.min(4, b.length - i);
    let v = ((b[i] << 24) | ((n > 1 ? b[i + 1] : 0) << 16) | ((n > 2 ? b[i + 2] : 0) << 8) | (n > 3 ? b[i + 3] : 0)) >>> 0;
    if (v === 0 && n === 4) { put(122); continue; }
    const d = [0, 0, 0, 0, 0];
    for (let j = 4; j >= 0; j--) { d[j] = 33 + (v % 85); v = Math.floor(v / 85); }
    for (let j = 0; j <= n; j++) put(d[j]);
  }
  out[o++] = 126; out[o++] = 62;
  let s = '';
  for (let i = 0; i < o; i += 32768) s += String.fromCharCode.apply(null, out.subarray(i, Math.min(o, i + 32768)));
  return s;
}

export function toPDF(doc, { margin = 20, title = 'drawing', fonts = {} } = {}) {
  const { box, nodes } = scene(doc, margin);
  const W = box.w * PT, H = box.h * PT;
  // do espaço do SVG (px, y para baixo) para o da página (pt, y para cima)
  const base = [PT, 0, 0, -PT, -box.x * PT, (box.y + box.h) * PT];

  const objs = []; // corpo de cada objeto do arquivo; o número é a posição + 1
  const add = (body) => objs.push(body);
  const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
  add(''); add(''); add(''); add(''); add(''); // 1 catálogo, 2 páginas, 3 página, 4 conteúdo, 5 recursos
  const RES = 5;
  // as fontes padrão: objetos 6 (F1) a 17 (F12), depois Symbol e ZapfDingbats; as que vêm com o
  // editor entram no fim, só as usadas
  const fontRefs = Object.entries(PS_FONTS).map(([k, name]) => `/${k} ${add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`)} 0 R`);
  fontRefs.push(...Object.entries(SYM_FONTS).map(([k, name]) => `/${k} ${add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`)} 0 R`));
  const usedFaces = new Set();
  const gs = new Map(), pats = [], forms = [];
  // cada imagem do desenho entra uma vez (um XObject), mesmo usada em vários lugares
  const imgRefs = new Map();
  const imageRef = (id) => {
    if (imgRefs.has(id)) return imgRefs.get(id);
    const im = imageOf(doc, id), px = im && imagePixels(id, im);
    let ref = null;
    if (px && px.jpeg) {
      ref = add(stream(`/Type /XObject /Subtype /Image /Width ${px.w} /Height ${px.h} /ColorSpace /${px.comps === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter [/ASCII85Decode /DCTDecode]`, a85(px.jpeg)));
    } else if (px) {
      const sm = px.za ? ` /SMask ${add(stream(`/Type /XObject /Subtype /Image /Width ${px.w} /Height ${px.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/ASCII85Decode /FlateDecode]`, a85(px.za)))} 0 R` : '';
      ref = add(stream(`/Type /XObject /Subtype /Image /Width ${px.w} /Height ${px.h} /ColorSpace /DeviceRGB /BitsPerComponent 8${sm} /Filter [/ASCII85Decode /FlateDecode]`, a85(px.z)));
    }
    if (ref) forms.push(ref);
    imgRefs.set(id, ref);
    return ref;
  };

  // `ctm`: matriz acumulada desde o espaço do SVG; a hachura precisa dela inteira, porque a
  // matriz de um padrão no PDF é contada a partir da página, não do ponto onde ele é usado
  // as cores de quem pinta (forma ou texto): o preenchimento (cor, padrão ou degradê) e o traço
  const paint = (n, ctm) => {
    let s = '';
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
    return s;
  };
  const draw = (list, ctm) => {
    let s = '';
    for (const n of list) {
      if (n.t === 'q') {
        s += 'q\n';
        if (n.clip) s += `${n.clip.map(f).join(' ')} re W n\n`;
        if (!isIdent(n.m)) s += `${mat(n.m)} cm\n`;
        s += draw(n.kids, mul(ctm, n.m)) + 'Q\n';
      } else if (n.t === 'alpha') {
        // parte translúcida de um objeto (o traço, o fundo ou o padrão, cada um com a sua
        // opacidade): um grupo de transparência como os de fora. A matriz do formulário desfaz a
        // de agora, para dentro dele valer o espaço da página (os padrões contam a partir dele).
        const key = f(n.op), M = mul(base, ctm), det = M[0] * M[3] - M[1] * M[2];
        if (!det) continue;
        const I = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det, (M[2] * M[5] - M[3] * M[4]) / det, (M[1] * M[4] - M[0] * M[5]) / det];
        if (!gs.has(key)) gs.set(key, add(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`));
        const id = add(stream(`/Type /XObject /Subtype /Form /BBox [0 0 ${f(W)} ${f(H)}] /Matrix [${I.map((v) => +v.toFixed(6)).join(' ')}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources ${RES} 0 R`, `q\n${mat(M)} cm\n${draw(n.kids, ctm)}Q`));
        forms.push(id);
        s += `q /G${gs.get(key)} gs /X${id} Do Q\n`;
      } else if (n.t === 'path') {
        s += paint(n, ctm);
        s += pdfPath(n.segs) + (n.fill && n.stroke ? 'B\n' : n.fill ? 'f\n' : 'S\n');
      } else if (n.t === 'img') {
        // a imagem ocupa o quadrado 0..1 (a 1ª linha em cima): esticado na caixa (y para baixo)
        const ref = imageRef(n.id);
        if (ref) s += `q ${mat(n.flip ? [-n.w, 0, 0, -n.h, n.x + n.w, n.y + n.h] : [n.w, 0, 0, -n.h, n.x, n.y + n.h])} cm /X${ref} Do Q\n`;
      } else if (n.t === 'text') {
        // o eixo y está invertido; a matriz do texto desvira as letras. Modo de pintura das
        // letras (Tr): 0 = preenche, 1 = só contorno, 2 = os dois (o contorno por cima, como no SVG)
        s += `BT ${paint(n, ctm).replace(/\n/g, ' ')}${n.fill && n.stroke ? 2 : n.stroke ? 1 : 0} Tr 1 0 0 -1 ${f(n.x)} ${f(n.y)} Tm`;
        for (const r of textRuns(n.str, n.font, CP1252)) {
          if (faceOfKey(r.key)) usedFaces.add(r.key);
          s += ` /${r.key} ${f(n.size)} Tf ${psBytes(r.bytes)} Tj`;
        }
        s += ' ET\n';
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
  for (const k of usedFaces) fontRefs.push(`/${k} ${embedFont(add, faceOfKey(k), fonts)} 0 R`);

  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, '');
  const INFO = add(`<< /Title (${safe}) /Producer (zibzo) >>`);
  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[1] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources ${RES} 0 R /Contents 4 0 R >>`;
  objs[3] = stream('', page);
  const dict = (prefix, ids) => ids.map((id) => `/${prefix}${id} ${id} 0 R`).join(' ');
  objs[4] = `<< /Font << ${fontRefs.join(' ')} >> /ExtGState << ${dict('G', [...gs.values()])} >> /Pattern << ${dict('P', pats)} >> /XObject << ${dict('X', forms)} >> >>`;

  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${INFO} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out; // só ASCII: pode ser gravado como texto
}

// ------------------------------------------------------------------------ EPS

export function toEPS(doc, { margin = 20, title = 'drawing', fonts = {} } = {}) {
  return epsOf(scene(doc, margin), title, fonts);
}

function epsOf({ box, nodes, bg, doc }, title, fonts = {}) {
  const usedFaces = new Set();
  // imagens: os dados de cada uma vão uma vez no prólogo, guardados num "arquivo" reutilizável
  // (ReusableStreamDecode, nível 3); cada uso volta ao começo dele e pinta. Transparência: o
  // EPS não tem; a parte quase transparente do PNG (alfa < 19%) fica de fora (máscara), o resto
  // é pintado opaco, já misturado com o fundo na medida do alfa, e a opacidade do objeto mistura as cores com o fundo, como nas formas.
  const imgDefs = [], imgNames = new Map();
  const imageName = (id) => {
    if (imgNames.has(id)) return imgNames.get(id);
    const im = imageOf(doc, id), px = im && imagePixels(id, im);
    let r = null;
    if (px) {
      const k = imgNames.size + 1, def = (name, bytes) => imgDefs.push(`/${name} currentfile /ASCII85Decode filter /ReusableStreamDecode filter\n${a85(bytes)}\ndef`);
      r = { name: `zI${k}`, px };
      if (px.za) {
        // a parte meio transparente (bordas suaves, sombras) já sai misturada com o fundo, como
        // apareceria sobre ele; sem isso a borda ficava dura e na cor crua do pixel
        const rgb = new Uint8Array(px.rgb.length);
        for (let i = 0; i < px.alpha.length; i++) {
          const a = px.alpha[i] / 255;
          for (let c = 0; c < 3; c++) rgb[3 * i + c] = Math.round(px.rgb[3 * i + c] * a + 255 * paper[c] * (1 - a));
        }
        def(r.name, zlibSync(rgb));
        // máscara de 1 bit por pixel (cada linha completa um byte): 1 = pinta
        const row = Math.ceil(px.w / 8), m = new Uint8Array(row * px.h);
        for (let y = 0; y < px.h; y++) for (let x = 0; x < px.w; x++) if (px.alpha[y * px.w + x] >= 48) m[y * row + (x >> 3)] |= 0x80 >> (x & 7);
        r.mask = `zM${k}`;
        def(r.mask, zlibSync(m));
      } else def(r.name, px.jpeg || px.z);
    }
    imgNames.set(id, r);
    return r;
  };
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
      // opacidade zero: não pinta nada (misturar com o papel pintaria um traço cor de papel por cima)
      if (n.t === 'alpha') { if (op * n.op > 0.002) s += draw(n.kids, op * n.op); }
      else if (n.t === 'q') {
        s += 'gsave\n';
        if (n.clip) s += `${n.clip.map(f).join(' ')} rectclip\n`;
        if (!isIdent(n.m)) s += `[${mat(n.m)}] concat\n`;
        s += draw(n.kids, op) + 'grestore\n';
      } else if (n.t === 'path') {
        s += path(n.segs) + paint(n, op);
      } else if (n.t === 'img') {
        const r = imageName(n.id);
        if (!r) continue;
        const { px } = r, gray = px.comps === 1;
        // Decode: cada canal de 0..1 vai para fundo·(1 − op) .. fundo·(1 − op) + op (a mistura com o fundo)
        const dec = (gray ? [paper.reduce((a, v) => a + v, 0) / 3] : paper).flatMap((p) => [f(p * (1 - op)), f(p * (1 - op) + op)]).join(' ');
        const data = (nm) => `${nm} 0 setfileposition ${nm} /${nm === r.name && px.jpeg ? 'DCTDecode' : 'FlateDecode'} filter`;
        const dict = `/ImageType 1 /Width ${px.w} /Height ${px.h} /BitsPerComponent 8 /Decode [${dec}] /ImageMatrix [${px.w} 0 0 ${px.h} 0 0] /DataSource ${data(r.name)}`;
        s += `gsave [${mat(n.flip ? [-n.w, 0, 0, n.h, n.x + n.w, n.y] : [n.w, 0, 0, n.h, n.x, n.y])}] concat /Device${gray ? 'Gray' : 'RGB'} setcolorspace\n`;
        if (r.mask) s += `<< /ImageType 3 /InterleaveType 3 /DataDict << ${dict} >> /MaskDict << /ImageType 1 /Width ${px.w} /Height ${px.h} /BitsPerComponent 1 /Decode [1 0] /ImageMatrix [${px.w} 0 0 ${px.h} 0 0] /DataSource ${data(r.mask)} >> >> image\n`;
        else s += `<< ${dict} >> image\n`;
        s += 'grestore\n';
      } else if (n.t === 'text' && (n.stroke || !Array.isArray(n.fill))) {
        // letra com degradê, padrão ou contorno: o contorno das letras vira caminho (charpath),
        // pintado como o de uma forma. A fonte já vai desvirada (y para baixo, como no SVG).
        s += `n ${f(n.x)} ${f(n.y)} m`;
        for (const r of textRuns(n.str, n.font, CP1252)) {
          if (faceOfKey(r.key)) usedFaces.add(r.key);
          s += ` /${r.key} [${f(n.size)} 0 0 ${f(-n.size)} 0 0] selectfont ${psBytes(r.bytes)} false charpath`;
        }
        // tp: o contorno das letras refeito como caminho comum (o ps2pdf perde o traço de um
        // charpath pintado com padrão)
        s += ' tp\n' + paint(n, op);
      } else if (n.t === 'text') {
        s += `gsave ${rgb(n.fill, op)} rg ${f(n.x)} ${f(n.y)} translate 1 -1 scale 0 0 m`;
        for (const r of textRuns(n.str, n.font, CP1252)) {
          if (faceOfKey(r.key)) usedFaces.add(r.key);
          s += ` /${r.key} ${f(n.size)} selectfont ${psBytes(r.bytes)} show`;
        }
        s += ' grestore\n';
      }
    }
    return s;
  };
  // pinta o caminho atual: o preenchimento (cor, padrão ou degradê) e depois o traço
  const paint = (n, op) => {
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
    return fill && stroke ? `gsave\n${fill}grestore\n${stroke}` : fill || stroke || 'n\n';
  };
  const latin = (name, as) => `/${name} findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding WinAnsiEnc def currentdict end /${as} exch definefont pop`;
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\%]/g, '');
  const body = draw(nodes, 1);
  // as fontes que vêm com o editor: a Type 1 (só as letras latinas) vai dentro do arquivo;
  // sem o arquivo, a padrão parecida
  const supplied = [], needed = [...Object.values(PS_FONTS), ...Object.values(SYM_FONTS)], defs = [];
  for (const k of usedFaces) {
    const id = faceOfKey(k), [name, std] = FACES[id], pfa = fonts[id + '.pfa'];
    if (pfa) { supplied.push(name); defs.push(`%%BeginResource: font ${name}`, pfa.trim(), '%%EndResource', latin(name, k)); }
    else { needed.push(std); defs.push(latin(std, k)); }
  }
  return [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${Math.ceil(W)} ${Math.ceil(H)}`,
    `%%HiResBoundingBox: 0 0 ${f(W)} ${f(H)}`,
    `%%Title: ${safe}`,
    '%%Creator: zibzo',
    '%%LanguageLevel: 3', // nível 3 por causa dos degradês (shfill)
    `%%DocumentNeededResources: font ${needed.join(' ')}`,
    ...(supplied.length ? [`%%DocumentSuppliedResources: font ${supplied.join(' ')}`] : []),
    '%%EndComments',
    '%%BeginProlog',
    '/n { newpath } bind def /m { moveto } bind def /l { lineto } bind def /c { curveto } bind def /h { closepath } bind def',
    '/tp { [ { /moveto cvx } { /lineto cvx } { /curveto cvx } { /closepath cvx } pathforall ] cvx newpath exec } bind def',
    '/rg { setrgbcolor } bind def /w { setlinewidth } bind def /J { setlinecap } bind def /j { setlinejoin } bind def /d { setdash } bind def',
    WIN_ENC,
    ...Object.entries(PS_FONTS).map(([k, name]) => latin(name, k)),
    ...Object.entries(SYM_FONTS).map(([k, name]) => `/${name} findfont /${k} exch definefont pop`),
    ...defs,
    ...imgDefs,
    '%%EndProlog',
    'gsave',
    `0 0 ${f(W)} ${f(H)} rectclip`,
    `[${mat(base)}] concat`,
    body + 'grestore',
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
// Fora do ASCII: o que o LaTeX (T1 + utf8) compõe sem pacote extra fica como está; letras gregas e
// alguns símbolos viram matemática; o resto vira "?", como no PDF (sem isso a compilação para).
const TEX_OK = /[\u00a0-\u017f\u2013\u2014\u2018\u2019\u201a\u201c\u201d\u201e\u2020\u2021\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/;
const GREEK = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi o pi rho varsigma sigma tau upsilon phi chi psi omega'.split(' ');
const TEX_SYM = {
  0x393: 'Gamma', 0x394: 'Delta', 0x398: 'Theta', 0x39b: 'Lambda', 0x39e: 'Xi', 0x3a0: 'Pi', 0x3a3: 'Sigma', 0x3a5: 'Upsilon', 0x3a6: 'Phi', 0x3a8: 'Psi', 0x3a9: 'Omega',
  0x2264: 'leq', 0x2265: 'geq', 0x2260: 'neq', 0x2248: 'approx', 0x221e: 'infty', 0x2192: 'to', 0x2190: 'leftarrow', 0x2194: 'leftrightarrow', 0x21d2: 'Rightarrow', 0x21d4: 'Leftrightarrow',
  0x2208: 'in', 0x2211: 'sum', 0x220f: 'prod', 0x222b: 'int', 0x2202: 'partial', 0x2207: 'nabla', 0x221a: 'surd', 0x2213: 'mp', 0x2218: 'circ', 0x22c5: 'cdot', 0x2261: 'equiv',
  0x2282: 'subset', 0x2283: 'supset', 0x2229: 'cap', 0x222a: 'cup', 0x2200: 'forall', 0x2203: 'exists', 0x2205: 'emptyset',
};
const texChar = (ch) => {
  const u = ch.codePointAt(0);
  if (TEX_OK.test(ch)) return ch;
  if (u === 0x3bf) return 'o'; // ómicron
  if (u === 0x2212) return '\\ensuremath{-}';
  const name = u >= 0x3b1 && u <= 0x3c9 ? GREEK[u - 0x3b1] : TEX_SYM[u];
  return name ? `\\ensuremath{\\${name}}` : '?';
};
// No Courier (T1) o travessão vira dois hífens, com o dobro da largura: usa o da fonte (OT1), de uma letra.
// As fontes que vêm com o editor não têm kerning nem ligaduras na tela e no PDF: no LaTeX, um {}
// entre as letras faz o mesmo. Fontes de símbolos: o código de cada letra (\char).
const texText = (str, key) => {
  const F = FONTS[FONT_OF_KEY[key]?.family];
  if (F?.sym) return [...str].map((c) => { const u = c === '\t' ? 32 : c.codePointAt(0); return `\\char${u < 256 ? u : 63}`; }).join('');
  if (F?.web) return [...str].map((c) => (c === ' ' || c === '\t' ? '~' : texText0(c))).join('{}');
  return texText1(str, key);
};
const texText1 = (str, key) => texText0(/^F(9|1[0-2])$/.test(key || '') ? str.replace(/\u2014/g, '\u0000') : str).replace(/\u0000/g, '{\\fontencoding{OT1}\\selectfont\\textemdash}');
const texText0 = (str) => str.replace(/[\\{}$&#_%^~<>|]/g, (c) => TEX_ESC[c]).replace(/[^\x00-\x7f]/gu, texChar).replace(/\t/g, ' ').replace(/^ +| {2,}/g, (m) => '~'.repeat(m.length));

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

// A cor única com que o LaTeX escreve um texto (TikZ): a cor lisa; num degradê, a do meio; num
// padrão, a dele; sem preenchimento, ou com preenchimento claro e contorno escuro, a do contorno. null = não escrever (num par fundo + padrão,
// só a metade do padrão vai, na cor do padrão, para o texto não sair duas vezes; o fundo, muitas
// vezes branco ou claro, fazia o texto sumir).
function plainTextColor(n) {
  const fl = n.fill;
  if ((n.pair && !(fl && fl.pat)) || n.split === 'stroke') return null;
  const c = Array.isArray(fl) ? fl : fl && fl.grad ? fl.grad.c1.map((v, i) => (v + fl.grad.c2[i]) / 2) : fl && fl.pat ? fl.pat.color : null;
  if (!c) return n.stroke || null;
  // preenchimento claro com contorno escuro (amarelo contornado de azul): a letra se lê pelo
  // contorno, então vai a cor dele; na cor clara o texto ficava pálido
  const lum = (k) => 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2];
  const ol = n.stroke || n.ostroke;
  if (ol && lum(c) > 0.6 && lum(ol) < lum(c) - 0.25) return ol;
  return c;
}
// texto que o LaTeX reproduz igual: cor lisa, sem contorno, sem padrão por cima
const plainText = (n) => Array.isArray(n.fill) && !n.stroke && !n.pair && !n.split;

// Imagens: \includegraphics de um arquivo ao lado (`files`: a lista onde entram { name, data },
// para irem juntos num .zip; `imgBase` = começo do nome de cada arquivo).
export function toTikZ(doc, { margin = 20, title = 'drawing', standalone = false, files = null, imgBase = 'image' } = {}) {
  const { box, nodes } = scene(doc, margin);
  const imgFiles = new Map();
  const imageFileName = (id) => {
    if (imgFiles.has(id)) return imgFiles.get(id);
    const im = imageOf(doc, id), fl = im && imageFile(im);
    const name = fl ? `${imgBase}-${imgFiles.size + 1}.${fl.kind === 'jpeg' ? 'jpg' : 'png'}` : null;
    if (name && files) files.push({ name, data: fl.bytes });
    imgFiles.set(id, name);
    return name;
  };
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
        const inner = draw(n.kids, ctm, pad + '  ');
        if (inner) s += `${pad}\\begin{scope}[transparency group, opacity=${n2(n.op)}]\n${inner}${pad}\\end{scope}\n`;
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
            const sh = hatchShapes(p.kind, p.g, x0, y0, x1, y1), lw = hatchWidth(p.g, p.hw), c = texColor(p.color), in2 = pad + '  ';
            s += `${pad}\\begin{scope}\n${in2}\\clip ${d};\n`;
            for (let i = 0; i < sh.lines.length; i += 60) s += `${in2}\\draw[draw=${c}, line width=${bp(lw * k)}] ${sh.lines.slice(i, i + 60).map((l) => l.map((q) => at(pm, q[0], q[1])).join(' -- ')).join(' ')};\n`;
            for (let i = 0; i < sh.polys.length; i += 60) s += `${in2}\\fill[fill=${c}] ${sh.polys.slice(i, i + 60).map((l) => l.map((q) => at(pm, q[0], q[1])).join(' -- ') + ' -- cycle').join(' ')};\n`;
            const r = hatchDot(p.g, p.hw);
            for (let i = 0; i < sh.dots.length; i += 60) s += `${in2}\\fill[fill=${c}] ${sh.dots.slice(i, i + 60).map((q) => `${at(pm, q[0], q[1])} circle[radius=${bp(r * k)}]`).join(' ')};\n`;
            s += `${pad}\\end{scope}\n`;
          }
          if (n.stroke) s += `${pad}\\path[${strokeOpts(n, k).join(', ')}] ${d};\n`;
        } else if (n.fill && n.fill.grad) {
          // Degradê exato: recorta na forma e pinta o degradê num espaço próprio (u, v), levado à
          // página por uma matriz M (transform canvas). Linear: u vai de 0 (começo) a 1 (fim) e v
          // corre na perpendicular; radial: o círculo de raio 1 é a borda. Fora disso, as cores
          // das pontas continuam (como no SVG e no PDF).
          const g = n.fill.grad, c1 = texColor(g.c1), c2 = texColor(g.c2), in2 = pad + '  ';
          let M;
          if (g.kind === 'radial') M = mul(ctm, g.m);
          else {
            const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
            M = mul(ctm, [dx, dy, -dy, dx, g.x1, g.y1]);
          }
          const det = M[0] * M[3] - M[1] * M[2];
          if (Math.abs(det) < 1e-9) {
            s += `${pad}\\path[fill=${c2}] ${d};\n`;
          } else {
            // a caixa da forma no espaço (u, v), com folga, para cobrir tudo o que o recorte mostra
            let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
            for (const q of n.segs) for (let i = 1; i + 1 < q.length; i += 2) {
              const x = ctm[0] * q[i] + ctm[2] * q[i + 1] + ctm[4] - M[4], y = ctm[1] * q[i] + ctm[3] * q[i + 1] + ctm[5] - M[5];
              const u = (M[3] * x - M[2] * y) / det, v = (-M[1] * x + M[0] * y) / det;
              u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
            }
            const r = (v) => String(+v.toFixed(4));
            const pu0 = r(Math.min(u0, -1) - 1), pu1 = r(Math.max(u1, 2) + 1), pv0 = r(Math.min(v0, -1) - 1), pv1 = r(Math.max(v1, 1) + 1);
            // x = 0,75bp e y = −0,75bp: a matriz no papel tem o b e o c com o sinal trocado
            s += `${pad}\\begin{scope}\n${in2}\\clip ${d};\n${in2}\\begin{scope}[transform canvas={cm={${r(M[0])},${r(-M[1])},${r(-M[2])},${r(M[3])},(${n2(M[4])},${n2(M[5])})}}]\n`;
            if (g.kind === 'radial') {
              s += `${in2}  \\fill[fill=${c2}] (${pu0},${pv0}) rectangle (${pu1},${pv1});\n${in2}  \\shade[inner color=${c1}, outer color=${c2}] (0,0) circle[radius=1];\n`;
            } else {
              s += `${in2}  \\fill[fill=${c1}] (${pu0},${pv0}) rectangle (0,${pv1});\n${in2}  \\shade[left color=${c1}, right color=${c2}] (0,${pv0}) rectangle (1,${pv1});\n${in2}  \\fill[fill=${c2}] (1,${pv0}) rectangle (${pu1},${pv1});\n`;
            }
            s += `${in2}\\end{scope}\n${pad}\\end{scope}\n`;
          }
          if (n.stroke) s += `${pad}\\path[${strokeOpts(n, k).join(', ')}] ${d};\n`;
        } else {
          const o = n.fill ? [`fill=${texColor(n.fill)}`] : [];
          if (n.stroke) o.push(...strokeOpts(n, k));
          s += `${pad}\\path[${o.join(', ')}] ${d};\n`;
        }
      } else if (n.t === 'img') {
        // a imagem num nó pelo centro, girada como a moldura do objeto
        const name = imageFileName(n.id);
        if (!name) continue;
        const k = scaleOf(ctm), rot = (-Math.atan2(ctm[1], ctm[0]) * 180) / Math.PI, opts = ['inner sep=0pt', 'outer sep=0pt'];
        if (Math.abs(rot) > 0.005) opts.push(`rotate=${n2(rot)}`);
        const g = `\\includegraphics[width=${bp(n.w * k)}, height=${bp(n.h * k)}]{${name}}`;
        s += `${pad}\\node[${opts.join(', ')}] at ${at(ctm, n.x + n.w / 2, n.y + n.h / 2)} {${n.flip ? `\\reflectbox{${g}}` : g}};\n`;
      } else if (n.t === 'text') {
        // O LaTeX compõe o texto numa cor só: degradê, padrão e contorno ficam aproximados
        const c = plainTextColor(n);
        if (c) s += textNode(ctm, n.x, n.y, n.size, c, texText(n.str, n.font), texFamily(n.font), pad);
      }
    }
    return s;
  };
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[%\\{}]/g, '');
  const usesLM = Object.values(doc.objects).some((o) => o.type === 'text' && textFont(o).family === 'lmodern');
  const picture = [
    ...(usesLM && !standalone ? [LM_DECL + '  % Latin Modern at its 10 pt design, at any size (as on the screen)'] : []),
    `\\begin{tikzpicture}[x=${PT}bp, y=-${PT}bp]`,
    `  % the page: same box as the SVG and PDF exports (${box.w} x ${box.h} px = ${n2(box.w * PT)} x ${n2(box.h * PT)} bp)`,
    `  \\useasboundingbox (0,0) rectangle (${box.w},${box.h});`,
    // as coordenadas contam a partir do canto da página: um desenho longe da origem não
    // estoura o limite de tamanho do TeX (~16000 pt)
    draw(nodes, [1, 0, 0, 1, -box.x, -box.y], '  ') + '\\end{tikzpicture}',
  ].join('\n');
  // as imagens são arquivos ao lado (o \includegraphics as procura na pasta do documento)
  const imgNote = imgFiles.size ? [`% Images: ${[...imgFiles.values()].filter(Boolean).join(', ')} must be in the same folder (the editor downloads a .zip with them).`] : [];
  if (!standalone) {
    return [
      `% ${safe} - drawn with zibzo. A TikZ picture: \\input{this file} in a document with \\usepackage{tikz}`,
      ...imgNote,
      '% (and amsmath/amssymb if it has formulas). Text and formulas are typeset by your document, in its fonts;',
      '% the fonts must be scalable to any size: load lmodern (or fix-cm) if LaTeX warns about font sizes. With lmodern,',
    '% also add \\DeclareFontFamily{OMX}{lmex}{}\\DeclareFontShape{OMX}{lmex}{m}{n}{<->lmex10}{} or sums, integrals and big brackets stay small.',
    '% Texts use \\sffamily, \\rmfamily or \\ttfamily (with \\bfseries, \\itshape): for Helvetica, Times and Courier as on',
    '% the screen, use \\usepackage{helvet} and \\renewcommand{\\rmdefault}{ptm}\\renewcommand{\\ttdefault}{pcr}.',
    '% The other fonts are named directly and need \\usepackage[T1]{fontenc}: TeX Gyre (qpl, qbk, qcs, qag, qzc) for',
    '% Palatino, Bookman, New Century Schoolbook, Avant Garde and Zapf Chancery; Symbol and Zapf Dingbats from psnfss.',
      picture, '',
    ].join('\n');
  }
  return [
    `% ${safe} - drawn with zibzo. Compile with pdflatex (or xelatex): the PDF has exactly the size of the drawing.`,
    ...imgNote,
    '\\documentclass[tikz, border=0pt]{standalone}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage{lmodern}  % scalable fonts: text and formulas at the exact size of the drawing',
    '\\DeclareFontFamily{OMX}{lmex}{}\\DeclareFontShape{OMX}{lmex}{m}{n}{<->lmex10}{}  % big symbols (sums, integrals, brackets) scale too',
    '\\usepackage{helvet}   % plain text in Helvetica, as on the screen (remove to use the default sans serif)',
    '\\renewcommand{\\rmdefault}{ptm}\\renewcommand{\\ttdefault}{pcr}  % serif text in Times and monospaced in Courier, as on the screen',
    LM_DECL + '  % Latin Modern at its 10 pt design, at any size (as on the screen)',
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

export function toPSfrag(doc, { margin = 20, title = 'drawing', name = 'drawing', fonts = {} } = {}) {
  const sc = scene(doc, margin);
  const paper = sc.bg || [1, 1, 1];
  const labels = [];
  const n2 = (v) => String(+(+v).toFixed(2));
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  // troca, numa cópia da cena, cada texto e cada fórmula por uma etiqueta
  const walk = (list, ctm, op) => list.map((n) => {
    // opacidade zero (por exemplo o traço com opacidade 0): nada aparece, nem etiqueta
    if (n.t === 'alpha') return op * n.op > 0.002 ? { ...n, kids: walk(n.kids, ctm, op * n.op) } : { ...n, kids: [] };
    // texto com degradê, padrão ou contorno: fica desenhado no próprio EPS (exato), sem etiqueta
    if (n.t === 'text' && !plainText(n)) return n;
    if (n.t === 'text') {
      const tag = `tx${labels.length + 1}`;
      labels.push({ tag, kind: 'text', str: n.str, m: ctm, size: n.size, fill: n.fill, op, font: n.font });
      return { ...n, str: tag, font: 'F1' };
    }
    if (n.t !== 'q') return n;
    const m = mul(ctm, n.m);
    // fórmula com degradê, padrão ou contorno: fica desenhada no EPS (exata), sem etiqueta
    if (n.tex && n.tex.styled) return { ...n, kids: walk(n.kids, m, op) };
    if (n.tex) {
      const tag = `eq${labels.length + 1}`;
      labels.push({ tag, kind: 'tex', str: n.tex.src, m, size: n.tex.size, fill: n.tex.fill, op });
      return { ...n, kids: [{ t: 'text', x: n.tex.x, y: n.tex.y, size: n.tex.size, str: tag, fill: n.tex.fill, font: 'F1' }] };
    }
    return { ...n, kids: walk(n.kids, m, op) };
  });
  const eps = epsOf({ ...sc, nodes: walk(sc.nodes, IDENT, 1) }, title, fonts);

  const frags = labels.map((l) => {
    const c = l.fill.map((v, i) => paper[i] * (1 - l.op) + l.op * v);
    const fs = l.size * scaleOf(l.m) * PT;
    const font = `\\fontsize{${n2(fs)}bp}{${n2(fs * 1.25)}bp}\\selectfont`;
    const body = l.kind === 'tex' ? `$\\displaystyle ${l.str.replace(/\s*\n\s*/g, ' ').trim()}$` : `${texFamily(l.font)} ${texText(l.str, l.font)}`;
    const what = l.kind === 'tex' ? 'formula' : 'text';
    return `% ${what}\n\\psfrag{${l.tag}}[Bl][Bl]{\\color${texColorArg(c)}${font} ${body}}`;
  });
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[%\\{}]/g, '');
  const tex = [
    `% ${safe} - drawn with zibzo. LaTeX + PSfrag: ${name}.eps has short tags (tx1, eq2, ...) where`,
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
    '\\DeclareFontFamily{OMX}{lmex}{}\\DeclareFontShape{OMX}{lmex}{m}{n}{<->lmex10}{}  % big symbols (sums, integrals, brackets) scale too',
    '\\usepackage{helvet}   % plain text in Helvetica, as on the screen (remove to use the default sans serif)',
    '\\renewcommand{\\rmdefault}{ptm}\\renewcommand{\\ttdefault}{pcr}  % serif text in Times and monospaced in Courier, as on the screen',
    LM_DECL + '  % Latin Modern at its 10 pt design, at any size (as on the screen)',
    '\\usepackage{amsmath, amssymb}',
    '\\usepackage{xcolor}',
    '\\usepackage{graphicx}',
    '\\usepackage{psfrag}',
    '\\begin{document}',
    ...frags,
    `\\includegraphics[hiresbb]{${name}.eps}`, // hiresbb: a caixa exata (a %%BoundingBox é arredondada para cima)
    '\\end{document}', '',
  ].join('\n');
  return { eps, tex };
}
// a fonte de um texto no LaTeX: família (\sffamily = Helvetica com o pacote helvet, \rmfamily =
// Times e \ttfamily = Courier com as linhas do preâmbulo), negrito e itálico
// As outras, pelos nomes das fontes no LaTeX: TeX Gyre (qpl, qbk, qcs, qag, qzc), Latin Modern
// sempre no desenho de 10 pt (mxlmr, declarada no preâmbulo: o lmodern troca de desenho conforme o
// tamanho, e as larguras mudam) e Symbol e Zapf Dingbats do psnfss (psy, pzd).
const TEX_FAMILY = { palatino: 'qpl', bookman: 'qbk', schoolbook: 'qcs', avantgarde: 'qag', chancery: 'qzc', lmodern: 'mxlmr' };
function texFamily(key) {
  const f = FONT_OF_KEY[key] || FONT_OF_KEY.F1;
  if (f.family === 'symbol') return '\\usefont{U}{psy}{m}{n}';
  if (f.family === 'dingbats') return '\\usefont{U}{pzd}{m}{n}';
  if (TEX_FAMILY[f.family]) return `\\fontfamily{${TEX_FAMILY[f.family]}}\\fontseries{${f.bold ? 'b' : 'm'}}\\fontshape{${f.italic || f.family === 'chancery' ? 'it' : 'n'}}\\selectfont`;
  return { sans: '\\sffamily', serif: '\\rmfamily', mono: '\\ttfamily' }[f.family] + (f.bold ? '\\bfseries' : '') + (f.italic ? '\\itshape' : '');
}
// Latin Modern de 10 pt em qualquer tamanho
const LM_DECL = '\\DeclareFontFamily{T1}{mxlmr}{}\\DeclareFontShape{T1}{mxlmr}{m}{n}{<->ec-lmr10}{}\\DeclareFontShape{T1}{mxlmr}{b}{n}{<->ec-lmbx10}{}\\DeclareFontShape{T1}{mxlmr}{m}{it}{<->ec-lmri10}{}\\DeclareFontShape{T1}{mxlmr}{b}{it}{<->ec-lmbxi10}{}';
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
