// Simplify (fit.js simplifyNodes): fewer points on a Bézier curve, same shape within the tolerance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simplifyNodes, strokeToNodes } from '../../public/fit.js';

const cubic = (b, t) => { const s = 1 - t; return [0, 1].map((k) => s * s * s * b[0][k] + 3 * s * s * t * b[1][k] + 3 * s * t * t * b[2][k] + t * t * t * b[3][k]); };
// dense points along a "bezier" node list (one outline)
function trace(W, closed) {
  const c = W.length / 6, out = [];
  for (let k = 0; k < (closed ? c : c - 1); k++) {
    const a = 6 * k, b = 6 * ((k + 1) % c);
    const seg = [[W[a], W[a + 1]], [W[a + 4], W[a + 5]], [W[b + 2], W[b + 3]], [W[b], W[b + 1]]];
    for (let j = 0; j <= 200; j++) out.push(cubic(seg, j / 200));
  }
  return out;
}
// distance from point p to the polyline through Y
function toPolyline(p, Y) {
  let best = Infinity;
  for (let i = 0; i + 1 < Y.length; i++) {
    const a = Y[i], dx = Y[i + 1][0] - a[0], dy = Y[i + 1][1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}
// largest distance between two dense traces, both ways
function hausdorff(A, B) {
  const one = (X, Y) => Math.max(...X.map((p) => toPolyline(p, Y)));
  return Math.max(one(A, B), one(B, A));
}

function circle(n, R) {
  const W = [], k = (4 / 3) * Math.tan(Math.PI / (2 * n));
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n, x = R * Math.cos(a), y = R * Math.sin(a), tx = -Math.sin(a) * R * k, ty = Math.cos(a) * R * k;
    W.push(x, y, x - tx, y - ty, x + tx, y + ty);
  }
  return W;
}

test('simplifyNodes: a circle drawn with 40 points keeps its shape with far fewer', () => {
  const W = circle(40, 100), r = simplifyNodes(W, true, null, 0.5);
  assert.ok(r.nodes.length / 6 <= 6, `${r.nodes.length / 6} points left`);
  assert.equal(r.removed, 40 - r.nodes.length / 6);
  assert.ok(hausdorff(trace(W, true), trace(r.nodes, true)) <= 0.5 + 1e-6);
});

test('simplifyNodes: extra points on straight sides go, the corners stay sharp', () => {
  const sq = [];
  for (const [x, y] of [[0, 0], [50, 0], [100, 0], [100, 50], [100, 100], [50, 100], [0, 100], [0, 50]]) sq.push(x, y, x, y, x, y);
  const r = simplifyNodes(sq, true, null, 0.5);
  assert.deepEqual(r.nodes, [0, 0, 0, 0, 0, 0, 100, 0, 100, 0, 100, 0, 100, 100, 100, 100, 100, 100, 0, 100, 0, 100, 0, 100]);
});

test('simplifyNodes: a shape that has nothing to spare is left alone', () => {
  const tri = [0, 0, 0, 0, 0, 0, 100, 0, 100, 0, 100, 0, 50, 80, 50, 80, 50, 80];
  assert.equal(simplifyNodes(tri, true, null, 0.5).removed, 0);
  const zig = [];
  for (let i = 0; i < 6; i++) zig.push(i * 20, i % 2 ? 30 : 0, i * 20, i % 2 ? 30 : 0, i * 20, i % 2 ? 30 : 0);
  assert.equal(simplifyNodes(zig, false, null, 0.5).removed, 0);
});

test('simplifyNodes: an open curve keeps its two ends and stays within the tolerance', () => {
  const flat = [];
  for (let i = 0; i <= 300; i++) { const x = i * 2; flat.push(x, 60 * Math.sin(x / 70) + 20 * Math.sin(x / 23)); }
  const W = strokeToNodes(flat, 0.05); // a fine fit: many more points than the shape needs
  const r = simplifyNodes(W, false, null, 1);
  assert.ok(r.removed > 0, 'some points removed');
  assert.deepEqual(r.nodes.slice(0, 2), W.slice(0, 2));
  assert.deepEqual(r.nodes.slice(-6, -4), W.slice(-6, -4));
  assert.ok(hausdorff(trace(W, false), trace(r.nodes, false)) <= 1 + 1e-6);
});

test('simplifyNodes: each outline of a shape with a hole is simplified on its own', () => {
  const outer = circle(24, 100), inner = circle(16, 40), W = [...outer, ...inner];
  const r = simplifyNodes(W, true, [24, 16], 0.5);
  assert.equal(r.parts.length, 2);
  assert.equal(r.parts[0] + r.parts[1], r.nodes.length / 6);
  assert.ok(r.parts[0] < 24 && r.parts[1] < 16 && r.parts[1] >= 3);
  assert.ok(hausdorff(trace(outer, true), trace(r.nodes.slice(0, 6 * r.parts[0]), true)) <= 0.5 + 1e-6);
});
