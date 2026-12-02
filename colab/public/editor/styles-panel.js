// styles-panel.js — Styles panel: Pen section and the Styles palettes (sections, order, groups)
// (moved out of app.js; the parts connect through import/export, see app.js)

import { Panel, el, setAttrs, slider, store, ui } from '../ui.js';
import { dashArray, fillLayers, hatchWidth, nibOf, nibOutline, ptsBox, smoothPath } from '../shared.js';
import { G, S, panels, r2, tiling, uid } from './state.js';
import { beginTx, exec, transient } from './ops.js';
import { endStyleDrag, fillable, setStyle, setStyles, styleTargets } from './commands.js';
import { toast } from './chips.js';
import { HL_COLOR, HL_OP, NIB_NAMES, NIB_PRESET, bottomZ, savePen } from './pen.js';
import { PW, panelHomes } from './palettes.js';
import { setCursor } from './cursor.js';
import { syncColorPicker } from './color-picker.js';
import { canExplode, explodeTiling, tilingRow } from './tiling.js';
import { canExplodePattern, explodePattern } from './pattern-shapes.js';
import { colorTargets, fillTarget, gapFromT, gradRow, hatchRow, label, swFromTk, swatchRow, tFromGap, tFromSwk } from './object-buttons.js';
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

// The Styles panel sections. Each draws from y (its title line) and returns
// the y of the next one's title; that way their order, and which Styles palette each lives in, can be
// each person's own (see styleGroups).
// only images selected: they have no fill (no background, gradient or pattern)
const styleNoFill = () => { const t = styleTargets(); return t.length > 0 && t.every((o) => o.type === 'image'); };
const styleSecs = {
  colors(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // colors: a single grid; the tabs choose which color it changes (stroke, background or start and end of the
    // gradient, pattern), like the opacity tabs
    const colorList = [st.stroke, ...(noFill ? [] : [st.fill, ...(st.grad !== 'none' ? [st.fill2] : []), ...(st.hatch !== 'solid' ? [st.hcol] : [])])];
    sec = styleSection(body, y, width, 'colors', 'Colors', { colors: colorList });
    if (sec.open) {
      // (only strokes that can't have a fill selected, like thin lines: only the stroke tab)
      const t = styleTargets();
      y = colorTargets(body, sec.y, pad, inner, !noFill && (!t.length || t.some(fillable)));
      y = swatchRow(body, y, fillTarget, pad, fillTarget === 'fill2' || fillTarget === 'hcol') + 16;
    } else y = sec.y + 10;
    return y;
  },
  stroke(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // width: a single bar, with tabs like those of Colors and Opacity: the stroke's (on a text, the
    // letter outline's) and, when there is a line or dot pattern, that of the pattern's lines
    const swList = [['sw', 'Stroke', 'Thickness of the stroke (text: letter outline)'], ...(patLines() ? [['hw', 'Pattern', 'Thickness of the pattern lines (and size of its dots)']] : [])];
    if (!swList.some(([k]) => k === swTarget)) swTarget = 'sw';
    const hwNow = () => r2(hatchWidth(S.style.hgap || 10, S.style.hw));
    const swVal = (k) => (k === 'hw' ? hwNow() : S.style.sw);
    const swMax = () => (swTarget === 'hw' ? Math.max(60, S.style.hgap || 10) : 60);
    const strokeSum = () => `${S.style.sw} px${swList.length > 1 ? ` · P ${S.style.hw > 0 ? '' : 'auto '}${hwNow()} px` : ''}`;
    sec = styleSection(body, y, width, 'stroke', 'Thickness', { text: strokeSum() });
    const strokeText = sec.text;
    if (sec.open) {
      y = sec.y;
      if (swList.length > 1) {
        const GAP = 4, w = (inner - GAP) / 2;
        swList.forEach(([key, text, tip], i) => {
          const on = key === swTarget;
          const g = el('g', { transform: `translate(${r2(pad + i * (w + GAP))} ${y})` }, body);
          el('title', null, g).textContent = tip;
          el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
          el('text', { x: r2(w / 2), y: 17.5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
          ui(g, { tap: () => { swTarget = key; refreshStyles(); } });
        });
        y += 26 + 16;
      } else y += 16;
      // width, with a sample next to the name (of the stroke, or of a pattern line in its color)
      const swName = () => (swTarget === 'hw' ? `Pattern lines ${S.style.hw > 0 ? '' : '(auto) '}${hwNow()} px` : `Thickness ${S.style.sw} px`);
      const swLabel = label(body, pad, y, swName());
      const sample = el('line', { x1: pad + 130, x2: width - pad - 6, 'stroke-linecap': 'round', 'pointer-events': 'none' }, body);
      const showSw = () => {
        const s = S.style, pat = swTarget === 'hw', c = pat ? s.hcol : s.stroke;
        swLabel.textContent = swName();
        strokeText.textContent = strokeSum();
        setAttrs(sample, {
          y1: y - 4, y2: y - 4, stroke: c === 'none' || c === '#1e1e1e' ? 'var(--panel-text)' : c, 'stroke-opacity': c === 'none' ? 0.25 : 1,
          // sample: with a broken line the width is limited, so its drawing fits
          'stroke-width': pat ? Math.min(hwNow(), 10) : Math.min(s.sw, s.dash === 'solid' ? 10 : 4),
          'stroke-dasharray': pat || s.dash === 'solid' ? null : dashArray({ dash: s.dash, dl: s.dl, dg: s.dg, sw: Math.min(s.sw, 4) }),
        });
      };
      showSw();
      const s1 = slider({
        w: inner,
        set: (t, phase) => {
          if (t === null) return endStyleDrag();
          setStyle(swTarget, swFromTk(t, swMax()), phase);
          showSw();
        },
      });
      s1.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
      s1.render(tFromSwk(swVal(swTarget), swMax()));
      body.appendChild(s1.g);
      y += 52;
      // pattern with the chosen width: back to automatic (follows the spacing)
      if (swTarget === 'hw' && S.style.hw > 0) {
        const g = el('g', { transform: `translate(${pad} ${y - 14})`, class: 'fold' }, body);
        el('title', null, g).textContent = 'The pattern lines follow the pattern spacing again';
        el('rect', { width: inner, height: 20, fill: 'transparent' }, g);
        label(g, 0, 14, '↺ Automatic (follows the spacing)').setAttribute('opacity', 0.8);
        ui(g, { tap: () => setStyle('hw', 0) });
        y += 26;
      }
    } else y = sec.y + 10;
    return y;
  },
  pen(body, y, width) {
    // pen: with the Pen tool or with pen strokes selected
    const penTargets = styleTargets().filter((o) => o.type === 'path');
    return S.tool === 'pen' || penTargets.length ? penSection(body, y, width, penTargets) : y;
  },
  fill(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // fill: the background (solid color or gradient) and the pattern on top, with a single color grid;
    // the tabs choose which color it changes (background or gradient start, gradient end, pattern)
    const PAT_SHORT = { tile: 'Tiling', diag1: 'Hatch /', diag2: 'Hatch \\', horiz: 'Horizontal', vert: 'Vertical', cross: 'Cross', grid: 'Grid', checker: 'Checker', dots: 'Dots', zig: 'Zigzag' };
    const fillSum = () => {
      const s = S.style, pat = s.hatch !== 'solid' ? PAT_SHORT[s.hatch] || s.hatch : '';
      const base = s.grad === 'linear' ? (pat ? 'Linear' : `Linear ${s.gang}°`) : s.grad === 'radial' ? 'Radial' : pat ? '' : colorName(s.fill);
      return [base, pat].filter(Boolean).join(' · ');
    };
    sec = noFill ? { open: false, y: y - 10 } : styleSection(body, y, width, 'fill', 'Fill', { text: fillSum() });
    if (sec.open) {
      const fillText = sec.text;
      y = gradRow(body, sec.y, pad) + 14;
      label(body, pad, y, 'Pattern on top');
      y = hatchRow(body, y + 7, pad) + 14;
      if (!tiling) { // (a motif can't hold a tiling)
        label(body, pad, y, 'Tilings (symmetry patterns)');
        y = tilingRow(body, y + 7, pad, width) + 14;
      }
      if (st.grad !== 'none') {
        // the gradient's direction and size are adjusted on the drawing itself, by the dots
        const t = label(body, pad, y, 'Drag the gradient dots on the drawing');
        t.setAttribute('opacity', 0.75);
        y += st.hatch !== 'solid' ? 16 : 26;
      }
      if (st.hatch === 'tile' && !tiling) {
        // tiling: its size on this shape (1 = as drawn in its tab), from 10% to 400%, on a log scale
        const pct = () => `Tiling size ${Math.round((S.style.hts || 1) * 100)}%`;
        const sizeText = label(body, pad, y, pct());
        const s1 = slider({
          w: inner,
          set: (t, phase) => {
            if (t === null) return endStyleDrag();
            setStyle('hts', Math.round(0.1 * 40 ** t * 100) / 100, phase);
            sizeText.textContent = pct();
          },
        });
        s1.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
        s1.render(Math.log((st.hts || 1) / 0.1) / Math.log(40));
        body.appendChild(s1.g);
        y += 54;
        // the selected shapes' tiling becomes real shapes: a group per copy of the motif
        if ([...S.sel].some((id) => canExplode(S.doc.objects[id]))) {
          textButton(body, pad, y - 6, inner, 'Tiling to shapes', explodeTiling,
            'Turn the tiling of the selected shapes into ordinary shapes: each copy of the motif becomes a group (inside one group with the shape), so you can delete or change copies one by one');
          y += 36;
        }
      } else if (st.hatch !== 'solid' && st.hatch !== 'tile') {
        const gapText = label(body, pad, y, `Pattern spacing ${st.hgap} px`);
        const s0 = slider({
          w: inner,
          set: (t, phase) => {
            if (t === null) return endStyleDrag();
            setStyle('hgap', gapFromT(t), phase);
            gapText.textContent = `Pattern spacing ${S.style.hgap} px`;
          },
        });
        s0.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
        s0.render(tFromGap(st.hgap));
        body.appendChild(s0.g);
        y += 54;
        // the selected shapes' pattern becomes real shapes (one per line, dot or square, in a group with the shape)
        if ([...S.sel].some((id) => canExplodePattern(S.doc.objects[id]))) {
          textButton(body, pad, y - 6, inner, 'Pattern to shapes', explodePattern,
            'Turn the pattern of the selected shapes into ordinary shapes: each line, dot or square becomes a shape, all in one group with the shape (which keeps its background)');
          y += 36;
        }
      }
      if (st.hatch !== 'solid' && !(st.hatch === 'tile' && tiling)) {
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
              if (S.style.hlum !== 1) pairs.push(['hlum', 1]);
              if (pairs.length) setStyles(pairs); // one undo step
            },
          });
        });
        if (cur !== 'off') {
          const t = label(body, pad + 3 * (SZ + 4) + 6, y + 22, 'Drag its dots');
          t.setAttribute('opacity', 0.75);
        }
        y += SZ + 8;
      }
      y += 2;
    } else y = sec.y + 10;
    return y;
  },
  dash(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // line types, in the same format as the fill types
    sec = styleSection(body, y, width, 'dash', 'Line type', { text: dashSum(st) });
    if (sec.open) {
      y = sec.y;
      LINE_BUTTONS.forEach(([dash, title], i) => {
        const on = st.dash === dash, SZ = 36;
        const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + 4)} ${y + Math.floor(i / 5) * (SZ + 4)})` }, body);
        el('title', null, g).textContent = title;
        el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
        // diagonal sample: more of the line's design fits in the button
        el('line', { x1: 6, y1: 30, x2: 30, y2: 6, stroke: '#1b1b1b', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-dasharray': dashArray({ dash, sw: 2 }) }, g);
        ui(g, { tap: () => setStyle('dash', dash) });
      });
      y += 2 * 40 + 16;
      // spacing: length of the dashes and gaps, relative to the line type's design
      if (st.dash !== 'solid') {
        const dashText = sec.text;
        const rows = [...(hasDashes(st.dash) ? [['dl', 'Dash length']] : []), ['dg', 'Gap']];
        for (const [key, name] of rows) {
          const t0 = label(body, pad, y, `${name} ${fmtX(st[key])}`);
          const sl = slider({
            w: inner,
            set: (t, phase) => {
              if (t === null) return endStyleDrag();
              setStyle(key, dspaceAt(t), phase);
              t0.textContent = `${name} ${fmtX(S.style[key])}`;
              dashText.textContent = dashSum(S.style);
            },
          });
          sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
          sl.render(dspaceT(st[key]));
          body.appendChild(sl.g);
          y += 54;
        }
      }
    } else y = sec.y + 10;
    return y;
  },
  op(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // opacity: a single bar; the tabs choose what it changes (stroke, background, pattern), like those of
    // fill color grid. On an image: the image and the frame.
    const list = opTabs(), pct = (v) => `${Math.round(v * 100)}%`;
    if (!list.some(([k]) => k === opTarget)) opTarget = list[0][0];
    const opVal = (k) => (k === 'fo' ? S.style.fo ?? 1 : S.style[k] ?? 1);
    const opSum = () => (list.every(([k]) => opVal(k) === opVal(list[0][0])) ? pct(opVal(list[0][0])) : list.map(([k, t]) => `${t[0]} ${pct(opVal(k))}`).join(' · '));
    sec = styleSection(body, y, width, 'op', 'Opacity', { text: opSum() });
    if (!sec.open) return sec.y + 10;
    const opText = sec.text;
    y = sec.y;
    if (list.length > 1) {
      const GAP = 4, w = (inner - GAP * (list.length - 1)) / list.length;
      list.forEach(([key, text, tip], i) => {
        const on = key === opTarget;
        const g = el('g', { transform: `translate(${r2(pad + i * (w + GAP))} ${y})` }, body);
        el('title', null, g).textContent = tip;
        el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
        el('text', { x: r2(w / 2), y: 17.5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
        ui(g, { tap: () => { opTarget = key; refreshStyles(); } });
      });
      y += 26 + 14;
    }
    const s2 = slider({
      w: inner,
      set: (t, phase) => {
        if (t === null) return endStyleDrag();
        setStyle(opTarget, Math.max(opTarget === 'fo' ? 0 : 0.05, Math.round(t * 20) / 20), phase);
        opText.textContent = opSum();
      },
    });
    s2.g.setAttribute('transform', `translate(${pad} ${y})`);
    s2.render(opVal(opTarget));
    body.appendChild(s2.g);
    return y + 44;
  },
};

// ---- the Styles palettes: dragging a section's title changes its order; dropped outside the panels,
// it becomes a Styles palette of its own (which can become a tab like the others); dropped on another
// Styles palette, it goes into it, at the marked spot. Dragging a Styles palette by its cover and dropping it on
// another merges the two. All Styles palettes are the same: the name comes from the sections they have
// ("Styles: Colors and Thickness"), and the one left empty disappears.
// Kept in the browser: [{ id: 'style' | 'style-<uid>', s: [sections, in order] }];
// each palette's position stays with it (pal.<id>), like the other panels'.
const STYLE_SECS = [['colors', 'Colors'], ['stroke', 'Thickness'], ['pen', 'Pen'], ['fill', 'Fill'], ['dash', 'Line type'], ['op', 'Opacity']];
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
  for (const g of styleGroups) panels[g.id]?.refresh();
  syncColorPicker(); // the Color palette follows the color of the current tab
}

export let curStyle = null; // the Styles palette being drawn (the section titles register in it)
function buildStyleGroup(id, body, width) {
  const g = styleGroups.find((x) => x.id === id) || { id, s: [] }, P = panels[id];
  curStyle = [];
  let y = 18;
  for (const k of g.s) y = styleSecs[k](body, y, width);
  const heads = curStyle;
  curStyle = null;
  if (P) P.heads = heads;
  // a palette with only sections that don't show now (like Pen, without the pen): disappears along
  if (P?.setShown(heads.length > 0) && heads.length) P.fitTitle();
  if (!heads.length) return 32;
  return y - 6;
}

function makeStylePanel(g, x, y, open = true) {
  const P = new Panel(G.menu, { id: g.id, title: styleGroupTitle(g), width: PW, x, y, open, build: (body, w) => buildStyleGroup(g.id, body, w) });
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

// The Pattern tab of the width: there is a line or dot pattern (the checkerboard has no width)
let swTarget = 'sw';
function patLines() {
  const t = styleTargets(), ok = (k) => !!k && k !== 'solid' && k !== 'checker';
  if (t.length) return t.some((o) => fillable(o) && ok(fillLayers(o).pat));
  return ok(S.style.hatch) && S.style.hcol !== 'none';
}

// The opacity tabs: the stroke always; the background and the pattern when present (in the selection or, with no
// selection, in the style of new shapes). Only images: the image and the frame.
let opTarget = 'so';
function opTabs() {
  const t = styleTargets();
  if (t.length && t.every((o) => o.type === 'image')) return [['op', 'Image', 'Opacity of the image (and its frame)'], ['fo', 'Frame', 'Opacity of the frame, on its own']];
  const st = S.style, fls = t.filter(fillable).map((o) => fillLayers(o));
  const base = t.length ? fls.some((f) => f.base !== 'none') : st.fill !== 'none';
  const pat = t.length ? fls.some((f) => f.pat) : st.hatch !== 'solid' && st.hcol !== 'none';
  return [
    ['so', 'Stroke', 'Opacity of the stroke (lines, outlines, pen strokes, plain text)'],
    ...(base ? [['fa', 'Fill', 'Opacity of the fill background (color or gradient)']] : []),
    ...(pat ? [['pa', 'Pattern', 'Opacity of the pattern on top of the fill']] : []),
  ];
}
