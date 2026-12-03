// color-picker.js — the Color palette, opened by the "+" tile (Styles > Colors and the drawing background).
// A palette like the others (drag by the title, collapse, push to an edge to make a tab): a
// saturation/brightness square, a hue bar, hex, RGB and HSL fields, the screen eyedropper (where the
// browser has one), the colors already in the drawing and the recently chosen ones.
// It changes the color the Colors tab of Styles is showing (stroke, background, gradient end, pattern),
// or the drawing background when opened from the Background menu. While dragging, the change only shows;
// on release it becomes a single undo step.

import { Panel, clamp, el, store, ui } from '../ui.js';
import { docBg } from '../shared.js';
import { G, S, panels } from './state.js';
import { PW, freeSpot } from './palettes.js';
import { setStyle } from './commands.js';
import { openEditor } from './textbox.js';
import { toast } from './chips.js';
import { label } from './object-buttons.js';
import { refreshStyles } from './styles-panel.js';
import { applyBgColor } from './theme.js';
import { hexToRgb, hslToRgb, hsvToRgb, normHex, pushRecent, rgbToHex, rgbToHsl, rgbToHsv, usedColors } from './color-math.js';

const TITLES = { stroke: 'Stroke color', fill: 'Fill color', fill2: 'Gradient end color', hcol: 'Pattern color', bg: 'Drawing background' };
const PAD = 8, INNER = PW - 2 * PAD, SQ_H = 120, HUE_H = 14, MINI = 28; // (small squares big enough for a finger)

// what the palette is editing and the color it shows
const P = { key: 'stroke', hex: '#1971c2', hsv: { h: 210, s: 0.8, v: 0.8 }, before: '#1971c2', dragging: false, parts: null };

const recent = () => store.get('recentColors', []);

// "My colors": the person's saved colors (this browser), shown by the "Mine" set of the Styles grid
export const MY_MAX = 8; // as many as the grid has squares for them
export const myColors = () => store.get('myColors', []).map(normHex).filter(Boolean);
export function addMyColor(hex) {
  const h = normHex(hex), list = myColors();
  if (!h || list.includes(h)) return;
  if (list.length >= MY_MAX) return toast(`My colors is full (${MY_MAX}): remove one in the Color palette first`);
  store.set('myColors', [...list, h]);
  toast('Saved to My colors');
}
function removeMyColor(hex) {
  store.set('myColors', myColors().filter((c) => c !== hex));
  toast('Removed from My colors');
}
const currentOf = (key) => normHex(key === 'bg' ? docBg(S.doc) : S.style[key]);

function apply(hex, phase) {
  if (P.key === 'bg') applyBgColor(hex, phase);
  else setStyle(P.key, hex, phase);
  if (phase !== 'move') store.set('recentColors', pushRecent(recent(), hex));
}

// a new color (typed, tapped, picked): the hue of grays is kept
function setHex(h, phase = 'set') {
  h = normHex(h);
  if (!h) return;
  const n = rgbToHsv(hexToRgb(h));
  P.hsv = { h: n.s ? n.h : P.hsv.h, s: n.s, v: n.v };
  P.hex = h;
  apply(h, phase);
  panels.color?.refresh();
}

// shows a color without applying it (the selection or the Colors tab changed)
function showColor(h) {
  h = normHex(h);
  if (!h || h === P.hex) return;
  const n = rgbToHsv(hexToRgb(h));
  P.hsv = { h: n.s ? n.h : P.hsv.h, s: n.s, v: n.v };
  P.hex = h;
}

function defs() {
  if (document.getElementById('zcHue')) return;
  const d = el('defs', null, G.menu);
  const grad = (id, attrs, stops) => {
    const g = el('linearGradient', { id, ...attrs }, d);
    stops.forEach(([o, c, a = 1]) => el('stop', { offset: o, 'stop-color': c, 'stop-opacity': a }, g));
  };
  grad('zcHue', { x1: 0, x2: 1, y1: 0, y2: 0 }, ['#f00', '#ff0', '#0f0', '#0ff', '#00f', '#f0f', '#f00'].map((c, i) => [i / 6, c]));
  grad('zcWhite', { x1: 0, x2: 1, y1: 0, y2: 0 }, [[0, '#fff'], [1, '#fff', 0]]);
  grad('zcBlack', { x1: 0, x2: 0, y1: 0, y2: 1 }, [[0, '#000', 0], [1, '#000']]);
}

// moves the markers and the sample during a drag, without rebuilding the panel
function updateParts() {
  const p = P.parts;
  if (!p) return;
  p.hueRect.setAttribute('fill', rgbToHex(hsvToRgb({ h: P.hsv.h, s: 1, v: 1 })));
  p.svDot.setAttribute('cx', P.hsv.s * INNER);
  p.svDot.setAttribute('cy', (1 - P.hsv.v) * SQ_H);
  p.hueDot.setAttribute('cx', (P.hsv.h / 360) * INNER);
  p.now.setAttribute('fill', P.hex);
  p.hexText.textContent = P.hex;
}

// a field (rounded rectangle with dark text) that opens the keyboard when tapped
function field(body, x, y, w, text, tip, done) {
  const g = el('g', { transform: `translate(${x} ${y})` }, body);
  el('title', null, g).textContent = tip;
  const r = el('rect', { width: w, height: 28, rx: 5, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  const t = el('text', { x: w / 2, y: 18.5, 'font-size': 12.5, fill: '#1b1b1b', 'text-anchor': 'middle', 'pointer-events': 'none' }, g);
  t.textContent = text;
  ui(g, {
    tap() {
      const b = r.getBoundingClientRect();
      openEditor({ x: b.left + 2, y: b.top + 2, size: 13, value: t.textContent, single: true, width: Math.max(b.width - 6, 60), done: (v) => v !== null && done(v.trim()) });
    },
  });
  return t;
}

function textTile(body, x, y, w, text, tip, tap) {
  const g = el('g', { transform: `translate(${x} ${y})` }, body);
  el('title', null, g).textContent = tip;
  el('rect', { width: w, height: 30, rx: 6, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  el('text', { x: w / 2, y: 19.5, 'font-size': 12, 'font-weight': 'bold', fill: '#1b1b1b', 'text-anchor': 'middle', 'pointer-events': 'none' }, g).textContent = text;
  ui(g, { tap });
}

// a row of small squares; returns the y below it
function miniRow(body, y, title, list) {
  if (!list.length) return y;
  label(body, PAD, y + 10, title);
  y += 16;
  const per = 6, gap = (INNER - per * MINI) / (per - 1);
  list.slice(0, 2 * per).forEach((c, i) => {
    const g = el('g', { transform: `translate(${PAD + (i % per) * (MINI + gap)} ${y + Math.floor(i / per) * (MINI + gap)})` }, body);
    el('title', null, g).textContent = c;
    el('rect', { width: MINI, height: MINI, rx: 4, fill: c }, g);
    const on = c === P.hex;
    el('rect', { width: MINI, height: MINI, rx: 4, fill: 'none', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
    ui(g, { tap: () => setHex(c) });
  });
  return y + Math.ceil(Math.min(list.length, 2 * per) / per) * (MINI + gap);
}

function buildColorPanel(body) {
  defs();
  let y = 8;
  // saturation (left-right) and brightness (up-down) for the current hue
  const sq = el('g', { transform: `translate(${PAD} ${y})` }, body);
  el('title', null, sq).textContent = 'Saturation (left-right) and brightness (up-down): drag';
  const hueRect = el('rect', { width: INNER, height: SQ_H, rx: 6 }, sq);
  el('rect', { width: INNER, height: SQ_H, rx: 6, fill: 'url(#zcWhite)' }, sq);
  el('rect', { width: INNER, height: SQ_H, rx: 6, fill: 'url(#zcBlack)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, sq);
  const svDot = el('circle', { r: 7, fill: 'none', stroke: 'white', 'stroke-width': 2.5, 'pointer-events': 'none' }, sq);
  y += SQ_H + 10;
  // hue
  const hb = el('g', { transform: `translate(${PAD} ${y})` }, body);
  el('title', null, hb).textContent = 'Hue: drag';
  el('rect', { width: INNER, height: HUE_H, rx: HUE_H / 2, fill: 'url(#zcHue)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, hb);
  el('rect', { y: -6, width: INNER, height: HUE_H + 12, fill: 'transparent' }, hb); // a larger target for the finger
  const hueDot = el('circle', { cy: HUE_H / 2, r: 9, fill: 'none', stroke: 'white', 'stroke-width': 3, 'pointer-events': 'none' }, hb);
  y += HUE_H + 12;
  const drag = (g, onPoint, h) => {
    const at = (e, phase) => {
      const m = g.getScreenCTM();
      if (!m) return;
      onPoint(clamp((e.clientX - m.e) / (m.a || 1) / INNER, 0, 1), clamp((e.clientY - m.f) / (m.d || 1) / h, 0, 1));
      P.hex = rgbToHex(hsvToRgb(P.hsv));
      P.dragging = phase === 'move';
      updateParts();
      apply(P.hex, phase);
    };
    ui(g, { down: (e) => at(e, 'move'), move: (e) => at(e, 'move'), up: (e) => { at(e, 'end'); panels.color?.refresh(); } });
  };
  drag(sq, (x, yy) => { P.hsv.s = x; P.hsv.v = 1 - yy; }, SQ_H);
  drag(hb, (x) => { P.hsv.h = Math.min(x * 360, 359.9); }, HUE_H);
  // before / now, and the hex code
  const cmp = el('g', { transform: `translate(${PAD} ${y})` }, body);
  el('title', null, cmp).textContent = 'Before (tap to go back to it) and now';
  el('rect', { width: 28, height: 28, rx: 5, fill: P.before }, cmp);
  const now = el('rect', { x: 28, width: 28, height: 28, rx: 5, fill: P.hex }, cmp);
  el('rect', { width: 56, height: 28, rx: 5, fill: 'none', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, cmp);
  ui(cmp, { tap: () => setHex(P.before) });
  const hexText = field(body, PAD + 62, y, INNER - 62, P.hex, 'Hexadecimal code, like #1971c2 or #17c: tap to type', (v) => (normHex(v) ? setHex(v) : toast('Type a code like #1971c2')));
  y += 34;
  // RGB and HSL
  const rgb = hexToRgb(P.hex), hsl = rgbToHsl(rgb);
  const col = (INNER - 30 - 8) / 3;
  const nums = (yy, name, vals, tips, make) => {
    label(body, PAD, yy + 18, name, { 'font-weight': 'bold' });
    vals.forEach((v, i) => field(body, PAD + 30 + i * (col + 4), yy, col, String(v), tips[i] + ': tap to type', (s) => {
      const n = Number(s.replace(',', '.'));
      if (!s || !Number.isFinite(n)) return toast('Type a number');
      const all = vals.slice();
      all[i] = n;
      setHex(rgbToHex(make(all)));
    }));
  };
  nums(y, 'RGB', [rgb.r, rgb.g, rgb.b], ['Red (0–255)', 'Green (0–255)', 'Blue (0–255)'],
    ([r, g, b]) => ({ r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255) }));
  y += 34;
  nums(y, 'HSL', [Math.round(hsl.h), Math.round(hsl.s * 100), Math.round(hsl.l * 100)], ['Hue (0–360)', 'Saturation (0–100)', 'Lightness (0–100)'],
    ([h, s, l]) => hslToRgb({ h: ((h % 360) + 360) % 360, s: clamp(s, 0, 100) / 100, l: clamp(l, 0, 100) / 100 }));
  y += 36;
  P.parts = { hueRect, svDot, hueDot, now, hexText };
  updateParts();
  // the colors of the drawing and the recent ones
  y = miniRow(body, y, 'In this drawing', usedColors(Object.values(S.doc.objects)));
  y = miniRow(body, y + 4, 'Recent', recent());
  // My colors: save the current color, or take it out
  y += 8;
  const saved = myColors().includes(P.hex);
  textTile(body, PAD, y, INNER, saved ? 'Remove from My colors' : 'Save to My colors',
    saved ? 'Take this color out of your saved colors (the "Mine" set in Styles)' : 'Keep this color in your saved colors (the "Mine" set in Styles)',
    () => { if (saved) removeMyColor(P.hex); else addMyColor(P.hex); panels.color?.refresh(); refreshStyles(); });
  y += 30 + 6;
  // eyedropper (Chrome and Edge on a computer) and close
  const eye = 'EyeDropper' in window, half = (INNER - 6) / 2;
  if (eye) {
    textTile(body, PAD, y, half, 'Eyedropper', 'Pick a color from anywhere on the screen', async () => {
      try { const r = await new window.EyeDropper().open(); setHex(r.sRGBHex); } catch { /* cancelled */ }
    });
  }
  textTile(body, eye ? PAD + half + 6 : PAD, y, eye ? half : INNER, 'Close', 'Close the Color palette', closeColorPicker);
  return y + 30 + 10;
}

// first place of the palette: just left of Styles, below whatever is already there (like Levels)
function homeSpot(st, h = 560) {
  const x = Math.max(10, st.left - PW - 10);
  const taken = [...S.ui.strips.map((s) => s.back), ...Object.values(panels).filter((p) => p.shown !== false).map((p) => p.g)].map((n) => n.getBoundingClientRect());
  for (let y = st.top; y + h < window.innerHeight - 10; y += 10) {
    if (!taken.some((r) => x < r.right + 10 && x + PW > r.left - 10 && y < r.bottom + 10 && y + h > r.top - 10)) return { x, y };
  }
  return freeSpot(x, st.top, PW, h);
}

export const colorPickerOpen = () => !!panels.color?.shown;

export function closeColorPicker() {
  panels.color?.setShown(false);
}

// Opens (or points) the Color palette at a color: key = 'stroke', 'fill', 'fill2', 'hcol' or 'bg'
export function openColorPicker(key) {
  P.key = key;
  P.hex = null;
  showColor(currentOf(key) || (key === 'bg' ? '#d0ebff' : '#1971c2'));
  P.before = P.hex;
  let p = panels.color;
  if (!p) {
    const st = Object.values(panels).find((x) => x.id?.startsWith?.('style') && x.shown !== false)?.g.getBoundingClientRect();
    const home = st ? homeSpot(st) : { x: 10, y: 80 };
    p = panels.color = new Panel(G.menu, { id: 'color', title: TITLES[key], width: PW, ...home, open: true, build: buildColorPanel });
  }
  p.setTitle(TITLES[key]);
  p.setShown(true);
  if (p.dock) p.setDrawer(true);
  else if (!p.open) p.toggle();
  p.front();
  p.refresh();
  p.clampToView();
}

// Styles changed (selection, undo...): the open palette shows the current value of its color
export function syncColorPicker() {
  const p = panels.color;
  if (!p?.shown || P.dragging) return;
  // (it keeps the color it was opened for: each color button of Styles opens it with its own key, so it
  // must not jump to another one, e.g. to the stroke while the fill color is being chosen)
  const h = currentOf(P.key);
  if (h && h !== P.hex) { showColor(h); p.refresh(); }
}
