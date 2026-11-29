// Geometria de shared.js: rotação, caixas e a caixa do desenho exportado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aabb, boxCenter, drawingBox, localBox, newDoc, rotatePoint, unionBox } from '../../public/shared.js';
import { sampleDoc } from './fixtures.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('rotatePoint gira em torno do centro (sentido do SVG, y para baixo)', () => {
  const p = rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, 90);
  near(p.x, 0); near(p.y, 10);
  assert.deepEqual(rotatePoint({ x: 3, y: 4 }, { x: 0, y: 0 }, 0), { x: 3, y: 4 });
});

test('aabb de um retângulo girado 90° troca largura e altura', () => {
  const b = aabb({ type: 'rect', x: 0, y: 0, w: 100, h: 20, rot: 90 });
  near(b.w, 20); near(b.h, 100);
  near(boxCenter(b).x, 50); near(boxCenter(b).y, 10);
});

test('localBox de uma linha reta é a caixa das pontas', () => {
  assert.deepEqual(localBox({ type: 'line', x1: 10, y1: 50, x2: 0, y2: 5 }), { x: 0, y: 5, w: 10, h: 45 });
});

test('unionBox junta caixas e aceita null', () => {
  assert.deepEqual(unionBox(null, { x: 1, y: 1, w: 1, h: 1 }), { x: 1, y: 1, w: 1, h: 1 });
  assert.deepEqual(unionBox({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: -5, w: 10, h: 10 }), { x: 0, y: -5, w: 15, h: 15 });
});

test('drawingBox: desenho vazio tem uma caixa padrão; números sempre inteiros', () => {
  assert.deepEqual(drawingBox(newDoc(), 0), { x: 0, y: 0, w: 100, h: 100 });
  const b = drawingBox(sampleDoc());
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isInteger(b[k]), k);
});

test('drawingBox ignora níveis escondidos', () => {
  const d = sampleDoc();
  const all = drawingBox(d, 0);
  d.layers.find((l) => l.id === 'front').visible = false;
  const some = drawingBox(d, 0);
  assert.ok(some.h < all.h, 'sem o texto (nível da frente), a caixa fica mais baixa');
});
