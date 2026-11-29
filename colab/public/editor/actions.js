// actions.js — gestos no desenho: tocar, mover, esticar, girar e a moldura da seleção
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { refreshCursor, setCursor } from './cursor.js';
import { enterNodeEdit, hasPoints } from './bezier.js';
import { editTex, editText } from './textbox.js';
import { alignBox, alignTargets, clearGuides, drawGuides, snapN, snapPt, snapStep } from './snap.js';
import { aabb, boxCenter, corners, lineCurve, lineFrame, localBox, rotatePoint, scaleLine, unionBox } from '../shared.js';
import { clamp } from '../ui.js';
import { snapAngle } from './theme.js';
import { G, S, panels, r2, setView, toWorld } from './state.js';
import { isTexty } from './render.js';
import { beginTx, pick, transient } from './ops.js';
import { LINE_KEYS, framePad, geoKeys, normDeg, queueOverlay, scaleLocked, select, selected, withGroups } from './selection.js';
import { mapPatch, movePatch } from './commands.js';

// ------------------------------------------------------ ações no canvas
// Cada gesto vira um objeto { move(e), up(e), cancel() }.

export const objectAt = (target) => {
  const g = target?.closest?.('[data-id]');
  return g && G.layers.contains(g) ? g.getAttribute('data-id') : null;
};

export function panAction(e) {
  const v0 = S.view, x0 = e.clientX, y0 = e.clientY;
  setCursor('grabbing');
  const done = () => refreshCursor();
  return {
    move(ev) { setView({ k: v0.k, x: v0.x + ev.clientX - x0, y: v0.y + ev.clientY - y0 }); },
    up: done,
    cancel: done,
  };
}

let lastTap = { t: 0, id: null };

// o objeto debaixo do ponteiro, ignorando a moldura da seleção que estiver por cima
export function objectUnder(ev) {
  for (const t of document.elementsFromPoint(ev.clientX, ev.clientY)) {
    const id = objectAt(t);
    if (id) return id;
  }
  return null;
}

// toque sem arrastar: seleciona o que está embaixo (ignorando a moldura da seleção)
export function tapSelect(ev) {
  const id = objectUnder(ev);
  const now = performance.now();
  if (id && S.doc.objects[id]?.lock) { lastTap = { t: 0, id: null }; return select([id]); }
  if (id && lastTap.id === id && now - lastTap.t < 450 && isTexty(S.doc.objects[id])) {
    lastTap = { t: 0, id: null };
    return S.doc.objects[id].type === 'tex' ? editTex(S.doc.objects[id]) : editText(S.doc.objects[id]);
  }
  if (id && lastTap.id === id && now - lastTap.t < 450 && hasPoints(S.doc.objects[id])) {
    lastTap = { t: 0, id: null };
    return enterNodeEdit(id); // dois toques numa curva, polilinha ou traço de caneta: editar os pontos
  }
  lastTap = { t: now, id };
  if (ev.shiftKey && id) {
    const s = new Set(S.sel), mates = withGroups([id]);
    for (const m of mates) if (S.sel.has(id)) s.delete(m); else s.add(m);
    return select(s);
  }
  select(id ? [id] : []);
}

export function moveAction(e) {
  const tx = beginTx([...S.sel]);
  let moved = false;
  // com a grade ligada, quem gruda é o primeiro vértice: o começo da linha, ou o canto de cima
  // à esquerda da seleção
  const objs = selected();
  let ref = null;
  if (objs.length === 1 && objs[0].type === 'line') ref = { x: objs[0].x1, y: objs[0].y1 };
  else { let b = null; for (const o of objs) b = unionBox(b, aabb(o)); ref = b || { x: 0, y: 0 }; }
  // alinhar: a caixa de tudo o que se move (girado conta pela caixa envolvente)
  let box0 = null;
  for (const o of objs) box0 = unionBox(box0, aabb(o));
  const targets = box0 && alignTargets(new Set(tx.before.keys()), objs[0]?.layer);
  return {
    move(ev) {
      let dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      let fx = true, fy = true; // eixos livres (com Shift, só um)
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) { dy = 0; fy = false; } else { dx = 0; fx = false; } }
      dx /= S.view.k;
      dy /= S.view.k;
      const rx = dx, ry = dy;
      if (snapStep()) { if (dx) dx = snapN(ref.x + dx) - ref.x; if (dy) dy = snapN(ref.y + dy) - ref.y; }
      // perto de uma borda ou centro de outro objeto, o alinhamento vale mais que a grade
      if (targets) {
        const a = alignBox({ ...box0, x: box0.x + rx, y: box0.y + ry }, targets, fx, fy);
        if (a.sx) dx = rx + a.dx;
        if (a.sy) dy = ry + a.dy;
        drawGuides({ ...box0, x: box0.x + dx, y: box0.y + dy }, targets);
      }
      const ops = [];
      for (const [id, b] of tx.before) {
        const o = S.doc.objects[id];
        if (o) ops.push({ k: 'set', id, p: movePatch(o.type, b, dx, dy) });
      }
      transient(ops);
    },
    up(ev) { clearGuides(); if (moved) tx.commit(); else tapSelect(ev); },
    cancel() { clearGuides(); tx.revert(); },
  };
}

export function resizeAction(h, e) {
  const objs = selected();
  if (!objs.length) return null;
  const single = objs.length === 1;
  if (single && objs[0].type === 'line') return lineResizeAction(h, objs[0]);
  const snap = objs.map((o) => ({ ...pick(o, ['id', 'type', 'text', ...geoKeys(o)]), mj: o.mj }));
  const tx = beginTx(objs.map((o) => o.id), geoKeys);
  // Um objeto: a caixa dele, no ângulo dele. Vários: a moldura do conjunto (inclinada, se
  // for um grupo girado), descrita no referencial dela, em volta do mesmo centro.
  const F = single ? null : selFrame(objs);
  const rot = single ? objs[0].rot || 0 : F.rot;
  const b0 = single ? localBox(objs[0]) : { x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h };
  const c0 = boxCenter(b0);
  const x1 = b0.x, y1 = b0.y, x2 = b0.x + b0.w, y2 = b0.y + b0.h;
  const W = h.includes('w'), E = h.includes('e'), N = h.includes('n'), So = h.includes('s');
  // texto, fórmula e conjuntos com algo girado só esticam por igual (senão o girado entortaria)
  // (moldura inclinada de um conjunto também: esticar por igual é o mesmo em qualquer ângulo)
  // (e com o cadeado de escala fechado)
  const hasText = objs.some(isTexty) || scaleLocked(objs) || (!single && (rot || objs.some((o) => o.rot)));
  return {
    move(ev) {
      let p = rotatePoint(toWorld(ev.clientX, ev.clientY), c0, -rot); // ponteiro no referencial do objeto
      if (!rot) p = snapPt(p); // o lado que se puxa para numa linha da grade (objeto girado não tem como)
      const MIN = 2 / S.view.k;
      let nx1 = x1, ny1 = y1, nx2 = x2, ny2 = y2;
      if (W) nx1 = Math.min(p.x, x2 - MIN);
      if (E) nx2 = Math.max(p.x, x1 + MIN);
      if (N) ny1 = Math.min(p.y, y2 - MIN);
      if (So) ny2 = Math.max(p.y, y1 + MIN);
      if (b0.w === 0) { nx1 = x1; nx2 = x2; }
      if (b0.h === 0) { ny1 = y1; ny2 = y2; }
      if ((ev.shiftKey || hasText) && b0.w > 0 && b0.h > 0) {
        // mantém a proporção (sempre, quando há texto)
        const f = (W || E) && (N || So) ? Math.max((nx2 - nx1) / b0.w, (ny2 - ny1) / b0.h) : W || E ? (nx2 - nx1) / b0.w : (ny2 - ny1) / b0.h;
        const w = b0.w * f, hh = b0.h * f;
        if (W) nx1 = nx2 - w; else if (E) nx2 = nx1 + w; else { nx1 = c0.x - w / 2; nx2 = c0.x + w / 2; }
        if (N) ny1 = ny2 - hh; else if (So) ny2 = ny1 + hh; else { ny1 = c0.y - hh / 2; ny2 = c0.y + hh / 2; }
      }
      // a nova caixa no referencial girado; recentraliza para o canto oposto ficar parado
      const w = nx2 - nx1, hh = ny2 - ny1;
      const c = rotatePoint({ x: (nx1 + nx2) / 2, y: (ny1 + ny2) / 2 }, c0, rot);
      const b1 = { x: c.x - w / 2, y: c.y - hh / 2, w, h: hh };
      transient(snap.filter((o) => S.doc.objects[o.id]).map((o) => ({ k: 'set', id: o.id, p: mapPatch(o, b0, b1) })));
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

// Esticar uma linha/seta pela moldura dela. A moldura fica deitada ao longo da seta, então
// "largura" é o comprimento e "altura" é o corpo grosso e a curvatura. Como a moldura tem
// folga e a ponta não cresce na mesma medida, os fatores são procurados (bisseção) até a
// moldura nova ter o tamanho pedido; o lado oposto ao que se puxa fica parado.
function fitLine(base, pad, w1, h1, { uniform, useX, useY }) {
  const dim = (fx, fy, k) => lineFrame({ ...base, ...scaleLine(base, fx, fy) }, pad)[k];
  const find = (g, target) => {
    let lo = Math.log(0.02), hi = Math.log(50);
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (g(Math.exp(m)) < target) lo = m; else hi = m; }
    return Math.exp((lo + hi) / 2);
  };
  if (uniform) {
    const f = useX ? find((v) => dim(v, v, 'w'), w1) : useY ? find((v) => dim(v, v, 'h'), h1) : 1;
    return [f, f];
  }
  let fx = 1, fy = 1;
  for (let i = 0; i < 3; i++) {
    if (useX) fx = find((v) => dim(v, fy, 'w'), w1);
    if (useY) fy = find((v) => dim(fx, v, 'h'), h1);
  }
  return [fx, fy];
}

function lineResizeAction(h, o) {
  const id = o.id, base = { ...o }, pad = framePad();
  const F0 = lineFrame(base, pad), rot = F0.rot, c0 = F0.c;
  const x1 = c0.x - F0.w / 2, y1 = c0.y - F0.h / 2, x2 = c0.x + F0.w / 2, y2 = c0.y + F0.h / 2;
  const W = h.includes('w'), E = h.includes('e'), N = h.includes('n'), So = h.includes('s');
  const canX = Math.hypot(base.x2 - base.x1, base.y2 - base.y1) > 1e-6, canY = base.thick > 0 || !!base.bend;
  const tx = beginTx([id], () => LINE_KEYS);
  return {
    move(ev) {
      if (!S.doc.objects[id]) return;
      const p = rotatePoint(toWorld(ev.clientX, ev.clientY), c0, -rot); // ponteiro no referencial da seta
      const MIN = 2 * pad + 2 / S.view.k;
      const w1 = W ? Math.max(x2 - p.x, MIN) : E ? Math.max(p.x - x1, MIN) : F0.w;
      const h1 = N ? Math.max(y2 - p.y, MIN) : So ? Math.max(p.y - y1, MIN) : F0.h;
      const [fx, fy] = fitLine(base, pad, w1, h1, { uniform: ev.shiftKey || !!base.slock, useX: canX && (W || E), useY: canY && (N || So) });
      const sc = scaleLine(base, fx, fy), F1 = lineFrame({ ...base, ...sc }, pad);
      // o lado oposto ao que se puxa fica parado; no eixo em que nada se puxa, a corda não sai do lugar
      const l1 = rotatePoint(F1.c, c0, -rot);
      const c1 = rotatePoint({
        x: W ? x2 - F1.w / 2 : E ? x1 + F1.w / 2 : l1.x,
        y: N ? y2 - F1.h / 2 : So ? y1 + F1.h / 2 : l1.y,
      }, c0, rot);
      const dx = c1.x - F1.c.x, dy = c1.y - F1.c.y;
      const patch = { x1: r2(sc.x1 + dx), y1: r2(sc.y1 + dy), x2: r2(sc.x2 + dx), y2: r2(sc.y2 + dy) };
      if ('bend' in sc) patch.bend = Math.round(sc.bend * 1000) / 1000;
      if ('thick' in sc) patch.thick = r2(sc.thick);
      transient([{ k: 'set', id, p: patch }]);
    },
    up() {
      tx.commit();
      const cur = S.doc.objects[id];
      if (!cur) return;
      // o painel Info acompanha (largura do corpo, curvatura)
      S.arrow.bend = cur.bend || 0;
      if (cur.thick > 0) S.arrow.tw = cur.thick;
      panels.info?.refresh();
    },
    cancel() { tx.revert(); },
  };
}

// ---- moldura de vários objetos / de um grupo

// Ângulo da moldura: o `grot` do grupo, quando a seleção é um grupo só; senão, reta.
export function selRot(objs) {
  const g = objs[0].group;
  if (!g || !objs.every((o) => o.group === g)) return 0;
  const m = objs.find((o) => Object.hasOwn(o, 'grot'));
  return m ? m.grot : 0;
}

// pontos que contornam o objeto (para a caixa da seleção em qualquer ângulo)
function outline(o) {
  if (o.type !== 'line') return corners(o);
  if (!o.bend) return [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }];
  const cv = lineCurve(o), pts = [];
  for (let i = 0; i <= 32; i++) pts.push(cv.at((cv.len * i) / 32));
  return pts;
}

// a caixa que envolve todos, no referencial girado da moldura: { c, w, h, rot }
export function selFrame(objs, rot = selRot(objs)) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const O = { x: 0, y: 0 };
  for (const o of objs) {
    for (const p of outline(o)) {
      const q = rotatePoint(p, O, -rot);
      if (q.x < x1) x1 = q.x; if (q.x > x2) x2 = q.x; if (q.y < y1) y1 = q.y; if (q.y > y2) y2 = q.y;
    }
  }
  return { c: rotatePoint({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, O, rot), w: x2 - x1, h: y2 - y1, rot };
}


// Girar vários objetos / um grupo, como se gira um retângulo: cada membro gira em torno do
// centro da moldura (o centro dele vai para o lugar novo e o ângulo soma ao `rot` dele;
// linha/seta gira as duas pontas). Num grupo, o ângulo da moldura fica guardado em `grot`.
function groupRotateAction(e, objs) {
  const F0 = selFrame(objs), c = F0.c;
  const isGroup = !!objs[0].group && objs.every((o) => o.group === objs[0].group);
  const snap = objs.map((o) => ({ ...o }));
  const tx = beginTx(objs.map((o) => o.id), (o) => (isGroup ? [...geoKeys(o), 'grot'] : geoKeys(o)));
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  const done = () => { S.ui.liveFrame = null; queueOverlay(); };
  return {
    move(ev) {
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F0.rot + d) / 15) * 15 - F0.rot;
      const grot = Math.round(normDeg(F0.rot + d) * 100) / 100;
      const ops = [];
      for (const o of snap) {
        if (!S.doc.objects[o.id]) continue;
        let p;
        if (o.type === 'line') {
          const a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
          p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) };
        } else {
          const oc = boxCenter(localBox(o)), nc = rotatePoint(oc, c, d);
          p = { x: r2(o.x + nc.x - oc.x), y: r2(o.y + nc.y - oc.y), rot: Math.round(normDeg((o.rot || 0) + d) * 100) / 100 };
        }
        if (isGroup) p.grot = grot;
        ops.push({ k: 'set', id: o.id, p });
      }
      S.ui.liveFrame = { ...F0, rot: F0.rot + d };
      transient(ops);
    },
    up() { tx.commit(); done(); },
    cancel() { tx.revert(); done(); },
  };
}

// girar uma linha/seta: as duas pontas giram em torno do centro da moldura
function lineRotateAction(e, o) {
  const id = o.id, a = { x: o.x1, y: o.y1 }, b = { x: o.x2, y: o.y2 }, F = lineFrame(o), c = F.c;
  const tx = beginTx([id]);
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  return {
    move(ev) {
      if (!S.doc.objects[id]) return;
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F.rot + d) / 15) * 15 - F.rot;
      const p = rotatePoint(a, c, d), q = rotatePoint(b, c, d);
      transient([{ k: 'set', id, p: { x1: r2(p.x), y1: r2(p.y), x2: r2(q.x), y2: r2(q.y) } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

export function rotateAction(e) {
  const objs = selected();
  if (objs.length > 1) return groupRotateAction(e, objs);
  const o = objs[0];
  if (!o) return null;
  if (o.type === 'line') return lineRotateAction(e, o);
  const tx = beginTx([o.id]);
  const c = boxCenter(localBox(o)), rot0 = o.rot || 0;
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  return {
    move(ev) {
      let r = rot0 + ang(ev) - a0;
      if (ev.shiftKey) r = Math.round(r / 15) * 15;
      r = ((((r + 180) % 360) + 360) % 360) - 180;
      if (S.doc.objects[o.id]) transient([{ k: 'set', id: o.id, p: { rot: Math.round(r * 10) / 10 } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}

// puxar o meio de uma linha/seta: ela vira um arco que passa pelo ponteiro
export function bendAction() {
  const o = selected()[0];
  if (!o) return null;
  const tx = beginTx([o.id], () => ['bend']);
  return {
    move(ev) {
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      const p = toWorld(ev.clientX, ev.clientY), c = Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) || 1;
      const nx = -(cur.y2 - cur.y1) / c, ny = (cur.x2 - cur.x1) / c;
      let bend = ((p.x - (cur.x1 + cur.x2) / 2) * nx + (p.y - (cur.y1 + cur.y2) / 2) * ny) / c;
      if (Math.abs(bend) < 0.04) bend = 0; // perto da reta, gruda na reta
      transient([{ k: 'set', id: o.id, p: { bend: clamp(Math.round(bend * 1000) / 1000, -4, 4) } }]);
    },
    up() { tx.commit(); S.arrow.bend = S.doc.objects[o.id]?.bend || 0; panels.info?.refresh(); },
    cancel() { tx.revert(); },
  };
}

export function endpointAction(which) {
  const o = selected()[0];
  if (!o) return null;
  const tx = beginTx([o.id]);
  const c = which === 'p1' ? 'c1' : 'c2';
  return {
    move(ev) {
      const cur = S.doc.objects[o.id];
      if (!cur) return;
      let p = toWorld(ev.clientX, ev.clientY);
      const other = which === 'p1' ? { x: cur.x2, y: cur.y2 } : { x: cur.x1, y: cur.y1 };
      p = ev.shiftKey ? snapAngle(other, p) : snapPt(p);
      // ponta ligada: continua ligada ao mesmo objeto, com a distância nova (relinkMoved)
      transient([{ k: 'set', id: o.id, p: which === 'p1' ? { x1: r2(p.x), y1: r2(p.y) } : { x2: r2(p.x), y2: r2(p.y) } }]);
    },
    up() { tx.commit(); },
    cancel() { tx.revert(); },
  };
}
