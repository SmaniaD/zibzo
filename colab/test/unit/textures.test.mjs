// Texture patterns (textures.js): drawn once over the shape, seeded, capped, exported in every format.
// The tests use the light "pre-deploy" detail (fewer pieces): fast, and the same code paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTURES, TONAL, setTextureDetail, textureDetail, textureTree } from '../../public/textures.js';
import { cleanDoc, spec, toSVG } from '../../public/shared.js';
import { toEPS, toPDF, toPSfrag, toTikZ } from '../../public/export.js';

setTextureDetail('lite');
const box = { x: 10, y: 20, w: 200, h: 120 };

test('runs in the light pre-deploy detail', () => {
  assert.equal(textureDetail(), 'lite');
});

test('every texture draws pieces over the box, the same for the same seed and different for another', () => {
  for (const k of TEXTURES) {
    const a = textureTree(k, { box, g: 8, color: '#336699', seed: 4 });
    const b = textureTree(k, { box, g: 8, color: '#336699', seed: 4 });
    const c = textureTree(k, { box, g: 8, color: '#336699', seed: 5 });
    assert.ok(a.pieces > 0 && a.tree.length > 0, `${k} draws something`);
    assert.deepEqual(a.tree, b.tree, `${k} is repeatable`);
    if (!['weave', 'halftone', 'engrave'].includes(k)) assert.notDeepEqual(a.tree, c.tree, `${k} changes with the seed`);
    // the tile covers the box (and a margin around it)
    assert.ok(a.x <= box.x && a.y <= box.y && a.x + a.side >= box.x + box.w && a.y + a.side >= box.y + box.h, `${k} covers the box`);
    assert.ok(!JSON.stringify(a.tree).includes('NaN'), `${k} has no NaN`);
  }
});

test('the number of pieces stays bounded on a huge shape with a fine grain', () => {
  for (const k of TEXTURES) {
    const t = textureTree(k, { box: { x: 0, y: 0, w: 5000, h: 4000 }, g: 2, color: '#000000', seed: 1 });
    assert.ok(t.pieces < 2000, `${k}: ${t.pieces} pieces`);
  }
});

test('the tonal textures put more ink where the light and shade is darker', () => {
  // (ink: the drawn length of each path, times its line width for lines)
  const ink = (t) => t.tree.reduce((s, [, a]) => s + a.d.length * (a.stroke && a.stroke !== 'none' ? +a['stroke-width'] : 1), 0);
  for (const k of TONAL) {
    const light = textureTree(k, { box, g: 6, seed: 2, tone: () => 0.1 });
    const dark = textureTree(k, { box, g: 6, seed: 2, tone: () => 0.9 });
    assert.ok(ink(dark) > ink(light), `${k}: darker has more`);
  }
});

const docWith = (o) => cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { [o.id]: o } });

test('a shape with a texture: one pattern tile over it, kept while it only moves; seed kept by cleanDoc', () => {
  const o = { id: 't1', type: 'rect', layer: 'base', x: 10, y: 20, w: 200, h: 120, stroke: '#000000', fill: '#ffffff', sw: 1, hatch: 'leather', hcol: '#8b5a2b', hgap: 9, hsd: 7, z: 1 };
  const d = docWith(o);
  assert.equal(d.objects.t1.hatch, 'leather');
  assert.equal(d.objects.t1.hsd, 7);
  const pat = (q) => spec(q).els.find((e) => e.tag === 'pattern');
  const p1 = pat(d.objects.t1), p2 = pat({ ...d.objects.t1, x: 300, y: 50 });
  assert.ok(p1.tex && +p1.a.width >= 200);
  assert.equal(p1.tree, p2.tree, 'moving reuses the same texture');
  assert.notEqual(pat({ ...d.objects.t1, hsd: 8 }).tree, p1.tree, 'another seed, another texture');
});

test('textures export in every format (SVG, PDF, EPS, TikZ, PSfrag), with light and shade and under a lens', () => {
  const objects = {};
  TEXTURES.forEach((k, i) => {
    objects['o' + i] = { id: 'o' + i, type: i % 3 === 1 ? 'ellipse' : 'rect', layer: 'base', x: (i % 5) * 90, y: Math.floor(i / 5) * 90, w: 80, h: 70, stroke: '#1e1e1e', sw: 1, fill: '#ffffff', hatch: k, hcol: '#2b5d8b', hgap: 6, ...(i % 2 ? { hlum: 0.8, hlk: 'linear' } : {}), ...(i % 4 === 3 ? { wp: [2, 2, 0, 0, 0.1, 0.05, 0, 0, -0.1, 0.1] } : {}), z: i + 1 };
  });
  const d = cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects });
  const svg = toSVG(d), pdf = toPDF(d, { compress: false }), eps = toEPS(d), tikz = toTikZ(d, { standalone: true }), psf = toPSfrag(d);
  for (const [name, out] of [['svg', svg], ['pdf', pdf], ['eps', eps], ['tikz', tikz]]) {
    const s = typeof out === 'string' ? out : new TextDecoder('latin1').decode(out);
    assert.ok(!/NaN|undefined|Infinity/.test(s), `${name} has no broken numbers`);
    assert.ok(s.length < 4e6, `${name} stays small: ${(s.length / 1e6).toFixed(2)} MB`);
  }
  assert.ok(svg.includes('<pattern'), 'the SVG has the texture tiles');
  assert.ok(!/too dense/.test(tikz), 'TikZ draws every texture');
  assert.ok(psf);
});

test('a texture covers the whole shape whatever the pattern offset (no seam where the tile repeats)', async () => {
  const { textureOf } = await import('../../public/shared.js');
  for (const [hox, hoy] of [[0, 0], [140, 90], [-300, 40]]) {
    const o = { id: 'a', type: 'rect', x: 100, y: 50, w: 400, h: 300, hatch: 'voronoi', hgap: 12, hox, hoy };
    const t = textureOf(o, 'voronoi', '#000000');
    const X = t.x + hox, Y = t.y + hoy; // where spec puts the tile
    assert.ok(X <= 100 && Y <= 50 && X + t.side >= 500 && Y + t.side >= 350, `offset ${hox}, ${hoy}`);
  }
});
