// O modelo do documento (shared.js): o que entra, o que é recusado e como as ops mudam o desenho.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, cleanDoc, cleanObject, cleanPatch, newDoc } from '../../public/shared.js';
import { sampleDoc } from './fixtures.mjs';

const rect = (extra = {}) => ({ id: 'a1', type: 'rect', layer: 'base', x: 0, y: 0, w: 10, h: 10, ...extra });

test('cleanObject aceita um retângulo e completa os valores padrão', () => {
  const o = cleanObject(rect());
  assert.equal(o.stroke, '#1e1e1e');
  assert.equal(o.fill, 'none');
  assert.equal(o.sw, 4);
  assert.equal(o.dash, 'solid');
});

test('cleanObject recusa objeto sem campo obrigatório, tipo desconhecido ou valor inválido', () => {
  assert.equal(cleanObject({ id: 'a1', type: 'rect', layer: 'base', x: 0, y: 0, w: 10 }), null);
  assert.equal(cleanObject(rect({ type: 'triangle' })), null);
  assert.equal(cleanObject(rect({ w: -5 })), null);
  assert.equal(cleanObject(rect({ sw: 1e9 })), null);
  assert.equal(cleanObject(rect({ layer: undefined })), null);
});

test('cleanObject joga fora campos que o tipo não tem', () => {
  const o = cleanObject(rect({ hacker: '<script>' }));
  assert.equal(o.hacker, undefined);
});

test('cleanPatch só deixa passar propriedades válidas do tipo', () => {
  assert.deepEqual(cleanPatch('rect', { x: 5, rr: 3 }), { x: 5, rr: 3 });
  assert.equal(cleanPatch('rect', { text: 'oi' }), null);
  assert.equal(cleanPatch('rect', {}), null);
});

test('cleanDoc devolve um desenho vazio para lixo e filtra objetos ruins', () => {
  assert.deepEqual(cleanDoc(null), newDoc());
  assert.deepEqual(cleanDoc({ layers: 'x' }), newDoc());
  const d = cleanDoc({
    layers: [{ id: 'base', name: 'Level', visible: true, locked: false }],
    objects: { a1: rect(), a2: rect({ id: 'a2', layer: 'nowhere' }), a3: rect({ id: 'outro' }) },
  });
  assert.deepEqual(Object.keys(d.objects), ['a1']);
});

test('cleanDoc guarda a cor de fundo válida e ignora a inválida', () => {
  const base = { layers: [{ id: 'base', name: 'Level', visible: true, locked: false }] };
  assert.equal(cleanDoc({ ...base, bg: '#123456' }).bg, '#123456');
  assert.equal(cleanDoc({ ...base, bg: 'none' }).bg, 'none');
  assert.equal(cleanDoc({ ...base, bg: 'red' }).bg, undefined);
});

test('o desenho de exemplo passa inteiro pelo cleanDoc', () => {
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

test('applyOp com níveis: criar, mover, apagar (apaga os objetos dele junto)', () => {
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
  assert.equal(applyOp(d, { k: 'ldel', id: 'base' }), 'bad'); // o último nível fica
});

test('applyOp dset: fundo do desenho, e "" volta ao padrão', () => {
  const d = newDoc();
  assert.equal(applyOp(d, { k: 'dset', p: { bg: '#000000' } }), 'ok');
  assert.equal(d.bg, '#000000');
  assert.equal(applyOp(d, { k: 'dset', p: { bg: '' } }), 'ok');
  assert.equal(d.bg, undefined);
  assert.equal(applyOp(d, { k: 'dset', p: { cor: 1 } }), 'bad');
});
