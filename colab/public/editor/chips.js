// chips.js — indicadores e avisos: as etiquetas da sala, de quem está junto e o toast
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { el, icon, setAttrs, store, ui } from '../ui.js';
import { applyBg } from './theme.js';
import { openEditor } from './textbox.js';
import { G, LOCAL, S, focus, pageUrl, room, zoomAt } from './state.js';
import { inFocus } from './render.js';
import { net } from './net.js';
import { selected } from './selection.js';

// ------------------------------------------------- indicadores e avisos

const chips = {};

function chipBg(parent, w, h) {
  return el('rect', { width: w, height: h, rx: h / 2, fill: 'var(--panel)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, parent);
}

export function buildChips() {
  // embaixo à esquerda: sala, conexão e quem está online
  chips.room = el('g', null, G.top);
  chips.roomBg = chipBg(chips.room, 100, 34);
  chips.dot = el('circle', { cx: 17, cy: 17, r: 6 }, chips.room);
  chips.roomText = el('text', { x: 30, y: 21.5, 'font-size': 13, fill: 'var(--panel-text)', 'pointer-events': 'none' }, chips.room);
  chips.people = el('g', null, chips.room);
  el('title', null, chips.room).textContent = 'Tap to copy the link to this room';
  ui(chips.roomBg, {
    async tap() {
      try { await navigator.clipboard.writeText(location.href); toast('Room link copied'); }
      catch { toast(location.href); }
    },
  });
  // embaixo à direita: zoom
  chips.zoom = el('g', null, G.top);
  chipBg(chips.zoom, 132, 34);
  const zb = (x, name, f) => {
    const g = el('g', { transform: `translate(${x} 5)`, color: 'var(--panel-text)' }, chips.zoom);
    el('rect', { x: -5, y: -5, width: 34, height: 34, fill: 'transparent' }, g);
    g.appendChild(icon(name, { width: 2.4 }));
    ui(g, { tap: () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, f) });
  };
  zb(8, 'minus', 1 / 1.25);
  zb(100, 'plus', 1.25);
  chips.zoomText = el('text', { x: 66, y: 21.5, 'font-size': 13, fill: 'var(--panel-text)', 'text-anchor': 'middle' }, chips.zoom);
  const zt = el('rect', { x: 38, y: 0, width: 56, height: 34, fill: 'transparent' }, chips.zoom);
  el('title', null, zt).textContent = 'Back to 100%';
  ui(zt, { tap: () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / S.view.k) });
  if (focus) {
    // embaixo no meio: aviso de que esta aba mostra só um objeto, e o caminho de volta
    applyBg(); // sem cor de fundo escolhida, o papel desta aba fica levemente amarelado
    chips.focus = el('g', null, G.top);
    chips.focusBg = chipBg(chips.focus, 100, 34);
    chips.focusBg.setAttribute('fill', 'url(#gradOn)');
    chips.focusText = el('text', { x: 16, y: 21.5, 'font-size': 13, fill: 'var(--ink-on)', 'pointer-events': 'none' }, chips.focus);
    el('title', null, chips.focus).textContent = 'Tap to open the whole drawing in this tab';
    ui(chips.focusBg, { tap() { net.flush(); location.href = pageUrl({ room }); } });
  }
  chips.toast = el('g', { class: 'nohit', opacity: 0 }, G.top);
  chips.toastBg = el('rect', { height: 34, rx: 17, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, chips.toast);
  chips.toastText = el('text', { y: 21.5, 'font-size': 13, fill: 'var(--popup-text)', 'text-anchor': 'middle' }, chips.toast);
}

function avatar(parent, x, person, mine) {
  const g = el('g', { transform: `translate(${x} 17)` }, parent);
  el('title', null, g).textContent = mine ? `${person.name} (you) — tap to change your name` : person.name;
  el('circle', { r: 12, fill: person.color, stroke: 'white', 'stroke-width': mine ? 2.5 : 1 }, g);
  const t = el('text', { y: 4, 'font-size': 11, 'font-weight': 'bold', fill: 'white', 'text-anchor': 'middle', 'pointer-events': 'none' }, g);
  t.textContent = (person.name || '?').trim().slice(0, 2).toUpperCase();
  if (mine) {
    ui(g, {
      tap() {
        const m = g.getScreenCTM();
        openEditor({
          x: m.e - 14, y: m.f - 44, size: 15, value: S.me.name, single: true, width: 170,
          done(v) {
            if (!v || !v.trim()) return;
            S.me.name = v.trim().slice(0, 24);
            store.set('name', S.me.name);
            if (net.open) net.ws.send(JSON.stringify({ t: 'name', name: S.me.name }));
            updateChips();
          },
        });
      },
    });
  }
}

export function updateChips() {
  if (!chips.room) return;
  const H = window.innerHeight, W = window.innerWidth;
  chips.dot.setAttribute('fill', !S.online ? '#fa5252' : S.stale ? '#fd7e14' : '#40c057');
  chips.roomText.textContent = !S.online ? `${room} — ${LOCAL ? 'opening…' : 'offline'}` : S.stale ? `${room} — restart the server` : room;
  let x = 30 + chips.roomText.getComputedTextLength() + 22;
  chips.people.textContent = '';
  if (S.online) {
    avatar(chips.people, x, S.me, true);
    for (const p of S.peers.values()) { x += 28; avatar(chips.people, x, p, false); }
    x += 20;
  } else x -= 10;
  chips.roomBg.setAttribute('width', x);
  chips.room.setAttribute('transform', `translate(10 ${H - 44})`);
  chips.zoom.setAttribute('transform', `translate(${W - 142} ${H - 44})`);
  chips.zoomText.textContent = Math.round(S.view.k * 100) + '%';
  updateFocusChip();
}

let focusChipText = null;
export function updateFocusChip() {
  if (!chips.focus) return;
  const n = Object.values(S.doc.objects).filter(inFocus).length;
  const text = (focus.missing ? 'The object in this tab was deleted' : focus.shape ? 'The shapes inside a combined shape' : focus.gid ? `This group only · ${n} objects` : 'This object only') + '  ·  show the whole drawing';
  if (text !== focusChipText) {
    focusChipText = chips.focusText.textContent = text;
    chips.focusBg.setAttribute('width', chips.focusText.getComputedTextLength() + 32);
  }
  const w = +chips.focusBg.getAttribute('width');
  chips.focus.setAttribute('transform', `translate(${Math.round((window.innerWidth - w) / 2)} ${window.innerHeight - 44})`);
}

let toastTimer = 0;
export function toast(text) {
  chips.toastText.textContent = text;
  const w = chips.toastText.getComputedTextLength() + 36;
  setAttrs(chips.toastBg, { x: -w / 2, width: w });
  // acima das paletas de baixo que passem pelo meio da tela
  let ty = window.innerHeight - 92;
  for (const s of S.ui.strips) {
    const b = s.back.getBoundingClientRect();
    if (b.top < ty + 17 && b.bottom > ty - 17 && b.left < (window.innerWidth + w) / 2 && b.right > (window.innerWidth - w) / 2) ty = Math.min(ty, b.top - 27);
  }
  chips.toast.setAttribute('transform', `translate(${window.innerWidth / 2} ${ty})`);
  chips.toast.setAttribute('opacity', 1);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => chips.toast.setAttribute('opacity', 0), 2600);
}

// abre o objeto (ou grupo) selecionado sozinho em outra aba do navegador
export function openIsolated() {
  const objs = selected();
  if (!objs.length) return toast('Select an object or a group to open in another tab');
  if (objs.length > 1 && !(objs[0].group && objs.every((o) => o.group === objs[0].group))) {
    return toast('Select a single object or a single group (for several, group them first: Ctrl+G)');
  }
  const url = pageUrl({ room, focus: objs[0].id });
  net.flush();
  if (!window.open(url, '_blank')) location.href = url; // o navegador barrou a aba nova: abre nesta
}
