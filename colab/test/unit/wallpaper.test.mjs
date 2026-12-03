// The 17 wallpaper groups (public/wallpaper.js): each fundamental domain, copied by the
// group's symmetries and the lattice translations, must cover the plane exactly once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, fixDef, worldOps, domain, cellMatrix, inv, apply, copies, elements } from '../../public/wallpaper.js';

const inside = (poly, x, y) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const area = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0)) / 2;

test('there are 17 groups with distinct ids', () => {
  assert.equal(GROUPS.length, 17);
  assert.equal(new Set(GROUPS.map((g) => g.id)).size, 17);
});

for (const g of GROUPS) {
  test(`${g.id}: the fundamental domain tiles the plane exactly once`, () => {
    // an odd lattice where the group allows it, to catch ops that only work on a square one
    const def = fixDef({ g: g.id, a: 100, r: 1.37, ang: 77 });
    const ops = worldOps(def), D = domain(def), B = cellMatrix(def);
    const [ax, ay, bx, by] = B;
    // area: the cell's ÷ the number of ops
    assert.ok(Math.abs(area(D) - Math.abs(ax * by - ay * bx) / ops.length) < 1e-6, 'area');
    // random points in the cell: exactly one copy of the domain holds each
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 400; n++) {
      const [px, py] = apply(B, rnd(), rnd());
      let hits = 0;
      for (const M of ops) {
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
          const [tx, ty] = apply(B, i, j);
          const [qx, qy] = apply(inv([M[0], M[1], M[2], M[3], M[4] + tx, M[5] + ty]), px, py);
          if (inside(D, qx, qy)) hits++;
        }
      }
      assert.equal(hits, 1, `point ${n} covered ${hits} times`);
    }
  });
}

test('every op maps the lattice to itself (it is a symmetry of the lattice)', () => {
  for (const g of GROUPS) {
    const def = fixDef({ g: g.id, a: 50, r: 1.6, ang: 70 });
    const B = cellMatrix(def), Bi = inv(B);
    for (const M of worldOps(def)) {
      for (const [x, y] of [[1, 0], [0, 1]]) {
        const [u, v] = apply(B, x, y);
        // linear part only
        const w = [M[0] * u + M[2] * v, M[1] * u + M[3] * v];
        const [fx, fy] = apply(Bi, w[0], w[1]);
        assert.ok(Math.abs(fx - Math.round(fx)) < 1e-9 && Math.abs(fy - Math.round(fy)) < 1e-9, g.id);
      }
    }
  }
});

test('copies cover a box and start with the motif itself', () => {
  const def = fixDef({ g: 'p4m', a: 100 });
  const list = copies(def, { x: 0, y: 0, w: 300, h: 300 });
  assert.deepEqual(list[0], [1, 0, 0, 1, 0, 0]);
  assert.ok(list.length >= 8 * 9 && list.length < 8 * 49);
});

test('symmetry elements: p4m has mirrors and 4-fold turns, pg only glides, p1 nothing', () => {
  const box = { x: 0, y: 0, w: 200, h: 200 };
  const e = elements(fixDef({ g: 'p4m', a: 100 }), box);
  assert.ok(e.mirrors.length >= 6 && e.glides.length > 0 && e.turns.some((t) => t.n === 4));
  const pg = elements(fixDef({ g: 'pg', a: 100 }), box);
  assert.equal(pg.mirrors.length, 0);
  assert.ok(pg.glides.length > 0);
  assert.equal(pg.turns.length, 0);
  const p1 = elements(fixDef({ g: 'p1', a: 100 }), box);
  assert.equal(p1.mirrors.length + p1.glides.length + p1.turns.length, 0);
  const p6 = elements(fixDef({ g: 'p6', a: 100 }), box);
  assert.ok(p6.turns.some((t) => t.n === 6) && p6.turns.some((t) => t.n === 3) && p6.turns.some((t) => t.n === 2));
});
