// Connectors (connect.js) and fitting a pen stroke to a Bézier curve (fit.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectorEnds, connectorPatch, isConnector, objectAtPoint } from '../../public/connect.js';
import { strokeToNodes } from '../../public/fit.js';
import { sampleDoc } from './fixtures.mjs';

test('isConnector: only lines attached to something', () => {
  const d = sampleDoc();
  assert.equal(isConnector(d.objects.l1), true);
  assert.equal(isConnector(d.objects.r1), false);
  assert.equal(isConnector({ type: 'line', x1: 0, y1: 0, x2: 1, y2: 1 }), false);
});

test('connectorEnds: the ends sit on the objects\' border, not in the middle', () => {
  const d = sampleDoc();
  const e = connectorEnds(d, d.objects.l1);
  // the rectangle (x 10 to 130, y 20 to 80, stroke 3): the end sits on the border, plus half the stroke width
  const onEdge = (v, a, b) => Math.abs(v - a) <= 2 || Math.abs(v - b) <= 2;
  assert.ok(onEdge(e.x1, 10, 130) || onEdge(e.y1, 20, 80), `ponta em (${e.x1}, ${e.y1})`);
  assert.ok(e.x1 >= 8 && e.x1 <= 132 && e.y1 >= 18 && e.y1 <= 82, `ponta em (${e.x1}, ${e.y1})`);
  // the circle (center 240, 60, radius 40): the end sits near the border
  const r = Math.hypot(e.x2 - 240, e.y2 - 60);
  assert.ok(r > 38 && r < 43, `distance to center = ${r}`);
});

test('connectorPatch: moving the rectangle pulls the end along', () => {
  const d = sampleDoc();
  const l = d.objects.l1;
  Object.assign(l, connectorEnds(d, l));
  assert.equal(connectorPatch(d, l), null, 'already in place: nothing changes');
  d.objects.r1.y += 30;
  const p = connectorPatch(d, l);
  assert.ok(p && p.y1 > l.y1, 'the start end moves down with the rectangle');
});

test('objectAtPoint acha o objeto debaixo do ponto', () => {
  const d = sampleDoc();
  const objs = [d.objects.e1, d.objects.r1];
  assert.equal(objectAtPoint(objs, { x: 60, y: 50 }, 4)?.id, 'r1');
  assert.equal(objectAtPoint(objs, { x: 600, y: 600 }, 4), null);
});

test('strokeToNodes: 6 numbers per node, starting and ending at the stroke\'s points', () => {
  const flat = [];
  for (let i = 0; i <= 50; i++) flat.push(i * 4, 50 + 30 * Math.sin(i / 8));
  const n = strokeToNodes(flat);
  assert.ok(n && n.length >= 12 && n.length % 6 === 0);
  assert.deepEqual([n[0], n[1]], [flat[0], flat[1]]);
  assert.deepEqual(n.slice(-6, -4), flat.slice(-2));
  assert.ok(n.length / 6 < 10, 'a smooth wave becomes few nodes');
});

test('strokeToNodes: a stroke with a corner becomes at least two pieces', () => {
  const flat = [];
  for (let i = 0; i <= 20; i++) flat.push(i * 5, i * 5);
  for (let i = 1; i <= 20; i++) flat.push(100 + i * 5, 100 - i * 5);
  const n = strokeToNodes(flat);
  const hasCorner = n.some((_, k) => k % 6 === 0 && Math.abs(n[k] - 100) < 3 && Math.abs(n[k + 1] - 100) < 3);
  assert.ok(hasCorner, 'a node at the corner (100, 100)');
});

test('strokeToNodes: fewer than two distinct points do not become a curve', () => {
  assert.equal(strokeToNodes([1, 1, 1, 1]), null);
});
