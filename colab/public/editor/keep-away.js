// keep-away.js — Info, Shapes e Result não ficam por cima do que está selecionado
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { aabb, unionBox } from '../shared.js';
import { clamp } from '../ui.js';
import { S, panels, toScreen } from './state.js';
import { selected } from './selection.js';

// ---- Info, Shapes e Result não ficam por cima do que está selecionado
// Flutuando, o painel vai para o lugar livre mais perto de onde a pessoa o deixou (P.user); esse
// desvio não é guardado e some quando a seleção acaba (ou o Info fecha). Na aleta, a gaveta
// escorrega ao longo da borda.

const awayPanels = () => [panels.info, panels.shapes, panels.result].filter(Boolean);
export function keepAllAway(drag = null) { for (const P of awayPanels()) keepAway(P, drag); }
// liga um painel a esse comportamento: o lugar guardado é sempre o da pessoa, não o do desvio
export function awayHooks(P) {
  const persist = P.persist.bind(P), reset = P.reset.bind(P), moved = P.onMoved;
  P.persist = () => {
    if (!P.user || P.dock) return persist();
    const { x, y } = P;
    Object.assign(P, P.user);
    persist();
    Object.assign(P, { x, y });
  };
  P.onMoved = () => { if (P.user) { P.user = null; P.save(); } moved?.(); }; // arrastou: o lugar novo é dele
  P.reset = () => { P.user = null; P.slide = null; reset(); };
  P.onDrawer = () => keepAway(P);
}
function selScreenBox() {
  const objs = selected();
  if (!objs.length) return null;
  let b = null;
  for (const o of objs) b = unionBox(b, aabb(o));
  const p = toScreen(b), pad = 34; // moldura, alças e o cadeado
  return { x: p.x - pad, y: p.y - pad, w: b.w * S.view.k + 2 * pad, h: b.h * S.view.k + 2 * pad };
}
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
// onde estão as outras paletas e painéis (para não trocar um tapa-vista por outro)
function otherRects(P) {
  const out = [];
  for (const m of [...S.ui.strips, ...Object.values(panels)]) {
    if (m === P || !m?.g || m.g.style.display === 'none' || m.shown === false) continue;
    const r = m.g.getBoundingClientRect();
    if (r.width && r.height) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }
  return out;
}
// drag = {x, y}: o ponteiro de um arrasto em andamento (objeto, ponto, alça...). Aí o painel também
// foge do ponteiro, e só se mexe se estiver no caminho (não volta para o lugar dele no meio do gesto).
const DRAG_R = 70; // raio em volta do ponteiro que o painel deixa livre durante o arrasto
function keepAway(P, drag = null) {
  if (!P?.shown) return;
  let box = selScreenBox();
  if (drag) {
    const pb = { x: drag.x - DRAG_R, y: drag.y - DRAG_R, w: 2 * DRAG_R, h: 2 * DRAG_R };
    if (box && Math.hypot(box.w, box.h) < 2.5 * Math.max(window.innerWidth, window.innerHeight)) {
      const x = Math.min(box.x, pb.x), y = Math.min(box.y, pb.y);
      box = { x, y, w: Math.max(box.x + box.w, pb.x + pb.w) - x, h: Math.max(box.y + box.h, pb.y + pb.h) - y };
    } else box = pb;
  }
  if (!box) { if (!drag) panelBack(P); return; } // nada selecionado: volta para o lugar dele
  // no arrasto ele pula com folga, para não ficar sendo empurrado a cada passo do ponteiro
  const W = window.innerWidth, H = window.innerHeight, gap = drag ? 60 : 10;
  const others = otherRects(P);
  // no arrasto, o lugar novo fica com folga em volta (hit continua sendo o que conta como "no caminho")
  const hit = box;
  if (drag) box = { x: box.x - gap, y: box.y - gap, w: box.w + 2 * gap, h: box.h + 2 * gap };
  const cost = (r, x0, y0) => overlap(r, box) * 100 + others.reduce((n, o) => n + overlap(r, o), 0) * 4 + Math.hypot(r.x - x0, r.y - y0);
  if (P.dock) {
    const d = P.dock;
    if (!d.o) return;
    const [fw, fh] = P.fullSize(), along = d.s === 'l' || d.s === 'r';
    const len = along ? fh : fw, max = Math.max(0, (along ? H : W) - len);
    const lo = along ? box.y : box.x, hi = lo + (along ? box.h : box.w);
    const rect = (q) => along ? { x: d.s === 'l' ? 0 : W - fw, y: q, w: fw, h: fh } : { x: q, y: d.s === 't' ? 0 : H - fh, w: fw, h: fh };
    const p0 = clamp(drag ? P.slide ?? d.p : d.p, 0, max);
    if (drag && !overlap(rect(p0), hit)) return; // não está no caminho: fica onde está
    let best = p0, bc = Infinity;
    for (const q of [p0, lo - len - gap, hi + gap, 0, max].map((v) => clamp(v, 0, max))) {
      const r = rect(q), c = along ? cost(r, r.x, p0) : cost(r, p0, r.y);
      if (c < bc) { bc = c; best = q; }
    }
    if (overlap(rect(best), box) < overlap(rect(p0), box)) P.slide = best;
    else if (!drag) P.slide = null;
    P.place();
    return;
  }
  const u = P.user || { x: P.x, y: P.y };
  const w = P.width, h = P.t > 0.5 ? P.height + 32 : 25;
  const fit = (x, y) => ({ x: clamp(x, 0, Math.max(0, W - w)), y: clamp(y, 0, Math.max(0, H - h)), w, h });
  if (drag && !overlap(fit(P.x, P.y), hit)) return; // não está no caminho: fica onde está
  const ref = drag ? { x: P.x, y: P.y } : u; // no arrasto, o menor pulo a partir de onde ele está
  const cands = [
    fit(ref.x, ref.y),
    fit(box.x - w - gap, ref.y), fit(box.x + box.w + gap, ref.y), fit(ref.x, box.y - h - gap), fit(ref.x, box.y + box.h + gap),
    fit(box.x - w - gap, box.y), fit(box.x + box.w + gap, box.y),
    fit(8, 8), fit(W - w - 8, 8), fit(8, H - h - 8), fit(W - w - 8, H - h - 8),
  ];
  // e uma grade pela tela toda, para achar o vão livre entre a seleção e as outras paletas
  for (let y = 8; y < H - h; y += 32) for (let x = 8; x < W - w; x += 32) cands.push(fit(x, y));
  let best = cands[0];
  if (overlap(best, box) > 0) {
    let bc = Infinity;
    for (const r of cands) { const c = cost(r, ref.x, ref.y); if (c < bc) { bc = c; best = r; } }
    if (overlap(best, box) >= overlap(cands[0], box)) best = cands[0]; // não tem lugar melhor: fica
  }
  if (best === cands[0]) { if (!drag) panelBack(P); return; }
  P.user = u;
  P.x = best.x;
  P.y = best.y;
  P.place();
}
// o painel volta para onde a pessoa o deixou
export function panelBack(P) {
  if (!P) return;
  P.slide = null;
  if (P.dock) { P.place(); return; }
  if (!P.user) return;
  P.x = P.user.x;
  P.y = P.user.y;
  P.user = null;
  P.clampToView();
}
