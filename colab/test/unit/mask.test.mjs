// Masks (2026-12-04): a shape with `mask` clips the other members of its group, in every export, after the
// lenses (the mask itself is not bent by its group's lens).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, bentByLens, cleanDoc, drawingBox, maskSegs, masksOf, sortedObjects, toSVG } from '../../public/shared.js';
import { presetWarp } from '../../public/warp.js';
import { toEPS, toPDF, toPSfrag, toTikZ } from '../../public/export.js';

const L = [{ id: 'base', name: 'Level', visible: true, locked: false }];
const doc = (objects) => cleanDoc({ v: 1, layers: L, objects: Object.fromEntries(objects.map((o, i) => [o.id, { layer: 'base', z: i + 1, stroke: '#000000', sw: 2, ...o }])) });
const pic = (extra = {}) => [
  { id: 'a', type: 'rect', x: 0, y: 0, w: 200, h: 100, fill: '#ff0000', group: 'g1' },
  { id: 'b', type: 'ellipse', x: 150, y: 50, w: 100, h: 100, fill: '#0000ff', group: 'g1/g2' },
  { id: 'm', type: 'ellipse', x: 50, y: 20, w: 100, h: 60, fill: '#00ff00', group: 'g1', mask: 'in', ...extra },
];

test('masksOf: a mask clips every member of its group, at any depth, but not itself or anyone outside', () => {
  const d = doc([...pic(), { id: 'c', type: 'rect', x: 0, y: 0, w: 10, h: 10 }]);
  assert.deepEqual(masksOf(d, d.objects.a).map((o) => o.id), ['m']);
  assert.deepEqual(masksOf(d, d.objects.b).map((o) => o.id), ['m']);
  assert.deepEqual(masksOf(d, d.objects.m), []);
  assert.deepEqual(masksOf(d, d.objects.c), []);
  // the index follows the ops: the mask switched off, then deleted
  applyOp(d, { k: 'set', id: 'm', p: { mask: '' } });
  assert.deepEqual(masksOf(d, d.objects.a), []);
  applyOp(d, { k: 'set', id: 'm', p: { mask: 'out' } });
  assert.deepEqual(masksOf(d, d.objects.a).map((o) => o.mask), ['out']);
  applyOp(d, { k: 'del', id: 'm' });
  assert.deepEqual(masksOf(d, d.objects.b), []);
});

test('nested masks: the outer one first; an inner mask is clipped by the outer one only', () => {
  const d = doc([...pic(), { id: 'n', type: 'rect', x: 160, y: 60, w: 40, h: 40, group: 'g1/g2', mask: 'out' }]);
  assert.deepEqual(masksOf(d, d.objects.b).map((o) => o.id), ['m', 'n']);
  assert.deepEqual(masksOf(d, d.objects.n).map((o) => o.id), ['m']);
});

test('the mask is never printed, even with its outline on (the outline is for the screen only)', () => {
  const ids = (d) => sortedObjects(d).get('base').map((o) => o.id);
  assert.deepEqual(ids(doc(pic())), ['a', 'b']);
  const d = doc(pic({ mks: true }));
  assert.deepEqual(ids(d), ['a', 'b']);
  const svg = toSVG(d);
  assert.doesNotMatch(svg, /#00ff00/, 'the mask\'s fill never shows');
  // every export is the same with the outline on or off
  const off = doc(pic());
  assert.equal(svg, toSVG(off));
  assert.equal(toEPS(d), toEPS(off));
  assert.equal(toTikZ(d), toTikZ(off));
});

test('maskSegs: the outline in drawing coordinates, turned with the shape; the lenses it carries bend it', () => {
  const d = doc(pic({ rot: 90 }));
  const xs = maskSegs(d.objects.m).flatMap((g) => g.filter((v, i) => i % 2 === 1));
  // a 100 × 60 oval turned a quarter about its middle (100, 50): 60 wide
  assert.ok(Math.abs(Math.min(...xs) - 70) < 0.01 && Math.abs(Math.max(...xs) - 130) < 0.01, JSON.stringify([Math.min(...xs), Math.max(...xs)]));
  const W = presetWarp('bulge', 4, 4, 0.8);
  const bent = { ...d.objects.m, rot: 0, gw: [['k1', 100, 50, 1, 1, 0, ...W]] };
  // a lens of a group around the masked one (its own group's lens never reaches it: see openLens) bends it
  assert.notDeepEqual(maskSegs(bent), maskSegs({ ...d.objects.m, rot: 0 }));
  assert.equal(bentByLens(bent), true);
  // a mask alone (Edit mask) can have its own lens: it is drawn bent and cuts bent
  const own = { ...d.objects.m, rot: 0, wp: W };
  assert.equal(bentByLens(own), true);
  assert.notDeepEqual(maskSegs(own), maskSegs({ ...d.objects.m, rot: 0 }));
});

test('SVG: each masked object is clipped (the inverted mask with the page as the outside, even-odd)', () => {
  const svg = toSVG(doc(pic()));
  assert.match(svg, /<clipPath id="mk-a-0" clipPathUnits="userSpaceOnUse"><path d="M150 50C/);
  assert.match(svg, /<g clip-path="url\(#mk-a-0\)">/);
  assert.match(svg, /clip-path="url\(#mk-b-0\)"/);
  const inv = toSVG(doc(pic({ mask: 'out' })));
  assert.match(inv, /clip-rule="evenodd"/);
  assert.match(inv, /d="M-1000000 -1000000H1000000V1000000H-1000000ZM150 50C/);
  // a turned object: the clip goes on a <g> around it, in the drawing's space (no transform on the clip path)
  const t = toSVG(doc([{ ...pic()[0], rot: 30 }, pic()[2]]));
  assert.match(t, /<defs><clipPath id="mk-a-0"[^>]*><path d="[^"]+" clip-rule="nonzero"\/><\/clipPath><\/defs><g clip-path="url\(#mk-a-0\)"><g transform="rotate\(30 100 50\)">/);
});

test('SVG: nested masks wrap the object in one <g clip-path> per mask, outer first (no clip-path on a clipPath, which Inkscape and librsvg ignore)', () => {
  const svg = toSVG(doc([...pic(), { id: 'n', type: 'rect', x: 160, y: 60, w: 40, h: 40, group: 'g1/g2', mask: 'out' }]));
  assert.doesNotMatch(svg, /<clipPath[^>]* clip-path=/);
  assert.match(svg, /<g clip-path="url\(#mk-b-0\)"><g clip-path="url\(#mk-b-1\)"><ellipse /);
  assert.match(svg, /<clipPath id="mk-b-1"[^>]*><path d="M-1000000 [^"]+" clip-rule="evenodd"/);
});

test('PDF, EPS and TikZ clip with the mask (W n / clip / \\clip; inverted: W* n / eoclip / even odd rule)', () => {
  const d = doc(pic()), inv = doc(pic({ mask: 'out' }));
  assert.match(toPDF(d, { compress: false }), /W n\n/);
  assert.match(toPDF(inv, { compress: false }), /W\* n\n/);
  assert.match(toEPS(d), /\nclip newpath\n/);
  assert.match(toEPS(inv), /\neoclip newpath\n/);
  const tz = toTikZ(d);
  assert.equal((tz.match(/\\clip /g) || []).length, 2, 'one clip per masked object');
  assert.match(toTikZ(inv), /\\begin\{scope\}\[even odd rule\]\n\s*\\clip /);
  // PSfrag: a masked text stays drawn (and clipped) in the EPS
  const tx = doc([...pic(), { id: 't', type: 'text', x: 20, y: 40, size: 20, text: 'cut', fill: 'none', group: 'g1' }]);
  const ps = toPSfrag(tx);
  assert.doesNotMatch(ps.tex, /\\psfrag\{tx1\}\{[^}]*cut/);
  assert.match(ps.eps, /clip newpath/);
});

test('the export box shrinks to a positive mask', () => {
  const plain = drawingBox(doc(pic({ mask: '' })), 0), masked = drawingBox(doc(pic()), 0), inv = drawingBox(doc(pic({ mask: 'out' })), 0);
  assert.ok(masked.w < plain.w && masked.h < plain.h, JSON.stringify({ plain, masked }));
  assert.ok(masked.x >= 49 && masked.x + masked.w <= 152, JSON.stringify(masked));
  assert.deepEqual(inv, drawingBox(doc(pic({ mask: '', group: 'zz' })), 0));
});

test('save and load keep the mask (cleanDoc accepts it; a bad value is refused)', () => {
  const d = doc(pic({ mks: true }));
  const back = cleanDoc(JSON.parse(JSON.stringify(d)));
  assert.equal(back.objects.m.mask, 'in');
  assert.equal(back.objects.m.mks, true);
  assert.equal(applyOp(back, { k: 'set', id: 'm', p: { mask: 'sideways' } }), 'bad');
});
