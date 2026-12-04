// Specific export cases found in the full test of 2026-11-29 (all exports
// compared with the screen). Each test is a bug that has already happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { boxCenter, cleanDoc, flipPatch, imageMesh, lensOf, localBox, rotatePoint, spec, toSVG } from '../../public/shared.js';
import { presetWarp } from '../../public/warp.js';
import { formulaPieces, toEPS, toPDF, toPSfrag, toTikZ } from '../../public/export.js';
import { remapHolds } from '../../public/connect.js';

const one = (o, extra = {}) => cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, ...o } }, ...extra });

test('EPS: a stroke with opacity 0 is not painted (before, a paper-colored outline came out on top of the fill)', () => {
  const rect = { type: 'rect', x: 0, y: 0, w: 100, h: 60, stroke: '#ff0000', sw: 6, fill: '#00ff00' };
  assert.doesNotMatch(toEPS(one({ ...rect, so: 0 })), / d stroke\n/);
  assert.match(toEPS(one({ ...rect, so: 0.5 })), / d stroke\n/);
  // and the fill is still there
  assert.match(toEPS(one({ ...rect, so: 0 })), /rg fill\n/);
});

test('PSfrag: invisible text (opacity 0) does not become a tag', () => {
  const t = { type: 'text', x: 10, y: 40, size: 20, text: 'oculto', stroke: '#000000', fill: 'none' };
  assert.match(toPSfrag(one(t)).tex, /\\psfrag\{tx1\}/);
  assert.doesNotMatch(toPSfrag(one({ ...t, so: 0 })).tex, /\\psfrag\{tx/);
});

test('TikZ: formula with a light background + pattern comes out in the pattern color (before it almost vanished, in the background color)', () => {
  const mj = { vb: [0, -700, 1200, 900], n: [['path', { d: 'M0 0L1000 0L1000 -600L0 -600Z' }, []]] };
  const f = { type: 'tex', x: 10, y: 10, size: 30, tex: 'E = mc^2', mj, fill: '#e7f5ff', hatch: 'cross', hgap: 4, hcol: '#1864ab', stroke: '#1864ab', ow: 0.01 };
  const s = toTikZ(cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, ...f } } }));
  assert.match(s, /text=\{rgb,255:red,24;green,100;blue,171\}[^\n]*E = mc\^2/);
  // light background and dark outline, no pattern: the outline color
  const g = toTikZ(cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, ...f, hatch: 'solid', hcol: '', fill: '#fff3bf', stroke: '#000000' } } }));
  assert.match(g, /text=\{rgb,255:red,0;green,0;blue,0\}[^\n]*E = mc\^2/);
});

// PNG RGBA 2×1: a half-transparent red pixel and an almost transparent one
function png2x1(a1, a2) {
  const crc = (b) => zlib.crc32(b);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td) >>> 0); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.from([0, 255, 0, 0, a1, 255, 0, 0, a2]);
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
function a85decode(s) {
  s = s.replace(/\s/g, '').replace(/~>$/, '');
  const out = [];
  for (let i = 0; i < s.length;) {
    if (s[i] === 'z') { out.push(0, 0, 0, 0); i++; continue; }
    const g = s.slice(i, i + 5); i += 5;
    const pad = 5 - g.length, q = (g + 'uuuu').slice(0, 5);
    let n = 0; for (const c of q) n = n * 85 + (c.charCodeAt(0) - 33);
    out.push(...[n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].slice(0, 4 - pad));
  }
  return Buffer.from(out);
}

test('EPS: the half-transparent edge of a PNG comes out mixed with the background, not in the raw color', () => {
  const d = cleanDoc({ v: 1, bg: '#ffffff', images: { im1: { d: png2x1(128, 60), w: 2, h: 1 } }, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, type: 'image', img: 'im1', x: 0, y: 0, w: 20, h: 10, stroke: 'none' } } });
  const eps = toEPS(d);
  const m = eps.match(/\/zI1 currentfile \/ASCII85Decode filter \/ReusableStreamDecode filter\n([\s\S]*?~>)/);
  assert.ok(m, 'image in the prologue');
  const rgb = zlib.inflateSync(a85decode(m[1]));
  // red with alpha 128 over white: (255, 127, 127), not (255, 0, 0)
  assert.deepEqual([...rgb.subarray(0, 3)], [255, 127, 127]);
  // the pixel with alpha 60 (23%) now goes into the mask (before only from 50%)
  const mk = eps.match(/\/zM1 currentfile \/ASCII85Decode filter \/ReusableStreamDecode filter\n([\s\S]*?~>)/);
  assert.equal(zlib.inflateSync(a85decode(mk[1]))[0] & 0xc0, 0xc0);
});

test('abrir um arquivo dentro do desenho: os conectores seguem os ids novos', () => {
  const ids = new Map([['r1', 'n1'], ['e1', 'n2']]);
  assert.deepEqual(remapHolds({ type: 'line', c1: ['r1', 1, 0.5, 0, 0], c2: ['e1'] }, ids), { type: 'line', c1: ['n1', 1, 0.5, 0, 0], c2: ['n2'] });
  // attached to an object that didn't come along: comes loose
  assert.deepEqual(remapHolds({ type: 'line', c1: ['zz'], c2: '' }, ids), { type: 'line', c1: '', c2: '' });
});

test('formula to shapes: the \\color{red} color comes as #rrggbb (with the name, the piece was refused and vanished)', () => {
  const mj = { vb: [0, -700, 2000, 900], n: [['g', { fill: 'red', stroke: 'red' }, [['path', { d: 'M0 0L500 0L500 -500Z' }, []]]], ['path', { d: 'M800 0L1500 0L1500 -500Z' }, []]] };
  const cols = formulaPieces({ type: 'tex', x: 0, y: 0, size: 30, tex: 'x', mj }).map((p) => p.color);
  assert.deepEqual(cols, ['#ff0000', null]);
});

test('TikZ: a text with formulas and a gradient comes out in the middle color, like a formula with the same style (before: the first color, often light)', () => {
  const mj = { vb: [0, -750, 1500, 1000], n: [['path', { d: 'M0 0L1000 0L1000 -600L0 -600Z' }, []]] };
  const style = { fill: '#ffd43b', grad: 'linear', fill2: '#e03131', stroke: 'none' };
  const text = toTikZ(one({ type: 'text', x: 10, y: 40, size: 30, font: 'serif', text: 'Gira $\\sqrt{2}$', tm: [{ s: '\\sqrt{2}', mj }], ...style }));
  const formula = toTikZ(one({ type: 'tex', x: 10, y: 10, size: 30, tex: '\\sqrt{2}', mj, ...style }));
  const color = (s) => s.match(/text=\{rgb,255:([^}]*)\}/)[1];
  assert.equal(color(text), color(formula));
  assert.match(text, /text=\{rgb,255:red,240;green,131;blue,54\}[^\n]*Gira/);
});

// an image under a lens: a mesh of triangles, each the image taken by its own affine map
const lensImageDoc = (extra = {}) => cleanDoc({ v: 1, images: { im1: { d: png2x1(255, 255), w: 2, h: 1 } }, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }],
  objects: { a: { id: 'a', layer: 'base', z: 1, type: 'image', img: 'im1', x: 0, y: 0, w: 200, h: 100, stroke: '#000000', sw: 2, wp: presetWarp('bulge', 4, 4, 0.8), ...extra } } });

test('an image bends with its lens: each mesh triangle takes its corners where the lens puts them', () => {
  const o = lensImageDoc().objects.a, mesh = imageMesh(o), map = lensOf(o).map;
  assert.ok(mesh.length >= 200, `${mesh.length} triangles`);
  // the first cell's corner (the image's top-left) goes where the lens takes it
  const m = mesh[0].m, P = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const [X, Y] = map(0, 0), [x, y] = P(0, 0);
  assert.ok(Math.hypot(X - x, Y - y) < 1e-6);
  // screen and SVG: the image once, used by every triangle; the frame bends too
  const s = spec(o, () => ({ href: 'data:x', w: 2, h: 1 }));
  const g = s.els.find((e) => e.tag === 'g' && e.tree);
  const uses = JSON.stringify(g.tree).match(/"use"/g) || [];
  assert.equal(uses.length, mesh.length);
  assert.equal((JSON.stringify(g.tree).match(/data:x/g) || []).length, 1, 'the image data once');
  assert.ok(s.els.some((e) => e.tag === 'path'), 'the frame is a bent path');
  assert.equal(imageMesh({ ...o, wp: [] }), null, 'no lens: no mesh');
});

test('a bent image in PDF, EPS and TikZ: one clipped, mapped image per triangle (the data once)', () => {
  const d = lensImageDoc(), n = imageMesh(d.objects.a).length;
  const out = toPDF(d, { compress: false }), pdf = typeof out === 'string' ? out : new TextDecoder('latin1').decode(out);
  assert.equal((pdf.match(/\/X\d+ Do/g) || []).length, n);
  assert.ok((pdf.match(/\/Subtype \/Image/g) || []).length <= 2, 'one image object (and its alpha mask)');
  const eps = toEPS(d);
  assert.equal((eps.match(/>> image\n/g) || []).length, n);
  const tikz = toTikZ(d, { files: [] });
  assert.equal((tikz.match(/\\includegraphics/g) || []).length, n);
  assert.equal((tikz.match(/\\clip /g) || []).length, n);
});

test('mirroring a bent image keeps the picture mirrored (the vertical mirror is a left-right one plus a half turn)', () => {
  const o = { ...lensImageDoc({ rot: 25 }).objects.a, wp: presetWarp('arc', 4, 4, 0.5).map((v, i) => (i > 1 ? v + (i % 7) * 0.01 : v)) };
  // where pixel (u, v) of the image lands in the drawing
  const W = (q, u, v) => { const x = q.x + (q.flip ? 1 - u : u) * q.w, y = q.y + v * q.h, [X, Y] = lensOf(q).map(x, y); return rotatePoint({ x: X, y: Y }, boxCenter(localBox(q)), q.rot || 0); };
  const c = boxCenter(localBox(o));
  for (const axis of ['x', 'y']) {
    const o2 = { ...o, ...flipPatch(o, axis, c) };
    for (const [u, v] of [[0.1, 0.2], [0.8, 0.3], [0.5, 0.9]]) {
      const a = W(o, u, v), b = W(o2, u, v), e = axis === 'x' ? { x: 2 * c.x - a.x, y: a.y } : { x: a.x, y: 2 * c.y - a.y };
      assert.ok(Math.hypot(e.x - b.x, e.y - b.y) < 1e-6, `${axis}: ${JSON.stringify([e, b])}`);
    }
  }
});

test('SVG file: images (plain and bent) link their picture with xlink:href, which Inkscape 1.2 reads (a plain href it ignores)', () => {
  const plain = toSVG(lensImageDoc({ wp: [] })), bent = toSVG(lensImageDoc());
  for (const svg of [plain, bent]) {
    assert.match(svg, /<svg [^>]*xmlns:xlink="http:\/\/www.w3.org\/1999\/xlink"/);
    assert.match(svg, /<image [^>]*xlink:href="data:image\/png;base64,/);
    assert.doesNotMatch(svg, /<(image|use)( [^>]*)? href="/);
  }
  assert.match(bent, /<use xlink:href="#wi-a"/);
});
