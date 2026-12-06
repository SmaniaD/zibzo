// styles-panel.js — Styles panel: Pen section and the Styles palettes (sections, order, groups)
// (moved out of app.js; the parts connect through import/export, see app.js)

import { Panel, clamp, el, setAttrs, slider, store, ui } from '../ui.js';
import { dashArray, fillLayers, hatchWidth, isTexture, patNoiseGrain, nibOf, nibOutline, ptsBox, smoothPath } from '../shared.js';
import { G, S, panels, r2, tiling, uid } from './state.js';
import { beginTx, exec, transient } from './ops.js';
import { endStyleDrag, fillable, setStyle, setStyles, styleTargets } from './commands.js';
import { toast } from './chips.js';
import { HL_COLOR, HL_OP, NIB_NAMES, NIB_PRESET, bottomZ, savePen } from './pen.js';
import { PW, closePopup, panelHomes } from './palettes.js';
import { setCursor } from './cursor.js';
import { syncColorPicker } from './color-picker.js';
import { canExplode, explodeTiling, tileThumb, tilingRow } from './tiling.js';
import { canExplodePattern, explodePattern } from './pattern-shapes.js';
import { GRAD_BUTTONS, HATCH_BUTTONS, HGAP, TEXTURE_BUTTONS, textureRow, gapFromT, gradRow, invertGrad, hatchFace, hatchRow, label, swFromTk, swatchRow, tFromGap, tFromSwk } from './object-buttons.js';
import { LINE_BUTTONS, colorName, dashSum, dspaceAt, dspaceT, fmtX, hasDashes, nameOf, styleSection, textButton } from './info-panel.js';

// ---- Pen section of the Styles panel: the tip, the nib angle, the smoothing and the shapes
// With pen strokes selected, the tip and angle change on them; with no selection, they apply to the
// next strokes (and each tip remembers its width; the highlighter, its color).

function setNib(nib, targets) {
  if (targets.length) {
    const ops = [];
    for (const o of targets) {
      if (nibOf(o) === nib) continue;
      const p = { nib };
      if (nib === 'fountain' && o.nang === undefined) p.nang = S.pen.nang;
      // becoming a highlighter: turns semi-transparent and goes to the back
      if (nib === 'hl') { if ((o.op ?? 1) > HL_OP) p.op = HL_OP; p.z = bottomZ(); }
      ops.push({ k: 'set', id: o.id, p });
    }
    S.pen.nib = nib;
    savePen();
    if (ops.length) exec(ops);
    refreshStyles();
    return;
  }
  const old = S.pen.nib;
  if (nib === old) return;
  S.pen.mem[old] = { sw: S.style.sw };
  if (old === 'hl') S.pen.hlc = S.style.stroke;
  else S.pen.ink = S.style.stroke;
  S.style.sw = S.pen.mem[nib]?.sw ?? NIB_PRESET[nib];
  if (nib === 'hl') S.style.stroke = S.pen.hlc || HL_COLOR;
  else if (old === 'hl') S.style.stroke = S.pen.ink || '#1e1e1e';
  store.set('style', S.style);
  S.pen.nib = nib;
  savePen();
  refreshStyles();
}

let nangTx = null;
function setNang(v, phase, targets) {
  S.pen.nang = v;
  savePen();
  const list = targets.filter((o) => nibOf(o) === 'fountain');
  const ops = list.map((o) => ({ k: 'set', id: o.id, p: { nang: v } }));
  if (phase === 'set') { if (ops.length) exec(ops); return; }
  if (!nangTx) nangTx = beginTx(list.map((o) => o.id), () => ['nang']);
  transient(ops);
  if (phase === 'end') { nangTx.commit(); nangTx = null; }
}

// the thumbnail of a tip (an S), in a w×h box
export function nibSample(parent, nib, w, h, color, nang = 45) {
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push(r2(6 + t * (w - 12)), r2(h / 2 - Math.sin(t * Math.PI * 2) * (h / 2 - 8)));
  }
  const o = { type: 'path', nib, nang, pts, ...ptsBox(pts), sw: nib === 'hl' ? 9 : nib === 'pencil' ? 1.6 : nib === 'marker' ? 5 : nib === 'round' ? 2.5 : 5.5 };
  const ink = nib === 'hl' ? HL_COLOR : color;
  if (nib === 'round') return el('path', { d: smoothPath(pts), fill: 'none', stroke: ink, 'stroke-width': o.sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, parent);
  return el('path', {
    d: nibOutline(o), fill: ink, 'fill-opacity': nib === 'hl' ? 0.6 : null, 'pointer-events': 'none',
    stroke: nib === 'fountain' ? ink : 'none', 'stroke-width': nib === 'fountain' ? 0.5 : null,
    filter: nib === 'pencil' ? 'url(#pencilTex)' : null,
  }, parent);
}

function penSection(body, y, width, targets) {
  const pad = 8, inner = width - 2 * pad;
  const cur = targets.length ? nibOf(targets[0]) : S.pen.nib;
  const nang = targets.find((o) => nibOf(o) === 'fountain')?.nang ?? S.pen.nang;
  const sec = styleSection(body, y, width, 'pen', 'Pen', { text: nameOf(NIB_NAMES, cur) });
  if (!sec.open) return sec.y + 10;
  y = sec.y;
  const TW = (inner - 8) / 3, TH = 34;
  NIB_NAMES.forEach(([nib, title], i) => {
    const on = cur === nib;
    const g = el('g', { transform: `translate(${pad + (i % 3) * (TW + 4)} ${y + Math.floor(i / 3) * (TH + 4)})` }, body);
    el('title', null, g).textContent = title;
    el('rect', { width: TW, height: TH, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    nibSample(g, nib, TW, TH, '#1b1b1b', nib === 'fountain' ? nang : 45);
    ui(g, { tap: () => setNib(nib, targets) });
  });
  y += 2 * (TH + 4) + 14;
  if (cur === 'fountain') {
    const t = label(body, pad, y, `Nib angle ${Math.round(nang)}°`);
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (nangTx) { nangTx.commit(); nangTx = null; } return; }
        setNang(Math.round(v * 180), phase, targets);
        t.textContent = `Nib angle ${Math.round(S.pen.nang)}°`;
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render(nang / 180);
    body.appendChild(sl.g);
    y += 54;
  }
  // smoothing of new strokes: on the left true to the hand, on the right very smooth (and with fewer points)
  const smText = () => `Smoothing ${Math.round(S.pen.smooth * 100)}%`;
  const t2 = label(body, pad, y, smText());
  el('title', null, t2).textContent = 'For new strokes: left = faithful to the hand, right = smoother, with fewer points';
  const s2 = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) return;
      S.pen.smooth = Math.round(v * 20) / 20;
      savePen();
      t2.textContent = smText();
    },
  });
  s2.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  s2.render(S.pen.smooth);
  body.appendChild(s2.g);
  y += 50;
  // shape recognition: on/off
  const g = el('g', { transform: `translate(${pad} ${y - 12})`, class: 'fold' }, body);
  el('title', null, g).textContent = 'Draw a line, circle, ellipse, rectangle or triangle and hold still at the end: it becomes the perfect shape';
  el('rect', { width: inner, height: 22, fill: 'transparent' }, g);
  el('rect', { x: 0, y: 3, width: 16, height: 16, rx: 4, fill: S.pen.shapes ? 'var(--pick)' : 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  if (S.pen.shapes) el('path', { d: 'M4 11 L7 14.5 L12.5 7', fill: 'none', stroke: 'white', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
  label(g, 22, 15, 'Hold at the end: perfect shape');
  ui(g, { tap() { S.pen.shapes = !S.pen.shapes; savePen(); refreshStyles(); } });
  return y + 20;
}

// ---- grids in a popover (Daniel, 2026-12-02): the full pattern, tiling and line type grids made the Styles
// panel taller than a laptop screen. The Fill and Line type sections show only the current choice; a tap
// opens the whole grid next to the panel, and choosing (any style change) closes it. A tap outside closes it too.
let gridPop = null; // { g, title, build, style: the style when it opened }
function drawGridPop(gp) {
  const W = PW, g = gp.g;
  g.textContent = '';
  const bg = ui(el('rect', { width: W, rx: 10, fill: 'var(--panel)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, g), {});
  label(g, 10, 20, gp.title, { 'font-weight': 'bold', 'font-size': 12 });
  const h = gp.build(g, 32) + 10;
  bg.setAttribute('height', h);
  return h;
}
function openGridPop(anchor, title, build) {
  closePopup();
  const g = el('g', { 'data-gridpop': '' }, G.top);
  S.ui.popup = g;
  gridPop = { g, title, build, style: JSON.stringify(S.style) };
  // (a zoomed Styles panel: the popover takes the same zoom)
  const panel = anchor.closest('[data-panel]'), z = +panel?.getAttribute('data-zoom') || 1;
  const h = drawGridPop(gridPop) * z, W = PW * z;
  // beside the panel (on the side with room), level with the button
  const a = anchor.getBoundingClientRect(), p = (panel || anchor).getBoundingClientRect();
  let x = p.left - W - 8;
  if (x < 8) x = p.right + 8;
  x = clamp(x, 8, Math.max(8, window.innerWidth - W - 8));
  const y = clamp(a.top - 32, 8, Math.max(8, window.innerHeight - h - 8));
  g.setAttribute('transform', `translate(${r2(x)} ${r2(y)})` + (z !== 1 ? ` scale(${z})` : ''));
}
// a style was chosen in it (or the selection brought another style): it closes; anything else
// (the Default / Drawing / Mine switch): it is drawn again, open
function refreshGridPop() {
  if (!gridPop) return;
  if (S.ui.popup !== gridPop.g && S.ui.popupUnder !== gridPop.g) { gridPop = null; return; }
  if (JSON.stringify(S.style) !== gridPop.style) { closePopup(); gridPop = null; return; }
  drawGridPop(gridPop);
}
// a wide button showing the current choice, with an arrow: opens its grid
function choiceButton(body, x, y, w, tip, face, open, cap) {
  const g = el('g', { transform: `translate(${r2(x)} ${y})` }, body);
  if (cap) caption(body, r2(x + w / 2), y, cap);
  el('title', null, g).textContent = tip;
  el('rect', { width: r2(w), height: 36, rx: 7, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  face(g);
  if (w >= 44) el('path', { d: `M${r2(w - 18)} 15 L${r2(w - 12)} 21 L${r2(w - 6)} 15`, fill: 'none', stroke: '#1b1b1b', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
  ui(g, { tap: () => open(g) });
  return g;
}
function patternGrid(pg, y) {
  y = hatchRow(pg, y, 8);
  label(pg, 8, y + 12, 'Textures');
  y = textureRow(pg, y + 19, 8);
  if (!tiling) { // (a motif can't hold a tiling)
    label(pg, 8, y + 12, 'Tilings (symmetry patterns)');
    y = tilingRow(pg, y + 19, 8, PW);
  }
  return y;
}
function dashGrid(pg, y) {
  LINE_BUTTONS.forEach(([dash, title], i) => {
    const on = S.style.dash === dash, SZ = 36;
    const g = el('g', { transform: `translate(${8 + (i % 5) * (SZ + 4)} ${y + Math.floor(i / 5) * (SZ + 4)})` }, pg);
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    // diagonal sample: more of the line's design fits in the button
    el('line', { x1: 6, y1: 30, x2: 30, y2: 6, stroke: '#1b1b1b', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-dasharray': dashArray({ dash, sw: 2 }) }, g);
    ui(g, { tap: () => setStyle('dash', dash) });
  });
  return y + 2 * 40 - 4;
}

// The buttons of a section's row: each shows its value, with a small caption above, and opens it in a popover
const canFill = () => { const t = styleTargets(); return !styleNoFill() && (!t.length || t.some(fillable)); };
const PAINT_NAMES = { stroke: 'Stroke color', fill: 'Fill color', fill2: 'Gradient end color', hcol: 'Pattern color' };
function caption(body, x, y, text) { label(body, x, y - 4, text, { 'text-anchor': 'middle', 'font-size': 9.5, opacity: 0.75 }); }
function colorButton(body, x, y, key, cap = 'Color') {
  const c = S.style[key], g = el('g', { transform: `translate(${x} ${y})` }, body);
  caption(body, x + 18, y, cap);
  el('title', null, g).textContent = `${PAINT_NAMES[key]}: ${c === 'none' ? 'none' : c}. Tap to change it`;
  el('rect', { width: 36, height: 36, rx: 7, fill: c === 'none' ? 'white' : c }, g);
  el('rect', { width: 36, height: 36, rx: 7, fill: 'none', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  if (c === 'none') el('path', { d: 'M6 30 L30 6', stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
  ui(g, { tap: () => openGridPop(g, PAINT_NAMES[key], (pg, py) => swatchRow(pg, py, key, 8, key === 'fill2' || key === 'hcol')) });
  return x + 40;
}
// step(dir, phase): a strip on the right with an up and a down arrow that change the value one step right
// there (Daniel, 2026-12-03: 0.5 px for widths, 1% for opacities); held down, they repeat faster and faster,
// and the whole press is one undo step
function valueButton(body, x, y, cap, text, tip, open, step) {
  const TW = 40, SW = step ? 16 : 6, W = TW + SW;
  const g = el('g', { transform: `translate(${x} ${y})` }, body);
  caption(body, x + W / 2, y, cap);
  el('title', null, g).textContent = tip;
  el('rect', { width: W, height: 36, rx: 7, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  el('text', { x: W / 2 - (step ? SW / 2 : 0), y: 22, 'text-anchor': 'middle', 'font-size': text.length > 5 ? 10 : 11.5, 'font-weight': 'bold', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
  ui(g, { tap: () => open(g) });
  if (step) {
    el('path', { d: `M${TW} 4 V32 M${TW} 18 H${W - 2}`, stroke: 'var(--tile-edge)', 'stroke-width': 1, 'pointer-events': 'none' }, g);
    [[1, 0, 'Up one step'], [-1, 18, 'Down one step']].forEach(([dir, top, t]) => {
      const a = el('g', { transform: `translate(${TW} ${top})` }, g);
      el('title', null, a).textContent = t;
      el('rect', { width: SW, height: 18, fill: 'transparent' }, a);
      const m = SW / 2, d = dir > 0 ? `M${m - 4} 12 L${m} 7 L${m + 4} 12` : `M${m - 4} 6 L${m} 11 L${m + 4} 6`;
      el('path', { d, fill: 'none', stroke: '#1b1b1b', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, a);
      ui(a, stepper(step, dir));
    });
  }
  return x + W + 4;
}
// the press of a step arrow: one step at once; held, after a pause it repeats, each time a little sooner
// (from 5 to about 30 steps a second); the release ends it as one undo step
const STEP_WAIT = 400, STEP_FIRST = 200, STEP_FASTEST = 33;
function stepper(step, dir) {
  let timer = null;
  const stop = () => { if (timer === null) return; clearTimeout(timer); timer = null; endStyleDrag(); };
  const go = () => { step(dir, 'drag'); refreshStyles(); };
  return {
    down() {
      stop();
      go();
      let wait = STEP_FIRST;
      const again = () => { go(); wait = Math.max(STEP_FASTEST, wait * 0.85); timer = setTimeout(again, wait); };
      timer = setTimeout(again, STEP_WAIT);
    },
    up: stop,
    cancel: stop,
  };
}
// one step of a width (0.5 px) or of an opacity (1%), down (-1) or up (1)
const widthMax = (key) => (key === 'hw' ? Math.max(60, S.style.hgap || 10) : 60);
const widthVal = (key) => (key === 'hw' ? r2(hatchWidth(S.style.hgap || 10, S.style.hw)) : S.style.sw);
const widthStep = (key) => (dir, phase) => setStyle(key, stepValue(widthVal(key), dir, 0.5, 0.5, widthMax(key)), phase);
const opacityLow = (key) => (key === 'fo' ? 0 : 0.05);
const opacityVal = (key) => (key === 'fo' ? S.style.fo ?? 1 : S.style[key] ?? 1);
const opacityStep = (key) => (dir, phase) => setStyle(key, stepValue(opacityVal(key), dir, 0.01, opacityLow(key), 1), phase);
function widthButton(body, x, y, name, key) {
  const v = key === 'hw' ? r2(hatchWidth(S.style.hgap || 10, S.style.hw)) : S.style.sw;
  return valueButton(body, x, y, 'Width', `${v} px`, `${name} thickness: ${v} px. Tap to change it`, (g) => openGridPop(g, `${name}: thickness`, (pg, py) => thicknessPop(pg, py, key)), widthStep(key));
}
function opacityButton(body, x, y, name, key, cap = 'Opacity') {
  const v = Math.round((key === 'fo' ? S.style.fo ?? 1 : S.style[key] ?? 1) * 100);
  return valueButton(body, x, y, cap, `${v}%`, `${name} opacity: ${v}%. Tap to change it`, (g) => openGridPop(g, `${name}: opacity`, (pg, py) => opacityPop(pg, py, key)), opacityStep(key));
}
// the drawing of a fill type (solid, linear, radial), as on its button
function gradFace(g, kind, SZ = 36) {
  let fill = '#1b1b1b';
  if (kind !== 'none') {
    const id = 'ui-gf-' + kind, gr = el(kind === 'linear' ? 'linearGradient' : 'radialGradient', { id }, g);
    el('stop', { offset: 0, 'stop-color': '#1b1b1b' }, gr);
    el('stop', { offset: 1, 'stop-color': '#e9ecef' }, gr);
    fill = `url(#${id})`;
  }
  el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill, stroke: '#1b1b1b', 'stroke-width': 1, 'pointer-events': 'none' }, g);
}
function gradGrid(pg, y) {
  y = gradRow(pg, y, 8);
  if (S.style.grad !== 'none') { textButton(pg, 8, y + 2, PW - 16, 'Swap start and end colors', invertGrad, 'Swap the gradient colors (start <-> end)'); y += 40; }
  return y;
}
// a slider in a popover (it stays open while dragging; the release, which saves the style, closes it)
function popSlider(pg, y, text, t0, set) {
  const tl = label(pg, 8, y + 6, text());
  const sl = slider({ w: PW - 16, set: (v, phase) => { if (v === null) return endStyleDrag(); set(v, phase); tl.textContent = text(); } });
  sl.g.setAttribute('transform', `translate(8 ${y + 12})`);
  sl.render(t0);
  pg.appendChild(sl.g);
  return y + 50;
}
// the next value one step up (dir 1) or down (-1) on a grid of step q, from v (a value off the grid goes to its neighbor on the grid)
export const stepValue = (v, dir, q, lo, hi) => {
  const n = v / q, k = dir > 0 ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1;
  return clamp(Math.round(k * q * 1000) / 1000, lo, hi);
};
function thicknessPop(pg, y, key) {
  const max = () => widthMax(key), val = () => widthVal(key);
  y = popSlider(pg, y, () => `${key === 'hw' && !(S.style.hw > 0) ? '(auto) ' : ''}${val()} px`, tFromSwk(val(), max()), (t, phase) => setStyle(key, swFromTk(t, max()), phase));
  if (key === 'hw' && S.style.hw > 0) {
    // the pattern lines follow the pattern spacing again
    textButton(pg, 8, y - 6, PW - 16, '↺ Automatic (follows the spacing)', () => setStyle('hw', 0), 'The pattern lines follow the pattern spacing again');
    y += 36;
  }
  return y;
}
function opacityPop(pg, y, key) {
  const val = () => opacityVal(key), lo = opacityLow(key);
  return popSlider(pg, y, () => `${Math.round(val() * 100)}%`, val(), (t, phase) => setStyle(key, Math.max(lo, Math.round(t * 20) / 20), phase));
}

// the pattern's size when the shape is stretched, a padlock tile at x, y (right of the Spacing or Size button):
// open (the default) = it scales along with the shape; closed = it keeps its size on the page (`pfix`, see
// patScale in commands.js); a short state text beside it
function sizeLock(body, x, y) {
  const SZ = 36, fixed = !!S.style.pfix;
  caption(body, x + SZ / 2, y, 'Lock');
  const g = el('g', { transform: `translate(${x} ${y})` }, body);
  el('title', null, g).textContent = fixed
    ? 'Pattern size locked: stretching the shape keeps the pattern as it is on the page. Tap so it scales with the shape'
    : 'The pattern scales with the shape when you stretch it. Tap to keep its size instead';
  el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: fixed ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': fixed ? 3 : 1 }, g);
  const ic = el('g', { transform: `translate(${SZ / 2} ${SZ / 2 + 1}) scale(1.8)`, 'pointer-events': 'none' }, g);
  el('path', { d: fixed ? 'M-3.2 -1 V-3.6 A3.2 3.2 0 0 1 3.2 -3.6 V-1' : 'M-3.2 -1 V-5.2 A3.2 3.2 0 0 1 3.2 -5.2 V-3.8', fill: 'none', stroke: '#1b1b1b', 'stroke-width': 1.4, 'stroke-linecap': 'round' }, ic);
  el('rect', { x: -5, y: -1, width: 10, height: 7.5, rx: 1.5, fill: '#1b1b1b' }, ic);
  el('circle', { r: 1.2, cy: 2.6, fill: 'white' }, ic);
  ui(g, { tap: () => setStyle('pfix', !S.style.pfix) });
  label(body, x + SZ + 6, y + 15, fixed ? 'Size locked' : 'Scales with', { 'font-size': 10.5 }).setAttribute('opacity', 0.75);
  label(body, x + SZ + 6, y + 29, fixed ? 'when stretched' : 'the shape', { 'font-size': 10.5 }).setAttribute('opacity', 0.75);
}

// The Styles panel sections. Each draws from y (its title line) and returns
// the y of the next one's title; that way their order, and which Styles palette each lives in, can be
// each person's own (see styleGroups).
// only images selected: they have no fill (no background, gradient or pattern)
const styleNoFill = () => { const t = styleTargets(); return t.length > 0 && t.every((o) => o.type === 'image'); };
const styleSecs = {
  stroke(body, y, width) {
    // Stroke (Daniel, 2026-12-02: one section per thing that has a color, Stroke, Fill and Pattern, each with its
    // own color, thickness, opacity and type side by side; a tap on each button opens it in a popover). On images: the frame.
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill(), name = noFill ? 'Frame' : 'Stroke';
    const sec = styleSection(body, y, width, 'stroke', name, { colors: [st.stroke], text: `${st.sw} px · ${dashSum(st)}` });
    if (!sec.open) return sec.y + 10;
    y = sec.y + 12;
    let x = pad;
    x = colorButton(body, x, y, 'stroke');
    x = widthButton(body, x, y, name, 'sw');
    x = opacityButton(body, x, y, name, noFill ? 'fo' : 'so');
    // the line type: the current one; a tap opens all of them
    choiceButton(body, x, y, pad + inner - x, `Line type: ${nameOf(LINE_BUTTONS, st.dash)}. Tap to choose another`, (g) => {
      el('line', { x1: 8, y1: 28, x2: 26, y2: 8, stroke: '#1b1b1b', 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-dasharray': dashArray({ dash: st.dash, sw: 2 }), 'pointer-events': 'none' }, g);
    }, (g) => openGridPop(g, 'Line type', dashGrid), 'Line');
    y += 36 + 18;
    if (noFill) { // images: their own opacity too
      opacityButton(body, pad, y, 'Image', 'op', 'Image');
      y += 36 + 18;
    }
    // spacing: length of the dashes and gaps, relative to the line type's design
    if (st.dash !== 'solid') {
      const sumText = sec.text;
      const rows = [...(hasDashes(st.dash) ? [['dl', 'Dash length']] : []), ['dg', 'Gap']];
      for (const [key, nm] of rows) {
        const t0 = label(body, pad, y, `${nm} ${fmtX(st[key])}`);
        const sl = slider({
          w: inner,
          set: (t, phase) => {
            if (t === null) return endStyleDrag();
            setStyle(key, dspaceAt(t), phase);
            t0.textContent = `${nm} ${fmtX(S.style[key])}`;
            sumText.textContent = `${S.style.sw} px · ${dashSum(S.style)}`;
          },
        });
        sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
        sl.render(dspaceT(st[key]));
        body.appendChild(sl.g);
        y += 54;
      }
    }
    return y;
  },
  pen(body, y, width) {
    // pen: with the Pen tool or with pen strokes selected
    const penTargets = styleTargets().filter((o) => o.type === 'path');
    return S.tool === 'pen' || penTargets.length ? penSection(body, y, width, penTargets) : y;
  },
  fill(body, y, width) {
    // Fill: the background, a solid color or a gradient (start and end), with its opacity
    const pad = 8, inner = width - 2 * pad, st = S.style;
    if (!canFill()) return y;
    const grad = st.grad !== 'none';
    const sum = st.grad === 'linear' ? `Linear ${st.gang}°` : st.grad === 'radial' ? 'Radial' : colorName(st.fill);
    const sec = styleSection(body, y, width, 'fill', 'Fill', { colors: grad ? [st.fill, st.fill2] : [st.fill], text: sum });
    if (!sec.open) return sec.y + 10;
    y = sec.y + 12;
    let x = colorButton(body, pad, y, 'fill', grad ? 'Start' : 'Color');
    if (grad) x = colorButton(body, x, y, 'fill2', 'End');
    x = opacityButton(body, x, y, 'Fill', 'fa');
    // solid or gradient: the current one; a tap opens the three (and the swap of the gradient colors)
    choiceButton(body, x, y, pad + inner - x, `${nameOf(GRAD_BUTTONS, st.grad)}. Tap to choose solid, linear or radial`, (g) => gradFace(g, st.grad), (g) => openGridPop(g, 'Fill type', gradGrid), 'Type');
    y += 36 + 18;
    if (grad) {
      // one tap reverses the gradient (start <-> end colors), linear or radial; one undo step
      textButton(body, pad, y - 6, inner, '⇄ Reverse colors', invertGrad, 'Reverse the gradient: swap the start and end colors');
      y += 40;
      // the gradient's direction and size are adjusted on the drawing itself, by the dots
      label(body, pad, y, 'Drag the gradient dots on the drawing').setAttribute('opacity', 0.75);
      y += 22;
    }
    return y;
  },
  pattern(body, y, width) {
    // Pattern on top of the fill: which pattern or tiling, its color, line thickness and opacity, then its own settings
    const pad = 8, inner = width - 2 * pad, st = S.style;
    if (!canFill()) return y;
    const PAT_SHORT = { stipple: 'Stippling', halftone: 'Halftone', sketch: 'Hand-drawn', engrave: 'Engraving', weave: 'Weave', voronoi: 'Voronoi', crackle: 'Craquelure', wood: 'Wood', marble: 'Marble', orange: 'Orange peel', leather: 'Leather', skin: 'Skin', bark: 'Bark', coral: 'Coral', lichen: 'Lichen', tile: 'Tiling', diag1: 'Hatch /', diag2: 'Hatch \\', horiz: 'Horizontal', vert: 'Vertical', cross: 'Cross', grid: 'Grid', checker: 'Checker', dots: 'Dots', zig: 'Zigzag' };
    const on = st.hatch !== 'solid';
    const sec = styleSection(body, y, width, 'pattern', 'Pattern', on ? { colors: st.hatch === 'tile' ? [] : [st.hcol], text: PAT_SHORT[st.hatch] || st.hatch } : { text: 'None' });
    if (!sec.open) return sec.y + 10;
    y = sec.y + 12;
    let x = pad;
    if (on && st.hatch !== 'tile') x = colorButton(body, x, y, 'hcol'); // (a tiling keeps its motif's colors)
    if (on && patLines()) x = widthButton(body, x, y, 'Pattern', 'hw');
    if (on) x = opacityButton(body, x, y, 'Pattern', 'pa');
    const patName = st.hatch === 'tile' ? 'Tiling' : nameOf([...HATCH_BUTTONS, ...TEXTURE_BUTTONS], st.hatch);
    choiceButton(body, x, y, on ? pad + inner - x : 96, `Pattern: ${patName}. Tap to choose a pattern or a tiling`, (g) => {
      if (st.hatch === 'tile' && st.htl) tileThumb(el('g', { transform: 'translate(3 3)' }, g), st.htl, 30, 30);
      else hatchFace(g, st.hatch);
    }, (g) => openGridPop(g, 'Pattern on top', patternGrid), 'Type');
    y += 36 + 18;
    if (st.hatch === 'tile' && !tiling) {
      // tiling: its size on this shape (1 = as drawn in its tab), 10% to 400%: a value button (tap = slider on a
      // log scale, arrows = 5% steps) with the size padlock beside it
      const v = Math.round((st.hts || 1) * 100);
      x = valueButton(body, pad, y, 'Size', `${v}%`, `Tiling size: ${v}%. Tap to change it`,
        (g) => openGridPop(g, 'Tiling size', (pg, py) => popSlider(pg, py, () => `${Math.round((S.style.hts || 1) * 100)}%`,
          Math.log((S.style.hts || 1) / 0.1) / Math.log(40), (t, phase) => setStyle('hts', Math.round(0.1 * 40 ** t * 100) / 100, phase))),
        (dir, phase) => setStyle('hts', stepValue(S.style.hts || 1, dir, 0.05, 0.1, 4), phase));
      sizeLock(body, x, y);
      y += 36 + 18;
      // the selected shapes' tiling becomes real shapes: a group per copy of the motif
      if ([...S.sel].some((id) => canExplode(S.doc.objects[id]))) {
        textButton(body, pad, y - 6, inner, 'Tiling to shapes', explodeTiling,
          'Turn the tiling of the selected shapes into ordinary shapes: each copy of the motif becomes a group (inside one group with the shape), so you can delete or change copies one by one');
        y += 36;
      }
    } else if (st.hatch !== 'solid' && st.hatch !== 'tile') {
      // pattern spacing, 3 to 1000 px (Daniel, 2026-12-03: a compact value button like Width and Opacity instead
      // of an always visible slider; tap = slider on a log scale, arrows = 1 px steps), size padlock beside it
      x = valueButton(body, pad, y, 'Spacing', `${st.hgap} px`, `Pattern spacing: ${st.hgap} px. Tap to change it`,
        (g) => openGridPop(g, 'Pattern spacing', (pg, py) => popSlider(pg, py, () => `${S.style.hgap} px`,
          tFromGap(S.style.hgap), (t, phase) => setStyle('hgap', gapFromT(t), phase))),
        (dir, phase) => setStyle('hgap', stepValue(S.style.hgap || 10, dir, 1, HGAP[0], HGAP[1]), phase));
      sizeLock(body, x, y);
      y += 36 + 18;
      if (isTexture(st.hatch)) {
        // another layout of the same texture (its seed)
        textButton(body, pad, y - 6, inner, '🎲 Shuffle the texture', () => setStyle('hsd', 1 + Math.floor(Math.random() * 99999)),
          'Another random layout of the same texture (same grain and colors)');
        y += 36;
      }
      // the selected shapes' pattern becomes real shapes (one per line, dot or square, in a group with the shape)
      if ([...S.sel].some((id) => canExplodePattern(S.doc.objects[id]))) {
        textButton(body, pad, y - 6, inner, 'Pattern to shapes', explodePattern,
          'Turn the pattern of the selected shapes into ordinary shapes: each line, dot or square becomes a shape, all in one group with the shape (which keeps its background)');
        y += 36;
      }
    }
    if (st.hatch !== 'solid' && !(st.hatch === 'tile' && tiling)) {
      // noise on the pattern only (Daniel, 2026-12-06): Noise (its strength) and Grain (its size), value buttons that
      // open a slider; at 0 the pattern is the usual one (same files)
      const nz = Math.round((st.pnz || 0) * 100), o1 = S.doc.objects[[...S.sel][0]];
      const grain = () => Math.round(S.style.png || patNoiseGrain({ ...(o1 || {}), ...S.style }));
      x = valueButton(body, pad, y, 'Noise', `${nz}%`, `Noise on the pattern: ${nz}%. Tap to change it (the shape's outline stays as it is)`,
        (g) => openGridPop(g, 'Pattern noise', (pg, py) => popSlider(pg, py, () => `${Math.round((S.style.pnz || 0) * 100)}%`, S.style.pnz || 0,
          (t, phase) => setStyle('pnz', Math.round(t * 100) / 100, phase))),
        (dir, phase) => setStyle('pnz', stepValue(S.style.pnz || 0, dir, 0.01, 0, 1), phase));
      if (st.pnz > 0) {
        valueButton(body, x, y, 'Grain', `${grain()} px`, `Size of the pattern noise's waves: ${grain()} px. Tap to change it`,
          (g) => openGridPop(g, 'Pattern noise: grain', (pg, py) => popSlider(pg, py, () => `${grain()} px`, Math.log(grain() / 2) / Math.log(500),
            (t, phase) => setStyle('png', Math.round(2 * 500 ** t), phase))),
          (dir, phase) => setStyle('png', stepValue(grain(), dir, 1, 2, 1000), phase));
      }
      y += 36 + 18;
      // light and shade over the pattern: off, linear or radial (always at full strength: how strong it
      // looks is set by the length of its segment on the drawing, the "pattern gradient" dots)
      label(body, pad, y, 'Light and shade');
      y += 8;
      const SZ = 36, cur = st.hlum > 0 ? st.hlk || 'linear' : 'off';
      const kinds = [['off', 'No light and shade'], ['linear', 'Light and shade from one side to the other'], ['radial', 'Light and shade from a center point to the edge']];
      kinds.forEach(([kind, title], i) => {
        const on = cur === kind;
        const g = el('g', { transform: `translate(${pad + i * (SZ + 4)} ${y})` }, body);
        el('title', null, g).textContent = title;
        el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
        if (kind === 'off') el('path', { d: `M8 ${SZ - 8}L${SZ - 8} 8`, stroke: '#e03131', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, g);
        else {
          const id = 'ui-hl-' + kind, gr = el(kind === 'linear' ? 'linearGradient' : 'radialGradient', { id }, g);
          el('stop', { offset: 0, 'stop-color': '#ffffff' }, gr);
          el('stop', { offset: 1, 'stop-color': '#000000' }, gr);
          el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill: `url(#${id})`, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
        }
        ui(g, {
          tap: () => {
            if (kind === 'off') return setStyle('hlum', 0);
            const pairs = [];
            if ((S.style.hlk || 'linear') !== kind) pairs.push(['hlk', kind]);
            if (!(S.style.hlum > 0)) pairs.push(['hlum', 1]); // (turned on at full strength; linear <-> radial keeps it)
            if (pairs.length) setStyles(pairs); // one undo step
          },
        });
      });
      if (cur !== 'off') {
        // its strength (hlum, 5% to 100%) as a compact value button right of the three kinds (Daniel, 2026-12-03):
        // tap = slider in a popover, arrows = 1% steps; its direction and size are set by its dots on the drawing
        const v = Math.round(st.hlum * 100);
        valueButton(body, pad + 3 * (SZ + 4) + 4, y, 'Strength', `${v}%`, `Light and shade strength: ${v}%. Tap to change it (drag its dots on the drawing to set its direction and size)`,
          (g) => openGridPop(g, 'Light and shade: strength', (pg, py) => popSlider(pg, py, () => `${Math.round(S.style.hlum * 100)}%`, S.style.hlum,
            (t, phase) => setStyle('hlum', Math.max(0.05, Math.round(t * 100) / 100), phase))),
          (dir, phase) => setStyle('hlum', stepValue(S.style.hlum, dir, 0.01, 0.05, 1), phase));
      }
      y += SZ + 8;
    }
    return y;
  },
};

// ---- the Styles palettes: dragging a section's title changes its order; dropped outside the panels,
// it becomes a Styles palette of its own (which can become a tab like the others); dropped on another
// Styles palette, it goes into it, at the marked spot. Dragging a Styles palette by its cover and dropping it on
// another merges the two. All Styles palettes are the same: the name comes from the sections they have
// ("Styles: Colors and Thickness"), and the one left empty disappears.
// Kept in the browser: [{ id: 'style' | 'style-<uid>', s: [sections, in order] }];
// each palette's position stays with it (pal.<id>), like the other panels'.
const STYLE_SECS = [['stroke', 'Stroke'], ['pen', 'Pen'], ['fill', 'Fill'], ['pattern', 'Pattern']]; // (2026-12-02: Colors, Thickness, Line type and Opacity went into these)
const secName = (k) => nameOf(STYLE_SECS, k);
const defaultStyleGroups = () => [{ id: 'style', s: STYLE_SECS.map(([k]) => k) }];
function loadStyleGroups() {
  const keys = STYLE_SECS.map(([k]) => k), seen = new Set(), out = [];
  for (const g of store.get('styleGroups', null) || []) {
    if (!g || typeof g.id !== 'string' || !/^style(-[\w-]+)?$/.test(g.id) || !Array.isArray(g.s) || out.some((x) => x.id === g.id)) continue;
    const s = g.s.filter((k) => keys.includes(k) && !seen.has(k));
    for (const k of s) seen.add(k);
    if (s.length) out.push({ id: g.id, s });
  }
  if (!out.length) return defaultStyleGroups();
  // a section that isn't in any (new, from a newer version): goes into the first palette, near
  // its place in the default order
  const first = out[0];
  keys.forEach((k, i) => {
    if (seen.has(k)) return;
    const at = first.s.findIndex((x) => keys.indexOf(x) > i);
    first.s.splice(at < 0 ? first.s.length : at, 0, k);
  });
  return out;
}
let styleGroups = loadStyleGroups();
// the name: "Styles" with all sections; otherwise "Styles: Colors and Thickness" (shortened on the cover
// if it doesn't fit; the tab shows the full name)
const styleGroupTitle = (g) => {
  if (STYLE_SECS.every(([k]) => k === 'pen' || g.s.includes(k))) return 'Styles'; // (Pen only shows with the pen: it doesn't count)
  const n = g.s.map(secName);
  return 'Styles: ' + (n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0] || '');
};
// everything that changes the style rebuilds all the Styles palettes
export function refreshStyles() {
  shownKey = sectionsKey();
  refreshGridPop();
  for (const g of styleGroups) panels[g.id]?.refresh();
  syncColorPicker(); // the Color palette follows the color of the current tab
}

// which sections the Styles palettes show depends on the selection: Fill and Pattern only for what can be filled
// (a closed curve, not an open one), Frame instead of Stroke for images, Pen for pen strokes. When that changes
// without a style change (a curve closed or opened, undone, deselected, changed in another tab), they are rebuilt.
let shownKey = '';
const sectionsKey = () => `${canFill()}|${styleNoFill()}|${S.tool === 'pen' || styleTargets().some((o) => o.type === 'path')}`;
export function syncStyleSections() {
  if (sectionsKey() !== shownKey) refreshStyles();
}

export let curStyle = null; // the Styles palette being drawn (the section titles register in it)
function buildStyleGroup(id, body, width) {
  const g = styleGroups.find((x) => x.id === id) || { id, s: [] }, P = panels[id];
  curStyle = [];
  // each section on a card of its own, with a see-through gap between them (like the buttons of a palette)
  const GAP = 20; // (8 px between cards)
  let y = 18, shown = 0;
  for (const k of g.s) {
    const y0 = y, prev = body.lastChild; // (the card goes behind this section's content)
    y = styleSecs[k](body, y, width);
    if (y === y0) continue; // (a section that doesn't show now, like Pen)
    const card = el('rect', { x: 0, y: y0 - 18, width, height: y - y0 + 12, rx: 8, fill: 'var(--panel)', stroke: 'var(--panel-edge)', 'stroke-width': 1, 'pointer-events': 'none' });
    body.insertBefore(card, prev ? prev.nextSibling : body.firstChild); // (taps go to the panel background behind it)
    y += GAP;
    shown++;
  }
  if (shown) y -= GAP;
  const heads = curStyle;
  curStyle = null;
  if (P) P.heads = heads;
  // a palette with only sections that don't show now (like Pen, without the pen): disappears along
  if (P?.setShown(heads.length > 0) && heads.length) P.fitTitle();
  if (!heads.length) return 32;
  return y - 6;
}

function makeStylePanel(g, x, y, open = true) {
  const P = new Panel(G.menu, { id: g.id, title: styleGroupTitle(g), width: PW, x, y, open, zoomable: true, cards: true, build: (body, w) => buildStyleGroup(g.id, body, w) });
  panels[g.id] = P;
  P.onMoved = () => joinIfOver(P);
  return P;
}

// the first one stays at the Styles panel's default place; the others, to its left (until each one
// have its place saved)
export function makeStylePanels(h) {
  styleGroups.forEach((g, i) => makeStylePanel(g, Math.max(0, h.style.x - i * (PW + 10)), h.style.y, i ? true : h.style.open));
}

function dropStylePanel(id) {
  panels[id]?.destroy();
  delete panels[id];
  store.set('pal.' + id, null);
}

function saveStyleGroups() {
  for (const g of styleGroups.filter((x) => !x.s.length)) dropStylePanel(g.id);
  styleGroups = styleGroups.filter((x) => x.s.length);
  store.set('styleGroups', styleGroups);
  for (const g of styleGroups) panels[g.id]?.setTitle(styleGroupTitle(g));
  refreshStyles();
}

// a Styles palette dropped (by its cover) on another: its sections go to the end of the other
function joinIfOver(P) {
  const src = styleGroups.find((g) => panels[g.id] === P);
  if (!src || P.dock) return;
  const cx = P.x + P.width / 2, cy = P.y + 12;
  const dst = [...styleGroups].reverse().find((g) => {
    const Q = panels[g.id];
    if (g === src || !Q || !Q.shown || Q.g.style.display === 'none') return false;
    const r = Q.g.getBoundingClientRect();
    return cx > r.left + 10 && cx < r.right - 10 && cy > r.top + 4 && cy < r.bottom - 4;
  });
  if (!dst) return;
  dst.s.push(...src.s);
  src.s = [];
  saveStyleGroups();
  toast(`Joined: ${styleGroupTitle(dst)}`);
}

// "restore the palettes": all sections go back to a single Styles palette, in the default order
export function resetStyleGroups() {
  for (const g of styleGroups) if (g.id !== 'style') dropStylePanel(g.id);
  styleGroups = defaultStyleGroups();
  store.set('styleGroups', null);
  if (!panels.style) {
    const h = panelHomes();
    makeStylePanel(styleGroups[0], h.style.x, h.style.y, h.style.open);
  }
  panels.style.setTitle('Styles');
}

// dragging a section's title (a tap, without dragging, collapses or opens the section)
export function secDrag(key, title) {
  let d = null;
  return {
    move(e, dx, dy, moved) {
      if (!moved) return;
      if (!d) d = startSecDrag(key, title);
      d.track(e);
    },
    up(e) { if (d) { d.track(e); d.drop(e); d = null; } },
    cancel() { if (d) { d.end(); d = null; } },
  };
}

function startSecDrag(key, title) {
  // the title that goes with the pointer, looking like the covers and menus
  const ghost = el('g', { class: 'nohit' }, G.top);
  el('rect', { width: PW - 16, height: 24, rx: 6, fill: 'url(#gradOff)', stroke: 'var(--pick)', 'stroke-width': 2 }, ghost);
  el('text', { x: 12, y: 16.5, 'font-size': 12, 'font-weight': 'bold', 'font-family': 'Helvetica, Arial, sans-serif', fill: 'var(--ink)' }, ghost).textContent = title;
  const mark = el('line', { class: 'nohit', stroke: 'var(--pick)', 'stroke-width': 3, 'stroke-linecap': 'round', visibility: 'hidden' }, G.top);
  let at = null; // { g: the palette (group), i: position } where the section would go in
  const inside = (r, x, y, m = 6) => r.width > 0 && x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
  const track = (ev) => {
    const x = ev.clientX, y = ev.clientY;
    ghost.setAttribute('transform', `translate(${x - 30} ${y + 10})`); // below the pointer: the insertion mark stays in view
    setCursor('grabbing');
    at = null;
    for (const g of [...styleGroups].reverse()) {
      const P = panels[g.id];
      if (!P || !P.shown) continue;
      const body = P.g.style.display !== 'none' ? P.g.getBoundingClientRect() : null;
      const tab = P.tab && P.tab.g.style.display !== 'none' ? P.tab.g.getBoundingClientRect() : null;
      const onBody = body && inside(body, x, y), onTab = tab && inside(tab, x, y);
      if (!onBody && !onTab) continue;
      // over a section: goes in before it if the pointer is on the top half
      let i = g.s.length, ly = body ? body.bottom - 5 : tab.bottom + 3, r = body || tab;
      if (onBody && P.t > 0.5) {
        for (const h of P.heads || []) {
          const hr = h.g.getBoundingClientRect();
          if (hr.top + hr.height / 2 > y) { i = g.s.indexOf(h.key); ly = hr.top - 4; break; }
        }
      }
      at = { g, i };
      setAttrs(mark, { x1: r.left + 8, x2: r.right - 8, y1: ly, y2: ly, visibility: 'visible' });
      return;
    }
    mark.setAttribute('visibility', 'hidden');
  };
  const end = () => { ghost.remove(); mark.remove(); };
  const drop = (ev) => {
    end();
    const src = styleGroups.find((g) => g.s.includes(key));
    if (!src) return;
    const from = src.s.indexOf(key);
    if (at) {
      let i = at.i;
      if (at.g === src && from < i) i--;
      if (at.g === src && i === from) return;
      src.s.splice(from, 1);
      at.g.s.splice(i, 0, key);
      return saveStyleGroups();
    }
    // outside: on another palette or panel is not a place for it
    const t = document.elementFromPoint(ev.clientX, ev.clientY);
    if (t && (G.menu.contains(t) || G.top.contains(t))) return toast('Drop the section on an empty spot, or on a Styles palette');
    const px = ev.clientX - 30, py = ev.clientY - 12;
    if (src.s.length === 1) {
      // the palette's only section: it is the palette that moves
      const P = panels[src.id];
      P.undock(true);
      Object.assign(P, { x: px, y: py, open: true, t: 1 });
      P.layout();
      P.clampToView();
      P.save();
      return;
    }
    src.s.splice(from, 1);
    const g = { id: 'style-' + uid(), s: [key] };
    styleGroups.push(g);
    // the new palette keeps the size (zoom) of the one the section came from
    const z = panels[src.id]?.z;
    if (z && z !== 1) store.set('pal.' + g.id, { z });
    const P = makeStylePanel(g, px, py);
    saveStyleGroups();
    P.clampToView();
    P.save(); // its place is saved, like the other panels'
    if (!store.get('styleSplitTip', false)) {
      store.set('styleSplitTip', true);
      toast('New Styles palette: drag a section title onto another Styles palette to join them');
    }
  };
  return { track, drop, end };
}

// the pattern has a width of its own: there is a line or dot pattern (the checkerboard has no width)
function patLines() {
  const t = styleTargets(), ok = (k) => !!k && k !== 'solid' && k !== 'checker' && k !== 'tile'; // (a tiling: its motif's own widths)
  if (t.length) return t.some((o) => fillable(o) && ok(fillLayers(o).pat));
  return ok(S.style.hatch) && S.style.hcol !== 'none';
}
