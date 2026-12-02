// selection.js — selection: selecting, the frame with its handles, the PDF handle and the gradient handles
// (moved out of app.js; the parts connect through import/export, see app.js)

import { clamp, el, store } from '../ui.js';
import { queueShapesPanel } from './shapes-panel.js';
import { showInfo } from './shape-options.js';
import { fillable, opacities } from './commands.js';
import { refreshStyles } from './styles-panel.js';
import { GEO, boxCenter, corners, fillLayers, gradBox, gradPts, lumKind, lumPts, lineCurve, lineFrame, lineHeads, localBox, nibOf, rotatePoint, textFont } from '../shared.js';
import { selectionDoc, selectionObjects } from './clipboard.js';
import { fontFiles, toPDF } from '../export.js';
import { toast, updateFocusChip } from './chips.js';
import { updateGeoFields } from './info-panel.js';
import { drawBezierMarks } from './bezier.js';
import { selFrame } from './actions.js';
import { unitOf } from './groups.js';
import { queueButtonStates } from './button-state.js';
import { gIn } from '../shared.js';
import { magnets } from './connectors-ui.js';
import { BLUE, G, S, focus, panels, r2, room, toScreen, toWorld } from './state.js';
import { fontsReady, isTexty, layerOf, loadFonts, usable } from './render.js';
import { tileOverlay } from './tiling.js';
import { beginTx, exec, isPoly, transient } from './ops.js';

// --------------------------------------------------------------- selection

// A group member brings the whole group: tapping one selects all.

export let ov; // valid after initSelection()

export function withGroups(ids) {
  const out = new Set(ids), groups = new Set();
  for (const id of out) {
    // the outer group (in the isolation tab, the open group's groups one level down; its loose
    // members are edited one by one)
    const o = S.doc.objects[id], g = o && unitOf(o);
    if (g) groups.add(g);
  }
  if (!groups.size) return out;
  for (const id in S.doc.objects) {
    const o = S.doc.objects[id], g = unitOf(o);
    if (!g || !groups.has(g)) continue;
    const l = layerOf(o.layer);
    if (usable(l)) out.add(id);
  }
  return out;
}

// keepDrill: stay inside the group entered by double-clicking (see tapSelect); any other selection leaves it
export function select(ids, adopt = true, keepDrill = false) {
  S.ui.nodeEdit = null;
  if (!keepDrill) S.ui.drill = '';
  S.sel = withGroups(ids);
  // the selection is all locked or all unlocked: when mixed, the locked ones are left out
  const objs = selected();
  if (objs.some((o) => o.lock) && objs.some((o) => !o.lock)) for (const o of objs) if (o.lock) S.sel.delete(o.id);
  selectionChanged(adopt);
}

// a tap on one object: inside the group entered by double-clicking, its pieces are picked there
export function selectAt(id) {
  const o = id && S.doc.objects[id];
  select(o ? [id] : [], true, !!o && !!S.ui.drill && gIn(o.group, S.ui.drill));
}

// when the selection changes, the stroke panel shows its style
export function selectionChanged(adopt = true) {
  queueButtonStates(); // the Modify buttons that need a selection
  if (focus?.shape) queueShapesPanel();
  if (adopt && S.sel.size) {
    const o = S.doc.objects[[...S.sel][0]];
    if (o) {
      S.style.stroke = o.stroke;
      S.style.dash = o.dash;
      S.style.dl = o.dl ?? 1;
      S.style.dg = o.dg ?? 1;
      // opacities: those the object shows (the old `op`, for everything, goes into all three)
      if (o.type === 'image') { S.style.op = o.op; S.style.fo = o.fo ?? 1; }
      else Object.assign(S.style, { op: 1, ...opacities(o) });
      if (fillable(o)) {
        const fl = fillLayers(o);
        Object.assign(S.style, { fill: fl.base, grad: o.grad || 'none', gang: o.gang || 0, gpts: o.gpts || [], hatch: o.hatch || 'solid', hgap: o.hgap || 10, hw: o.hw || 0, htl: o.htl || '', hts: o.hts || 1, hlum: o.hlum || 0, hlang: o.hlang || 0, hlk: o.hlk || 'linear', hlpts: o.hlpts || [], hox: o.hox || 0, hoy: o.hoy || 0 });
        if (o.fill2) S.style.fill2 = o.fill2;
        if (fl.pat) S.style.hcol = fl.pcol;
      }
      // text: the width is that of the letter outline (without an outline, the bar stays as it was)
      if (isTexty(o)) { if (o.ow > 0) S.style.sw = Math.max(0.5, Math.round(o.ow * o.size * 2) / 2); }
      else S.style.sw = o.sw;
      refreshStyles();
    }
    // the levels panel follows: shows which level the selection is on
    const line = selected().find((x) => x.type === 'line');
    if (line) {
      // the Info panel now shows the selected arrow
      const [h1, h2] = lineHeads(line), A = S.arrow;
      A.sides = h1 !== 'none' && h2 !== 'none' ? 'both' : h2 !== 'none' ? 'end' : h1 !== 'none' ? 'start' : 'none';
      if (A.sides !== 'none') A.head = h2 !== 'none' ? h2 : h1;
      A.thick = line.thick > 0;
      if (A.thick) A.tw = line.thick;
      A.bend = line.bend || 0;
      A.hs = line.hs ?? 1;
    }
    // and the font of the selected text (the size also applies to a formula, for the next ones)
    const tsz = selected().find(isTexty);
    if (tsz) S.text.size = tsz.size;
    const txt = selected().find((x) => x.type === 'text');
    if (txt) { const f = textFont(txt); Object.assign(S.text, { font: f.family, bold: f.bold, italic: f.italic, size: txt.size, al: txt.al || 'l' }); }
    // and the tip of the selected pen stroke (for the next ones)
    const pen = selected().find((x) => x.type === 'path');
    if (pen) { S.pen.nib = nibOf(pen); if (pen.nang !== undefined) S.pen.nang = pen.nang; }
    // and the corner radius of the selected rectangle
    const box = selected().find((x) => x.type === 'rect');
    if (box) S.rect.rr = box.rr || 0;
    // and the number of sides of the selected polygon
    const poly = selected().find(isPoly);
    if (poly && poly.star > 0) Object.assign(S.star, { n: poly.sides, k: poly.star });
    else if (poly) S.poly.n = poly.sides;
    const levels = new Set(selected().map((x) => x.layer));
    if (levels.size === 1 && !levels.has(S.layer)) { S.layer = [...levels][0]; panels.layers?.refresh(); }
  }
  showInfo(adopt);
  queueOverlay();
}

export const selected = () => [...S.sel].map((id) => S.doc.objects[id]).filter(Boolean);

let overlayQueued = false;
export function queueOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(renderOverlay);
}

function handle(parent, p, name, rot, round) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)}) rotate(${rot})`, 'data-h': name }, parent);
  el('circle', { r: 17, fill: 'transparent' }, g); // generous touch area for finger/pen
  if (round === 'wrap') {
    // text side handle: a tall bar, it sets the wrap width (the letters keep their size)
    el('title', null, g).textContent = 'Drag to set the text width: the lines wrap, the letters keep their size';
    el('rect', { x: -4, y: -11, width: 8, height: 22, rx: 4, fill: BLUE, stroke: 'white', 'stroke-width': 1.5 }, g);
  } else if (round === 'dot') {
    // line/arrow end: blue dot, so it isn't confused with the frame's squares
    el('circle', { r: 6.5, fill: BLUE, stroke: 'white', 'stroke-width': 2 }, g);
  } else if (round) {
    // rotate handle: concentric circles, as in the prototype
    el('circle', { r: 8, fill: 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
    el('circle', { r: 3, fill: '#1b1b1b' }, g);
  } else {
    el('rect', { x: -6.5, y: -6.5, width: 13, height: 13, fill: 'white', stroke: '#1b1b1b', 'stroke-width': 1.5 }, g);
    el('rect', { x: -2.5, y: -2.5, width: 5, height: 5, fill: '#1b1b1b' }, g);
  }
}

// wrap: a text, whose side handles set the wrap width (always shown, apart from the corners)
function frame(cs, rot, { handles, rotate, movable, noNS, lock, wrap }) {
  const P = cs.map(toScreen);
  const pts = P.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ');
  if (movable) el('polygon', { points: pts, fill: 'transparent', 'data-h': 'move' }, ov.sel);
  el('polygon', { points: pts, fill: 'none', stroke: 'white', 'stroke-width': 2.4, 'stroke-opacity': 0.75, class: 'nohit' }, ov.sel);
  el('polygon', { points: pts, fill: 'none', stroke: BLUE, 'stroke-width': 1.3, 'stroke-dasharray': '6 4', class: 'nohit' }, ov.sel);
  if (!handles) return;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const [nw, ne, se, sw] = P;
  const wpx = Math.hypot(ne.x - nw.x, ne.y - nw.y), hpx = Math.hypot(sw.x - nw.x, sw.y - nw.y);
  if (rotate) {
    const n = mid(nw, ne), up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    const tip = { x: n.x + up.x * 34, y: n.y + up.y * 34 };
    el('line', { x1: n.x, y1: n.y, x2: tip.x, y2: tip.y, stroke: BLUE, 'stroke-width': 1.3, class: 'nohit' }, ov.sel);
    handle(ov.sel, tip, 'rot', rot, true);
  }
  if (lock !== undefined) {
    // scale padlock, outside the top-right corner (always upright, to read)
    const right = wpx > 0.5 ? { x: (ne.x - nw.x) / wpx, y: (ne.y - nw.y) / wpx } : rotatePoint({ x: 1, y: 0 }, { x: 0, y: 0 }, rot);
    const up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    lockHandle({ x: ne.x + right.x * 28 + up.x * 20, y: ne.y + right.y * 28 + up.y * 20 }, lock);
    pdfSpot = { x: nw.x - right.x * 32 + up.x * 20, y: nw.y - right.y * 32 + up.y * 20 }; // the "PDF" handle, outside the top-left corner (away from the padlock)
  }
  if (wpx > 44 && !noNS) {
    // a low frame (a one-line text): the handles go a little outside, otherwise their touch areas cover the
    // whole middle of the object, and dragging or double-clicking it there resized it instead
    const up = hpx > 0.5 ? { x: (nw.x - sw.x) / hpx, y: (nw.y - sw.y) / hpx } : rotatePoint({ x: 0, y: -1 }, { x: 0, y: 0 }, rot);
    const out = hpx > 44 ? 0 : 16, N = mid(nw, ne), Sh = mid(sw, se);
    handle(ov.sel, { x: N.x + up.x * out, y: N.y + up.y * out }, 'n', rot);
    handle(ov.sel, { x: Sh.x - up.x * out, y: Sh.y - up.y * out }, 's', rot);
  }
  if (wrap) {
    // a low frame: the bars go a little outside, so they don't cover the corners
    const right = wpx > 0.5 ? { x: (ne.x - nw.x) / wpx, y: (ne.y - nw.y) / wpx } : rotatePoint({ x: 1, y: 0 }, { x: 0, y: 0 }, rot);
    const out = hpx > 44 ? 0 : 16, L = mid(nw, sw), R = mid(ne, se);
    handle(ov.sel, { x: L.x - right.x * out, y: L.y - right.y * out }, 'w', rot, 'wrap');
    handle(ov.sel, { x: R.x + right.x * out, y: R.y + right.y * out }, 'e', rot, 'wrap');
  } else if (hpx > 44) { handle(ov.sel, mid(nw, sw), 'w', rot); handle(ov.sel, mid(ne, se), 'e', rot); }
  handle(ov.sel, nw, 'nw', rot);
  handle(ov.sel, ne, 'ne', rot);
  handle(ov.sel, se, 'se', rot);
  handle(ov.sel, sw, 'sw', rot);
}

// ---- the frame's "PDF" handle: drag the selection as a PDF file into another program (Pages,
// Keynote, Word, Finder), as in LaTeXiT. It is an HTML element (only that can start a drag
// out of the browser), placed outside the frame's top-left corner. The PDF is only made when the pointer passes over
// it and is kept until the selection or the drawing changes; the drag can't wait, so if
// it isn't ready yet the drag is refused and asks to try again. Chrome and Edge deliver
// the file (DownloadURL); in Safari and Firefox, clicking the handle downloads the PDF.
// Dragging out (DownloadURL) works in a Chrome or Edge tab, with the PDF's blob:
// address. In the installed app window (PWA) Chrome doesn't deliver the file on drop (not with
// blob:, nor data:, nor https through the service worker): there, and in Safari and Firefox, the label only
// saves the PDF on click.
const inAppWindow = () => !!(window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: window-controls-overlay)').matches);
// Dragging the file out only exists in desktop Chrome/Edge (DownloadURL), and not in the
// installed app. navigator.userAgentData only exists in Chromium browsers (Safari and Firefox don't
// have DownloadURL); `mobile` excludes Android.
export const canDragOut = () => !!navigator.userAgentData && !navigator.userAgentData.mobile && !inAppWindow();
export async function dragFileURL() { return ''; }
let pdfSpot = null, pdfHandle = null, pdfCache = { key: '', url: '', name: '' }, pdfBuilding = '';
const pdfKey = () => [...S.sel].sort().join(',') + '@' + S.rev;
async function buildSelectionPDF() {
  const key = pdfKey();
  if (pdfCache.key === key || pdfBuilding === key) return;
  pdfBuilding = key;
  try {
    const objs = selectionObjects();
    if (!objs.length) return;
    await fontsReady();
    const doc = selectionDoc(objs);
    const blob = new Blob([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], { type: 'application/pdf' });
    if (pdfKey() !== key) return; // changed while it was being made
    const old = pdfCache.url;
    const name = ((room || 'drawing').replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing') + '-selection.pdf';
    const drag = await dragFileURL(blob);
    if (pdfKey() !== key) return;
    pdfCache = { key, url: URL.createObjectURL(blob), drag, name };
    if (old) setTimeout(() => URL.revokeObjectURL(old), 60000);
    if (pdfHandle) { pdfHandle.href = pdfCache.url; pdfHandle.download = pdfCache.name; pdfHandle.style.opacity = '1'; }
  } catch (e) { toast('Could not make the PDF: ' + (e && e.message ? e.message : e)); } finally { if (pdfBuilding === key) pdfBuilding = ''; }
}
export function placePdfHandle() {
  if (pdfHandle) pdfHandle.draggable = canDragOut(); // the app may have been reopened as a tab
  if (!pdfHandle) {
    const a = (pdfHandle = document.createElement('a'));
    a.draggable = canDragOut();
    a.title = !canDragOut() ? 'Save the selection as a PDF' : 'Drag the selection as a PDF into Pages, Keynote, Word, the Finder… (Chrome, Edge). Click: download the PDF';
    a.style.cssText = 'position:fixed;z-index:5;width:30px;height:22px;margin:-11px 0 0 -15px;display:none;align-items:center;justify-content:center;border-radius:6px;background:#fff;border:1.5px solid #1b1b1b;color:#c00;font:bold 10px system-ui,sans-serif;text-decoration:none;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none';
    a.textContent = 'PDF';
    a.href = '#';
    a.addEventListener('pointerenter', buildSelectionPDF);
    a.addEventListener('pointerdown', (e) => { e.stopPropagation(); buildSelectionPDF(); });
    a.addEventListener('dragstart', (e) => {
      if (pdfCache.key !== pdfKey()) { e.preventDefault(); toast('Preparing the PDF… drag again in a moment'); return; }
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('DownloadURL', `application/pdf:${pdfCache.name}:${pdfCache.drag || pdfCache.url}`);
    });
    a.addEventListener('click', (e) => {
      if (pdfCache.key === pdfKey()) return; // the link already downloads the PDF
      e.preventDefault();
      buildSelectionPDF().then(() => { if (pdfCache.key === pdfKey()) pdfHandle.click(); });
    });
    document.body.appendChild(a);
  }
  const show = pdfSpot && !S.ui.action && !S.ui.editing && !focus?.shape;
  pdfHandle.style.display = show ? 'flex' : 'none';
  if (!show) return;
  pdfHandle.style.left = r2(pdfSpot.x) + 'px';
  pdfHandle.style.top = r2(pdfSpot.y) + 'px';
  const ready = pdfCache.key === pdfKey();
  pdfHandle.style.opacity = ready ? '1' : '0.85';
  if (!ready) { pdfHandle.href = '#'; pdfHandle.removeAttribute('download'); }
}

// The frame's scale padlock. Open: the handles stretch width and height freely.
// Closed: the handles only scale uniformly (width and height in the same proportion).
function lockHandle(p, locked) {
  const g = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': 'lock' }, ov.sel);
  el('title', null, g).textContent = locked ? 'Proportions locked (tap to unlock)' : 'Proportions free (tap to lock)';
  el('circle', { r: 17, fill: 'transparent' }, g); // touch area
  el('circle', { r: 10.5, fill: locked ? BLUE : 'white', stroke: locked ? 'white' : '#1b1b1b', 'stroke-width': 1.5 }, g);
  const ink = locked ? 'white' : '#1b1b1b';
  // padlock shackle: closed it fits the body; open it rises and frees the right leg
  el('path', { d: locked ? 'M-3.2 -1 V-3.6 A3.2 3.2 0 0 1 3.2 -3.6 V-1' : 'M-3.2 -1 V-5.2 A3.2 3.2 0 0 1 3.2 -5.2 V-3.8', fill: 'none', stroke: ink, 'stroke-width': 1.6, 'stroke-linecap': 'round' }, g);
  el('rect', { x: -5, y: -1, width: 10, height: 7.5, rx: 1.5, fill: ink }, g);
  el('circle', { r: 1.2, cy: 2.6, fill: locked ? BLUE : 'white' }, g);
}

export const scaleLocked = (objs) => objs.length > 0 && objs.every((o) => o.slock);

export function toggleScaleLock() {
  const objs = selected();
  if (!objs.length) return;
  const v = !scaleLocked(objs);
  exec(objs.map((o) => ({ k: 'set', id: o.id, p: { slock: v } })));
  toast(v ? 'Proportions locked' : 'Proportions free');
  queueOverlay();
}

// ---- gradient handles: with an object with a gradient selected, two dots on the drawing (in the
// start and end colors) joined by a line. Linear: start and end. Radial: center and edge
// (with the radius ellipse dashed). They are stored as fractions of the object's box (`gpts`), so
// they move, stretch, rotate and flip along with it.

function gradFrame(o) {
  const b = gradBox(o), rot = o.type === 'line' ? 0 : o.rot || 0, c = boxCenter(localBox(o));
  return {
    b, rot,
    world: (u, v) => rotatePoint({ x: b.x + u * b.w, y: b.y + v * b.h }, c, rot),
    local: (p) => rotatePoint(p, c, -rot),
  };
}

// avoid: screen points where there are already frame handles (corners, edge midpoints). A dot that
// lands on one of them appears a little inward, along the gradient line.
// Two gradients can be shown: the background's (blue line, dots in its two colors, named g1/g2) and the
// light and shade of the pattern (orange line, white and black dots, named l1/l2). Each line has its
// name written along it, so they are told apart where they cross.
const LUM_LINE = '#e8590c';
function gradHandles(o, avoid) {
  if (!fillable(o)) return;
  const fl = fillLayers(o), spots = [...avoid];
  for (let i = 0; i < avoid.length; i++) spots.push({ x: (avoid[i].x + avoid[(i + 1) % avoid.length].x) / 2, y: (avoid[i].y + avoid[(i + 1) % avoid.length].y) / 2 });
  const lum = fl.pat && o.hlum > 0;
  if (fl.grad) {
    gradDraw(o, gradPts(o, fl.grad), fl.grad, spots, {
      names: ['g1', 'g2'], colors: [fl.base, fl.c2], line: BLUE, text: 'background gradient', below: false,
      titles: fl.grad === 'radial' ? ['Background gradient center: drag to move', 'Background gradient edge: drag to change the size'] : ['Background gradient start: drag to move', 'Background gradient end: drag to move'],
    });
  }
  if (lum) {
    const kind = lumKind(o);
    gradDraw(o, lumPts(o), kind, spots, {
      names: ['l1', 'l2'], colors: ['#ffffff', '#000000'], line: LUM_LINE, text: 'pattern gradient', below: !!fl.grad,
      titles: kind === 'radial' ? ['Pattern light and shade, light center: drag to move', 'Pattern light and shade, dark edge: drag to change the size'] : ['Pattern light and shade, light side: drag to move', 'Pattern light and shade, dark side: drag to move'],
    });
  }
  if (fl.pat) patternMover(o, spots);
}

// The pattern's mover: a cross (at the middle of the shape, moved along with the pattern's offset hox/hoy).
// Dragging it slides the pattern (hatching or tiling) inside the shape; a double tap puts it back.
function patternMover(o, spots) {
  const F = gradFrame(o), b = F.b;
  let p = toScreen(F.world(0.5 + (o.hox || 0) / b.w, 0.5 + (o.hoy || 0) / b.h));
  for (let i = 0; i < 4 && spots.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 24); i++) p = { x: p.x, y: p.y + 30 };
  const h = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': 'po' }, ov.sel);
  el('title', null, h).textContent = 'Pattern position: drag to slide the pattern inside the shape; double tap puts it back';
  el('circle', { r: 16, fill: 'transparent' }, h);
  el('circle', { r: 11, fill: 'white', stroke: LUM_LINE, 'stroke-width': 1.5 }, h);
  el('path', { d: 'M-7 0H7M0 -7V7M-7 0l2.5 -2.5M-7 0l2.5 2.5M7 0l-2.5 -2.5M7 0l-2.5 2.5M0 -7l-2.5 2.5M0 -7l2.5 2.5M0 7l-2.5 -2.5M0 7l2.5 -2.5', stroke: '#1b1b1b', 'stroke-width': 1.4, fill: 'none', 'stroke-linecap': 'round' }, h);
  spots.push(p);
}
let patTapAt = 0;
export function patternMoveAction(e) {
  const o0 = selected()[0];
  if (!o0 || !fillable(o0) || !fillLayers(o0).pat) return null;
  const tx = beginTx([o0.id], () => ['hox', 'hoy']);
  const s0 = toWorld(e.clientX, e.clientY), h0 = { x: o0.hox || 0, y: o0.hoy || 0 };
  let moved = false;
  return {
    move(ev) {
      const o = S.doc.objects[o0.id];
      if (!o) return;
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      moved = true;
      const F = gradFrame(o), a = F.local(toWorld(ev.clientX, ev.clientY)), a0 = F.local(s0);
      transient([{ k: 'set', id: o.id, p: { hox: r2(h0.x + a.x - a0.x), hoy: r2(h0.y + a.y - a0.y) } }]);
    },
    up() {
      if (moved) { tx.commit(); patTapAt = 0; return; }
      tx.revert();
      const now = Date.now();
      if (now - patTapAt < 450) { patTapAt = 0; if (o0.hox || o0.hoy) exec([{ k: 'set', id: o0.id, p: { hox: 0, hoy: 0 } }]); } else patTapAt = now;
    },
    cancel() { tx.revert(); },
  };
}
// one gradient on the drawing: the line (and, radial, the dashed ellipse), its name along it, the two
// dots. The dots' screen spots go into `spots`, so the next gradient's dots don't land on them.
function gradDraw(o, [u1, v1, u2, v2], kind, spots, d) {
  const F = gradFrame(o), k = S.view.k;
  const p1 = toScreen(F.world(u1, v1)), p2 = toScreen(F.world(u2, v2));
  const g = el('g', null, ov.sel);
  if (kind === 'radial') {
    const r = Math.hypot(u2 - u1, v2 - v1);
    const a = { cx: r2(p1.x), cy: r2(p1.y), rx: r2(r * F.b.w * k), ry: r2(r * F.b.h * k), fill: 'none', transform: `rotate(${r2(F.rot)} ${r2(p1.x)} ${r2(p1.y)})`, class: 'nohit' };
    el('ellipse', { ...a, stroke: 'white', 'stroke-width': 2.6, 'stroke-opacity': 0.8 }, g);
    el('ellipse', { ...a, stroke: d.line, 'stroke-width': 1.2, 'stroke-dasharray': '3 3' }, g);
  }
  const ln = { x1: r2(p1.x), y1: r2(p1.y), x2: r2(p2.x), y2: r2(p2.y), class: 'nohit' };
  el('line', { ...ln, stroke: 'white', 'stroke-width': 3.2, 'stroke-opacity': 0.85 }, g);
  el('line', { ...ln, stroke: d.line, 'stroke-width': 1.4 }, g);
  // the name, along the line (kept upright), above it (the pattern's: below, when both are shown)
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (len > 70) {
    let ang = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
    if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const t = el('text', { x: 0, y: d.below ? 15 : -7, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 'bold', fill: d.line, stroke: 'white', 'stroke-width': 3.5, 'stroke-linejoin': 'round', 'paint-order': 'stroke', class: 'nohit', transform: `translate(${r2(mx)} ${r2(my)}) rotate(${r2(ang)})` }, g);
    t.textContent = d.text;
  }
  // a dot on a taken spot moves inward along the line (or, ends too close, to the side), in 26 px steps
  const free = (p) => !spots.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 20);
  const place = (p, q) => {
    const dd = Math.hypot(q.x - p.x, q.y - p.y);
    for (let i = 0; i < 4; i++) {
      const c = i === 0 ? p : dd > 60 + 52 * (i - 1) ? { x: p.x + ((q.x - p.x) / dd) * 26 * i, y: p.y + ((q.y - p.y) / dd) * 26 * i } : { x: p.x + 18 * i, y: p.y - 18 * i };
      if (free(c)) return c;
    }
    return { x: p.x + 18, y: p.y - 18 };
  };
  const dot = (p, name, color, title) => {
    const h = el('g', { transform: `translate(${r2(p.x)} ${r2(p.y)})`, 'data-h': name }, g);
    el('title', null, h).textContent = title;
    el('circle', { r: 15, fill: 'transparent' }, h);
    el('circle', { r: 9, fill: 'white', stroke: d.line, 'stroke-width': 1.5 }, h);
    el('circle', { r: 6, fill: color === 'none' ? 'white' : color, stroke: '#1b1b1b', 'stroke-width': 0.8 }, h);
  };
  const q2 = place(p2, p1);
  spots.push(q2);
  const q1 = place(p1, p2);
  dot(q2, d.names[1], d.colors[1], d.titles[1]);
  dot(q1, d.names[0], d.colors[0], d.titles[0]);
  spots.push(q1);
}

// drag a gradient dot (g1/g2: the background's; l1/l2: the pattern's light and shade). In linear, the
// angle snaps to 0°, 45°, 90°… when passing near (with Shift, every 15°). In radial, the center brings
// the edge along.
export function gradAction(which, e) {
  const o0 = selected()[0];
  if (!o0 || !fillable(o0)) return null;
  const lum = which[0] === 'l', fl = fillLayers(o0);
  const kind = lum ? (fl.pat && o0.hlum > 0 ? lumKind(o0) : '') : fl.grad;
  if (!kind) return null;
  const PK = lum ? 'hlpts' : 'gpts', AK = lum ? 'hlang' : 'gang', first = which[1] === '1';
  const tx = beginTx([o0.id], () => [PK, AK]);
  const P0 = (lum ? lumPts(o0) : gradPts(o0, kind)).slice(), s0 = toWorld(e.clientX, e.clientY);
  let last = null;
  return {
    move(ev) {
      const o = S.doc.objects[o0.id];
      if (!o) return;
      const F = gradFrame(o), a = F.local(toWorld(ev.clientX, ev.clientY)), a0 = F.local(s0);
      const du = (a.x - a0.x) / F.b.w, dv = (a.y - a0.y) / F.b.h, P = P0.slice();
      if (first) { P[0] += du; P[1] += dv; if (kind === 'radial') { P[2] += du; P[3] += dv; } } else { P[2] += du; P[3] += dv; }
      const p = {};
      if (kind === 'linear') {
        // the real angle (in px, in the object's space) and the snap to round angles
        const W = F.b.w, H = F.b.h, vx = (P[2] - P[0]) * W, vy = (P[3] - P[1]) * H, len = Math.hypot(vx, vy);
        let ang = (Math.atan2(vy, vx) * 180) / Math.PI;
        const step = ev.shiftKey ? 15 : 45, snap = Math.round(ang / step) * step;
        if (len > 1 && (ev.shiftKey || Math.abs(snap - ang) < 3)) {
          ang = snap;
          const r = (ang * Math.PI) / 180, cx = Math.cos(r) * len, cy = Math.sin(r) * len;
          if (first) { P[0] = P[2] - cx / W; P[1] = P[3] - cy / H; } else { P[2] = P[0] + cx / W; P[3] = P[1] + cy / H; }
        }
        p[AK] = Math.round(normDeg(ang));
      }
      p[PK] = P.map((v) => Math.round(clamp(v, -50, 50) * 1e4) / 1e4);
      last = p;
      transient([{ k: 'set', id: o.id, p }]);
    },
    up() {
      tx.commit();
      if (last) { Object.assign(S.style, last); store.set('style', S.style); refreshStyles(); }
    },
    cancel() { tx.revert(); },
  };
}

// gap between the arrow and its frame: the frame handles must stay outside the touch area
// (17 px radius) of the end and middle handles
export const framePad = () => 22 / S.view.k;
export const LINE_KEYS = ['x1', 'y1', 'x2', 'y2', 'bend', 'thick', 'c1', 'c2'];
export const geoKeys = (o) => (o.type === 'line' ? LINE_KEYS : GEO[o.type]);

const boxCorners = (b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];
export const frameCorners = (F) => boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
export const normDeg = (r) => ((((r + 180) % 360) + 360) % 360) - 180;

// while a loose selection rotates, the frame rotates along (it has nowhere to store the angle)
// (S.ui.liveFrame: see the state, up above)

function renderOverlay() {
  overlayQueued = false;
  updateFocusChip();
  tileOverlay();
  updateGeoFields();
  ov.sel.textContent = '';
  pdfSpot = null;
  drawBezierMarks();
  const objs = S.ui.nodeEdit ? [] : selected();
  if (objs.length && objs.every((o) => o.lock)) {
    // locked: only the frame, no handles, and the closed padlock in the corner (tap unlocks)
    const F = objs.length === 1 && objs[0].type !== 'line' ? { c: boxCenter(localBox(objs[0])), w: localBox(objs[0]).w, h: localBox(objs[0]).h, rot: objs[0].rot || 0 } : selFrame(objs);
    const cs = frameCorners(F);
    frame(cs, F.rot, { handles: false });
    const ne = toScreen(cs[1]);
    const g = el('g', { transform: `translate(${r2(ne.x + 16)} ${r2(ne.y - 16)})`, 'data-h': 'unlock' }, ov.sel);
    el('title', null, g).textContent = 'Locked: tap to unlock';
    el('circle', { r: 13, fill: '#e8590c', stroke: 'white', 'stroke-width': 1.5 }, g);
    el('rect', { x: -5, y: -1.5, width: 10, height: 8, rx: 1.5, fill: 'white' }, g);
    el('path', { d: 'M-3.2 -1.5 V-4 A3.2 3.2 0 0 1 3.2 -4 V-1.5', fill: 'none', stroke: 'white', 'stroke-width': 1.8 }, g);
  } else if (objs.length === 1 && !S.ui.editing) {
    const o = objs[0];
    if (o.type === 'line') {
      // Line/arrow: the usual frame (stretch, scale, rotate), lying along it and a
      // little apart, and on top its own handles: the two ends (blue dots) and the middle.
      const F = lineFrame(o, framePad());
      const cs = boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
      // sideways there is only something to stretch if the arrow is thick or curved
      frame(cs, F.rot, { handles: true, rotate: true, movable: true, noNS: !(o.thick > 0 || o.bend), lock: !!o.slock });
      handle(ov.sel, toScreen(lineCurve(o).apex), 'pm', 0, true); // middle handle: pull to bend the arrow
      handle(ov.sel, toScreen({ x: o.x1, y: o.y1 }), 'p1', 0, 'dot');
      handle(ov.sel, toScreen({ x: o.x2, y: o.y2 }), 'p2', 0, 'dot');
      magnets(o);
      gradHandles(o, [...cs, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }, lineCurve(o).apex].map(toScreen));
    } else {
      frame(corners(o), o.rot || 0, { handles: true, rotate: true, movable: true, lock: !!o.slock, wrap: o.type === 'text' });
      gradHandles(o, corners(o).map(toScreen));
    }
  } else if (objs.length > 1) {
    // Several objects (or a group): frame around all of them. A rotated group keeps the
    // tilted frame (angle in `grot`); a loose selection goes back to straight. With some
    // rotated object inside, it only stretches keeping proportions (see resizeAction).
    const F = S.ui.liveFrame || selFrame(objs);
    frame(frameCorners(F), F.rot, { handles: true, rotate: true, movable: true, lock: scaleLocked(objs) });
  }
  placePdfHandle();
  // other people's cursors
  for (const p of S.peers.values()) {
    if (p.x === undefined) continue;
    if (!p.cg) {
      p.cg = el('g', null, ov.cursors);
      el('path', { d: 'M0 0 L0 17 L4.5 13 L7.5 20 L10.5 18.7 L7.6 12 L13 11.5 Z', fill: p.color, stroke: 'white', 'stroke-width': 1.2 }, p.cg);
      p.cbg = el('rect', { x: 12, y: 16, height: 17, rx: 4, fill: p.color }, p.cg);
      p.ct = el('text', { x: 17, y: 28.5, 'font-size': 11, fill: 'white' }, p.cg);
    }
    if (p.ct.textContent !== p.name) {
      p.ct.textContent = p.name;
      p.cbg.setAttribute('width', p.ct.getComputedTextLength() + 10);
    }
    const s = toScreen(p);
    p.cg.setAttribute('transform', `translate(${r2(s.x)} ${r2(s.y)})`);
  }
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initSelection() {
  ov = { guides: el('g', { class: 'nohit' }, G.overlay), sel: el('g', null, G.overlay), marquee: el('g', { class: 'nohit' }, G.overlay), cursors: el('g', { class: 'nohit' }, G.overlay) };
}
