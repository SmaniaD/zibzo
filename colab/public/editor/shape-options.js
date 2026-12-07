// shape-options.js — shape options: arrows, corners, letters, polygon and text turning into shapes
// (moved out of app.js; the parts connect through import/export, see app.js)

import { store } from '../ui.js';
import { LINE_HEIGHT, bentByLens, bezBox, boxCenter, fillLayers, gradBox, gradPts, isMask, lensCarry, localBox, rotatePoint, setTextOutliner, textFont, textLayout, textPaint } from '../shared.js';
import { enterNodeEdit, hasPoints } from './bezier.js';
import { formulaPieces, strGlyphs, textGlyphs } from '../export.js';
import { hasSurface } from '../surface.js';
import { selUnits } from './info-panel.js';
import { keepAllAway, panelBack } from './keep-away.js';
import { S, panels, r2, uid } from './state.js';
import { hasUnits } from './groups.js';
import { isTexty, loadFont, renderAll } from './render.js';
import { beginTx, clone, convertible, curveOps, exec, isPoly, isStar, pick, sidesPatch, transient } from './ops.js';
import { select, selected } from './selection.js';
import { styleFor } from './commands.js';
import { toast } from './chips.js';

// ---- arrows: what the Info panel chooses
// sides: 'end' | 'start' | 'both' | 'none'; head: head shape; thick: thick arrow (body
// with outline and fill, width tw); bend: curvature (0 straight, 0.3 curved, 1.2 circular);
// hs: head size relative to the stroke (1 = normal)

const arrowProps = () => {
  const A = S.arrow;
  return {
    h1: A.sides === 'start' || A.sides === 'both' ? A.head : 'none',
    h2: A.sides === 'end' || A.sides === 'both' ? A.head : 'none',
    bend: A.bend, thick: A.thick ? A.tw : 0,
    ...(A.hs !== 1 ? { hs: A.hs } : {}),
  };
};

// style of a new object; the arrow takes the Info panel options (the thick one also the fill)
export function lineStyle(tool, type) {
  if (tool === 'polygon' || tool === 'star') return styleFor('rect'); // closed shape: accepts a fill
  if (type === 'rect' && S.rect.rr > 0) return { ...styleFor(type), rr: S.rect.rr };
  if (tool !== 'arrow') return styleFor(type);
  return { ...styleFor(S.arrow.thick ? 'rect' : 'line'), ...arrowProps() };
}

// (S.ui.arrowTx: see the state, up above)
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

// (S.ui.rectTx: see the state, up above)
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
// only what differs from the default goes into the new object
export const textStyleNew = () => ({ ...(S.text.font !== 'sans' ? { font: S.text.font } : {}), ...(S.text.bold ? { bold: true } : {}), ...(S.text.italic ? { italic: true } : {}), ...(S.text.al === 'c' || S.text.al === 'r' ? { al: S.text.al } : {}) });
// Alignment of the selected texts (and of the next ones). The box stays where it is; the lines
// line up inside it.
export function setTextAlign(al) {
  S.text.al = al;
  store.set('text', S.text);
  const ops = selected().filter((o) => o.type === 'text' && (o.al || 'l') !== al).map((o) => ({ k: 'set', id: o.id, p: { al } }));
  if (ops.length) exec(ops);
  panels.info?.refresh();
}
// Wrapping on: the text gets a wrap width equal to its box now (nothing moves; drag a side
// handle to change it). Off: only the typed line breaks remain.
export function setTextWrap(on) {
  const ops = selected().filter((o) => o.type === 'text' && (o.tw > 0) !== on)
    .map((o) => ({ k: 'set', id: o.id, p: { tw: on ? Math.max(o.size, Math.ceil(Math.max(localBox(o).w, textLayout(o).W)) + 1) : 0 } }));
  if (ops.length) exec(ops);
  panels.info?.refresh();
}
export function setTextStyle(key, val) {
  S.text[key] = val;
  store.set('text', S.text);
  const ops = selected().filter((o) => o.type === 'text' && textFont(o)[key === 'font' ? 'family' : key] !== val).map((o) => ({ k: 'set', id: o.id, p: { [key]: val } }));
  if (ops.length) exec(ops);
  panels.info?.refresh();
}
export const SIDES_MAX = 24; // the bar goes up to here
const starMode = () => infoKind() === 'star';

let polyTx = null, polyBase0 = null;
// what: 'n' = sides/points, 'k' = star depth
export function setSides(n, phase = 'set', what = 'n') {
  const st = starMode();
  if (st) { S.star[what] = n; store.set('star', S.star); } else { S.poly.n = n; store.set('poly', S.poly); }
  const polys = selected().filter(st ? isStar : isPoly);
  // while dragging, each value comes from the polygon as it was at the start (no accumulated rounding)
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

// "Convert to shape" button in the Info panel
export function convertSelection() {
  const list = selected().filter(convertible);
  if (!list.length) return;
  if (!exec(list.flatMap(curveOps))) return;
  if (list.length === 1) return enterNodeEdit(list[0].id);
  select(list.map((o) => o.id));
  toast(`${list.length} shapes are now editable curves: double-tap one to edit its points`);
}

// ---- text -> shapes: each letter becomes an outline (Bézier curve), with the same design as the PDF
// (the same fonts and widths). The whole text becomes a single curve (with the letters' holes), so the
// gradient runs across the letters as before; text too long for one curve becomes several,
// grouped. The style goes along: fill, gradient, pattern and letter outline.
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

// ---- the letters of a text as one path, right away (no waiting), for the lens (shared.js bends it). The font
// files are read the first time: until then the text stays straight, and the drawing is redrawn once they are in.
const readyFonts = new Map(); // file -> the font read (or null, if it failed)
const segsD = (segs) => segs.map((g) => g[0] + g.slice(1).map((v) => +v.toFixed(2)).join(' ')).join('');
function outlineParts(o) {
  const lay = textLayout(o), k = o.size / 1000, parts = []; // {x, y, glyphs} and {d}
  if (lay.rich) {
    lay.runs.forEach((rs, i) => {
      for (const r of rs) {
        if (r.mj) { for (const pc of formulaPieces({ mj: r.mj, size: o.size, x: r.x, y: lay.ys[i] + r.mj.vb[1] * k })) parts.push({ d: segsD(pc.segs) }); continue; }
        parts.push({ x: r.x, y: lay.ys[i], glyphs: strGlyphs(o, r.s) });
      }
    });
  } else {
    textGlyphs(o).forEach((glyphs, i) => parts.push({ x: lay.xs[i], y: o.y + o.size * (0.92 + LINE_HEIGHT * i), glyphs }));
  }
  return parts;
}
const missingFonts = (parts) => [...new Set(parts.flatMap((p) => (p.glyphs || []).map((g) => g.file)))].filter((f) => !readyFonts.has(f));
const readFonts = (files) => Promise.all(files.map((f) => glyphFont(f).catch(() => null).then((font) => readyFonts.set(f, font))));
function textOutline(o) {
  const parts = outlineParts(o), missing = missingFonts(parts);
  if (missing.length) {
    readFonts(missing).then(renderAll);
    return null;
  }
  let d = '';
  for (const p of parts) {
    if (p.d) { d += p.d; continue; }
    let x = p.x;
    for (const { file, ch } of p.glyphs) {
      const f = readyFonts.get(file);
      if (!f) continue;
      const g = f.charToGlyph(ch);
      d += g.getPath(x, p.y, o.size).toPathData(2);
      x += ((g.advanceWidth || 0) * o.size) / f.unitsPerEm;
    }
  }
  return d || null;
}
// the font files of every text that is bent or masks, read (see textOutlinesReady in shared.js)
const outlinesReady = (doc) => readFonts([...new Set(Object.values(doc.objects || {})
  .filter((o) => o.type === 'text' && (bentByLens(o) || isMask(o))).flatMap((o) => missingFonts(outlineParts(o))))]);
setTextOutliner(textOutline, outlinesReady);

const MAX_NODES = 1900; // a curve holds at most 2000 nodes

// the outlines of an opentype.js path (M, L, C, Q, Z) as lists of nodes [x, y, in, out]
function glyphRings(cmds) {
  const rings = [];
  let pts = null, segs = null;
  const close = () => {
    if (!pts || pts.length < 2) { pts = null; return; }
    const a = pts[0], z = pts[pts.length - 1];
    if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-3) pts.pop(); // the last one returns to the start
    else segs.push([z[0], z[1], a[0], a[1]]); // close with a straight line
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

// the shapes of a text: ops to swap the text for them (null: nothing to draw)
// perLetter: one shape per letter, all in a group (the text's, if it was already in one)
export async function textShapeOps(o, perLetter = false) {
  // the letters, in the text's space before rotation; one list of outlines per letter (in a
  // formula, per piece of the MathJax drawing, with its own color, if any)
  const letters = [];
  if (o.type === 'tex') {
    for (const pc of formulaPieces(o)) {
      const cmds = pc.segs.map((g) => (g[0] === 'C' ? { type: 'C', x1: g[1], y1: g[2], x2: g[3], y2: g[4], x: g[5], y: g[6] } : g[0] === 'Z' ? { type: 'Z' } : { type: g[0], x: g[1], y: g[2] }));
      const rings = glyphRings(cmds);
      if (rings.length) letters.push({ rings, color: pc.color });
    }
  }
  const lay = o.type === 'tex' ? null : textLayout(o);
  // a text with formulas: its runs of letters (below) and its formulas, at their places
  const lines = o.type === 'tex' ? [] : lay.rich ? [] : textGlyphs(o);
  if (lay?.rich) {
    const k = o.size / 1000;
    for (let i = 0; i < lay.runs.length; i++) {
      for (const r of lay.runs[i]) {
        if (r.mj) {
          for (const pc of formulaPieces({ mj: r.mj, size: o.size, x: r.x, y: lay.ys[i] + r.mj.vb[1] * k })) {
            const cmds = pc.segs.map((g) => (g[0] === 'C' ? { type: 'C', x1: g[1], y1: g[2], x2: g[3], y2: g[4], x: g[5], y: g[6] } : g[0] === 'Z' ? { type: 'Z' } : { type: g[0], x: g[1], y: g[2] }));
            const rings = glyphRings(cmds);
            if (rings.length) letters.push({ rings, color: pc.color });
          }
          continue;
        }
        let x = r.x;
        for (const { file, ch } of strGlyphs(o, r.s)) {
          const f = await glyphFont(file);
          if (!f) continue;
          const g = f.charToGlyph(ch);
          const rings = glyphRings(g.getPath(x, lay.ys[i], o.size).commands);
          if (rings.length) letters.push({ rings, color: null });
          x += ((g.advanceWidth || 0) * o.size) / f.unitsPerEm;
        }
      }
    }
  }
  for (let i = 0; i < lines.length; i++) {
    let x = lay.xs[i]; // (aligned and wrapped like the text)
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
  // chunks of up to MAX_NODES nodes
  const pieces = [];
  let cur = null;
  const tp = textPaint(o);
  for (const { rings, color } of letters) {
    const n = rings.reduce((a, r) => a + r.length / 6, 0);
    // in the usual color, pieces of different colors (\color) don't merge
    const c = tp.legacy ? color || tp.color : null;
    if (!cur || perLetter || cur.color !== c || (cur.n + n > MAX_NODES && cur.n > 0) || cur.rings.length + rings.length > 1990) pieces.push((cur = { rings: [], n: 0, color: c }));
    cur.rings.push(...rings);
    cur.n += n;
  }
  // the style: what paints the letter now paints the shape
  const fl = fillLayers(o), rot = o.rot || 0, ct = boxCenter(localBox(o));
  const keep = pick(o, ['layer', 'z', 'group', 'grot', 'grots', 'slock', 'op', 'so', 'fa', 'pa', 'dash', 'dl', 'dg', 'cmp', 'bop', 'boff', 'tl']);
  const paint = tp.legacy
    // (the usual letter is painted in the stroke color, with its opacity, `so`: in the shape it becomes
    // the fill, so the opacity goes to the background, `fa`)
    ? { stroke: 'none', fill: tp.color, sw: DEFAULTS_SW, so: 1, fa: o.so ?? 1, pa: 1 }
    : {
      fill: o.fill, ...pick(o, ['grad', 'fill2', 'gang', 'hatch', 'hgap', 'hcol', 'hw', 'htl', 'hts', 'pfix', 'hlum', 'hlang', 'hlk', 'hox', 'hoy', 'hsd', 'pnz', 'png']),
      stroke: tp.outline ? o.stroke : 'none', sw: tp.outline ? Math.max(0.1, r2(tp.ow * o.size)) : DEFAULTS_SW,
    };
  // gradient: the ends, in px in the text's space (so they land in the same place in each chunk)
  let gAbs = null;
  if (!tp.legacy && fl.grad) {
    const B = gradBox(o), P = gradPts(o, fl.grad);
    gAbs = { kind: fl.grad, B, p1: { x: B.x + P[0] * B.w, y: B.y + P[1] * B.h }, p2: { x: B.x + P[2] * B.w, y: B.y + P[3] * B.h }, r: Math.hypot(P[2] - P[0], P[3] - P[1]) };
  }
  const R = (v) => rotatePoint(v, { x: 0, y: 0 }, rot);
  const group = pieces.length > 1 ? o.group || uid() : o.group;
  // a bent text: the shapes keep its bending (as one lens over all of them, see lensCarry)
  const lens = lensCarry(o), lb0 = localBox(o);
  const ops = [{ k: 'del', id: o.id }];
  pieces.forEach((pc, i) => {
    const T = pc.rings.flat();
    const parts = pc.rings.map((r) => r.length / 6);
    const b0 = bezBox(T, true, parts.length > 1 ? parts : undefined), c0 = boxCenter(b0);
    // same rotation, around the middle of the chunk: offset so it lands in the same place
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
        // radial: the same center. The radial gradient is an ellipse in the box's proportion, and the box of
        // a letter doesn't have the text's proportion: the radius is right in the direction where the text is much
        // larger than the chunk (horizontally, for a one-line letter), where the letters spread out.
        // (Before, the average of the two directions left the letters far from the center in the outer color.)
        const rr = gAbs.r * Math.max(gAbs.B.w / Math.max(b.w, 1), gAbs.B.h / Math.max(b.h, 1));
        n.gpts = [u1, v1, u1 + rr, v1].map((v) => +v.toFixed(4));
      }
      if (n.gpts.some((v) => Math.abs(v) > 50)) delete n.gpts;
    }
    if (lens) n.gw = lens.put(n);
    // a surface lens (noise, dew, pores): each shape takes the same field, at its place in it
    if (hasSurface(o)) n.sf = [o.sf[0], o.sf[1], o.sf[2], o.sf[3], r2(o.sf[4] + b.x - d.x - lb0.x), r2(o.sf[5] + b.y - d.y - lb0.y)];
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

// The Info panel is contextual. What it shows:
//   'draw'   placing the points of a curve/polyline/polygon: finish, close, remove the last one
//   'nodes'  editing a curve's points: add, remove, corner ↔ smooth, open ↔ close
//   'points' a curve or pen stroke selected: the button to edit the points
//   'arrow'  arrow tool, or a line/arrow selected: the arrow options
//   'rect'   rectangle tool, or a rectangle selected: the corner radius
//   'star'   star tool, or a star selected: the points and their depth
//   'poly'   polygon tool, or a regular polygon selected: the number of sides
//   'shape'  an ellipse selected: the convert-to-editable-shape button
// ('rect', 'poly' and 'shape' have the convert-to-shape button, when there is something to convert)
export function infoKind() {
  if (S.ui.bez) return 'draw';
  if (S.ui.nodeEdit) return 'nodes';
  const sel = selected();
  // a selected group is not an arrow: the options only show for loose lines/arrows
  // (or a single line chosen alone, even if it is part of a group)
  const loose = sel.length === 1 || !hasUnits(sel);
  // only with the object already created (selected): choosing the tool doesn't open Info
  if (loose && sel.some((o) => o.type === 'line')) return 'arrow';
  if (loose && sel.some(isStar)) return 'star';
  if (loose && sel.some(isPoly)) return 'poly';
  if (sel.length === 1 && hasPoints(sel[0])) return 'points';
  // new text: the font shows while typing (the box already open), not when choosing the tool
  if ((S.tool === 'text' && S.ui.editing) || (loose && sel.length && sel.every((o) => o.type === 'text'))) return 'text';
  if (loose && sel.length && sel.every((o) => o.type === 'tex')) return 'tex';
  if (loose && sel.length && sel.every((o) => o.type === 'image')) return 'image';
  if (loose && sel.some((o) => o.type === 'rect')) return 'rect';
  if (loose && sel.some(convertible)) return 'shape';
  return null;
}

// with something selected, the Info panel starts with position and size (and, with several pieces,
// align/distribute); the layout of that part depends on whether it is a line and on how many pieces there are
function geoKey() {
  const objs = !S.ui.bez && !S.ui.nodeEdit ? selected() : [];
  if (!objs.length) return '';
  return (objs.every((o) => o.lock) ? 'K' : '') + (objs.length === 1 && objs[0].type === 'line' ? 'L' : 'B') + Math.min(selUnits().length, 3);
}

let infoShown = null; // what the panel is showing now
let infoSel = ''; // the selection for which Info already looked for a place
export function showInfo(refresh = true) {
  if (!panels.info) return;
  const kind = infoKind(), geo = geoKey(), on = kind !== null || geo !== '';
  const key = kind + '/' + geo;
  const toggled = panels.info.setShown(on) || key !== infoShown;
  infoShown = key;
  if (toggled || (on && refresh)) { panels.info.refresh(); panels.info.clampToView(); }
  if (!on) panelBack(panels.info);
  // Info opened, or the selection changed: Info, Shapes and Result get off what is selected
  const sk = [...S.sel].sort().join();
  if (sk !== infoSel || (on && toggled)) { infoSel = sk; keepAllAway(); }
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initShapeOptions() {
  S.arrow = { sides: 'end', head: 'open', thick: false, tw: 14, bend: 0, hs: 1, ...store.get('arrow', null) };

  // ---- rectangle: corner radius (the Info panel shows the bar)
  S.rect = { rr: 0, ...store.get('rect', null) };

  // ---- text: font family, bold and italic (the Info panel shows the buttons). Applies to the
  // selected texts and to the next ones written.
  S.text = { font: 'sans', bold: false, italic: false, size: 24, ...store.get('text', null) };

  // ---- regular polygon: number of sides (the Info panel shows the bar)
  S.poly = { n: 5, ...store.get('poly', null) };

  // star: number of points and depth (inner radius ÷ outer radius)
  S.star = { n: 5, k: 0.5, ...store.get('star', null) };
}
