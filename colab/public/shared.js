// shared.js — the drawing model, used by the browser AND by the server.
//
// The drawing is a document:
//   { v, layers: [ {id, name, visible, locked} ... ]   the LEVELS, back to front:
//                                                      the last in the list is level 1
//        objects: { id: {id, type, layer, z, stroke, fill, sw, dash, op, ...geometry} } }
//
// Every change is a small operation (op). The server applies the ops in the order
// they arrive and passes them on to the others; the last write wins, property by
// property (two people can work on the same object: one changes the color, the other moves it).
//
//   {k:'add',  o}            creates (or replaces) an object
//   {k:'set',  id, p}        changes properties
//   {k:'del',  id}           deletes
//   {k:'ladd', l, at}        creates a level at position `at` of the list
//   {k:'lset', id, p}        name / visible / locked
//   {k:'ldel', id}           deletes the level and its objects
//   {k:'lmove',id, to}       moves the level to another position

import { MAX_LENSES, bendPattern, flipGWarp, flipWarp, gwLens, gwWorld, makeGWarp, newLensKey, parseMatrix, gwMap, hasGWarp, hasWarp, isFlat, isGWarp, isWarp, warpBox, warpEls, warpGrid, warpMap } from './warp.js';
import { parsePath, shapeSegs } from './pathsegs.js';
import { TEXTURES, TONAL, drawingScreen, isTexture, setTextureDetail, textureDetail, textureFromJob } from './textures.js';
import { hasSurface, isSurface, surfaceDeco, surfaceFine, surfaceMap } from './surface.js';
import { apply as wapply, cellMatrix, copies, domain, fixDef, inv, isGroupId, polyBox } from './wallpaper.js';

export const MAX_OBJECTS = 20000;
export const MAX_LAYERS = 40;
export const FONT = 'Helvetica, Arial, sans-serif';
export const LINE_HEIGHT = 1.25;
// The font families of a text. The first three are the device's (Helvetica, Times and
// Courier, which every PDF and PostScript already has). The others come with the editor (public/fonts), so the
// screen, the PNG, the SVG and the PDF show the same letter: TeX Gyre (Palatino, Bookman, New Century
// Schoolbook, Avant Garde and Zapf Chancery, with each one's metrics) and Latin Modern (LaTeX's
// font). faces: 4 = regular, bold, italic and both; 1 = only one (bold and italic change
// nothing). sym: symbol font, where each letter's code picks the glyph, as in Symbol and
// in the PDF's ZapfDingbats ("a" becomes α).
export const FONTS = {
  sans: { name: 'Helvetica', css: FONT, faces: 4 },
  serif: { name: 'Times', css: "Times, 'Times New Roman', serif", faces: 4 },
  mono: { name: 'Courier', css: "Courier, 'Courier New', monospace", faces: 4 },
  palatino: { name: 'Palatino', web: 'zibzo Palatino', also: "'TeX Gyre Pagella', Palatino, 'Palatino Linotype'", faces: 4, generic: 'serif' },
  bookman: { name: 'Bookman', web: 'zibzo Bookman', also: "'TeX Gyre Bonum', 'Bookman Old Style', Bookman", faces: 4, generic: 'serif' },
  schoolbook: { name: 'New Century Schoolbook', web: 'zibzo Schoolbook', also: "'TeX Gyre Schola', 'New Century Schoolbook', 'Century Schoolbook'", faces: 4, generic: 'serif' },
  avantgarde: { name: 'Avant Garde', web: 'zibzo Avant Garde', also: "'TeX Gyre Adventor', 'ITC Avant Garde Gothic', 'Avant Garde'", faces: 4, generic: 'sans-serif' },
  chancery: { name: 'Zapf Chancery', web: 'zibzo Chancery', also: "'TeX Gyre Chorus', 'Zapf Chancery', 'URW Chancery L'", faces: 1, generic: 'cursive' },
  lmodern: { name: 'Latin Modern', web: 'zibzo Latin Modern', also: "'Latin Modern Roman', 'LM Roman 10'", faces: 4, generic: 'serif' },
  symbol: { name: 'Symbol', web: 'zibzo Symbol', also: "'Standard Symbols PS', Symbol", faces: 1, sym: true, generic: 'serif' },
  dingbats: { name: 'Zapf Dingbats', web: 'zibzo Dingbats', also: "D050000L, 'Zapf Dingbats', ZapfDingbats", faces: 1, sym: true, generic: 'serif' },
};
// fallback for the fonts that come with the editor: Greek letters and math symbols, taken from Symbol
const GREEK = 'zibzo Greek';
// (after the one that comes with the editor, the same one installed on the device: that is what Inkscape, which doesn't read
// the fonts inside the SVG, will use)
for (const f of Object.values(FONTS)) if (f.web) f.css = `'${f.web}', ${f.also}, ${f.sym ? '' : `'${GREEK}', `}${f.generic}`;
// on screen, the first one available
export const FONT_FAMILIES = Object.fromEntries(Object.entries(FONTS).map(([k, f]) => [k, f.css]));
// family, bold and italic of a text (what actually shows: a single-face family has no
// bold or italic)
export const textFont = (o) => {
  const family = Object.hasOwn(FONTS, o.font) ? o.font : 'sans', one = FONTS[family].faces === 1;
  return { family, bold: !one && !!o.bold, italic: !one && !!o.italic };
};
const STY = ['r', 'b', 'i', 'bi'];
// the file (public/fonts/<id>.otf) of a face of a font that comes with the editor; null for the device's
export const faceId = (f) => {
  const F = FONTS[f.family];
  return !F?.web ? null : F.sym ? f.family : `${f.family}-${STY[(f.bold ? 1 : 0) + (f.italic ? 2 : 0)]}`;
};
// the @font-face rules; url(id) gives each file's address; only: only these faces
export function fontFaceCSS(url, only) {
  const rules = [];
  const add = (family, id, i) => {
    if (!only || only.has(id)) rules.push(`@font-face{font-family:'${family}';src:url(${url(id)}) format('opentype');font-weight:${i & 1 ? 700 : 400};font-style:${i & 2 ? 'italic' : 'normal'};font-display:block}`);
  };
  for (const [k, F] of Object.entries(FONTS)) if (F.web) for (let i = 0; i < F.faces; i++) add(F.web, faceId({ family: k, bold: !!(i & 1), italic: !!(i & 2) }), i);
  add(GREEK, 'greek', 0);
  return rules.join('\n');
}
// the faces that come with the editor used by the drawing's texts ('greek': some Greek letter or symbol)
export function fontsUsed(doc) {
  const s = new Set();
  for (const o of Object.values(doc.objects)) {
    if (o.type !== 'text') continue;
    const f = textFont(o), id = faceId(f);
    if (id) s.add(id);
    if (!FONTS[f.family].sym) for (const c of o.text) if (UNI2SYM.has(c)) { s.add('greek'); break; }
  }
  return s;
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const isId = (v) => typeof v === 'string' && ID_RE.test(v);
export const isColor = (v) => typeof v === 'string' && COLOR_RE.test(v);
const num = (min = -1e7, max = 1e7) => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const bool = (v) => typeof v === 'boolean';

// ---- nested groups (see `group` in COMMON)
export const MAX_GROUP_DEPTH = 16;
export const isGroupPath = (v) => v === '' || (typeof v === 'string' && v.length <= 41 * MAX_GROUP_DEPTH && v.split('/').every(isId) && v.split('/').length <= MAX_GROUP_DEPTH);
export const gParts = (g) => (g ? g.split('/') : []);
export const gDepth = (g) => (g ? g.split('/').length : 0);
// is the path `g` inside the group `key` (a path too), at any depth?
export const gIn = (g, key) => !!key && !!g && (g === key || g.startsWith(key + '/'));
// The group that `g` belongs to one level below `base` ('' = the whole drawing): the piece that
// is picked as a whole there. '' if `g` has no group below `base`.
export function gUnit(g, base = '') {
  if (!g) return '';
  if (base) {
    if (!g.startsWith(base + '/')) return '';
    const i = g.indexOf('/', base.length + 1);
    return i < 0 ? g : g.slice(0, i);
  }
  const i = g.indexOf('/');
  return i < 0 ? g : g.slice(0, i);
}
// frame angle of each group level of the object, outer first (as many as levels in `group`)
export function gRots(o) {
  const n = gDepth(o.group), r = [o.grot || 0, ...(Array.isArray(o.grots) ? o.grots : [])];
  return Array.from({ length: n }, (_, i) => (typeof r[i] === 'number' ? r[i] : 0));
}
// the properties that store a group path and its angles
export function gPatch(parts, rots) {
  const r = (i) => Math.round((rots[i] || 0) * 100) / 100;
  return { group: parts.join('/'), grot: parts.length ? r(0) : 0, grots: parts.slice(1).map((_, i) => r(i + 1)) };
}
// the angles of the levels from `base` inward turn by `d` (the object rotated with them)
export function gTurn(o, base, d) {
  const rots = gRots(o);
  if (rots.length <= base) return {};
  const norm = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  return gPatch(gParts(o.group), rots.map((a, i) => (i >= base ? norm(a + d) : a)));
}
const paint = (v) => v === 'none' || isColor(v);
export const isPts = (v, max = 40000) =>
  Array.isArray(v) && v.length >= 2 && v.length <= max && v.length % 2 === 0 &&
  v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7);

// ---- formulas (LaTeX)
// The formula is stored already drawn: a tree of SVG elements that MathJax generated
// in the writer's browser. That way the others (and the server, when exporting) don't
// need MathJax. Since this content comes from outside, each node and each attribute is
// checked against a list of what is allowed.
//   mj = { vb: [x, y, width, height],  n: [ node ... ] }     node = [tag, {attributes}, children | "text"]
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

// Line types: dashes and gaps in multiples of the width (0 = dot). The ends are
// round, so each dash gains half a width on each side.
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

// ('tile': a tiling of the drawing itself, see `htl` and wallpaper.js)
export const HATCHES = ['solid', 'diag1', 'diag2', 'horiz', 'vert', 'cross', 'grid', 'dots', 'checker', 'zig', 'tile', ...TEXTURES];
export { TEXTURES, isTexture };

// Gradient fill: 'none' = solid color, 'linear' (in direction `gang`), 'radial' (from the center to the edge)
export const GRADS = ['none', 'linear', 'radial'];

export const BOPS = ['unite', 'subtract', 'intersect', 'exclude'];
const COMMON = {
  layer: isId,
  // Group: objects with the same `group` move together ('' = no group). The group has no
  // record of its own: it is only this link. Groups nest: `group` is the path of group ids,
  // outer to inner, joined by '/' ('g1/g2' = in group g2, which is inside group g1).
  group: isGroupPath,
  // Angle of the group frame (degrees), repeated in each member: after rotating the group,
  // the frame stays tilted, like that of a rotated object. Only the direction matters; the
  // size and center come from the members. `grot` is the outer group's; `grots`, one per
  // inner level (grots[0] = the second level, and so on).
  grot: num(-360, 360),
  grots: (v) => Array.isArray(v) && v.length < MAX_GROUP_DEPTH && v.every(num(-360, 360)),
  // Scale padlock (the frame's): true = the handles only scale uniformly (x and y together). In a group, it is
  // repeated in each member, like `grot`.
  slock: bool,
  // Locked object: true = it can't be selected, moved or erased with the eraser (the tap goes
  // straight through to what is underneath). Unlocked by the padlock button, with nothing selected.
  lock: bool,
  // "Live" combined shape (unite/intersect/subtract without losing the shapes used): each shape used
  // stays in the drawing, hidden, with `cmp` = the result's id and `bop` = what it does with the ones
  // below it (the very bottom one is the base). `boff` = left out of the operation for now.
  // The result is a curve with `live: true`, rebuilt whenever one of the shapes changes.
  cmp: (v) => v === '' || isId(v),
  bop: (v) => BOPS.includes(v),
  boff: bool,
  // Two-layer fill: the background (`fill`: solid color or, with `grad`, a gradient from `fill`
  // to `fill2` at angle `gang`) and, on top, a pattern (`hatch`, with lines every `hgap` px)
  // in color `hcol`. `hcol` = '' is the old format: the pattern uses the `fill` color and there is no background.
  hatch: (v) => HATCHES.includes(v),
  hgap: num(2, 2000),
  // Surface lens (Noise, Dew, Pores; see surface.js): [kind, strength, grain, seed, ox, oy]; [] = none
  sf: isSurface,
  // Texture pattern (hatch one of TEXTURES, see textures.js): `hsd` = its seed (another layout of the same texture;
  // absent = 1)
  hsd: (v) => Number.isInteger(v) && v >= 0 && v < 1e6,
  // Noise on the pattern only (hatching, tiling or texture; the outline stays): `pnz` its strength 0..1 (absent or 0 =
  // none: the pattern is the usual repeating one, files as before), `png` its grain in px (absent or 0 = twice the spacing)
  pnz: num(0, 1),
  png: num(0, 4000),
  // Tiling pattern (hatch 'tile'): `htl` = the tiling's id (doc.t_<id>), `hts` = its size on this
  // object (1 = as drawn in the tiling's tab; absent = 1).
  htl: (v) => v === '' || isId(v),
  hts: num(0.05, 20),
  // Pattern size when the object is stretched: absent/false = the pattern (hatching or tiling: spacing,
  // line width, tiling size and offset) scales along with the object; true = it keeps its size on the page
  // (like Illustrator's "Transform patterns" turned off). Only read by the editor when scaling: the drawing
  // itself never depends on it, so every export renders the same.
  pfix: bool,
  // Motif of a tiling: the object is drawn in the tiling's tab, and only there (`tl` = the
  // tiling's id; '' or absent = an ordinary object). See wallpaper.js.
  tl: (v) => v === '' || isId(v),
  // Light and shade over a pattern (a tiling or a hatching): the pattern keeps its colors, and a gradient
  // across the whole shape takes them toward white on one side and toward black on the other (only the
  // lightness changes). `hlum` = how strong (0 = off, 1 = all the way to white/black at the ends);
  // `hlk` = 'linear' (from the light side to the dark side) or 'radial' (light in the center, dark at the
  // edge); `hlpts` = its ends, dragged on the drawing, like `gpts` ([] = automatic: linear at angle
  // `hlang`, radial at the middle).
  hlum: num(0, 1),
  // where the pattern (hatching or tiling) starts, moved inside the shape: an offset in px, in the object's own
  // frame (it moves and turns with the object); absent = 0, the pattern starts at the object's corner
  hox: num(-1e7, 1e7),
  hoy: num(-1e7, 1e7),
  hlang: num(-360, 360),
  hlk: (v) => v === 'linear' || v === 'radial',
  hlpts: (v) => Array.isArray(v) && (v.length === 0 || (v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 50))),
  // width of the pattern's lines (px; the dots' radius follows). 0 or absent = automatic,
  // proportional to the spacing (see hatchWidth)
  hw: num(0, 2000),
  hcol: (v) => v === '' || paint(v),
  grad: (v) => GRADS.includes(v),
  fill2: paint,
  gang: num(-360, 360),
  // Gradient ends, dragged on the drawing: [x1, y1, x2, y2] as fractions of the object's box
  // (0 to 1 = from one edge to the other; they may go outside). Linear: start and end. Radial: center
  // and an edge point. [] = automatic (linear at angle `gang`, radial at the middle of the shape).
  gpts: (v) => Array.isArray(v) && (v.length === 0 || (v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 50))),
  z: num(-1e12, 1e12),
  stroke: paint,
  fill: paint,
  sw: num(0.1, 500),
  dash: (v) => v === 'solid' || Object.hasOwn(DASHES, v),
  // Dash spacing of a broken line: `dl` multiplies the visible length of each dash, `dg` that
  // of the gap between them (1 = the line type's design; absent = 1). Dots stay dots.
  dl: num(0.2, 5),
  dg: num(0.2, 5),
  op: num(0.02, 1),
  // Separate opacities (0 to 1; absent = 1): `so` for the stroke, `fa` for the fill background (solid
  // color or gradient) and `pa` for the pattern on top. They multiply `op`, which is the opacity of the whole
  // object (old format: a single number for everything; the panel moves it into all three when changed).
  so: num(0, 1),
  fa: num(0, 1),
  pa: num(0, 1),
  // Deformation lens: a grid of control points that bends the object's drawing (see warp.js).
  // [] or absent = no lens. Only some types take it (WARPABLE); on the others it is ignored.
  wp: isWarp,
  // Lenses over a whole group (or several objects): each member carries its piece of each, placed in its own
  // space, inner first (see warp.js, isGWarp). [] or absent = none. Applied after the object's own lens.
  gw: isGWarp,
  // Mask: this shape clips the other members of its group (at any depth inside it). 'in' = only what falls
  // inside the shape shows (positive mask); 'out' = what falls inside it is hidden (negative, inverted mask).
  // The shape itself is not drawn; `mks` = its stroke shows (only the stroke, never the fill). It clips the
  // drawing as it is seen, after the lenses: a group lens doesn't bend the mask (its own lens does). See masksOf.
  mask: (v) => v === '' || v === 'in' || v === 'out',
  mks: bool,
  // Soft mask: `mf` = Soft edge, the width of the blurred border (px; 0 or absent = sharp); `mg` = Fade, the mask's
  // strength fading along a gradient ('linear' or 'radial'; '' or absent = none), `mgp` its two points as fractions of
  // the mask's box (like `gpts`: full strength at the first, none at the second; [] = automatic). See maskClips.
  mf: num(0, 500),
  mg: (v) => v === '' || v === 'linear' || v === 'radial',
  mgp: (v) => Array.isArray(v) && (v.length === 0 || (v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 50))),
};
// the types the lens bends (a text bends as outlines, see setTextOutliner; an image as a mesh, see imageMesh)
export const WARPABLE = new Set(['rect', 'ellipse', 'path', 'bezier', 'line', 'tex', 'text', 'image']);
export const warped = (o) => hasWarp(o) && WARPABLE.has(o.type) && !isFlat(o.wp); // (a flat lens changes nothing)
// A text's letters as one path (d, in the text's own space), for the lens; null = not ready yet. Set by the
// editor (it reads the font files with opentype.js); exports made in the browser use it too.
let textOutliner = null, outlinerReady = null;
export const setTextOutliner = (fn, ready) => { textOutliner = fn; outlinerReady = ready || null; };
// resolves once every text of the drawing that needs its letters as outlines (bent by a lens, or a mask) can have
// them: exports wait for it, so a drawing exported right after it opens isn't drawn with straight texts
export const textOutlinesReady = (doc) => (outlinerReady ? outlinerReady(doc) : Promise.resolve());
export const bentByLens = (o) => warped(o) || gwarped(o) || surfaced(o);
// a surface lens that moves points (noise, dew; pores only add their hollows on top: see surface.js)
export const surfaced = (o) => hasSurface(o) && WARPABLE.has(o.type) && o.sf[0] !== 2;
// (a mask is never bent by its group's lens: it cuts the bent drawing as drawn, see maskSegs)
export const gwarped = (o) => hasGWarp(o) && WARPABLE.has(o.type) && o.gw.some((e) => !isFlat(gwLens(e.slice(1))));
// where a surface lens's drops and pores may go: inside the shape's outline (a rectangle: its box); null = anywhere in the box
const insideCache = new Map();
function surfInside(o, lb) {
  if (o.type === 'rect') return null;
  const key = JSON.stringify([o.type, o.w, o.h, o.x, o.y, o.nodes, o.parts, o.closed]);
  if (insideCache.has(key)) return insideCache.get(key);
  const polys = o.type === 'ellipse' || (o.type === 'bezier' && o.closed) ? texOutline(o, lb) : null;
  const f = polys ? (x, y) => {
    let inside = false;
    for (const P of polys) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [xi, yi] = P[i], [xj, yj] = P[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  } : null;
  if (insideCache.size > 200) insideCache.clear();
  insideCache.set(key, f);
  return f;
}
// the whole bending of an object (its own lens, then the group's), in its own space; null = none
export function lensOf(o) {
  const own = warped(o), grp = gwarped(o), surf = surfaced(o);
  if (!own && !grp && !surf) return null;
  const lb = localBox(o), b = warpBox(lb);
  // the object's own lens, then the groups' lenses, inner to outer (each one bends what the one before made)
  const maps = [];
  let n = 2;
  if (own) { maps.push(warpMap(o.wp, b)); n = Math.max(n, o.wp[0], o.wp[1]); }
  if (grp) {
    for (const e of o.gw) {
      const piece = e.slice(1);
      if (isFlat(gwLens(piece))) continue;
      maps.push(gwMap(piece, lb));
      n = Math.max(n, piece[5], piece[6]);
    }
  }
  // the surface lens last (noise, dew), over what the other lenses made; it needs the outlines cut much finer
  let per = 0;
  if (surf) { maps.push(surfaceMap(o.sf, lb, surfInside(o, lb))); per = surfaceFine(o.sf, b); }
  const map = maps.length === 1 ? maps[0] : (x, y) => { let p = [x, y]; for (const m of maps) p = m(p[0], p[1]); return p; };
  return { map, b, n: Math.min(4, n) + maps.length - 1, ...(per ? { per } : {}) }; // (more lenses: cut a little finer)
}
// ---- masks: a shape with `mask` set clips the other members of its group (see COMMON). The masks are found by
// group path, through an index of the drawing's masks (rebuilt only when an op touches a mask, see applyOp).
// the shapes that can be a mask (an image can't)
export const MASKABLE = new Set(['rect', 'ellipse', 'path', 'bezier', 'line', 'text', 'tex']);
export const isMask = (o) => !!o && (o.mask === 'in' || o.mask === 'out') && !!o.group && !o.cmp;
let maskGen = 0;
const maskIdx = new WeakMap(); // doc.objects -> { gen, by: group path -> [mask ids] }
function maskIndex(objects) {
  const c = maskIdx.get(objects);
  if (c && c.gen === maskGen) return c.by;
  const by = new Map();
  for (const id in objects) {
    const o = objects[id];
    if (!isMask(o)) continue;
    if (!by.has(o.group)) by.set(o.group, []);
    by.get(o.group).push(id);
  }
  maskIdx.set(objects, { gen: maskGen, by });
  return by;
}
// the masks that clip this object, outer group first ([] = none). A mask is clipped only by the masks of the
// groups outside its own (not by itself or by the other masks of its group).
export function masksOf(doc, o) {
  if (!o || !o.group || !doc?.objects) return [];
  const by = maskIndex(doc.objects);
  if (!by.size) return [];
  const parts = gParts(o.group), out = [], own = isMask(o) ? o.group : null;
  for (let i = 1; i <= parts.length; i++) {
    const key = parts.slice(0, i).join('/');
    if (key === own) break;
    for (const id of by.get(key) || []) {
      const m = doc.objects[id];
      if (m && m.id !== o.id && (m.tl || '') === (o.tl || '')) out.push(m);
    }
  }
  return out;
}
// the mask's outline in drawing coordinates (its rotation and its own lens applied; not its group's lenses), as
// path segments (M, L, C, Z). A text masks with its letters (as outlines, once the fonts are read).
const maskSegCache = new WeakMap(); // mask object -> { sig, segs } (every member of its group asks for it)
export function maskSegs(m) {
  const sig = JSON.stringify(m), c = maskSegCache.get(m);
  if (c && c.sig === sig && (m.type !== 'text' || c.outlined)) return c.segs;
  const segs = maskSegs0(m);
  maskSegCache.set(m, { sig, segs, outlined: m.type !== 'text' || !!(textOutliner && textOutliner(m)) });
  return segs;
}
function maskSegs0(m) {
  // (the lenses it carries are its own and those of groups around its own: a group's lens never reaches its own
  // mask, see openLens in editor/lens.js)
  const flat = { ...m, mask: '', mks: false, fill: '#000000', hatch: 'solid', hcol: '', grad: 'none', hlum: 0 };
  let out = [];
  const put = (segs, M) => {
    for (const g of segs) out.push(g.length < 3 ? g : [g[0], ...g.slice(1).flatMap((v, i, a) => (i % 2 ? [] : [M[0] * v + M[2] * a[i + 1] + M[4], M[1] * v + M[3] * a[i + 1] + M[5]]))]);
  };
  const s = spec(flat);
  const R = parseMatrix(s.transform || '');
  if (m.type === 'text' && !s.els.some((e) => e.textOutline)) {
    const d = textOutliner ? textOutliner(m) : null;
    if (d) put(parsePath(d), R);
    else { const b = localBox(m); put([['M', b.x, b.y], ['L', b.x + b.w, b.y], ['L', b.x + b.w, b.y + b.h], ['L', b.x, b.y + b.h], ['Z']], R); }
    return out;
  }
  for (const e of s.els) {
    if (e.defs || e.under || e.lum || e.lines || e.tree) continue;
    const segs = shapeSegs(e.tag, e.a);
    if (!segs.length) continue;
    put(segs, e.a.transform ? matMul(R, parseMatrix(e.a.transform)) : R);
  }
  // a figure made of open strokes (pen, line): each piece closed, so the mask has an inside
  out = out.flatMap((g, i, a) => (g[0] === 'M' && i > 0 && a[i - 1][0] !== 'Z' ? [['Z'], g] : [g]));
  if (out.length && out[out.length - 1][0] !== 'Z') out.push(['Z']);
  return out;
}
const segsD = (segs) => segs.map((g) => g[0] + g.slice(1).map((v) => +v.toFixed(2)).join(' ')).join('');
// For SVG (the screen and the SVG file): the clip paths of an object's masks, with ids `mk-<id>-<n>`, outer first;
// `inv`: the transform that undoes the object's own (its rotation), since an SVG clip path is read in the space of
// the element it clips. Chained (each clipped by the one before; the screen): { defs: [[tag, attrs, kids]], url };
// nested = true (the SVG file: Inkscape and librsvg ignore a clip-path set on a clipPath, so the file wraps the
// object in one <g clip-path> per mask instead): { defs, urls } (outer first). null: no masks.
export const MASK_FAR = 1e6; // the far edge of an inverted mask (everything outside the shape)
// `raster(m)`: (the screen) the soft edge as a ready gray picture { href, x, y, w, h } (fade and inversion in it), drawn
// once for all the pieces the mask cuts, instead of a blur filter per piece (slow with many pieces); null = the filter
export function maskClips(o, masks, inv = null, nested = false, raster = null) {
  if (!masks.length) return null;
  const defs = [], urls = [];
  let prev = null, prevSoft = null;
  masks.forEach((m, i) => {
    const out = m.mask === 'out', F = MASK_FAR, id = `mk-${o.id}-${i}`;
    if (isSoftMask(m)) {
      // a soft mask (Soft edge, Fade): an SVG <mask>, its shape painted white (or, inverted, black over white),
      // blurred for the soft edge, through a gray gradient for the fade
      const im = raster && m.mf > 0 ? raster(m) : null;
      const kids = im ? softMaskPicture(m, im) : softMaskTree(m, id);
      // (a positive mask shows nothing outside its picture: the region kept to it, much less for the browser to paint)
      // Otherwise the object's own reach (a square about its middle as wide as its box's diagonal, which holds it however
      // it is turned): Safari draws a huge mask region coarsely, in blocks
      let R = { x: -F, y: -F, width: 2 * F, height: 2 * F };
      if (im && m.mask !== 'out' && !inv) R = { x: +im.x.toFixed(2), y: +im.y.toFixed(2), width: +im.w.toFixed(2), height: +im.h.toFixed(2) };
      else if (!nested) {
        const b = aabb(o), r = Math.hypot(b.w, b.h) / 2 + (o.sw || 0) + 8, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        if (Number.isFinite(r) && r > 4) R = { x: +(cx - r).toFixed(2), y: +(cy - r).toFixed(2), width: +(2 * r).toFixed(2), height: +(2 * r).toFixed(2) };
      }
      defs.push(['mask', { id, maskUnits: 'userSpaceOnUse', ...R }, [['g', { ...(inv ? { transform: inv } : {}), ...(prevSoft && !nested ? { mask: `url(#${prevSoft})` } : {}) }, kids]]]);
      prevSoft = id;
      urls.push({ a: 'mask', url: `url(#${id})` });
      return;
    }
    const d = (out ? `M${-F} ${-F}H${F}V${F}H${-F}Z` : '') + segsD(maskSegs(m));
    defs.push(['clipPath', { id, clipPathUnits: 'userSpaceOnUse', ...(prev && !nested ? { 'clip-path': `url(#${prev})` } : {}) }, [['path', { d: d || 'M0 0Z', 'clip-rule': out ? 'evenodd' : 'nonzero', ...(inv ? { transform: inv } : {}) }, []]]]);
    prev = id;
    urls.push({ a: 'clip-path', url: `url(#${id})` });
  });
  return nested ? { defs, urls } : { defs, url: prev ? `url(#${prev})` : null, murl: prevSoft ? `url(#${prevSoft})` : null };
}

// ---- soft masks: `mf` = Soft edge (the width of the blurred border, in px of the drawing; 0 = sharp), `mg` = Fade
// (a gradient of the mask's strength, 'linear' or 'radial', `mgp` its two points as fractions of the mask's box, like
// a fill gradient's `gpts`: full at the first, none at the second)
export const isSoftMask = (m) => isMask(m) && (m.mf > 0 || m.mg === 'linear' || m.mg === 'radial');
// the fade's points: those set, or across the box (linear, left to right) / from the middle to the edge (radial)
export const fadePts = (m) => (m.mgp?.length === 4 ? m.mgp : m.mg === 'radial' ? [0.5, 0.5, 1, 0.5] : [0, 0.5, 1, 0.5]);
// The fade in drawing coordinates: the matrix that takes the unit gradient (linear: from (0, 0) to (1, 0); radial: the
// circle of radius 1 about (0, 0)) where it goes, turned with the mask. null: no fade.
export function maskFade(m) {
  if (m.mg !== 'linear' && m.mg !== 'radial') return null;
  // (the box the fill gradient uses: the same handles move it, see gradFrame in selection.js)
  const b = gradBox(m), [u1, v1, u2, v2] = fadePts(m), r = ((m.rot || 0) * Math.PI) / 180, c = boxCenter(localBox(m));
  const R = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), c.x - Math.cos(r) * c.x + Math.sin(r) * c.y, c.y - Math.sin(r) * c.x - Math.cos(r) * c.y];
  const x1 = b.x + u1 * b.w, y1 = b.y + v1 * b.h, x2 = b.x + u2 * b.w, y2 = b.y + v2 * b.h;
  let L;
  if (m.mg === 'radial') {
    const rr = Math.max(Math.hypot(u2 - u1, v2 - v1), 0.005);
    L = [rr * b.w, 0, 0, rr * b.h, x1, y1];
  } else {
    const dx = x2 - x1 || 0.5, dy = y2 - y1;
    L = [dx, dy, -dy, dx, x1, y1];
  }
  return { kind: m.mg, m: mulM(R, L) };
}
const mulM = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
// the <mask>'s content from a ready picture (see maskClips' raster): for an inverted mask, white around the picture
function softMaskPicture(m, im) {
  const F = MASK_FAR, kids = [];
  if (m.mask === 'out') kids.push(['rect', { x: -F, y: -F, width: 2 * F, height: 2 * F, fill: '#ffffff' }, []]);
  kids.push(['image', { href: im.href, x: +im.x.toFixed(2), y: +im.y.toFixed(2), width: +im.w.toFixed(2), height: +im.h.toFixed(2), preserveAspectRatio: 'none' }, []]);
  return kids;
}
// the <mask>'s content (in drawing coordinates): see maskClips
function softMaskTree(m, id) {
  const out = m.mask === 'out', F = MASK_FAR, segs = maskSegs(m), d = segsD(segs) || 'M0 0Z', fade = maskFade(m), kids = [];
  const on = out ? '#000000' : '#ffffff', off = out ? '#ffffff' : '#000000';
  if (out) kids.push(['rect', { x: -F, y: -F, width: 2 * F, height: 2 * F, fill: '#ffffff' }, []]);
  let fill = on;
  const defs = [];
  if (fade) {
    const gid = `${id}-f`, gt = `matrix(${fade.m.map((v) => +v.toFixed(5)).join(' ')})`;
    const stops = [['stop', { offset: 0, 'stop-color': on }, []], ['stop', { offset: 1, 'stop-color': off }, []]];
    defs.push(fade.kind === 'radial'
      ? ['radialGradient', { id: gid, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: 1, gradientTransform: gt }, stops]
      : ['linearGradient', { id: gid, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2: 1, y2: 0, gradientTransform: gt }, stops]);
    fill = `url(#${gid})`;
  }
  const a = { d, fill };
  if (m.mf > 0) {
    // the blur's reach: the shape's box and three times the blur around it (a filter's region, kept small)
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const g of segs) for (let i = 1; i + 1 < g.length; i += 2) { x1 = Math.min(x1, g[i]); x2 = Math.max(x2, g[i]); y1 = Math.min(y1, g[i + 1]); y2 = Math.max(y2, g[i + 1]); }
    const sd = m.mf / 2, e = 3 * sd + 2;
    if (Number.isFinite(x1)) {
      defs.push(['filter', { id: `${id}-b`, filterUnits: 'userSpaceOnUse', x: +(x1 - e).toFixed(2), y: +(y1 - e).toFixed(2), width: +(x2 - x1 + 2 * e).toFixed(2), height: +(y2 - y1 + 2 * e).toFixed(2) }, [['feGaussianBlur', { stdDeviation: +sd.toFixed(3) }, []]]]);
      a.filter = `url(#${id}-b)`;
    }
  }
  if (defs.length) kids.unshift(['defs', {}, defs]);
  kids.push(['path', a, []]);
  return kids;
}
// the inverse of spec's transform (a rotation about a point), for maskClips
export const undoRotate = (t) => { const m = /rotate\(([-\d.e]+) ([-\d.e]+) ([-\d.e]+)\)/.exec(t || ''); return m ? `rotate(${-m[1]} ${m[2]} ${m[3]})` : null; };

// ---- an image under a lens: no format can bend pixels, so the image is cut into a mesh of small triangles,
// each one painted as the whole image taken by the affine map that carries that triangle where the lens puts
// it, and clipped to it (fine enough that the straight pieces read as a smooth bend). In the object's own space
// (before its rotation): [{ tri: [[x, y] × 3] bent, a hair larger so that neighbors overlap (no seams in the
// viewers), m: [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y + f) }]; null: not bent.
const meshCache = new Map();
export function imageMesh(o) {
  if (o.type !== 'image') return null;
  const lens = lensOf(o);
  if (!lens) return null;
  const key = JSON.stringify([o.x, o.y, o.w, o.h, o.wp, o.gw]);
  if (meshCache.has(key)) return meshCache.get(key);
  const N = 4 * lens.n + 4, P = [];
  for (let j = 0; j <= N; j++) {
    const row = [];
    for (let i = 0; i <= N; i++) { const x = o.x + (i / N) * o.w, y = o.y + (j / N) * o.h; row.push({ s: [x, y], d: lens.map(x, y) }); }
    P.push(row);
  }
  const out = [], GROW = 0.6; // px each side
  const tri = (A, B, C) => {
    const sx1 = B.s[0] - A.s[0], sy1 = B.s[1] - A.s[1], sx2 = C.s[0] - A.s[0], sy2 = C.s[1] - A.s[1], det = sx1 * sy2 - sx2 * sy1;
    if (!det) return;
    const dx1 = B.d[0] - A.d[0], dy1 = B.d[1] - A.d[1], dx2 = C.d[0] - A.d[0], dy2 = C.d[1] - A.d[1];
    // D = M S: M = D S^-1
    const a = (dx1 * sy2 - dx2 * sy1) / det, c = (dx2 * sx1 - dx1 * sx2) / det, b = (dy1 * sy2 - dy2 * sy1) / det, d = (dy2 * sx1 - dy1 * sx2) / det;
    const m = [a, b, c, d, A.d[0] - a * A.s[0] - c * A.s[1], A.d[1] - b * A.s[0] - d * A.s[1]];
    const cx = (A.d[0] + B.d[0] + C.d[0]) / 3, cy = (A.d[1] + B.d[1] + C.d[1]) / 3;
    const grow = (q) => { const L = Math.hypot(q[0] - cx, q[1] - cy) || 1; return [q[0] + ((q[0] - cx) / L) * GROW * 2, q[1] + ((q[1] - cy) / L) * GROW * 2]; };
    out.push({ tri: [grow(A.d), grow(B.d), grow(C.d)], m });
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { tri(P[j][i], P[j][i + 1], P[j + 1][i + 1]); tri(P[j][i], P[j + 1][i + 1], P[j + 1][i]); }
  if (meshCache.size > 200) meshCache.clear();
  meshCache.set(key, out);
  return out;
}
// the SVG of a bent image (screen and SVG file): the image in defs, used once per triangle
const meshTrees = new WeakMap(); // (the same mesh and image: the same tree, so the screen doesn't rebuild it)
function meshTree(o, mesh, href) {
  const had = meshTrees.get(mesh);
  if (had && had.href === href && had.id === o.id && had.flip === !!o.flip) return had.tree;
  const tree = meshTree0(o, mesh, href);
  meshTrees.set(mesh, { href, id: o.id, flip: !!o.flip, tree });
  return tree;
}
function meshTree0(o, mesh, href) {
  const id = `wi-${o.id}`, f = (v) => +v.toFixed(4), x = r2(o.x), y = r2(o.y), w = r2(o.w), h = r2(o.h);
  const tree = [['defs', {}, [['image', { id, x, y, width: w, height: h, href, preserveAspectRatio: 'none', transform: o.flip ? `matrix(-1 0 0 1 ${r2(2 * o.x + o.w)} 0)` : null }, []],
    ...mesh.map((t, k) => ['clipPath', { id: `${id}-${k}`, clipPathUnits: 'userSpaceOnUse' }, [['polygon', { points: t.tri.map((q) => `${r2(q[0])},${r2(q[1])}`).join(' ') }, []]]])]]];
  mesh.forEach((t, k) => tree.push(['g', { 'clip-path': `url(#${id}-${k})` }, [['use', { href: `#${id}`, transform: `matrix(${t.m.map(f).join(' ')})` }, []]]]));
  return tree;
}

// ---- the lens of a shape that becomes other shapes (Pattern to shapes, Tiling to shapes, Text to shapes): what it showed was bent, so
// the new shapes must bend the same way. Each one gets the shape's lenses as pieces of lenses
// over several objects (`gw`, see warp.js): its own lens first (a new key), then its groups' lenses (their
// keys kept, so editing that lens still bends them all). The shape and its outline copy carry the same lenses
// as `gw` instead of `wp`: the whole new group shares one lens, which the Lens button edits as one.
// null: the shape has no lens. put(q): the `gw` for a new shape q (after its own, if it has any); self: the patch
// for the shape itself (and its outline copy).
export function lensCarry(o) {
  if (!WARPABLE.has(o.type)) return null;
  const info = (q) => { const b = localBox(q); return { box: b, c: boxCenter(b), rot: q.type === 'line' ? 0 : q.rot || 0 }; };
  const I = info(o), frames = [];
  if (hasWarp(o)) { const b = warpBox(I.box); frames.push({ key: newLensKey(), F: { c: I.c, w: b.w, h: b.h, rot: I.rot }, wp: o.wp }); }
  for (const e of hasGWarp(o) ? o.gw : []) frames.push({ key: e[0], F: gwWorld(e.slice(1), I), wp: gwLens(e.slice(1)) });
  if (!frames.length) return null;
  const pieces = (q) => frames.map((f) => [f.key, ...makeGWarp(f.F, info(q), f.wp)]);
  return {
    put: (q) => (WARPABLE.has(q.type) ? [...(hasGWarp(q) ? q.gw : []), ...pieces(q)].slice(-MAX_LENSES) : q.gw || []),
    self: { wp: [], gw: pieces(o) },
  };
}

const BOX = { x: num(), y: num(), w: num(0), h: num(0), rot: num(-360, 360) };
// connector end: '' (loose), [id] (floating) or [id, u, v] (fixed point, as fractions of the box)
// or [id, u, v, dx, dy]: the border point (u, v) plus the distance (dx, dy) to the end, in the object's frame
const isHold = (v) => v === '' || (Array.isArray(v) && [1, 3, 5].includes(v.length) && isId(v[0]) && v.slice(1).every((n, i) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= (i < 2 ? 50 : 1e6)));
const PROPS = {
  // rr: radius of the rounded corners (0 = sharp corners). Limited to half the width/height.
  rect: { ...COMMON, ...BOX, rr: num(0, 1e5) },
  ellipse: { ...COMMON, ...BOX },
  // nib: the pen tip (see NIBS); nang: the fountain pen's nib angle (degrees); pw: pressure at each point (0 to 100)
  path: { ...COMMON, ...BOX, pts: (v) => isPts(v), nib: (v) => NIBS.includes(v), nang: num(-360, 360), pw: (v) => Array.isArray(v) && v.length <= 20000 && v.every((n) => Number.isInteger(n) && n >= 0 && n <= 100) },
  // Bézier curve: `nodes` has 6 numbers per node — anchor (x, y), incoming handle, outgoing
  // handle — all as points. As with the pen stroke, moving/stretching only changes the box.
  bezier: {
    ...COMMON, ...BOX,
    nodes: (v) => isPts(v, 12000) && v.length >= 12 && v.length % 6 === 0,
    closed: bool,
    // Several outlines in a single curve (the result of uniting, subtracting or intersecting shapes, which may
    // have holes and loose pieces): how many nodes each outline takes, in order. Without `parts` = a
    // single outline. A hole is an outline that runs opposite to the outer one.
    parts: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 2000 && v.every((n) => Number.isInteger(n) && n >= 1),
    live: bool,
    // Regular polygon: number of sides (0 = ordinary curve). The nodes are the corners; changing the number
    // of sides rebuilds the nodes. "Convert to shape" sets 0, and then the points are edited as in any curve.
    sides: (v) => Number.isInteger(v) && (v === 0 || (v >= 3 && v <= 100)),
    // Star: with `sides` = number of points, `star` = inner radius ÷ outer radius (0 = polygon).
    // The nodes alternate point and notch, starting with a point.
    star: (v) => v === 0 || (typeof v === 'number' && v >= 0.05 && v <= 0.99),
  },
  // Line / arrow. h1 and h2: head at the start and at the end. bend: curvature (arc sagitta ÷ chord;
  // 0 = straight, above 0.5 the arc goes past a half turn). thick: body width of a thick
  // arrow (0 = thin arrow, stroke only). `arrow` is the old format: open head at the end.
  line: {
    ...COMMON, x1: num(), y1: num(), x2: num(), y2: num(), arrow: bool,
    h1: (v) => HEADS.includes(v), h2: (v) => HEADS.includes(v), bend: num(-5, 5), thick: num(0, 300), hs: num(0.2, 5),
    // connector: what the start (c1) and the end (c2) are attached to ('' = loose; see connect.js)
    c1: isHold, c2: isHold,
  },
  // font: family ('sans' = Helvetica, the default; 'serif' = Times; 'mono' = Courier), bold and
  // italic: the 12 fonts every PDF/PostScript already has, so the exports don't embed a font
  text: {
    ...COMMON, x: num(), y: num(), rot: num(-360, 360), size: num(1, 5000),
    text: (v) => typeof v === 'string' && v.length <= 5000,
    font: (v) => Object.hasOwn(FONTS, v), bold: bool, italic: bool,
    // letter outline, as a fraction of the letter size (grows along when the text gets bigger);
    // 0 or absent = no outline. See textPaint.
    ow: num(0, 0.5),
    // alignment of the lines inside the text box: 'l' left (absent), 'c' center, 'r' right
    al: (v) => TEXT_ALIGN.includes(v),
    // wrap width (px): lines break at spaces so none is wider than this; 0 or absent = no wrapping
    // (only the typed line breaks). See textLayout.
    tw: num(0, 1e5),
    // formulas inside the text ($...$): each one's code and drawing (MathJax, as in a Formula, but
    // inline). An array (even empty) = the text reads $...$ as formulas and \$ as a dollar sign;
    // absent or 0 = an ordinary text, where $ is just a letter (texts from before formulas).
    tm: (v) => v === 0 || (Array.isArray(v) && v.length <= 64 && v.every((e) => e && typeof e === 'object' && Object.keys(e).length === 2 && typeof e.s === 'string' && e.s.length >= 1 && e.s.length <= 4000 && isFormula(e.mj))),
  },
  tex: {
    ...COMMON, x: num(), y: num(), rot: num(-360, 360), size: num(1, 5000),
    tex: (v) => typeof v === 'string' && v.length >= 1 && v.length <= 4000, // the LaTeX code
    mj: isFormula, // the formula's drawing
    ow: num(0, 0.5), // outline, as in text
  },
  // Image (PNG, JPG or the 1st page of a PDF, already in pixels): `img` = image id in doc.images
  // (the content is there only once, even with several copies in the drawing). The box is a
  // rectangle's; `flip` = mirrored horizontally (in its own frame). Frame: the stroke
  // (stroke/sw/dash, 'none' = no frame), with its own opacity `fo` (0 to 1, absent = 1).
  image: { ...COMMON, ...BOX, img: isId, flip: bool, fo: num(0, 1) },
};
const REQUIRED = {
  rect: ['x', 'y', 'w', 'h'],
  ellipse: ['x', 'y', 'w', 'h'],
  path: ['x', 'y', 'w', 'h', 'pts'],
  bezier: ['x', 'y', 'w', 'h', 'nodes'],
  line: ['x1', 'y1', 'x2', 'y2'],
  text: ['x', 'y', 'size', 'text'],
  tex: ['x', 'y', 'size', 'tex', 'mj'],
  image: ['x', 'y', 'w', 'h', 'img'],
};
const DEFAULTS = { stroke: '#1e1e1e', fill: 'none', sw: 4, dash: 'solid', op: 1, z: 0 };

// geometry properties of each type (used for move/resize/undo)
export const GEO = {
  rect: ['x', 'y', 'w', 'h', 'rot'],
  ellipse: ['x', 'y', 'w', 'h', 'rot'],
  path: ['x', 'y', 'w', 'h', 'rot'],
  bezier: ['x', 'y', 'w', 'h', 'rot'],
  line: ['x1', 'y1', 'x2', 'y2', 'c1', 'c2'],
  text: ['x', 'y', 'size', 'rot', 'tw'],
  tex: ['x', 'y', 'size', 'rot'],
  image: ['x', 'y', 'w', 'h', 'rot'],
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

// Properties of the whole drawing (op 'dset'). bg = background color: '#rrggbb' or 'none'
// (transparent). Without bg it is a drawing from before the option: white paper on screen, nothing behind
// in SVG/PDF/EPS/TikZ and white in PNG/JPG.
// '' in an op removes the property (back to the previous default: used for undo).
const isBg = (v) => v === 'none' || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
const DOC_PROPS = { bg: (v) => v === '' || isBg(v) };
// Tilings: doc['t_' + id] = { g: wallpaper group, a: cell size (px), r: ratio b/a, ang: angle between a and b,
// name?: what the person called it } (see wallpaper.js; '' removes it)
export const isTileKey = (k) => /^t_[A-Za-z0-9_-]{1,40}$/.test(k);
const isTileDef = (v) => v === '' || (v && typeof v === 'object' && !Array.isArray(v) && isGroupId(v.g)
  && Object.keys(v).every((k) => ['g', 'a', 'r', 'ang', 'name', 'free'].includes(k))
  && (v.free === undefined || typeof v.free === 'boolean')
  && num(1, 5000)(v.a) && (v.r === undefined || num(0.05, 20)(v.r)) && (v.ang === undefined || num(1, 179)(v.ang))
  && (v.name === undefined || (typeof v.name === 'string' && v.name.length <= 60)));
export const tileDefs = (doc) => Object.keys(doc || {}).filter((k) => isTileKey(k) && doc[k]).map((k) => ({ id: k.slice(2), ...doc[k] }));
export const docBg = (doc) => (doc && isBg(doc.bg) ? doc.bg : '');

// ---- buttons that travel with the drawing (the "kit"): the style buttons and object buttons someone
// made go into the document, so a saved file (library, .zibzo, GitHub, Dropbox) brings them back when
// opened. doc['sb_' + hash] = style button { s, a } (see style-buttons.js); doc['ob_' + hash] = object
// button { objs, th } (see object-buttons.js). The hash comes from the content (kitKey), so the same button
// has the same key in any browser or drawing: opening or merging never makes copies.
// doc['tb_' + hash] = tiling button { id } (see tile-buttons.js): only a reference to the drawing's own
// tiling doc['t_' + id], never a copy of it; its key comes from the tiling id alone.
export const isKitKey = (k) => /^(?:sb|ob|tb)_[a-z0-9]{1,40}$/.test(k);
export const MAX_KIT = 400; // entries in one drawing
export const MAX_KIT_CHARS = 1e6; // one entry (an object button with many objects stays out)
const plainJSON = (v, depth = 0) => depth < 40 && (v === null || typeof v === 'string' || typeof v === 'boolean'
  || (typeof v === 'number' && Number.isFinite(v))
  || (Array.isArray(v) ? v.every((x) => plainJSON(x, depth + 1))
    : typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every((x) => plainJSON(x, depth + 1))));
const TH_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
// checks a kit entry (key 'sb_…' / 'ob_…' or just the prefix 'sb' / 'ob'); returns the clean value or null
export function cleanKit(k, v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  let out;
  if (k.startsWith('sb')) {
    if (!v.s || typeof v.s !== 'object' || Array.isArray(v.s) || !Array.isArray(v.a) || v.a.length > 30) return null;
    if (!v.a.every((x) => typeof x === 'string' && x.length <= 20)) return null;
    let s;
    try { s = JSON.parse(JSON.stringify(v.s)); } catch { return null; }
    if (!plainJSON(s)) return null;
    out = { s, a: [...v.a] };
  } else if (k.startsWith('ob')) {
    if (!Array.isArray(v.objs) || !v.objs.length || v.objs.length > MAX_OBJECTS) return null;
    const objs = v.objs.map(cleanObject).filter(Boolean);
    if (!objs.length) return null;
    out = { objs, th: typeof v.th === 'string' && v.th.length < 400000 && TH_RE.test(v.th) ? v.th : '' };
    // the tilings the objects use, carried with them: { id, def, motif }
    if (v.tiles !== undefined) {
      if (!Array.isArray(v.tiles) || v.tiles.length > 20) return null;
      const tiles = [];
      for (const t of v.tiles) {
        if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !isTileKey('t_' + t.id) || !t.def || !isTileDef(t.def) || !Array.isArray(t.motif) || t.motif.length > MAX_OBJECTS) return null;
        tiles.push({ id: t.id, def: { ...t.def }, motif: t.motif.map(cleanObject).filter(Boolean) });
      }
      if (tiles.length) out.tiles = tiles;
    }
  } else if (k.startsWith('tb')) {
    if (typeof v.id !== 'string' || !isTileKey('t_' + v.id)) return null;
    out = { id: v.id };
  } else return null;
  return JSON.stringify(out).length <= MAX_KIT_CHARS ? out : null;
}
// JSON with the keys in order (same content, same text)
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
    : JSON.stringify(v));
// the key of a kit entry: kitKey('sb', { s, a }) -> 'sb_…' (null if invalid). The thumbnail doesn't count
// (each browser draws it a little differently), the button's own id isn't part of it.
export function kitKey(kind, v) {
  const c = cleanKit(kind, v);
  if (!c) return null;
  return kind + '_' + textHash(canon(kind === 'sb' ? { s: c.s, a: c.a } : kind === 'tb' ? { id: c.id } : c.tiles ? { objs: c.objs, tiles: c.tiles } : { objs: c.objs }));
}
export const kitEntries = (doc) => Object.keys(doc || {}).filter((k) => isKitKey(k) && doc[k]);

function cleanDocPatch(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  let n = 0;
  for (const k in p) {
    if (isKitKey(k)) {
      const v = p[k] === '' ? '' : cleanKit(k, p[k]);
      if (v === null) return null;
      out[k] = v;
      n++;
      continue;
    }
    if (isTileKey(k) ? !isTileDef(p[k]) : !Object.hasOwn(DOC_PROPS, k) || !DOC_PROPS[k](p[k])) return null;
    out[k] = p[k];
    n++;
  }
  return n ? out : null;
}

// Checks a document read from disk (or received); returns a valid document.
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
  // the tilings (settings; their motifs are among the objects)
  let nt = 0;
  for (const k in raw) if (isTileKey(k) && raw[k] && isTileDef(raw[k]) && nt++ < 500) doc[k] = { ...raw[k] };
  // the buttons that travel with the drawing
  let nk = 0;
  for (const k in raw) {
    if (!isKitKey(k) || !raw[k] || nk >= MAX_KIT) continue;
    const v = cleanKit(k, raw[k]);
    if (v) { doc[k] = v; nk++; }
  }
  if (raw.objects && typeof raw.objects === 'object') {
    let n = 0;
    for (const id in raw.objects) {
      const o = cleanObject(raw.objects[id]);
      if (o && o.id === id && seen.has(o.layer) && n < MAX_OBJECTS) { doc.objects[id] = o; n++; }
    }
  }
  // only the images some object uses (the others belonged to objects already deleted)
  if (raw.images && typeof raw.images === 'object') {
    const used = new Set([...Object.values(doc.objects), ...kitEntries(doc).flatMap((k) => doc[k].objs || [])].filter((o) => o.type === 'image').map((o) => o.img));
    let total = 0;
    for (const id of used) {
      const im = Object.hasOwn(raw.images, id) && isId(id) ? cleanImage(raw.images[id]) : null;
      if (!im || total + im.d.length > MAX_IMAGES_CHARS) continue;
      (doc.images ||= {})[id] = im;
      total += im.d.length;
    }
  }
  return doc;
}

// ---- drawing images: doc.images = { id: { d, w, h } }
// d = PNG or JPEG data URL (base64); w, h = pixels. The id comes from the content (imageId), so the
// same image pasted twice is stored only once, and the same id means the same image
// in any drawing. An image goes in with the op { k: 'img', id, im }, before the object that uses it;
// when opening/saving (cleanDoc), those no object uses anymore are left out.
export const MAX_IMAGE_CHARS = 6e6; // ~4.5 MB per image (fits in a message to the server)
export const MAX_IMAGES_CHARS = 60e6; // all the images of a drawing
const IMG_RE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export function cleanImage(im) {
  if (!im || typeof im !== 'object') return null;
  const { d, w, h } = im;
  if (typeof d !== 'string' || d.length > MAX_IMAGE_CHARS || !IMG_RE.test(d)) return null;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 20000 || h > 20000) return null;
  return { d, w, h };
}
// id from the content: two 53-bit hashes (cyrb53) of the text, in base 36
export function imageId(d) { return 'im' + textHash(d); }
export function textHash(d) {
  const hash = (seed) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < d.length; i++) {
      const c = d.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };
  return hash(1) + hash(7);
}
const imagesChars = (doc) => Object.values(doc.images || {}).reduce((a, im) => a + im.d.length, 0);
// an object's image (or null) and whoever looks it up to draw: id -> { href, w, h }
export const imageOf = (doc, id) => (doc && doc.images && Object.hasOwn(doc.images, id) ? doc.images[id] : null);
export const imageLookup = (doc) => (id) => { const im = imageOf(doc, id); return im ? { href: im.d, w: im.w, h: im.h } : null; };

export const layerIndex = (doc, id) => doc.layers.findIndex((l) => l.id === id);

// Applies an op. Returns:
//   'ok'   aplicada
//   'gone' target no longer exists (harmless race: someone deleted it first)
//   'bad'  invalid
// How many objects a document has, kept by applyOp: counting them at every add made adding thousands
// of objects take quadratic time. Counted again when unknown (another objects table) or at the limit.
const objCount = new WeakMap();
const countObjects = (doc, exact = false) => {
  let n = exact ? undefined : objCount.get(doc.objects);
  if (n === undefined) { n = Object.keys(doc.objects).length; objCount.set(doc.objects, n); }
  return n;
};
export function applyOp(doc, op) {
  if (!op || typeof op !== 'object') return 'bad';
  switch (op.k) {
    case 'add': {
      const o = cleanObject(op.o);
      if (!o || layerIndex(doc, o.layer) < 0) return 'bad';
      if (!doc.objects[o.id]) {
        const n = countObjects(doc);
        if (n >= MAX_OBJECTS && countObjects(doc, true) >= MAX_OBJECTS) return 'bad';
        objCount.set(doc.objects, objCount.get(doc.objects) + 1);
      }
      if (o.mask || doc.objects[o.id]?.mask) maskGen++;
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
      if (o.mask || p.mask) maskGen++; // (the index of masks is rebuilt: see masksOf)
      Object.assign(o, p);
      return 'ok';
    }
    case 'del': {
      if (!isId(op.id)) return 'bad';
      if (!doc.objects[op.id]) return 'gone';
      if (doc.objects[op.id].mask) maskGen++;
      delete doc.objects[op.id];
      if (objCount.has(doc.objects)) objCount.set(doc.objects, objCount.get(doc.objects) - 1);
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
      objCount.delete(doc.objects);
      maskGen++;
      return 'ok';
    }
    case 'img': {
      // new image (the object that uses it comes after); one that already exists stays as is
      if (!isId(op.id)) return 'bad';
      if (doc.images && Object.hasOwn(doc.images, op.id)) return 'gone';
      const im = cleanImage(op.im);
      if (!im || imagesChars(doc) + im.d.length > MAX_IMAGES_CHARS) return 'bad';
      (doc.images ||= {})[op.id] = im;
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
// box of a stroke's original points (cached: the points never change in place)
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

// ---- Bézier curves

// the curve's segments: each one is [p0x,p0y, c1x,c1y, c2x,c2y, p1x,p1y]
// The outlines of a curve: [{ s: first node, c: how many nodes }]. A `parts` that doesn't add up
// with the nodes is ignored (becomes a single outline). Closed, each outline is a ring (holes, letters);
// open, each is a separate line (the pieces of a cut outline, as Tiling to shapes makes them).
export function bezierRings(count, parts) {
  if (Array.isArray(parts) && parts.length > 1 && parts.reduce((a, b) => a + b, 0) === count) {
    let s = 0;
    return parts.map((c) => { const r = { s, c }; s += c; return r; });
  }
  return [{ s: 0, c: count }];
}

// the curve's segments (cubics), with the nodes each one leaves from and arrives at
export function bezierSegRefs(count, closed, parts) {
  const rings = bezierRings(count, parts), shut = !!closed, out = [];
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
// tight box of the curve (by the extreme points of each segment, not by the handles)
export function bezBox(nodes, closed, parts) {
  const hit = bezCache.get(nodes);
  if (hit && hit.closed === !!closed && hit.parts === parts) return hit.box;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const see = (x, y) => { if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; };
  for (let i = 0; i < nodes.length; i += 6) see(nodes[i], nodes[i + 1]);
  for (const s of bezierSegments(nodes, closed, parts)) {
    for (const k of [0, 1]) { // x axis, then y: where the derivative is zero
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

// nodes at the object's current position/size (without the rotation, which goes on the <g>)
export function bezierNodes(o) {
  const b = bezBox(o.nodes, o.closed, o.parts);
  const sx = b.w > 0 ? o.w / b.w : 1, sy = b.h > 0 ? o.h / b.h : 1;
  return o.nodes.map((v, i) => (i % 2 ? o.y + (v - b.y) * sy : o.x + (v - b.x) * sx));
}

export function bezierPath(n, closed, parts) {
  const rings = bezierRings(n.length / 6, parts), shut = !!closed;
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

// ---- lines and arrows

// ends [start, end], accepting the old format (arrow: true = open head at the end)
export const lineHeads = (o) => [o.h1 ?? 'none', o.h2 ?? (o.arrow ? 'open' : 'none')];

// The center line: a segment, or a circular arc through both ends.
// Returns the length, `at(d)` = point at a distance d from the start, and the arc's apex.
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
  const dir = pos(aA - a1) < pos(a2 - a1) ? 1 : -1; // direction going from start to end through the apex
  const theta = dir === 1 ? pos(a2 - a1) : pos(a1 - a2);
  return {
    len: theta * r, arc: { cx, cy, r, dir }, n: { x: nx, y: ny }, apex: { x: mx + nx * s, y: my + ny * s },
    at: (d) => { const a = a1 + (dir * d) / r; return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), a }; },
  };
}

// stretch of the center line between distances d0 and d1, as <path> commands
function curveTo(cv, d0, d1, k = 0, w = 0) {
  const p = offsetPoint(cv, d1, k, w);
  if (!cv.arc) return `L${r2(p.x)} ${r2(p.y)}`;
  const R = Math.max(0.01, cv.arc.r + (k * w) / 2);
  const large = Math.abs(d1 - d0) / cv.arc.r > Math.PI ? 1 : 0, sweep = (d1 > d0) === (cv.arc.dir === 1) ? 1 : 0;
  return `A${r2(R)} ${r2(R)} 0 ${large} ${sweep} ${r2(p.x)} ${r2(p.y)}`;
}

// point offset to one side of the center line (k = +1 or -1; on the arc, +1 is the outside)
function offsetPoint(cv, d, k = 0, w = 0) {
  const p = cv.at(d);
  if (!k) return p;
  if (!cv.arc) return { x: p.x + (cv.n.x * k * w) / 2, y: p.y + (cv.n.y * k * w) / 2 };
  const R = Math.max(0.01, cv.arc.r + (k * w) / 2);
  return { x: cv.arc.cx + R * Math.cos(p.a), y: cv.arc.cy + R * Math.sin(p.a) };
}

const pt = (p) => `${r2(p.x)} ${r2(p.y)}`;

// thin arrow: the stroke and, at each requested end, the head's drawing
function thinLine(o, cv, paintA) {
  const [h1, h2] = lineHeads(o), len = cv.len;
  // head size: proportional to the stroke width, times the arrow's adjustment (hs; 1 = normal)
  const L = Math.min(Math.max(12, o.sw * 4) * (o.hs ?? 1), len * (h1 !== 'none' && h2 !== 'none' ? 0.45 : 0.9));
  const pull = (h) => (h === 'tri' ? L * 0.85 : h === 'diamond' ? L * 0.95 : 0); // filled head: the stroke stops before the tip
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

// thick arrow: a closed outline (body of width `thick` + triangular heads),
// which takes stroke and fill like any shape
function thickArrow(o, cv, paintA) {
  const [h1, h2] = lineHeads(o), has1 = h1 !== 'none', has2 = h2 !== 'none';
  const len = cv.len;
  // the body can't be wider than the arrow can take (short arrow, or a very tight arc)
  const w = Math.min(o.thick, len / 2.5, cv.arc ? cv.arc.r * 1.2 : Infinity);
  // head proportional to the body, times the arrow's adjustment (hs): length, and how far the wings go past the body
  const hs = o.hs ?? 1;
  const HL = Math.min(Math.max(w * 1.6, 12) * hs, len * (has1 && has2 ? 0.45 : 0.85)), HW = w * (0.5 + 0.75 * hs);
  const dS = has1 ? HL : 0, dE = has2 ? len - HL : len;
  // the two "wings" and the tip of a head; first the wing on side `k`
  const head = (tipD, baseD, k) => {
    const tip = cv.at(tipD), B = cv.at(baseD), side = offsetPoint(cv, baseD, 1, w);
    const d = Math.hypot(tip.x - B.x, tip.y - B.y) || 1;
    let nx = -(tip.y - B.y) / d, ny = (tip.x - B.x) / d;
    if (nx * (side.x - B.x) + ny * (side.y - B.y) < 0) { nx = -nx; ny = -ny; } // n points to side +1
    return `L${pt({ x: B.x + nx * HW * k, y: B.y + ny * HW * k })}L${pt(tip)}L${pt({ x: B.x - nx * HW * k, y: B.y - ny * HW * k })}`;
  };
  let d = `M${pt(offsetPoint(cv, dS, 1, w))}${curveTo(cv, dS, dE, 1, w)}`;
  if (has2) d += head(len, dE, 1);
  d += `L${pt(offsetPoint(cv, dE, -1, w))}${curveTo(cv, dE, dS, -1, w)}`;
  if (has1) d += head(0, dS, -1);
  return [{ tag: 'path', a: { d: d + 'Z', ...paintA }, geo: ['d'] }];
}

// how far the head goes outside the center line (for the exported SVG's box)
export function lineMargin(o) {
  const [h1, h2] = lineHeads(o), hs = o.hs ?? 1;
  if (o.thick > 0) return o.thick * (0.5 + 0.75 * hs) + o.sw / 2;
  return o.sw / 2 + (h1 !== 'none' || h2 !== 'none' ? Math.max(12, o.sw * 4) * hs * 0.5 : 0);
}

// Frame of the line/arrow: a box lying along the chord (from start to end) that wraps the
// whole drawing — arc, thick body, heads — with a margin `pad`. Returns the center, the
// size and the angle; it is what gets the stretch and rotate handles.
export function lineFrame(o, pad = 0) {
  const dx = o.x2 - o.x1, dy = o.y2 - o.y1, c = Math.hypot(dx, dy);
  const ux = c > 1e-6 ? dx / c : 1, uy = c > 1e-6 ? dy / c : 0;
  const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  // both sides of the body, along the curve (with a lens: bent as it is seen)
  const P = linePts(o, bentByLens(o) ? lensOf(o).map : null);
  for (let i = 0; i < P.length; i += 2) {
    const X = P[i] - mx, Y = P[i + 1] - my;
    const lx = X * ux + Y * uy, ly = -X * uy + Y * ux; // in the chord's frame
    if (lx < x1) x1 = lx; if (lx > x2) x2 = lx; if (ly < y1) y1 = ly; if (ly > y2) y2 = ly;
  }
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  return {
    c: { x: mx + ux * cx - uy * cy, y: my + uy * cx + ux * cy },
    w: x2 - x1 + 2 * pad, h: y2 - y1 + 2 * pad, rot: (Math.atan2(uy, ux) * 180) / Math.PI,
  };
}

// Stretches the line/arrow in its own frame: fx along the chord, fy sideways. The
// length follows fx; the thick body's width follows fy; the curvature follows both
// (the arc's sagitta grows with fy, the chord with fx). The middle of the chord stays where it is.
export function scaleLine(o, fx, fy) {
  const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2, hx = ((o.x2 - o.x1) / 2) * fx, hy = ((o.y2 - o.y1) / 2) * fx;
  const p = { x1: mx - hx, y1: my - hy, x2: mx + hx, y2: my + hy };
  if (o.bend) p.bend = Math.max(-4, Math.min(4, (o.bend * fy) / fx));
  if (o.thick > 0) p.thick = Math.max(1, Math.min(300, o.thick * fy));
  return p;
}

// The browser measures text for real; the server uses an estimate.
let textMeasurer = null;
export function setTextMeasurer(fn) { textMeasurer = fn; }

const W_CHARS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~\u00a0\u00a1\u00a2\u00a3\u00a4\u00a5\u00a6\u00a7\u00a8\u00a9\u00aa\u00ab\u00ac\u00ad\u00ae\u00af\u00b0\u00b1\u00b2\u00b3\u00b4\u00b5\u00b6\u00b7\u00b8\u00b9\u00ba\u00bb\u00bc\u00bd\u00be\u00bf\u00c0\u00c1\u00c2\u00c3\u00c4\u00c5\u00c6\u00c7\u00c8\u00c9\u00ca\u00cb\u00cc\u00cd\u00ce\u00cf\u00d0\u00d1\u00d2\u00d3\u00d4\u00d5\u00d6\u00d7\u00d8\u00d9\u00da\u00db\u00dc\u00dd\u00de\u00df\u00e0\u00e1\u00e2\u00e3\u00e4\u00e5\u00e6\u00e7\u00e8\u00e9\u00ea\u00eb\u00ec\u00ed\u00ee\u00ef\u00f0\u00f1\u00f2\u00f3\u00f4\u00f5\u00f6\u00f7\u00f8\u00f9\u00fa\u00fb\u00fc\u00fd\u00fe\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178';
// Letter widths (thousandths of the size), two letters per number (base 64, below). Generated
// from the metrics: Helvetica and Times from Adobe's AFM; the fonts that come with the editor, from their own
// files (public/fonts); symbol and dingbats: by code, from 0 to 255. Courier has 600 for all.
const W_B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
const b64n = (t, i) => W_B64.indexOf(t[i]) * 64 + W_B64.indexOf(t[i + 1]);
const W_TABLES = {
  'sans': '4M4M5Z8i8iDvAR2_5D5D65984M5D4M4M8i8i8i8i8i8i8i8i8i8i4M4M9898988iFtARARBIBIAR9ZCABI4M7qAR8iD1BICAARCABIAR9ZBIAREmARAR9Z4M4M4M7L8i5D8i8i7q8i8i4M8i8i3U3U7q3UD18i8i8i8i5D7q4M8i7qBI7q7q7q5E445E984M5D8i8i8i8i448i5DBX5o8i985DBX5D6G985D5D5D8i8P4M5D5D5j8iD2D2D29ZARARARARARARFeBIARARARAR4M4M4M4MBIBICACACACACA98CABIBIBIBIARAR9Z8i8i8i8i8i8iDv7q8i8i8i8i4M4M4M4M8i8i8i8i8i8i8i989Z8i8i8i8i7q8i7q8i3U8i5DFe8i8i5DFeAR5DFe9Z3U3U5D5D5U8iFe5DFe7q5DEm7qAR',
  'sansB': '4M5D7Q8i8iDvBI3k5D5D65984M5D4M4M8i8i8i8i8i8i8i8i8i8i5D5D9898989ZFFBIBIBIBIAR9ZCABI4M8iBI9ZD1BICAARCABIAR9ZBIAREmARAR9Z5D4M5D988i5D8i9Z8i9Z8i5D9Z9Z4M4M8i4MDv9Z9Z9Z9Z658i5D9Z8iCA8i8i7q654O65984M5D8i8i8i8i4O8i5DBX5o8i985DBX5D6G985D5D5D9Z8i4M5D5D5j8iD2D2D29ZBIBIBIBIBIBIFeBIARARARAR4M4M4M4MBIBICACACACACA98CABIBIBIBIARAR9Z8i8i8i8i8i8iDv8i8i8i8i8i4M4M4M4M9Z9Z9Z9Z9Z9Z9Z989Z9Z9Z9Z9Z8i9Z8i8i4M8i7qFe8i8i5DFeAR5DFe9Z4M4M7q7q5U8iFe5DFe8i5DEm7qAR',
  'serif': '3w5D6O7q7qD1CA2q5D5D7q8q3w5D3w4M7q7q7q7q7q7q7q7q7q7q4M4M8q8q8q6yEPBIARARBI9Z8iBIBI5D65BI9ZDvBIBI8iBIAR8i9ZBIBIEmBIBI9Z5D4M5D7L7q5D6y7q6y7q6y5D7q7q4M4M7q4MCA7q7q7q7q5D654M7q7qBI7q7q6y7W387W8T3w5D7q7q7q7q387q5DBu4K7q8q5DBu5D6G8q4i4i5D7q753w5D4i4s7qBkBkBk6yBIBIBIBIBIBIDvAR9Z9Z9Z9Z5D5D5D5DBIBIBIBIBIBIBI8qBIBIBIBIBIBI8i7q6y6y6y6y6y6yAR6y6y6y6y6y4M4M4M4M7q7q7q7q7q7q7q8q7q7q7q7q7q7q7q7q7q5D7q6yFe7q7q5DFe8i5DDv9Z5D5D6y6y5U7qFe5DFK655DBI6yBI',
  'serifB': '3w5D8h7q7qFeD14M5D5D7q8w3w5D3w4M7q7q7q7q7q7q7q7q7q7q5D5D8w8w8w7qEYBIARBIBIAR9ZCACA657qCAAREmBICA9ZCABI8iARBIBIFeBIBIAR5D4M5D957q5D7q8i6y8i6y5D7q8i4M5D8i4MD18i7q8i8i6y655D8i7qBI7q7q6y6A3S6A883w5D7q7q7q7q3S7q5DBh4i7q8w5DBh5D6G8w4i4i5D8i8S3w5D4i5A7qBkBkBk7qBIBIBIBIBIBIFeBIARARARAR65656565BIBICACACACACA8wCABIBIBIBIBI9Z8i7q7q7q7q7q7qBI6y6y6y6y6y4M4M4M4M7q8i7q7q7q7q7q8w7q8i8i8i8i7q8i7q7q5D7q7qFe7q7q5DFe8i5DFeAR5D5D7q7q5U7qFe5DFe655DBI6yBI',
  'serifI': '3w5D6a7q7qD1CA3M5D5D7qAZ3w5D3w4M7q7q7q7q7q7q7q7q7q7q5D5DAZAZAZ7qEO9Z9ZARBI9Z9ZBIBI5D6yAR8iD1ARBI9ZBI9Z7q8iBI9ZD19Z8i8i654M656c7q5D7q7q6y7q6y4M7q7q4M4M6y4MBI7q7q7q7q65654M7q6yAR6y6y656G4J6G8T3w657q7q7q7q4J7q5DBu4K7qAZ5DBu5D6GAZ4i4i5D7q8B3w5D4i4s7qBkBkBk7q9Z9Z9Z9Z9Z9ZDvAR9Z9Z9Z9Z5D5D5D5DBIARBIBIBIBIBIAZBIBIBIBIBI8i9Z7q7q7q7q7q7q7qAR6y6y6y6y6y4M4M4M4M7q7q7q7q7q7q7qAZ7q7q7q7q7q6y7q6y7q5D7q8iDv7q7q5DFe7q5DEm8i5D5D8i8i5U7qDv5DFK655DAR658i',
  'serifBI': '3w658h7q7qD1CA4M5D5D7q8w3w5D3w4M7q7q7q7q7q7q7q7q7q7q5D5D8w8w8w7qD0ARARARBIARARBICA657qAR9ZDvBIBI9ZBIAR8i9ZBIARDvAR9Z9Z5D4M5D8w7q5D7q7q6y7q6y5D7q8i4M4M7q4MCA8i7q7q7q65654M8i6yAR7q6y655S3S5S8w3w657q7q7q7q3S7q5DBh4A7q9U5DBh5D6G8w4i4i5D907q3w5D4i4i7qBkBkBk7qARARARARARAREmARARARARAR65656565BIBIBIBIBIBIBI8wBIBIBIBIBI9Z9Z7q7q7q7q7q7q7qBI6y6y6y6y6y4M4M4M4M7q8i7q7q7q7q7q8w7q8i8i8i8i6y7q6y7q5D7q7qFe7q7q5DFe8i5DEm9Z5D5D7q7q5U7qFe5DFe655DBI659Z',
  'palatino-r': '3w4M5p7q7qD8CA3G787866Bu3w5D3w7c7q7q7q7q7q7q7q7q7q7q3w3wB_BuB_6yBhCA9ZB5C69Z8iBxD05H5DBM9ZEoC_CI9SCIAS8D9bCABIFeARARAR6i7c6i9U7q5D7q8f6y9Z7V5D8i964V3g8i4ZDp968Y9P8m6B6e569R8rD2848i7q6v3G6v9U3w4M7q7q7q7q9U7q5DBh5D7qCM5DBh5D6GBu4i4i5DAf9q4O5D4i5D7qBkBkBk6yCACACACACACAEmB59Z9Z9Z9Z5H5H5H5HC6C_CICICICICI9pD1CACACACAAR9S8i7q7q7q7q7q7qBs6y7V7V7V7V4V4V4V4V8Y968Y8Y8Y8Y8YBu8i9R9R9R9R8i9P8i7q4M7q7qDS7q7q5DFe8D5BFcAR4M4M7q7q8m7qFe5DFJ6e5BCx7qAR',
  'palatino-b': '3w4M6I7q7qDvD13Z7g7g6bBu3w5D3w7_7q7q7q7q7q7q7q7q7q7q3w3wC1BuC16yBhCAARBID19Z8iD1D16565CA9ZFeD1D19ZD1BI9ZARCACAFeARARAR797_799U7q5D7q9Z6y9Z7q658i9Z5D5D9Z5DDv9Z8i9Z9Z656y5D9Z8iD17q8i7q7O3e7O9U3w4M7q7q7q7q9U7q5DBh6s7qCb5DBh5D6GBu4i4i5DBPA1505D4i7e7qBkBkBk6yCACACACACACAFeBI9Z9Z9Z9Z65656565D1D1D1D1D1D1D1A8D1CACACACAAR9Z9Z7q7q7q7q7q7qCA6y7q7q7q7q5D5D5D5D8i9Z8i8i8i8i8iBu8i9Z9Z9Z9Z8i9Z8i7q5D7q7qDS7q7q5DFe9Z65FeAR4M4M7q7q9O7qFe5DFc6y65D17qAR',
  'palatino-i': '3w5D7q7q7qDvCA3f787866Bu3w5D3w7c7q7q7q7q7q7q7q7q7q7q3w3wB_BuB_7qBhBI9ZARCA9Z8iBICA5D5DAR8iEmCACA9ZCAAR8i9ZCABIEmBIARAR6i7c6i9U7q5D6y7F6N7q654M7q7q4M4M6y4MCA8i6y7q7F65655D8i7qBI7q7q6y6v3G6v9U3w5D7q7q7q7q9U7q5DBh5D7qCM5DBh5D6GBu4i4i5DA57q4O5D4i5D7qBkBkBk7qBIBIBIBIBIBIEjAR9Z9Z9Z9Z5D5D5D5DCACACACACACACA9pCACACACACAAR9Z7q6y6y6y6y6y6y9-6N656565654M4M4M4M6y8i6y6y6y6y6yBu6y8i8i8i8i7q7q7q7q4M7q7qDS7q7q5DFe8i5DG4AR4M4M7q7q8m7qFe5DG1655DAT6yAR',
  'palatino-bi': '3w5D7q7q7qDvD13w7g7g6bBu3w653w7_7q7q7q7q7q7q7q7q7q7q3w3wC1BuC16yD1BIARAjCA9Z8iCACA6565BI9ZEmCAD1ARD1BI8i9ZCAARFeBI9ZAR797_799U7q5D8i8P6y8i6y5D7q8i5D5D8i5DD18i8i8i8P656y658i8iD17q8i7q7O3e7O9U3w5D7q7q7q7q9U8i5DBh5D7qCb65Bh5D6GBu4i4i5DAk8i505D4i5D7qBkBkBk6yBIBIBIBIBIBIEmAj9Z9Z9Z9Z65656565CACAD1D1D1D1D1A8D1CACACACA9ZAR8i8i8i8i8i8i8iBY6y6y6y6y6y5D5D5D5D8i8i8i8i8i8i8iBu8i8i8i8i8i8i8i8i7q3w7q7qDS8i8i5DFe8i5DEmAR4M4M7q7q9O7qFe5DG76y5DCA7q9Z',
  'bookman-r': '504i5y9i9iE4CW3S4i4i6u9O506G509O9i9i9i9i9i9i9i9i9i9i50509O9O9O8SCqAeBaBaCWBGA0CWCW5K9OBG9OEOBaCW9iCqBGAK9iCCAyF0BGA0A04i9O4i9O7q5K949i889i88508SAK4i4i9i4iEiAK8m9i946u885yAe88CC8m8S7W4O9O4O9O5D4i9i9i9i9i9O886aBa6a5e9O6GBa6u6G9O5q5q5KAe9O50505q6a5eEYEYEY8SAeAeAeAeAeAeJiBaBGBGBGBG5K5K5K5KCWBaCWCWCWCWCW9OCWCCCCCCCCA09iAK949494949494DS88888888884i4i4i4i8mAK8m8m8m8m8m9O8mAeAeAeAe8S9i8S9i3S9i6GFe8S8S6aK0AK3mJOA03S3S6G6G7C7qFe6uFK883mE47WA0',
  'bookman-b': '5K5e6aAKAKEiCW3m50507C9O5K5e5K9OAKAKAKAKAKAKAKAKAKAK5K5K9O9O9OAKCqBGBGBaCCBGAeCCCq6GA0CWA0EiBaCWAKCWCCAKAyBaBGEiCCAyA04i9O4i9O7q6G949O94A0945y94Ae5e5KAK5KFeAe9iA09i7C887CAK9OCW9O9i8m509O509O5D5eAKAKAKAK9O9O7qBa6G6G9O5eBa7C6G9O6C6C6GAKCW5K5e6C6G6GFUFUFUAKBGBGBGBGBGBGHqBaBGBGBGBG6G6G6G6GCCBaCWCWCWCWCW9OCWBaBaBaBaAyAKAK949494949494Dm94949494945e5e5e5e9iAe9i9i9i9i9i9O9iAKAKAKAK9iA09iAK50AK8SFe6u5y7qLGAK3SJ4A050508S8S7C7qFe7WFK883SEi8mAy',
  'bookman-i': '4i505e9i9iCWCq384O4O6u9O4i504i9O9i9i9i9i9i9i9i9i9i9i4i4i9O9O9O8SCCAyBGBGBaAe9iBuCW508mBG94DSBGBu9OCCAyA09OBGAeF0AyAK94449O449O7q5K9i9O7WA08S5K8m9i4O4O9O4ODm9i8S9O8m6G8S5K9i8SDm8S9O885e9O5e9O5D509i9i9i9i9O9i6aBa6u4i9O50Ba6u6G9O5q5q509i9i4i505q6G4iEYEYEY8SAyAyAyAyAyAyJ4BGAeAeAeAe50505050BaBGBuBuBuBuBu9OBuBGBGBGBGAK9O9i9i9i9i9i9i9iDm7W8S8S8S8S4O4O4O4O8S9i8S8S8S8S8S9O8S9i9i9i9i9O9O9O9i509i7WFe9i9i6uISA02qIS944O4O6u6u7C7qFe6uFG8S2qE488AK',
  'bookman-bi': '5K505yAeAeDmFK2q44447C9O5K4O5K5eAeAeAeAeAeAeAeAeAeAe5K5K9i9O9i9iCCBGBGAyBuBGAKBuCW5y9iCCA0DSBaBuA0BuBaAyAyBaAKFeBaAKAe4494449i7q5yAe9O8mAe8m6a9iAy5y50Ay5yF0Ae9OAK9i7q8S6uAe8SDS9i9O8m4i9i4i9i5D50AeAeAeAe9i9i88CC6u5y9i4OCC7W6G9O6O6O5KAeAe5K5e6O6u5yFyFyFy9iBGBGBGBGBGBGHqAyBGBGBGBG5y5y5y5yBuBaBuBuBuBuBu9OBuBaBaBaBaAKA0AKAeAeAeAeAeAeDm8m8m8m8m8m5y5y5y5y9OAe9O9O9O9O9O9O9OAeAeAeAe9OAK9OAe4iAe88Fe6a6a7WLGAy3SISAe505088885e7qFe7WEe8S3SEO8mAK',
  'schoolbook-r': '4M4e658i8iD1Cl3C5D5D7q9U4M5D4M4M8i8i8i8i8i8i8i8i8i8i4M4M9U9U9U6yBXBIBIBICABIARCAD16N8iCAAREmClCAARCABI9sARClBIFLB0B09Z5D9U5D9U7q5D8i8i6y8-7q5D8P9Z4x4e9H4xDv9Z7q8-8i6y7F659Z8PCA8P8P7X5D9U5D9U5D4e8i8i8i8i9U7q5DBX5E6g9U5DBX5D6G9U5D5D5D9Z9U4M5D5D4i6gD2D2D26yBIBIBIBIBIBIFeBIBIBIBIBI6N6N6N6NCAClCACACACACA9UCAClClClClB0AR8-8i8i8i8i8i8iCS6y7q7q7q7q4x4x4x4x7q9Z7q7q7q7q7q9U7q9Z9Z9Z9Z8P8-8P8i3C8i65Fe7q7q5DFe9s43Fe9Z3C3C65659U8iFe5DFe7F43D17XB0',
  'schoolbook-b': '4V4e5D8-8-D1DK3n65657q9U4M5D4M4M8-8-8-8-8-8-8-8-8-8-4M4M9U9U9U7qBhBtCACAD1BtBID1Dc6yA8ClBIFLD1D1BtD1ClARBID1BtFLBIBIAR659U659U7q5D9ZA88iAR8-659ZAj5o5WAR5WF3Aj9ZARA8877q6gAj9ZDv9Z9Z8P659U659U5D4e8-8-8-8-9U7q5DBh5l7q9U5DBh5D6G9U5O5O5DAjBh4M5D5O5l7qDTDTDT7qBtBtBtBtBtBtFLCABtBtBtBt6y6y6y6yD1D1D1D1D1D1D19UD1D1D1D1D1BIBt9Z9Z9Z9Z9Z9Z9ZDc8i8-8-8-8-5o5o5o5o9ZAj9Z9Z9Z9Z9Z9U9ZAjAjAjAj9ZAR9Z8-3n8-7XFe7q7q5DFeAR5DFeAR3n3n7X7X9U7qFe5DFe7q5DEB8PBI',
  'schoolbook-i': '4M5D6G8i8iD1DK4M5D5D7q9U4M5D4M9U8i8i8i8i8i8i8i8i8i8i4M4M9U9U9U6yBhB0BIBICABIARCAD16N9ZBbAREmClCAARCABbARAjClB0EUB0AjAR5D9U5D9U7q5D8-8i6y9Z6y5D8P9Z5D4x8i5DDv9Z7q8-8i6y6y5W9Z87CA7q7q7F5D9U5D9U5D5D8i8i8i8i9U7q5DBh6c6g9U5DBh5D6G9U5D5D5D9ZAA4M5D5D5q6gD2D2D26yB0B0B0B0B0B0DcBIBIBIBIBI6N6N6N6NCAClCACACACACA9UCAClClClClAjAR8i8-8-8-8-8-8-BI6y6y6y6y6y5D5D5D5D7q9Z7q7q7q7q7q9U7q9Z9Z9Z9Z7q8-7q8i3C8i65Fe7q7q5DFeAR5DFLAR3C3C65659U7qFe5DEn6y5DCA7FAj',
  'schoolbook-bi': '4V5D6G8-8-DvDv4V6N6N7q9U4V5D4V4M8-8-8-8-8-8-8-8-8-8-4V4V9U9U9U7XBhBbBtBtD1BbB0ClDc6yARCAB0EmDKD1BbD1CSAjBID1BbEmBbB0B06N9U6N9U7q5DAR9Z8PAR87659ZAj655oA865EmAj8-A89s877X6NAj8iD18-87876N9U6N9U5D5D8-8-8-8-9U7q5DBh6S7X9U5DBh5D6G9U5O5O5DAjAA4V5D5O5a7XDTDTDT7XBbBbBbBbBbBbDvBtBbBbBbBb6y6y6y6yD1DKD1D1D1D1D19UD1D1D1D1D1B0Bb8-ARARARARARARCl8P87878787656565658-Aj8-8-8-8-8-9U8-AjAjAjAj87A8878-438-7XFe7q7q5DIFAj4MF3B043437X7X9U7qFe5DEn7X4MDK87B0',
  'avantgarde-r': '4L4d4r8g8gC7Br365m5m6kBG4L5C4L818g8g8g8g8g8g8g8g8g8g4L4LBQBGBQ9FDZBa8-CjBe8O7bDeAh3Y7Y9F7EENBaDb9GDd9V7o6gAFA-F09X9G7W5S815S9U7q5tAhAgA7AjAA4wAX9Y383B7s38Eg9YAFAgAg4j645J9W8gC_7W8O6f5m3g5m9U4L4d8g8g8g8g9U9d5nBh5n6fBr5CBh7b6GBG5C5C5t9W8q3g545C5n6fC_C_C_9FBaBaBaBaBaBaFWCj8O8O8O8O3Y3Y3Y3YCMBaDbDbDbDbDb9WDaAFAFAFAF9G9G8gAhAhAhAhAhAhI5A7AAAAAAAA38383838AF9YAFAFAFAFAFBGAD9W9W9W9W8OAg8O8g5Y8g7sCm8f8f7sIM7o3xIg7W5V5V7s7a887qFe6tFe643xHn6f9G',
  'avantgarde-b': '4O4O5e8m8mDSAe3S6e6e7iBG4O6a4O8w8m8m8m8m8m8m8m8m8m8m4O4OBVBGBV8mBaBa94CCAy887WD8Ae4O7W9i6uE4BaD88mD894886aA0AyE4Ae9i7q6K8w6K9O7q6aAKAKA0AKA04OAK9O3m44943mEi9OA0AKAK506u4i9O8mCW8m947C6e4W6e9O4O4O8m8m8m8m9O8m7qBa5e7CCG6aBa6a6GBG5G5G6a909O4b5K5G5e7CD8D8D88mBaBaBaBaBaBaE4CC888888884O4O4O4OBcBaD8D8D8D8D8A6D8A0A0A0A09i8m9OAKAKAKAKAKAKGuA0A0A0A0A03m3m3m3mA09OA0A0A0A0A0BGAK9O9O9O9O94AK948m4O8m7WCB8m8m8SK0883mGa7q4O4O7W7W947qFe7WFe6u3mGu7C9i',
  'avantgarde-i': '4L4d4r8g8gC7Br365m5m6kBG4L5C4L818g8g8g8g8g8g8g8g8g8g4L4LBQBGBQ9FDZBa8-CjBe8O7bDeAh3Y7Y9F7EENBaDb9GDd9V7o6gAFA-F09X9G7W5S815S9U7q5tAhAgA7AjAA4wAX9Y383B7s38Eg9YAFAgAg4j645J9W8gC_7W8O6f5m3g5m9U4L4d8g8g8g8g9U9d5nBh5n6fBr5CBh7b6GBG5C5C5t9W8q3g545C5n6fC_C_C_9FBaBaBaBaBaBaFWCj8O8O8O8O3Y3Y3Y3YCMBaDbDbDbDbDb9WDaAFAFAFAF9G9G8gAhAhAhAhAhAhI5A7AAAAAAAA38383838AF9YAFAFAFAFAFBGAD9W9W9W9W8OAg8O8g5Y8g7sCm8f8f7sIM7o3xIg7W5V5V7s7a887qFe6tF_643xHn6f9G',
  'avantgarde-bi': '4O4O5e8m8mDSAe3S6e6e7iBG4O6a4O8w8m8m8m8m8m8m8m8m8m8m4O4OBVBGBV8mBaBa94CCAy887WD8Ae4O7W9i6uE4BaD88mD894886aA0AyE4Ae9i7q6K8w6K9O7q6aAKAKA0AKA04OAK9O3m44943mEi9OA0AKAK506u4i9O8mCW8m947C6e4W6e9O4O4O8m8m8m8m9O8m7qBa5e7CCG6aBa6a6GBG5G5G6a909O4b5K5G5e7CD8D8D88mBaBaBaBaBaBaE4CC888888884O4O4O4OBcBaD8D8D8D8D8A6D8A0A0A0A09i8m9OAKAKAKAKAKAKGuA0A0A0A0A03m3m3m3mA09OA0A0A0A0A0BGAK9O9O9O9O94AK948m4O8m7WCB8m8m8SK0883mGa7q4O4O7W7W947qFe7WFz6u3mGu7C9i',
  'chancery-r': '3S4O3S6u6uAeCC2W443S6a883S4O3S5K6u6u6u6u6u6u6u6u6u6u443m8888885yAy9i9O88Ay9i949iAe5y6GAK94D8Ay9O8S9O9O7C7qBaA0Dm8m8m9i3m7W50887q4i6a6a5K6u5K506G6u3m3S6u3m9i7C6G6u6G4i50507C6uAe6a6G6u3m883m885D4O6u6u6u6u886a5eBa445K884OBa6u6G8848484i7C7q3S4i48445yAKAKAK5y9i9i9i9i9i9iBa889i9i9i9i5y5y5y5yAyAy9O9O9O9O9O88AKBaBaBaBa8m8S6a6a6a6a6a6a6a8S5K5K5K5K5K3m3m3m3m6G7C6G6G6G6G6G886u7C7C7C7C6G6u6G6u2q6u4OFe7C7W5KF07C3mCq9i3m3m5K5e9O7qFe6uFe50448m6u8m',
  'lmodern-r': '5D4M5sD17qD1CA4M65657qCA4M5D4M7q7q7q7q7q7q7q7q7q7q7q4M4MCACACA7OCABkB4BIByAfADCHBk5f82CA9nELBkCAAfCABW8iBIBkBkG4BkBk9Z4M7q4M8iBk7q7q8i6y8i6y4o7q8i4M4o8G4MD18i7q8i8G686A658i8GBI8G8G6y7q4M7q8i7q4M6yBkCABk4M7a7qAh718iCA5DAh7q5tCA5d5d7q8i9ZCA6y5k6Z8iCvCvCv7OBkBkBkBkBkBkE7BIAfAfAfAf5f5f5f5fByBkCACACACACACACABkBkBkBkBk9n7q7q7q7q7q7q7qBI6y6y6y6y6y4M4M4M4M7q8i7q7q7q7q7qCA7q8i8i8i8i8G8i8G9p4M4o7OAU6y6y7qHq8i65Fs9Z4M4M7O7OCA7qFe7qFN6A65CA6yBk',
  'lmodern-b': '5_5U7XE-8_E-D-4_6_6_8_D-4_5_4_8_8_8_8_8_8_8_8_8_8_8_4_4_D-D-D-8VD-DbCoC_DoBqBKE8E46q9IE5AqH4E4DWCIDWDV9_CWDrDbIbDbDbA_4_8_4_8iDb8_8l9_7_9_8F5V8_9_4_5V9V4_E-9_8_9_9V7Q766_9_9VC_9V9V7_8_4_8_8i8_5U7_DbD-Db4_At8_Ak7m9_D-5_Ak8_6lD-6T6T8_9_A_D-7_6X7Y9_FNFNFN8VDbDbDbDbDbDbGIC_BqBqBqBq6q6q6q6qDoE4DWDWDWDWDWD-D-DrDrDrDrDbBK9L8l8l8l8l8l8lC_7_8F8F8F8F4_4_4_4_8_9_8_8_8_8_8_D-8_9_9_9_9_9V9_9VBG4_5V8xD67_7_8_K89_6zIHA_4_4_8x8xD-8_H-8_Hl766zD-7_Db',
  'lmodern-i': '5c4p6HCo7qCoB_4p6P6P7_B_4p5c4p7_7_7_7_7_7_7_7_7_7_7_4p4pCAB_CA7_B_BdB0BCBpAcADC6Bd628DC19pE1BdB_AcB_BP8oBCBdBdFdBdBd9b4p7q4p8iBd7_7_7C7C7_7C4p7C7_4p4p7C40Co8o7_7_7C6c6P5C8P7CAO7G7c6P7q4M7q8i7_4p7CC1B_Bd4M7g7_Ah7P8oB_5cAh7_5_B_625d7_7_9ZB_7C5t6j8oCdCdCd7_BdBdBdBdBdBdDpBCAcAcAcAc62626262BpBdB_B_B_B_B_B_B_BdBdBdBdBd9p8P7_7_7_7_7_7_BC7C7C7C7C7C4p4p4p4p7_8o7_7_7_7_7_B_7_8P8P8P8P7c7_7c904p4p7gAi6y6y7_Gx8o5cFP9b4p4p7g7gB_7_F-7_F76P5cBC6PBd',
  'lmodern-bi': '6U6286Em8_EmDs5a7P7P9FDs5a6U5a9F9F9F9F9F9F9F9F9F9F9F5a5aD-DsD-9FDsDYCnCxDiBrBND_E07O9ZD_AwGnE0DNCJDNDRAACSDnDYI8DYDYB55a8_5a8iDY9F9F8K8K9F8K6G8K9F5a5a8K4fEmAA9F9F8K7s7d619j8KC08n8o7h8_4_8_8i9F628KDbDsDY4_Aj9FAk8WAADs6UAk9F6xDs6_6V9F9FA_Ds8K6i7mAAF6F6F69FDYDYDYDYDYDYF_CxBrBrBrBr7O7O7O7ODiE0DNDNDNDNDNDsDsDnDnDnDnDYBOAP9F9F9F9F9F9FCx8K8K8K8K8K5a5a5a5a9FAA9F9F9F9F9FDs9F9j9j9j9j8o9F8oAO5a6G9EDA7_7_9FJ6AA6PHrB55a5a9E9EDs9FIU9FHX7d6PCx7hDY',
  'symbol': '00000000000000000000000000000000000000000000000000000000000000003w5DB97q8bD1CA6t5D5D7q8b3w8b3w4M7q7q7q7q7q7q7q7q7q7q4M4M8b8b8b6y8bBIARBI9a9ZBx9RBI5D9tBIAkDvBIBIC0Bb8i9G9ZAo6tC0A5CR9Z5DDV5DAI7q7q9t8b8b7k6t896R9R599R8b8b90898b8b898b9R6t90B9Ak7jAk7k7W387W8b00CM00000000000000000000000000000000000000000000000000000000000000Bk9i3t8b2dB97qBnBnBnBnGIFR9RFR9R6G8b6R8b8bB97k7C8b8b8b8bFe9RFeAICtAkCRFRC0C0CtC0C0B9B9B9B9B9B9B9C0B9CMCMDwCt8b3wB99R9RGIFR9RFR9R7k59CMCMCIB96060606060607k7k7k7k00594IAkAkAk6060606060607k7k7k00',
  'dingbats': '00000000000000000000000000000000000000000000000000000000000000004MFEF1FEFKBFCLCMCNAoF0Eh8bDNEFEbEFEnFEBpDEBwBv8xAbBxBuBtBo7k8e8P91AqCICKCKCMCPCQCmCtCLD9CtD1CmC_ERBeBJBjCMCOAtC8C0COBtB3B4AgAzCwClCLCLB3AlAuAnCICJB9CNCHCNDfBvBwBwBtBtDyDyCKCG6s2A4L6V6868ASAS0066664z4z4K4K7z7z6Q6Q3g3g5E5E0000000000000000000000000000000000004MBS8W8WEEARBuBuC89JAs9oCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKCKD-D6Fu7ABiESBiEMEVEWEWD2DfCyESESELEYEZ7FDpD4D4DZDZAuAuDg00DgBuEoC3DXC3DuF7DuC_DfEVFAEM00',
};
// Greek letters and math symbols the Symbol font has: character -> its code there. The PDF and the EPS
// take from it what the text font lacks; on screen, the fallback font ("zibzo Greek") is the same.
const SYM_CHARS = '\u0391\u0392\u0393\u0395\u0396\u0397\u0398\u0399\u039a\u039b\u039c\u039d\u039e\u039f\u03a0\u03a1\u03a3\u03a4\u03a5\u03a6\u03a7\u03a8\u03b1\u03b2\u03b3\u03b4\u03b5\u03b6\u03b7\u03b8\u03b9\u03ba\u03bb\u03bd\u03be\u03bf\u03c0\u03c1\u03c2\u03c3\u03c4\u03c5\u03c6\u03c7\u03c8\u03c9\u03d1\u03d2\u03d5\u03d6\u2022\u2026\u2032\u2033\u2044\u20ac\u2111\u2118\u211c\u2126\u2135\u2190\u2191\u2192\u2193\u2194\u21b5\u21d0\u21d1\u21d2\u21d3\u21d4\u2200\u2202\u2203\u2205\u2206\u2207\u2208\u2209\u220b\u220f\u2211\u2212\u2217\u221a\u221d\u221e\u2220\u2223\u2227\u2228\u2229\u222a\u222b\u2234\u223c\u2245\u2248\u2260\u2261\u2264\u2265\u2282\u2283\u2284\u2286\u2287\u2295\u2297\u22a5\u22c5\u2320\u2321\u2329\u232a\u25ca\u2660\u2663\u2665\u2666\uf6d9\uf6da\uf6db\uf8e5\uf8e6\uf8e7\uf8e8\uf8e9\uf8ea\uf8eb\uf8ec\uf8ed\uf8ee\uf8ef\uf8f0\uf8f1\uf8f2\uf8f3\uf8f4\uf8f5\uf8f6\uf8f7\uf8f8\uf8f9\uf8fa\uf8fb\uf8fc\uf8fd\uf8fe\uf8ff';
const SYM_CODES = '111217151Q181H191B1C1D1E1O1F1G1I1J1K1L16131P1X1Y1d1a1b1w1e1n1f1h1i1k1u1l1m1o1M1p1q1r1c1Z1v1t1A2X1g1s2t2y2Y2o2a2W3133321N302i2j2k2l2h2_3S3T3U3V3R0Y2s0a36143H3E3F0d3L3b0j0g3M2r2b3G1y3P3Q37383o1S1-102x2v2w2Z2p3C393B3D3A35341U3N3p3r3X3n3W2g2d2f2e3J3I3K1W2z2-3Y3Z3a3c3d3e3f3g3h3i3j3k3l3q3s3t3u3v3w3x3y3z3-20';
export const UNI2SYM = new Map([...SYM_CHARS].map((c, i) => [c, b64n(SYM_CODES, 2 * i)]));
const W_INDEX = new Map([...W_CHARS].map((c, i) => [c, i]));
const W_CACHE = {};
export const widthsOf = (key) => (W_CACHE[key] ||= Array.from({ length: W_TABLES[key].length / 2 }, (_, i) => b64n(W_TABLES[key], 2 * i)));
// width (thousandths) of a table character in a font (undefined: outside the table)
export const charWidth = (key, ch) => { const i = W_INDEX.get(ch); return i === undefined ? undefined : widthsOf(key)[i]; };
// Width of a line in "em" (fractions of the letter size), from the font metrics. Helvetica
// italic has the regular widths; Courier has 0.6 for all. Greek and symbols: those of
// Symbol (as in the PDF). Another letter outside the table (other alphabets, emoji): the width of a
// capital "n", roughly.
export function textWidth(str, f) {
  f = textFont({ font: f.family, bold: f.bold, italic: f.italic });
  const sym = widthsOf('symbol');
  let t = 0;
  if (FONTS[f.family].sym) {
    const w = widthsOf(f.family);
    for (const c of str) { const u = c === '\t' ? 32 : c.codePointAt(0); t += u < 256 && w[u] ? w[u] : 600; }
    return t / 1000;
  }
  const key = f.family === 'mono' ? null : f.family === 'serif' ? 'serif' + (f.bold ? 'B' : '') + (f.italic ? 'I' : '') : f.family === 'sans' ? 'sans' + (f.bold ? 'B' : '') : faceId(f);
  const w = key && widthsOf(key);
  for (const c of str) {
    const i = W_INDEX.get(c === '\t' ? ' ' : c);
    if (i !== undefined) t += w ? w[i] : 600;
    else if (UNI2SYM.has(c)) t += sym[UNI2SYM.get(c)];
    else t += 720;
  }
  return t / 1000;
}

// ---- text layout: alignment and wrapping
// The lines are computed here, from the font metrics (textWidth), so the screen and every export
// (SVG, PNG, PDF, EPS, TikZ, PSfrag) break the lines in the same places. The box's left side is
// always o.x; a centered line is centered in the box, a right-aligned one ends at its right side.
export const TEXT_ALIGN = ['l', 'c', 'r'];
const ALIGN_K = { l: 0, c: 0.5, r: 1 };
// One paragraph broken into lines no wider than `max` em. Breaks at spaces (dropped at the break);
// a word wider than the whole width is broken between letters.
export function wrapParagraph(str, max, f) {
  if (!(max > 0)) return [str];
  const w = (t) => textWidth(t, f), out = [];
  let cur = '';
  for (const tok of str.match(/\s+|\S+/g) || ['']) {
    if (/^\s/.test(tok)) { cur += tok; continue; }
    if (w(cur + tok) <= max + 1e-9) { cur += tok; continue; }
    if (cur.trim()) { out.push(cur.trimEnd()); cur = ''; }
    let rest = [...tok];
    while (rest.length > 1 && w(cur + rest.join('')) > max + 1e-9) {
      let n = 1;
      while (n < rest.length - 1 && w(cur + rest.slice(0, n + 1).join('')) <= max + 1e-9) n++;
      out.push(cur + rest.slice(0, n).join(''));
      cur = '';
      rest = rest.slice(n);
    }
    cur += rest.join('');
  }
  out.push(cur.trimEnd());
  return out;
}
// the text's lines as shown: the typed lines, each wrapped to the width `tw` (if any)
export const textLines = (o) => (hasMath(o) ? textLayout(o).lines : plainLines(o));
function plainLines(o) {
  const f = textFont(o), max = o.tw > 0 ? o.tw / o.size : 0, plain = !(max > 0) && !ALIGN_K[o.al];
  const out = [];
  // (trailing spaces don't count for the alignment; a plain left text keeps them, as before)
  for (const para of o.text.split('\n')) out.push(...(max > 0 ? wrapParagraph(para, max, f) : [plain ? para : para.trimEnd()]));
  return out;
}
// lines, their widths (px), the box width W (the wrap width, or the longest line), and where each
// line starts (xs) and where it is anchored (ax: left side, center or right side of the box)
// ys: each line's baseline; h: the height of the lines (top of the first to the bottom of the last).
// A text with formulas (rich) also has, per line, its pieces (runs) at their places: { s, x } and { m, mj, x, w }.
export function textLayout(o) {
  if (hasMath(o)) {
    const parts = textParts(o.text);
    if (parts.some((p) => p.m !== undefined)) return richLayout(o);
    // no formula: a plain text, with \$ shown as $
    o = { ...o, text: parts.map((p) => p.s).join('') };
  }
  const f = textFont(o), lines = plainLines(o), ws = lines.map((l) => textWidth(l, f) * o.size);
  const W = o.tw > 0 ? o.tw : Math.max(0, ...ws), k = ALIGN_K[o.al] || 0;
  const ys = lines.map((_, i) => o.y + o.size * (0.92 + LINE_HEIGHT * i));
  return { lines, ws, W, k, al: k ? o.al : 'l', ax: o.x + k * W, xs: ws.map((w) => o.x + k * (W - w)), ys, h: o.size * ((lines.length - 1) * LINE_HEIGHT + 1.14) };
}

// ---- formulas inside a text: "the area is $\pi r^2$"
// Only a text with `tm` (see PROPS) reads $...$; the drawn formulas are in tm, by their code.
export const hasMath = (o) => Array.isArray(o.tm);
// The text in pieces: { s } plain text and { m } the code of a formula. \$ is a dollar sign; a $
// without its pair (on the same line) stays a letter; $$ is two dollar signs.
export function textParts(str) {
  const out = [];
  let buf = '';
  const flush = () => { if (buf) out.push({ s: buf }); buf = ''; };
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === '\\' && str[i + 1] === '$') { buf += '$'; i++; continue; }
    if (c === '$' && str[i + 1] === '$') { buf += '$$'; i++; continue; }
    if (c === '$') {
      let j = i + 1;
      while (j < str.length && str[j] !== '\n' && !(str[j] === '$' && str[j - 1] !== '\\')) j++;
      if (j < str.length && str[j] === '$' && str.slice(i + 1, j).trim()) { flush(); out.push({ m: str.slice(i + 1, j) }); i = j; continue; }
    }
    buf += c;
  }
  flush();
  return out;
}
// the formulas of a text that still need drawing (their code)
export const mathSources = (str) => [...new Set(textParts(str).filter((p) => p.m !== undefined).map((p) => p.m))];
// how a formula sits on the line (in em): width, height above the baseline and depth below it
const mathBox = (mj) => ({ w: mj.vb[2] / 1000, asc: Math.max(0, -mj.vb[1] / 1000), desc: Math.max(0, (mj.vb[1] + mj.vb[3]) / 1000) });
const TEXT_ASC = 0.92, TEXT_DESC = 0.22; // (the same as a plain text: 0.92 + 0.22 = 1.14)

function richLayout(o) {
  const f = textFont(o), size = o.size, max = o.tw > 0 ? o.tw / size : 0;
  const drawn = new Map(o.tm.map((e) => [e.s, e.mj]));
  const lines = [];
  for (const para of o.text.split('\n')) {
    // atoms: runs of spaces, runs of other letters, formulas (a formula without its drawing: its code, as letters)
    const atoms = [];
    for (const p of textParts(para)) {
      if (p.m !== undefined && drawn.has(p.m)) { atoms.push({ m: p.m, mj: drawn.get(p.m), w: mathBox(drawn.get(p.m)).w }); continue; }
      for (const t of (p.m !== undefined ? `$${p.m}$` : p.s).match(/\s+|\S+/g) || []) atoms.push({ s: t, sp: /^\s/.test(t), w: textWidth(t, f) });
    }
    // words: what lies between spaces (a formula is part of the word it touches: "($x$)")
    const groups = [];
    for (const a of atoms) {
      const g = groups[groups.length - 1];
      if (g && g.sp === !!a.sp) { g.atoms.push(a); g.w += a.w; } else groups.push({ sp: !!a.sp, atoms: [a], w: a.w });
    }
    let cur = [], cw = 0;
    const close = () => { while (cur.length && cur[cur.length - 1].sp) cur.pop(); lines.push(cur); cur = []; cw = 0; };
    for (const g of groups) {
      if (g.sp) { if (cur.length) { cur.push(...g.atoms); cw += g.w; } else if (!lines.length || !max) { cur.push(...g.atoms); cw += g.w; } continue; }
      const used = cur.some((a) => !a.sp);
      if (!max || cw + g.w <= max + 1e-9 || !used) {
        if (max && g.w > max + 1e-9 && g.atoms.length === 1 && g.atoms[0].s !== undefined) {
          // a long word with no formula: broken between letters, as in a plain text
          if (used) close();
          const parts = wrapParagraph(g.atoms[0].s, max, f);
          parts.slice(0, -1).forEach((t) => lines.push([{ s: t, w: textWidth(t, f) }]));
          const last = parts[parts.length - 1];
          cur = [{ s: last, w: textWidth(last, f) }]; cw = cur[0].w;
          continue;
        }
        cur.push(...g.atoms); cw += g.w;
        continue;
      }
      close();
      cur.push(...g.atoms); cw = g.w;
    }
    close();
  }
  const k = ALIGN_K[o.al] || 0;
  const ws = lines.map((l) => l.reduce((t, a) => t + a.w, 0) * size);
  const W = o.tw > 0 ? o.tw : Math.max(0, ...ws);
  const xs = ws.map((w) => o.x + k * (W - w));
  // the lines go down by the usual spacing, or more where a formula is taller (or deeper)
  const ys = [];
  let prevDesc = 0, bottom = 0;
  const runs = lines.map((l, i) => {
    let asc = TEXT_ASC, desc = TEXT_DESC;
    for (const a of l) if (a.mj) { const b = mathBox(a.mj); asc = Math.max(asc, b.asc); desc = Math.max(desc, b.desc); }
    ys.push(i ? ys[i - 1] + size * Math.max(LINE_HEIGHT, prevDesc + asc + (LINE_HEIGHT - TEXT_ASC - TEXT_DESC)) : o.y + asc * size);
    prevDesc = desc;
    bottom = ys[i] + desc * size;
    // the pieces at their places: the letters of neighboring atoms together in one run
    const out = [];
    let x = xs[i];
    for (const a of l) {
      if (a.mj) out.push({ m: a.m, mj: a.mj, x, w: a.w * size });
      else if (out.length && out[out.length - 1].s !== undefined) out[out.length - 1].s += a.s;
      else out.push({ s: a.s, x });
      x += a.w * size;
    }
    return out;
  });
  const str = (l) => l.map((a) => (a.mj ? `$${a.m}$` : a.s)).join('');
  return { lines: lines.map(str), ws, W, k, al: k ? o.al : 'l', ax: o.x + k * W, xs, ys, h: bottom - o.y, rich: true, runs };
}

// Without the browser's measurement (on the server, or before the text appears): computed from the metrics.
// On top, the box starts at the top of the tall letters; at the bottom it goes to the end of the descenders
// (that is what the browser measures, within ~1 px).
function textBox(o) {
  const lay = hasMath(o) ? textLayout(o) : null;
  // (a text with formulas: the browser only measures its letters, so the box comes from the layout)
  const m = !lay?.rich && textMeasurer && textMeasurer(o);
  // with a wrap width the box is exactly that wide (the lines fit inside it)
  if (m) return o.tw > 0 ? { ...m, x: o.x, w: o.tw } : m;
  const L = lay || textLayout(o);
  return { x: o.x, y: o.y, w: Math.max(L.W, o.size * 0.3), h: L.h };
}

// object's box before rotation
export function localBox(o) {
  switch (o.type) {
    case 'line': {
      if (!o.bend) return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
      // curved arrow: the box comes from points taken along the arc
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
    case 'tex': // MathJax draws with 1000 units per "em"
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

// ---- the drawing as a lens shows it: points along its bent outline, in the object's own space (before its
// rotation), as a flat list [x, y, x, y...]; null = no lens bends it. Taken from the bent drawing itself (the
// main outline, without the pattern), so the selection frame, the alignment guides and the page box hug what is
// seen. Kept per shape: its rotation and pattern don't change it, and a move only shifts it (every lens bends in
// the object's own box), so the points are kept relative to the object's corner and a move costs nothing.
const bentCache = new Map(), bentLast = new Map();
// a cheap key for a long array (nodes, parts...): arrays in objects never change in place (see ptsBox); as a
// JSON.stringify replacer it keys a heavy object without writing out its points
const arrIds = new WeakMap();
let arrSeq = 0;
export const arrKey = (_k, v) => {
  if (!Array.isArray(v) || v.length < 64) return v;
  let n = arrIds.get(v);
  if (!n) arrIds.set(v, (n = ++arrSeq));
  return '#' + n;
};
// While a gesture reshapes an object's lens (a noise slider, a lens handle), bentStale(id) may say so: then its
// last bent outline is used as is (shifted to its place) instead of bending it again at every step; the frame is
// exact again when the gesture ends (fast-draw.js sets it).
let bentStale = () => false;
export const setBentStale = (f) => { bentStale = f; };
function bentShape(o) {
  if (!bentByLens(o) || o.type === 'line') return null;
  const ox = typeof o.x === 'number' ? o.x : 0, oy = typeof o.y === 'number' ? o.y : 0;
  const key = JSON.stringify({ ...o, x: 0, y: 0, rot: 0, grot: 0, grots: 0, hatch: '', htl: '', id: '' }, arrKey); // (the group's frame angles draw nothing)
  let e = bentCache.get(key);
  if (!e && o.id && bentStale(o.id)) e = bentLast.get(o.id);
  if (!e) {
    const P = bentRaw(o);
    if (!P.keep) return { P, box: ptsBox(P), hull: P, ox: 0, oy: 0, tmp: true };
    const R = new Float64Array(P.length);
    for (let i = 0; i < P.length; i += 2) { R[i] = P[i] - ox; R[i + 1] = P[i + 1] - oy; }
    e = { R, box: ptsBox(R), hull: hullOf(R) };
    if (bentCache.size > 600) bentCache.clear();
    bentCache.set(key, e);
  }
  if (o.id) { if (bentLast.size > 2000) bentLast.clear(); bentLast.set(o.id, e); }
  return { e, ox, oy };
}
export function bentPts(o) {
  if (!bentByLens(o)) return null;
  if (o.type === 'line') return linePts(o, lensOf(o).map);
  const s = bentShape(o);
  if (s.tmp) return s.P;
  const { e, ox, oy } = s;
  if (e.at && e.at.x === ox && e.at.y === oy) return e.at.P;
  const P = new Array(e.R.length);
  for (let i = 0; i < P.length; i += 2) { P[i] = e.R[i] + ox; P[i + 1] = e.R[i + 1] + oy; }
  e.at = { x: ox, y: oy, P };
  return P;
}
// the convex hull of the points (flat list), as a flat list: enough for the boxes of the turned outline
function hullOf(R) {
  const n = R.length / 2;
  if (n < 16) return Array.from(R);
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => R[2 * a] - R[2 * b] || R[2 * a + 1] - R[2 * b + 1]);
  const cross = (o, a, b) => (R[2 * a] - R[2 * o]) * (R[2 * b + 1] - R[2 * o + 1]) - (R[2 * a + 1] - R[2 * o + 1]) * (R[2 * b] - R[2 * o]);
  const lo = [], up = [];
  for (const i of idx) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], i) <= 0) lo.pop(); lo.push(i); }
  for (let k = idx.length - 1; k >= 0; k--) { const i = idx[k]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], i) <= 0) up.pop(); up.push(i); }
  const out = [];
  for (const i of [...lo.slice(0, -1), ...up.slice(0, -1)]) out.push(R[2 * i], R[2 * i + 1]);
  return out;
}
// the bent outline's points, computed (keep: false when they may still change by themselves: letters not read yet)
function bentRaw(o) {
  const out = [];
  out.keep = true;
  const mesh = o.type === 'image' ? imageMesh(o) : null;
  if (mesh) for (const t of mesh) for (const q of t.tri) out.push(q[0], q[1]);
  else if (o.type !== 'tex') {
    // the main outline (not the background, pattern or light and shade copies, nor a surface's drops or pores, which
    // lie inside it; a text: its letters)
    const els = spec({ ...o, hatch: '', htl: '' }).els.filter((e) => e.tag === 'path' && !e.defs && !e.under && !e.lum && !e.deco && e.a?.d);
    for (const e of els) {
      let x = 0, y = 0;
      for (const sg of parsePath(e.a.d)) {
        if (sg[0] === 'M' || sg[0] === 'L') { x = sg[1]; y = sg[2]; out.push(x, y); }
        else if (sg[0] === 'C') {
          for (let i = 1; i <= 8; i++) {
            const t = i / 8, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
            out.push(a * x + b * sg[1] + c * sg[3] + d * sg[5], a * y + b * sg[2] + c * sg[4] + d * sg[6]);
          }
          x = sg[5]; y = sg[6];
        }
      }
    }
  }
  if (!out.length) {
    // (a formula, or a text whose letters aren't read yet: the box's edges taken through the lens)
    const b = localBox(o), m = lensOf(o).map;
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      for (const [x, y] of [[b.x + t * b.w, b.y], [b.x + t * b.w, b.y + b.h], [b.x, b.y + t * b.h], [b.x + b.w, b.y + t * b.h]]) out.push(...m(x, y));
    }
    out.keep = false; // (not kept: the letters may arrive)
  }
  return out;
}
// a line/arrow: points along both sides of its body (half width lineMargin), taken through `map` when given
function linePts(o, map) {
  const hw = lineMargin(o), cv = lineCurve(o), N = cv.arc || map ? 48 : 1, out = [];
  for (let i = 0; i <= N; i++) {
    const p = cv.at((cv.len * i) / N);
    const qx = cv.arc ? (p.x - cv.arc.cx) / cv.arc.r : cv.n.x, qy = cv.arc ? (p.y - cv.arc.cy) / cv.arc.r : cv.n.y;
    for (const k of [-1, 1]) {
      const x = p.x + qx * hw * k, y = p.y + qy * hw * k;
      if (map) out.push(...map(x, y)); else out.push(x, y);
    }
  }
  return out;
}
// the object's box as it is seen, before its rotation: with a lens, around the bent drawing (it may stick out
// of the straight box, or sit off its center); without, localBox
export function shownBox(o) {
  const s = bentByLens(o) && o.type !== 'line' ? bentShape(o) : null;
  const P = s ? null : bentPts(o);
  if (!s && !P) return localBox(o);
  const b = s ? (s.tmp ? s.box : { x: s.e.box.x + s.ox, y: s.e.box.y + s.oy, w: s.e.box.w, h: s.e.box.h }) : ptsBox(P);
  return { x: b.x, y: b.y, w: Math.max(b.w, 1e-6), h: Math.max(b.h, 1e-6) };
}

// the 4 corners already rotated: nw, ne, se, sw (of the box as seen, shownBox; the rotation still turns around
// the straight box's center)
export function corners(o) {
  const b = shownBox(o), c = boxCenter(localBox(o)), r = o.rot || 0;
  return [
    rotatePoint({ x: b.x, y: b.y }, c, r),
    rotatePoint({ x: b.x + b.w, y: b.y }, c, r),
    rotatePoint({ x: b.x + b.w, y: b.y + b.h }, c, r),
    rotatePoint({ x: b.x, y: b.y + b.h }, c, r),
  ];
}

// axis-aligned box containing the rotated object (with a lens: around the bent drawing)
export function aabb(o) {
  if (bentByLens(o) && o.type !== 'line') {
    // (the turned outline's box is its turned hull's box)
    const s = bentShape(o);
    if (!o.rot) return s.tmp ? { ...s.box } : { x: s.e.box.x + s.ox, y: s.e.box.y + s.oy, w: s.e.box.w, h: s.e.box.h };
    const H = s.tmp ? s.hull : s.e.hull, dx = s.tmp ? 0 : s.ox, dy = s.tmp ? 0 : s.oy;
    const c = boxCenter(localBox(o)), a = (o.rot * Math.PI) / 180, sn = Math.sin(a), cs = Math.cos(a);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < H.length; i += 2) {
      const px = H[i] + dx - c.x, py = H[i + 1] + dy - c.y, x = c.x + px * cs - py * sn, y = c.y + px * sn + py * cs;
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
    }
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  const P = bentPts(o);
  if (!P) return o.rot ? ptsBoxOf(corners(o)) : localBox(o);
  if (!o.rot || o.type === 'line') return { ...ptsBox(P) };
  const c = boxCenter(localBox(o)), R = [];
  for (let i = 0; i < P.length; i += 2) { const q = rotatePoint({ x: P[i], y: P[i + 1] }, c, o.rot); R.push(q.x, q.y); }
  return { ...ptsBox(R) };
}
const ptsBoxOf = (cs) => {
  const xs = cs.map((p) => p.x), ys = cs.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

export function unionBox(a, b) {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

// corner radius of a rectangle, already limited to what fits in it
export const rectRadius = (o) => Math.max(0, Math.min(o.rr || 0, o.w / 2, o.h / 2));

// ---- espelhar
// Mirrors the object across a line through c. The line is an axis of the frame at angle g (degrees):
// axis 'x' = horizontal mirror (swaps left and right: the line is the frame's vertical axis),
// 'y' = vertical mirror (swaps top and bottom). Returns the properties that change.
// An object rotated by r mirrored this way ends up rotated by 2g − r, with its drawing mirrored
// inside (in its own frame). Text and formula only change place and angle: the letters
// don't end up backwards.
export function flipPatch(o, axis, c, g = 0, base = 0) {
  const a = (g * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  const ref = (p) => {
    const dx = p.x - c.x, dy = p.y - c.y;
    let lx = dx * ux + dy * uy, ly = -dx * uy + dy * ux; // in the frame's reference
    if (axis === 'x') lx = -lx; else ly = -ly;
    return { x: c.x + lx * ux - ly * uy, y: c.y + lx * uy + ly * ux };
  };
  const rd = (v) => Math.round(v * 100) / 100;
  const mirror = (r) => rd(((((2 * g - r + 180) % 360) + 360) % 360) - 180); // mirrored angle
  // the group frames also mirror (in a lone group, g = grot and it stays the same); the
  // levels above `base` (the groups the flipped ones sit in) don't take part
  const gr = gRots(o);
  const gp = gr.length > base ? gPatch(gParts(o.group), gr.map((a, i) => (i >= base ? mirror(a) : a))) : o.grot !== undefined && !o.group ? { grot: mirror(o.grot) } : {};
  if (o.type === 'line') {
    const p1 = ref({ x: o.x1, y: o.y1 }), p2 = ref({ x: o.x2, y: o.y2 });
    const p = { x1: rd(p1.x), y1: rd(p1.y), x2: rd(p2.x), y2: rd(p2.y), ...gp };
    if (o.bend) p.bend = -o.bend; // the mirror flips the side the arc bends to
    const k = axis === 'x' ? 0 : 1;
    if (o.gpts?.length === 4) p.gpts = o.gpts.map((v, i) => (i % 2 === k ? Math.round((1 - v) * 1e4) / 1e4 : v));
    if (o.grad === 'linear') { const ga = o.gang || 0; p.gang = rd(((((k ? -ga : 180 - ga) + 180) % 360) + 360) % 360 - 180); }
    Object.assign(p, lumFlip(o, k));
    if (hasWarp(o)) p.wp = flipWarp(o.wp, k);
    if (hasGWarp(o)) p.gw = o.gw.map((e) => [e[0], ...flipGWarp(e.slice(1), k)]);
    return p;
  }
  const oc = boxCenter(localBox(o)), nc = ref(oc);
  const p = { x: rd(o.x + nc.x - oc.x), y: rd(o.y + nc.y - oc.y), rot: mirror(o.rot || 0), ...gp };
  const k = axis === 'x' ? 0 : 1; // even index = x, odd = y
  if (o.type === 'path') {
    const b = ptsBox(o.pts), s = k ? 2 * b.y + b.h : 2 * b.x + b.w;
    p.pts = o.pts.map((v, i) => (i % 2 === k ? s - v : v));
  } else if (o.type === 'bezier') {
    const b = bezBox(o.nodes, o.closed, o.parts), s = k ? 2 * b.y + b.h : 2 * b.x + b.w;
    p.nodes = o.nodes.map((v, i) => (i % 2 === k ? s - v : v));
  } else if (o.type === 'image') {
    // the image really mirrors: it flips horizontally; the vertical mirror is the
    // horizontal one plus a half turn
    p.flip = !o.flip;
    if (axis === 'y') p.rot = rd(((((p.rot + 180) + 180) % 360) + 360) % 360 - 180);
  }
  // slanted hatching turns to the other side
  if (o.hatch === 'diag1') p.hatch = 'diag2';
  else if (o.hatch === 'diag2') p.hatch = 'diag1';
  // the linear gradient also mirrors (in the object's frame)
  if (o.grad === 'linear') { const ga = o.gang || 0; p.gang = rd(((((axis === 'x' ? 180 - ga : -ga) + 180) % 360) + 360) % 360 - 180); }
  if (o.gpts?.length === 4) p.gpts = o.gpts.map((v, i) => (i % 2 === k ? Math.round((1 - v) * 1e4) / 1e4 : v));
  // a mask's fade too (its points sit on the mask's box, like a gradient's)
  if (o.mgp?.length === 4) p.mgp = o.mgp.map((v, i) => (i % 2 === k ? Math.round((1 - v) * 1e4) / 1e4 : v));
  // the lens mirrors with the drawing (a formula's letters don't mirror, so neither does its lens)
  // (an image's vertical mirror is a horizontal one plus a half turn: in its own space, its lens mirrors left-right)
  const kl = o.type === 'image' ? 0 : k;
  if (hasWarp(o) && o.type !== 'tex') p.wp = flipWarp(o.wp, kl);
  if (hasGWarp(o)) p.gw = o.gw.map((e) => [e[0], ...flipGWarp(e.slice(1), kl)]);
  return Object.assign(p, lumFlip(o, k));
}
// the light and shade of the pattern mirrors like the gradient (k: 0 = across x, 1 = across y)
function lumFlip(o, k) {
  const p = {};
  if (o.hlum > 0 && lumKind(o) === 'linear') p.hlang = Math.round(((((k ? -o.hlang : 180 - o.hlang) + 180) % 360) + 360) % 360 - 180);
  if (o.hlpts?.length === 4) p.hlpts = o.hlpts.map((v, i) => (i % 2 === k ? Math.round((1 - v) * 1e4) / 1e4 : v));
  return p;
}

// ---------------------------------------------------------- SVG description

const r2 = (v) => Math.round(v * 100) / 100;

// The tile (g × g) that, repeated, forms the hatching. Same tree shape as the formulas:
// [tag, attributes, children].
// Width of a pattern's lines with spacing g: the chosen one (hw, at most the spacing)
// or the automatic one. Dot radius: proportional to it.
// (automatic: up to 4 px for spacings up to 60 px, as always; wider spacings, wide stripes, get proportionally wider lines)
export const hatchWidth = (g, hw) => (hw > 0 ? Math.min(hw, g) : g > 60 ? 4 + (g - 60) * 0.14 : Math.min(4, Math.max(1, g * 0.14)));
export const hatchDot = (g, hw) => (hw > 0 ? Math.min(g * 0.48, hw * 1.15) : Math.max(0.8, g * 0.16));
export function hatchTile(kind, g, color, hw = 0) {
  const line = (d) => ['path', { d, stroke: color, 'stroke-width': r2(hatchWidth(g, hw)), fill: 'none', 'stroke-linecap': 'square' }, []];
  const q = g / 4;
  const up = `M0 ${g}L${g} 0M${-q} ${q}L${q} ${-q}M${3 * q} ${5 * q}L${5 * q} ${3 * q}`; // ╱ (with the ends that spill past the corners)
  const down = `M0 0L${g} ${g}M${-q} ${3 * q}L${q} ${5 * q}M${3 * q} ${-q}L${5 * q} ${q}`; // ╲
  switch (kind) {
    case 'diag1': return [line(up)];
    case 'diag2': return [line(down)];
    case 'horiz': return [line(`M0 ${g / 2}H${g}`)];
    case 'vert': return [line(`M${g / 2} 0V${g}`)];
    case 'cross': return [line(up + down)];
    case 'grid': return [line(`M0 ${g / 2}H${g}M${g / 2} 0V${g}`)];
    case 'dots': return [['circle', { cx: g / 2, cy: g / 2, r: r2(hatchDot(g, hw)), fill: color }, []]];
    case 'checker': // checkerboard: two filled squares per tile
      return [['path', { d: `M0 0H${g / 2}V${g / 2}H0ZM${g / 2} ${g / 2}H${g}V${g}H${g / 2}Z`, fill: color, stroke: 'none' }, []]];
    case 'zig': return [line(`M0 ${3 * q}L${g / 2} ${q}L${g} ${3 * q}`)];
    default: return [];
  }
}

// ---- tilings (wallpaper.js)
// The tiling patterns need the drawing (the settings in doc.t_<id> and the motif's objects), which spec
// doesn't receive: whoever draws says where it is (the editor: its drawing; the exports: the one exported).
let tileDoc = () => null, tileDocNow = null, tileMasks = true;
export const setTileDoc = (f) => { tileDoc = f; };
// while fn runs (an export), the tilings come first from `doc`, if it has them (the editor's drawing
// stays as the fallback: an export of the selection doesn't carry the motifs)
// masks = false: the light and shade go as data on the pattern (e.lum), for exporters without masks
export function withTileDoc(doc, fn, masks = true) {
  const prev = tileDocNow, pm = tileMasks;
  tileDocNow = doc;
  tileMasks = masks;
  try { return fn(); } finally { tileDocNow = prev; tileMasks = pm; }
}
const tileExists = (id) => [tileDocNow, tileDoc()].some((d) => d && d['t_' + id]);
function tileSource(id) {
  const docs = [tileDocNow, tileDoc()].filter((d) => d && d['t_' + id]);
  return docs.find((d) => Object.values(d.objects || {}).some((o) => o.tl === id)) || docs[0] || null;
}
export const TILE_G = 100; // side of a tiling pattern's square, in its own units
const tileCache = new Map(); // tiling id -> { key, value }
let tileDepth = 0;
// the motif of a tiling: its objects, in painting order
// (the shapes kept inside a combined shape, `cmp`, are left out unless `all`: only the result is drawn)
export const tileMotif = (doc, id, all = false) => Object.values(doc?.objects || {}).filter((o) => o.tl === id && (all || !o.cmp)).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
// one object as a tree ([tag, attributes, children]); defs: where its gradients/patterns go
function objectTree(o, defs) {
  const s = spec(o), kids = [];
  for (const e of s.els) {
    if (e.box) continue; // images: not in tilings (yet)
    if (e.defs) { defs.push([e.tag, e.a, e.tree || []]); continue; }
    if (e.lines) { for (const l of e.lines) if (l.t) kids.push([e.tag, { ...e.a, x: l.x, y: l.y }, l.t]); continue; }
    kids.push([e.tag, e.a, e.tree || []]);
  }
  return ['g', { transform: s.transform || null, opacity: s.opacity ?? null }, kids];
}
// the same tree with every paint white (the mask of the light and shade: where the motif is)
const whiteTree = (t) => t.map(([tag, a, kids]) => [tag, Object.fromEntries(Object.entries(a).map(([k, v]) => [k, (k === 'fill' || k === 'stroke' || k === 'stop-color') && v && v !== 'none' ? '#ffffff' : v])), Array.isArray(kids) ? whiteTree(kids) : kids]);
export function tileWhite(tp) {
  if (!tp.white) tp.white = whiteTree(tp.tree);
  return tp.white;
}
// The pattern of tiling `id`: { tree, P } — the tree to put in the <pattern> (one cell, with every copy of
// the motif that reaches into it) and P, the matrix from the pattern's space (square of side TILE_G) to
// the drawing. null = no such tiling.
const intersectBox = (a, b) => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
};
// polygons ([[x, y], ...]): the part of one inside a box (Sutherland–Hodgman), and whether two meet
function polyInBox(poly, b) {
  let out = poly;
  const edges = [[(p) => p[0] >= b.x, (p, q) => (b.x - p[0]) / (q[0] - p[0])], [(p) => p[0] <= b.x + b.w, (p, q) => (b.x + b.w - p[0]) / (q[0] - p[0])],
    [(p) => p[1] >= b.y, (p, q) => (b.y - p[1]) / (q[1] - p[1])], [(p) => p[1] <= b.y + b.h, (p, q) => (b.y + b.h - p[1]) / (q[1] - p[1])]];
  for (const [inside, at] of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const p = src[i], q = src[(i + 1) % src.length], pi = inside(p), qi = inside(q);
      if (pi) out.push(p);
      if (pi !== qi) { const t = at(p, q); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    if (!out.length) return [];
  }
  return out;
}
function inPoly(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function polysMeet(A, B) {
  if (A.some((p) => inPoly(p, B)) || B.some((p) => inPoly(p, A))) return true;
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      const c = B[j], d = B[(j + 1) % B.length];
      if (cr(a, b, c) * cr(a, b, d) <= 0 && cr(c, d, a) * cr(c, d, b) <= 0) return true;
    }
  }
  return false;
}
const growBox = (b, m) => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
const boxPoly = (b) => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
export function tilePattern(id, doc = tileSource(id)) {
  const def = doc && doc['t_' + id];
  if (!def || tileDepth > 0) return null; // (a motif can't use a tiling inside: no endless nesting)
  let motif = tileMotif(doc, id);
  const key = JSON.stringify([def, motif]);
  const hit = tileCache.get(id);
  if (hit && hit.key === key) return hit.value;
  const d = fixDef(def), B = cellMatrix(d);
  const defs = [];
  let mb = null, nodes;
  tileDepth++;
  // what the stroke, arrowheads and outlines add around the shapes' boxes
  const pad = (o) => 2 + 3 * (o.sw || 0) + (o.thick || 0) + (o.ow > 0 ? o.ow * (o.size || 0) : 0);
  const D0 = domain(d);
  // clipped to the domain: a shape all outside it never shows, so it isn't written
  if (!def.free) motif = motif.filter((o) => polysMeet(boxPoly(growBox(aabb(o), pad(o))), D0));
  let margin = 0;
  try {
    nodes = motif.map((o) => { mb = unionBox(mb, aabb(o)); margin = Math.max(margin, pad(o)); return objectTree(o, defs); });
  } finally { tileDepth--; }
  const kids = [...defs];
  if (nodes.length) {
    const cell = polyBox([[0, 0], [B[0], B[1]], [B[2], B[3]], [B[0] + B[2], B[1] + B[3]]]);
    // Clipped to the fundamental domain (the default; def.free = true turns it off): each copy shows only
    // what was drawn inside the domain, so the copies fit together without overlapping. The clip goes
    // as a clipPath (SVG) and as the polygon itself (data-clip, for the exporters).
    const clipped = !def.free, D = domain(d);
    let body = nodes, box = mb;
    if (clipped) {
      const cid = `tcl-${id}`;
      kids.push(['clipPath', { id: cid, clipPathUnits: 'userSpaceOnUse' }, [['path', { d: 'M' + D.map((q) => q.map((v) => +v.toFixed(3)).join(' ')).join('L') + 'Z' }, []]]]);
      const db = polyBox(D);
      box = mb ? intersectBox(mb, db) : null;
    }
    // only the copies that really show in the cell (the pattern's tile): what each one paints (the domain's
    // part of the motif, or the whole motif when free) must meet the cell itself, not just its box
    const cellPoly = [[0, 0], [B[0], B[1]], [B[0] + B[2], B[1] + B[3]], [B[2], B[3]]];
    const paints = mb && (clipped ? polyInBox(D, growBox(mb, margin)) : boxPoly(growBox(mb, margin)));
    // and in each copy, only the shapes whose own part shows there
    const own = motif.map((o) => { const b = growBox(aabb(o), pad(o)); return clipped ? polyInBox(D, b) : boxPoly(b); });
    const clipA = clipped && { 'clip-path': `url(#tcl-${id})`, 'data-clip': D.map((q) => q.map((v) => +v.toFixed(3)).join(',')).join(' ') };
    if (box && paints.length) for (const m of copies(d, cell, growBox(mb, margin), 3000)) {
      const at = (poly) => poly.length > 0 && polysMeet(poly.map(([x, y]) => wapply(m, x, y)), cellPoly);
      if (!at(paints)) continue;
      const mine = nodes.filter((_, i) => at(own[i]));
      if (!mine.length) continue;
      kids.push(['g', { transform: `matrix(${m.map((v) => +v.toFixed(5)).join(' ')})` }, clipA ? [['g', clipA, mine]] : mine]);
    }
  }
  const P = [B[0] / TILE_G, B[1] / TILE_G, B[2] / TILE_G, B[3] / TILE_G, 0, 0];
  const Pi = inv(P);
  const value = { tree: [['g', { transform: `matrix(${Pi.map((v) => +v.toFixed(6)).join(' ')})` }, kids]], P, def: d, motif };
  tileCache.set(id, { key, value });
  return value;
}

const canFill = (o) => o.type === 'text' || o.type === 'tex' || o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed) || (o.type === 'line' && o.thick > 0);

// The two fill layers of an object:
//   base: background color ('none' = no background); grad: '' | 'linear' | 'radial'; c2: the gradient's other color
//   pat: type of the pattern on top ('' = none); pcol: pattern color
export function fillLayers(o) {
  if (o.hatch === 'tile') {
    // tiling: the motif keeps its own colors (pcol only says "there is a pattern")
    // A tiling id whose tiling is gone (deleted, or a shape pasted from another drawing) is no pattern:
    // otherwise the shape kept the pattern's light-and-shade line and its fill ignored the Fill opacity.
    const grad = o.fill !== 'none' && (o.grad === 'linear' || o.grad === 'radial') && o.fill2 && o.fill2 !== 'none' ? o.grad : '';
    const has = !!o.htl && tileExists(o.htl);
    return { base: o.fill, grad, c2: grad ? o.fill2 : o.fill, pat: has ? 'tile' : '', pcol: has ? '#000000' : 'none' };
  }
  const hasPat = !!o.hatch && o.hatch !== 'solid';
  const old = hasPat && !o.hcol; // old format: hatching in the fill color, no background
  const base = old ? 'none' : o.fill;
  const pcol = hasPat ? (old ? o.fill : o.hcol) : 'none';
  const grad = base !== 'none' && (o.grad === 'linear' || o.grad === 'radial') && o.fill2 && o.fill2 !== 'none' ? o.grad : '';
  return { base, grad, c2: grad ? o.fill2 : base, pat: hasPat && pcol !== 'none' ? o.hatch : '', pcol };
}

// The box the gradient ends refer to (in the object's space, before rotation). On a thick
// arrow, the middle line plus the width of the body and the heads.
// With a lens, the gradient goes on after it: straight, over the box of the bent drawing (the box's edges
// taken through the lens), so its ends stay on the shape as it is seen.
export function gradBox(o) {
  const b = localBox(o), m = o.type === 'line' ? lineMargin(o) : 0;
  const g = { x: b.x - m, y: b.y - m, w: Math.max(b.w + 2 * m, 1), h: Math.max(b.h + 2 * m, 1) };
  const lens = lensOf(o);
  if (!lens) return g;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    for (const [x, y] of [[g.x + t * g.w, g.y], [g.x + t * g.w, g.y + g.h], [g.x, g.y + t * g.h], [g.x + g.w, g.y + t * g.h]]) {
      const q = lens.map(x, y);
      x1 = Math.min(x1, q[0]); x2 = Math.max(x2, q[0]); y1 = Math.min(y1, q[1]); y2 = Math.max(y2, q[1]);
    }
  }
  return { x: x1, y: y1, w: Math.max(x2 - x1, 1), h: Math.max(y2 - y1, 1) };
}

// The gradient ends as fractions of the box: the object's or, without them, the automatic ones
// (linear: crosses the whole box at angle `gang`; radial: from the middle to the ellipse's edge, or
// to the corners on other shapes)
export function gradPts(o, kind = o.grad) {
  if (o.gpts?.length === 4) return o.gpts;
  if (kind === 'radial') return [0.5, 0.5, 0.5 + (o.type === 'ellipse' ? 0.5 : Math.SQRT1_2), 0.5];
  const b = gradBox(o), a = ((o.gang || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const he = (Math.abs(b.w * c) + Math.abs(b.h * s)) / 2;
  return [0.5 - (c * he) / b.w, 0.5 - (s * he) / b.h, 0.5 + (c * he) / b.w, 0.5 + (s * he) / b.h];
}

// Gradient geometry, in the object's space (before rotation: rotates along with it).
//   linear: the line (x1, y1) -> (x2, y2)
//   radial: circle of radius 1 taken by the matrix m = [rx, 0, 0, ry, cx, cy] (an ellipse that follows
//   the box's proportion; the radius is the distance between the ends, as fractions of the box)
export function gradGeom(o, kind) {
  const b = gradBox(o), [u1, v1, u2, v2] = gradPts(o, kind);
  const x1 = b.x + u1 * b.w, y1 = b.y + v1 * b.h, x2 = b.x + u2 * b.w, y2 = b.y + v2 * b.h;
  if (kind === 'radial') {
    const r = Math.max(Math.hypot(u2 - u1, v2 - v1), 0.005);
    return { m: [r * b.w, 0, 0, r * b.h, x1, y1] };
  }
  if (Math.hypot(x2 - x1, y2 - y1) < 0.5) return { x1, y1, x2: x1 + 0.5, y2: y1 }; // ends together: hard cut
  return { x1, y1, x2, y2 };
}

// Light and shade (hlum) of a pattern: its kind, ends (fractions of the box) and geometry, as for the gradient
export const lumKind = (o) => (o.hlk === 'radial' ? 'radial' : 'linear');
const lumAsGrad = (o) => ({ ...o, gpts: o.hlpts || [], gang: o.hlang || 0 });
export const lumPts = (o) => gradPts(lumAsGrad(o), lumKind(o));
export const lumGeom = (o) => gradGeom(lumAsGrad(o), lumKind(o));

export function dashArray(o) {
  const d = Object.hasOwn(DASHES, o.dash) ? DASHES[o.dash] : null;
  if (!d) return 'none';
  // round caps add one width to each dash and take one from each gap: the factors apply
  // to what is seen (dash = v + 1 widths, gap = v - 1)
  const dl = o.dl > 0 ? o.dl : 1, dg = o.dg > 0 ? o.dg : 1;
  return d.map((v, i) => {
    const u = i % 2 ? (v - 1) * dg + 1 : v ? Math.max(0, (v + 1) * dl - 1) : 0;
    return u ? r2(u * o.sw) : 0.01;
  }).join(' ');
}

// stroke points at the object's current position/size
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

// smooth curve through the midpoints (quadratics)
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

const matMul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
// the gradient geometry (gradGeom) taken by the matrix m
function innerGeom(gg, m) {
  if (gg.m) return { m: matMul(m, gg.m) };
  const ap = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const [x1, y1] = ap(gg.x1, gg.y1), [x2, y2] = ap(gg.x2, gg.y2);
  return { x1, y1, x2, y2 };
}
// The formula as a single path (SVG d), in its own space: MathJax units, from the
// viewBox corner. Whoever can read the drawing (export.js) registers the function; cached per formula.
let formulaFlat = null;
export const setFormulaFlattener = (fn) => { formulaFlat = fn; };
const flatCache = new WeakMap();
// a path from formulaPath (absolute M/L/C/Q/Z only) taken to x0, y0 and scaled by k
const placePath = (d, x0, y0, k) => d.replace(/([MLCQZ])([^MLCQZ]*)/g, (_, c, nums) => {
  const v = nums.trim() ? nums.trim().split(/[\s,]+/) : [];
  return c + v.map((n, j) => +(j % 2 ? y0 + k * n : x0 + k * n).toFixed(2)).join(' ');
});
function formulaPath(mj) {
  if (!formulaFlat) return '';
  if (!flatCache.has(mj.n)) flatCache.set(mj.n, formulaFlat(mj));
  return flatCache.get(mj.n);
}

// ---- pen tips
// A pen stroke can have a tip (`nib`): 'round' (the usual, a stroke with a fixed width),
// 'fountain' (fountain pen: the flat nib at angle `nang`, the width changes with direction),
// 'brush' (brush: thins at the start and end; with pen pressure, thicker the harder),
// 'marker' (marker: even width, square ends), 'pencil' (pencil: thin, varies a little with
// pressure; on screen it has a light texture) and 'hl' (highlighter: wide, square ends; born
// semi-transparent and behind the other objects). Except for 'round', the stroke is drawn as a filled
// shape (the stroke's outline), in the stroke color: it comes out the same in all exports.
// `pw`: the pressure at each point (0 to 100), when the stroke was made with a pen.
export const NIBS = ['round', 'fountain', 'brush', 'marker', 'pencil', 'hl'];
export const nibOf = (o) => (o.type === 'path' && NIBS.includes(o.nib) ? o.nib : 'round');

// the stroke's middle line: the same curve smoothPath draws (quadratics through the midpoints),
// sampled every `step` px; with the pressure (0 to 1) at each sample
function nibCenter(p, pw, step) {
  const n = p.length / 2, xs = [], ys = [], ps = [];
  const pr = (i) => (pw ? pw[Math.min(i, pw.length - 1)] / 100 : 1);
  const push = (x, y, q) => {
    const k = xs.length;
    if (k && Math.abs(x - xs[k - 1]) < 1e-6 && Math.abs(y - ys[k - 1]) < 1e-6) return;
    xs.push(x); ys.push(y); ps.push(q);
  };
  push(p[0], p[1], pr(0));
  if (n === 1) return { xs, ys, ps };
  let sx = p[0], sy = p[1], sq = pr(0);
  const seg = (cx, cy, cq, ex, ey, eq) => {
    const len = Math.hypot(cx - sx, cy - sy) + Math.hypot(ex - cx, ey - cy);
    const m = Math.max(1, Math.min(64, Math.ceil(len / step)));
    for (let j = 1; j <= m; j++) {
      const t = j / m, u = 1 - t;
      push(u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sy + 2 * u * t * cy + t * t * ey, u * u * sq + 2 * u * t * cq + t * t * eq);
    }
    sx = ex; sy = ey; sq = eq;
  };
  for (let i = 1; i < n - 1; i++) {
    const x = p[2 * i], y = p[2 * i + 1];
    seg(x, y, pr(i), (x + p[2 * i + 2]) / 2, (y + p[2 * i + 3]) / 2, (pr(i) + pr(i + 1)) / 2);
  }
  const ex = p[2 * n - 2], ey = p[2 * n - 1];
  seg((sx + ex) / 2, (sy + ey) / 2, (sq + pr(n - 1)) / 2, ex, ey, pr(n - 1));
  return { xs, ys, ps };
}

// the outline of a stroke with a tip, as a closed path (SVG d)
export function nibOutline(o, p = pathPoints(o)) {
  const nib = nibOf(o), sw = o.sw, R = (v) => r2(v);
  const pw = Array.isArray(o.pw) && o.pw.length * 2 === p.length ? o.pw : null;
  let step = Math.min(2, Math.max(0.35, sw / 5));
  let len = 0;
  for (let i = 2; i < p.length; i += 2) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  if (len / step > 6000) step = len / 6000;
  const { xs, ys, ps } = nibCenter(p, pw, step);
  const m = xs.length;
  const circle = (cx, cy, r) => `M${R(cx - r)} ${R(cy)}a${R(r)} ${R(r)} 0 1 0 ${R(2 * r)} 0a${R(r)} ${R(r)} 0 1 0 ${R(-2 * r)} 0Z`;
  if (nib === 'fountain') {
    // flat nib: the two sides of the stroke are the middle line offset half a nib to each side
    const a = ((o.nang ?? 45) * Math.PI) / 180, hx = (sw / 2) * Math.cos(a), hy = -(sw / 2) * Math.sin(a);
    if (m === 1) return `M${R(xs[0] + hx)} ${R(ys[0] + hy)}L${R(xs[0] - hx)} ${R(ys[0] - hy)}Z`;
    let d = `M${R(xs[0] + hx)} ${R(ys[0] + hy)}`;
    for (let i = 1; i < m; i++) d += `L${R(xs[i] + hx)} ${R(ys[i] + hy)}`;
    for (let i = m - 1; i >= 0; i--) d += `L${R(xs[i] - hx)} ${R(ys[i] - hy)}`;
    return d + 'Z';
  }
  // length up to each sample (to taper the brush ends)
  const s = new Float64Array(m);
  for (let i = 1; i < m; i++) s[i] = s[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  const L = s[m - 1];
  const taperLen = Math.min(L * 0.35, sw * 4);
  const ease = (t) => { t = Math.min(1, Math.max(0, t)); return Math.sin((t * Math.PI) / 2); };
  const width = (i) => {
    if (nib === 'brush') {
      const tp = taperLen > 0 ? Math.min(ease(s[i] / taperLen), ease((L - s[i]) / taperLen)) : 1;
      return sw * (pw ? 0.2 + 0.8 * ps[i] : 1) * (0.12 + 0.88 * tp);
    }
    if (nib === 'pencil') return sw * (pw ? 0.55 + 0.45 * ps[i] : 1);
    return sw; // marker and highlighter
  };
  if (m === 1 || L < 1e-3) {
    const w = width(0);
    if (nib === 'marker' || nib === 'hl') return `M${R(xs[0] - w / 2)} ${R(ys[0] - w / 2)}h${R(w)}v${R(w)}h${R(-w)}Z`;
    return circle(xs[0], ys[0], Math.max(w, sw * 0.3) / 2);
  }
  const lx = [], ly = [], rx = [], ry = [];
  let tx0 = 0, ty0 = 0;
  for (let i = 0; i < m; i++) {
    const a = Math.max(0, i - 1), b = Math.min(m - 1, i + 1);
    let tx = xs[b] - xs[a], ty = ys[b] - ys[a];
    const tl = Math.hypot(tx, ty);
    if (tl < 1e-9) { tx = tx0; ty = ty0; } else { tx /= tl; ty /= tl; }
    tx0 = tx; ty0 = ty;
    const h = width(i) / 2;
    lx.push(xs[i] - ty * h); ly.push(ys[i] + tx * h);
    rx.push(xs[i] + ty * h); ry.push(ys[i] - tx * h);
  }
  const round = nib === 'brush' || nib === 'pencil';
  // half turn around the end (c), from one side to the other, through the front (stroke direction)
  const cap = (cx, cy, fx, fy, r) => {
    let out = '';
    const a0 = Math.atan2(fy - cy, fx - cx);
    for (let k = 1; k < 8; k++) {
      const a = a0 - (k * Math.PI) / 8;
      out += `L${R(cx + r * Math.cos(a))} ${R(cy + r * Math.sin(a))}`;
    }
    return out;
  };
  let d = `M${R(lx[0])} ${R(ly[0])}`, px = R(lx[0]), py = R(ly[0]);
  const to = (x, y) => { x = R(x); y = R(y); if (Math.abs(x - px) + Math.abs(y - py) < 0.12) return; d += `L${x} ${y}`; px = x; py = y; };
  for (let i = 1; i < m; i++) to(lx[i], ly[i]);
  if (round) d += cap(xs[m - 1], ys[m - 1], lx[m - 1], ly[m - 1], width(m - 1) / 2), px = NaN;
  for (let i = m - 1; i >= 0; i--) to(rx[i], ry[i]);
  if (round) d += cap(xs[0], ys[0], rx[0], ry[0], width(0) / 2);
  return d + 'Z';
}

// How a text is painted:
//   - without a fill (fill 'none', no pattern) and without an outline: the usual format, the whole
//     letter in the stroke color (`stroke`)
//   - with a fill: the inside of the letters takes the background/gradient/pattern, as in a shape
//   - outline (`ow` > 0, as a fraction of the letter size): in the stroke color, with the line type
// legacy: true = the usual format (color = letter color); outline: there is an outline; ow: the fraction
export function textPaint(o, fl = fillLayers(o)) {
  const filled = fl.base !== 'none' || !!fl.pat, ow = o.ow > 0 ? o.ow : 0;
  const outline = ow > 0 && o.stroke !== 'none';
  if (!filled && !outline) return { legacy: true, outline: false, ow: 0, color: o.stroke === 'none' ? '#1e1e1e' : o.stroke };
  return { legacy: false, outline, ow };
}

// The single color of a text's formulas when they can't be drawn as paths (TikZ uses
// latexColor in export.js): the letter color of a plain text; with a fill, its color (the first
// of a gradient, the pattern's color without a background); else the outline's. On the screen and
// in SVG/PDF/EPS a styled text paints its formulas like its letters (see spec).
export function mathColor(o, fl = fillLayers(o)) {
  const tp = textPaint(o, fl);
  if (tp.legacy) return tp.color;
  const line = o.stroke === 'none' ? '#1e1e1e' : o.stroke;
  // (a light fill with a darker outline: the outline's color, or the formula would almost vanish)
  const lum = (c) => { const v = parseInt(c.slice(1, 7).padEnd(6, '0'), 16); return (0.2126 * (v >> 16) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255; };
  if (fl.base !== 'none') return tp.outline && fl.base.length >= 7 && line.length >= 7 && lum(fl.base) > 0.6 && lum(line) < lum(fl.base) - 0.25 ? line : fl.base;
  if (fl.pat && fl.pcol) return fl.pcol;
  return line;
}

// Describes an object as SVG elements:
//   { opacity, transform, els: [ {tag, a:{attributes}, geo:[geometry attributes], lines?} ] }
// The browser turns this into DOM; the server, into text (export).
// A hatching repeats every `hgap` both ways: its offset only matters modulo that, so it is kept within one period
// (resizing multiplies the offset and keeping the pattern still on the page adds to it: without this it grew
// without end, until the shape could not be resized any more). Tilings and textures keep theirs as it is.
export function wrapOffset(o, v) {
  if (!o.hatch || o.hatch === 'solid' || o.hatch === 'tile' || isTexture(o.hatch) || !Number.isFinite(v)) return v;
  const g = o.hgap || 10;
  return Math.round((((v % g) + g) % g) * 100) / 100;
}
// where a pattern starts: the object's corner, moved by the offset (hox, hoy)
const patOrigin = (o, a) => (a === 'x' ? (o.x ?? Math.min(o.x1, o.x2)) + (o.hox || 0) : (o.y ?? Math.min(o.y1, o.y2)) + (o.hoy || 0));

// Light and shade over a pattern (o.hlum): a gradient white (transparent in the middle) black, linear or
// radial, laid over the shape and seen only where the pattern is (a mask: the same pattern, all white:
// `white`, a tree for a <pattern> of side `side`). The pattern is the last of els. Returns true when
// the mask layer must be added (on the screen and in SVG); for exporters without masks (tileMasks
// false) the gradient goes as data on the pattern (e.lum) and nothing else is added.
// col: the pattern's one color (a hatching): then the layer is the pattern itself, in its tinted colors (white,
// the color, black), and the plain pattern is not drawn: an overlay would leave a ring of the plain color
// around the dots and lines, where their soft edges are counted twice
function lumLayer(o, els, inner, white, side, col = null) {
  const kind = lumKind(o), gg = lumGeom(o), L = o.hlum, pat = els[els.length - 1];
  // (one: a hatching of one color, shaded from that color itself; the PDF does the same)
  if (!tileMasks) { pat.lum = { s: L, kind, ...gg, ...(col && /^#[0-9a-f]{6}$/i.test(col) ? { one: true } : {}) }; return false; }
  els.push({ tag: 'pattern', defs: true, geo: [], a: { id: `hm-${o.id}`, patternUnits: 'userSpaceOnUse', width: side, height: side, patternTransform: pat.a.patternTransform }, tree: white });
  const g2 = inner ? innerGeom(gg, inner) : gg;
  const rgb = col && /^#[0-9a-f]{6}$/i.test(col) ? [1, 3, 5].map((i) => parseInt(col.slice(i, i + 2), 16)) : null;
  const tint = (to) => '#' + rgb.map((v) => Math.round(v + (to - v) * L).toString(16).padStart(2, '0')).join('');
  const stops = rgb
    ? [['stop', { offset: 0, 'stop-color': tint(255) }, []], ['stop', { offset: 0.5, 'stop-color': col }, []], ['stop', { offset: 1, 'stop-color': tint(0) }, []]]
    : [['stop', { offset: 0, 'stop-color': '#ffffff', 'stop-opacity': L }, []], ['stop', { offset: 0.5, 'stop-color': '#ffffff', 'stop-opacity': 0 }, []], ['stop', { offset: 0.5, 'stop-color': '#000000', 'stop-opacity': 0 }, []], ['stop', { offset: 1, 'stop-color': '#000000', 'stop-opacity': L }, []]];
  els.push(kind === 'radial'
    ? { tag: 'radialGradient', defs: true, geo: [], a: { id: `hl-${o.id}`, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: 1, gradientTransform: `matrix(${g2.m.map((v) => +v.toFixed(4)).join(' ')})` }, tree: stops }
    : { tag: 'linearGradient', defs: true, geo: [], a: { id: `hl-${o.id}`, gradientUnits: 'userSpaceOnUse', x1: r2(g2.x1), y1: r2(g2.y1), x2: r2(g2.x2), y2: r2(g2.y2) }, tree: stops });
  return rgb ? 'own' : true;
}

// bendPattern in the box's own space (its corner at 0, 0) and the result put back: the same numbers wherever the
// object is, so a moved object's bent pattern is the same one, only shifted (the caches below know it by a key
// without the position: relKey)
const shiftPT = (pt, dx, dy) => { const m = matMul([1, 0, 0, 1, dx, dy], parseMatrix(pt)); return `matrix(${m.map((v) => +v.toFixed(5)).join(' ')})`; };
function bendRel(a, tree, map, b, n, lb, per, pb, one = false) {
  const dx = pb.x, dy = pb.y, sh = (q) => ({ ...q, x: q.x - dx, y: q.y - dy });
  const r = bendPattern({ ...a, patternTransform: shiftPT(a.patternTransform, -dx, -dy) }, tree, (x, y) => { const q = map(x + dx, y + dy); return [q[0] - dx, q[1] - dy]; }, sh(b), n, sh(lb), per, one);
  return r || null;
}
// (a cached result r, made by bendRel, for the box at pb)
const bentAt = (r, pb) => { const m = parseMatrix(r.a.patternTransform); return { ...r.a, patternTransform: `translate(${+(m[4] + pb.x).toFixed(3)} ${+(m[5] + pb.y).toFixed(3)})` }; };
const relKey = (a, pb) => [{ ...a, patternTransform: parseMatrix(shiftPT(a.patternTransform, -pb.x, -pb.y)).map((v) => +v.toFixed(3)) }, +pb.w.toFixed(3), +pb.h.toFixed(3)];
const lensPatCache = new Map();
// a pattern bent by the pattern noise of o (kept: the same tile, box and noise give the same result)
const noisyCache = new Map();
export const patNoiseGrain = (o) => o.png || 2 * (o.hgap || 10) * (o.hatch === 'tile' ? 4 * (o.hts || 1) : 1);
// the noise of o's pattern over the box pb: its settings (as a surface noise), its map, the fineness of the bending
// and the box the cells are laid over (grown by the farthest move: pieces pulled in from outside fill the edges)
function patNoise(o, pb) {
  const g = patNoiseGrain(o), sf = [0, o.pnz, g, ((o.hsd || 1) * 31 + 7) % 1e6, 0, 0], A = o.pnz * g * 0.9 + 1;
  return { sf, map: surfaceMap(sf, pb), per: surfaceFine(sf, pb), lb: { x: pb.x - A, y: pb.y - A, w: pb.w + 2 * A, h: pb.h + 2 * A } };
}
function noisyPattern(e, o, pb) {
  const nz = patNoise(o, pb);
  const key = JSON.stringify([relKey(e.a, pb), nz.sf, nz.per]) + '|' + (e.tree.length > 400 ? texKeyOf(e.tree) : JSON.stringify(e.tree));
  let r = noisyCache.get(key);
  if (r === undefined) {
    r = bendRel(e.a, e.tree, nz.map, warpBox(pb), 2, nz.lb, nz.per, pb, !!e.tex);
    if (noisyCache.size > 60) noisyCache.clear();
    noisyCache.set(key, r);
  }
  logCache('noisy', key, r);
  if (r) { e.a = { ...bentAt(r, pb), id: e.a.id }; e.tree = r.tree; e.bent = true; }
}
// a big tree (a texture) is known by its identity: an id per tree
const texKeys = new WeakMap();
let texKeyN = 0;
let texKeyPre = 'T';
const texKeyOf = (t) => { let k = texKeys.get(t); if (!k) texKeys.set(t, (k = texKeyPre + ++texKeyN)); return k; };
// (a texture's tree is known by the texture's own cache key instead, the same in the page and in a Web Worker)
const texNamed = (t, key) => { texKeys.set(t.tree, 'X' + key); return t; };

// ---- the caches above and the textures' one, shared with a Web Worker (spec-worker.js): the worker draws an object
// (spec) while cachesOf notes every cache entry that drawing used; the page takes them in (importCaches) and then
// draws the object at once, everything costly already made. Each entry is sent once.
let cacheLog = null;
const sent = new Set();
const logCache = (name, key, v) => { if (cacheLog && !sent.has(name + key)) { sent.add(name + key); cacheLog.push([name, key, v]); } };
export function cachesOf(f) {
  texKeyPre = 'W'; // (a tree known only by its identity: never the page's name for another tree)
  cacheLog = [];
  try { f(); return cacheLog; } finally { cacheLog = null; }
}
export function importCaches(entries) {
  for (const [name, key, v] of entries) {
    if (name === 'tex') { if (!texCache.has(key)) { if (texCache.size > 200) texCache.clear(); texCache.set(key, texNamed(v, key)); } } else {
      const c = name === 'noisy' ? noisyCache : lensPatCache;
      if (!c.has(key)) { if (c.size > 60) c.clear(); c.set(key, v); }
    }
  }
}

// ---- textures (textures.js): the shape's box, its outline (for the engraving) and the tone from the light and shade
// (darkness 0..1: 0 at the light end, 1 at the dark end, scaled by hlum; 0.5 everywhere without it). Kept while
// nothing that changes them changes (moving the shape doesn't: the texture is in the shape's own space).
const texCache = new Map();
// the white copy of a texture (the light-and-shade mask), made once per texture: the same tree each time, so the
// screen doesn't rebuild it while a gradient is dragged
const texWhites = new WeakMap();
const texWhite = (t) => { let w = texWhites.get(t); if (!w) { texWhites.set(t, (w = whiteTree(t))); const k = texKeys.get(t); if (k && k[0] === 'X') texKeys.set(w, k + '|white'); } return w; };
function texOutline(o, b) {
  let segs = null;
  if (o.type === 'ellipse') {
    const P = [], cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    for (let k = 0; k < 96; k++) P.push([cx + (b.w / 2) * Math.cos((k * Math.PI) / 48), cy + (b.h / 2) * Math.sin((k * Math.PI) / 48)]);
    return [P];
  }
  if (o.type === 'bezier' && o.closed) segs = parsePath(bezierPath(bezierNodes(o), true, o.parts));
  if (!segs) return null;
  // flattened: each curve in 8 steps
  const polys = [];
  let cur = null, x = 0, y = 0;
  for (const s of segs) {
    if (s[0] === 'M') { cur = [[s[1], s[2]]]; polys.push(cur); x = s[1]; y = s[2]; }
    else if (s[0] === 'L') { cur && cur.push([s[1], s[2]]); x = s[1]; y = s[2]; }
    else if (s[0] === 'C') {
      for (let k = 1; k <= 8; k++) {
        const t = k / 8, u = 1 - t;
        cur && cur.push([u * u * u * x + 3 * u * u * t * s[1] + 3 * u * t * t * s[3] + t * t * t * s[5], u * u * u * y + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6]]);
      }
      x = s[5]; y = s[6];
    }
  }
  return polys.filter((P) => P.length > 2);
}
function texTone(o) {
  if (!(o.hlum > 0)) return null;
  const kind = lumKind(o), gg = lumGeom(o), L = o.hlum;
  if (kind === 'radial') return { r: 1, m: gg.m, L };
  return { x1: gg.x1, y1: gg.y1, dx: gg.x2 - gg.x1, dy: gg.y2 - gg.y1, L };
}
// ---- the Web Worker that makes the big textures for the screen (texture-worker.js): the page never waits for one.
// texWorker(job, key, id): true when the texture is (or is now being) made there; once it arrives it goes into the
// cache and textureReady's listener draws the objects that wait for it again. A texture estimated small, or no
// Worker (tests, an old browser), or the worker failing: made right away, as before.
let worker, workerOK = true;
const waiting = new Map(); // cache key -> ids of the objects waiting for it
const readyHooks = [];
export const textureReady = (f) => readyHooks.push(f);
function texWorker(job, key, id) {
  const { w, h } = job.opts.box, g = job.opts.g;
  if (!workerOK || (w * h) / (g * g) < 300) return false;
  if (!worker) {
    try {
      worker = new Worker(new URL('./texture-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const ids = waiting.get(data.key) || new Set();
        waiting.delete(data.key);
        if (data.err) { workerOK = false; console.warn('texture worker:', data.err); }
        else { if (texCache.size > 200) texCache.clear(); texCache.set(data.key, texNamed({ ...data.t, dx: data.t.x, dy: data.t.y }, data.key)); }
        for (const f of readyHooks) f(ids);
      };
      worker.onerror = (e) => {
        workerOK = false;
        const ids = new Set([...waiting.values()].flatMap((v) => [...v]));
        waiting.clear();
        e.preventDefault?.();
        for (const f of readyHooks) f(ids);
      };
    } catch { workerOK = false; return false; }
  }
  let ids = waiting.get(key);
  if (!ids) { waiting.set(key, (ids = new Set())); worker.postMessage({ key, job }); }
  if (id) ids.add(id);
  return true;
}

// While the light and shade of a tonal texture is dragged (fast-draw.js), the texture is not made again on each step:
// the last one stays, under the usual light-and-shade tint; it is made with the new tone once the gesture ends
export const tonePreview = new Set();
const lastTex = new Map(); // object id -> its last texture
export function textureOf(o, kind, color) {
  if (tonePreview.has(o.id) && TONAL.has(kind) && lastTex.get(o.id)?.kind === kind) {
    const t = lastTex.get(o.id), b = localBox(o);
    return { ...t, x: b.x - (o.hox || 0) + t.dx, y: b.y - (o.hoy || 0) + t.dy, preview: true };
  }
  // (with pattern noise the texture also covers a margin around the box: the noise pulls pieces in from there,
  // never a gap at the edge; the margin follows the grain, not the strength, so the strength slider keeps the look)
  const b = localBox(o), lm = (o.type === 'line' ? lineMargin(o) : 0) + (o.pnz > 0 ? patNoiseGrain(o) * 0.9 + 2 : 0);
  // the pattern's offset (hox, hoy: dragged, or kept on the page while the shape was drawn or resized) moves
  // the texture's start, never the area it covers: it is made over the box shifted back by the offset (spec
  // shifts it forward again), so it always fills the whole shape, with no seam where a tile would repeat
  const ox = o.hox || 0, oy = o.hoy || 0;
  const box = { x: b.x - lm - ox, y: b.y - lm - oy, w: b.w + 2 * lm, h: b.h + 2 * lm };
  const tonal = TONAL.has(kind) && o.hlum > 0;
  const shapeKey = kind === 'engrave' ? (o.type === 'bezier' ? JSON.stringify([o.nodes, o.parts, o.closed]) : o.type) : '';
  const key = JSON.stringify([kind, color, o.hgap || 10, o.hw || 0, o.hsd || 1, r2(box.w), r2(box.h), textureDetail(), shapeKey,
    tonal ? [o.hlum, o.hlk, o.hlpts, o.hlang, r2(ox), r2(oy), o.type === 'bezier' ? 0 : r2(b.w) + 'x' + r2(b.h)] : 0, kind === 'engrave' ? [r2(ox), r2(oy)] : 0]);
  let t = texCache.get(key);
  if (!t) {
    // made relative to the box's corner (the tone and the outline brought there too), so moving the shape reuses it
    const outline = kind === 'engrave' ? texOutline(o, b) : null;
    const job = { kind, opts: { box: { x: 0, y: 0, w: box.w, h: box.h }, g: o.hgap || 10, hw: o.hw || 0, color, seed: o.hsd || 1,
      outline: outline && outline.map((P) => P.map(([x, y]) => [x - ox - box.x, y - oy - box.y])) },
    tone: tonal ? texTone(o) : null, shift: [box.x + ox, box.y + oy] };
    // on the screen, a big texture is made in the background (texture-worker.js): the light one shows meanwhile
    t = textureDetail() === 'full' && drawingScreen() && texWorker(job, key, o.id) ? null : textureFromJob(job);
    if (!t) {
      const lkey = key.replace('"full"', '"lite"');
      t = texCache.get(lkey);
      if (!t) {
        const keep = textureDetail();
        setTextureDetail('lite');
        try { t = textureFromJob(job); } finally { setTextureDetail(keep); }
        t = texNamed({ ...t, dx: t.x, dy: t.y }, lkey);
        texCache.set(lkey, t);
      }
    } else {
      t = texNamed({ ...t, dx: t.x, dy: t.y }, key);
      if (texCache.size > 200) texCache.clear();
      texCache.set(key, t);
    }
  }
  if (cacheLog) logCache('tex', key, t);
  if (o.id) { lastTex.set(o.id, { ...t, kind, dx: t.dx - lm, dy: t.dy - lm }); if (lastTex.size > 500) lastTex.clear(); }
  return { ...t, x: box.x + t.dx, y: box.y + t.dy };
}

export function spec(o, img = null) {
  // a mask (shown with `mks`, or while it is edited): only its stroke
  if (o.mask) o = { ...o, fill: 'none', hatch: 'solid', hcol: '', grad: 'none', hlum: 0 };
  const paintA = {
    stroke: o.stroke,
    'stroke-width': o.sw,
    fill: o.fill,
    'stroke-dasharray': dashArray(o),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  const els = [];
  let under = null; // background that goes under the pattern
  let lumMask = false; // tiling with light and shade (o.hlum): the gradient layer goes on top of the pattern
  let textLegacy = false; // text/formula in the usual format: everything in the stroke color
  const fl = canFill(o) ? fillLayers(o) : null;
  // Formula: the MathJax drawing has its own units (1000 per "em"); gradient, pattern and
  // outline go in that inner space. inner takes the object's space (px) to it.
  const inner = o.type === 'tex' ? [1000 / o.size, 0, 0, 1000 / o.size, -(o.x * 1000) / o.size, -(o.y * 1000) / o.size] : null;
  if (fl) {
    paintA.fill = fl.base;
    if (fl.grad) {
      // Gradient: a <linearGradient>/<radialGradient> of the object itself
      let gg = gradGeom(o, fl.grad);
      if (inner) gg = innerGeom(gg, inner);
      const stops = [['stop', { offset: 0, 'stop-color': fl.base }, []], ['stop', { offset: 1, 'stop-color': fl.c2 }, []]];
      const a = fl.grad === 'radial'
        ? { id: `g-${o.id}`, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: 1, gradientTransform: `matrix(${gg.m.map((v) => +v.toFixed(4)).join(' ')})` }
        : { id: `g-${o.id}`, gradientUnits: 'userSpaceOnUse', x1: r2(gg.x1), y1: r2(gg.y1), x2: r2(gg.x2), y2: r2(gg.y2) };
      els.push({ tag: fl.grad === 'radial' ? 'radialGradient' : 'linearGradient', defs: true, geo: [], a, tree: stops, grad: { kind: fl.grad, c1: fl.base, c2: fl.c2, ...gg } });
      paintA.fill = `url(#g-${o.id})`;
    }
    const tp = fl.pat === 'tile' ? tilePattern(o.htl) : null;
    if (fl.pat === 'tile' && tp) {
      // Tiling: the cell of the lattice, a square of side TILE_G in the pattern's space, taken to the
      // drawing by the lattice vectors (scaled by hts); anchored at the object's corner like the hatchings.
      const k = o.hts || 1, P = [tp.P[0] * k, tp.P[1] * k, tp.P[2] * k, tp.P[3] * k, patOrigin(o, 'x'), patOrigin(o, 'y')];
      els.push({
        tag: 'pattern', defs: true, geo: [],
        a: { id: `h-${o.id}`, patternUnits: 'userSpaceOnUse', width: TILE_G, height: TILE_G, patternTransform: `matrix(${(inner ? matMul(inner, P) : P).map((v) => +v.toFixed(6)).join(' ')})` },
        tree: tp.tree,
      });
      if (fl.base !== 'none') under = paintA.fill;
      paintA.fill = `url(#h-${o.id})`;
      if (o.hlum > 0) lumMask = lumLayer(o, els, inner, tileWhite(tp), TILE_G);
    } else if (fl.pat && isTexture(fl.pat)) {
      // Texture: drawn once over the whole shape (one tile as big as the shape, see textures.js); anchored at its box
      const tx = textureOf(o, fl.pat, fl.pcol), T = [1, 0, 0, 1, tx.x + (o.hox || 0), tx.y + (o.hoy || 0)];
      els.push({
        tag: 'pattern', defs: true, geo: [], tex: true,
        a: { id: `h-${o.id}`, patternUnits: 'userSpaceOnUse', width: r2(tx.side), height: r2(tx.side), patternTransform: `matrix(${(inner ? matMul(inner, T) : T).map((v) => +v.toFixed(5)).join(' ')})` },
        tree: tx.tree,
      });
      if (fl.base !== 'none') under = paintA.fill;
      paintA.fill = `url(#h-${o.id})`;
      // (the tonal textures take the light and shade as their tone: more or bigger pieces where darker)
      if (o.hlum > 0 && (!TONAL.has(fl.pat) || tx.preview)) lumMask = lumLayer(o, els, inner, texWhite(tx.tree), r2(tx.side));
    } else if (fl.pat && fl.pat !== 'tile') {
      // Pattern: a <pattern> of the object itself, anchored at its corner (moves and rotates along).
      const g = o.hgap || 10;
      els.push({
        tag: 'pattern', defs: true, geo: [],
        a: {
          id: `h-${o.id}`, patternUnits: 'userSpaceOnUse', width: g, height: g,
          patternTransform: inner ? `matrix(${matMul(inner, [1, 0, 0, 1, patOrigin(o, 'x'), patOrigin(o, 'y')]).map((v) => +v.toFixed(5)).join(' ')})` : `translate(${r2(patOrigin(o, 'x'))} ${r2(patOrigin(o, 'y'))})`,
        },
        tree: hatchTile(fl.pat, g, fl.pcol, o.hw),
      });
      if (fl.base !== 'none') under = paintA.fill;
      paintA.fill = `url(#h-${o.id})`;
      if (o.hlum > 0) lumMask = lumLayer(o, els, inner, hatchTile(fl.pat, g, '#ffffff', o.hw), g, fl.pcol);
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
    case 'path': {
      const nib = nibOf(o);
      if (nib === 'round') { els.push({ tag: 'path', a: { d: smoothPath(pathPoints(o)), ...paintA, fill: 'none' }, geo: ['d'] }); break; }
      // stroke with a tip: its outline, filled in the stroke color (the fountain pen gets a very
      // thin stroke around it, so the sideways nib doesn't disappear)
      const hair = nib === 'fountain' ? r2(Math.max(0.3, o.sw * 0.1)) : null;
      els.push({
        tag: 'path', solid: true,
        a: { d: nibOutline(o), fill: o.stroke, stroke: hair ? o.stroke : 'none', 'stroke-width': hair, 'stroke-dasharray': 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
        geo: ['d'],
      });
      break;
    }
    case 'bezier':
      els.push({ tag: 'path', a: { d: bezierPath(bezierNodes(o), o.closed, o.parts), ...paintA, fill: o.closed ? paintA.fill : 'none' }, geo: ['d'] });
      break;
    case 'line': {
      const cv = lineCurve(o);
      els.push(...(o.thick > 0 && cv.len > 0.5 ? thickArrow(o, cv, paintA) : thinLine(o, cv, paintA)));
      break;
    }
    case 'text': {
      // with a lens: the letters as outlines (from the browser's font files, see setTextOutliner), so they can
      // bend. Painted like the letters. Until the fonts are read (or with no outliner: Node), the text stays straight.
      const od = bentByLens(o) && textOutliner ? textOutliner(o) : null;
      if (od) {
        const tq = textPaint(o, fl), owq = tq.ow * o.size, dq = tq.outline ? dashArray({ dash: o.dash, dl: o.dl, dg: o.dg, sw: owq }) : 'none';
        els.push({
          tag: 'path', geo: ['d'], mathPath: true, textOutline: true,
          a: {
            d: od, fill: tq.legacy ? tq.color : paintA.fill, stroke: tq.outline ? o.stroke : 'none', 'stroke-width': tq.outline ? r2(owq) : null,
            'stroke-dasharray': dq !== 'none' ? dq : null, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
          },
        });
        if (tq.legacy) { under = null; textLegacy = true; }
        break;
      }
      // x: where the line is anchored (text-anchor); lx: where it starts (PDF/EPS)
      // (a text with formulas: each run of letters at its own place, from the start; the formulas apart, below)
      const lay = textLayout(o);
      const lines = lay.rich
        ? lay.runs.flatMap((rs, i) => rs.filter((r) => r.s !== undefined).map((r) => ({ x: r2(r.x), y: r2(lay.ys[i]), t: r.s })))
        : lay.lines.map((t, i) => ({ x: r2(lay.ax), y: r2(lay.ys[i]), t, ...(lay.k ? { lx: r2(lay.xs[i]), al: lay.al } : {}) }));
      const tp = textPaint(o, fl), f = textFont(o), ow = tp.ow * o.size;
      els.push({
        tag: 'text',
        // everything always written (also 'normal' and null): the screen reuses the element
        a: {
          'font-size': r2(o.size), 'font-family': FONT_FAMILIES[f.family], 'font-weight': f.bold ? 'bold' : 'normal', 'font-style': f.italic ? 'italic' : 'normal',
          fill: tp.legacy ? tp.color : paintA.fill, style: 'white-space:pre', 'text-anchor': lay.k && !lay.rich ? (lay.k === 1 ? 'end' : 'middle') : null,
          stroke: tp.outline ? o.stroke : null, 'stroke-width': tp.outline ? r2(ow) : null,
          'stroke-dasharray': tp.outline && dashArray({ dash: o.dash, dl: o.dl, dg: o.dg, sw: ow }) !== 'none' ? dashArray({ dash: o.dash, dl: o.dl, dg: o.dg, sw: ow }) : null,
          'stroke-linejoin': tp.outline ? 'round' : null, 'stroke-linecap': tp.outline ? 'round' : null,
        },
        geo: [],
        lines,
      });
      // the formulas: the MathJax drawing on the baseline. A plain text: in the letter color.
      // With a fill or outline: each formula becomes a single path in the text's own space (px),
      // painted exactly like the letters, so the gradient, the pattern and the outline run across
      // the whole sentence, formulas included
      if (lay.rich) {
        const k = o.size / 1000;
        lay.runs.forEach((rs, i) => {
          for (const r of rs) {
            if (!r.mj) continue;
            const d = tp.legacy ? '' : formulaPath(r.mj);
            if (d) {
              const dash = tp.outline ? dashArray({ dash: o.dash, dl: o.dl, dg: o.dg, sw: ow }) : 'none';
              els.push({
                tag: 'path', math: r.m, mathPath: true, geo: ['d'],
                a: {
                  d: placePath(d, r.x, lay.ys[i] + r.mj.vb[1] * k, k), fill: paintA.fill,
                  stroke: tp.outline ? o.stroke : 'none', 'stroke-width': tp.outline ? r2(ow) : null,
                  'stroke-dasharray': dash !== 'none' ? dash : null, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
                },
              });
              continue;
            }
            const color = mathColor(o, fl);
            els.push({ tag: 'g', math: r.m, a: { transform: `translate(${r2(r.x)} ${r2(lay.ys[i])}) scale(${+k.toFixed(6)}) translate(${-r.mj.vb[0]} 0)`, fill: color, stroke: color, 'stroke-width': 0 }, geo: [], tree: r.mj.n });
          }
        });
      }
      if (tp.legacy) { under = null; textLegacy = true; }
      break;
    }
    case 'image': {
      // the image stretched over the box; the frame is a stroke-only rectangle, on top. The opacity
      // goes on each part (and not on a group): the translucent frame paints over the image of the
      // the same way in SVG, PDF and EPS
      const im = img && img(o.img), x = r2(o.x), y = r2(o.y), w = r2(o.w), h = r2(o.h), op = o.op < 1 ? o.op : 1;
      const mesh = imageMesh(o);
      if (mesh) {
        // bent by a lens: the image once (in defs), then each triangle of the mesh shows it taken by that
        // triangle's map and cut to it (see imageMesh). One group carries the opacity (the triangles overlap
        // a hair, so they must not each be translucent).
        els.push({ tag: 'g', geo: [], a: { opacity: op < 1 ? op : null }, tree: meshTree(o, mesh, im ? im.href : null) });
        if (o.stroke !== 'none' && o.sw > 0) {
          const fo = (o.fo ?? 1) * op, lens = lensOf(o);
          els.push({ tag: 'rect', a: { x, y, width: w, height: h, ...paintA, fill: 'none', 'stroke-opacity': fo < 1 ? +fo.toFixed(4) : null }, geo: ['x', 'y', 'width', 'height'] });
          warpEls(els, lens.map, lens.b, lens.n, lens.per);
        }
        return { opacity: undefined, transform: o.rot ? `rotate(${r2(o.rot)} ${r2(o.x + o.w / 2)} ${r2(o.y + o.h / 2)})` : undefined, els };
      }
      els.push({
        tag: 'image', box: true, geo: [],
        a: {
          x, y, width: w, height: h, href: im ? im.href : null, preserveAspectRatio: 'none',
          transform: o.flip ? `matrix(-1 0 0 1 ${r2(2 * o.x + o.w)} 0)` : null, opacity: op < 1 ? op : null,
        },
      });
      if (o.stroke !== 'none' && o.sw > 0) {
        const fo = (o.fo ?? 1) * op;
        els.push({ tag: 'rect', a: { x, y, width: w, height: h, ...paintA, fill: 'none', 'stroke-opacity': fo < 1 ? +fo.toFixed(4) : null }, geo: ['x', 'y', 'width', 'height'] });
      }
      return { opacity: undefined, transform: o.rot ? `rotate(${r2(o.rot)} ${r2(o.x + o.w / 2)} ${r2(o.y + o.h / 2)})` : undefined, els };
    }
    case 'tex': {
      // like text (see textPaint): without fill or outline, the whole formula in the stroke
      // color (the MathJax drawing as it came); with them, the formula becomes a single path, in its own
      // space (1000 per "em", from the corner), painted like a shape: that way the gradient and the
      // pattern run across the whole formula (inside the MathJax drawing each symbol has its own space)
      // (with a lens, the formula always becomes a path, so it can bend: in its single color if plain)
      const tp = textPaint(o, fl), d = tp.legacy && !bentByLens(o) ? '' : formulaPath(o.mj);
      const place = `translate(${r2(o.x)} ${r2(o.y)}) scale(${+(o.size / 1000).toFixed(6)})`;
      if (!d) {
        const color = tp.legacy ? tp.color : o.stroke === 'none' ? '#1e1e1e' : o.stroke;
        els.push({ tag: 'g', a: { transform: `${place} translate(${-o.mj.vb[0]} ${-o.mj.vb[1]})`, fill: color, stroke: color, 'stroke-width': 0 }, geo: [], tree: o.mj.n });
        under = null;
        textLegacy = true;
        break;
      }
      const ow = tp.ow * 1000, dash = tp.outline ? dashArray({ dash: o.dash, dl: o.dl, dg: o.dg, sw: ow }) : 'none';
      if (tp.legacy) { under = null; textLegacy = true; }
      els.push({
        tag: 'path',
        a: {
          transform: place, d, fill: tp.legacy ? tp.color : paintA.fill,
          stroke: tp.outline ? o.stroke : 'none', 'stroke-width': tp.outline ? r2(ow) : null,
          'stroke-dasharray': dash !== 'none' ? dash : null,
          'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        },
        geo: ['d', 'transform'],
      });
      break;
    }
  }
  // the lens: every outline becomes a bent path (before the copies below are made from them)
  const lens = lensOf(o);
  if (lens) {
    warpEls(els, lens.map, lens.b, lens.n);
    // a formula's gradient and pattern were made in its inner space (1000 per em), and its outline is now in px
    // (warpEls took its transform into the points): they move to px too
    if (inner) {
      const place = [o.size / 1000, 0, 0, o.size / 1000, o.x, o.y], mat = (m) => `matrix(${m.map((v) => +v.toFixed(6)).join(' ')})`;
      for (const e of els) {
        if (!e.defs) {
          // (the outline's width and dashes were in the inner space as well)
          const k = o.size / 1000, sw = e.a && e.a['stroke-width'], da = e.a && e.a['stroke-dasharray'];
          if (e.tag === 'path' && sw > 0) e.a = { ...e.a, 'stroke-width': +(sw * k).toFixed(3), ...(da && da !== 'none' ? { 'stroke-dasharray': String(da).split(/[\s,]+/).map((v) => +(v * k).toFixed(3)).join(' ') } : {}) };
          continue;
        }
        if (e.tag === 'pattern') e.a = { ...e.a, patternTransform: mat(matMul(place, parseMatrix(e.a.patternTransform))) };
        else if (/Gradient$/.test(e.tag)) e.a = { ...e.a, gradientTransform: mat(matMul(place, parseMatrix(e.a.gradientTransform))) };
      }
    }
    // the patterns bend too: their tiles laid out over the object and bent (see bendPattern)
    for (const e of els) {
      if (!e.defs || e.tag !== 'pattern') continue;
      // (a thick line's body reaches lineMargin beyond the box of its middle line: the tiles must cover it too)
      const lb = localBox(o), lm = o.type === 'line' ? lineMargin(o) : 0;
      const pb = lm ? { x: lb.x - lm, y: lb.y - lm, w: lb.w + 2 * lm, h: lb.h + 2 * lm } : lb;
      // (kept: the same tile, box and lenses give the same bent pattern, e.g. while a gradient is dragged)
      // (with pattern noise too: one bending by both, the noise first, as part of the pattern; the noise after the
      // lens would work on the bent tile within the unbent box: white seams where the lens took the pattern past it)
      const nz = o.pnz > 0 ? patNoise(o, pb) : null;
      // (a curve's points are kept relative to its box too: the dew and pores look at its outline)
      const shape = o.type === 'bezier' ? [(o.nodes || []).map((v, i) => +(v - (i % 2 ? pb.y : pb.x)).toFixed(3)), o.parts, o.closed] : o.type;
      const key = JSON.stringify([relKey(e.a, pb), o.wp, o.gw, o.sf, shape, lens.n, lens.per, nz && [nz.sf, nz.per]]) + '|' + (e.tree.length > 400 ? texKeyOf(e.tree) : JSON.stringify(e.tree));
      let r = lensPatCache.get(key);
      if (r === undefined) {
        r = nz
          ? bendRel(e.a, e.tree, (x, y) => lens.map(...nz.map(x, y)), lens.b, lens.n, nz.lb, Math.max(lens.per || 0, nz.per), pb, !!e.tex)
          : bendRel(e.a, e.tree, lens.map, lens.b, lens.n, pb, lens.per, pb, !!e.tex);
        if (lensPatCache.size > 60) lensPatCache.clear();
        lensPatCache.set(key, r);
      }
      logCache('lens', key, r);
      if (r) { e.a = bentAt(r, pb); e.tree = r.tree; e.bent = true; if (nz) e.noised = true; }
    }
  }
  // noise on the pattern only (pnz, png): its tiles laid out over the object and bent by a noise, like a lens does,
  // but the outline stays as it is. Nothing at all without it (the usual repeating pattern)
  if (o.pnz > 0) {
    const lb = localBox(o), lm = o.type === 'line' ? lineMargin(o) : 0, pb = lm ? { x: lb.x - lm, y: lb.y - lm, w: lb.w + 2 * lm, h: lb.h + 2 * lm } : lb;
    for (const e of els) if (e.defs && e.tag === 'pattern' && !e.noised) noisyPattern(e, o, pb);
  }
  if (lumMask) {
    // light and shade over a tiling: the shape again, above the pattern, filled with the white-black
    // gradient and masked by the motif (the mask holds the shape filled with the white pattern)
    const i = els.findIndex((e) => !e.defs);
    if (i >= 0 && !els[i].lines) {
      const e = els[i], geoA = { ...e.a, fill: `url(#hm-${o.id})`, stroke: 'none', 'stroke-width': null, 'stroke-dasharray': null };
      els.splice(i, 0, { tag: 'mask', defs: true, geo: [], a: { id: `m-${o.id}`, maskUnits: 'userSpaceOnUse', x: -1e6, y: -1e6, width: 2e6, height: 2e6 }, tree: [[e.tag, geoA, e.tree || []]] });
      const layer = { tag: e.tag, a: { ...e.a, fill: `url(#hl-${o.id})`, stroke: 'none', 'stroke-width': null, 'stroke-dasharray': null, mask: `url(#m-${o.id})` }, geo: e.geo, ...(e.tree ? { tree: e.tree } : {}), lum: true };
      // a hatching's own tinted layer: it replaces the plain pattern, under the shape's outline
      if (lumMask === 'own') { e.a.fill = 'none'; els.splice(i + 1, 0, layer); }
      else {
        // the layer goes above the pattern but under the outline (a thick stroke would show the light motif through it)
        const outline = e.a.stroke && e.a.stroke !== 'none' ? [{ tag: e.tag, a: { ...e.a, fill: 'none' }, geo: e.geo, ...(e.tree ? { tree: e.tree } : {}), lum: true }] : [];
        if (outline.length) e.a = { ...e.a, stroke: 'none' };
        els.splice(i + 2, 0, layer, ...outline);
      }
    }
  }
  if (under) {
    // background and pattern together: the same shape twice, first the background (no stroke), then the pattern with the stroke
    // (a text with formulas: the letters and every formula path, all backgrounds first)
    const i = els.findIndex((e) => !e.defs), j = els.findIndex((e) => !e.defs && !e.lum);
    const base = i < 0 ? [] : o.type === 'text' ? els.filter((e) => !e.defs && (e.lines || e.mathPath)) : [els[j]];
    if (i >= 0) els.splice(i, 0, ...base.map((e) => ({ tag: e.tag, a: { ...e.a, fill: under, stroke: 'none', 'stroke-width': null, 'stroke-dasharray': null }, geo: e.geo, ...(e.lines ? { lines: e.lines } : {}), ...(e.tree ? { tree: e.tree } : {}), ...(e.math ? { math: e.math } : {}), under: true })));
  }
  // a surface lens's drops or pores, on top (only on shapes that have an inside: filled ones)
  if (hasSurface(o) && o.sf[0] !== 0 && (o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && o.closed))) {
    const lb = localBox(o);
    els.push(...surfaceDeco(o.sf, lb, surfInside(o, lb)));
  }
  let transform;
  if (o.rot && o.type !== 'line') {
    const c = boxCenter(localBox(o));
    transform = `rotate(${r2(o.rot)} ${r2(c.x)} ${r2(c.y)})`;
  }
  // Separate opacities (so, fa, pa). Without a fill (or text in the usual format, which is
  // all in the stroke color) the object is stroke only: the stroke's goes on the whole group, like `op` (the line and
  // the arrow heads don't darken where they meet). With a fill, each part takes its own:
  // the stroke stroke-opacity, the background and the pattern fill-opacity.
  const SO = o.so ?? 1, FA = o.fa ?? 1, PA = o.pa ?? 1, al = (v) => (v < 1 ? +v.toFixed(4) : null);
  let gop = o.op < 1 ? o.op : 1;
  const whole = !fl || (fl.base === 'none' && !fl.pat) || textLegacy;
  if (whole) gop *= SO;
  for (const e of els) {
    if (e.defs || e.deco) continue; // (a surface lens's drops and pores keep their own)
    // (always written, also null: the screen reuses the element)
    Object.assign(e.a, whole ? { 'stroke-opacity': null, 'fill-opacity': null } : { 'stroke-opacity': al(SO), 'fill-opacity': al(fl.pat && !e.under ? PA : FA) });
  }
  return { opacity: gop < 1 ? +gop.toFixed(4) : undefined, transform, els };
}

// members = false: without the shapes kept inside a combined shape (they don't appear
// in the drawing or in the exports; only the result)
export function sortedObjects(doc, members = false) {
  const by = new Map(doc.layers.map((l) => [l.id, []]));
  for (const id in doc.objects) {
    const o = doc.objects[id];
    if ((o.cmp || o.tl || isMask(o)) && !members) continue; // (a mask is never printed: its outline is for the screen only)
    const arr = by.get(o.layer);
    if (arr) arr.push(o);
  }
  for (const arr of by.values()) arr.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
  return by;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const attrText = (a) => {
  let out = '';
  for (const k in a) if (a[k] !== null && a[k] !== undefined) out += ` ${k}="${esc(a[k])}"`;
  return out;
};
export const treeText = ([tag, a, kids]) =>
  typeof kids === 'string' ? `<${tag}${attrText(a)}>${esc(kids)}</${tag}>`
    : kids.length ? `<${tag}${attrText(a)}>${kids.map(treeText).join('')}</${tag}>` : `<${tag}${attrText(a)}/>`;

// The whole drawing as an SVG file (levels become <g>, which Inkscape reads as layers).
// The box of what is exported: everything visible, plus a margin, in whole numbers.
// It is the same for all formats (SVG, PDF, EPS, PNG, JPG), so they have the same size.
const cutBox = (a, c) => {
  if (!a || !c) return null;
  const x = Math.max(a.x, c.x), y = Math.max(a.y, c.y), X = Math.min(a.x + a.w, c.x + c.w), Y = Math.min(a.y + a.h, c.y + c.h);
  return X > x && Y > y ? { x, y, w: X - x, h: Y - y } : null;
};
const segsBox = (segs) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of segs) for (let i = 1; i + 1 < g.length; i += 2) { x0 = Math.min(x0, g[i]); x1 = Math.max(x1, g[i]); y0 = Math.min(y0, g[i + 1]); y1 = Math.max(y1, g[i + 1]); }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
};
export function drawingBox(doc, margin = 20) {
  const by = sortedObjects(doc);
  let box = null;
  for (const l of doc.layers) {
    if (!l.visible) continue;
    for (const o of by.get(l.id)) {
      let b = aabb(o);
      // what a positive mask hides doesn't count (the box of the mask's outline)
      for (const k of masksOf(doc, o)) if (k.mask === 'in') b = cutBox(b, segsBox(maskSegs(k)));
      if (!b) continue;
      const m = o.type === 'text' || o.type === 'tex' ? (o.ow > 0 && o.stroke !== 'none' ? (o.ow * o.size) / 2 : 0) : o.type === 'line' ? lineMargin(o) : o.type === 'image' && o.stroke === 'none' ? 0 : o.sw / 2;
      box = unionBox(box, { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
    }
  }
  if (!box) box = { x: 0, y: 0, w: 100, h: 100 };
  return { x: Math.floor(box.x - margin), y: Math.floor(box.y - margin), w: Math.ceil(box.w + 2 * margin), h: Math.ceil(box.h + 2 * margin) };
}

// fontCSS: @font-face rules (with the files inside, as data:) for the fonts that come with the editor,
// so the SVG shows the same letter anywhere (and in the PNG, which is painted from it)
export function toSVG(doc, opts = {}) { return withTileDoc(doc, () => toSVG0(doc, opts)); }
function toSVG0(doc, { margin = 20, fontCSS = '' } = {}) {
  const by = sortedObjects(doc), img = imageLookup(doc);
  const { x, y, w, h } = drawingBox(doc, margin);
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">`,
  ];
  if (fontCSS) out.push(`  <defs><style>${fontCSS}</style></defs>`);
  // chosen background: a page-sized rectangle, before everything (outside the levels)
  const bg = docBg(doc);
  if (bg && bg !== 'none') out.push(`  <rect id="background" x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}"/>`);
  doc.layers.forEach((l, li) => {
    // level 1 is the front one, that is, the last to be drawn
    out.push(`  <g id="level-${esc(l.id)}" inkscape:groupmode="layer" inkscape:label="Level ${doc.layers.length - li}"${l.visible ? '' : ' display="none"'}>`);
    // open groups: neighboring objects of the same group go inside a <g> (nested groups, nested <g>)
    let open = [];
    const pad = () => '    ' + '  '.repeat(Math.max(0, open.length - 1)); // (one level: as before nesting)
    for (const o of by.get(l.id)) {
      const want = gParts(o.group);
      let k = 0;
      while (k < open.length && k < want.length && open[k] === want[k]) k++;
      while (open.length > k) { open.pop(); out.push(pad() + '</g>'); }
      while (open.length < want.length) { out.push(pad() + `<g data-group="${esc(want[open.length])}">`); open.push(want[open.length]); }
      // masks: one <g clip-path> per mask around the object, outer first, in the drawing's space (no transform)
      const s = spec(o, img), mk = maskClips(o, masksOf(doc, o), null, true);
      const ga = (s.opacity !== undefined ? ` opacity="${s.opacity}"` : '') + (s.transform ? ` transform="${s.transform}"` : '');
      const parts = s.els.map((e) => {
        const attrs = attrText(e.a);
        if (e.tree) return `<${e.tag}${attrs}>${e.tree.map(treeText).join('')}</${e.tag}>`;
        if (e.lines) {
          return `<text${attrs}>${e.lines.map((t) => `<tspan x="${t.x}" y="${t.y}">${esc(t.t)}</tspan>`).join('')}</text>`;
        }
        return `<${e.tag}${attrs}/>`;
      });
      let body = ga || parts.length > 1 ? `<g${ga}>${parts.join('')}</g>` : parts[0];
      if (mk) body = `<defs>${mk.defs.map(treeText).join('')}</defs>` + mk.urls.reduceRight((inner, u) => `<g ${u.a}="${u.url}">${inner}</g>`, body);
      out.push(pad() + body);
    }
    while (open.length) { open.pop(); out.push(pad() + '</g>'); }
    out.push('  </g>');
  });
  out.push('</svg>', '');
  // images (and the mesh of a bent image) link their picture with xlink:href: Inkscape 1.2 and other older
  // readers ignore a plain href (SVG 2); browsers read both. (The screen keeps href: it sets attributes one by one.)
  return out.join('\n').replace(/<(image|use)( [^>]*?)? href="/g, '<$1$2 xlink:href="');
}
