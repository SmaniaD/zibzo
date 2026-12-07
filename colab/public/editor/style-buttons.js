// style-buttons.js — style buttons (Copy style, eyedropper)
// (moved out of app.js; the parts connect through import/export, see app.js)

import { button, clamp, el, icon, setAttrs, store, ui } from '../ui.js';
import { HATCH_BUTTONS, setPickObject } from './object-buttons.js';
import { FONT_FAMILIES, WARPABLE, cleanKit, kitKey, aabb, dashArray, fillLayers, hatchTile, isTexture, lineHeads, nibOf, textFont } from '../shared.js';
import { texturePreview } from '../textures.js';
import { hasSurface } from '../surface.js';
import { nibSample } from './styles-panel.js';
import { LINE_BUTTONS, colorName, nameOf, spacingText } from './info-panel.js';
import { BLUE, G, S, actionButtons, buttons, panels, r2, toScreen, toWorld, uid } from './state.js';
import { buildTree, isTexty, layerOf, nodes, pickable, usable } from './render.js';
import { current, exec } from './ops.js';
import { frameCorners, ov, selectionChanged, withGroups } from './selection.js';
import { fillable, textOutline } from './commands.js';
import { objectUnder, selFrame } from './actions.js';
import { toast } from './chips.js';
import { onTilingsChanged, tileBringOps, tileCarry, tileCarryDoc, tileThumb } from './tiling.js';
import { addStrip, closePopup, liftAction, myStuffStrip, openPopup, removeStrip, saveLayout } from './palettes.js';
import { handOff, refreshCursor, setCursor } from './cursor.js';
import { setPickLock } from './lock-help.js';
import { kitChanged, registerKit } from './kit.js';
import { hasWarp, isFlat } from '../warp.js';

// ---- style buttons
// The style eyedropper ("copystyle" button) copies a figure's style into a new button,
// which lives in a palette like any other button. Tapping the button applies the style to the selection;
// dragging it over a figure applies it to that figure (and its group); holding it opens the menu:
// choose what it changes, move to another palette, remove. Hold and drag moves the button,
// as with the others. The buttons stay in this browser, together with the palette arrangement, and also
// travel with the open drawing (kit.js), so opening it elsewhere brings them back.
//   def = { id, s: { stroke, sw | size, dash, dl, dg, op, fill, grad, fill2, gang, hatch, hgap, hcol, h1, h2, hs }, a: [aspects] }

// What a style button can change, in sections like the Styles panel's (Stroke, Fill, Pattern), plus the
// shape's and the text's own settings. Each item can be switched on or off by itself.
const STYLE_SECTIONS = [
  ['stroke', 'Stroke', [['stroke', 'Color'], ['sw', 'Thickness'], ['so', 'Opacity'], ['dash', 'Line type and dash spacing'], ['nib', 'Pen tip']]],
  ['fill', 'Fill', [['fill', 'Color'], ['fa', 'Opacity'], ['grad', 'Gradient']]],
  ['pattern', 'Pattern', [['hatch', 'Pattern, its color and size'], ['pa', 'Opacity']]],
  ['image', 'Image', [['op', 'Image opacity']]],
  ['shape', 'Shape', [['heads', 'Arrowheads'], ['thick', 'Thick arrow body width'], ['rr', 'Rounded corners']]],
  ['text', 'Text', [['font', 'Font, bold and italic']]],
  ['lens', 'Lens', [['wp', 'Deformation lens'], ['sf', 'Surface lens (noise, dew, pores)']]],
];
const STYLE_ASPECTS = STYLE_SECTIONS.flatMap(([sec, title, items]) => items.map(([k, t]) => [k, `${title}: ${t}`]));
const ASPECT_KEYS = STYLE_ASPECTS.map(([k]) => k);
// A button from before the sections has one 'op' (all the opacities together): it means the stroke, fill and
// pattern opacities (and, for an image, the image's own one)
function aspectsOf(d) {
  const a = d.a.includes('op') && !('fo' in d.s) ? [...d.a.filter((k) => k !== 'op'), 'so', 'fa', 'pa'] : d.a.includes('op') ? [...d.a, 'so'] : d.a;
  return ASPECT_KEYS.filter((k) => a.includes(k) && styleHas(d.s, k));
}
export const styleDefs = new Map(); // button name ('style:<id>') -> def
const saveStyles = () => { store.set('styles', [...styleDefs.values()]); kitChanged(); };
// the aspects a style can change (a stroke has no fill; only the arrow has heads)
const styleHas = (s, k) => (k === 'fill' || k === 'grad' || k === 'hatch' || k === 'fa' || k === 'pa' ? 'fill' in s : k === 'op' ? 'fo' in s : k === 'heads' ? 'h1' in s : k === 'thick' ? 'thick' in s : k === 'rr' ? 'rr' in s : k === 'font' ? 'font' in s : k === 'nib' ? 'nib' in s : k === 'wp' ? 'wp' in s : k === 'sf' ? 'sf' in s : k === 'sw' ? 'sw' in s || 'size' in s : true);

// (S.ui.pickingStyle: see the state, up above)
// (S.ui.styleMove: see the state, up above)

export function setPickStyle(on) {
  S.ui.pickingStyle = on;
  if (on && S.ui.pickingObject) setPickObject(false);
  if (on && S.ui.pickingLock) setPickLock(false);
  actionButtons.copystyle?.setActive(on);
  refreshCursor();
  if (on) toast('Tap a figure to copy its style');
}

function captureStyle(o) {
  const s = { stroke: o.stroke, dash: o.dash || 'solid', dl: o.dl ?? 1, dg: o.dg ?? 1, op: o.op ?? 1, so: o.so ?? 1, fa: o.fa ?? 1, pa: o.pa ?? 1 };
  if (isTexty(o)) s.size = o.size; else s.sw = o.sw;
  if (isTexty(o)) s.sw = o.ow > 0 ? Math.round(o.ow * o.size * 100) / 100 : 0; // letter outline
  const a = ['stroke', 'sw', 'so', 'dash'];
  if (fillable(o)) {
    // the fill in two layers (background and pattern), already in the new format
    const fl = fillLayers(o);
    Object.assign(s, { fill: fl.base, grad: fl.grad || 'none', fill2: o.fill2 && o.fill2 !== 'none' ? o.fill2 : '#ffffff', gang: o.gang || 0, gpts: o.gpts || [], hatch: fl.pat || 'solid', hgap: o.hgap || 10, hw: o.hw || 0, hcol: fl.pat ? fl.pcol : '#1e1e1e', ...(o.hsd > 1 ? { hsd: o.hsd } : {}), pnz: o.pnz || 0, png: o.png || 0 });
    a.push('fill', 'fa', 'grad', 'hatch', 'pa');
    // tiling: the button carries the tiling itself (settings and motif), so it works in other drawings
    if (fl.pat) Object.assign(s, { hlum: o.hlum || 0, hlang: o.hlang || 0, hlk: o.hlk || 'linear', hlpts: o.hlpts || [], hox: o.hox || 0, hoy: o.hoy || 0, ...(o.pfix ? { pfix: true } : {}) }); // (pfix only when on: old buttons keep their key)
    if (fl.pat === 'tile') {
      Object.assign(s, { htl: o.htl, hts: o.hts || 1 });
      s.tile = tileCarry(o.htl);
    }
  }
  if (o.type === 'line') {
    const [h1, h2] = lineHeads(o);
    Object.assign(s, { h1, h2, hs: o.hs ?? 1, thick: o.thick || 0 });
    a.push('heads', 'thick');
  }
  if (o.type === 'rect') { s.rr = o.rr || 0; a.push('rr'); }
  if (o.type === 'path') { s.nib = nibOf(o); s.nang = o.nang ?? 45; a.push('nib'); }
  if (o.type === 'image') { s.fo = o.fo ?? 1; a.push('op'); } // the image's opacity, and its frame's (Stroke opacity)
  // the object's own lens (a group's lens belongs to the group: it stays)
  if (WARPABLE.has(o.type) && hasWarp(o) && !isFlat(o.wp)) { s.wp = o.wp.slice(); a.push('wp'); }
  // its surface lens (noise, dew, pores), with the field starting at the new object's own corner
  if (WARPABLE.has(o.type) && hasSurface(o)) { s.sf = [...o.sf.slice(0, 4), 0, 0]; a.push('sf'); }
  if (o.type === 'text') {
    const f = textFont(o);
    Object.assign(s, { font: f.family, bold: f.bold, italic: f.italic, al: o.al || 'l' }); // (the alignment goes with the font)
    a.push('font');
  }
  return { s, a };
}

// the figure under the pointer; with no hit on the outline (hollow shape), the smallest whose box contains the point
export function figureAt(ev) {
  const id = objectUnder(ev);
  if (id) return id;
  const p = toWorld(ev.clientX, ev.clientY);
  let best = null, area = Infinity;
  for (const o of Object.values(S.doc.objects)) {
    const g = nodes.get(o.id);
    if (!g || g.style.display === 'none' || g.classList.contains('nopick') || !pickable(o) || !usable(layerOf(o.layer))) continue;
    const b = aabb(o), a = b.w * b.h;
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && a < area) { best = o.id; area = a; }
  }
  return best;
}


// what changes in object o for it to take the style (only the chosen aspects)
function styleOnto(o, s, a) {
  const on = (k) => a.includes(k) && styleHas(s, k);
  const p = {};
  if (on('stroke')) {
    p.stroke = s.stroke;
    // from one text to another, the letter outline goes along with the stroke color
  }
  // opacities: the image's own (op), and each layer's one. A layer's opacity as seen on the copied figure
  // (times its overall `op`, from older drawings) is kept as seen on this one
  if (on('op') && o.type === 'image') p.op = s.op;
  const seen = (k) => { const v = (s[k] ?? 1) * ('fo' in s ? 1 : s.op ?? 1), base = o.type === 'image' ? 1 : o.op ?? 1; return Math.round(clamp(base > 0 ? v / base : v, 0, 1) * 1000) / 1000; };
  if (on('so')) p[o.type === 'image' ? 'fo' : 'so'] = o.type === 'image' ? s.fo ?? s.so ?? 1 : seen('so');
  // line type and dash spacing (in texts and formulas, that of the letter outline)
  if (on('dash')) Object.assign(p, { dash: s.dash, dl: s.dl ?? 1, dg: s.dg ?? 1 });
  // stroke width goes to strokes; font size, to texts
  // width: stroke on shapes, letter outline on texts, size on formulas
  if (on('sw')) {
    if (isTexty(o)) { if ('sw' in s) Object.assign(p, s.sw > 0 ? textOutline({ ...o, ...p }, s.sw) : { ow: 0 }); }
    else if (s.sw) p.sw = s.sw;
  }
  // thick arrow: the body width (0 = thin arrow); rectangle: the corner radius
  if (o.type === 'line' && on('thick')) p.thick = s.thick;
  if (o.type === 'rect' && on('rr')) p.rr = s.rr;
  if (o.type === 'path' && on('nib')) { p.nib = s.nib; if (s.nib === 'fountain') p.nang = s.nang ?? 45; }
  // (the arrow that becomes thick gets a fill)
  if (fillable({ ...o, ...p })) {
    if (on('fa')) p.fa = seen('fa');
    if (on('pa')) p.pa = seen('pa');
  }
  if (fillable({ ...o, ...p }) && (on('fill') || on('grad') || on('hatch'))) {
    // old format (hatching in the fill color, no background): converts to the two-layer one
    if (o.hatch && o.hatch !== 'solid' && o.hatch !== 'tile' && !o.hcol) { p.hcol = o.fill; p.fill = 'none'; }
    if (on('fill')) p.fill = s.fill;
    if (on('grad')) {
      p.grad = s.grad;
      if (s.grad !== 'none') Object.assign(p, { fill2: s.fill2, gang: s.gang });
      const gp = s.grad !== 'none' && s.gpts?.length === 4 ? s.gpts : [];
      if (gp.length || o.gpts?.length) p.gpts = gp;
    }
    if (on('hatch')) {
      p.hatch = s.hatch;
      if (s.hatch !== 'solid') Object.assign(p, { hgap: s.hgap, hcol: s.hcol, ...('hw' in s ? { hw: s.hw } : {}) });
      if (s.hatch === 'tile') Object.assign(p, { htl: s.htl, hts: s.hts || 1 });
      if (isTexture(s.hatch) && (s.hsd || o.hsd)) p.hsd = s.hsd || 1; // (the texture's layout)
      if (s.hatch !== 'solid' && (s.pnz > 0 || o.pnz > 0)) Object.assign(p, { pnz: s.pnz || 0, png: s.png || 0 }); // (the pattern's noise)
      if (s.hatch !== 'solid') {
        Object.assign(p, { hlum: s.hlum || 0, hlang: s.hlang || 0, hlk: s.hlk || 'linear', hox: s.hox || 0, hoy: s.hoy || 0, pfix: !!s.pfix });
        if (s.hlpts?.length === 4 || o.hlpts?.length) p.hlpts = s.hlpts?.length === 4 ? s.hlpts : [];
      }
    }
  }
  if (o.type === 'line' && on('heads')) Object.assign(p, { h1: s.h1, h2: s.h2, hs: s.hs });
  if (o.type === 'text' && on('font')) Object.assign(p, { font: s.font, bold: !!s.bold, italic: !!s.italic, ...(s.al ? { al: s.al } : {}) });
  if (on('wp') && WARPABLE.has(o.type) && JSON.stringify(o.wp || []) !== JSON.stringify(s.wp)) p.wp = s.wp.slice();
  if (on('sf') && WARPABLE.has(o.type) && JSON.stringify(o.sf || []) !== JSON.stringify(s.sf)) p.sf = s.sf.slice();
  for (const k of Object.keys(p)) if (current(o, k) === p[k]) delete p[k];
  return Object.keys(p).length ? p : null;
}

// applies the style of button `name` to objects `ids` (a single undo step)
function applyStyle(name, ids, adopt) {
  const d = styleDefs.get(name);
  if (!d) return false;
  const ops = [];
  // a tiling this drawing doesn't have yet comes along (its settings and its motif)
  const pre = d.s.hatch === 'tile' && aspectsOf(d).includes('hatch') ? tileBringOps(d.s.tile) : [];
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (!o || !usable(layerOf(o.layer))) continue;
    const p = styleOnto(o, d.s, aspectsOf(d));
    if (p) ops.push({ k: 'set', id, p });
  }
  if (!ops.length) { toast('Nothing to change: it already has this style'); return false; }
  exec([...pre, ...ops]);
  if (adopt) selectionChanged(); // the stroke panel shows the new style
  return true;
}

// the style thumbnail, in a 50×50 box (the button's drawing)
function stylePreview(parent, d, key) {
  const s = d.s, a = aspectsOf(d), on = (k) => a.includes(k);
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  const art = el('g', { opacity: on('op') ? s.op : 1 }, g);
  // each layer's opacity, when the button changes it
  const al = (k) => { const v = (s[k] ?? 1) * ('fo' in s ? 1 : s.op ?? 1); return on(k) && v < 1 ? v : null; };
  // what the button doesn't change shows as neutral (gray, thin, solid, no fill)
  const stroke = on('stroke') ? s.stroke : '#adb5bd';
  const w = on('sw') && s.sw ? clamp(s.sw, 1, 7) : 2;
  const line = {
    fill: 'none', stroke, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'stroke-dasharray': on('dash') && s.dash !== 'solid' ? dashArray({ dash: s.dash, dl: s.dl, dg: s.dg, sw: w }) : null,
    'stroke-opacity': al('so'),
  };
  if ('fill' in s) {
    const box = { x: 12, y: 12, width: 26, height: 26, rx: 3 };
    let base = on('fill') ? s.fill : 'none';
    if (base !== 'none' && on('grad') && s.grad !== 'none') {
      const id = `sty-${key}-g`, c = Math.cos((s.gang * Math.PI) / 180), n = Math.sin((s.gang * Math.PI) / 180);
      const gr = el(s.grad === 'linear' ? 'linearGradient' : 'radialGradient', s.grad === 'linear' ? { id, x1: r2(0.5 - c / 2), y1: r2(0.5 - n / 2), x2: r2(0.5 + c / 2), y2: r2(0.5 + n / 2) } : { id }, g);
      el('stop', { offset: 0, 'stop-color': base }, gr);
      el('stop', { offset: 1, 'stop-color': s.fill2 === 'none' ? '#ffffff' : s.fill2 }, gr);
      base = `url(#${id})`;
    }
    el('rect', { ...box, fill: base, 'fill-opacity': al('fa') }, art);
    if (on('hatch') && s.hatch === 'tile' && s.tile) {
      // tiling: a picture of it, from the copy the button carries
      const t = tileThumb(el('g', { transform: `translate(${box.x} ${box.y})`, 'fill-opacity': al('pa') }, art), s.tile.id, box.width, box.height, tileCarryDoc(s.tile));
      t.querySelector('rect')?.setAttribute('rx', 0);
    } else if (on('hatch') && s.hatch !== 'solid' && s.hatch !== 'tile' && s.hcol !== 'none') {
      const id = `sty-${key}-p`;
      if (isTexture(s.hatch)) {
        const t = texturePreview(s.hatch, Math.max(box.width, box.height), s.hcol);
        buildTree(t.tree, el('pattern', { id, patternUnits: 'userSpaceOnUse', width: t.side, height: t.side, patternTransform: `translate(${box.x + t.x} ${box.y + t.y})` }, g));
      } else buildTree(hatchTile(s.hatch, 6, s.hcol), el('pattern', { id, patternUnits: 'userSpaceOnUse', width: 6, height: 6 }, g));
      el('rect', { ...box, fill: `url(#${id})`, 'fill-opacity': al('pa') }, art);
    }
    el('rect', { ...box, ...line, 'stroke-opacity': al('so') }, art);
  } else if (s.size) {
    el('text', { x: 25, y: 32, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': on('font') ? (s.bold ? 'bold' : 'normal') : 'bold', 'font-style': on('font') && s.italic ? 'italic' : 'normal', 'font-family': FONT_FAMILIES[on('font') ? s.font : 'sans'] || FONT_FAMILIES.sans, fill: stroke === 'none' ? '#1e1e1e' : stroke }, art).textContent = 'Aa';
  } else if (on('nib') && s.nib && s.nib !== 'round') {
    // stroke with a tip: the tip's thumbnail, in the stroke color
    const box = el('g', { transform: 'translate(5 8)' }, art);
    nibSample(box, s.nib, 40, 34, stroke, s.nang ?? 45);
  } else {
    el('path', { d: 'M13 37 L37 13', ...line }, art);
    const solid = { ...line, 'stroke-dasharray': null, 'stroke-width': Math.min(w, 3) };
    if (on('heads') && s.h2 !== 'none') el('path', { d: 'M28 13 H37 V22', ...solid }, art);
    if (on('heads') && s.h1 !== 'none') el('path', { d: 'M13 28 V37 H22', ...solid }, art);
  }
  return g;
}

function styleTitle(d) {
  const a = aspectsOf(d), what = STYLE_ASPECTS.filter(([k]) => a.includes(k)).map(([, t]) => t.toLowerCase()).join(', ');
  return `Style (${what}): tap to apply to the selection, drag onto a figure, hold for options`;
}

function addStyleButton(d) {
  const name = 'style:' + d.id;
  const b = button({
    icon: null,
    title: styleTitle(d),
    tap: () => (S.sel.size ? applyStyle(name, [...S.sel], true) : toast('Select figures first, or drag this style onto a figure')),
    dragOut: (e) => handOff(e, () => styleDropAction(name, e)),
    // hold: the button comes loose (it can be taken to another palette); released in the same place, it opens the menu
    hold: (e) => handOff(e, () => liftAction(b, e, (ev) => styleMenu(name, ev))),
  });
  b.name = name;
  b.preview = stylePreview(b.g, d, d.id + 'b');
  styleDefs.set(name, d);
  buttons[name] = b;
  styleLabel(b);
  return b;
}

// with button names on, the style button is called "Style" and the sample shrinks and moves up,
// like the other buttons' icons
export function styleLabel(b) {
  b.setLabel(S.labels ? 'Style' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}

function redrawStyleButton(name) {
  const b = buttons[name], d = styleDefs.get(name);
  b.preview.remove();
  b.preview = stylePreview(b.g, d, d.id + 'b');
  styleLabel(b);
  b.g.querySelector('title').textContent = styleTitle(d);
}

// A style button carrying a tiling keeps a copy of its motif: when the motif changes in this drawing,
// the copy (and the button's picture) follow it
onTilingsChanged((ids) => {
  let changed = false;
  for (const [name, d] of styleDefs) {
    const t = d.s?.tile;
    if (!t || !ids.includes(t.id) || !S.doc['t_' + t.id]) continue;
    const now = tileCarry(t.id);
    if (JSON.stringify(now) === JSON.stringify(t)) continue;
    d.s.tile = now;
    if (buttons[name]) redrawStyleButton(name);
    changed = true;
  }
  if (changed) saveStyles();
});

// the buttons saved in this browser (checked: storage can hold anything)
export function loadStyles() {
  const list = store.get('styles', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, 200)) {
    if (!d || typeof d.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(d.id) || !d.s || typeof d.s !== 'object' || !Array.isArray(d.a)) continue;
    addStyleButton({ id: d.id, s: d.s, a: d.a.filter((k) => STYLE_ASPECTS.some(([x]) => x === k)) });
  }
}

// a new style button goes into the "My Stuff" palette (palettes.js); from there it can be moved like any other
const styleStrip = () => myStuffStrip();

export function copyStyleFrom(o) {
  const strip = styleStrip();
  const b = addStyleButton({ id: uid(), ...captureStyle(o) });
  strip.insert(b);
  strip.clampToView();
  saveStyles();
  saveLayout();
  toast('Style copied: tap it to apply to the selection, or drag it onto a figure');
}

// eyedropper on: a tap on a figure copies its style
export function pickStyleAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const o = S.doc.objects[figureAt(ev)];
      if (!o) return toast('Tap a figure to copy its style');
      setPickStyle(false);
      copyStyleFrom(o);
    },
    cancel() {},
  };
}

// on-screen outline of a set of objects (the figure the drag will hit)
export function outlineOn(poly, objs) {
  if (!objs.length) return poly.setAttribute('visibility', 'hidden');
  const pts = frameCorners(selFrame(objs)).map(toScreen);
  setAttrs(poly, { visibility: 'visible', points: pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ') });
}
// the figure under the pointer during a drag coming from the palettes (nothing if the pointer is on a palette)
export function dragFigure(ev) {
  const top = document.elementFromPoint(ev.clientX, ev.clientY);
  return top && (G.menu.contains(top) || G.top.contains(top)) ? null : figureAt(ev);
}

// drag the eyedropper onto a figure: its style becomes a button
export function pickDropAction(e) {
  if (S.ui.pickingStyle) setPickStyle(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('copystyle'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let id = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    id = dragFigure(ev);
    outlineOn(hi, id && S.doc.objects[id] ? [S.doc.objects[id]] : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (id && S.doc.objects[id]) copyStyleFrom(S.doc.objects[id]);
      else toast('Drop the eyedropper on a figure to copy its style');
    },
    cancel: done,
  };
}

// drag the style button onto a figure: it (and its group) takes the style
function styleDropAction(name, e) {
  const d = styleDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  stylePreview(ghost, d, d.id + 'd');
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let ids = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    const id = top && (G.menu.contains(top) || G.top.contains(top)) ? null : figureAt(ev);
    ids = id ? [...withGroups([id])] : null;
    const objs = ids ? ids.map((i) => S.doc.objects[i]).filter(Boolean) : [];
    if (!objs.length) return hi.setAttribute('visibility', 'hidden');
    const pts = frameCorners(selFrame(objs)).map(toScreen);
    setAttrs(hi, { visibility: 'visible', points: pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ') });
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (ids) applyStyle(name, ids, ids.some((i) => S.sel.has(i)));
      else toast('Drop the style on a figure');
    },
    cancel: done,
  };
}

// style button menu (hold the button and release without dragging)
function styleMenu(name, ev) {
  const items = [];
  if (S.sel.size) items.push(['Apply to the selection', () => applyStyle(name, [...S.sel], true)]);
  items.push(
    ['Choose what it changes…', () => styleEditor(name, ev.clientX + 14, ev.clientY + 14)],
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this style', () => removeStyle(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}

// edit: each aspect is a row with the value the button keeps (color, width, line type…);
// the rows that are on are highlighted, like the active level in the Levels panel. Tap toggles.
const HEAD_NAME = { none: 'None', open: 'Open', tri: 'Triangle', dot: 'Dot', diamond: 'Diamond', bar: 'Bar' };
function styleValue(s, k) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  switch (k) {
    case 'stroke': return { text: colorName(s.stroke), colors: [s.stroke] };
    case 'sw': return { text: s.size ? (s.sw > 0 ? `Letter outline ${s.sw} px` : 'No letter outline') : `${s.sw} px` };
    case 'dash': return { text: nameOf(LINE_BUTTONS, s.dash) + (s.dash !== 'solid' ? spacingText(s) : ''), dash: s.dash, dl: s.dl, dg: s.dg };
    case 'op': return { text: pct(s.op ?? 1) };
    case 'so': return { text: pct('fo' in s ? s.fo ?? 1 : (s.so ?? 1) * (s.op ?? 1)) };
    case 'fa': case 'pa': return { text: pct((s[k] ?? 1) * (s.op ?? 1)) };
    case 'nib': return { text: s.nib ? s.nib[0].toUpperCase() + s.nib.slice(1) : '' };
    case 'font': return { text: `${s.font || ''}${s.bold ? ' · bold' : ''}${s.italic ? ' · italic' : ''}` };
    case 'fill': return { text: colorName(s.fill), colors: [s.fill] };
    case 'grad': return s.grad === 'none' ? { text: 'None' } : { text: (s.grad === 'linear' ? (s.gpts?.length === 4 ? 'Linear' : `Linear ${s.gang}°`) : 'Radial') + (s.gpts?.length === 4 ? ' · own dots' : ''), colors: [s.fill, s.fill2] };
    case 'hatch': return s.hatch === 'solid' ? { text: 'None' } : s.hatch === 'tile' ? { text: `Tiling ${s.tile?.def?.g || ''}${s.hlum > 0 ? ' · light and shade' : ''}` } : { text: `${nameOf(HATCH_BUTTONS, s.hatch)} · ${s.hgap} px${s.hw > 0 ? ` · lines ${s.hw} px` : ''}${s.hlum > 0 ? ' · light and shade' : ''}`, colors: [s.hcol] };
    case 'heads': return { text: `Start ${HEAD_NAME[s.h1] || s.h1} · End ${HEAD_NAME[s.h2] || s.h2}${s.hs !== 1 ? ` · ×${s.hs}` : ''}` };
    case 'thick': return { text: s.thick > 0 ? `${r2(s.thick)} px` : 'Thin arrow' };
    case 'rr': return { text: s.rr > 0 ? `Radius ${r2(s.rr)} px` : 'Square corners' };
    default: return { text: '' };
  }
}

// The editor: the sections of the Styles panel (Stroke, Fill, Pattern) and the shape's and text's own
// settings, each with its items (color, thickness, opacity...). Highlighted = what the style changes; tap an
// item to switch it, tap a section's title to switch all its items at once.
function styleEditor(name, x, y) {
  const d = styleDefs.get(name);
  if (!d) return;
  closePopup();
  const RW = 340, RH = 34, HH = 30, TOP = 30;
  const secs = STYLE_SECTIONS.map(([k, title, items]) => [k, title, items.filter(([a]) => styleHas(d.s, a))]).filter(([, , items]) => items.length);
  const H = TOP + secs.reduce((h, [, , items]) => h + HH + items.length * RH, 0) + RH + 14;
  S.ui.popup = el('g', null, G.top);
  ui(el('rect', { width: RW, height: H, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, S.ui.popup), {});
  el('text', { x: 14, y: 20, 'font-size': 12, fill: 'var(--popup-text)', opacity: 0.8, 'pointer-events': 'none' }, S.ui.popup).textContent = 'Highlighted = what this style changes (tap to switch)';
  // sets the items `keys` on or off (at least one item must stay on)
  const setOn = (keys, on) => {
    const now = aspectsOf(d);
    const next = on ? [...new Set([...now, ...keys])] : now.filter((k) => !keys.includes(k));
    if (!next.length) return toast('A style must change at least one thing');
    d.a = ASPECT_KEYS.filter((k) => next.includes(k)); // (an old 'op' becomes the separate opacities)
    saveStyles();
    redrawStyleButton(name);
    styleEditor(name, x, y);
  };
  const a = aspectsOf(d);
  let ty = TOP;
  for (const [, title, items] of secs) {
    // the section's title: the count of items on, and a tap switches all of them
    const keys = items.map(([k]) => k), n = keys.filter((k) => a.includes(k)).length, all = n === keys.length;
    const head = el('g', { transform: `translate(6 ${ty})` }, S.ui.popup);
    el('title', null, head).textContent = `${title}: tap to ${all ? 'leave all of it alone' : 'change all of it'}`;
    el('rect', { width: RW - 12, height: HH - 4, rx: 6, fill: 'transparent' }, head);
    el('text', { x: 6, y: 18, 'font-size': 13, 'font-weight': 'bold', fill: 'var(--popup-text)', 'pointer-events': 'none' }, head).textContent = title;
    el('text', { x: RW - 24, y: 18, 'font-size': 12, 'text-anchor': 'end', fill: 'var(--popup-text)', opacity: 0.75, 'pointer-events': 'none' }, head).textContent = all ? 'all' : n ? `${n} of ${keys.length}` : 'none';
    ui(head, { tap: () => setOn(keys, !all) });
    ty += HH;
    for (const [k, label] of items) {
      const on = a.includes(k), v = styleValue(d.s, k);
      const row = el('g', { transform: `translate(14 ${ty})`, color: on ? 'var(--ink-on)' : 'var(--row-text)' }, S.ui.popup);
      el('title', null, row).textContent = `${title}: ${label}: ${on ? 'changed by this style (tap to leave it alone)' : 'left alone (tap to change it too)'}`;
      el('rect', { width: RW - 20, height: RH - 4, rx: 7, fill: on ? 'url(#gradOn)' : 'var(--row)', stroke: 'var(--on-edge)', 'stroke-width': on ? 2 : 0 }, row);
      const fade = on ? 1 : 0.6;
      el('text', { x: 10, y: 20, 'font-size': 13, 'font-weight': on ? 'bold' : 'normal', fill: 'currentColor', opacity: fade, 'pointer-events': 'none' }, row).textContent = label;
      const val = el('text', { x: RW - 32, y: 20, 'font-size': 12.5, 'text-anchor': 'end', fill: 'currentColor', opacity: fade, 'pointer-events': 'none' }, row);
      val.textContent = v.text;
      let vx = RW - 32 - (val.getComputedTextLength?.() || v.text.length * 7) - 8;
      if (v.dash) {
        // line type sample
        el('line', { x1: vx - 34, y1: 15, x2: vx, y2: 15, stroke: 'currentColor', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: fade, 'stroke-dasharray': v.dash === 'solid' ? null : dashArray({ dash: v.dash, dl: v.dl, dg: v.dg, sw: 2.5 }), 'pointer-events': 'none' }, row);
      }
      for (const c of (v.colors || []).slice().reverse()) {
        vx -= 16;
        el('rect', { x: vx, y: 7, width: 16, height: 16, rx: 3, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1, opacity: on ? 1 : 0.7, 'pointer-events': 'none' }, row);
        if (c === 'none') el('path', { d: `M${vx + 2} 21 L${vx + 14} 9`, stroke: '#e03131', 'stroke-width': 1.6, 'pointer-events': 'none' }, row);
        vx -= 4;
      }
      ui(row, { tap: () => setOn([k], !on) });
      ty += RH;
    }
  }
  const done = el('g', { transform: `translate(6 ${ty + 6})` }, S.ui.popup);
  el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, done);
  el('text', { x: (RW - 12) / 2, y: 20, 'font-size': 14, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'var(--ink)', 'pointer-events': 'none' }, done).textContent = 'Done';
  ui(done, { tap: closePopup });
  const px = clamp(x, 6, window.innerWidth - RW - 6), py = clamp(y, 6, Math.max(6, window.innerHeight - H - 6));
  S.ui.popup.setAttribute('transform', `translate(${px} ${py})`);
}

function removeStyle(name, quiet = false) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  styleDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveStyles();
  saveLayout();
  if (!quiet) toast('Style removed');
}

// the style buttons in the drawing's kit (kit.js): same content, same key
registerKit({
  prefix: 'sb',
  list: () => [...styleDefs].map(([name, d]) => {
    const v = cleanKit('sb', { s: d.s, a: d.a });
    return [v && kitKey('sb', v), v, name];
  }),
  // a style button that came with a drawing
  add(v) {
    if (styleDefs.size >= 200) return false;
    const strip = styleStrip();
    const b = addStyleButton({ id: uid(), s: JSON.parse(JSON.stringify(v.s)), a: v.a.filter((k) => STYLE_ASPECTS.some(([x]) => x === k)) });
    strip.insert(b);
    strip.clampToView();
    saveStyles();
    saveLayout();
    return true;
  },
  remove: (name) => removeStyle(name, true),
});

// "Move to another palette": the next tap chooses the palette (or an empty spot: new palette)
export function finishStyleMove(e) {
  const b = buttons[S.ui.styleMove];
  S.ui.styleMove = null;
  if (!b?.strip) return;
  const from = b.strip, home = from.buttons.indexOf(b);
  const target = [...S.ui.strips].reverse().find((s) => s.near(e.clientX, e.clientY)) || null;
  const overPanel = Object.values(panels).some((p) => p.g.contains(document.elementFromPoint(e.clientX, e.clientY)));
  if (overPanel && !target) return toast('Not moved: tap a palette or an empty spot');
  const index = target ? target.indexAt(e.clientX, e.clientY) : 0;
  from.remove(b);
  if (target) target.insert(b, target === from && index > home ? index - 1 : index);
  else addStrip({ id: 'p' + uid(), x: e.clientX - 25, y: e.clientY - 25, h: from.horizontal, o: true, b: [b.name] }).clampToView();
  if (!from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveLayout();
}
