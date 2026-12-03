// Buttons that travel with the drawing (kit): style and object buttons stored in the document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, cleanDoc, cleanKit, isKitKey, kitEntries, kitKey, newDoc } from '../../public/shared.js';
import { repoFile } from '../../public/github.js';

const style = { s: { stroke: '#ff0000', sw: 3, dash: 'solid', op: 1 }, a: ['stroke', 'sw'] };
const rect = { id: 'r1', type: 'rect', layer: 'base', x: 0, y: 0, w: 10, h: 10 };
const pic = { id: 'p1', type: 'image', layer: 'base', x: 0, y: 0, w: 4, h: 4, img: 'imabc' };
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('kitKey depends only on the content: same button, same key; other content, other key', () => {
  const k = kitKey('sb', style);
  assert.ok(isKitKey(k) && k.startsWith('sb_'));
  assert.equal(kitKey('sb', JSON.parse(JSON.stringify(style))), k);
  assert.equal(kitKey('sb', { s: { op: 1, dash: 'solid', sw: 3, stroke: '#ff0000' }, a: ['stroke', 'sw'] }), k); // key order
  assert.notEqual(kitKey('sb', { ...style, a: ['stroke'] }), k);
  // the thumbnail doesn't count, the cleaned objects do
  assert.equal(kitKey('ob', { objs: [rect], th: PNG }), kitKey('ob', { objs: [rect], th: '' }));
  const v = cleanKit('ob', { objs: [rect], th: PNG });
  assert.equal(kitKey('ob', v), kitKey('ob', cleanKit('ob', v))); // cleaning twice changes nothing
});

test('cleanKit refuses broken entries', () => {
  assert.equal(cleanKit('sb', { s: 'x', a: [] }), null);
  assert.equal(cleanKit('sb', { s: {}, a: [1] }), null);
  assert.equal(cleanKit('ob', { objs: [] }), null);
  assert.equal(cleanKit('ob', { objs: [{ id: 'x', type: 'nope' }] }), null);
  assert.equal(cleanKit('ob', { objs: [rect], th: 'javascript:alert(1)' }).th, '');
  assert.equal(cleanKit('xx', style), null);
});

test('dset adds and removes kit entries; invalid ones are refused', () => {
  const doc = newDoc(), k = kitKey('sb', style);
  assert.equal(applyOp(doc, { k: 'dset', p: { [k]: style } }), 'ok');
  assert.deepEqual(kitEntries(doc), [k]);
  assert.equal(applyOp(doc, { k: 'dset', p: { [k]: { s: 5 } } }), 'bad');
  assert.equal(applyOp(doc, { k: 'dset', p: { [k]: '' } }), 'ok');
  assert.deepEqual(kitEntries(doc), []);
});

test('cleanDoc keeps the kit and the images object buttons use', () => {
  const kb = kitKey('ob', { objs: [pic] }), ks = kitKey('sb', style);
  const raw = { ...newDoc(), [ks]: style, [kb]: { objs: [pic], th: '' }, sb_bad: { s: 1 }, images: { imabc: { d: PNG, w: 1, h: 1 }, imzzz: { d: PNG, w: 1, h: 1 } } };
  const doc = cleanDoc(raw);
  assert.deepEqual(kitEntries(doc).sort(), [kb, ks].sort());
  assert.ok(doc.images.imabc);
  assert.equal(doc.images.imzzz, undefined);
});

test('repoFile (GitHub/Dropbox) carries tilings, kit and the kit images, and reads back the same', () => {
  const kb = kitKey('ob', { objs: [pic] }), ks = kitKey('sb', style);
  const doc = cleanDoc({ ...newDoc(), t_a1: { g: 'p4m', a: 100 }, [ks]: style, [kb]: { objs: [pic], th: '' }, images: { imabc: { d: PNG, w: 1, h: 1 } } });
  const back = cleanDoc(JSON.parse(repoFile('room', doc, '2026-12-02T00:00:00Z')).doc);
  assert.deepEqual(back, doc);
  assert.ok(back.t_a1 && back[ks] && back[kb] && back.images.imabc);
});

test('an old file without kit still opens the same', () => {
  const doc = cleanDoc({ ...newDoc(), objects: { r1: rect } });
  assert.deepEqual(kitEntries(doc), []);
  assert.ok(doc.objects.r1);
});

test('an object button carries the tilings its objects use, and they count in its key', () => {
  const tiled = { ...rect, hatch: 'tile', htl: 'tA' };
  const motif = [{ id: 'm1', type: 'ellipse', layer: 'base', tl: 'tA', x: 0, y: 0, w: 5, h: 5, fill: '#ff0000' }];
  const v = cleanKit('ob', { objs: [tiled], th: '', tiles: [{ id: 'tA', def: { g: 'p4', a: 100 }, motif }] });
  assert.equal(v.tiles.length, 1);
  assert.equal(v.tiles[0].motif[0].fill, '#ff0000');
  const k = kitKey('ob', v);
  assert.equal(kitKey('ob', cleanKit('ob', v)), k);
  assert.notEqual(kitKey('ob', { ...v, tiles: [{ ...v.tiles[0], motif: [{ ...motif[0], fill: '#00ff00' }] }] }), k); // the motif changed
  assert.equal(kitKey('ob', { objs: [rect] }), kitKey('ob', { objs: [rect], tiles: [] })); // no tilings: the old key
  assert.equal(cleanKit('ob', { objs: [tiled], tiles: [{ id: 'bad id', def: { g: 'p4' }, motif: [] }] }), null);
  assert.equal(cleanKit('ob', { objs: [tiled], tiles: 'x' }), null);
  const doc = newDoc();
  assert.equal(applyOp(doc, { k: 'dset', p: { [k]: v } }), 'ok');
  assert.deepEqual(cleanDoc(doc)[k].tiles, v.tiles);
});

test('a tiling button in the kit is only a reference to the tiling id', () => {
  const v = cleanKit('tb', { id: 'tA', def: { g: 'p4' }, motif: [] });
  assert.deepEqual(v, { id: 'tA' }); // nothing of the tiling itself
  const k = kitKey('tb', v);
  assert.ok(isKitKey(k) && k.startsWith('tb_'));
  assert.equal(kitKey('tb', { id: 'tA' }), k);
  assert.notEqual(kitKey('tb', { id: 'tB' }), k);
  assert.equal(cleanKit('tb', { id: 'bad id' }), null);
  const doc = newDoc();
  assert.equal(applyOp(doc, { k: 'dset', p: { [k]: v } }), 'ok');
  assert.deepEqual(cleanDoc(doc)[k], { id: 'tA' });
});
