// wallpaper.js — the 17 wallpaper groups (plane symmetry groups): the math behind tilings.
//
// A tiling repeats a motif (drawn in the fundamental domain) by every symmetry of its group.
// Everything is kept in the "conventional cell" of the International Tables for Crystallography:
// the lattice vectors a and b span the cell, and the symmetries are written in fractional
// coordinates (x, y) = how many a's and b's from the origin. To get to the drawing, B = [a b]
// takes fractional coordinates to pixels, so a symmetry op (in fractions) becomes B·op·B⁻¹.
//
// A tiling's settings (doc.t_<id>, see shared.js): { g: group id, a: length of a (px), r: |b| ÷ |a|,
// ang: angle from a to b (degrees) }. Each group fixes what its lattice allows: oblique (p1, p2) is
// free; rectangular ones keep 90°; square ones also r = 1; hexagonal ones r = 1 and 120°.
//
// Pure functions only (no screen, no document): used by the editor, the exports and the tests.

// [a, b, c, d, e, f]: x' = a·x + b·y + e, y' = c·x + d·y + f (same order as SVG's matrix())
const op = (a, b, c, d, e = 0, f = 0) => [a, b, c, d, e, f];
const ID = op(1, 0, 0, 1);
const C2 = op(-1, 0, 0, -1); // half turn
const MX = op(-1, 0, 0, 1); // mirror x → −x
const MY = op(1, 0, 0, -1); // mirror y → −y
// adds the centering translation (½, ½) to every op (centered lattices: cm, cmm)
const centered = (ops) => [...ops, ...ops.map((o) => op(o[0], o[1], o[2], o[3], o[4] + 0.5, o[5] + 0.5))];
const P4 = [ID, C2, op(0, -1, 1, 0), op(0, 1, -1, 0)];
// hexagonal (a and b at 120°): the third turns, then the half turns of p6
const P3 = [ID, op(0, -1, 1, -1), op(-1, 1, -1, 0)];
const P6 = [...P3, C2, op(0, 1, -1, 1), op(1, -1, 1, 0)];
const M3a = [op(0, -1, -1, 0), op(-1, 1, 0, 1), op(1, 0, 1, -1)]; // the mirrors of p3m1
const M3b = [op(0, 1, 1, 0), op(1, -1, 0, -1), op(-1, 0, -1, 1)]; // the mirrors of p31m

// lattice: oblique | rect | crect (centered rectangular) | square | hex
// dom: the fundamental domain (asymmetric unit of the Tables), as a polygon in fractions
// nick: a friendly name for the chooser; orb: Conway's orbifold notation
export const GROUPS = [
  { id: 'p1', nick: 'Plain repeat', orb: 'o', lattice: 'oblique', ops: [ID], dom: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { id: 'p2', nick: 'Half turns', orb: '2222', lattice: 'oblique', ops: [ID, C2], dom: [[0, 0], [0.5, 0], [0.5, 1], [0, 1]] },
  { id: 'pm', nick: 'Mirrors', orb: '**', lattice: 'rect', ops: [ID, MX], dom: [[0, 0], [0.5, 0], [0.5, 1], [0, 1]] },
  { id: 'pg', nick: 'Footprints', orb: '××', lattice: 'rect', ops: [ID, op(-1, 0, 0, 1, 0, 0.5)], dom: [[0, 0], [1, 0], [1, 0.5], [0, 0.5]] },
  { id: 'cm', nick: 'Staggered mirrors', orb: '*×', lattice: 'crect', ops: centered([ID, MX]), dom: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]] },
  { id: 'pmm', nick: 'Mirror grid', orb: '*2222', lattice: 'rect', ops: [ID, C2, MX, MY], dom: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]] },
  { id: 'pmg', nick: 'Mirrors and half turns', orb: '22*', lattice: 'rect', ops: [ID, C2, op(-1, 0, 0, 1, 0.5, 0), op(1, 0, 0, -1, 0.5, 0)], dom: [[0, 0], [0.25, 0], [0.25, 1], [0, 1]] },
  { id: 'pgg', nick: 'Woven glides', orb: '22×', lattice: 'rect', ops: [ID, C2, op(-1, 0, 0, 1, 0.5, 0.5), op(1, 0, 0, -1, 0.5, 0.5)], dom: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]] },
  { id: 'cmm', nick: 'Bricks', orb: '2*22', lattice: 'crect', ops: centered([ID, C2, MX, MY]), dom: [[0, 0], [0.25, 0], [0.25, 0.5], [0, 0.5]] },
  { id: 'p4', nick: 'Pinwheel', orb: '442', lattice: 'square', ops: P4, dom: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]] },
  { id: 'p4m', nick: 'Square kaleidoscope', orb: '*442', lattice: 'square', ops: [...P4, MX, MY, op(0, 1, 1, 0), op(0, -1, -1, 0)], dom: [[0, 0], [0.5, 0.5], [0, 0.5]] },
  { id: 'p4g', nick: 'Basket weave', orb: '4*2', lattice: 'square', ops: [...P4, op(-1, 0, 0, 1, 0.5, 0.5), op(1, 0, 0, -1, 0.5, 0.5), op(0, 1, 1, 0, 0.5, 0.5), op(0, -1, -1, 0, 0.5, 0.5)], dom: [[0, 0], [0.5, 0], [0, 0.5]] },
  { id: 'p3', nick: 'Third turns', orb: '333', lattice: 'hex', ops: P3, dom: [[0, 0], [0.5, 0], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [0, 0.5]] },
  { id: 'p3m1', nick: 'Triangle kaleidoscope', orb: '*333', lattice: 'hex', ops: [...P3, ...M3a], dom: [[0, 0], [2 / 3, 1 / 3], [1 / 3, 2 / 3]] },
  { id: 'p31m', nick: 'Turns between mirrors', orb: '3*3', lattice: 'hex', ops: [...P3, ...M3b], dom: [[0, 0], [0.5, 0], [2 / 3, 1 / 3], [0.5, 0.5]] },
  { id: 'p6', nick: 'Sixth turns', orb: '632', lattice: 'hex', ops: P6, dom: [[0, 0], [0.5, 0], [2 / 3, 1 / 3], [0.5, 0.5]] },
  { id: 'p6m', nick: 'Snowflake', orb: '*632', lattice: 'hex', ops: [...P6, ...M3a, ...M3b], dom: [[0, 0], [0.5, 0], [2 / 3, 1 / 3]] },
];
export const GROUP = Object.fromEntries(GROUPS.map((g) => [g.id, g]));
export const isGroupId = (v) => typeof v === 'string' && Object.hasOwn(GROUP, v);

// What the lattice handles may change, per lattice: the length of a always; b's
// length (r) and angle (ang) only where the group lets them vary.
export const FREE = {
  oblique: { r: true, ang: true },
  rect: { r: true, ang: false },
  crect: { r: true, ang: false },
  square: { r: false, ang: false },
  hex: { r: false, ang: false },
};

// The settings, with what the group fixes put in place (and the rest kept in range)
export function fixDef(def) {
  const g = GROUP[def?.g] || GROUP.p1, free = FREE[g.lattice];
  const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    g: g.id,
    a: num(def?.a, 120, 8, 2000),
    r: free.r ? num(def?.r, 1, 0.2, 5) : 1,
    ang: free.ang ? num(def?.ang, 90, 30, 150) : g.lattice === 'hex' ? 120 : 90,
  };
}

// B = [ax, ay, bx, by]: the lattice vectors in pixels (a along +x; y grows downward, as on screen)
export function basis(def) {
  const d = fixDef(def), t = (d.ang * Math.PI) / 180, L = d.a, M = d.a * d.r;
  return [L, 0, M * Math.cos(t), M * Math.sin(t)];
}

export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export function inv(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// (the ops above are written row by row: x' = a·x + b·y + e. Here, as SVG matrices, column by column.)
const asSvg = (o) => [o[0], o[2], o[1], o[3], o[4], o[5]];

// B as an SVG matrix (fractions → pixels) and its inverse
export function cellMatrix(def) {
  const [ax, ay, bx, by] = basis(def);
  return [ax, ay, bx, by, 0, 0];
}

// The group's symmetries inside one cell, as SVG matrices in pixels (the first is the identity)
export function worldOps(def) {
  const B = cellMatrix(def), Bi = inv(B);
  return GROUP[fixDef(def).g].ops.map((o) => mul(B, mul(asSvg(o), Bi)));
}

// The fundamental domain, in pixels
export function domain(def) {
  const B = cellMatrix(def);
  return GROUP[fixDef(def).g].dom.map(([x, y]) => apply(B, x, y));
}

// Every copy of the motif needed to cover the box {x, y, w, h} (in pixels): SVG matrices, the
// identity (the motif itself) first. `mb` = the motif's box (pixels), so that copies whose motif
// would reach into the box are not left out; without it, the fundamental domain's.
// `max` limits the count (a very small cell on a big box): the farthest are dropped.
export function copies(def, box, mb = null, max = 4000) {
  const B = cellMatrix(def), Bi = inv(B), ops = worldOps(def);
  const mbox = mb || polyBox(domain(def));
  const out = [];
  // the box, in fractions (corners through B⁻¹), and the motif's
  const fr = (b) => polyBox([[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => apply(Bi, x, y)));
  const F = fr(box);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  for (const M of ops) {
    // where this op puts the motif, in fractions
    const P = fr(transformBox(M, mbox));
    for (let i = Math.floor(F.x - P.x - P.w) - 1; i <= Math.ceil(F.x + F.w - P.x) + 1; i++) {
      for (let j = Math.floor(F.y - P.y - P.h) - 1; j <= Math.ceil(F.y + F.h - P.y) + 1; j++) {
        if (P.x + i > F.x + F.w || P.x + P.w + i < F.x || P.y + j > F.y + F.h || P.y + P.h + j < F.y) continue;
        const [tx, ty] = apply(B, i, j);
        out.push([M[0], M[1], M[2], M[3], M[4] + tx, M[5] + ty]);
      }
    }
  }
  if (out.length > max) {
    const d = (m) => { const [x, y] = apply(m, mbox.x + mbox.w / 2, mbox.y + mbox.h / 2); return (x - cx) ** 2 + (y - cy) ** 2; };
    out.sort((p, q) => d(p) - d(q));
    out.length = max;
  }
  // the motif itself first (an exact identity, wherever it fell in the order)
  const k = out.findIndex((m) => isIdent(m));
  if (k > 0) out.unshift(...out.splice(k, 1));
  return out;
}
export const isIdent = (m) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[4]) < 1e-6 && Math.abs(m[5]) < 1e-6;

export function polyBox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const transformBox = (m, b) => polyBox([[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => apply(m, x, y)));

// The symmetry elements that show in the box (pixels), for drawing them as thin lines and marks:
//   mirrors: [{ x1, y1, x2, y2 }] (lines across the box), glides: the same (glide reflections
//   whose line has no mirror), turns: [{ x, y, n }] (center and order: 2, 3, 4 or 6).
export function elements(def, box) {
  const B = cellMatrix(def), Bi = inv(B), ops = worldOps(def), eps = 1e-6 * fixDef(def).a;
  const F = polyBox([[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].map(([x, y]) => apply(Bi, x, y)));
  const turns = new Map(), mirrors = new Map(), glides = new Map();
  const diag = Math.hypot(box.w, box.h), cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const lineKey = (ux, uy, px, py) => {
    // a line: direction (made unique) and distance from the box's center along the normal
    if (ux < -1e-9 || (Math.abs(ux) < 1e-9 && uy < 0)) { ux = -ux; uy = -uy; }
    const d = -(px - cx) * uy + (py - cy) * ux;
    return [`${Math.round(Math.atan2(uy, ux) * 1e4)}|${Math.round(d * 100)}`, ux, uy, d];
  };
  for (let i = Math.floor(F.x) - 1; i <= Math.ceil(F.x + F.w) + 1; i++) {
    for (let j = Math.floor(F.y) - 1; j <= Math.ceil(F.y + F.h) + 1; j++) {
      const [tx, ty] = apply(B, i, j);
      for (const M of ops) {
        const a = M[0], b = M[1], c = M[2], d = M[3], e = M[4] + tx, f = M[5] + ty;
        const det = a * d - b * c;
        if (det > 0) {
          if (Math.abs(a - 1) < 1e-9 && Math.abs(d - 1) < 1e-9 && Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9) continue; // translation
          // turn: center where (I − L)·p = t; order from the angle
          const ang = Math.atan2(b, a), n = Math.round((2 * Math.PI) / Math.abs(ang));
          const A = 1 - a, Bc = -c, C = -b, D = 1 - d, dt = A * D - Bc * C;
          if (Math.abs(dt) < 1e-12) continue;
          const x = (e * D - Bc * f) / dt, y = (A * f - C * e) / dt;
          if (x < box.x - eps || x > box.x + box.w + eps || y < box.y - eps || y > box.y + box.h + eps) continue;
          const key = `${Math.round(x * 100)}|${Math.round(y * 100)}`;
          if (!turns.has(key) || turns.get(key).n < n) turns.set(key, { x, y, n });
        } else {
          // reflection or glide: the line's direction u is the linear part's +1 eigenvector
          let ux = 1 + a, uy = b; // (L + I) applied to (1, 0)
          if (Math.hypot(ux, uy) < 1e-9) { ux = c; uy = 1 + d; }
          const n0 = Math.hypot(ux, uy);
          ux /= n0; uy /= n0;
          const g = e * ux + f * uy; // slide along the line
          const wx = e - g * ux, wy = f - g * uy; // part across the line: the line passes at its middle
          const [key, kx, ky, dist] = lineKey(ux, uy, wx / 2, wy / 2);
          if (Math.abs(dist) > diag / 2 + eps) continue;
          const line = { x1: cx - ky * dist - kx * diag, y1: cy + kx * dist - ky * diag, x2: cx - ky * dist + kx * diag, y2: cy + kx * dist + ky * diag };
          if (Math.abs(g) < eps) mirrors.set(key, line);
          else glides.set(key, line);
        }
      }
    }
  }
  for (const k of mirrors.keys()) glides.delete(k);
  return { mirrors: [...mirrors.values()], glides: [...glides.values()], turns: [...turns.values()] };
}
