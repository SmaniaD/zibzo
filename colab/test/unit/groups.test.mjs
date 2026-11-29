// Nested groups (shared.js): the group path, its frame angles, validation and the SVG export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanObject, flipPatch, gIn, gPatch, gParts, gRots, gTurn, gUnit, isGroupPath, newDoc, toSVG } from '../../public/shared.js';

const rect = (extra = {}) => ({ id: 'a1', type: 'rect', layer: 'base', x: 0, y: 0, w: 10, h: 10, ...extra });

test('a group path is accepted, a broken one is refused, a single id still works', () => {
  assert.ok(isGroupPath(''));
  assert.ok(isGroupPath('g1'));
  assert.ok(isGroupPath('g1/g2/g3'));
  assert.ok(!isGroupPath('g1//g2'));
  assert.ok(!isGroupPath('/g1'));
  assert.ok(!isGroupPath('g1/<x>'));
  assert.ok(!isGroupPath(Array.from({ length: 17 }, (_, i) => 'g' + i).join('/')));
  assert.equal(cleanObject(rect({ group: 'g1' })).group, 'g1');
  assert.equal(cleanObject(rect({ group: 'g1/g2', grot: 10, grots: [20] })).grots[0], 20);
  assert.equal(cleanObject(rect({ grots: ['x'] })), null);
});

test('gUnit picks the outer group, or one level below the open group', () => {
  assert.equal(gUnit('', ''), '');
  assert.equal(gUnit('g1', ''), 'g1');
  assert.equal(gUnit('g1/g2/g3', ''), 'g1');
  assert.equal(gUnit('g1/g2/g3', 'g1'), 'g1/g2');
  assert.equal(gUnit('g1/g2', 'g1/g2'), '');
  assert.equal(gUnit('g1', 'g1'), '');
  assert.equal(gUnit('g9/g2', 'g1'), '');
  assert.ok(gIn('g1/g2', 'g1'));
  assert.ok(gIn('g1', 'g1'));
  assert.ok(!gIn('g10', 'g1'));
  assert.deepEqual(gParts('g1/g2'), ['g1', 'g2']);
});

test('frame angles: one per level, old drawings (grot only) read as one level', () => {
  assert.deepEqual(gRots({ group: 'g1', grot: 30 }), [30]);
  assert.deepEqual(gRots({ group: 'g1/g2', grot: 30 }), [30, 0]);
  assert.deepEqual(gRots({ group: 'g1/g2', grot: 30, grots: [45] }), [30, 45]);
  assert.deepEqual(gRots({ group: '' }), []);
  assert.deepEqual(gPatch(['g1', 'g2'], [30, 45]), { group: 'g1/g2', grot: 30, grots: [45] });
  assert.deepEqual(gPatch([], []), { group: '', grot: 0, grots: [] });
});

test('rotating turns the frames from the picked level inward, not the ones above', () => {
  const o = { group: 'g1/g2', grot: 10, grots: [20] };
  assert.deepEqual(gTurn(o, 0, 15), { group: 'g1/g2', grot: 25, grots: [35] });
  assert.deepEqual(gTurn(o, 1, 15), { group: 'g1/g2', grot: 10, grots: [35] });
  assert.deepEqual(gTurn(o, 2, 15), {});
  assert.equal(gTurn({ group: 'g1', grot: 170 }, 0, 20).grot, -170);
});

test('flipping mirrors the frames of the flipped groups only', () => {
  const o = rect({ group: 'g1/g2', grot: 30, grots: [40] });
  const all = flipPatch(o, 'x', { x: 5, y: 5 }, 0, 0);
  assert.equal(all.grot, -30);
  assert.deepEqual(all.grots, [-40]);
  const inner = flipPatch(o, 'x', { x: 5, y: 5 }, 0, 1);
  assert.equal(inner.grot, 30);
  assert.deepEqual(inner.grots, [-40]);
  assert.equal(flipPatch(rect({ group: 'g1', grot: 30 }), 'x', { x: 5, y: 5 }, 30).grot, 30); // a lone group keeps its frame
});

test('the SVG export nests a <g> for each group level', () => {
  const doc = newDoc(), L = doc.layers[0].id;
  const add = (id, z, group) => { doc.objects[id] = cleanObject(rect({ id, z, layer: L, group })); };
  add('a', 1, 'g1/g2');
  add('b', 2, 'g1/g2');
  add('c', 3, 'g1');
  add('d', 4, '');
  const svg = toSVG(doc);
  const lines = svg.split('\n').map((l) => l.trim());
  const i1 = lines.indexOf('<g data-group="g1">'), i2 = lines.indexOf('<g data-group="g2">');
  assert.ok(i1 >= 0 && i2 === i1 + 1, 'g2 opens right inside g1');
  assert.equal(svg.match(/<g data-group=/g).length, 2, 'each group opens once');
  const opens = (svg.match(/<g[ >]/g) || []).length, closes = (svg.match(/<\/g>/g) || []).length;
  assert.equal(opens, closes, 'balanced <g>');
});
