// Geometry of shared.js: rotation, boxes and the exported drawing's box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aabb, boxCenter, drawingBox, localBox, newDoc, rotatePoint, unionBox } from '../../public/shared.js';
import { sampleDoc } from './fixtures.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('rotatePoint rotates around the center (SVG direction, y down)', () => {
  const p = rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, 90);
  near(p.x, 0); near(p.y, 10);
  assert.deepEqual(rotatePoint({ x: 3, y: 4 }, { x: 0, y: 0 }, 0), { x: 3, y: 4 });
});

test('aabb of a rectangle rotated 90° swaps width and height', () => {
  const b = aabb({ type: 'rect', x: 0, y: 0, w: 100, h: 20, rot: 90 });
  near(b.w, 20); near(b.h, 100);
  near(boxCenter(b).x, 50); near(boxCenter(b).y, 10);
});

test('localBox of a straight line is the box of its ends', () => {
  assert.deepEqual(localBox({ type: 'line', x1: 10, y1: 50, x2: 0, y2: 5 }), { x: 0, y: 5, w: 10, h: 45 });
});

test('unionBox junta caixas e aceita null', () => {
  assert.deepEqual(unionBox(null, { x: 1, y: 1, w: 1, h: 1 }), { x: 1, y: 1, w: 1, h: 1 });
  assert.deepEqual(unionBox({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: -5, w: 10, h: 10 }), { x: 0, y: -5, w: 15, h: 15 });
});

test('drawingBox: an empty drawing has a default box; numbers always whole', () => {
  assert.deepEqual(drawingBox(newDoc(), 0), { x: 0, y: 0, w: 100, h: 100 });
  const b = drawingBox(sampleDoc());
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isInteger(b[k]), k);
});

test('drawingBox ignores hidden levels', () => {
  const d = sampleDoc();
  const all = drawingBox(d, 0);
  d.layers.find((l) => l.id === 'front').visible = false;
  const some = drawingBox(d, 0);
  assert.ok(some.h < all.h, 'without the text (front level), the box gets shorter');
});

test('an open curve with several parts is several separate lines (not rings)', async () => {
  const { bezierPath, bezierSegRefs } = await import('../../public/shared.js');
  const pt = (x, y) => [x, y, x, y, x, y];
  const nodes = [...pt(0, 0), ...pt(10, 0), ...pt(20, 0), ...pt(0, 5), ...pt(10, 5)];
  const d = bezierPath(nodes, false, [3, 2]);
  assert.equal((d.match(/M/g) || []).length, 2);
  assert.ok(!d.includes('Z'), d);
  assert.equal(bezierSegRefs(5, false, [3, 2]).length, 3); // 2 + 1 segments, none closing a ring
  assert.equal(bezierSegRefs(5, true, [3, 2]).length, 5); // closed: two rings
});
