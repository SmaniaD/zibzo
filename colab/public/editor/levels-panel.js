// levels-panel.js — levels: the Levels panel and moving the selection to another level
// (moved out of app.js; the parts connect through import/export, see app.js)

import { layerIndex } from '../shared.js';
import { button, clamp, el, icon, slider, store, ui } from '../ui.js';
import { S, panels, uid } from './state.js';
import { applyDim, hl, queueDim } from './render.js';
import { exec } from './ops.js';
import { queueOverlay, selected } from './selection.js';
import { activeLayerOK, nextZ } from './commands.js';
import { toast } from './chips.js';
import { label } from './object-buttons.js';

let layerScroll = 0, layerShown = null;

// Levels: 1 is the front one; the bigger the number, the further back. In the document they are the
// `layers` list (back to front), so the number is just the position counted from the back.
export const levelOf = (layerId) => S.doc.layers.length - layerIndex(S.doc, layerId);

// Moves the selection one level back (or forward). Going past the last one creates the
// next level. With no selection, the whole active level swaps places with its neighbor.
export function shiftLevel(deeper) {
  const L = S.doc.layers, objs = selected().sort((a, b) => a.z - b.z);
  if (!objs.length) {
    const i = layerIndex(S.doc, S.layer), to = deeper ? i - 1 : i + 1;
    if (to < 0 || to >= L.length) return toast(deeper ? 'This is already the deepest level' : 'This is already level 1');
    exec([{ k: 'lmove', id: S.layer, to }]);
    return toast(`This whole level is now level ${levelOf(S.layer)}`);
  }
  let zmin = Infinity, fresh = null, blocked = false;
  for (const id in S.doc.objects) zmin = Math.min(zmin, S.doc.objects[id].z);
  const sets = [];
  objs.forEach((o, k) => {
    const to = layerIndex(S.doc, o.layer) + (deeper ? -1 : 1);
    if (to >= L.length) return; // already on level 1
    if (to >= 0 && (L[to].locked || !L[to].visible)) { blocked = true; return; }
    if (to < 0) fresh = fresh || uid();
    // going back, it lands on top of what is on the level below; going forward, underneath
    sets.push({ k: 'set', id: o.id, p: { layer: to < 0 ? fresh : L[to].id, z: deeper ? nextZ() : zmin - objs.length + k } });
  });
  if (!sets.length) return toast(blocked ? 'The target level is hidden or locked' : 'The selection is already on level 1');
  const ops = fresh ? [{ k: 'ladd', l: { id: fresh, name: 'Level', visible: true, locked: false }, at: 0 }, ...sets] : sets;
  if (!exec(ops)) return toast('Level limit reached');
  S.layer = sets[0].p.layer;
  panels.layers.refresh();
  queueOverlay();
  toast(`${sets.length === 1 ? 'Object' : sets.length + ' objects'} moved to level ${levelOf(S.layer)}`);
}

export function buildLayersPanel(body, width) {
  const pad = 8, inner = width - 2 * pad, RH = 38;
  let y = 8;
  const all = S.doc.layers.slice().reverse(); // level 1 (the front one) appears first
  // only a few rows fit before the bottom of the screen; the rest scrolls by dragging the list
  const top = panels.layers ? panels.layers.y : 440;
  applyDim(); // the highlight follows the active level, and every change of active level goes through here
  const maxRows = clamp(Math.floor((window.innerHeight - top - 130 - (hl.on ? 56 : 0)) / RH), 2, 12);
  const maxScroll = Math.max(0, all.length - maxRows);
  const ai = all.findIndex((l) => l.id === S.layer);
  if (layerShown !== S.layer) {
    // the active level changed: make sure it shows
    if (ai < layerScroll) layerScroll = ai;
    if (ai >= layerScroll + maxRows) layerScroll = ai - maxRows + 1;
    layerShown = S.layer;
  }
  layerScroll = clamp(layerScroll, 0, maxScroll);
  if (maxScroll) {
    const track = maxRows * RH - 4;
    el('rect', { x: width - 5, y: y + (layerScroll / all.length) * track, width: 3, height: (maxRows / all.length) * track, rx: 1.5, fill: 'var(--panel-text)', 'fill-opacity': 0.6 }, body);
  }
  for (const l of all.slice(layerScroll, layerScroll + maxRows)) {
    const active = l.id === S.layer;
    const row = el('g', { transform: `translate(${pad} ${y})`, color: active ? 'var(--ink-on)' : 'var(--row-text)' }, body);
    const bg = el('g', null, row);
    el('rect', { width: inner, height: RH - 4, rx: 7, fill: active ? 'url(#gradOn)' : 'var(--row)', stroke: 'var(--on-edge)', 'stroke-width': active ? 2 : 0 }, bg);
    const name = el('text', {
      x: 74, y: 22, 'font-size': 13, fill: 'currentColor', 'pointer-events': 'none',
      'font-weight': active ? 'bold' : 'normal', opacity: l.visible ? 1 : 0.45,
    }, bg);
    name.textContent = `Level ${levelOf(l.id)}`;
    let scroll0 = 0;
    ui(bg, {
      down() { scroll0 = layerScroll; },
      move(e, dx, dy, moved) {
        const to = clamp(scroll0 - Math.round(dy / RH), 0, maxScroll);
        if (moved && to !== layerScroll) { layerScroll = to; panels.layers.refresh(); }
      },
      tap() { S.layer = l.id; panels.layers.refresh(); },
    });
    const small = (x, name2, title, tap) => {
      const g = el('g', { transform: `translate(${x} 5)` }, row);
      el('title', null, g).textContent = title;
      el('rect', { x: -3, y: -5, width: 32, height: RH - 4, fill: 'transparent' }, g);
      g.appendChild(icon(name2, { width: 2 }));
      ui(g, { tap });
    };
    small(6, l.visible ? 'eye' : 'eyeoff', l.visible ? 'Hide level' : 'Show level', () => exec([{ k: 'lset', id: l.id, p: { visible: !l.visible } }]));
    small(40, l.locked ? 'lock' : 'unlock', l.locked ? 'Unlock level' : 'Lock level', () => exec([{ k: 'lset', id: l.id, p: { locked: !l.locked } }]));
    y += RH;
  }
  y += 4;
  const btns = [
    ['plus', 'New level (deepest)', () => {
      const id = uid();
      if (exec([{ k: 'ladd', l: { id, name: 'Level', visible: true, locked: false }, at: 0 }])) S.layer = id;
      else toast('Level limit reached');
      panels.layers.refresh();
    }],
    ['up', 'One level forward: the selection (with nothing selected, the whole active level) — PageUp', () => shiftLevel(false)],
    ['down', 'One level back: the selection (with nothing selected, the whole active level) — PageDown', () => shiftLevel(true)],
    ['into', 'Move selection to the active level', () => {
      const ops = selected().filter((o) => o.layer !== S.layer).map((o) => ({ k: 'set', id: o.id, p: { layer: S.layer, z: nextZ() } }));
      if (!ops.length) return toast('Select objects from another level, then tap the target level');
      if (activeLayerOK()) exec(ops);
    }],
    ['bin', 'Delete the active level and everything in it', () => {
      if (S.doc.layers.length <= 1) return toast('The drawing needs at least one level');
      exec([{ k: 'ldel', id: S.layer }]);
    }],
  ];
  const bw = (inner - 4 * 4) / 5;
  btns.forEach(([name, title, tap], j) => {
    const b = button({ icon: name, title, tap, w: bw, h: 34, small: true });
    b.g.setAttribute('transform', `translate(${pad + j * (bw + 4)} ${y})`);
    body.appendChild(b.g);
  });
  y += 34 + 6;

  // highlight: only the active level stays live; the others dim and don't respond to touch
  const hb = el('g', { transform: `translate(${pad} ${y})` }, body);
  el('title', null, hb).textContent = 'Highlight the active level: the others are dimmed and locked, on this screen only';
  el('rect', { width: inner, height: 32, rx: 7, fill: hl.on ? 'url(#gradOn)' : 'url(#gradOff)', 'fill-opacity': hl.on ? 1 : 0.88, stroke: 'var(--on-edge)', 'stroke-width': hl.on ? 2 : 0 }, hb);
  el('text', { x: inner / 2, y: 21, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle', fill: hl.on ? 'var(--ink-on)' : 'var(--ink)', 'pointer-events': 'none' }, hb)
    .textContent = hl.on ? `Level ${levelOf(S.layer)} highlighted` : 'Highlight this level';
  ui(hb, { tap() { hl.on = !hl.on; applyDim(); panels.layers.refresh(); } });
  y += 32;
  if (hl.on) {
    y += 20;
    const text = () => (hl.amount <= 0 ? 'Other levels: fully visible' : hl.amount >= 1 ? 'Other levels: hidden' : `Dim other levels ${Math.round(hl.amount * 100)}%`);
    const t = label(body, pad, y, text());
    const sd = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) return;
        hl.amount = Math.round(v * 20) / 20;
        t.textContent = text();
        queueDim();
        if (phase === 'end') store.set('dim', hl.amount);
      },
    });
    sd.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sd.render(hl.amount);
    body.appendChild(sd.g);
    y += 40;
  }
  return y + 8;
}
