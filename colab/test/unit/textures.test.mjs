// Texture patterns (textures.js): drawn once over the shape, seeded, capped, exported in every format.
// The tests use the light "pre-deploy" detail (fewer pieces): fast, and the same code paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTURES, TONAL, setTextureDetail, textureDetail, textureTree } from '../../public/textures.js';
import { cleanDoc, cleanObject, spec, toSVG } from '../../public/shared.js';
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
  // (ink: for dots, the sum of their areas; for lines, the drawn length of each path times its line width)
  const dots = (d) => [...d.matchAll(/a([\d.]+) /g)].reduce((s, m) => s + (+m[1]) ** 2 / 2, 0);
  const ink = (t) => t.tree.reduce((s, [, a]) => s + (/a/.test(a.d) ? dots(a.d) : a.d.length * (a.stroke && a.stroke !== 'none' ? +a['stroke-width'] : 1)), 0);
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
  // bent by a lens, a surface and pattern noise: still the same tile after a move (made in the box's own space),
  // only its place changes
  const bent = { ...d.objects.t1, pnz: 0.3, sf: [0, 0.3, 40, 5, 0, 0], wp: [2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2] };
  const b1 = pat(bent), b2 = pat({ ...bent, x: 310.37, y: 51.2 });
  assert.ok(b1.bent && b2.bent);
  assert.equal(b1.tree, b2.tree, 'moving reuses the bent tile');
  const at = (p) => p.a.patternTransform.match(/-?[\d.]+/g).map(Number);
  assert.ok(Math.abs(at(b2)[0] - at(b1)[0] - 300.37) < 0.01 && Math.abs(at(b2)[1] - at(b1)[1] - 31.2) < 0.01, 'shifted with the shape');
});

test('a curve with a pattern under a lens, a surface and pattern noise is drawn (Convert to shape made one: an error), and its bent pattern is kept while it only moves', () => {
  const nodes = [100, 0, 100, 0, 100, 55, 200, 100, 200, 45, 200, 155, 100, 200, 155, 200, 45, 200, 0, 100, 0, 155, 0, 45];
  const c = cleanObject({ id: 'cv', type: 'bezier', layer: 'base', nodes, closed: true, x: 0, y: 0, w: 200, h: 200, z: 1, dash: 'solid', op: 1, stroke: '#000000', fill: '#ffffff', sw: 1, hatch: 'zig', hgap: 20, hcol: '#000000',
    pnz: 0.3, sf: [0, 0.5, 17, 5, 0, 0], wp: [2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2] });
  assert.ok(c, 'a valid curve');
  const pat = (q) => spec(q).els.find((e) => e.tag === 'pattern');
  const p1 = pat(c), p2 = pat({ ...c, x: 120.25, y: 31.5, nodes: nodes.map((v, i) => v + (i % 2 ? 31.5 : 120.25)) });
  assert.ok(p1.bent && p2.bent);
  assert.equal(p1.tree, p2.tree, 'moving reuses the bent tile');
  assert.notEqual(pat({ ...c, nodes: nodes.map((v, i) => (i === 0 ? v + 30 : v)) }).tree, p1.tree, 'another outline, bent again');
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

test('a texture resized with its spacing keeps its look: the same pieces, scaled (no new layout)', () => {
  // (weave: a thread is never closer than 2.5 px to the next, so a small weave has fewer threads in each square)
  for (const kind of TEXTURES.filter((k) => k !== 'weave')) {
    const a = textureTree(kind, { box: { x: 0, y: 0, w: 100, h: 70 }, g: 5, color: '#000000', seed: 4 });
    const b = textureTree(kind, { box: { x: 0, y: 0, w: 200, h: 140 }, g: 10, color: '#000000', seed: 4 });
    assert.equal(a.pieces, b.pieces, kind);
  }
});

test('a hatching keeps its offset within one period (it used to grow on each resize until resizing was refused)', async () => {
  const { wrapOffset } = await import('../../public/shared.js');
  assert.equal(wrapOffset({ hatch: 'vert', hgap: 30.56 }, 96700.67), Math.round((96700.67 % 30.56) * 100) / 100);
  assert.ok(wrapOffset({ hatch: 'vert', hgap: 10 }, -3) === 7);
  assert.equal(wrapOffset({ hatch: 'voronoi', hgap: 10 }, 1234), 1234); // a texture doesn't repeat: kept
});

test('noise on the pattern only: bends the pattern, not the outline; at 0 the files are as without it', () => {
  const base = { id: 'n1', type: 'rect', layer: 'base', x: 0, y: 0, w: 120, h: 90, stroke: '#000000', fill: '#ffffff', sw: 1, hatch: 'vert', hcol: '#1c3d7a', hgap: 10, z: 1 };
  const plain = toSVG(docWith(base));
  assert.equal(toSVG(docWith({ ...base, pnz: 0 })), plain);
  const noisy = docWith({ ...base, pnz: 0.6 });
  assert.equal(noisy.objects.n1.pnz, 0.6);
  const s = spec(noisy.objects.n1), outline = s.els.find((e) => e.tag === 'rect' && !e.defs);
  assert.deepEqual([outline.a.x, outline.a.y, outline.a.width, outline.a.height], [0, 0, 120, 90]);
  assert.ok(s.els.some((e) => e.tag === 'pattern' && e.bent), 'the pattern is bent');
  for (const f of [toPDF, toEPS, toTikZ]) assert.ok(f(noisy).length > 0);
});
