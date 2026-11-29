// Conectores (connect.js) e o ajuste do traço da caneta em curva de Bézier (fit.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectorEnds, connectorPatch, isConnector, objectAtPoint } from '../../public/connect.js';
import { strokeToNodes } from '../../public/fit.js';
import { sampleDoc } from './fixtures.mjs';

test('isConnector: só linhas presas a algo', () => {
  const d = sampleDoc();
  assert.equal(isConnector(d.objects.l1), true);
  assert.equal(isConnector(d.objects.r1), false);
  assert.equal(isConnector({ type: 'line', x1: 0, y1: 0, x2: 1, y2: 1 }), false);
});

test('connectorEnds: as pontas ficam na borda dos objetos, não no meio', () => {
  const d = sampleDoc();
  const e = connectorEnds(d, d.objects.l1);
  // o retângulo (x 10 a 130, y 20 a 80, traço 3): a ponta fica na borda, mais a meia espessura do traço
  const onEdge = (v, a, b) => Math.abs(v - a) <= 2 || Math.abs(v - b) <= 2;
  assert.ok(onEdge(e.x1, 10, 130) || onEdge(e.y1, 20, 80), `ponta em (${e.x1}, ${e.y1})`);
  assert.ok(e.x1 >= 8 && e.x1 <= 132 && e.y1 >= 18 && e.y1 <= 82, `ponta em (${e.x1}, ${e.y1})`);
  // o círculo (centro 240, 60, raio 40): a ponta fica perto da borda
  const r = Math.hypot(e.x2 - 240, e.y2 - 60);
  assert.ok(r > 38 && r < 43, `distância ao centro = ${r}`);
});

test('connectorPatch: mover o retângulo puxa a ponta junto', () => {
  const d = sampleDoc();
  const l = d.objects.l1;
  Object.assign(l, connectorEnds(d, l));
  assert.equal(connectorPatch(d, l), null, 'já no lugar: nada muda');
  d.objects.r1.y += 30;
  const p = connectorPatch(d, l);
  assert.ok(p && p.y1 > l.y1, 'a ponta de começo desce com o retângulo');
});

test('objectAtPoint acha o objeto debaixo do ponto', () => {
  const d = sampleDoc();
  const objs = [d.objects.e1, d.objects.r1];
  assert.equal(objectAtPoint(objs, { x: 60, y: 50 }, 4)?.id, 'r1');
  assert.equal(objectAtPoint(objs, { x: 600, y: 600 }, 4), null);
});

test('strokeToNodes: 6 números por nó, começando e terminando nos pontos do traço', () => {
  const flat = [];
  for (let i = 0; i <= 50; i++) flat.push(i * 4, 50 + 30 * Math.sin(i / 8));
  const n = strokeToNodes(flat);
  assert.ok(n && n.length >= 12 && n.length % 6 === 0);
  assert.deepEqual([n[0], n[1]], [flat[0], flat[1]]);
  assert.deepEqual(n.slice(-6, -4), flat.slice(-2));
  assert.ok(n.length / 6 < 10, 'uma onda suave vira poucos nós');
});

test('strokeToNodes: um traço com um bico vira pelo menos dois pedaços', () => {
  const flat = [];
  for (let i = 0; i <= 20; i++) flat.push(i * 5, i * 5);
  for (let i = 1; i <= 20; i++) flat.push(100 + i * 5, 100 - i * 5);
  const n = strokeToNodes(flat);
  const hasCorner = n.some((_, k) => k % 6 === 0 && Math.abs(n[k] - 100) < 3 && Math.abs(n[k + 1] - 100) < 3);
  assert.ok(hasCorner, 'um nó no bico (100, 100)');
});

test('strokeToNodes: menos de dois pontos diferentes não vira curva', () => {
  assert.equal(strokeToNodes([1, 1, 1, 1]), null);
});
