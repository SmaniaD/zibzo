// surface-ui.js — the surface lenses on the screen (Noise, Dew, Pores; see surface.js): put on from the Lens menu,
// over one object, a group or a whole selection (each member gets the same field, so the bumps, drops and pores
// continue from one object to the next), and set in the Info panel: Strength, Grain, Shuffle, Remove.
import { slider } from '../ui.js';
import { WARPABLE, isMask, localBox, unionBox } from '../shared.js';
import { SURFACES, hasSurface, newSurface } from '../surface.js';
import { S } from './state.js';
import { beginTx, exec, transient } from './ops.js';
import { selected } from './selection.js';
import { baseGroup, selUnit } from './groups.js';
import { toast } from './chips.js';
import { label } from './object-buttons.js';
import { showInfo } from './shape-options.js';

const NAMES = { noise: 'Noise', dew: 'Dew', pores: 'Pores' };
const can = (o) => !!o && WARPABLE.has(o.type) && o.type !== 'image' && !o.lock;
const targets = () => selected().filter(can);

// puts a surface lens on the selected objects (replacing the one they have)
export function applySurface(kind) {
  // like a group's lens, a surface never reaches that group's own mask (the mask cuts after it, as drawn); masks
  // of groups inside the selection get it with everything else, and so does a mask selected alone (Edit mask)
  const all = selected(), level = all.length > 1 ? selUnit(all) || baseGroup() : null;
  const T = targets().filter((o) => !(all.length > 1 && isMask(o) && o.group === level));
  if (!T.length) return toast('Surface: select a shape, line, curve, text or a group first');
  let u = null;
  for (const o of T) u = unionBox(u, localBox(o));
  const seed = 1 + Math.floor(Math.random() * 99999), base = newSurface(kind, u, u.x, u.y, seed);
  exec(T.map((o) => { const b = localBox(o); return { k: 'set', id: o.id, p: { sf: [base[0], base[1], base[2], seed, Math.round(b.x - u.x), Math.round(b.y - u.y)] } }; }));
  showInfo(); // its settings show in Info right away
}
export const removeSurface = () => {
  const T = targets().filter(hasSurface);
  if (T.length) { exec(T.map((o) => ({ k: 'set', id: o.id, p: { sf: [] } }))); showInfo(); }
};
export const hasSurfaceSel = () => targets().some(hasSurface);

// strength and grain of all the selected objects' surface lenses (the field offsets stay)
let tx = null;
function setPart(i, v, phase = 'set') {
  const T = targets().filter(hasSurface);
  const ops = T.map((o) => { const sf = o.sf.slice(); sf[i] = v; return { k: 'set', id: o.id, p: { sf } }; });
  if (!ops.length) return;
  if (phase === 'set') return exec(ops);
  if (!tx) tx = beginTx(T.map((o) => o.id), () => ['sf']);
  transient(ops);
  if (phase === 'end') { tx.commit(); tx = null; }
}
const endDrag = () => { if (tx) { tx.commit(); tx = null; } };

// The Info panel's Surface section: which lens, its Strength and Grain, Shuffle and Remove. Returns its height.
// (textButtonFn: info-panel.js's textButton, passed in so this file doesn't import info-panel.js back)
export function surfaceSection(body, width, objs, textButtonFn) {
  const L = objs.filter(hasSurface);
  if (!L.length) return 0;
  const sf = L[0].sf, pad = 8, inner = width - 2 * pad, kind = SURFACES[sf[0]];
  let y = 16;
  const bar = (text, t0, set) => {
    const t = label(body, pad, y, text());
    const sl = slider({ w: inner, set: (v, phase) => { if (v === null) return endDrag(); set(v, phase); t.textContent = text(); } });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render(t0);
    body.appendChild(sl.g);
    y += 54;
  };
  const cur = () => targets().find(hasSurface)?.sf || sf;
  bar(() => `${NAMES[kind]}: strength ${Math.round(cur()[1] * 100)}%`, sf[1], (v, ph) => setPart(1, Math.max(0.02, Math.round(v * 100) / 100), ph));
  // grain: 2 to 400 px on a log scale
  bar(() => `Grain ${cur()[2]} px`, Math.log(sf[2] / 2) / Math.log(200), (v, ph) => setPart(2, Math.round(2 * 200 ** v), ph));
  const half = (inner - 6) / 2;
  textButtonFn(body, pad, y - 6, half, '🎲 Shuffle', () => setPart(3, 1 + Math.floor(Math.random() * 99999)), 'Another random layout of the same surface');
  textButtonFn(body, pad + half + 6, y - 6, half, '✕ Remove', removeSurface, `Take the ${NAMES[kind].toLowerCase()} lens off`);
  return y + 32;
}
