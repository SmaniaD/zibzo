// info-panel.js — Info panel: arrows, corners, letters, polygon and the position, size and angle fields
// (moved out of app.js; the parts connect through import/export, see app.js)

import { clamp, el, icon, slider, store, ui } from '../ui.js';
import { DASHES, FONTS, FONT_FAMILIES, aabb, boxCenter, isMask, lineHeads, gTurn, imageOf, lineFrame, localBox, rotatePoint, unionBox } from '../shared.js';
import { imageFile } from '../export.js';
import { saveFile } from './files.js';
import { dataURLBlob } from '../images.js';
import { lockSelection } from './lock-help.js';
import { levelOf } from './levels-panel.js';
import { curStyle, refreshStyles, secDrag } from './styles-panel.js';
import { S, panels, r2 } from './state.js';
import { baseDepth, selUnit, unitOf } from './groups.js';
import { drawObject, isTexty } from './render.js';
import { breakCompound, convertible, exec, isLive, isPoly, isStar, openShapeTab } from './ops.js';
import { normDeg, scaleLocked, selected } from './selection.js';
import { adoptPatScale, endStyleDrag, mapPatch, movePatch, nextZ, setStyle, turnPatch } from './commands.js';
import { selFrame, selRot } from './actions.js';
import { toast } from './chips.js';
import { SIDES_MAX, convertSelection, endSidesDrag, infoKind, setArrow, setCorner, setSides, setTextAlign, setTextStyle, setTextWrap, showInfo, textToShapes } from './shape-options.js';
import { addNode, canSimplify, cancelBezier, enterNodeEdit, finishBezier, leaveNodeEdit, popBezier, removeNode, simplifyCurve, smoothNode, toggleClosed } from './bezier.js';
import { openEditor } from './textbox.js';
import { gapFromT, label, tFromGap } from './object-buttons.js';
import { surfaceSection } from './surface-ui.js';
import { openVectorize } from './vectorize-ui.js';
import { cycleMaskFade, deleteMask, doneMask, editMask, invertMask, maskOfSel, maskOutline, setMaskSoft, stepMaskSoft } from './mask.js';

// ---- painel Info (setas)

const INFO = {
  sides: [['end', 'Arrowhead at the end'], ['start', 'Arrowhead at the start'], ['both', 'Arrowheads at both ends'], ['none', 'No arrowhead']],
  head: [['open', 'Open head'], ['tri', 'Filled triangle'], ['diamond', 'Diamond head'], ['dot', 'Dot head'], ['bar', 'Bar head']],
  body: [[false, 'Thin arrow'], [true, 'Thick arrow: outline and fill come from the Styles panel']],
  path: [[0, 'Straight'], [0.3, 'Curved'], [1.2, 'Circular']],
};

// button with text, for the panels
export function textButton(parent, x, y, w, text, tap, title) {
  const g = el('g', { transform: `translate(${x} ${y})` }, parent);
  if (title) el('title', null, g).textContent = title;
  el('rect', { width: w, height: 32, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.88, stroke: 'var(--off-edge)', 'stroke-width': 'var(--off-edge-w)' }, g);
  el('text', { x: w / 2, y: 21, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'var(--ink)', 'pointer-events': 'none' }, g).textContent = text;
  ui(g, { tap });
  return g;
}

function buildPointsPanel(body, width, kind) {
  const pad = 8, inner = width - 2 * pad, half = (inner - 6) / 2;
  let y = 16;
  const rows = (title, list) => {
    label(body, pad, y, title);
    y += 7;
    let col = 0; // buttons in two columns; those marked wide take the whole row
    list.forEach(([text, tap, tip, wide], i) => {
      const full = wide || (col === 0 && i === list.length - 1);
      if (full && col === 1) { y += 38; col = 0; }
      textButton(body, pad + (full ? 0 : col * (half + 6)), y, full ? inner : half, text, tap, tip);
      if (full || col === 1) { y += 38; col = 0; } else col = 1;
    });
    if (col === 1) y += 38;
    y += 8;
  };
  if (kind === 'draw') {
    rows(S.ui.bez.tool === 'polyline' ? 'Polyline' : 'Curve', [
      ['Finish', () => finishBezier(false), 'Finish here (Enter)'],
      ['Close shape', () => finishBezier(true), 'Join the last point to the first and finish'],
      ['Undo point', () => { popBezier(); showInfo(); }, 'Remove the last point (Backspace)'],
      ['Cancel', cancelBezier, 'Give up this shape (Esc)'],
    ]);
    label(body, pad, y + 4, 'Tap the drawing to place the points', { 'fill-opacity': 0.7 });
    return y + 14;
  }
  if (kind === 'points' && isLive(selected()[0])) {
    const o = selected()[0];
    rows('Combined shape', [
      ['Edit shapes', () => openShapeTab(o.id), 'Open the shapes it is made of in another tab, to change them or how they combine (or double-tap it)'],
      ['Separate', () => breakCompound(o.id, 'release'), 'Undo the combination: the shapes become separate objects again'],
      ['Make plain curve', () => breakCompound(o.id, 'flatten'), 'Keep only the result, as an ordinary curve (its points can then be edited)'],
    ]);
    return y - 8;
  }
  if (kind === 'points') {
    const o = selected()[0];
    rows(o.type === 'path' ? 'Pen stroke' : 'Points', [
      ['Edit points', () => enterNodeEdit(o.id), o.type === 'path' ? 'Turn the stroke into a curve with few points and edit them' : 'Show the points of this shape (or double-tap it)'],
      ...(canSimplify(o) ? [['Simplify', () => simplifyCurve(o.id), 'Remove points the shape doesn\'t need: same shape, fewer points']] : []),
    ]);
    if (convertible(o)) return convertButton(body, width, y - 8) - 6; // (a curve under a lens: the lens goes into its points)
    return y - 8;
  }
  const o = S.doc.objects[S.ui.nodeEdit.id];
  rows('Points', [
    ['Add point', addNode, 'New point in the middle of the stretch after the highlighted point (or double-tap the line where you want it)'],
    ['Remove point', removeNode, 'Remove the highlighted point (Delete)'],
    ['Corner ↔ smooth', smoothNode, 'Make the highlighted point a corner or a smooth point (or double-tap it)', true],
    [o && o.closed ? 'Open shape' : 'Close shape', toggleClosed, 'Join the last point to the first, or separate them'],
    ...(canSimplify(o) ? [['Simplify', () => simplifyCurve(o.id), 'Remove points the shape doesn\'t need: same shape, fewer points']] : []),
    ['Done', leaveNodeEdit, 'Stop editing the points (Esc)'],
  ]);
  return y - 8;
}

// corner radius: 0 to 120 px, with more precision at small values
const rrFromT = (t) => Math.round(120 * t * t);
const tFromRr = (r) => Math.sqrt(clamp(r / 120, 0, 1));

function buildRectPanel(body, width) {
  const pad = 8, inner = width - 2 * pad;
  let y = 16;
  const text = () => (S.rect.rr > 0 ? `Corner radius ${S.rect.rr} px` : 'Corner radius: square corners');
  const t = label(body, pad, y, text());
  const sl = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) { if (S.ui.rectTx) { S.ui.rectTx.commit(); S.ui.rectTx = null; } return; }
      setCorner(rrFromT(v), phase);
      t.textContent = text();
    },
  });
  sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  sl.render(tFromRr(S.rect.rr));
  body.appendChild(sl.g);
  y += 54;
  // shortcuts: sharp corners and some common radii
  const presets = [[0, 'Square'], [8, '8'], [16, '16'], [32, '32']], bw = (inner - 6 * (presets.length - 1)) / presets.length;
  presets.forEach(([rr, name], i) => textButton(body, pad + i * (bw + 6), y - 6, bw, name, () => { setCorner(rr); panels.info.refresh(); }, rr ? `Corner radius ${rr} px` : 'Square corners'));
  return convertButton(body, width, y + 34) - 6;
}

// Image: the original size in pixels, back to its proportions, and download the file
function buildImagePanel(body, width) {
  const pad = 8, inner = width - 2 * pad, list = selected().filter((o) => o.type === 'image');
  const one = list.length === 1 ? imageOf(S.doc, list[0].img) : null;
  let y = 16;
  const bytes = one ? one.d.length * 0.75 : 0, size = bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
  label(body, pad, y, one ? `Image ${one.w} × ${one.h} px (${one.d.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG'}, ${size})` : `${list.length} images`);
  y += 10;
  textButton(body, pad, y, inner, 'Original proportions', () => {
    // keeps the width and the center; the height goes back to the image's proportion
    const ops = [];
    for (const o of list) {
      const im = imageOf(S.doc, o.img);
      if (!im) continue;
      const h = r2((o.w * im.h) / im.w);
      if (Math.abs(h - o.h) > 0.01) ops.push({ k: 'set', id: o.id, p: { h, y: r2(o.y + (o.h - h) / 2) } });
    }
    if (ops.length) exec(ops); else toast('Already in the original proportions');
  }, 'Make the height match the width as in the original image (the center stays)');
  y += 40;
  if (one) {
    textButton(body, pad, y, inner, 'Vectorize…', () => openVectorize(list[0]), 'Trace the image into editable shapes (black and white, colors or center lines), with filters and a preview');
    y += 40;
    textButton(body, pad, y, inner, 'Save image file', () => {
      const f = imageFile(one);
      saveFile([dataURLBlob(one.d)], f.kind === 'jpeg' ? 'image/jpeg' : 'image/png', f.kind === 'jpeg' ? 'jpg' : 'png');
    }, 'Download the image as it is stored in the drawing');
    y += 40;
  }
  return y - 6;
}

// convert-to-editable-shape button, below the options (only with something convertible selected)
function convertButton(body, width, y) {
  const list = selected().filter(convertible);
  if (!list.length) return y;
  const name = list.every(isStar) ? 'star' : list.every(isPoly) ? 'polygon' : list.every((o) => o.type === 'ellipse') ? 'ellipse' : list.every((o) => o.type === 'rect') ? 'rectangle' : 'shape';
  textButton(body, 8, y, width - 16, 'Convert to shape', convertSelection, list.every((o) => o.type === 'bezier' && !isPoly(o))
    ? 'Take the lens into the curve\'s points: it looks the same and has no lens left'
    : `Turn the ${name}${list.length > 1 ? 's' : ''} into an ordinary closed curve whose points you can move, add and remove`);
  return y + 40;
}

// sides: bar from 3 to 24 sides, and shortcuts
function buildPolyPanel(body, width) {
  const pad = 8, inner = width - 2 * pad;
  let y = 16;
  const text = () => `Sides: ${S.poly.n}${S.poly.n === 3 ? ' (triangle)' : S.poly.n === 4 ? ' (square)' : ''}`;
  const t = label(body, pad, y, text());
  const sl = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) return endSidesDrag();
      setSides(3 + Math.round(v * (SIDES_MAX - 3)), phase);
      t.textContent = text();
    },
  });
  sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  sl.render((clamp(S.poly.n, 3, SIDES_MAX) - 3) / (SIDES_MAX - 3));
  body.appendChild(sl.g);
  y += 54;
  const presets = [3, 4, 5, 6, 8], bw = (inner - 6 * (presets.length - 1)) / presets.length;
  presets.forEach((n, i) => textButton(body, pad + i * (bw + 6), y - 6, bw, String(n), () => { setSides(n); panels.info.refresh(); }, `${n} sides`));
  return convertButton(body, width, y + 34) - 6;
}

// star: points (3 to 24) and depth (inner radius from 10% to 90% of the outer one)
function buildStarPanel(body, width) {
  const pad = 8, inner = width - 2 * pad;
  let y = 16;
  const bar = (text, t0, set, end) => {
    const t = label(body, pad, y, text());
    const sl = slider({ w: inner, set: (v, phase) => { if (v === null) return end(); set(v, phase); t.textContent = text(); } });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render(t0);
    body.appendChild(sl.g);
    y += 54;
  };
  bar(() => `Points: ${S.star.n}`, (clamp(S.star.n, 3, SIDES_MAX) - 3) / (SIDES_MAX - 3), (v, ph) => setSides(3 + Math.round(v * (SIDES_MAX - 3)), ph), endSidesDrag);
  const presets = [4, 5, 6, 8, 12], bw = (inner - 6 * (presets.length - 1)) / presets.length;
  presets.forEach((n, i) => textButton(body, pad + i * (bw + 6), y - 6, bw, String(n), () => { setSides(n); panels.info.refresh(); }, `${n} points`));
  y += 42;
  bar(() => `Inner radius ${Math.round(S.star.k * 100)}% (lower = sharper)`, (clamp(S.star.k, 0.1, 0.9) - 0.1) / 0.8,
    (v, ph) => setSides(Math.round((0.1 + v * 0.8) * 100) / 100, ph, 'k'), endSidesDrag);
  return convertButton(body, width, y - 6) - 6;
}

// text: three families (each button writes "Aa" in its own font) and the bold and italic buttons
function buildTextPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, T = S.text, H = 40;
  let y = 16;
  const tile = (x, w, on, tip, txt, attrs, tap) => {
    const g = el('g', { transform: `translate(${x} ${y})` }, body);
    el('title', null, g).textContent = tip;
    el('rect', { width: w, height: H, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    el('text', { x: w / 2, y: 27, 'font-size': 20, 'text-anchor': 'middle', fill: '#1b1b1b', 'pointer-events': 'none', ...attrs }, g).textContent = txt;
    ui(g, { tap });
  };
  label(body, pad, y, 'Font');
  y += 7;
  // one piece per family, three per row: "Aa" in its own font and the name below
  const fams = Object.keys(FONTS), fw = (inner - 12) / 3;
  const SAMPLE = { symbol: 'Ab', dingbats: '4n' }; // in Symbol, "Ab" is Αβ; in Dingbats, "4n" is ✔■
  const SHORT = { sans: 'Helvetica', serif: 'Times', mono: 'Courier', schoolbook: 'Schoolbook', avantgarde: 'Avant Garde', chancery: 'Chancery', lmodern: 'Latin Mod.', dingbats: 'Dingbats' };
  fams.forEach((f, i) => {
    if (i && i % 3 === 0) y += H + 6;
    tile(pad + (i % 3) * (fw + 6), fw, T.font === f, FONTS[f].name + (FONTS[f].sym ? ' (symbols: each letter is a symbol)' : ''), SAMPLE[f] || 'Aa', { 'font-family': FONT_FAMILIES[f], 'font-size': 17, y: 21 }, () => setTextStyle('font', f));
    el('text', { x: pad + (i % 3) * (fw + 6) + fw / 2, y: y + 35, 'font-size': 9.5, 'text-anchor': 'middle', fill: '#52606d', 'pointer-events': 'none' }, body).textContent = SHORT[f] || FONTS[f].name;
  });
  y += H + 20;
  label(body, pad, y, 'Style and lines');
  y += 7;
  // one row: bold, italic, the three alignments and wrapping
  // single-face family (Zapf Chancery, Symbol, Zapf Dingbats): no bold or italic
  const one = (FONTS[T.font] || FONTS.sans).faces === 1;
  const gap = 5, sw = (inner - 5 * gap) / 6, fam = FONT_FAMILIES[T.font] || FONT_FAMILIES.sans, dim = one ? { opacity: 0.35 } : {};
  const why = one ? ` — ${(FONTS[T.font] || FONTS.sans).name} has a single style` : '';
  const at = (i) => pad + i * (sw + gap);
  tile(at(0), sw, !one && T.bold, 'Bold (Ctrl+B while typing)' + why, 'B', { 'font-family': one ? FONT_FAMILIES.sans : fam, 'font-weight': 'bold', ...dim }, () => !one && setTextStyle('bold', !T.bold));
  tile(at(1), sw, !one && T.italic, 'Italic (Ctrl+I while typing)' + why, 'I', { 'font-family': one ? FONT_FAMILIES.serif : fam, 'font-style': 'italic', ...dim }, () => !one && setTextStyle('italic', !T.italic));
  const texts = selected().filter((o) => o.type === 'text'), al = T.al || 'l';
  const icon = (d, x) => el('path', { d, transform: `translate(${x + sw / 2 - 9} ${y + 11})`, fill: 'none', stroke: '#1b1b1b', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, body);
  [['l', 'Align left'], ['c', 'Center'], ['r', 'Align right']].forEach(([a, tip], i) => {
    tile(at(2 + i), sw, al === a, tip + ' (the lines inside the text box)', '', {}, () => setTextAlign(a));
    // icon: four lines of different lengths, lined up like the text
    icon([18, 11, 16, 8].map((len, j) => `M${a === 'l' ? 0 : a === 'c' ? (18 - len) / 2 : 18 - len} ${j * 6}h${len}`).join(''), at(2 + i));
  });
  // wrap: only for a selected text (it takes the width of its box; the side handles change it)
  const wrapOn = texts.length > 0 && texts.every((o) => o.tw > 0), noText = !texts.length;
  tile(at(5), sw, wrapOn, noText ? 'Wrap lines: select a text first' : wrapOn ? 'Wrapping on: drag a side handle of the text to change the width. Tap to turn off' : 'Wrap the lines at the width of the text box (then drag a side handle to change it)', '', {}, () => !noText && setTextWrap(!wrapOn));
  // icon: a line that turns back to start the next one
  icon('M0 0h18M0 7h14a3.5 3.5 0 0 1 0 7H8M10.5 11.5 8 14l2.5 2.5M0 14h4', at(5)).setAttribute('opacity', noText ? 0.35 : 1);
  y += H + 14;
  if (texts.length) y = convertTextButtons(body, pad, inner, y, 'text');
  return y - 6;
}

// text/formula -> shapes: all in a single shape, or one per letter/symbol (grouped)
function convertTextButtons(body, pad, inner, y, what) {
  y += 6;
  label(body, pad, y, 'Convert to shapes');
  const bw = (inner - 6) / 2, why = `with the same fill, gradient, pattern and outline. The ${what} can no longer be edited as ${what}.`;
  textButton(body, pad, y + 6, bw, 'One shape', () => textToShapes(false), `Turn the whole ${what} into a single shape ${why}`);
  textButton(body, pad + bw + 6, y + 6, bw, what === 'text' ? 'Each letter' : 'Each symbol', () => textToShapes(true), `Turn each ${what === 'text' ? 'letter' : 'symbol'} into its own shape, all in one group, ${why}`);
  return y + 52;
}

// formula selected: the convert-to-shapes buttons
function buildTexPanel(body, width) {
  return convertTextButtons(body, 8, width - 16, 10, 'formula') - 6;
}

// The panel's title names what it is about (Daniel, 2026-12-04): "Info: Arrow", "Info: Group", "Info: 3 objects"...
export function objectName(o) {
  if (isMask(o)) return o.mask === 'out' ? 'Inverted mask' : 'Mask';
  if (isLive(o)) return 'Combined shape';
  switch (o.type) {
    case 'rect': return o.rr > 0 ? 'Rounded rectangle' : 'Rectangle';
    case 'ellipse': return Math.abs(o.w - o.h) < 0.5 ? 'Circle' : 'Ellipse';
    case 'line': { const arrow = lineHeads(o).some((h) => h !== 'none'); return (o.thick > 0 ? 'Thick ' : '') + (arrow ? (o.thick > 0 ? 'arrow' : 'Arrow') : (o.thick > 0 ? 'line' : 'Line')); }
    case 'path': return 'Pen stroke';
    case 'bezier': return isStar(o) ? 'Star' : isPoly(o) ? (o.sides === 3 ? 'Triangle' : 'Polygon') : 'Curve';
    case 'text': return 'Text';
    case 'tex': return 'Formula';
    case 'image': return 'Image';
    default: return 'Object';
  }
}
export function infoTitle(objs = selected()) {
  if (S.ui.bez) return 'Info: New curve';
  if (S.ui.nodeEdit) { const o = S.doc.objects[S.ui.nodeEdit]; return o ? `Info: ${objectName(o)} points` : 'Info: Points'; }
  if (!objs.length) return 'Info';
  if (objs.length === 1) return `Info: ${objectName(objs[0])}`;
  const k = selUnit(objs);
  if (k && objs.every((o) => unitOf(o) === k)) return objs.some((o) => isMask(o) && o.group === k) ? 'Info: Masked group' : 'Info: Group';
  return `Info: ${objs.length} objects`;
}

export function buildInfoPanel(body, width) {
  geoFields = new Map();
  const objs = !S.ui.bez && !S.ui.nodeEdit ? selected() : [];
  const title = infoTitle(objs);
  if (panels.info && panels.info.title !== title) queueMicrotask(() => panels.info?.setTitle(title));
  if (objs.length && objs.every((o) => o.lock)) return buildLockedInfo(body, width, objs);
  const top = objs.length ? buildGeoSection(body, width, objs) : 0;
  const kind = infoKind();
  let h = top;
  if (kind !== null && !top) h = buildInfoKind(body, width);
  else if (kind !== null) {
    el('line', { x1: 8, x2: width - 8, y1: top + 2, y2: top + 2, stroke: 'var(--tile-edge)', 'stroke-width': 1 }, body);
    h = top + buildInfoKind(el('g', { transform: `translate(0 ${top})` }, body), width);
  }
  // a surface lens (Noise, Dew, Pores): its settings
  const sh = objs.length ? surfaceSection(el('g', { transform: `translate(0 ${h})` }, body), width, objs, textButton) : 0;
  if (sh) { if (h) el('line', { x1: 8, x2: width - 8, y1: h + 2, y2: h + 2, stroke: 'var(--tile-edge)', 'stroke-width': 1 }, body); h += sh; }
  // a masked group (or its mask, being edited): the mask's own section, last
  const mk = objs.length ? maskOfSel(objs) : null;
  if (!mk) return h;
  if (h) el('line', { x1: 8, x2: width - 8, y1: h + 2, y2: h + 2, stroke: 'var(--tile-edge)', 'stroke-width': 1 }, body);
  return h + buildMaskSection(el('g', { transform: `translate(0 ${h})` }, body), width, mk);
}

// Mask: Edit (or Done, while editing), Invert, the outline on or off, Delete (see mask.js)
function buildMaskSection(body, width, m) {
  const pad = 8, half = (width - 2 * pad - 6) / 2, editing = S.ui.maskEdit === m.id;
  let y = 16;
  label(body, pad, y, m.mask === 'out' ? 'Mask (inverted): hides what is inside' : 'Mask: shows only what is inside');
  y += 7;
  textButton(body, pad, y, half, editing ? 'Done' : 'Edit mask', () => (editing ? doneMask(m.id) : editMask(m.id)),
    editing ? 'Stop editing the mask: the whole masked group is selected again' : 'Select the mask shape alone, to move, resize or turn it (Edit points changes its outline)');
  textButton(body, pad + half + 6, y, half, 'Invert mask', () => invertMask(m.id), m.mask === 'out' ? 'Show only what is inside the shape' : 'Hide what is inside the shape, show the rest');
  y += 38;
  textButton(body, pad, y, half, m.mks ? 'Hide outline' : 'Show outline', () => maskOutline(m.id), 'The mask shape\'s own stroke, drawn on top (off: the mask is invisible)');
  textButton(body, pad + half + 6, y, half, 'Delete mask', () => deleteMask(m.id), 'Remove the mask: everything shows whole again (the group stays)');
  // soft mask: the Soft edge (− value +; a tap on the value turns it off, or back on at 10 px) and the Fade
  y += 38;
  const inner = width - 2 * pad, sw = 36, soft = m.mf || 0;
  textButton(body, pad, y, sw, '−', () => stepMaskSoft(m.id, -1), 'Soft edge: narrower');
  textButton(body, pad + sw + 4, y, inner - 2 * sw - 8, soft ? `Soft edge ${soft} px` : 'Sharp edge', () => setMaskSoft(m.id, soft ? 0 : 10),
    soft ? `Soft edge: the border fades over ${soft} px. Tap to make it sharp` : 'Sharp edge. Tap for a soft edge (10 px), − and + change it');
  textButton(body, pad + inner - sw, y, sw, '+', () => stepMaskSoft(m.id, 1), 'Soft edge: wider');
  y += 38;
  const fade = m.mg === 'linear' ? 'Fade: linear' : m.mg === 'radial' ? 'Fade: radial' : 'Fade: none';
  textButton(body, pad, y, inner, fade, () => cycleMaskFade(m.id),
    'The mask fades from full strength to none along a gradient. Tap: none, linear, radial. Edit the mask to drag its two dots');
  return y + 32 + 2;
}

// locked selection: the numbers are view-only, plus the closed padlock that unlocks
function buildLockedInfo(body, width, objs) {
  const pad = 8, inner = width - 2 * pad;
  const g = el('g', { transform: `translate(${pad} 8)`, color: 'white' }, body);
  el('title', null, g).textContent = 'Locked: nothing can be changed. Tap to unlock';
  el('rect', { width: inner, height: 40, rx: 8, fill: '#e8590c' }, g);
  const ic = icon('lockobj', { width: 3 });
  ic.setAttribute('transform', 'translate(4 1) scale(0.76)');
  g.appendChild(ic);
  el('text', { x: 46, y: 17, 'font-size': 12.5, 'font-weight': 'bold', fill: 'white', 'pointer-events': 'none' }, g).textContent = objs.length === 1 ? 'Locked' : `${objs.length} objects locked`;
  el('text', { x: 46, y: 32, 'font-size': 11, fill: 'white', 'pointer-events': 'none' }, g).textContent = 'Tap to unlock';
  ui(g, { tap: lockSelection });
  const G0 = geoOf(objs);
  const row = (y, items) => items.forEach(([k, name], i) => {
    const t = label(body, pad + i * (inner / 3), y, `${name} ${fmtGeo(k, G0[k])}`, { opacity: 0.75 });
    geoFields.set(k, { set textContent(v) { t.textContent = `${name} ${v}`; }, get textContent() { return t.textContent.slice(name.length + 1); } });
  });
  row(66, [['x', 'X'], ['y', 'Y'], ['rot', '∠']]);
  row(84, G0.line ? [['w', 'L'], ['lvl', 'Lv']] : [['w', 'W'], ['h', 'H'], ['lvl', 'Lv']]);
  return 94;
}

// ---- typed position, size and angle
// X and Y: the top-left corner of the straight box around the selection (the one the guides use).
// Width and height: those of the object's box before rotating (several objects, or a group: the frame
// of the set). Angle: the object's, or the group frame's; in a loose selection, the frame is
// always straight, so the typed angle rotates everything by that much. Line/arrow: length and angle.
let geoFields = new Map(); // key -> <text> with the value (updated while moving, see renderOverlay)

// level of the selection (1 = the front one); NaN if it is on different levels
function selLevel(objs) {
  const s = new Set(objs.map((o) => levelOf(o.layer)));
  return s.size === 1 ? [...s][0] : NaN;
}
function geoOf(objs) {
  const g = geoBox(objs);
  if (g) g.lvl = selLevel(objs);
  return g;
}
function geoBox(objs) {
  if (!objs.length) return null;
  let bb = null;
  for (const o of objs) bb = unionBox(bb, aabb(o));
  if (objs.length === 1 && objs[0].type === 'line') {
    const o = objs[0];
    return { line: true, x: bb.x, y: bb.y, w: Math.hypot(o.x2 - o.x1, o.y2 - o.y1), h: 0, rot: (Math.atan2(o.y2 - o.y1, o.x2 - o.x1) * 180) / Math.PI };
  }
  if (objs.length === 1) { const b = localBox(objs[0]); return { x: bb.x, y: bb.y, w: b.w, h: b.h, rot: objs[0].rot || 0 }; }
  const F = selFrame(objs);
  return { x: bb.x, y: bb.y, w: F.w, h: F.h, rot: F.rot };
}

const fmtNum = (v) => String(Math.round(v * 100) / 100 + 0); // + 0: no "-0"
const fmtGeo = (k, v) => (k === 'lvl' ? (Number.isFinite(v) ? String(v) : '–') : k === 'rot' ? fmtNum(v) + '°' : fmtNum(v));

// simple arithmetic typed in the field ("120+15", "1,5*40"); null if not a number
function evalNum(text) {
  const t = String(text).trim().replace(/,/g, '.').replace(/°|px|\s/g, '');
  if (!t || !/^[-+*/().\d]+$/.test(t)) return null;
  try {
    const v = Function(`"use strict"; return (${t});`)();
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch { return null; }
}

export function setGeo(key, v) { // (exported for the smoke test)
  const objs = selected(), G0 = geoOf(objs);
  if (!G0) return;
  if (key === 'lvl') return setSelLevel(objs, v);
  const set = (ops) => { if (ops.length) exec(ops); };
  if (key === 'x' || key === 'y') {
    const dx = key === 'x' ? v - G0.x : 0, dy = key === 'y' ? v - G0.y : 0;
    if (Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005) return;
    return set(objs.map((o) => ({ k: 'set', id: o.id, p: movePatch(o.type, o, dx, dy) })));
  }
  if (key === 'rot') {
    const d = v - G0.rot;
    if (Math.abs(d) < 0.005) return;
    if (G0.line) {
      const o = objs[0], c = lineFrame(o).c, a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
      return set([{ k: 'set', id: o.id, p: { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) } }]);
    }
    if (objs.length === 1) return set([{ k: 'set', id: objs[0].id, p: turnPatch(objs[0], Math.round(normDeg(v) * 100) / 100) }]); // (around the frame's middle)
    // like rotating the frame (groupRotateAction): each one rotates around the set's center
    const c = selFrame(objs).c, base = baseDepth();
    return set(objs.map((o) => {
      let p;
      if (o.type === 'line') {
        const a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
        p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) };
      } else {
        const oc = boxCenter(localBox(o)), nc = rotatePoint(oc, c, d);
        p = { x: r2(o.x + nc.x - oc.x), y: r2(o.y + nc.y - oc.y), rot: Math.round(normDeg((o.rot || 0) + d) * 100) / 100 };
      }
      Object.assign(p, gTurn(o, base, d));
      return { k: 'set', id: o.id, p };
    }));
  }
  // width / height (or the line's length)
  if (!(v > 0)) return toast('Type a size larger than 0');
  if (G0.line) {
    const o = objs[0], L = G0.w;
    if (!(L > 0)) return;
    const f = v / L;
    return set([{ k: 'set', id: o.id, p: { x2: r2(o.x1 + (o.x2 - o.x1) * f), y2: r2(o.y1 + (o.y2 - o.y1) * f) } }]);
  }
  const single = objs.length === 1;
  const F = single ? null : selFrame(objs);
  const rot = single ? objs[0].rot || 0 : F.rot;
  const b0 = single ? localBox(objs[0]) : { x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h };
  const old = key === 'w' ? b0.w : b0.h;
  if (!(old > 0)) return toast(key === 'w' ? 'This has no width to stretch' : 'This has no height to stretch');
  // as with the handles: text, closed padlock and a set with something rotated only change uniformly
  const uniform = objs.some(isTexty) || scaleLocked(objs) || (!single && (rot || objs.some((o) => o.rot)));
  let w = b0.w, h = b0.h;
  if (key === 'w') { w = v; if (uniform) h = b0.h * (v / b0.w); } else { h = v; if (uniform) w = b0.w * (v / b0.h); }
  // the top-left corner (in the object's frame) stays put
  const c = rotatePoint({ x: b0.x + w / 2, y: b0.y + h / 2 }, boxCenter(b0), rot);
  const b1 = { x: c.x - w / 2, y: c.y - h / 2, w, h };
  set(objs.map((o) => ({ k: 'set', id: o.id, p: mapPatch(o, b0, b1) })));
  adoptPatScale();
}

// takes the selection to level n (1 = the front one), on top of what is already there
function setSelLevel(objs, n) {
  const L = S.doc.layers;
  if (!Number.isInteger(n) || n < 1 || n > L.length) return toast(L.length === 1 ? 'There is only level 1 (create levels in the Levels panel)' : `Type a level from 1 to ${L.length}`);
  const target = L[L.length - n];
  if (target.locked || !target.visible) return toast(`Level ${n} is hidden or locked`);
  const ops = objs.filter((o) => o.layer !== target.id).sort((a, b) => a.z - b.z).map((o) => ({ k: 'set', id: o.id, p: { layer: target.id, z: nextZ() } }));
  if (!ops.length) return;
  exec(ops);
  S.layer = target.id;
  panels.layers?.refresh();
  toast(`${objs.length === 1 ? 'Object' : objs.length + ' objects'} moved to level ${n}`);
}

function editGeo(key) {
  const t = geoFields.get(key);
  if (!t) return;
  const r = t.parentNode.querySelector('rect').getBoundingClientRect();
  const order = [...geoFields.keys()];
  openEditor({
    x: r.left + 2, y: r.top + 3, size: 13, value: t.textContent.replace('°', ''), single: true, width: r.width - 6,
    // Tab / Shift+Tab: the next field (the panel was already rebuilt with the new value)
    onTab: (back) => editGeo(order[(order.indexOf(key) + (back ? order.length - 1 : 1)) % order.length]),
    done(value) {
      if (value === null) return;
      const n = evalNum(value);
      if (n === null) { if (value.trim()) toast('Type a number'); return; }
      setGeo(key, n);
      panels.info?.refresh();
    },
  });
}

export function updateGeoFields() {
  if (!geoFields.size || !panels.info?.shown) return;
  const G0 = geoOf(selected());
  if (!G0) return;
  for (const [k, t] of geoFields) { const s = fmtGeo(k, G0[k]); if (t.textContent !== s) t.textContent = s; }
}

// the pieces of the selection: a whole group counts as a single piece
export function selUnits() {
  const m = new Map();
  for (const o of selected()) {
    const u = unitOf(o), key = u ? 'g:' + u : o.id;
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(o);
  }
  return [...m.values()].map((objs) => {
    let b = null;
    for (const o of objs) b = unionBox(b, aabb(o));
    return { objs, b };
  });
}

// align the pieces by the box around all of them: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
function alignSelection(how) {
  const U = selUnits();
  if (U.length < 2) return toast('Select two or more objects to align them');
  let B = null;
  for (const u of U) B = unionBox(B, u.b);
  const ops = [];
  for (const u of U) {
    const b = u.b;
    const dx = how === 'left' ? B.x - b.x : how === 'right' ? B.x + B.w - b.x - b.w : how === 'hcenter' ? B.x + B.w / 2 - b.x - b.w / 2 : 0;
    const dy = how === 'top' ? B.y - b.y : how === 'bottom' ? B.y + B.h - b.y - b.h : how === 'vcenter' ? B.y + B.h / 2 - b.y - b.h / 2 : 0;
    if (Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005) continue;
    for (const o of u.objs) ops.push({ k: 'set', id: o.id, p: movePatch(o.type, o, dx, dy) });
  }
  if (!ops.length) return toast('Already aligned');
  exec(ops);
}

// distribute: the first and last pieces stay; the middle ones get the same gap between them
function distributeSelection(axis) {
  const U = selUnits();
  if (U.length < 3) return toast('Select three or more objects to distribute them');
  const X = axis === 'x', pos = (u) => (X ? u.b.x : u.b.y), size = (u) => (X ? u.b.w : u.b.h);
  U.sort((a, c) => pos(a) + size(a) / 2 - pos(c) - size(c) / 2);
  const first = U[0], last = U[U.length - 1];
  const gap = (pos(last) + size(last) - pos(first) - U.reduce((t, u) => t + size(u), 0)) / (U.length - 1);
  const ops = [];
  let at = pos(first) + size(first) + gap;
  for (const u of U.slice(1, -1)) {
    const d = at - pos(u);
    at += size(u) + gap;
    if (Math.abs(d) < 0.005) continue;
    for (const o of u.objs) ops.push({ k: 'set', id: o.id, p: movePatch(o.type, o, X ? d : 0, X ? 0 : d) });
  }
  if (!ops.length) return toast('Already evenly spaced');
  exec(ops);
}

const ALIGNS = [['alLeft', 'left', 'Align left edges'], ['alCenter', 'hcenter', 'Align centers (vertical line)'], ['alRight', 'right', 'Align right edges'],
  ['alTop', 'top', 'Align top edges'], ['alMiddle', 'vcenter', 'Align middles (horizontal line)'], ['alBottom', 'bottom', 'Align bottom edges']];

function buildGeoSection(body, width, objs) {
  const pad = 8, inner = width - 2 * pad, col = (inner - 12) / 3;
  const G0 = geoOf(objs), units = selUnits().length;
  let y = 16;
  label(body, pad, y, objs.length === 1 ? 'Position and size' : units > 1 ? `Position and size (${units} objects)` : 'Position and size (group)');
  y += 7;
  const field = (key, i, name, tip) => {
    const g = el('g', { transform: `translate(${pad + i * (col + 6)} ${y})` }, body);
    el('title', null, g).textContent = tip + ' — tap to type a number (or a sum like 120+15); Tab goes to the next field';
    el('text', { x: 0, y: 17, 'font-size': name.length > 1 ? 9 : 12, 'font-weight': 'bold', fill: 'var(--panel-text)', 'pointer-events': 'none' }, g).textContent = name;
    el('rect', { x: 13, y: 0, width: col - 13, height: 25, rx: 5, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
    const t = el('text', { x: 18, y: 17, 'font-size': 12, fill: '#1b1b1b', 'pointer-events': 'none' }, g);
    t.textContent = fmtGeo(key, G0[key]);
    geoFields.set(key, t);
    ui(g, { tap: () => editGeo(key) });
  };
  field('x', 0, 'X', 'Left edge (px)');
  field('y', 1, 'Y', 'Top edge (px; grows downward)');
  field('rot', 2, '∠', objs.length > 1 && !selRot(objs) && units > 1 ? 'Rotate the selection by this angle (degrees)' : 'Angle (degrees, clockwise)');
  y += 31;
  if (G0.line) field('w', 0, 'L', 'Length of the line (px)');
  else { field('w', 0, 'W', 'Width (px)'); field('h', 1, 'H', 'Height (px)'); }
  field('lvl', 2, 'Lv', `Level (1 = the front one, ${S.doc.layers.length} = the back one); type a number to move the selection there`);
  y += 25 + 8;
  if (units < 2) return y;
  // align and distribute (several pieces; a group counts as one)
  y += 10;
  label(body, pad, y, units > 2 ? 'Align and distribute' : 'Align');
  y += 7;
  const S6 = (inner - 5 * 4) / 6;
  const tile = (x, w, ic, tip, tap) => {
    const g = el('g', { transform: `translate(${x} ${y})`, color: '#1b1b1b' }, body);
    el('title', null, g).textContent = tip;
    el('rect', { width: w, height: 30, rx: 6, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
    const i = icon(ic, { width: 2 });
    i.setAttribute('transform', `translate(${(w - 24) / 2} 3)`);
    g.appendChild(i);
    ui(g, { tap });
  };
  ALIGNS.forEach(([ic, how, tip], i) => tile(pad + i * (S6 + 4), S6, ic, tip, () => alignSelection(how)));
  y += 30;
  if (units > 2) {
    y += 6;
    const half = (inner - 4) / 2;
    tile(pad, half, 'distH', 'Distribute horizontally: the same gap between neighbours (the leftmost and rightmost stay)', () => distributeSelection('x'));
    tile(pad + half + 4, half, 'distV', 'Distribute vertically: the same gap between neighbours (the top and bottom ones stay)', () => distributeSelection('y'));
    y += 30;
  }
  return y + 8;
}

function buildInfoKind(body, width) {
  const kindNow = infoKind();
  if (kindNow === 'star') return buildStarPanel(body, width);
  if (kindNow === 'poly') return buildPolyPanel(body, width);
  if (kindNow === 'shape') { label(body, 8, 16, 'Shape'); return convertButton(body, width, 23) - 6; }
  if (kindNow === 'rect') return buildRectPanel(body, width);
  if (kindNow === 'text') return buildTextPanel(body, width);
  if (kindNow === 'tex') return buildTexPanel(body, width);
  if (kindNow === 'image') return buildImagePanel(body, width);
  if (kindNow && kindNow !== 'arrow') return buildPointsPanel(body, width, kindNow);
  const pad = 8, inner = width - 2 * pad, A = S.arrow, SZ = 36;
  let y = 16;
  // each option is a button with a thumbnail of its own arrow
  const row = (title, items, isOn, pick, sample) => {
    label(body, pad, y, title);
    y += 7;
    items.forEach(([val, tip], i) => {
      const on = isOn(val);
      const g = el('g', { transform: `translate(${pad + i * (SZ + 4)} ${y})` }, body);
      el('title', null, g).textContent = tip;
      el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
      const o = { id: 'mini', type: 'line', layer: 'x', z: 0, x1: 7, y1: 27, x2: 29, y2: 9, stroke: '#1b1b1b', fill: 'none', sw: 1.6, dash: 'solid', op: 1, h1: 'none', h2: 'none', ...sample(val) };
      const mini = el('g', { class: 'nohit' }, g);
      drawObject(o, mini);
      ui(g, { tap: () => pick(val) });
    });
    y += SZ + 20;
  };
  const side = (v) => ({ h1: v === 'start' || v === 'both' ? 'open' : 'none', h2: v === 'end' || v === 'both' ? 'open' : 'none' });
  row('Arrowheads', INFO.sides, (v) => v === A.sides, (v) => setArrow('sides', v), side);
  if (!A.thick) row('Head shape', INFO.head, (v) => v === A.head, (v) => { if (A.sides === 'none') S.arrow.sides = 'end'; setArrow('head', v); }, (v) => ({ h2: v }));
  row('Body', INFO.body, (v) => v === A.thick, (v) => setArrow('thick', v), (v) => (v ? { h2: 'tri', thick: 6, fill: '#bbbbbb', sw: 1.2 } : { h2: 'open' }));
  if (A.thick) {
    const t = label(body, pad, y, `Body width ${Math.round(A.tw)} px`);
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (S.ui.arrowTx) { S.ui.arrowTx.commit(); S.ui.arrowTx = null; } return; }
        setArrow('tw', Math.round(4 + v * 76), phase);
        t.textContent = `Body width ${Math.round(S.arrow.tw)} px`;
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render((A.tw - 4) / 76);
    body.appendChild(sl.g);
    y += 54;
  }
  if (A.sides !== 'none') {
    // head size relative to the stroke (or to the body, on a thick arrow): 40% to 300%
    const pct = () => `Head size ${Math.round(S.arrow.hs * 100)}%`;
    const t = label(body, pad, y, pct());
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (S.ui.arrowTx) { S.ui.arrowTx.commit(); S.ui.arrowTx = null; } return; }
        setArrow('hs', Math.round((0.4 + v * 2.6) * 20) / 20, phase);
        t.textContent = pct();
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render((A.hs - 0.4) / 2.6);
    body.appendChild(sl.g);
    y += 54;
  }
  const kind = (b) => (Math.abs(b) < 0.02 ? 0 : Math.abs(b) < 0.75 ? 0.3 : 1.2);
  row('Path', INFO.path, (v) => v === kind(A.bend), (v) => setArrow('bend', v),
    (v) => (v === 1.2 ? { x1: 12, y1: 10, x2: 24, y2: 10, bend: 1.2, h2: 'open' } : { bend: v, h2: 'open' }));
  return y - 6;
}

export const LINE_BUTTONS = [
  ['solid', 'Solid line'], ['dash', 'Dashed'], ['longdash', 'Long dashes'], ['shortdash', 'Short dashes'], ['loose', 'Spaced dashes'],
  ['dot', 'Dotted'], ['sparse', 'Spaced dots'], ['dashdot', 'Dash-dot'], ['dashdotdot', 'Dash-dot-dot'], ['longshort', 'Long-short dashes'],
];

// Dash spacing (factors `dl` for the dash and `dg` for the gap, 0.2 to 5, 1 = the line type's
// design). The bar is logarithmic: the middle is 1, the ends divide or multiply by 5.
const DSPACE = [0.2, 5];
export const dspaceAt = (t) => {
  const v = DSPACE[0] * (DSPACE[1] / DSPACE[0]) ** t;
  return Math.abs(v - 1) < 0.04 ? 1 : Math.round(v * (v < 1 ? 20 : 10)) / (v < 1 ? 20 : 10);
};
export const dspaceT = (v) => Math.log((v || 1) / DSPACE[0]) / Math.log(DSPACE[1] / DSPACE[0]);
export const fmtX = (v) => `×${+(v || 1).toFixed(2)}`;
// does the line type have dashes (not only dots)?
export const hasDashes = (dash) => (DASHES[dash] || []).some((v, i) => i % 2 === 0 && v > 0);
// summary in the section title (little room): with custom spacing and a long name, only the factors
export const dashSum = (s) => {
  const name = nameOf(LINE_BUTTONS, s.dash), sp = s.dash !== 'solid' ? spacingText(s).slice(3) : '';
  return !sp ? name : name.length + sp.length <= 19 ? `${name} · ${sp}` : sp;
};
export const spacingText = (s) => [hasDashes(s.dash) && (s.dl ?? 1) !== 1 ? `dash ${fmtX(s.dl)}` : '', (s.dg ?? 1) !== 1 ? `gap ${fmtX(s.dg)}` : ''].filter(Boolean).map((t) => ` · ${t}`).join('');

function hatchSpacing(body, y, pad, inner) {
  const gapText = label(body, pad, y, `Pattern spacing ${S.style.hgap} px`);
  const s0 = slider({
    w: inner,
    set: (t, phase) => {
      if (t === null) return endStyleDrag();
      setStyle('hgap', gapFromT(t), phase);
      gapText.textContent = `Pattern spacing ${S.style.hgap} px`;
    },
  });
  s0.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  s0.render(tFromGap(S.style.hgap));
  body.appendChild(s0.g);
  return y + 54;
}

// Sections of the Styles panel: each can be collapsed (tap the title). Collapsed, it shows only the
// title and a summary of the current value. Which ones are collapsed is kept in the browser.
const styleFold = { ...store.get('styleFold', null) };
export const nameOf = (list, key) => (list.find(([k]) => k === key) || [, key])[1];

// title of a section: arrow (open/collapsed), name, and on the right the summary (text and color swatches)
export function styleSection(body, y, width, key, title, sum) {
  const pad = 8, open = !styleFold[key];
  const g = el('g', { transform: `translate(0 ${y})`, class: 'fold' }, body);
  el('title', null, g).textContent = `${title}: tap to ${open ? 'collapse' : 'expand'}; drag to change the order, or out of the panel for a palette of its own`;
  el('rect', { x: pad - 4, y: -14, width: width - 2 * pad + 8, height: 20, rx: 5, fill: 'var(--panel-text)', 'fill-opacity': 0.06 }, g);
  el('path', {
    d: open ? `M${pad} -7 L${pad + 4} -3 L${pad + 8} -7` : `M${pad + 2} -9 L${pad + 6} -5 L${pad + 2} -1`,
    fill: 'none', stroke: 'var(--panel-text)', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none',
  }, g);
  label(g, pad + 13, 0, title, { 'font-weight': 'bold' });
  const s = sum || {};
  const text = label(g, width - pad, 0, s.text || '', { 'text-anchor': 'end', opacity: 0.85 });
  // color swatches, to the left of the text
  let x = width - pad - (s.text ? text.getComputedTextLength?.() || s.text.length * 6 : 0) - (s.text ? 6 : 0);
  for (const c of (s.colors || []).slice().reverse()) {
    x -= 12;
    el('rect', { x, y: -9, width: 10, height: 10, rx: 2, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1, 'pointer-events': 'none' }, g);
    if (c === 'none') el('path', { d: `M${x + 1} 0L${x + 9} -8`, stroke: '#e03131', 'stroke-width': 1.5, 'pointer-events': 'none' }, g);
    x -= 3;
  }
  curStyle?.push({ key, g });
  ui(g, {
    tap() {
      if (open) styleFold[key] = true; else delete styleFold[key];
      store.set('styleFold', styleFold);
      refreshStyles();
    },
    ...secDrag(key, title),
  });
  return { open, g, text, y: open ? y + 7 : y + 16 };
}

export const colorName = (c) => (c === 'none' ? 'None' : c);
