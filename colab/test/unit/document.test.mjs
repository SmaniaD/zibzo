// The document model (shared.js): what goes in, what is refused and how ops change the drawing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_OBJECTS, applyOp, cleanDoc, cleanObject, cleanPatch, newDoc } from '../../public/shared.js';
import { sampleDoc } from './fixtures.mjs';

const rect = (extra = {}) => ({ id: 'a1', type: 'rect', layer: 'base', x: 0, y: 0, w: 10, h: 10, ...extra });

test('cleanObject accepts a rectangle and fills in the default values', () => {
  const o = cleanObject(rect());
  assert.equal(o.stroke, '#1e1e1e');
  assert.equal(o.fill, 'none');
  assert.equal(o.sw, 4);
  assert.equal(o.dash, 'solid');
});

test('cleanObject refuses an object with a missing required field, unknown type or invalid value', () => {
  assert.equal(cleanObject({ id: 'a1', type: 'rect', layer: 'base', x: 0, y: 0, w: 10 }), null);
  assert.equal(cleanObject(rect({ type: 'triangle' })), null);
  assert.equal(cleanObject(rect({ w: -5 })), null);
  assert.equal(cleanObject(rect({ sw: 1e9 })), null);
  assert.equal(cleanObject(rect({ layer: undefined })), null);
});

test('cleanObject drops fields the type does not have', () => {
  const o = cleanObject(rect({ hacker: '<script>' }));
  assert.equal(o.hacker, undefined);
});

test('cleanPatch only lets through valid properties of the type', () => {
  assert.deepEqual(cleanPatch('rect', { x: 5, rr: 3 }), { x: 5, rr: 3 });
  assert.equal(cleanPatch('rect', { text: 'oi' }), null);
  assert.equal(cleanPatch('rect', {}), null);
});

test('cleanDoc returns an empty drawing for garbage and filters bad objects', () => {
  assert.deepEqual(cleanDoc(null), newDoc());
  assert.deepEqual(cleanDoc({ layers: 'x' }), newDoc());
  const d = cleanDoc({
    layers: [{ id: 'base', name: 'Level', visible: true, locked: false }],
    objects: { a1: rect(), a2: rect({ id: 'a2', layer: 'nowhere' }), a3: rect({ id: 'outro' }) },
  });
  assert.deepEqual(Object.keys(d.objects), ['a1']);
});

test('cleanDoc keeps a valid background color and ignores an invalid one', () => {
  const base = { layers: [{ id: 'base', name: 'Level', visible: true, locked: false }] };
  assert.equal(cleanDoc({ ...base, bg: '#123456' }).bg, '#123456');
  assert.equal(cleanDoc({ ...base, bg: 'none' }).bg, 'none');
  assert.equal(cleanDoc({ ...base, bg: 'red' }).bg, undefined);
});

test('the sample drawing passes whole through cleanDoc', () => {
  assert.equal(Object.keys(sampleDoc().objects).length, 6);
});

test('applyOp add / set / del', () => {
  const d = newDoc();
  assert.equal(applyOp(d, { k: 'add', o: rect() }), 'ok');
  assert.equal(applyOp(d, { k: 'set', id: 'a1', p: { x: 42 } }), 'ok');
  assert.equal(d.objects.a1.x, 42);
  assert.equal(applyOp(d, { k: 'set', id: 'a1', p: { w: -1 } }), 'bad');
  assert.equal(applyOp(d, { k: 'set', id: 'a1', p: { layer: 'nowhere' } }), 'bad');
  assert.equal(applyOp(d, { k: 'del', id: 'a1' }), 'ok');
  assert.equal(applyOp(d, { k: 'del', id: 'a1' }), 'gone');
  assert.equal(applyOp(d, { k: 'set', id: 'a1', p: { x: 1 } }), 'gone');
  assert.equal(applyOp(d, { k: 'nada' }), 'bad');
  assert.equal(applyOp(d, null), 'bad');
});

test('applyOp keeps the object limit while adding, deleting and replacing (counted without walking the drawing)', () => {
  const d = newDoc(), layer = d.layers[0].id;
  const add = (i) => applyOp(d, { k: 'add', o: rect({ id: 'o' + i, layer }) });
  const t = performance.now();
  for (let i = 0; i < MAX_OBJECTS; i++) assert.equal(add(i), 'ok');
  assert.ok(performance.now() - t < 5000, 'adding is not quadratic');
  assert.equal(add(MAX_OBJECTS), 'bad', 'full');
  assert.equal(add(5), 'ok', 'replacing an object that exists is not a new one');
  assert.equal(applyOp(d, { k: 'del', id: 'o7' }), 'ok');
  assert.equal(applyOp(d, { k: 'del', id: 'o7' }), 'gone');
  assert.equal(add(MAX_OBJECTS), 'ok', 'room for one again');
  assert.equal(add(MAX_OBJECTS + 1), 'bad');
  // objects removed behind applyOp's back: at the limit it counts again
  delete d.objects.o8;
  assert.equal(add(MAX_OBJECTS + 1), 'ok');
  assert.equal(Object.keys(d.objects).length, MAX_OBJECTS);
});

test('applyOp with levels: create, move, delete (deletes its objects along)', () => {
  const d = newDoc();
  assert.equal(applyOp(d, { k: 'ladd', l: { id: 'top', name: 'Level', visible: true, locked: false }, at: 0 }), 'ok');
  assert.deepEqual(d.layers.map((l) => l.id), ['top', 'base']);
  assert.equal(applyOp(d, { k: 'add', o: rect({ layer: 'top' }) }), 'ok');
  assert.equal(applyOp(d, { k: 'lmove', id: 'top', to: 5 }), 'ok');
  assert.deepEqual(d.layers.map((l) => l.id), ['base', 'top']);
  assert.equal(applyOp(d, { k: 'lset', id: 'top', p: { visible: false } }), 'ok');
  assert.equal(d.layers[1].visible, false);
  assert.equal(applyOp(d, { k: 'ldel', id: 'top' }), 'ok');
  assert.equal(d.objects.a1, undefined);
  assert.equal(applyOp(d, { k: 'ldel', id: 'base' }), 'bad'); // the last level stays
});

test('applyOp dset: drawing background, and "" goes back to the default', () => {
  const d = newDoc();
  assert.equal(applyOp(d, { k: 'dset', p: { bg: '#000000' } }), 'ok');
  assert.equal(d.bg, '#000000');
  assert.equal(applyOp(d, { k: 'dset', p: { bg: '' } }), 'ok');
  assert.equal(d.bg, undefined);
  assert.equal(applyOp(d, { k: 'dset', p: { cor: 1 } }), 'bad');
});
