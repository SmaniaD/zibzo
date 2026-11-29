// pointers.js — ponteiros: mouse, dedo e caneta no desenho (tocar, arrastar, pinçar)
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { finishStyleMove, pickStyleAction } from './style-buttons.js';
import { pickObjectAction } from './object-buttons.js';
import { pickLockAction } from './lock-help.js';
import { selectAction, textAction } from './connectors-ui.js';
import { eraserAction, penAction, setEraseHover, updateEraseHover } from './pen.js';
import { bezierAction, drawBezier } from './bezier.js';
import { shapeAction } from './theme.js';
import { closeEditor } from './textbox.js';
import { clamp, findUI } from '../ui.js';
import { closePopup } from './palettes.js';
import { toast } from './chips.js';
import { refreshCursor } from './cursor.js';
import { keepAllAway } from './keep-away.js';
import { S, actionButtons, setView, svg, toWorld, zoomAt } from './state.js';
import { net } from './net.js';
import { placePdfHandle } from './selection.js';
import { panAction } from './actions.js';

// --------------------------------------------------------------- ponteiros
// Caneta e mouse desenham. Dois dedos fazem zoom e movem a tela. Depois que uma
// caneta aparece, um dedo sozinho também só move a tela (não risca sem querer).

const pointers = new Map(); // toques no canvas
// (S.ui.action, S.ui.actionPointer, S.ui.actionType: ver o estado, lá em cima)
// (S.ui.pinch, S.ui.uiDrag, S.ui.spaceDown: ver o estado, lá em cima)

export function cancelAction() {
  if (S.ui.action) S.ui.action.cancel();
  S.ui.action = null;
  S.ui.actionPointer = null;
}

function startAction(e) {
  let tool = S.tool;
  if (e.button === 1 || S.ui.spaceDown) tool = 'pan';
  else if (e.pointerType === 'touch' && !S.fingerDraws) tool = 'pan';
  else if (e.pointerType === 'pen' && (e.button === 5 || e.buttons & 32)) tool = 'eraser'; // borracha da caneta
  else if (e.button !== 0) return null;
  if (S.ui.pickingStyle && tool !== 'pan' || S.ui.pickingStyle && e.pointerType === 'touch') return pickStyleAction(e);
  if (S.ui.pickingObject && tool !== 'pan' || S.ui.pickingObject && e.pointerType === 'touch') return pickObjectAction(e);
  if (S.ui.pickingLock && tool !== 'pan' || S.ui.pickingLock && e.pointerType === 'touch') return pickLockAction(e);
  const pt = toWorld(e.clientX, e.clientY);
  switch (tool) {
    case 'pan': return panAction(e);
    case 'select': return selectAction(e);
    case 'pen': return penAction(e, pt);
    case 'eraser': return eraserAction(e);
    case 'text':
    case 'tex': return textAction(tool);
    case 'polyline':
    case 'bezier': return bezierAction(e);
    default: return shapeAction(tool, e, pt);
  }
}

function startPinch() {
  const [a, b] = [...pointers.values()].filter((p) => p.type === 'touch');
  S.ui.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, view: S.view };
}

const HOLD_MS = 450; // dedo parado esse tempo = "segurar"

// Salto impossível do ponteiro: com o app em tela cheia no macOS, perto do alto da tela, chega às
// vezes um "pointermove" falso centenas de pixels longe, e logo depois o ponteiro volta. Esse
// salto transformava o toque numa aleta em arrasto (a aleta não abria) e fazia a paleta pular.
// Um salto grande só vale quando o movimento seguinte confirma que o ponteiro está mesmo lá.
const JUMP = 200;
const lastPos = new Map(); // ponteiro apertado → { x, y, odd: salto ainda não confirmado }
function bogusMove(e) {
  const q = lastPos.get(e.pointerId);
  if (!q) return false;
  const x = e.clientX, y = e.clientY;
  if (q.odd) {
    const ok = Math.hypot(x - q.odd.x, y - q.odd.y) < JUMP; // o ponteiro continuou lá: o salto era de verdade
    q.odd = null;
    if (!ok && Math.hypot(x - q.x, y - q.y) > JUMP) { q.odd = { x, y }; return true; }
  } else if (Math.hypot(x - q.x, y - q.y) > JUMP) { q.odd = { x, y }; return true; }
  q.x = x;
  q.y = y;
  return false;
}

function pointerEnd(e, cancelled) {
  if (S.ui.uiDrag && e.pointerId === S.ui.uiDrag.id) {
    const d = S.ui.uiDrag;
    S.ui.uiDrag = null;
    clearTimeout(d.timer);
    if (cancelled || d.held) d.h.cancel?.();
    else {
      d.h.up?.(e, d.moved);
      if (!d.moved) d.h.tap?.(e);
    }
    return;
  }
  pointers.delete(e.pointerId);
  if (S.ui.action && e.pointerId === S.ui.actionPointer) {
    const a = S.ui.action;
    S.ui.action = null;
    S.ui.actionPointer = null;
    S.ui.actionType = null;
    if (cancelled) a.cancel(); else a.up(e);
    placePdfHandle(); // a alça "PDF" some durante o gesto
  }
  if (S.ui.pinch && ![...pointers.values()].some((p) => p.type === 'touch')) S.ui.pinch = null;
  updateEraseHover(cancelled ? null : e); // o que ficou debaixo da borracha depois de apagar
  refreshCursor(e);
}

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initPointers() {
  svg.addEventListener('pointerdown', (e) => {
    if (S.ui.editing) closeEditor(true);
    if (S.ui.popup && !S.ui.popup.contains(e.target)) {
      // toque fora do menu só fecha o menu (não risca o desenho)
      e.preventDefault();
      closePopup();
      return;
    }
    if (S.ui.styleMove) { e.preventDefault(); finishStyleMove(e); return; }
    const h = findUI(e.target);
    if (h) {
      e.preventDefault();
      if (S.ui.uiDrag) {
        // um gesto anterior que nunca terminou (o "soltar" se perdeu: outra janela, menu do sistema,
        // tela cheia...) deixaria todas as paletas e aletas surdas. O mesmo ponteiro descendo de novo,
        // ou um primeiro dedo novo, prova que aquele gesto acabou: ele é cancelado e este segue.
        if (e.pointerId !== S.ui.uiDrag.id && !e.isPrimary) return; // segundo dedo enquanto o primeiro arrasta
        clearTimeout(S.ui.uiDrag.timer);
        const old = S.ui.uiDrag;
        S.ui.uiDrag = null;
        old.h.cancel?.();
      }
      const d = (S.ui.uiDrag = { id: e.pointerId, h, x: e.clientX, y: e.clientY, moved: false, held: false, ev: e });
      if (h.hold) {
        d.timer = setTimeout(() => {
          if (S.ui.uiDrag !== d || d.moved) return;
          d.held = true; // o resto deste gesto não conta mais como toque nem como arrasto
          // ...a não ser que o segurar comece um arrasto (aleta que volta a ser paleta)
          if (h.hold(d.ev) === 'drag') { d.held = false; d.moved = true; }
        }, HOLD_MS);
      }
      try { svg.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
      h.down?.(e);
      return;
    }
    e.preventDefault();
    try { svg.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (e.pointerType === 'pen' && S.fingerDraws) {
      S.fingerDraws = false;
      actionButtons.finger?.setActive(false);
      toast('Pen detected: the finger now pans and the pen draws');
    }
    const touches = [...pointers.values()].filter((p) => p.type === 'touch').length;
    if (e.pointerType === 'touch' && touches === 2 && S.ui.actionType !== 'pen') {
      cancelAction(); // o primeiro dedo tinha começado algo: desfaz e vira zoom
      startPinch();
      return;
    }
    if (S.ui.pinch || S.ui.action) return; // palma da mão apoiada enquanto a caneta desenha: ignora
    setEraseHover(new Set());
    S.ui.action = startAction(e);
    if (S.ui.action) { S.ui.actionPointer = e.pointerId; S.ui.actionType = e.pointerType; }
  });
  window.addEventListener('pointerdown', (e) => lastPos.set(e.pointerId, { x: e.clientX, y: e.clientY, odd: null }), true);
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => {
    const q = lastPos.get(e.pointerId);
    // soltou lá onde o salto tinha levado: o salto era de verdade (movimento muito rápido) e entra antes do soltar
    if (q?.odd && t === 'pointerup' && Math.hypot(e.clientX - q.odd.x, e.clientY - q.odd.y) < JUMP) {
      svg.dispatchEvent(new PointerEvent('pointermove', { pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, clientX: q.odd.x, clientY: q.odd.y, buttons: 1, pressure: e.pressure || 0.5, tiltX: e.tiltX, tiltY: e.tiltY }));
    }
    lastPos.delete(e.pointerId);
  }, true);

  svg.addEventListener('pointermove', (e) => {
    if (bogusMove(e)) return;
    if (S.ui.uiDrag && e.pointerId === S.ui.uiDrag.id) {
      const dx = e.clientX - S.ui.uiDrag.x, dy = e.clientY - S.ui.uiDrag.y;
      S.ui.uiDrag.ev = e;
      if (S.ui.uiDrag.held) return;
      if (!S.ui.uiDrag.moved && Math.hypot(dx, dy) > 8) { S.ui.uiDrag.moved = true; clearTimeout(S.ui.uiDrag.timer); }
      S.ui.uiDrag.h.move?.(e, dx, dy, S.ui.uiDrag.moved);
      return;
    }
    const p = pointers.get(e.pointerId);
    if (p) { p.x = e.clientX; p.y = e.clientY; }
    if (S.ui.pinch) {
      const t = [...pointers.values()].filter((q) => q.type === 'touch');
      if (t.length < 2) return;
      const [a, b] = t;
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const v0 = S.ui.pinch.view, k = clamp((v0.k * d) / S.ui.pinch.d, 0.05, 40);
      // o ponto do desenho que estava entre os dedos continua entre os dedos
      const wx = (S.ui.pinch.cx - v0.x) / v0.k, wy = (S.ui.pinch.cy - v0.y) / v0.k;
      setView({ k, x: cx - wx * k, y: cy - wy * k });
      return;
    }
    if (e.pointerType !== 'touch' || S.ui.action) net.cursor(toWorld(e.clientX, e.clientY));
    if (S.ui.bez && !S.ui.action && e.pointerType !== 'touch') { S.ui.bez.hover = toWorld(e.clientX, e.clientY); drawBezier(); } // elástico até o ponteiro
    if (S.ui.action && e.pointerId === S.ui.actionPointer) {
      S.ui.action.move(e);
      keepAllAway({ x: e.clientX, y: e.clientY }); // Info, Shapes e Result saem do caminho do arrasto (objeto, ponto, alça, desenho)
    } else if (!S.ui.uiDrag) updateEraseHover(e);
    refreshCursor(e);
  });
  svg.addEventListener('pointerleave', () => setEraseHover(new Set()));
  svg.addEventListener('pointerup', (e) => pointerEnd(e, false));
  svg.addEventListener('pointercancel', (e) => pointerEnd(e, true));
  // o "soltar" que caiu fora do svg (a captura do ponteiro se perdeu): termina o gesto do mesmo jeito
  for (const [t, c] of [['pointerup', false], ['pointercancel', true]]) window.addEventListener(t, (e) => { if (!svg.contains(e.target) && (S.ui.uiDrag?.id === e.pointerId || S.ui.actionPointer === e.pointerId || pointers.has(e.pointerId))) pointerEnd(e, c); });
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault());

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) return zoomAt(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY, -60, 60) * 0.01));
    const unit = e.deltaMode === 1 ? 16 : 1;
    let dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    setView({ k: S.view.k, x: S.view.x - dx, y: S.view.y - dy });
  }, { passive: false });
}
