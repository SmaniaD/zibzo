// zibzo — export to PDF and EPS (encapsulated PostScript), vector, without libraries.
//
// Both come from the same place as the SVG: from `spec(o)`, which says how each object is drawn.
// First the document becomes a neutral "scene" (paths already as Bézier curves, colors as
// numbers, matrices); then each format writes the scene in its own language. That way PDF and EPS have
// the same shapes, in the same order and at the same size as the SVG.
//
// Size: 1 SVG px is 1/96 inch and 1 PDF/EPS pt is 1/72, so each px becomes
// 0.75 pt. The page is exactly the drawing's box (the same as the SVG), with no extra paper.
//
// What can't be identical:
//   - text uses the standard PDF/PostScript Helvetica (the SVG asks for "Helvetica, Arial"), and only
//     the Latin characters (Windows-1252 in PDF, Latin-1 in EPS); the rest becomes "?". Formulas
//     LaTeX doesn't have that limit: they are already outlines.
//   - EPS has no transparency: opacity becomes the color mixed with white.
//
// TikZ and LaTeX: the same drawing written as a tikzpicture. Here formulas DON'T go as
// outlines: their LaTeX code goes, to be typeset by the document itself, with its
// fonts; ordinary text also becomes LaTeX text.
//
// Used by the server (/api/room/<name>.pdf, .eps, .tikz and .tex) and by the browser (download button).

import { FONTS, UNI2SYM, bentByLens, isSoftMask, maskFade, masksOf, maskSegs, charWidth, widthsOf, imageMesh, docBg, drawingBox, faceId, fillLayers, hatchDot, hatchWidth, imageLookup, imageOf, setFormulaFlattener, sortedObjects, spec, textFont, textLayout, textLines, textPaint, textWidth, hasMath, withTileDoc } from './shared.js';
import { unzlibSync, zlibSync } from './vendor/fflate/fflate.js';
import { parsePath, shapeSegs } from './pathsegs.js';

const PT = 0.75;

// ------------------------------------------------------------------ matrizes
// [a b c d e f]:  x' = a·x + c·y + e,  y' = b·x + d·y + f

const IDENT = [1, 0, 0, 1, 0, 0];
// mul(m, n): first n, then m (like two transform="" in a row in SVG)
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

// returns [r, g, b] from 0 to 1, null for "no paint", or undefined if not understood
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
// (the path segments themselves: pathsegs.js)

// The pieces of a formula as outlines, for "convert to shapes": one per element of the
// MathJax drawing (each symbol, each fraction bar), in the object's space before
// rotation. color: the piece's own color (\color{...}), or null = the formula's.
// segs in the shapeSegs format (M, L, C, Z); lines become rectangles of their width.
export function formulaPieces(o) {
  const out = [];
  const k = o.size / 1000;
  const top = mul([1, 0, 0, 1, o.x, o.y], mul([k, 0, 0, k, 0, 0], [1, 0, 0, 1, -o.mj.vb[0], -o.mj.vb[1]]));
  const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const walk = ([tag, a, kids], m, color, sw) => {
    m = mul(m, parseTransform(a.transform));
    // (the color goes as #rrggbb: MathJax's \color may come with a name, "red", which the drawing doesn't accept)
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
      // stroke without area: becomes a band of its width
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

// the whole formula as a single path, for shared.js to draw the styled formula
const nf = (v) => String(Math.round(v * 100) / 100);
setFormulaFlattener((mj) => formulaPieces({ mj, size: 1000, x: 0, y: 0 }).map((p) => p.segs.map((g) => g[0] + g.slice(1).map(nf).join(' ')).join('')).join(''));

// ----------------------------------------------------------------------- cena
// nodes:  { t: 'q', m, clip?, kids }          saves the state, applies the matrix (and the clip), draws, restores
//       { t: 'path', segs, fill, stroke, sw, dash, cap, join }     fill: null | [r,g,b] | { pat } | { grad }
//         grad: { kind: 'linear' | 'radial', c1, c2 ([r,g,b]), x1, y1, x2, y2 | m }  (in the object's space)
//       { t: 'text', x, y, size, str, fill, font, stroke?, sw, dash, cap, join, pair?, al?, ax? }
//         x = where the line starts; al ('c' | 'r') + ax: a centered or right-aligned line and its
//         anchor (center or end of the line), for TikZ and PSfrag, where LaTeX sets the letters
//         fill like the path's (color, { pat }, { grad } or null = hollow); stroke = letter outline.
//         pair: half of a background + pattern pair (the same text twice)
//       { t: 'alpha', op, kids }            an object with opacity (the whole set is translucent)

// style an SVG element inherits when it says nothing
const SVG_DEFAULT = { fill: [0, 0, 0], stroke: null, sw: 1, dash: null, cap: 0, join: 0 };
const CAPS = { butt: 0, round: 1, square: 2 }, JOINS = { miter: 0, round: 1, bevel: 2 };

// paints: what a fill="url(#id)" means (the object's own pattern or gradient)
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

// The 12 standard PDF/PostScript fonts and the symbol ones (none needs to go inside the
// file). The short name (F1...) is the resource's in the PDF and the font's in the EPS; F1 and F2 remain
// Helvetica and Times. Fsymbol also provides the Greek letters and symbols the text font lacks.
const PS_FONTS = {
  F1: 'Helvetica', F2: 'Times-Roman', F3: 'Helvetica-Bold', F4: 'Helvetica-Oblique', F5: 'Helvetica-BoldOblique',
  F6: 'Times-Bold', F7: 'Times-Italic', F8: 'Times-BoldItalic', F9: 'Courier', F10: 'Courier-Bold', F11: 'Courier-Oblique', F12: 'Courier-BoldOblique',
};
const SYM_FONTS = { Fsymbol: 'Symbol', Fdingbats: 'ZapfDingbats' };
// The PDF embeds those that are used too, so print shops (which ask for every font inside the file) take it and
// every reader and printer shows the same letters: TeX Gyre Heros, Termes and Cursor (the metrics of Helvetica,
// Times and Courier; the outline-* files), Standard Symbols PS and D050000L. Per key: file, font name, box, ascent,
// descent, cap height, slant, stem, flags (as in FACES) and the width table (widthsOf; null = Courier, 600 for all).
// Without the file: the standard font, not embedded, as before.
const STD_FACES = {
  F1: ['outline-sans-r', 'TeXGyreHeros-Regular', [-58, -230, 1000, 961], 784, -216, 729, 0, 88, 32, 'sans'],
  F3: ['outline-sans-b', 'TeXGyreHeros-Bold', [-53, -229, 1003, 962], 784, -216, 729, 0, 140, 32, 'sansB'],
  F4: ['outline-sans-i', 'TeXGyreHeros-Italic', [-115, -230, 1058, 961], 784, -216, 729, -12, 88, 96, 'sans'],
  F5: ['outline-sans-bi', 'TeXGyreHeros-BoldItalic', [-114, -230, 1069, 962], 784, -216, 729, -12, 140, 96, 'sansB'],
  F2: ['outline-serif-r', 'TeXGyreTermes-Regular', [-70, -226, 1000, 896], 783, -217, 662, 0, 84, 32, 'serif'],
  F6: ['outline-serif-b', 'TeXGyreTermes-Bold', [-64, -230, 1000, 931], 795, -205, 676, 0, 139, 32, 'serifB'],
  F7: ['outline-serif-i', 'TeXGyreTermes-Italic', [-168, -235, 1120, 905], 795, -205, 653, -15, 76, 96, 'serifI'],
  F8: ['outline-serif-bi', 'TeXGyreTermes-BoldItalic', [-200, -235, 1123, 916], 795, -205, 669, -15, 121, 96, 'serifBI'],
  F9: ['outline-mono-r', 'TeXGyreCursor-Regular', [-12, -201, 612, 792], 814, -186, 563, 0, 51, 32, null],
  F10: ['outline-mono-b', 'TeXGyreCursor-Bold', [-34, -250, 635, 863], 795, -205, 583, 0, 106, 32, null],
  F11: ['outline-mono-i', 'TeXGyreCursor-Italic', [-61, -201, 767, 792], 814, -186, 563, -12, 51, 96, null],
  F12: ['outline-mono-bi', 'TeXGyreCursor-BoldItalic', [-61, -250, 799, 873], 795, -205, 583, -12, 106, 96, null],
  Fsymbol: ['symbol', 'StandardSymbolsPS', [-180, -293, 1090, 1010], 778, -222, 673, 0, 85, 4, 'symbol'],
  Fdingbats: ['dingbats', 'D050000L', [-1, -144, 981, 819], 857, -143, 691, 0, 90, 4, 'dingbats'],
};
// the codes of Symbol and Zapf Dingbats -> glyph names in those files (their own encoding isn't stored in the CFF)
const SYM_CODES = {
  Fsymbol: '32 space exclam universal numbersign existential percent ampersand suchthat parenleft parenright asteriskmath plus comma minus period slash zero one two three four five six seven eight nine colon semicolon less equal greater question congruent Alpha Beta Chi Delta Epsilon Phi Gamma Eta Iota theta1 Kappa Lambda Mu Nu Omicron Pi Theta Rho Sigma Tau Upsilon sigma1 Omega Xi Psi Zeta bracketleft therefore bracketright perpendicular underscore radicalex alpha beta chi delta epsilon phi gamma eta iota phi1 kappa lambda mu nu omicron pi theta rho sigma tau upsilon omega1 omega xi psi zeta braceleft bar braceright similar 128 apple 160 Euro Upsilon1 minute lessequal fraction infinity florin club diamond heart spade arrowboth arrowleft arrowup arrowright arrowdown degree plusminus second greaterequal multiply proportional partialdiff bullet divide notequal equivalence approxequal ellipsis arrowvertex arrowhorizex carriagereturn aleph Ifraktur Rfraktur weierstrass circlemultiply circleplus emptyset intersection union propersuperset reflexsuperset notsubset propersubset reflexsubset element notelement angle gradient registerserif copyrightserif trademarkserif product radical dotmath logicalnot logicaland logicalor arrowdblboth arrowdblleft arrowdblup arrowdblright arrowdbldown lozenge angleleft registersans copyrightsans trademarksans summation parenlefttp parenleftex parenleftbt bracketlefttp bracketleftex bracketleftbt bracelefttp braceleftmid braceleftbt braceex 241 angleright integral integraltp integralex integralbt parenrighttp parenrightex parenrightbt bracketrighttp bracketrightex bracketrightbt bracerighttp bracerightmid bracerightbt',
  Fdingbats: '32 space a1 a2 a202 a3 a4 a5 a119 a118 a117 a11 a12 a13 a14 a15 a16 a105 a17 a18 a19 a20 a21 a22 a23 a24 a25 a26 a27 a28 a6 a7 a8 a9 a10 a29 a30 a31 a32 a33 a34 a35 a36 a37 a38 a39 a40 a41 a42 a43 a44 a45 a46 a47 a48 a49 a50 a51 a52 a53 a54 a55 a56 a57 a58 a59 a60 a61 a62 a63 a64 a65 a66 a67 a68 a69 a70 a71 a72 a73 a74 a203 a75 a204 a76 a77 a78 a79 a81 a82 a83 a84 a97 a98 a99 a100 128 a89 a90 a93 a94 a91 a92 a205 a85 a206 a86 a87 a88 a95 a96 160 space a101 a102 a103 a104 a106 a107 a108 a112 a111 a110 a109 a120 a121 a122 a123 a124 a125 a126 a127 a128 a129 a130 a131 a132 a133 a134 a135 a136 a137 a138 a139 a140 a141 a142 a143 a144 a145 a146 a147 a148 a149 a150 a151 a152 a153 a154 a155 a156 a157 a158 a159 a160 a161 a163 a164 a196 a165 a192 a166 a167 a168 a169 a170 a171 a172 a173 a162 a174 a175 a176 a177 a178 a179 a193 a180 a199 a181 a200 a182 241 a201 a183 a184 a197 a185 a194 a198 a186 a195 a187 a188 a189 a190 a191',
};
// The fonts that come with the editor (public/fonts/<id>.otf and .pfa): font name; the similar
// standard one, used when the file didn't come; box, ascent, descent, cap height,
// slant, stem and flags, for the PDF FontDescriptor. Generated from the files themselves.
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
// the key (resource name) for family + bold + italic; those that come with the editor: F<file>
const keyOf = (f) => (FONT_KEY[f.family] ? FONT_KEY[f.family][(f.bold ? 1 : 0) + (f.italic ? 2 : 0)] : 'F' + faceId(f));
// family, bold and italic of each key (for TikZ)
const FONT_OF_KEY = {};
for (const fam in FONTS) for (let i = 0; i < FONTS[fam].faces; i++) { const f = { family: fam, bold: !!(i & 1), italic: !!(i & 2) }; FONT_OF_KEY[keyOf(f)] = f; }
const fontOf = (a) => {
  const fam = String(a['font-family'] || ''), w = String(a['font-weight'] || ''), st = String(a['font-style'] || '');
  const family = Object.keys(FONTS).find((k) => FONTS[k].css === fam) || (/courier|mono/i.test(fam) ? 'mono' : /times|serif/i.test(fam) && !/sans/i.test(fam) ? 'serif' : 'sans');
  const bold = w === 'bold' || w === 'bolder' || +w >= 600, italic = st === 'italic' || st === 'oblique';
  return keyOf(textFont({ font: family, bold, italic }));
};
// the face file of a key (null: standard font)
const faceOfKey = (k) => (FONT_OF_KEY[k] && FONTS[FONT_OF_KEY[k].family].web && !FONTS[FONT_OF_KEY[k].family].sym ? faceId(FONT_OF_KEY[k]) : null);
// The font files the drawing's PDF or EPS needs ('.otf' in PDF, '.pfa' in EPS),
// for the exporter to load beforehand and pass in { fonts: { file: content } }.
export function fontFiles(doc, ext) {
  const out = new Set();
  for (const o of Object.values(doc.objects)) {
    if (o.type !== 'text') continue;
    const key = keyOf(textFont(o)), id = faceOfKey(key);
    if (id) out.add(id + ext);
    // the PDF embeds the standard ones too (STD_FACES), and Symbol when a letter falls back to it
    if (ext === '.otf' && STD_FACES[key]) out.add(STD_FACES[key][0] + ext);
    if (ext === '.otf' && [...textLines(o).join('')].some((ch) => UNI2SYM.has(ch))) out.add('symbol.otf');
  }
  return [...out];
}
// Splits a line into single-font pieces, with the bytes of each character: what the text
// font lacks and Symbol has (Greek, symbols) goes in Symbol; the rest that is missing, "?".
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

// The letters of a text, as the PDF writes them: per line, the font file (public/fonts) and the
// character to look up in it. For "convert text to shapes", which reads each letter's outline.
// Helvetica, Times and Courier: the TeX Gyre fonts with the same metrics (outline-<family>-<style>.otf).
const STY_OF = (f) => (f.bold ? (f.italic ? 'bi' : 'b') : f.italic ? 'i' : 'r');
let CP1252_BACK = null; // code -> Unicode (built on first use)
export const textGlyphs = (o) => textLines(o).map((line) => strGlyphs(o, line));
// the letters of one run of text (a text with formulas: each run of letters between them)
export function strGlyphs(o, line) {
  CP1252_BACK ||= Object.fromEntries(Object.entries(CP1252).map(([u, c]) => [c, +u]));
  const key = keyOf(textFont(o));
  const fileOf = (k) => {
    if (k === 'Fsymbol') return 'symbol';
    const f = FONT_OF_KEY[k] || FONT_OF_KEY.F1;
    return FONT_KEY[f.family] ? `outline-${f.family}-${STY_OF(f)}` : faceId(f);
  };
  const items = [];
  for (const r of textRuns(line, key, CP1252)) {
    const file = fileOf(r.key), sym = r.key === 'Fsymbol' || FONTS[(FONT_OF_KEY[r.key] || {}).family]?.sym;
    for (const b of r.bytes) items.push({ file, ch: String.fromCharCode(sym || b < 128 || b >= 160 ? b : CP1252_BACK[b] || 63) });
  }
  return items;
}

// node in the format [tag, attributes, children | "text"] (MathJax formulas and hatching tiles)
// paints: the object's gradient/pattern (url(#...)), for styled formulas
function treeNode([tag, a, kids], inh, paints) {
  const st = styleOf(a, inh, paints);
  if (a['font-size'] !== undefined && parseFloat(a['font-size']) > 0) st.size = parseFloat(a['font-size']);
  if (a['font-family'] !== undefined || a['font-weight'] !== undefined || a['font-style'] !== undefined) {
    st.fontA = { ...inh.fontA, ...['font-family', 'font-weight', 'font-style'].reduce((o, k) => (a[k] !== undefined ? { ...o, [k]: a[k] } : o), {}) };
    st.font = fontOf(st.fontA);
  }
  const m = parseTransform(a.transform);
  const wrap = (inner, extra) => (inner.length ? (isIdent(m) && !extra ? inner : [{ t: 'q', m, kids: inner, ...extra }]) : []);
  if (tag === 'g') {
    const inner = Array.isArray(kids) ? kids.flatMap((k) => treeNode(k, st, paints)) : [];
    // a tiling's copy clipped to the fundamental domain (data-clip: the polygon, "x,y x,y …")
    if (a['data-clip'] && inner.length) {
      const P = String(a['data-clip']).trim().split(/\s+/).map((q) => q.split(',').map(Number));
      if (P.length > 2 && P.every((q) => q.length === 2 && q.every(Number.isFinite))) return wrap([{ t: 'clip', segs: [...P.map((q, i) => [i ? 'L' : 'M', q[0], q[1]]), ['Z']], kids: inner }]);
    }
    return wrap(inner);
  }
  if (tag === 'clipPath') return [];
  if (tag === 'svg') {
    // inner <svg>: a window (x, y, width, height) that shows the whole viewBox, without
    // distorting, centered, and clips whatever overflows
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
    return wrap(partAlpha({ t: 'text', x: +a.x || 0, y: +a.y || 0, size: st.size || 16, str: kids, fill: st.fill, font: st.font || 'F1' }, a));
  }
  const p = pathNode(tag, a, st);
  // (fill-opacity / stroke-opacity of a tiling's motif shape: without them a translucent shape on top of the
  // motif came out opaque and hid the rest of the motif in PDF, EPS and TikZ)
  return p ? wrap(partAlpha(p, a)) : [];
}

// ---------------------------------------------------------------- images
// In PDF and EPS the image goes inside the file: JPEG as is (DCTDecode, both read
// JPEG), PNG unpacked into pixels (color + transparency separately, compressed with Flate).

const b64bytes = (s) => {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
// the bytes of the image file and the type ('png' | 'jpeg')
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
// PNG -> { w, h, rgb (3 bytes per pixel), alpha (1 byte per pixel, or null if fully opaque) }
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
  // sample c of pixel x of row y, in 0..255 (for a palette index, the raw number)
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
// the image ready for PDF/EPS (cached: opening a big PNG is costly); null = couldn't read it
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

// Opacity of each part (the element's fill-opacity, stroke-opacity): the fill and the stroke
// become two nodes, each in a group with its own opacity (the stroke on top), as SVG paints
function partAlpha(n, a) {
  const fo = a['fill-opacity'] != null ? +a['fill-opacity'] : 1, so = a['stroke-opacity'] != null ? +a['stroke-opacity'] : 1;
  if (!(fo < 1) && !(so < 1)) return [n];
  const wrap = (k, op) => (op < 1 ? { t: 'alpha', op, kids: [k] } : k);
  if (!n.fill || !n.stroke) return [wrap(n, n.fill ? fo : so)];
  // (a split text doesn't become a PSfrag tag, and TikZ writes only the fill half)
  const half = (k) => (n.t === 'text' ? { split: k, ...(k === 'fill' ? { ostroke: n.stroke } : {}) } : {});
  return [wrap({ ...n, stroke: null, ...half('fill') }, fo), wrap({ ...n, fill: null, ...half('stroke') }, so)];
}

// EPS has no transparency: a translucent shape mixes its color with the paper, so in a tiling's motif a translucent
// shape on top (e.g. a tinted glass over the motif) hid the shapes under it. Such a shape (one solid fill) becomes a
// 'veil' that keeps the shapes drawn before it, at the same level, to paint them again inside it, tinted with its
// color: the same colors as the screen where opaque shapes meet it
function veils(list) {
  const out = [];
  for (const n of list) {
    const k = n.t === 'alpha' && n.kids.length === 1 ? n.kids[0] : null;
    if (k && k.t === 'path' && Array.isArray(k.fill) && !k.stroke && out.length) out.push({ t: 'veil', op: n.op, shape: k, under: out.slice() });
    else out.push(n.kids && (n.t === 'q' || n.t === 'clip') ? { ...n, kids: veils(n.kids) } : n);
  }
  return out;
}

// a path painted in one go: only a fill (a color, a gradient or a light-and-shade piece) or only a stroke (a fill
// and a stroke overlap; a pattern draws many shapes)
const plainPart = (n) => n.t === 'path' && (n.fill ? !n.stroke && !n.fill.pat : Array.isArray(n.stroke) || !!(n.stroke && n.stroke.lumc));

// The box a drawing node covers, in the space of its list (m: that space's matrix to the root); null = nothing,
// a box without limits when not known
const ANY = [-Infinity, -Infinity, Infinity, Infinity];
function nodeBox(n, m) {
  const pts = (P) => {
    let b = null;
    for (const [x, y] of P) {
      const X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5];
      b = b ? [Math.min(b[0], X), Math.min(b[1], Y), Math.max(b[2], X), Math.max(b[3], Y)] : [X, Y, X, Y];
    }
    return b;
  };
  const segPts = (segs, w = 0) => segs.flatMap((g) => { const o = []; for (let i = 1; i + 1 < g.length; i += 2) o.push([g[i] - w, g[i + 1] - w], [g[i] + w, g[i + 1] + w]); return o; });
  const join = (bs) => bs.reduce((a, b) => (!b ? a : !a ? b : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]), null);
  const cut = (a, b) => (a && b ? (Math.max(a[0], b[0]) < Math.min(a[2], b[2]) && Math.max(a[1], b[1]) < Math.min(a[3], b[3]) ? [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])] : null) : a);
  if (n.t === 'path') return pts(segPts(n.segs, n.stroke ? (n.sw || 0) : 0));
  if (n.t === 'alpha') return join(n.kids.map((k) => nodeBox(k, m)));
  if (n.t === 'clip') return cut(join(n.kids.map((k) => nodeBox(k, m))), pts(segPts(n.segs)));
  if (n.t === 'q') {
    const mm = mul(m, n.m), inner = join(n.kids.map((k) => nodeBox(k, mm)));
    const [x, y, w, h] = n.clip || [];
    return n.clip ? cut(inner, pts([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])) : inner;
  }
  return ANY;
}

// A pattern drawn over its shape's own opaque background (under): a translucent motif shape in one plain color that
// covers nothing else of the motif shows only that background, so its color is mixed with it here and it is painted
// opaque: the same colors, without transparency (PDF readers and print drivers are slow with thousands of
// translucent pieces, EPS has none). Shapes over other motif shapes keep their opacity.
function overUnder(list, under) {
  // what is drawn so far, in order: { b: box, P: outline (closed polyline) or null = the whole box, w: half the
  // stroke, n: the node, m: its matrix, clips: the clips around it ({ segs, eo, m } or { rect, m }) }
  const seen = [];
  const boxHit = (a, b) => Math.max(a[0], b[0]) < Math.min(a[2], b[2]) && Math.max(a[1], b[1]) < Math.min(a[3], b[3]);
  const meet = (r, q) => boxHit(r.b, q.b) && (!r.P || !q.P || outlinesMeet(r.P, q.P, r.w + q.w + 0.01));
  const half = (n, m) => (n.stroke ? (n.sw || 0) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) / 2 : 0);
  const entry = (n, m, clips) => { const b = nodeBox(n, m); return b && { b, P: n.t === 'path' ? outline(n.segs, m) : null, w: n.t === 'path' ? half(n, m) : 0, n, m, clips }; };
  // a node seen through a glass of color g at opacity op (null: can't, e.g. a pattern or a text)
  const tint = (n, g, op) => {
    const c = (q) => q.map((v, i) => g[i] * op + v * (1 - op));
    if (n.t === 'path') {
      const f = !n.fill ? null : Array.isArray(n.fill) ? c(n.fill) : n.fill.grad ? { grad: { ...n.fill.grad, c1: c(n.fill.grad.c1), c2: c(n.fill.grad.c2) } } : undefined;
      const st = !n.stroke ? null : Array.isArray(n.stroke) ? c(n.stroke) : undefined;
      return f === undefined || st === undefined ? null : { ...n, fill: f, stroke: st };
    }
    if (n.t === 'q' || n.t === 'clip') { const kids = n.kids.map((k) => tint(k, g, op)); return kids.includes(null) ? null : { ...n, kids }; }
    return null;
  };
  const inv = (M) => { const d = M[0] * M[3] - M[1] * M[2]; return [M[3] / d, -M[1] / d, -M[2] / d, M[0] / d, (M[2] * M[5] - M[3] * M[4]) / d, (M[1] * M[4] - M[0] * M[5]) / d]; };
  // node r.n redrawn, from a list whose matrix is m, with its own clips around it
  const again = (r, kid, m) => {
    let at = r.m, node = kid;
    for (let i = r.clips.length - 1; i >= 0; i--) {
      const c = r.clips[i];
      node = { t: 'q', m: mul(inv(c.m), at), kids: [node] };
      node = c.rect ? { t: 'q', m: IDENT, clip: c.rect, kids: [node] } : { t: 'clip', segs: c.segs, eo: c.eo, kids: [node] };
      at = c.m;
    }
    return { t: 'q', m: mul(inv(m), at), kids: [node] };
  };
  const walk = (nodes, m, clips) => nodes.map((n) => {
    const k = n.t === 'alpha' && n.kids.length === 1 ? n.kids[0] : null;
    if (k && k.t === 'path' && Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12 && (Array.isArray(k.fill) ? !k.stroke : !k.fill && Array.isArray(k.stroke))) {
      const q = entry(k, m, clips);
      const under2 = q && seen.filter((r) => meet(r, q));
      const c = (v) => v.map((x, i) => under[i] * (1 - n.op) + x * n.op);
      let out = null;
      if (q && !under2.length) out = k.fill ? { ...k, fill: c(k.fill) } : { ...k, stroke: c(k.stroke) };
      else if (q && k.fill) {
        // over other motif shapes: inside it, its color over the background, then those shapes again, seen through it
        const redo = under2.map((r) => { const t = tint(r.n, k.fill, n.op); return t && again(r, t, m); });
        if (!redo.includes(null)) out = { t: 'clip', segs: k.segs, kids: [{ ...k, fill: c(k.fill) }, ...redo] };
      }
      if (out) { seen.push({ ...q, n: out }); return out; }
    }
    if (n.t === 'q') return { ...n, kids: walk(n.kids, mul(m, n.m), n.clip ? [...clips, { rect: n.clip, m }] : clips) };
    if (n.t === 'clip') return { ...n, kids: walk(n.kids, m, [...clips, { segs: n.segs, eo: n.eo, m }]) };
    const e = entry(n, m, clips);
    if (e) seen.push(e);
    return n;
  });
  return walk(list, IDENT, []);
}
// a path's outline as one polyline through all its points (curves sampled), in the root space (null: too few points)
function outline(segs, m) {
  const P = [];
  let x = 0, y = 0;
  const at = (X, Y) => P.push([m[0] * X + m[2] * Y + m[4], m[1] * X + m[3] * Y + m[5]]);
  for (const g of segs) {
    if (g[0] === 'C') {
      for (let i = 1; i <= 8; i++) {
        const t = i / 8, u = 1 - t;
        at(u * u * u * x + 3 * u * u * t * g[1] + 3 * u * t * t * g[3] + t * t * t * g[5], u * u * u * y + 3 * u * u * t * g[2] + 3 * u * t * t * g[4] + t * t * t * g[6]);
      }
      x = g[5]; y = g[6];
    } else if (g[0] === 'M' || g[0] === 'L') { at(g[1], g[2]); x = g[1]; y = g[2]; }
  }
  return P.length > 2 ? P : null;
}
// whether two closed outlines come closer than d (they cross, one holds the other, or their edges are near)
function outlinesMeet(A, B, d) {
  const inside = ([x, y], P) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    return c;
  };
  if (inside(A[0], B) || inside(B[0], A)) return true;
  const segDist = (p, q, a, b) => {
    const cr = (o, s, t) => (s[0] - o[0]) * (t[1] - o[1]) - (s[1] - o[1]) * (t[0] - o[0]);
    if (cr(p, q, a) * cr(p, q, b) < 0 && cr(a, b, p) * cr(a, b, q) < 0) return 0;
    const pd = (o, s, t) => {
      const dx = t[0] - s[0], dy = t[1] - s[1], L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((o[0] - s[0]) * dx + (o[1] - s[1]) * dy) / L)) : 0;
      return Math.hypot(o[0] - s[0] - u * dx, o[1] - s[1] - u * dy);
    };
    return Math.min(pd(p, a, b), pd(q, a, b), pd(a, p, q), pd(b, p, q));
  };
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) if (segDist(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length]) < d) return true;
  return false;
}

// A pattern's matrix m (cells of side g) with its origin moved by whole cells next to the shape's first point (the
// same tiling): PDFium placed the cells of a pattern with transparency inside half a cell off when the origin lay far
// from the shape (a big pattern offset), in the PDF and in PDFs made from the EPS
function nearOrigin(m, g, segs) {
  const q0 = segs && segs[0], det = m[0] * m[3] - m[1] * m[2];
  if (!q0 || q0.length < 3 || !det || !(g > 0)) return m;
  const X = q0[1] - m[4], Y = q0[2] - m[5], u = (m[3] * X - m[2] * Y) / det, v = (-m[1] * X + m[0] * Y) / det;
  return mul(m, [1, 0, 0, 1, Math.floor(u / g) * g, Math.floor(v / g) * g]);
}

// whether a drawing tree has a translucent part (an 'alpha' node)
const hasAlpha = (list) => list.some((n) => n.t === 'alpha' || (n.kids && hasAlpha(n.kids)));

// The paints a tiling's cell defines for its motif (each motif shape's gradient or pattern, in the
// cell's <defs>), so that fill="url(#...)" inside the cell finds them; without them the shape went black
function treePaints(tree, paints = {}) {
  for (const [tag, a, kids] of tree) {
    if (tag === 'g' && Array.isArray(kids)) { treePaints(kids, paints); continue; }
    if (!a || !a.id) continue;
    if ((tag === 'linearGradient' || tag === 'radialGradient') && Array.isArray(kids) && kids.length) {
      const c1 = parseColor(kids[0][1]['stop-color']) || [0, 0, 0], c2 = parseColor(kids[kids.length - 1][1]['stop-color']) || c1;
      paints[a.id] = { grad: tag === 'radialGradient' ? { kind: 'radial', c1, c2, m: parseTransform(a.gradientTransform) } : { kind: 'linear', c1, c2, x1: +a.x1, y1: +a.y1, x2: +a.x2, y2: +a.y2 } };
    } else if (tag === 'pattern' && Array.isArray(kids)) {
      paints[a.id] = { pat: { g: +a.width, m: parseTransform(a.patternTransform), kids: kids.flatMap((k) => treeNode(k, SVG_DEFAULT)), color: [0, 0, 0] } };
    }
  }
  return paints;
}

// A tiling's main color (its first motif shape's fill, else its outline): the one color TikZ writes
// a text filled with that tiling in (black told nothing about the tiling)
function motifColor(list) {
  for (const n of list) {
    const c = n.kids ? motifColor(n.kids) : n.t === 'path' ? (Array.isArray(n.fill) ? n.fill : n.fill && n.fill.grad ? n.fill.grad.c1 : n.stroke) : null;
    if (c) return c;
  }
  return null;
}

function objectNode(o, img) {
  if (o.type === 'image') return imageNodes(o, img);
  const s = spec(o);
  const kids = [];
  const paints = {};
  let under = null; // the solid background just painted under the pattern
  for (const e of s.els) {
    if (e.tag === 'pattern') {
      const g = +e.a.width, fl = fillLayers(o);
      // (kind and color serve TikZ, which redraws the hatching line by line; a pattern bent by a lens goes as its shapes, like a tiling's)
      const pk = e.tree.flatMap((k) => treeNode(k, SVG_DEFAULT, treePaints(e.tree)));
      paints[e.a.id] = { pat: { g, m: parseTransform(e.a.patternTransform), kids: pk, kind: e.bent || e.tex ? 'tile' : fl.pat, ...(e.bent ? { bent: true } : {}), ...(e.tex ? { tex: true } : {}), hw: o.hw, color: (fl.pat === 'tile' && motifColor(pk)) || parseColor(fl.pcol) || [0, 0, 0], ...(e.lum ? { lum: e.lum } : {}) } };
      continue;
    }
    if (e.grad) {
      paints[e.a.id] = { grad: { ...e.grad, c1: parseColor(e.grad.c1) || [0, 0, 0], c2: parseColor(e.grad.c2) || [0, 0, 0] } };
      continue;
    }
    if (e.lines) {
      // the letter can have a fill (color, gradient, pattern or nothing) and an outline, like a shape
      const st = styleOf(e.a, { ...SVG_DEFAULT, fill: [0, 0, 0] }, paints);
      const stroke = st.stroke && st.sw > 0 ? st.stroke : null;
      if (!st.fill && !stroke) continue;
      const font = fontOf(e.a), pair = s.els.some((x) => x.under);
      for (const l of e.lines) {
        if (l.t) kids.push(...partAlpha({ t: 'text', x: l.lx ?? l.x, y: l.y, ...(l.al ? { al: l.al, ax: l.x } : {}), size: +e.a['font-size'], str: l.t, fill: st.fill, font, stroke, sw: st.sw, dash: st.dash, cap: st.cap, join: st.join, ...(pair ? { pair: true } : {}) }, e.a));
      }
      continue;
    }
    if (e.tree) { kids.push(...treeNode([e.tag, e.a, e.tree], SVG_DEFAULT, paints)); continue; }
    const p = pathNode(e.tag, e.a, styleOf(e.a, SVG_DEFAULT, paints));
    // (the styled formula is a path with its own transform)
    if (!p) continue;
    const parts = partAlpha(p, e.a);
    // a translucent pattern over the object's own opaque background: EPS (no transparency) mixes it
    // with that color instead of the paper's (see toEPS)
    // (a gradient background: its middle color, the closest one color can get; mixing with the paper turned the
    // translucent pattern pale gray over any gradient)
    if (e.under) {
      const g = p.fill && p.fill.grad, solid = Array.isArray(p.fill) ? p.fill : g ? g.c1.map((v, k) => (v + g.c2[k]) / 2) : null;
      under = solid && !(e.a['fill-opacity'] != null && +e.a['fill-opacity'] < 1) ? solid : null;
    }
    else if (under && p.fill && p.fill.pat) {
      for (const q of parts) {
        if (q.t === 'alpha' && q.kids[0].fill) q.under = under;
        // (and translucent shapes inside the pattern's motif, for an opaque pattern too)
        const k = q.t === 'alpha' ? q.kids[0] : q;
        if (k.fill && k.fill.pat) k.fill = { ...k.fill, pat: { ...k.fill.pat, kids: overUnder(k.fill.pat.kids, under), under } };
      }
      under = null;
    }
    kids.push(...(e.a.transform ? [{ t: 'q', m: parseTransform(e.a.transform), kids: parts }] : parts));
  }
  if (!kids.length) return null;
  const node = { t: 'q', m: parseTransform(s.transform), kids };
  // (bent by a lens: the letters are outlines, drawn like a shape; LaTeX doesn't set them again)
  if (o.type === 'text' && hasMath(o) && !s.els.some((e) => e.textOutline)) {
    // a text with formulas, for the LaTeX exporters: per line, its pieces (letters and formula
    // code), where it is anchored and its baseline; one color (see latexColor). styled: with a fill or
    // outline (PSfrag leaves it drawn in the EPS)
    const lay = textLayout(o);
    if (lay.rich) {
      node.tline = {
        al: lay.al, size: o.size, font: keyOf(textFont(o)), fill: latexColor(o), styled: !textPaint(o).legacy,
        lines: lay.runs.map((rs, i) => ({ x: lay.al === 'l' ? lay.xs[i] : lay.ax, y: lay.ys[i], parts: rs.map((r) => (r.mj ? { m: r.m } : { s: r.s })) })),
      };
    }
  }
  if (o.type === 'tex') {
    // for the LaTeX exporter: the formula's code and where its baseline is
    const k = o.size / 1000;
    // styled: with fill/outline (LaTeX doesn't reproduce it: PSfrag leaves it drawn in the EPS);
    // fill: the single color for LaTeX (TikZ), as with text
    node.tex = { src: o.tex, x: o.x - o.mj.vb[0] * k, y: o.y - o.mj.vb[1] * k, size: o.size, fill: latexColor(o), styled: !textPaint(o).legacy || bentByLens(o), bent: bentByLens(o) };
  }
  return s.opacity !== undefined ? { t: 'alpha', op: s.opacity, kids: [node] } : node;
}

// The single color LaTeX (TikZ) writes a formula or a text with formulas in, the same for both:
// the letter color of a plain one; with a pattern, the pattern's color (the background, often light,
// made it disappear); a gradient's middle color; else the fill, or the outline's without a fill.
// A light fill with a dark outline: the outline's color.
function latexColor(o) {
  const tp = textPaint(o), fl = fillLayers(o), col = (c) => parseColor(c) || [0, 0, 0];
  if (tp.legacy) return col(tp.color);
  let fill = fl.pat ? col(fl.pcol)
    : fl.grad ? col(fl.base).map((v, i) => (v + col(fl.c2)[i]) / 2)
      : fl.base !== 'none' ? col(fl.base) : col(o.stroke);
  const lum = (k) => 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2], ol = o.ow > 0 && parseColor(o.stroke);
  if (ol && lum(fill) > 0.6 && lum(ol) < lum(fill) - 0.25) fill = ol;
  return fill;
}

// The image and the frame are two nodes, each with its own opacity (as in spec: the translucent
// frame paints on top of the image)
function imageNodes(o, img) {
  const s = spec(o, img), m = parseTransform(s.transform), out = [];
  const wrap = (kid, op) => { const q = { t: 'q', m, kids: [kid] }; return op < 1 ? { t: 'alpha', op, kids: [q] } : q; };
  const op = o.op < 1 ? o.op : 1;
  const pic = { t: 'img', id: o.img, x: o.x, y: o.y, w: o.w, h: o.h, flip: !!o.flip };
  const mesh = imageMesh(o);
  // bent by a lens: each triangle of the mesh, clipped, holds the image taken by its map (see imageMesh)
  if (imageOf(img.doc, o.img)) {
    if (mesh) {
      const tris = mesh.map((t) => ({ t: 'clip', segs: [['M', ...t.tri[0]], ['L', ...t.tri[1]], ['L', ...t.tri[2]], ['Z']], kids: [{ t: 'q', m: t.m, kids: [pic] }] }));
      out.push(op < 1 ? { t: 'alpha', op, kids: [{ t: 'q', m, kids: tris }] } : { t: 'q', m, kids: tris });
    } else out.push(wrap(pic, op));
  }
  const fr = s.els.find((e) => e.tag === 'rect' || (mesh && e.tag === 'path'));
  const p = fr && pathNode(fr.tag, fr.a, styleOf(fr.a, SVG_DEFAULT, {}));
  if (p) out.push(wrap(p, (o.fo ?? 1) * op));
  return out;
}

// the whole drawing: the box (the same as the SVG) and the objects in the order they are painted
// lumTiles false: patterns with light and shade stay whole (the PDF expands them itself, with smooth gradients: see lumPath)
function scene(doc, margin, { lumTiles: tiles = true, soft = false } = {}) {
  const box = drawingBox(doc, margin), by = sortedObjects(doc), nodes = [], img = Object.assign(imageLookup(doc), { doc });
  // chosen background (doc.bg): a page-sized rectangle, painted before everything.
  // Transparent or not chosen: nothing behind, as it always was.
  const bg = parseColor(docBg(doc)) || null;
  if (bg) {
    const { x, y, w, h } = box;
    nodes.push({ t: 'path', segs: [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']], fill: bg, stroke: null });
  }
  for (const l of doc.layers) {
    if (!l.visible) continue;
    for (const o of by.get(l.id)) {
      const n = objectNode(o, img), lt = tiles ? lumTiles : (k) => [k];
      let list = Array.isArray(n) ? n.flatMap(lt) : n ? lt(n) : [];
      // masks (see masksOf): the object inside a clip per mask, the inner one first. An inverted mask clips to the
      // page box with the shape as a hole (even-odd rule)
      const mks = list.length ? masksOf(doc, o) : [];
      for (let i = mks.length - 1; i >= 0; i--) {
        const m = mks[i], segs = maskSegs(m), out = m.mask === 'out';
        const X = box.x - 10, Y = box.y - 10, X2 = box.x + box.w + 10, Y2 = box.y + box.h + 10;
        // a soft mask (Soft edge, Fade) where the format has soft masks (PDF); elsewhere (EPS, TikZ) a sharp one
        if (soft && isSoftMask(m)) list = [{ t: 'smask', segs, out, feather: m.mf > 0 ? m.mf : 0, fade: maskFade(m), page: { x: X, y: Y, w: X2 - X, h: Y2 - Y }, kids: list }];
        else list = [{ t: 'clip', segs: out ? [['M', X, Y], ['L', X2, Y], ['L', X2, Y2], ['L', X, Y2], ['Z'], ...segs] : segs, ...(out ? { eo: true } : {}), kids: list }];
      }
      nodes.push(...list);
    }
  }
  return { box, nodes, bg, doc };
}

// Pattern (tiling or hatching) with light and shade (hlum): PDF, EPS and TikZ have no masks here, so the
// shape is clipped and the cells that cover it are drawn one by one, each with the pattern's colors taken
// toward white or black by where the cell's middle falls on the gradient (linear or radial; in steps,
// one per cell). A { t: 'clip', segs,
// kids } node: paints kids only inside the path.
// smooth (PDF): instead of a tint per cell, every plain color c of the motif becomes smooth(c), a paint the PDF
// fills or strokes with a gradient of its own (c toward white at the light end, toward black at the dark end), so
// the light and shade is continuous with no soft mask (readers draw soft masks over patterns very differently,
// worst when the PDF is placed inside another one, as LaTeX does). Pieces with a gradient of their own, and
// texts, keep the tint of where their cell falls.
function lumTiles(n, smooth = null) {
  if (n.t === 'q' || n.t === 'alpha') return [{ ...n, kids: n.kids.flatMap((k) => lumTiles(k, smooth)) }];
  const p = n.t === 'path' && n.fill && n.fill.pat;
  if (!p || !p.lum) return [n];
  const M = p.m, det = M[0] * M[3] - M[1] * M[2];
  if (!det) return [n];
  const Pi = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det, (M[2] * M[5] - M[3] * M[4]) / det, (M[1] * M[4] - M[0] * M[5]) / det];
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const g of n.segs) for (let i = 1; i + 1 < g.length; i += 2) {
    const u = Pi[0] * g[i] + Pi[2] * g[i + 1] + Pi[4], v = Pi[1] * g[i] + Pi[3] * g[i + 1] + Pi[5];
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const G = p.g, i0 = Math.floor(u0 / G), i1 = Math.floor(u1 / G), j0 = Math.floor(v0 / G), j1 = Math.floor(v1 / G);
  if (!Number.isFinite(u0) || (i1 - i0 + 1) * (j1 - j0 + 1) > 8000) return [{ ...n, fill: { pat: { ...p, lum: null } } }];
  const { s: L, kind, x1, y1, x2, y2, m: R } = p.lum, dx = x2 - x1, dy = y2 - y1, dd = dx * dx + dy * dy || 1;
  // where a point falls on the gradient: 0 = light end (start, or the center), 1 = dark end
  const along = kind === 'radial'
    ? (x, y) => Math.hypot((x - R[4]) / (R[0] || 1), (y - R[5]) / (R[3] || 1))
    : (x, y) => ((x - x1) * dx + (y - y1) * dy) / dd;
  const tintAt = (t) => { const to = t < 0.5 ? [1, 1, 1] : [0, 0, 0], k = Math.round(40 * L * Math.abs(1 - 2 * Math.min(1, Math.max(0, t)))) / 40; return (c) => c.map((v, q) => v + (to[q] - v) * k); };
  // A pattern bent by a lens is one big tile holding every piece already in place, so the cells can't carry the
  // steps. Each piece is shaded by itself instead: one tint when the gradient barely changes across it, otherwise
  // painted again in steps (1/40 of the way, like the tints), each step clipped to where the gradient is below its
  // end (a half-plane for a linear gradient, an ellipse for a radial one), the later ones on top.
  if (p.bent) {
    const pieces = [];
    // (a piece inside a tiling copy's clip keeps it: the clip's outline, in the page's space, goes around what is made of it)
    const onM = (g, m) => g.map((q) => (q.length < 3 ? q : [q[0], ...q.slice(1).flatMap((v, i, a) => (i % 2 ? [] : [m[0] * v + m[2] * a[i + 1] + m[4], m[1] * v + m[3] * a[i + 1] + m[5]]))]));
    const collect = (list, m, clips) => {
      for (const k of list) {
        const mm = k.m ? mul(m, k.m) : m;
        if (k.t === 'clip' && k.kids) collect(k.kids, mm, [...clips, onM(k.segs, mm)]);
        else if (k.kids) collect(k.kids, mm, clips);
        else if (k.segs) pieces.push({ k, m: mm, clips });
      }
    };
    collect(p.kids, M, []);
    const within = (clips, node) => clips.reduceRight((kid, segs) => ({ t: 'clip', segs, kids: [kid] }), node);
    const KAP = 0.5522847498;
    const disk = (r) => {
      const cx = R[4], cy = R[5], a = (R[0] || 1) * r, b = (R[3] || 1) * r, ka = a * KAP, kb = b * KAP;
      return [['M', cx + a, cy], ['C', cx + a, cy + kb, cx + ka, cy + b, cx, cy + b], ['C', cx - ka, cy + b, cx - a, cy + kb, cx - a, cy],
        ['C', cx - a, cy - kb, cx - ka, cy - b, cx, cy - b], ['C', cx + ka, cy - b, cx + a, cy - kb, cx + a, cy], ['Z']];
    };
    // where the gradient is below t: a big polygon on the start side of the line across the gradient at t
    const below = (t, W) => {
      const len = Math.sqrt(dd), ux = dx / len, uy = dy / len, px = x1 + dx * t, py = y1 + dy * t;
      return [['M', px - uy * W, py + ux * W], ['L', px + uy * W, py - ux * W], ['L', px + uy * W - ux * W, py - ux * W - uy * W], ['L', px - uy * W - ux * W, py + ux * W - uy * W], ['Z']];
    };
    let budget = 20000;
    const out = [];
    for (const { k, m, clips } of pieces) {
      let x0 = Infinity, y0 = Infinity, x9 = -Infinity, y9 = -Infinity, t0 = Infinity, t9 = -Infinity;
      for (const g of k.segs) for (let i = 1; i + 1 < g.length; i += 2) {
        const X = m[0] * g[i] + m[2] * g[i + 1] + m[4], Y = m[1] * g[i] + m[3] * g[i + 1] + m[5];
        x0 = Math.min(x0, X); x9 = Math.max(x9, X); y0 = Math.min(y0, Y); y9 = Math.max(y9, Y);
        const t = along(X, Y); t0 = Math.min(t0, t); t9 = Math.max(t9, t);
      }
      if (!Number.isFinite(x0)) continue;
      // (the middle of a radial gradient inside the piece: it starts at 0)
      if (kind === 'radial' && R[4] >= x0 && R[4] <= x9 && R[5] >= y0 && R[5] <= y9) t0 = 0;
      t0 = Math.max(0, t0); t9 = Math.min(1, t9);
      const place = (kids) => within(clips, { t: 'q', m, kids });
      const steps = t9 > t0 ? Math.min(40, Math.ceil((t9 - t0) * 40)) : 1;
      if (smooth) { out.push(place(smoothNodes([k], smooth, tintAt(along((x0 + x9) / 2, (y0 + y9) / 2))))); continue; }
      if (steps <= 1 || budget < steps) { out.push(place(tintNodes([k], tintAt(along((x0 + x9) / 2, (y0 + y9) / 2))))); continue; }
      budget -= steps;
      const W = 4 * (Math.hypot(x9 - x0, y9 - y0) + Math.sqrt(dd));
      // the farthest step first, whole; then each nearer one, clipped to where the gradient is below its end
      for (let j = steps - 1; j >= 0; j--) {
        const a = t0 + ((t9 - t0) * j) / steps, b = t0 + ((t9 - t0) * (j + 1)) / steps, node = place(tintNodes([k], tintAt((a + b) / 2)));
        out.push(j === steps - 1 ? node : { t: 'clip', segs: kind === 'radial' ? disk(b) : below(b, W), kids: [node] });
      }
    }
    return [{ t: 'clip', segs: n.segs, kids: out }, ...(n.stroke ? [{ ...n, fill: null }] : [])];
  }
  const cells = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const m = mul(M, [1, 0, 0, 1, i * G, j * G]);
    const cx = m[0] * G / 2 + m[2] * G / 2 + m[4], cy = m[1] * G / 2 + m[3] * G / 2 + m[5];
    const t = Math.min(1, Math.max(0, along(cx, cy)));
    // (the tint in 1/40 steps, too small to see: cells of the same tint are written the same, which compresses well)
    const to = t < 0.5 ? [1, 1, 1] : [0, 0, 0], k = Math.round(40 * L * Math.abs(1 - 2 * t)) / 40;
    const tint = (c) => c.map((v, q) => v + (to[q] - v) * k);
    cells.push({ t: 'q', m, kids: [{ t: 'q', m: IDENT, clip: [0, 0, G, G], kids: smooth ? smoothNodes(p.kids, smooth, tint) : tintNodes(p.kids, tint) }] });
  }
  return [{ t: 'clip', segs: n.segs, kids: cells }, ...(n.stroke ? [{ ...n, fill: null }] : [])];
}
// the same nodes with every plain color c (fill or stroke of a shape) made smooth(c); gradient ends and texts tinted by f
function smoothNodes(list, smooth, f) {
  return list.map((n) => {
    const out = { ...n };
    if (n.kids) out.kids = smoothNodes(n.kids, smooth, f);
    const paint = (c) => (Array.isArray(c) ? (n.t === 'path' ? smooth(c) : f(c)) : tintPaint(c, f));
    if ('fill' in n) out.fill = paint(n.fill);
    if ('stroke' in n) out.stroke = paint(n.stroke);
    return out;
  });
}
// EPS and PDF: a pattern whose motif has a gradient is drawn cell by cell, clipped to the shape, instead of as a
// pattern. Readers place a gradient inside a pattern cell differently: from EPS, ps2pdf makes it a shading pattern
// inside a tiling pattern, which poppler shrank to a sharp half red, half yellow (PSfrag export); in a PDF placed in
// LaTeX, PDFium turned some copies' gradients the wrong way.
// (lumTiles with a light and shade of strength 0: the same cells, colors untouched; too many cells: left as it is)
const hasGrad = (list) => list.some((n) => (n.fill && (n.fill.grad || (n.fill.pat && hasGrad(n.fill.pat.kids || [])))) || (n.stroke && n.stroke.grad) || (n.kids && hasGrad(n.kids)));
function expandGradPatterns(n) {
  if (n.kids) return [{ ...n, kids: n.kids.flatMap(expandGradPatterns) }];
  const p = n.t === 'path' && n.fill && n.fill.pat;
  if (!p || p.lum || p.bent || !hasGrad(p.kids || [])) return [n];
  const out = lumTiles({ ...n, fill: { pat: { ...p, lum: { s: 0, kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, m: IDENT } } } });
  return out.length === 1 && out[0].fill && out[0].fill.pat ? [n] : out.flatMap(expandGradPatterns);
}
// a fill or stroke passed through f: a color, the ends of a gradient, or every color of a pattern inside the motif
function tintPaint(c, f) {
  if (Array.isArray(c)) return f(c);
  if (c && c.grad) return { grad: { ...c.grad, c1: f(c.grad.c1), c2: f(c.grad.c2) } };
  if (c && c.pat) return { pat: { ...c.pat, kids: tintNodes(c.pat.kids || [], f), ...(Array.isArray(c.pat.color) ? { color: f(c.pat.color) } : {}) } };
  return c;
}
// the same nodes with every color passed through f (gradient ends and inner patterns too)
function tintNodes(list, f) {
  const paint = (c) => tintPaint(c, f);
  return list.map((n) => {
    const out = { ...n };
    if (n.kids) out.kids = tintNodes(n.kids, f);
    if ('fill' in n) out.fill = paint(n.fill);
    if ('stroke' in n) out.stroke = paint(n.stroke);
    return out;
  });
}

// Gradient in PDF/EPS: the shading dictionary (axial or radial, colors at the ends, no
// extension before or after) and the matrix taking its space to the painter's.
// mix: color adjustment (EPS mixes with white to imitate opacity).
// stops: four colors [a, b, c, d] for a gradient in two halves (a to b up to the middle, then c to d), as the light
// and shade of a pattern
function shading(g, f, mix = (c) => c, stops = null) {
  const f2 = (a, b) => `<< /FunctionType 2 /Domain [0 1] /C0 [${mix(a).map(f).join(' ')}] /C1 [${mix(b).map(f).join(' ')}] /N 1 >>`;
  const fn = stops ? `<< /FunctionType 3 /Domain [0 1] /Functions [${f2(stops[0], stops[1])} ${f2(stops[2], stops[3])}] /Bounds [0.5] /Encode [0 1 0 1] >>` : f2(g.c1, g.c2);
  const coords = g.kind === 'radial' ? '0 0 0 0 0 1' : [g.x1, g.y1, g.x2, g.y2].map(f).join(' ');
  return `<< /ShadingType ${g.kind === 'radial' ? 3 : 2} /ColorSpace /DeviceRGB /Coords [${coords}] /Function ${fn} /Extend [true true] >>`;
}
const gradMatrix = (ctm, g) => (g.kind === 'radial' ? mul(ctm, g.m) : ctm);

// numbers without scientific notation and without needless decimals
const f = (v) => String(+(+v).toFixed(3));
const f6 = (v) => String(+(+v).toFixed(6));
const mat = (m) => m.map(f6).join(' ');

// ------------------------------------------------------------------------ PDF

// Windows-1252 (the PDF WinAnsi encoding): the characters outside Latin-1
const CP1252 = { 0x20ac: 128, 0x201a: 130, 0x192: 131, 0x201e: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x2c6: 136, 0x2030: 137, 0x160: 138, 0x2039: 139, 0x152: 140, 0x17d: 142, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2dc: 152, 0x2122: 153, 0x161: 154, 0x203a: 155, 0x153: 156, 0x17e: 158, 0x178: 159 };
// In EPS, the same encoding (Windows-1252), built from ISOLatin1Encoding: the names
// of the glyphs that change (the rest of Latin-1 is the same)
const WIN_NAMES = { 39: 'quotesingle', 45: 'hyphen', 96: 'grave', 128: 'Euro', 130: 'quotesinglbase', 131: 'florin', 132: 'quotedblbase', 133: 'ellipsis', 134: 'dagger', 135: 'daggerdbl', 136: 'circumflex', 137: 'perthousand', 138: 'Scaron', 139: 'guilsinglleft', 140: 'OE', 142: 'Zcaron', 145: 'quoteleft', 146: 'quoteright', 147: 'quotedblleft', 148: 'quotedblright', 149: 'bullet', 150: 'endash', 151: 'emdash', 152: 'tilde', 153: 'trademark', 154: 'scaron', 155: 'guilsinglright', 156: 'oe', 158: 'zcaron', 159: 'Ydieresis' };
const WIN_ENC = `/WinAnsiEnc ISOLatin1Encoding dup length array copy def ${[129, 141, 143, 144, 157].map((c) => `WinAnsiEnc ${c} /.notdef put`).join(' ')} ${Object.entries(WIN_NAMES).map(([c, n]) => `WinAnsiEnc ${c} /${n} put`).join(' ')}`;

// bytes -> "(...)"; everything in ASCII, the rest as \ooo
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

// A font that comes with the editor, inside the PDF: the CFF inside the .otf (only the Latin letters),
// with the widths and the WinAnsi encoding, like the standard ones. Without the file: the similar standard one.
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
// Helvetica, Times, Courier, Symbol or Zapf Dingbats inside the PDF (see STD_FACES); null = the file didn't come
function embedStd(add, key, fonts) {
  const [file, name, bbox, asc, desc, cap, ia, stemv, flags, wkey] = STD_FACES[key];
  const otf = fonts[file + '.otf'], cff = otf && cffOf(otf);
  if (!cff) return null;
  const data = ascii85(cff);
  const ff = add(`<< /Subtype /Type1C /Filter /ASCII85Decode /Length ${data.length} >>\nstream\n${data}\nendstream`);
  const fd = add(`<< /Type /FontDescriptor /FontName /${name} /Flags ${flags} /FontBBox [${bbox.join(' ')}] /ItalicAngle ${f(ia)} /Ascent ${asc} /Descent ${desc} /CapHeight ${cap} /StemV ${stemv} /FontFile3 ${ff} 0 R >>`);
  const sym = SYM_CODES[key], widths = [];
  for (let c = 32; c <= 255; c++) {
    if (sym || !wkey) { widths.push(wkey ? widthsOf(wkey)[c] || 0 : 600); continue; }
    const u = c < 128 || c >= 160 ? c : +Object.keys(CP1252).find((k) => CP1252[k] === c);
    widths.push((u && charWidth(wkey, String.fromCodePoint(u))) || 0);
  }
  const enc = sym ? `<< /Type /Encoding /Differences [${sym.replace(/(^| )([A-Za-z.][^ ]*)/g, '$1/$2')}] >>` : '/WinAnsiEncoding';
  return add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /FirstChar 32 /LastChar 255 /Widths [${widths.join(' ')}] /Encoding ${enc} /FontDescriptor ${fd} 0 R >>`);
}
// the 'CFF ' table of an OpenType (bytes)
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
// bytes -> ASCII85 (the PDF stays ASCII only), in lines of 76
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

// fast ASCII85, for images (megabytes): the output bytes in a Uint8Array, lines of 76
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

export function toPDF(doc, opts = {}) { return withTileDoc(doc, () => toPDF0(doc, opts), false); }
// A soft-edged mask as a gray image (PDF): the shape (nonzero rule, 4 rows a pixel, exact along the row) times the
// fade's strength, blurred (three box blurs ≈ a Gaussian of sd = feather / 2, as the screen's feGaussianBlur), and
// for an inverted mask the other way round (1 - it; the page outside the image is white). In the shape's space:
// { x, y, w, h } the box it covers, { W, H, data } its pixels (the 1st row on top). null: nothing to show.
export function softMaskImage(segs, feather, fade, out, maxSide = 1200, scale = 2) {
  const pts = [], polys = [];
  let cur = null, sx = 0, sy = 0, px = 0, py = 0;
  for (const g of segs) {
    if (g[0] === 'M') { cur = [[g[1], g[2]]]; polys.push(cur); sx = px = g[1]; sy = py = g[2]; }
    else if (g[0] === 'L') { cur.push([g[1], g[2]]); px = g[1]; py = g[2]; }
    else if (g[0] === 'C') {
      for (let k = 1; k <= 16; k++) {
        const t = k / 16, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        cur.push([a * px + b * g[1] + c * g[3] + d * g[5], a * py + b * g[2] + c * g[4] + d * g[6]]);
      }
      px = g[5]; py = g[6];
    } else if (cur) { px = sx; py = sy; }
  }
  for (const q of polys) pts.push(...q);
  if (!pts.length) return null;
  const sd = feather / 2, e = 3 * sd + 2;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of pts) { x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); }
  x1 -= e; y1 -= e; x2 += e; y2 += e;
  const bw = x2 - x1, bh = y2 - y1, sc = Math.min(scale, maxSide / Math.max(bw, bh));
  const W = Math.max(1, Math.ceil(bw * sc)), H = Math.max(1, Math.ceil(bh * sc));
  const cov = new Float32Array(W * H), SUB = 4;
  // edges in pixels: [x0, y0, x1, y1, winding]
  const edges = [];
  for (const q of polys) {
    for (let i = 0; i < q.length; i++) {
      const A = q[i], B = q[(i + 1) % q.length];
      const ax = (A[0] - x1) * sc, ay = (A[1] - y1) * sc, bx = (B[0] - x1) * sc, by = (B[1] - y1) * sc;
      if (ay !== by) edges.push(ay < by ? [ax, ay, bx, by, 1] : [bx, by, ax, ay, -1]);
    }
  }
  const xs = [];
  for (let j = 0; j < H; j++) {
    for (let k = 0; k < SUB; k++) {
      const y = j + (k + 0.5) / SUB;
      xs.length = 0;
      for (const [ax, ay, bx, by, w] of edges) if (y >= ay && y < by) xs.push([ax + ((y - ay) / (by - ay)) * (bx - ax), w]);
      xs.sort((a, b) => a[0] - b[0]);
      let wind = 0;
      for (let i = 0; i + 1 < xs.length; i++) {
        wind += xs[i][1];
        if (!wind) continue;
        const a = Math.max(0, xs[i][0]), b = Math.min(W, xs[i + 1][0]);
        if (b <= a) continue;
        const row = j * W, ia = Math.floor(a), ib = Math.floor(b), add = 1 / SUB;
        if (ia === ib) { cov[row + ia] += (b - a) * add; continue; }
        cov[row + ia] += (ia + 1 - a) * add;
        for (let x = ia + 1; x < ib && x < W; x++) cov[row + x] += add;
        if (ib < W) cov[row + ib] += (b - ib) * add;
      }
    }
  }
  if (fade) {
    const [a, b, c, d, ex, fy] = fade.m, det = a * d - b * c;
    if (det) {
      for (let j = 0; j < H; j++) {
        for (let i = 0; i < W; i++) {
          const k = j * W + i;
          if (!cov[k]) continue;
          const X = x1 + (i + 0.5) / sc - ex, Y = y1 + (j + 0.5) / sc - fy;
          const u = (d * X - c * Y) / det, v = (-b * X + a * Y) / det;
          const t = Math.min(1, Math.max(0, fade.kind === 'radial' ? Math.hypot(u, v) : u));
          cov[k] *= 1 - t;
        }
      }
    }
  }
  // three box blurs (widths after Kovesi) along rows, then columns
  const sig = sd * sc;
  if (sig > 0.2) {
    const n = 3, wi = Math.floor(Math.sqrt((12 * sig * sig) / n + 1)), wl = wi % 2 ? wi : wi - 1, wu = wl + 2;
    const m = Math.round((12 * sig * sig - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
    const tmp = new Float32Array(Math.max(W, H));
    const pass = (r, len, stride, start) => {
      if (r < 1) return;
      for (let i = 0; i < len; i++) tmp[i] = cov[start + i * stride];
      let acc = 0;
      const at = (i) => (i < 0 || i >= len ? 0 : tmp[i]), iarr = 1 / (2 * r + 1);
      for (let i = -r; i <= r; i++) acc += at(i);
      for (let i = 0; i < len; i++) { cov[start + i * stride] = acc * iarr; acc += at(i + r + 1) - at(i - r); }
    };
    for (let p = 0; p < n; p++) {
      const r = ((p < m ? wl : wu) - 1) / 2;
      for (let j = 0; j < H; j++) pass(r, W, 1, j * W);
      for (let i = 0; i < W; i++) pass(r, H, W, i);
    }
  }
  const data = new Uint8Array(W * H);
  for (let k = 0; k < W * H; k++) { const v = Math.min(1, Math.max(0, cov[k])); data[k] = Math.round(255 * (out ? 1 - v : v)); }
  return { x: x1, y: y1, w: W / sc, h: H / sc, W, H, data };
}

function toPDF0(doc, { margin = 20, title = 'drawing', fonts = {}, compress = true } = {}) {
  // (a tiling whose motif has a gradient is drawn cell by cell, as in EPS: PDFium turned some copies' gradients the
  // wrong way once the PDF sat inside a LaTeX document, i.e. a gradient in a pattern cell inside a form)
  const sc = scene(doc, margin, { lumTiles: false, soft: true }), box = sc.box, nodes = sc.nodes.flatMap(expandGradPatterns);
  const W = box.w * PT, H = box.h * PT;
  // from the SVG space (px, y down) to the page's (pt, y up)
  const page0 = [PT, 0, 0, -PT, -box.x * PT, (box.y + box.h) * PT];
  // the space a pattern's or gradient's matrix counts from: the page, or (inside a tiling's cell,
  // for a motif with its own gradient or pattern) the cell's own space
  let base = page0;

  const objs = []; // body of each object in the file; the number is the position + 1
  const add = (body) => objs.push(body);
  const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
  // drawing streams are compressed (Flate, then ASCII85 so that the file stays text)
  const zstream = (dict, data) => {
    if (!compress || data.length < 400) return stream(dict, data);
    const b = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) b[i] = data.charCodeAt(i);
    return stream(`${dict} /Filter [/ASCII85Decode /FlateDecode]`, a85(zlibSync(b, { level: 9 })));
  };
  // Patterns and forms get resources of their own, holding only what their content uses: sharing the page's
  // dictionary makes a loop (a pattern listed in the resources it uses), which Ghostscript reports as an error
  // (and its 10.06 crashes on). The dictionaries are written at the end, when the fonts are known: {RES<n>} marks them
  // (braces never occur in ASCII85).
  const ownRes = [];
  const xstream = (dict, data) => {
    const names = new Set(data.match(/\/[FGPSX][A-Za-z0-9]*/g) || []);
    ownRes.push(names);
    return zstream(dict.replace('@RES', `{RES${ownRes.length - 1}}`), data);
  };
  add(''); add(''); add(''); add(''); add(''); // 1 catalog, 2 pages, 3 page, 4 content, 5 resources
  const RES = 5;
  // the fonts, at the end, only the ones used: the standard ones embedded when their files came (embedStd), else
  // by name; those that come with the editor (embedFont)
  const fontRefs = [];
  const usedFaces = new Set();
  const gs = new Map(), pats = [], forms = [];
  // gradients of shapes: a shading painted inside the shape's outline (sh), in the space where the shape
  // is drawn, so the same gradient anywhere (a motif's copies, light-and-shade cells) is one object
  const shades = new Map();
  const shadeRef = (g, stops = null) => {
    const sd = shading(g, f, undefined, stops);
    if (!shades.has(sd)) shades.set(sd, add(sd));
    return shades.get(sd);
  };
  // each image of the drawing goes in once (an XObject), even if used in several places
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

  // `ctm`: matrix accumulated from the SVG space; the hatching needs all of it, because the
  // matrix of a pattern in PDF is counted from the page, not from where it is used
  // the painter's colors (shape or text): the fill (color, pattern or gradient) and the stroke
  const inCell = (fn) => { const b = base; base = IDENT; try { return fn(); } finally { base = b; } };
  // a color of a pattern with light and shade (see lumTiles, smooth): a shading pattern from the color toward white
  // (light end) and toward black (dark end), placed by the gradient of the shape that holds the pattern (v.at)
  const lumPats = new Map();
  const lumPaint = (v) => {
    const g = v.lum, c = v.lumc, to = (x) => c.map((q) => q + (x - q) * g.s);
    const body = `<< /PatternType 2 /Shading ${shading(g, f, undefined, [to(1), c, c, to(0)])} /Matrix [${mat(gradMatrix(v.at, g))}] >>`;
    if (!lumPats.has(body)) { const id = add(body); pats.push(id); lumPats.set(body, id); }
    return lumPats.get(body);
  };
  const paint = (n, ctm) => {
    let s = '';
    if (n.fill && n.fill.lumc) s += `/Pattern cs /P${lumPaint(n.fill)} scn\n`;
    else if (n.fill && n.fill.pat) {
      const p = n.fill.pat;
      // the pattern's origin moved by whole cells next to the shape (the same tiling): PDFium places the cells of a
      // pattern with transparency inside half a cell off when the origin lies far from the shape (pattern offset)
      const PM = mul(ctm, nearOrigin(p.m, p.g, n.segs));
      const id = add(xstream(`/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ${f(p.g)} ${f(p.g)}] /XStep ${f(p.g)} /YStep ${f(p.g)} /Matrix [${mat(mul(base, PM))}] /Resources @RES`, inCell(() => draw(p.kids, IDENT))));
      pats.push(id);
      s += `/Pattern cs /P${id} scn\n`;
    } else if (n.fill && n.fill.grad) {
      // gradient: a shading pattern (axial or radial), tied to the object's space
      const id = add(`<< /PatternType 2 /Shading ${shading(n.fill.grad, f)} /Matrix [${mat(mul(base, gradMatrix(ctm, n.fill.grad)))}] >>`);
      pats.push(id);
      s += `/Pattern cs /P${id} scn\n`;
    } else if (n.fill) s += `${n.fill.map(f).join(' ')} rg\n`;
    if (n.stroke) s += `${n.stroke.lumc ? `/Pattern CS /P${lumPaint(n.stroke)} SCN` : `${n.stroke.map(f).join(' ')} RG`} ${f(n.sw)} w ${n.cap} J ${n.join} j [${n.dash ? n.dash.map(f).join(' ') : ''}] 0 d\n`;
    return s;
  };
  // A form drawn in the page's own space (its matrix undoes the current one, as for 'alpha'), made a soft mask
  // (its luminosity): the ExtGState that sets it
  let masks = 0;
  const softMask = (content, ctm) => {
    const M = mul(base, ctm), det = M[0] * M[3] - M[1] * M[2];
    const I = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det, (M[2] * M[5] - M[3] * M[4]) / det, (M[1] * M[4] - M[0] * M[5]) / det];
    const id = add(xstream(`/Type /XObject /Subtype /Form /BBox [${base === page0 ? `0 0 ${f(W)} ${f(H)}` : '-100000 -100000 100000 100000'}] /Matrix [${I.map((v) => +v.toFixed(6)).join(' ')}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources @RES`, `q\n${mat(M)} cm\n${content}Q`));
    const key = `mask${masks++}`;
    gs.set(key, add(`<< /Type /ExtGState /SMask << /S /Luminosity /G ${id} 0 R >> >>`));
    return gs.get(key);
  };
  // Pattern with light and shade (p.lum), as on the screen (shared.js lumLayer): the cells that cover the shape are drawn
  // one by one, clipped to it, and each piece of the motif is painted with its color going smoothly toward white and
  // black along the shape's gradient (lumTiles with smooth paints, lumPaint): the same look as the screen's veil, with
  // ordinary gradients only, which every reader draws the same, also inside another PDF.
  const lumPath = (n, ctm) => {
    const lum = n.fill.pat.lum, at = mul(base, ctm);
    return draw(lumTiles(n, (c) => ({ lumc: c, lum, at })), ctm);
  };
  // A soft mask's content (luminosity: white shows, black hides), in the space the masked object is drawn in.
  // Sharp edge: the shape painted white (or, inverted, black over a white page), through a gray shading for the
  // fade. Soft edge: a gray image of the blurred shape (see softMaskImage), painted over its box.
  const grayShade = (kind, a, b) => {
    const sd = `<< /ShadingType ${kind === 'radial' ? 3 : 2} /ColorSpace /DeviceGray /Coords [${kind === 'radial' ? '0 0 0 0 0 1' : '0 0 1 0'}] /Function << /FunctionType 2 /Domain [0 1] /C0 [${a}] /C1 [${b}] /N 1 >> /Extend [true true] >>`;
    if (!shades.has(sd)) shades.set(sd, add(sd));
    return shades.get(sd);
  };
  const smaskContent = (n) => {
    const P = n.page, under = n.out ? `1 g ${f(P.x)} ${f(P.y)} ${f(P.w)} ${f(P.h)} re f\n` : '';
    if (n.feather > 0) {
      const im = softMaskImage(n.segs, n.feather, n.fade, n.out);
      if (!im) return under;
      const id = add(stream(`/Type /XObject /Subtype /Image /Width ${im.W} /Height ${im.H} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/ASCII85Decode /FlateDecode]`, a85(zlibSync(im.data, { level: 9 }))));
      forms.push(id);
      return `${under}q ${mat([im.w, 0, 0, -im.h, im.x, im.y + im.h])} cm /X${id} Do Q\n`;
    }
    if (!n.fade) return `${under}${n.out ? 0 : 1} g\n${pdfPath(n.segs)}f\n`;
    return `${under}q\n${pdfPath(n.segs)}W n\n${mat(n.fade.m)} cm\n/S${grayShade(n.fade.kind, n.out ? 0 : 1, n.out ? 1 : 0)} sh\nQ\n`;
  };
  const draw = (list, ctm) => {
    let s = '';
    for (const n of list) {
      if (n.t === 'path' && n.fill && n.fill.pat && n.fill.pat.lum) { s += lumPath(n, ctm); continue; }
      if (n.t === 'q') {
        s += 'q\n';
        if (n.clip) s += `${n.clip.map(f).join(' ')} re W n\n`;
        if (!isIdent(n.m)) s += `${mat(n.m)} cm\n`;
        s += draw(n.kids, mul(ctm, n.m)) + 'Q\n';
      } else if (n.t === 'alpha' && n.kids.length === 1 && plainPart(n.kids[0])) {
        // one fill or one stroke in a plain color: painted once, so the opacity in the graphics state is the same as a
        // group, without a form (a tiling with translucent motif shapes made thousands of forms, which readers and
        // print drivers were slow to flatten)
        const key = f(n.op);
        if (!gs.has(key)) gs.set(key, add(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`));
        s += `q /G${gs.get(key)} gs\n${draw(n.kids, ctm)}Q\n`;
      } else if (n.t === 'alpha') {
        // translucent part of an object (the stroke, the background or the pattern, each with its own
        // opacity): a transparency group like the outer ones. The form's matrix undoes the
        // current one, so that inside it the page space applies (patterns count from it).
        const key = f(n.op), M = mul(base, ctm), det = M[0] * M[3] - M[1] * M[2];
        if (!det) continue;
        const I = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det, (M[2] * M[5] - M[3] * M[4]) / det, (M[1] * M[4] - M[0] * M[5]) / det];
        if (!gs.has(key)) gs.set(key, add(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`));
        const id = add(xstream(`/Type /XObject /Subtype /Form /BBox [${base === page0 ? `0 0 ${f(W)} ${f(H)}` : '-100000 -100000 100000 100000'}] /Matrix [${I.map((v) => +v.toFixed(6)).join(' ')}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources @RES`, `q\n${mat(M)} cm\n${draw(n.kids, ctm)}Q`));
        forms.push(id);
        s += `q /G${gs.get(key)} gs /X${id} Do Q\n`;
      } else if (n.t === 'clip') {
        s += `q\n${pdfPath(n.segs)}${n.eo ? 'W*' : 'W'} n\n${draw(n.kids, ctm)}Q\n`;
      } else if (n.t === 'smask') {
        const M = mul(base, ctm);
        if (!(M[0] * M[3] - M[1] * M[2])) continue;
        // the masked part as a transparency group (a form): a soft mask set in the graphics state replaces the one
        // already there, so nested soft masks drawn straight would keep only the inner one; a group starts with no
        // soft mask inside, and the outer one cuts the whole group
        const det = M[0] * M[3] - M[1] * M[2], I = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det, (M[2] * M[5] - M[3] * M[4]) / det, (M[1] * M[4] - M[0] * M[5]) / det];
        const id = add(xstream(`/Type /XObject /Subtype /Form /BBox [${base === page0 ? `0 0 ${f(W)} ${f(H)}` : '-100000 -100000 100000 100000'}] /Matrix [${I.map((v) => +v.toFixed(6)).join(' ')}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources @RES`, `q\n${mat(M)} cm\n${draw(n.kids, ctm)}Q`));
        forms.push(id);
        s += `q /G${softMask(smaskContent(n), ctm)} gs /X${id} Do Q\n`;
      } else if (n.t === 'path' && n.fill && n.fill.grad) {
        const g = n.fill.grad, gm = g.kind === 'radial' ? g.m : IDENT;
        s += `q\n${pdfPath(n.segs)}W n\n${isIdent(gm) ? '' : mat(gm) + ' cm\n'}/S${shadeRef(g)} sh\nQ\n`;
        if (n.stroke) s += paint({ ...n, fill: null }, ctm) + pdfPath(n.segs) + 'S\n';
      } else if (n.t === 'path' && n.fill && n.fill.lumc) {
        // a piece of a pattern with light and shade (lumPath): its own gradient painted inside it (sh, no pattern
        // object), placed by the shape's gradient: the matrix goes from here back to that shape's space
        const v = n.fill, C = mul(base, ctm), det = C[0] * C[3] - C[1] * C[2];
        if (!det) continue;
        const Ci = [C[3] / det, -C[1] / det, -C[2] / det, C[0] / det, (C[2] * C[5] - C[3] * C[4]) / det, (C[1] * C[4] - C[0] * C[5]) / det];
        const to = (x) => v.lumc.map((q) => q + (x - q) * v.lum.s);
        s += `q\n${pdfPath(n.segs)}W n\n${mat(mul(Ci, gradMatrix(v.at, v.lum)))} cm\n/S${shadeRef(v.lum, [to(1), v.lumc, v.lumc, to(0)])} sh\nQ\n`;
        if (n.stroke) s += paint({ ...n, fill: null }, ctm) + pdfPath(n.segs) + 'S\n';
      } else if (n.t === 'path') {
        s += paint(n, ctm);
        s += pdfPath(n.segs) + (n.fill && n.stroke ? 'B\n' : n.fill ? 'f\n' : 'S\n');
      } else if (n.t === 'img') {
        // the image fills the square 0..1 (the 1st row on top): stretched over the box (y down)
        const ref = imageRef(n.id);
        if (ref) s += `q ${mat(n.flip ? [-n.w, 0, 0, -n.h, n.x + n.w, n.y + n.h] : [n.w, 0, 0, -n.h, n.x, n.y + n.h])} cm /X${ref} Do Q\n`;
      } else if (n.t === 'text') {
        // the y axis is inverted; the text matrix flips the letters back. Paint mode of the
        // letters (Tr): 0 = fill, 1 = outline only, 2 = both (the outline on top, as in SVG)
        s += `BT ${paint(n, ctm).replace(/\n/g, ' ')}${n.fill && n.stroke ? 2 : n.stroke ? 1 : 0} Tr 1 0 0 -1 ${f(n.x)} ${f(n.y)} Tm`;
        for (const r of textRuns(n.str, n.font, CP1252)) {
          usedFaces.add(r.key);
          s += ` /${r.key} ${f(n.size)} Tf ${psBytes(r.bytes)} Tj`;
        }
        s += ' ET\n';
      }
    }
    return s;
  };

  // On the page: opaque objects directly; a translucent object goes in a "form" that is a
  // transparency group, painted at once with the opacity (like the opacity of a <g>).
  let page = '', run = [];
  const flush = () => { if (run.length) { page += `q\n${mat(base)} cm\n${draw(run, IDENT)}Q\n`; run = []; } };
  for (const n of nodes) {
    if (n.t !== 'alpha') { run.push(n); continue; }
    flush();
    const key = f(n.op);
    if (!gs.has(key)) gs.set(key, add(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`));
    const id = add(xstream(`/Type /XObject /Subtype /Form /BBox [0 0 ${f(W)} ${f(H)}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources @RES`, `q\n${mat(base)} cm\n${draw(n.kids, IDENT)}Q`));
    forms.push(id);
    page += `q /G${gs.get(key)} gs /X${id} Do Q\n`;
  }
  flush();
  for (const k of usedFaces) {
    const id = faceOfKey(k), std = PS_FONTS[k] || SYM_FONTS[k];
    const ref = id ? embedFont(add, id, fonts) : embedStd(add, k, fonts) ?? add(`<< /Type /Font /Subtype /Type1 /BaseFont /${std}${PS_FONTS[k] ? ' /Encoding /WinAnsiEncoding' : ''} >>`);
    fontRefs.push(`/${k} ${ref} 0 R`);
  }

  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, '');
  const INFO = add(`<< /Title (${safe}) /Producer (zibzo) >>`);
  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[1] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources ${RES} 0 R /Contents 4 0 R >>`;
  objs[3] = zstream('', page);
  const dict = (prefix, ids) => ids.map((id) => `/${prefix}${id} ${id} 0 R`).join(' ');
  objs[4] = `<< /Font << ${fontRefs.join(' ')} >> /ExtGState << ${dict('G', [...gs.values()])} >> /Pattern << ${dict('P', pats)} >> /Shading << ${dict('S', [...shades.values()])} >> /XObject << ${dict('X', forms)} >> >>`;

  const fontRef = new Map(fontRefs.map((r) => { const m = /^\/(\S+) (.*)$/.exec(r); return [m[1], m[2]]; }));
  const kinds = { G: ['ExtGState', new Set(gs.values())], P: ['Pattern', new Set(pats)], S: ['Shading', new Set(shades.values())], X: ['XObject', new Set(forms)] };
  const resIds = ownRes.map((names) => {
    const parts = { Font: [], ExtGState: [], Pattern: [], Shading: [], XObject: [] };
    for (const nm of names) {
      const k = nm.slice(1);
      if (fontRef.has(k)) { parts.Font.push(`/${k} ${fontRef.get(k)}`); continue; }
      const kind = kinds[k[0]], id = Number(k.slice(1));
      if (kind && /^\d+$/.test(k.slice(1)) && kind[1].has(id)) parts[kind[0]].push(`/${k} ${id} 0 R`);
    }
    return add(`<< ${Object.entries(parts).filter(([, v]) => v.length).map(([t, v]) => `/${t} << ${v.join(' ')} >>`).join(' ')} >>`);
  });
  for (let i = 0; i < objs.length; i++) if (objs[i].includes('{RES')) objs[i] = objs[i].replace(/\{RES(\d+)\}/, (_, j) => `${resIds[+j]} 0 R`);

  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${INFO} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out; // ASCII only: can be saved as text
}

// ------------------------------------------------------------------------ EPS

export function toEPS(doc, opts = {}) { return withTileDoc(doc, () => toEPS0(doc, opts), false); }
function toEPS0(doc, { margin = 20, title = 'drawing', fonts = {} } = {}) {
  return epsOf(scene(doc, margin, { lumTiles: false }), title, fonts);
}

function epsOf({ box, nodes: all, bg, doc }, title, fonts = {}) {
  const nodes = all.flatMap(expandGradPatterns);
  const usedFaces = new Set();
  // images: each one's data goes once in the prologue, kept in a reusable "file"
  // (ReusableStreamDecode, level 3); each use rewinds it and paints. Transparency:
  // EPS has none; the almost transparent part of the PNG (alpha < 19%) is left out (mask), the rest
  // is painted opaque, already mixed with the background by the alpha, and the object's opacity mixes the colors with the background, as with shapes.
  const imgDefs = [], imgNames = new Map();
  const imageName = (id) => {
    if (imgNames.has(id)) return imgNames.get(id);
    const im = imageOf(doc, id), px = im && imagePixels(id, im);
    let r = null;
    if (px) {
      const k = imgNames.size + 1, def = (name, bytes) => imgDefs.push(`/${name} currentfile /ASCII85Decode filter /ReusableStreamDecode filter\n${a85(bytes)}\ndef`);
      r = { name: `zI${k}`, px };
      if (px.za) {
        // the half-transparent part (soft edges, shadows) comes out already mixed with the background, as
        // it would look over it; without this the edge was hard and in the pixel's raw color
        const rgb = new Uint8Array(px.rgb.length);
        for (let i = 0; i < px.alpha.length; i++) {
          const a = px.alpha[i] / 255;
          for (let c = 0; c < 3; c++) rgb[3 * i + c] = Math.round(px.rgb[3 * i + c] * a + 255 * paper[c] * (1 - a));
        }
        def(r.name, zlibSync(rgb));
        // 1-bit-per-pixel mask (each row fills up a byte): 1 = paint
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
  const page0 = [PT, 0, 0, -PT, -box.x * PT, (box.y + box.h) * PT];
  // the space a pattern's or gradient's matrix counts from: the page, or (inside a tiling's cell,
  // for a motif with its own gradient or pattern) the cell's own space
  let base = page0;
  // PostScript has no transparency: the color is mixed with the background (white, if there is no
  // background color) by the opacity
  const paper = bg || [1, 1, 1];
  // what a translucent color mixes with: the paper, or the object's own background under its pattern
  let ground = paper;
  const mix = (c, op) => c.map((v, i) => ground[i] * (1 - op) + op * v);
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
      // zero opacity: paints nothing (mixing with the paper would paint a paper-colored stroke on top)
      if (n.t === 'alpha') {
        if (op * n.op <= 0.002) continue;
        // (only for an opaque object: with its own opacity too, it mixes with the paper as before)
        if (n.under && op >= 1) { const g0 = ground; ground = n.under; s += draw(n.kids, n.op); ground = g0; }
        else s += draw(n.kids, op * n.op);
      }
      else if (n.t === 'q') {
        s += 'gsave\n';
        if (n.clip) s += `${n.clip.map(f).join(' ')} rectclip\n`;
        if (!isIdent(n.m)) s += `[${mat(n.m)}] concat\n`;
        s += draw(n.kids, op) + 'grestore\n';
      } else if (n.t === 'clip') {
        s += `gsave\n${path(n.segs)}${n.eo ? 'eoclip' : 'clip'} newpath\n${draw(n.kids, op)}grestore\n`;
      } else if (n.t === 'veil') {
        // a translucent shape of a tiling's motif over the motif drawn before it (see veils): inside the shape, its
        // color mixed with the paper, then what is under it again, mixed with its color
        const v = n.shape, g0 = ground;
        s += `gsave\n${path(v.segs)}clip\n${path(v.segs)}${rgb(v.fill, op * n.op)} rg fill\n`;
        ground = v.fill;
        s += draw(n.under, op * (1 - n.op));
        ground = g0;
        s += 'grestore\n';
      } else if (n.t === 'path' && n.fill && n.fill.pat && n.fill.pat.lum) {
        // Pattern with light and shade, as in the PDF (lumPath): the cells drawn one by one, clipped to the shape, each
        // piece of the motif painted with its own gradient (its color toward white and black) placed by the shape's
        // gradient: the shape's matrix is kept (zL<k>) and set again when each piece paints (paint, lumc)
        const k = lumMats++;
        s += `/zL${k} matrix currentmatrix def\n` + draw(lumTiles(n, (c) => ({ lumc: c, lum: n.fill.pat.lum, at: k })), op);
      } else if (n.t === 'path') {
        s += path(n.segs) + paint(n, op);
      } else if (n.t === 'img') {
        const r = imageName(n.id);
        if (!r) continue;
        const { px } = r, gray = px.comps === 1;
        // Decode: each channel from 0..1 goes to bg·(1 − op) .. bg·(1 − op) + op (the mix with the background)
        const dec = (gray ? [paper.reduce((a, v) => a + v, 0) / 3] : paper).flatMap((p) => [f(p * (1 - op)), f(p * (1 - op) + op)]).join(' ');
        const data = (nm) => `${nm} 0 setfileposition ${nm} /${nm === r.name && px.jpeg ? 'DCTDecode' : 'FlateDecode'} filter`;
        const dict = `/ImageType 1 /Width ${px.w} /Height ${px.h} /BitsPerComponent 8 /Decode [${dec}] /ImageMatrix [${px.w} 0 0 ${px.h} 0 0] /DataSource ${data(r.name)}`;
        s += `gsave [${mat(n.flip ? [-n.w, 0, 0, n.h, n.x + n.w, n.y] : [n.w, 0, 0, n.h, n.x, n.y])}] concat /Device${gray ? 'Gray' : 'RGB'} setcolorspace\n`;
        if (r.mask) s += `<< /ImageType 3 /InterleaveType 3 /DataDict << ${dict} >> /MaskDict << /ImageType 1 /Width ${px.w} /Height ${px.h} /BitsPerComponent 1 /Decode [1 0] /ImageMatrix [${px.w} 0 0 ${px.h} 0 0] /DataSource ${data(r.mask)} >> >> image\n`;
        else s += `<< ${dict} >> image\n`;
        s += 'grestore\n';
      } else if (n.t === 'text' && (n.stroke || !Array.isArray(n.fill))) {
        // letter with a gradient, pattern or outline: the letter outline becomes a path (charpath),
        // painted like a shape's. The font is already flipped back (y down, as in SVG).
        s += `n ${f(n.x)} ${f(n.y)} m`;
        for (const r of textRuns(n.str, n.font, CP1252)) {
          if (faceOfKey(r.key)) usedFaces.add(r.key);
          s += ` /${r.key} [${f(n.size)} 0 0 ${f(-n.size)} 0 0] selectfont ${psBytes(r.bytes)} false charpath`;
        }
        // tp: the letter outline rebuilt as an ordinary path (ps2pdf loses the stroke of a
        // charpath painted with a pattern)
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
  // paints the current path: the fill (color, pattern or gradient) and then the stroke
  let lumMats = 0;
  // a color of a pattern with light and shade (lumc): its gradient, in the space of the shape that holds the pattern
  const lumShade = (v, op) => {
    const to = (x) => v.lumc.map((q) => q + (x - q) * v.lum.s);
    const sd = shading(v.lum, f, (c) => mix(c, op), [to(1), v.lumc, v.lumc, to(0)]);
    // (each shading written once, in the prolog: the same colors come back in every cell)
    if (!lumShades.has(sd)) { lumShades.set(sd, `zS${lumShades.size}`); imgDefs.push(`/${lumShades.get(sd)} ${sd} def`); }
    return `zL${v.at} setmatrix [${mat(gradMatrix(IDENT, v.lum))}] concat ${lumShades.get(sd)} shfill`;
  };
  const lumShades = new Map();
  const paint = (n, op) => {
    let fill = '';
    if (n.fill && n.fill.lumc) fill = `gsave clip ${lumShade(n.fill, op)} grestore\n`;
    else if (n.fill && n.fill.pat) {
      const p = n.fill.pat;
      // the pattern is tied to the object's space at the moment it is created (rotates along)
      // (translucent motif shapes mix with the shape's own background, when it has one, not with the paper)
      const g0 = ground;
      if (p.under && op >= 1) ground = p.under;
      // a texture is one tile as big as the shape (nothing repeats): drawn straight inside the shape, clipped to it
      // (Ghostscript caches a pattern's cell as a picture, and fine dots and lines came out with white fringes)
      if (p.tex) fill = `gsave clip [${mat(p.m)}] concat\n${draw(veils(p.kids), op)}grestore\n`;
      else fill = `<< /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ${f(p.g)} ${f(p.g)}] /XStep ${f(p.g)} /YStep ${f(p.g)} /PaintProc { pop\n${draw(p.kind === 'tile' ? veils(p.kids) : p.kids, op)}} >> [${mat(nearOrigin(p.m, p.g, n.segs))}] makepattern setpattern fill\n`;
      ground = g0;
    } else if (n.fill && n.fill.grad) {
      // gradient: clips to the shape and paints the shading (PostScript level 3)
      const g = n.fill.grad;
      fill = `gsave clip [${mat(gradMatrix(IDENT, g))}] concat ${shading(g, f, (c) => mix(c, op))} shfill grestore\n`;
    } else if (n.fill) fill = `${rgb(n.fill, op)} rg fill\n`;
    const pen = n.stroke ? `${f(n.sw)} w ${n.cap} J ${n.join} j [${n.dash ? n.dash.map(f).join(' ') : ''}] 0 d` : '';
    const stroke = !n.stroke ? '' : n.stroke.lumc ? `gsave ${pen} strokepath clip ${lumShade(n.stroke, op)} grestore\n` : `${rgb(n.stroke, op)} rg ${pen} stroke\n`;
    return fill && stroke ? `gsave\n${fill}grestore\n${stroke}` : fill || stroke || 'n\n';
  };
  const latin = (name, as) => `/${name} findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding WinAnsiEnc def currentdict end /${as} exch definefont pop`;
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\%]/g, '');
  const body = draw(nodes, 1);
  // the fonts that come with the editor: the Type 1 (only the Latin letters) goes inside the file;
  // without the file, the similar standard one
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
    '%%LanguageLevel: 3', // level 3 because of the gradients (shfill)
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
// A tikzpicture with x = 0.75bp and y = -0.75bp: the coordinates are the drawing's px (y
// down, as in SVG) and the physical size is the same as the PDF. The transformations (rotation etc.)
// are already applied to the numbers, so the file depends on nothing beyond basic TikZ.

const texColor = (c) => `{rgb,255:red,${Math.round(c[0] * 255)};green,${Math.round(c[1] * 255)};blue,${Math.round(c[2] * 255)}}`;
const TEX_ESC = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', _: '\\_', '%': '\\%', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}' };
// ordinary text -> LaTeX: special characters escaped; repeated spaces (and leading ones) preserved
// Outside ASCII: what LaTeX (T1 + utf8) typesets without an extra package stays as is; Greek letters and
// some symbols become math; the rest becomes "?", as in the PDF (without this compilation stops).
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
  if (u === 0x3bf) return 'o'; // omicron
  if (u === 0x2212) return '\\ensuremath{-}';
  const name = u >= 0x3b1 && u <= 0x3c9 ? GREEK[u - 0x3b1] : TEX_SYM[u];
  return name ? `\\ensuremath{\\${name}}` : '?';
};
// In Courier (T1) the em dash becomes two hyphens, twice as wide: use the font's (OT1), one letter.
// The fonts that come with the editor have no kerning or ligatures on screen and in the PDF: in LaTeX, a {}
// between the letters does the same. Symbol fonts: the code of each letter (\char).
const texText = (str, key) => {
  const F = FONTS[FONT_OF_KEY[key]?.family];
  if (F?.sym) return [...str].map((c) => { const u = c === '\t' ? 32 : c.codePointAt(0); return `\\char${u < 256 ? u : 63}`; }).join('');
  if (F?.web) return [...str].map((c) => (c === ' ' || c === '\t' ? '~' : texText0(c))).join('{}');
  return texText1(str, key);
};
const texText1 = (str, key) => texText0(/^F(9|1[0-2])$/.test(key || '') ? str.replace(/\u2014/g, '\u0000') : str).replace(/\u0000/g, '{\\fontencoding{OT1}\\selectfont\\textemdash}');
const texText0 = (str) => str.replace(/[\\{}$&#_%^~<>|]/g, (c) => TEX_ESC[c]).replace(/[^\x00-\x7f]/gu, texChar).replace(/\t/g, ' ').replace(/^ +| {2,}/g, (m) => '~'.repeat(m.length));

// The lines (or dots, or squares) of a hatching that cover the box [x0, y0, x1, y1],
// in the pattern's space: origin at the object's corner, tile of side g. Same geometry as hatchTile.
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

// The single color LaTeX writes a text with (TikZ): the solid color; in a gradient, the middle one; in a
// pattern, its own; with no fill, or with a light fill and dark outline, the outline's. null = don't write (in a background + pattern pair,
// only the pattern half goes, in the pattern's color, so the text doesn't come out twice; the background, often
// white or light, made the text disappear).
// TikZ code size (characters) above which pdflatex may run out of memory (it stopped at 4.5 MB; 1.5 MB took
// half its memory): the file then says to compile with lualatex
// TeX reads a source line into a fixed buffer (buf_size, 200000 characters in TeX Live): a texture or a
// bent pattern merged into one path can be longer. Break long lines at spaces (TeX reads a line end as
// a space), only before a comment starts, so the picture is the same
const TEX_LINE = 2000;
export function wrapTexLine(line) {
  if (line.length <= TEX_LINE) return line;
  const pct = line.search(/(^|[^\\])%/);
  const end = pct < 0 ? line.length : pct + 1;
  const indent = line.match(/^ */)[0] + '  ';
  const out = [];
  let from = 0;
  while (end - from > TEX_LINE) {
    let cut = line.lastIndexOf(' ', from + TEX_LINE);
    if (cut <= from) cut = line.indexOf(' ', from + TEX_LINE);
    if (cut < 0 || cut >= end) break;
    out.push(line.slice(from, cut));
    from = cut + 1;
  }
  out.push(line.slice(from));
  return out.map((l, i) => (i ? indent + l : l)).join('\n');
}
export const BIG_TIKZ = 1.8e6;
function plainTextColor(n) {
  const fl = n.fill;
  if ((n.pair && !(fl && fl.pat)) || n.split === 'stroke') return null;
  const c = Array.isArray(fl) ? fl : fl && fl.grad ? fl.grad.c1.map((v, i) => (v + fl.grad.c2[i]) / 2) : fl && fl.pat ? fl.pat.color : null;
  if (!c) return n.stroke || null;
  // light fill with a dark outline (yellow outlined in blue): the letter reads by its
  // outline, so its color goes; in the light color the text came out pale
  const lum = (k) => 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2];
  const ol = n.stroke || n.ostroke;
  if (ol && lum(c) > 0.6 && lum(ol) < lum(c) - 0.25) return ol;
  return c;
}
// text LaTeX reproduces exactly: solid color, no outline, no pattern on top
const plainText = (n) => Array.isArray(n.fill) && !n.stroke && !n.pair && !n.split;

// Images: \includegraphics of a file next to it (`files`: the list where { name, data } go,
// to go together in a .zip; `imgBase` = start of each file's name).
export function toTikZ(doc, opts = {}) { return withTileDoc(doc, () => toTikZ0(doc, opts), false); }
function toTikZ0(doc, { margin = 20, title = 'drawing', standalone = false, files = null, imgBase = 'image' } = {}) {
  const { box, nodes } = scene(doc, margin, { lumTiles: false });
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
  const n2r = (v) => String(+(+v).toFixed(5)); // (matrix entries: finer)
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
  // text and formulas: a node anchored by the baseline, with the drawing's font size
  // (al: a centered or right-aligned line is anchored by its center or its end, at x)
  const textNode = (m, x, y, size, fill, body, family, pad, al) => {
    const rot = (-Math.atan2(m[1], m[0]) * 180) / Math.PI, fs = size * scaleOf(m) * PT;
    const opts = [`anchor=${al === 'c' ? 'base' : al === 'r' ? 'base east' : 'base west'}`, 'inner sep=0pt', 'outer sep=0pt'];
    if (Math.abs(rot) > 0.005) opts.push(`rotate=${n2(rot)}`);
    opts.push(`text=${texColor(fill)}`, `font=\\fontsize{${n2(fs)}bp}{${n2(fs * 1.25)}bp}\\selectfont${family}`);
    return `${pad}\\node[${opts.join(', ')}] at ${at(m, x, y)} {${body}};\n`;
  };
  // Exact gradient: clips to the shape (path d, points segs in the space ctm) and paints the gradient g in its own
  // space (u, v), taken to the page by a matrix M (transform canvas), counted from the space S the gradient belongs to.
  // Linear: u goes from 0 (start) to 1 (end) and v runs perpendicular; radial: the circle of radius 1 is the edge.
  // Beyond that, the end colors continue (as in SVG and PDF). cols: [start, end], or [start, middle, end] (light
  // and shade on a pattern: the color toward white and toward black, see lumTiles)
  const radialShades = new Map(), shadeDecls = [];
  const gradFill = (d, segs, ctm, S, g, cols, pad) => {
    const [c1, c2] = [texColor(cols[0]), texColor(cols[cols.length - 1])], in2 = pad + '  ';
    let s = '', M;
    if (g.kind === 'radial') M = mul(S, g.m);
    else {
      const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
      M = mul(S, [dx, dy, -dy, dx, g.x1, g.y1]);
    }
    const det = M[0] * M[3] - M[1] * M[2];
    if (Math.abs(det) < 1e-9) return `${pad}\\path[fill=${c2}] ${d};\n`;
    // the shape's box in (u, v) space, with margin, to cover everything the clip shows
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const q of segs) for (let i = 1; i + 1 < q.length; i += 2) {
      const x = ctm[0] * q[i] + ctm[2] * q[i + 1] + ctm[4] - M[4], y = ctm[1] * q[i] + ctm[3] * q[i + 1] + ctm[5] - M[5];
      const u = (M[3] * x - M[2] * y) / det, v = (-M[1] * x + M[0] * y) / det;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const r = (v) => String(+v.toFixed(4));
    const pu0 = r(Math.min(u0, -1) - 1), pu1 = r(Math.max(u1, 2) + 1), pv0 = r(Math.min(v0, -1) - 1), pv1 = r(Math.max(v1, 1) + 1);
    // x = 0.75bp and y = −0.75bp: the matrix on paper has b and c with the sign flipped
    s += `${pad}\\begin{scope}\n${in2}\\clip ${d};\n${in2}\\begin{scope}[transform canvas={cm={${r(M[0])},${r(-M[1])},${r(-M[2])},${r(M[3])},(${n2(M[4])},${n2(M[5])})}}]\n`;
    if (g.kind === 'radial' && cols.length === 3) {
      // three colors: a radial shading of its own (TikZ's shading square is 100bp, the circle's box its middle 50bp)
      const rgb = (c) => `rgb(%s)=(${c.map((v) => +v.toFixed(4)).join(',')})`;
      const body = `${rgb(cols[0]).replace('%s', '0bp')}; ${rgb(cols[1]).replace('%s', '12.5bp')}; ${rgb(cols[2]).replace('%s', '25bp')}; ${rgb(cols[2]).replace('%s', '50bp')}`;
      if (!radialShades.has(body)) {
        radialShades.set(body, `zibzolum${radialShades.size}`);
        shadeDecls.push(`  \\pgfdeclareradialshading{${radialShades.get(body)}}{\\pgfpointorigin}{${body}}`);
      }
      s += `${in2}  \\fill[fill=${c2}] (${pu0},${pv0}) rectangle (${pu1},${pv1});\n${in2}  \\shade[shading=${radialShades.get(body)}] (0,0) circle[radius=1];\n`;
    } else if (g.kind === 'radial') {
      s += `${in2}  \\fill[fill=${c2}] (${pu0},${pv0}) rectangle (${pu1},${pv1});\n${in2}  \\shade[inner color=${c1}, outer color=${c2}] (0,0) circle[radius=1];\n`;
    } else {
      const mid = cols.length === 3 ? `middle color=${texColor(cols[1])}, ` : '';
      s += `${in2}  \\fill[fill=${c1}] (${pu0},${pv0}) rectangle (0,${pv1});\n${in2}  \\shade[left color=${c1}, ${mid}right color=${c2}] (0,${pv0}) rectangle (1,${pv1});\n${in2}  \\fill[fill=${c2}] (1,${pv0}) rectangle (${pu1},${pv1});\n`;
    }
    return s + `${in2}\\end{scope}\n${pad}\\end{scope}\n`;
  };
  // a color of a pattern with light and shade (lumc) where a piece's middle falls on the shape's gradient (for its
  // stroke: TikZ can't paint a stroke with a gradient); m: the piece's space
  const lumAt = (v, m, segs) => {
    const g = v.lum, A = v.at, det = A[0] * A[3] - A[1] * A[2];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of segs) for (let i = 1; i + 1 < q.length; i += 2) {
      const X = m[0] * q[i] + m[2] * q[i + 1] + m[4], Y = m[1] * q[i] + m[3] * q[i + 1] + m[5];
      x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
    }
    if (!det || !Number.isFinite(x0)) return v.lumc;
    const X = (x0 + x1) / 2 - A[4], Y = (y0 + y1) / 2 - A[5], x = (A[3] * X - A[2] * Y) / det, y = (-A[1] * X + A[0] * Y) / det;
    const R = g.m || IDENT, dx = g.x2 - g.x1, dy = g.y2 - g.y1;
    const t = Math.min(1, Math.max(0, g.kind === 'radial' ? Math.hypot((x - R[4]) / (R[0] || 1), (y - R[5]) / (R[3] || 1)) : ((x - g.x1) * dx + (y - g.y1) * dy) / (dx * dx + dy * dy || 1)));
    const to = t < 0.5 ? 1 : 0, k = g.s * Math.abs(1 - 2 * t);
    return v.lumc.map((q) => q + (to - q) * k);
  };
  const draw = (list, ctm, pad) => {
    let s = '';
    for (const n of list) {
      if (n.t === 'clip') {
        s += `${pad}\\begin{scope}${n.eo ? '[even odd rule]' : ''}\n${pad}  \\clip ${pathOf(n.segs, ctm)};\n${draw(n.kids, ctm, pad + '  ')}${pad}\\end{scope}\n`;
      } else if (n.t === 'alpha') {
        const inner = draw(n.kids, ctm, pad + '  ');
        if (inner) s += `${pad}\\begin{scope}[transparency group, opacity=${n2(n.op)}]\n${inner}${pad}\\end{scope}\n`;
      } else if (n.t === 'q') {
        const m = mul(ctm, n.m);
        if (n.tex && !n.tex.bent) { // the formula goes as LaTeX, not as an outline (under a lens: as the bent outline)
          s += textNode(m, n.tex.x, n.tex.y, n.tex.size, n.tex.fill, `$\\displaystyle ${n.tex.src.replace(/\s*\n\s*/g, ' ').trim()}$`, '', pad);
        } else if (n.tline) { // a text with formulas: each line as LaTeX text with $...$, one node per line
          const t = n.tline;
          for (const l of t.lines) s += textNode(m, l.x, l.y, t.size, t.fill, richTeX(l.parts, t.font), texFamily(t.font), pad, t.al);
        } else if (n.clip) {
          const [x, y, w, h] = n.clip;
          s += `${pad}\\begin{scope}\n${pad}  \\clip ${at(ctm, x, y)} -- ${at(ctm, x + w, y)} -- ${at(ctm, x + w, y + h)} -- ${at(ctm, x, y + h)} -- cycle;\n${draw(n.kids, m, pad + '  ')}${pad}\\end{scope}\n`;
        } else s += draw(n.kids, m, pad);
      } else if (n.t === 'path') {
        const d = pathOf(n.segs, ctm), k = scaleOf(ctm);
        if (n.fill && n.fill.pat && n.fill.pat.lum) {
          // pattern with light and shade, as in the PDF (lumPath): cells drawn one by one, each piece of the motif with
          // its own gradient (its color toward white and toward black), placed by the shape's gradient
          s += draw(lumTiles(n, (c) => ({ lumc: c, lum: n.fill.pat.lum, at: ctm })), ctm, pad);
          continue;
        }
        if ((n.fill && n.fill.lumc) || (n.stroke && n.stroke.lumc)) {
          const v = n.fill && n.fill.lumc ? n.fill : null, sk = n.stroke && n.stroke.lumc ? { ...n, stroke: lumAt(n.stroke, ctm, n.segs) } : n;
          if (v) {
            const to = (x) => v.lumc.map((q) => q + (x - q) * v.lum.s);
            s += gradFill(d, n.segs, ctm, v.at, v.lum, [to(1), v.lumc, to(0)], pad);
          } else if (n.fill) s += draw([{ ...n, stroke: null }], ctm, pad); // (a fill of its own: color, gradient, pattern)
          if (n.stroke) s += `${pad}\\path[${strokeOpts(sk, k).join(', ')}] ${d};\n`;
          continue;
        }
        if (n.fill && n.fill.pat) {
          // hatching: clips to the shape and strokes inside; then the outline on top
          const p = n.fill.pat, pm = mul(ctm, p.m), ox = p.m[4], oy = p.m[5];
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const g of n.segs) for (let i = 1; i + 1 < g.length; i += 2) { x0 = Math.min(x0, g[i] - ox); x1 = Math.max(x1, g[i] - ox); y0 = Math.min(y0, g[i + 1] - oy); y1 = Math.max(y1, g[i + 1] - oy); }
          const cells = ((x1 - x0) / p.g + 2) * ((y1 - y0) / p.g + 2), heavy = p.kind === 'dots' || p.kind === 'checker' || p.kind === 'zig';
          if (p.kind === 'tile') {
            // tiling: TikZ has no patterns made of drawings, so it clips to the shape and draws the
            // cell again in every place it repeats (the pattern's space: squares of side p.g)
            const det = p.m[0] * p.m[3] - p.m[1] * p.m[2];
            const Pi = [p.m[3] / det, -p.m[1] / det, -p.m[2] / det, p.m[0] / det, (p.m[2] * p.m[5] - p.m[3] * p.m[4]) / det, (p.m[1] * p.m[4] - p.m[0] * p.m[5]) / det];
            let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
            for (const g of n.segs) for (let i = 1; i + 1 < g.length; i += 2) {
              const u = Pi[0] * g[i] + Pi[2] * g[i + 1] + Pi[4], v = Pi[1] * g[i] + Pi[3] * g[i + 1] + Pi[5];
              u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
            }
            const i0 = Math.floor(u0 / p.g), i1 = Math.floor(u1 / p.g), j0 = Math.floor(v0 / p.g), j1 = Math.floor(v1 / p.g), in2 = pad + '  ';
            if (!det || !Number.isFinite(u0) || (i1 - i0 + 1) * (j1 - j0 + 1) > 2500) {
              s += `${pad}% tiling too dense to draw cell by cell: left out\n`;
            } else {
              s += `${pad}\\begin{scope}\n${in2}\\clip ${d};\n`;
              // a cell's drawing reaches into its neighbors (the copies the pattern's square cuts); opaque, drawing it
              // twice shows nothing, but a translucent motif shape would be painted twice there: then each cell is
              // clipped to its square, as the PDF and SVG patterns are
              const cut = hasAlpha(p.kids);
              for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
                const cm = mul(pm, [1, 0, 0, 1, i * p.g, j * p.g]);
                s += cut ? `${in2}\\begin{scope}\\clip ${at(cm, 0, 0)} -- ${at(cm, p.g, 0)} -- ${at(cm, p.g, p.g)} -- ${at(cm, 0, p.g)} -- cycle;\n${draw(p.kids, cm, in2 + '  ')}${in2}\\end{scope}\n` : draw(p.kids, cm, in2);
              }
              s += `${pad}\\end{scope}\n`;
            }
            if (n.stroke) s += `${pad}\\path[${strokeOpts(n, k).join(', ')}] ${d};\n`;
            continue;
          }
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
          s += gradFill(d, n.segs, ctm, ctm, n.fill.grad, [n.fill.grad.c1, n.fill.grad.c2], pad);
          if (n.stroke) s += `${pad}\\path[${strokeOpts(n, k).join(', ')}] ${d};\n`;
        } else {
          const o = n.fill ? [`fill=${texColor(n.fill)}`] : [];
          if (n.stroke) o.push(...strokeOpts(n, k));
          s += `${pad}\\path[${o.join(', ')}] ${d};\n`;
        }
      } else if (n.t === 'img') {
        // the image in a node by its center, rotated like the object's frame
        const name = imageFileName(n.id);
        if (!name) continue;
        if (Math.abs(ctm[0] - ctm[3]) > 1e-6 || Math.abs(ctm[1] + ctm[2]) > 1e-6) {
          // stretched or slanted (a piece of an image under a lens, see imageMesh): the node takes the whole map
          // (in TikZ's y-up canvas the matrix is mirrored: b and c change sign; the shift is a point of the picture)
          const g = `\\includegraphics[width=${bp(n.w)}, height=${bp(n.h)}]{${name}}`;
          s += `${pad}\\begin{scope}[cm={${n2r(ctm[0])},${n2r(-ctm[1])},${n2r(-ctm[2])},${n2r(ctm[3])},(${n2(ctm[4])},${n2(ctm[5])})}]`
            + `\\node[inner sep=0pt, outer sep=0pt, anchor=north west, transform shape] at (${n2(n.x)},${n2(n.y)}) {${n.flip ? `\\reflectbox{${g}}` : g}};\\end{scope}\n`;
          continue;
        }
        const k = scaleOf(ctm), rot = (-Math.atan2(ctm[1], ctm[0]) * 180) / Math.PI, opts = ['inner sep=0pt', 'outer sep=0pt'];
        if (Math.abs(rot) > 0.005) opts.push(`rotate=${n2(rot)}`);
        const g = `\\includegraphics[width=${bp(n.w * k)}, height=${bp(n.h * k)}]{${name}}`;
        s += `${pad}\\node[${opts.join(', ')}] at ${at(ctm, n.x + n.w / 2, n.y + n.h / 2)} {${n.flip ? `\\reflectbox{${g}}` : g}};\n`;
      } else if (n.t === 'text') {
        // LaTeX typesets text in a single color: gradient, pattern and outline are approximated
        const c = plainTextColor(n);
        if (c) s += textNode(ctm, n.al ? n.ax : n.x, n.y, n.size, c, texText(n.str, n.font), texFamily(n.font), pad, n.al);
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
    // the coordinates count from the page corner: a drawing far from the origin doesn't
    // exceeds TeX's size limit (~16000 pt); the radial shadings it needs declared first
    ((body) => [...shadeDecls, body].join('\n'))(draw(nodes, [1, 0, 0, 1, -box.x, -box.y], '  ')) + '\\end{tikzpicture}',
  ].join('\n').split('\n').map(wrapTexLine).join('\n');
  // the images are files next to it (\includegraphics looks for them in the document's folder)
  // a big picture (a tiling drawn cell by cell, light and shade): pdflatex and xelatex keep the whole
  // picture in their fixed memory and stop at about 3 MB of TikZ ("TeX capacity exceeded");
  // lualatex grows its memory as needed
  const big = picture.length > BIG_TIKZ;
  const bigNote = big ? ['% BIG DRAWING: compile it with lualatex. pdflatex and xelatex run out of memory on a picture this size', '% ("TeX capacity exceeded"). In Overleaf: Menu > Compiler > LuaLaTeX.'] : [];
  const imgNote = imgFiles.size ? [`% Images: ${[...imgFiles.values()].filter(Boolean).join(', ')} must be in the same folder (the editor downloads a .zip with them).`] : [];
  if (!standalone) {
    return [
      `% ${safe} - drawn with zibzo. A TikZ picture: \\input{this file} in a document with \\usepackage{tikz}`,
      ...bigNote,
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
    `% ${safe} - drawn with zibzo. Compile with ${big ? 'lualatex' : 'pdflatex (or xelatex)'}: the PDF has exactly the size of the drawing.`,
    ...bigNote,
    ...imgNote,
    '\\documentclass[tikz, border=0pt]{standalone}',
    ...(big ? ['\\ifdefined\\directlua\\else\\typeout{^^J*** zibzo: this drawing is big; if TeX runs out of memory, compile it with lualatex ***^^J}\\fi'] : []),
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
// Two pieces: an EPS of the drawing in which each line of text and each formula became a short
// tag (real PostScript text, "tx1", "eq2"...), and a standalone .tex that includes that
// EPS and replaces each tag, with \psfrag, by the text or formula typeset by LaTeX. The
// user fine-tunes by hand the font, size and position of each \psfrag.
// Position: the reference point is the start of the baseline, on both sides ([Bl][Bl]): that is
// where the on-screen text starts. The rotation doesn't need to go in \psfrag: it inherits the slant
// the tag was written with in PostScript.

export function toPSfrag(doc, opts = {}) { return withTileDoc(doc, () => toPSfrag0(doc, opts), false); }
function toPSfrag0(doc, { margin = 20, title = 'drawing', name = 'drawing', fonts = {} } = {}) {
  const sc = scene(doc, margin, { lumTiles: false });
  const paper = sc.bg || [1, 1, 1];
  const labels = [];
  const n2 = (v) => String(+(+v).toFixed(2));
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  // swaps, in a copy of the scene, each text and each formula for a tag
  const walk = (list, ctm, op) => list.map((n) => {
    // zero opacity (for example the stroke with opacity 0): nothing shows, not even a tag
    if (n.t === 'alpha') return op * n.op > 0.002 ? { ...n, kids: walk(n.kids, ctm, op * n.op) } : { ...n, kids: [] };
    // text with a gradient, pattern or outline: stays drawn in the EPS itself (exact), without a tag
    if (n.t === 'text' && !plainText(n)) return n;
    if (n.t === 'text') {
      const tag = `tx${labels.length + 1}`;
      labels.push({ tag, kind: 'text', str: n.str, m: ctm, size: n.size, fill: n.fill, op, font: n.font, al: n.al });
      // a centered (right-aligned) line: the tag is centered on (ends at) the line's anchor, and
      // \psfrag puts the center (end) of the LaTeX text there
      const k = n.al === 'c' ? 0.5 : n.al === 'r' ? 1 : 0;
      return { ...n, str: tag, font: 'F1', ...(k ? { x: n.ax - k * textWidth(tag, { family: 'sans' }) * n.size } : {}) };
    }
    if (n.t !== 'q') return n;
    const m = mul(ctm, n.m);
    // a text with formulas: each line becomes one tag, replaced by the whole line in LaTeX (letters
    // and $...$); with a fill or outline it stays drawn in the EPS
    if (n.tline && n.tline.styled) return { ...n, kids: walk(n.kids, m, op) };
    if (n.tline) {
      const t = n.tline, k = t.al === 'c' ? 0.5 : t.al === 'r' ? 1 : 0;
      return {
        ...n,
        kids: t.lines.map((l) => {
          const tag = `tx${labels.length + 1}`;
          labels.push({ tag, kind: 'rich', parts: l.parts, m, size: t.size, fill: t.fill, op, font: t.font, al: t.al });
          return { t: 'text', x: l.x - k * textWidth(tag, { family: 'sans' }) * t.size, y: l.y, size: t.size, str: tag, fill: t.fill, font: 'F1' };
        }),
      };
    }
    // formula with a gradient, pattern or outline: stays drawn in the EPS (exact), without a tag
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
    const body = l.kind === 'tex' ? `$\\displaystyle ${l.str.replace(/\s*\n\s*/g, ' ').trim()}$` : `${texFamily(l.font)} ${l.kind === 'rich' ? richTeX(l.parts, l.font) : texText(l.str, l.font)}`;
    const what = l.kind === 'tex' ? 'formula' : 'text';
    const ref = l.al === 'c' ? 'Bc' : l.al === 'r' ? 'Br' : 'Bl';
    return `% ${what}\n\\psfrag{${l.tag}}[${ref}][${ref}]{\\color${texColorArg(c)}${font} ${body}}`;
  });
  const safe = String(title).replace(/[^\x20-\x7e]/g, '?').replace(/[%\\{}]/g, '');
  const tex = [
    `% ${safe} - drawn with zibzo. LaTeX + PSfrag: ${name}.eps has short tags (tx1, eq2, ...) where`,
    '% the texts and formulas go; each \\psfrag below replaces one tag by text typeset by LaTeX.',
    '% Edit them freely: \\psfrag{tag}[where on the LaTeX text][where on the tag][scale][rotation]{text}.',
    '% The reference point Bl = baseline, left (as on the screen); centered lines use Bc and right-aligned lines Br;',
    '% B,t,b,c x l,r,c all work. Wrapped text comes already broken into lines, one \\psfrag per line.',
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
    `\\includegraphics[hiresbb]{${name}.eps}`, // hiresbb: the exact box (the %%BoundingBox is rounded up)
    '\\end{document}', '',
  ].join('\n');
  return { eps, tex };
}
// a text's font in LaTeX: family (\sffamily = Helvetica with the helvet package, \rmfamily =
// Times and \ttfamily = Courier with the preamble lines), bold and italic
// The others, by the font names in LaTeX: TeX Gyre (qpl, qbk, qcs, qag, qzc), Latin Modern
// always in the 10 pt design (mxlmr, declared in the preamble: lmodern switches design according to the
// size, and the widths change) and Symbol and Zapf Dingbats from psnfss (psy, pzd).
const TEX_FAMILY = { palatino: 'qpl', bookman: 'qbk', schoolbook: 'qcs', avantgarde: 'qag', chancery: 'qzc', lmodern: 'mxlmr' };
function texFamily(key) {
  const f = FONT_OF_KEY[key] || FONT_OF_KEY.F1;
  if (f.family === 'symbol') return '\\usefont{U}{psy}{m}{n}';
  if (f.family === 'dingbats') return '\\usefont{U}{pzd}{m}{n}';
  if (TEX_FAMILY[f.family]) return `\\fontfamily{${TEX_FAMILY[f.family]}}\\fontseries{${f.bold ? 'b' : 'm'}}\\fontshape{${f.italic || f.family === 'chancery' ? 'it' : 'n'}}\\selectfont`;
  return { sans: '\\sffamily', serif: '\\rmfamily', mono: '\\ttfamily' }[f.family] + (f.bold ? '\\bfseries' : '') + (f.italic ? '\\itshape' : '');
}
// a line of a text with formulas in LaTeX: the letters escaped, the formulas as they were typed, in $...$
function richTeX(parts, font) {
  return parts.map((p) => (p.m !== undefined ? `$${p.m.replace(/\s*\n\s*/g, ' ').trim()}$` : texText(p.s, font))).join('').trim();
}
// 10 pt Latin Modern at any size
const LM_DECL = '\\DeclareFontFamily{T1}{mxlmr}{}\\DeclareFontShape{T1}{mxlmr}{m}{n}{<->ec-lmr10}{}\\DeclareFontShape{T1}{mxlmr}{b}{n}{<->ec-lmbx10}{}\\DeclareFontShape{T1}{mxlmr}{m}{it}{<->ec-lmri10}{}\\DeclareFontShape{T1}{mxlmr}{b}{it}{<->ec-lmbxi10}{}';
const texColorArg = (c) => `[RGB]{${c.map((v) => Math.round(v * 255)).join(',')}}`;

// An uncompressed .zip (just "stored"), to download several files at once.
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
