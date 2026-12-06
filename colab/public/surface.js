// surface.js — surface lenses: Noise, Dew and Pores. Like the deformation lens (warp.js) they change how an object
// is drawn, not the object: everything inside it (outline, fill, pattern, texture, text) goes through them.
//   Noise: a random wobble of every point (strength, grain), as in a hand-made or rough surface.
//   Dew:   drops of water on the surface: each one a small magnifying lens, with a shadow and a highlight.
//   Pores: small irregular hollows: a dark pit, its lit far wall and a light rim.
//
// The lens is the object's `sf` property: [kind, strength, grain, seed, ox, oy]
//   kind: 0 noise, 1 dew, 2 pores; strength 0..1; grain: the size of the bumps, drops or pores (px); seed: another layout;
//   ox, oy: where the object's box corner lies in the lens's own field (so that a lens put on a group or on the whole
//   drawing continues from one object to the next: every member gets the same field, offset by its place).
// [] = no surface lens. This file is pure (no import of shared.js): the caller gives the box and the outline.

import { fbm, hash2, setTextureDetail, textureDetail } from './textures.js';

export const SURFACES = ['noise', 'dew', 'pores'];
export const isSurface = (v) => Array.isArray(v) && (v.length === 0 || (
  v.length === 6 && Number.isInteger(v[0]) && v[0] >= 0 && v[0] < SURFACES.length && v.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  v[1] >= 0 && v[1] <= 1 && v[2] >= 2 && v[2] <= 2000 && Number.isInteger(v[3]) && v[3] >= 0 && v[3] < 1e6 && Math.abs(v[4]) <= 1e7 && Math.abs(v[5]) <= 1e7));
export const hasSurface = (o) => Array.isArray(o.sf) && o.sf.length === 6 && o.sf[1] > 0;
export const surfaceKind = (o) => (hasSurface(o) ? SURFACES[o.sf[0]] : '');
export { setTextureDetail, textureDetail };

// how finely the outlines are cut (pieces across the box) so the bumps show: about four per grain, within limits
// (file sizes stay bounded; the light pre-deploy detail cuts much less)
export function surfaceFine(sf, b) {
  const per = (4 * Math.max(b.w, b.h)) / sf[2];
  return Math.max(12, Math.min(textureDetail() === 'lite' ? 48 : 240, per));
}

// The drops (dew) or pores over the box: [{ x, y, r, k }] in the object's space, each wholly inside the shape
// (inside(x, y): is a point in it; null = the box). One per cell of a grid at most, kept away from the cell's
// edges, so two never overlap.
function spots(sf, b, inside) {
  const [, s, g, seed, ox, oy] = sf, C = g * 2.2, out = [];
  const i0 = Math.floor(ox / C) - 1, j0 = Math.floor(oy / C) - 1, i1 = Math.ceil((ox + b.w) / C) + 1, j1 = Math.ceil((oy + b.h) / C) + 1;
  const max = textureDetail() === 'lite' ? 150 : 1500;
  for (let j = j0; j <= j1 && out.length < max; j++) for (let i = i0; i <= i1 && out.length < max; i++) {
    if (hash2(i, j, seed + 11) > Math.min(1, s * 1.4)) continue;
    const r = C * (0.14 + 0.3 * hash2(i, j, seed + 12));
    const fx = i * C + r + (C - 2 * r) * hash2(i, j, seed + 13), fy = j * C + r + (C - 2 * r) * hash2(i, j, seed + 14);
    const x = b.x + fx - ox, y = b.y + fy - oy;
    if (x - r < b.x || y - r < b.y || x + r > b.x + b.w || y + r > b.y + b.h) continue;
    if (inside) {
      let ok = inside(x, y);
      for (let k = 0; ok && k < 8; k++) ok = inside(x + r * Math.cos((k * Math.PI) / 4), y + r * Math.sin((k * Math.PI) / 4));
      if (!ok) continue;
    }
    out.push({ x, y, r, i, j });
  }
  return out;
}

// The mapping of a surface lens: (x, y) -> [x, y]; null = it moves nothing (pores)
export function surfaceMap(sf, b, inside = null) {
  const [kind, s, g, seed, ox, oy] = sf;
  if (kind === 0) {
    // noise: each point moved by a smooth random amount, up to about the grain times the strength
    const A = s * g * 0.9;
    return (x, y) => {
      const u = (x - b.x + ox) / g, v = (y - b.y + oy) / g;
      return [x + A * fbm(u, v, seed, 3), y + A * fbm(u + 31.7, v - 17.3, seed + 5, 3)];
    };
  }
  if (kind === 1) {
    // dew: inside each drop, the points spread out from its middle (a magnifying lens): at distance t (0..1 of its
    // radius) a point goes to t (m - (m - 1) t), so the middle is m times bigger and the edge stays put
    const drops = spots(sf, b, inside), C = g * 2.2, m = 1.75, grid = new Map();
    for (const d of drops) grid.set(`${d.i},${d.j}`, d);
    return (x, y) => {
      const i = Math.floor((x - b.x + ox) / C), j = Math.floor((y - b.y + oy) / C), d = grid.get(`${i},${j}`);
      if (!d) return [x, y];
      const dx = x - d.x, dy = y - d.y, t = Math.hypot(dx, dy) / d.r;
      if (t >= 1 || t === 0) return [x, y];
      const k = m - (m - 1) * t;
      return [d.x + dx * k, d.y + dy * k];
    };
  }
  return null;
}

const f2 = (v) => +v.toFixed(2);
const circle = (x, y, r) => `M${f2(x - r)} ${f2(y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`;
// the part of circle (x2, y2, r2) outside circle (x1, y1, r1), as a path (a crescent); '' when they don't cross
function crescent(x1, y1, r1, x2, y2, r2) {
  const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
  if (d >= r1 + r2 || d <= Math.abs(r1 - r2) || d === 0) return '';
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const mx = x1 + (a * dx) / d, my = y1 + (a * dy) / d;
  const p = [mx + (h * dy) / d, my - (h * dx) / d], q = [mx - (h * dy) / d, my + (h * dx) / d];
  // from p along circle 2 the long way (outside circle 1) to q, then back along circle 1 inside circle 2
  return `M${f2(p[0])} ${f2(p[1])}A${f2(r2)} ${f2(r2)} 0 1 1 ${f2(q[0])} ${f2(q[1])}A${f2(r1)} ${f2(r1)} 0 0 0 ${f2(p[0])} ${f2(p[1])}Z`;
}

// What a surface lens adds on top of the object (drops' shadows and highlights, pores): spec elements in the object's
// space (light from the top left). Each is a plain path with its own paint, so every export takes it as is.
export function surfaceDeco(sf, b, inside = null) {
  const [kind, , , seed] = sf;
  if (kind === 0) return [];
  const els = [], ds = { shade: [], hi: [], rim: [], pit: [], wall: [], lip: [] };
  for (const d of spots(sf, b, inside)) {
    const { x, y, r } = d;
    if (kind === 1) {
      // a drop: its shadow cast down-right on the surface, a soft dark edge inside, the bright highlight up-left
      ds.shade.push(crescent(x, y, r, x + r * 0.18, y + r * 0.24, r));
      ds.rim.push(crescent(x - r * 0.12, y - r * 0.12, r * 0.95, x, y, r));
      ds.hi.push(`M${f2(x - r * 0.66)} ${f2(y - r * 0.22)}a${f2(r * 0.28)} ${f2(r * 0.16)} -40 1 0 ${f2(r * 0.42)} ${f2(-r * 0.38)}a${f2(r * 0.28)} ${f2(r * 0.16)} -40 1 0 ${f2(-r * 0.42)} ${f2(r * 0.38)}Z`);
    } else {
      // a pore: an irregular hollow, dark; its far (lower right) wall lit, and a light lip on the near edge
      const n = 9, P = [];
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n, rr = r * (0.65 + 0.35 * hash2(d.i * 31 + k, d.j, seed + 21));
        P.push([x + rr * Math.cos(a), y + rr * 0.85 * Math.sin(a)]);
      }
      const path = (Q) => 'M' + Q.map((p) => `${f2(p[0])} ${f2(p[1])}`).join('L') + 'Z';
      ds.pit.push(path(P));
      ds.wall.push(path(P.map(([px, py]) => [x + (px - x) * 0.6 + r * 0.22, y + (py - y) * 0.6 + r * 0.2])));
      ds.lip.push('M' + P.slice(4, 9).map((p) => `${f2(p[0] + r * 0.06)} ${f2(p[1] + r * 0.06)}`).join('L'));
    }
  }
  const add = (list, a) => { for (let i = 0; i < list.length; i += 800) els.push({ tag: 'path', deco: true, a: { d: list.slice(i, i + 800).join(''), ...a }, geo: ['d'] }); };
  if (kind === 1) {
    add(ds.shade.filter(Boolean), { fill: '#000000', 'fill-opacity': 0.13, stroke: 'none' });
    add(ds.rim.filter(Boolean), { fill: '#000000', 'fill-opacity': 0.12, stroke: 'none' });
    add(ds.hi, { fill: '#ffffff', 'fill-opacity': 0.9, stroke: 'none' });
  } else {
    add(ds.pit, { fill: '#000000', 'fill-opacity': 0.55, stroke: 'none' });
    add(ds.wall, { fill: '#ffffff', 'fill-opacity': 0.22, stroke: 'none' });
    add(ds.lip, { fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.6, 'stroke-width': f2(Math.max(0.4, sf[2] * 0.06)), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  }
  return els;
}

// a new surface lens on an object (its box b), in a field shared with others whose corner is at (fx, fy)
export const newSurface = (kind, b, fx = b.x, fy = b.y, seed = 1 + Math.floor(Math.random() * 99999)) => [
  SURFACES.indexOf(kind), kind === 'noise' ? 0.3 : 0.45, Math.max(4, Math.round(Math.min(Math.max(b.w, b.h), 2000) / (kind === 'noise' ? 10 : 9))), seed, Math.round(b.x - fx), Math.round(b.y - fy)];
