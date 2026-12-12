// Importing drawings from other programs (public/import/): SVG, PDF and xfig become editable zibzo objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { cleanDoc, toSVG } from '../../public/shared.js';
import { toPDF } from '../../public/export.js';
import { dashFor, finish, fontFor, orientForEvenOdd, parseColor, parsePathData, LAYER } from '../../public/import/common.js';
import { importSVG, parseXML } from '../../public/import/svg.js';
import { importFig } from '../../public/import/fig.js';
import { importPDF } from '../../public/import/pdf.js';
import { dataURLSize, importVector, vectorKind } from '../../public/import/index.js';
import { sampleDoc } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(new URL(import.meta.url).pathname);
const PDFJS = path.dirname(require.resolve('pdfjs-dist/package.json')) + '/';
const pdfLib = () => import(PDFJS + 'legacy/build/pdf.mjs');
const fixture = (n) => fs.readFileSync(path.join(HERE, 'import', n));
// every imported object must survive the document cleaner (the same check the editor and the server make)
const asDoc = (objs, levels = null) => cleanDoc({ v: 1, layers: [{ id: LAYER, name: 'L', visible: true, locked: false }, ...(levels || []).map((l) => ({ id: l.key, name: l.name, visible: true, locked: false }))], objects: Object.fromEntries(finish(objs, { wrap: !levels }).map((o) => [o.id, o])) });

test('SVG path data: every command becomes cubic pieces', () => {
  const subs = parsePathData('M10 10 h10 v10 H10 z m30 0 q 5 -10 10 0 t 10 0 c 0 5 5 5 5 0 s 5 -5 5 0 a5 5 0 0 1 10 0');
  assert.equal(subs.length, 2);
  assert.equal(subs[0].closed, true);
  assert.equal(subs[0].segs.length, 3);
  assert.deepEqual(subs[1].pts[0], [40, 10]);
  const end = subs[1].segs.at(-1).slice(4, 6);
  assert.ok(Math.abs(end[0] - 80) < 1e-9 && Math.abs(end[1] - 10) < 1e-9, `arc ends at ${end}`);
});

test('colors, dashes and fonts map onto zibzo', () => {
  assert.deepEqual(parseColor('#abc'), { c: '#aabbcc', a: 1 });
  assert.equal(parseColor('rgb(255, 0, 0)').c, '#ff0000');
  assert.equal(parseColor('rgba(0,0,255,0.5)').a, 0.5);
  assert.equal(parseColor('steelblue').c, '#4682b4');
  assert.equal(parseColor('hsl(120, 100%, 25%)').c, '#008000');
  assert.equal(dashFor([6, 6], 2).dash, 'dash');
  assert.equal(dashFor([0, 2.2], 1, 'round').dash, 'dot');
  assert.equal(dashFor([8, 4, 0, 4], 1, 'round').dash, 'dashdot');
  assert.deepEqual(dashFor(null, 2), {});
  assert.deepEqual(fontFor('Times New Roman', 'bold'), { font: 'serif', bold: true });
  assert.deepEqual(fontFor('ABCDEF+CMR10'), { font: 'lmodern' });
  assert.deepEqual(fontFor('Helvetica-Oblique'), { font: 'sans', italic: true });
  assert.deepEqual(fontFor('Courier'), { font: 'mono' });
});

test('even-odd holes are turned against their outline (zibzo fills non-zero)', () => {
  const [outer, hole] = orientForEvenOdd(parsePathData('M0 0h100v100h-100z M25 25h50v50h-50z'));
  const area = (s) => { let a = 0, [px, py] = s.pts[0]; for (const g of s.segs) { a += px * g[5] - g[4] * py; [px, py] = [g[4], g[5]]; } return a; };
  assert.ok(Math.sign(area(outer)) !== Math.sign(area(hole)));
});

test('the small XML reader keeps attributes, entities and CDATA', () => {
  const r = parseXML('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg a="1&amp;2"><style><![CDATA[.c{fill:red}]]></style><g/></svg>');
  const svg = r.kids.find((k) => k.name === 'svg');
  assert.equal(svg.attrs.a, '1&2');
  assert.equal(svg.kids[0].kids[0].text, '.c{fill:red}');
});

test('SVG: shapes, gradients, dashes, markers, <use>, text and CSS become zibzo objects', () => {
  const r = importSVG(fixture('sample.svg').toString('utf8'));
  const doc = asDoc(r.objs);
  const objs = Object.values(doc.objects);
  assert.equal(objs.length, r.objs.length, 'all objects valid');
  const by = (t) => objs.filter((o) => o.type === t);
  // 120mm wide: 1 user unit = 96/25.4 px
  const k = 96 / 25.4;
  const rect = by('rect')[0];
  assert.ok(rect && Math.abs(rect.x - 5 * k) < 0.05 && Math.abs(rect.w - 30 * k) < 0.05);
  assert.equal(rect.grad, 'linear');
  assert.equal(rect.fill, '#ffd43b');
  assert.equal(rect.fill2, '#e03131');
  const ell = by('ellipse');
  assert.equal(ell.length, 2, 'circle and ellipse');
  assert.ok(ell.some((o) => o.grad === 'radial'));
  const rot = ell.find((o) => o.rot);
  assert.ok(rot && Math.abs(rot.rot - 20) < 0.01 && rot.fill === '#1971c2', 'class style + rotation');
  const curve = objs.find((o) => o.type === 'bezier' && !o.closed);
  assert.equal(curve.dash, 'dash');
  assert.equal(curve.stroke, '#800080');
  const arrow = by('line').find((o) => o.h2);
  assert.equal(arrow.h2, 'tri');
  const frame = objs.find((o) => o.type === 'bezier' && o.parts?.length === 2);
  assert.equal(frame.fill, '#ffa500', 'even-odd square with a hole');
  const star = objs.find((o) => o.type === 'bezier' && o.fill === '#ffd700');
  assert.ok(star && star.x > 90 * k, '<use> placed at its x/y');
  const texts = by('text');
  assert.deepEqual(texts.map((t) => t.text).sort(), ['Hello bold world', 'centered']);
  assert.equal(texts.find((t) => t.text === 'centered').font, 'sans');
  assert.equal(texts.find((t) => t.text.startsWith('Hello')).font, 'serif');
  const tri = objs.find((o) => o.fill === '#008080');
  assert.ok(Math.abs(tri.op - 0.5) < 1e-6, 'group opacity');
  assert.ok(toSVG(doc).includes('<path'), 'exports');
});

test('SVG: an embedded PNG becomes an image placeholder with its placement', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAEUlEQVR42mP8z8DwnwEIGGEMAD0bA/0jd3NfAAAAAElFTkSuQmCC';
  assert.deepEqual(dataURLSize(png), { w: 2, h: 3 });
  const r = importSVG(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100"><image x="10" y="20" width="40" height="60" xlink:href="${png}"/></svg>`);
  assert.equal(r.objs[0].type, '#image');
  assert.deepEqual(r.objs[0].M, [40, 0, 0, 60, 10, 20]);
});

test('xfig: objects, colors, fills, patterns, arrows, compounds and depth', () => {
  const r = importFig(fixture('sample.fig').toString('latin1'));
  const doc = asDoc(r.objs, r.levels);
  const objs = Object.values(doc.objects);
  assert.equal(objs.length, r.objs.length, 'all objects valid');
  const K = 96 / 1200;
  // depths 50 and 40 -> two levels, back to front
  assert.deepEqual(r.levels.map((l) => l.name), ['xfig depth 50', 'xfig depth 40']);
  // the box in the compound: blue pen, cyan fill, behind the circle (depth 50 > 40)
  const box = objs.find((o) => o.type === 'rect' && o.fill === '#00ffff');
  assert.ok(box && Math.abs(box.x - 600 * K) < 0.01 && Math.abs(box.w - 2400 * K) < 0.01);
  assert.equal(box.stroke, '#0000ff');
  const circle = objs.find((o) => o.type === 'ellipse' && o.fill === 'none');
  assert.equal(box.layer, r.levels[0].key);
  assert.equal(circle.layer, r.levels[1].key, 'smaller depth goes to the level in front');
  assert.ok(box.group && circle.group && box.group !== circle.group, 'a compound spanning two depths is split, one group per level');
  const sameLevel = objs.filter((o) => o.group === box.group);
  assert.ok(sameLevel.every((o) => o.layer === box.layer));
  // user color 32 on a dashed polyline with an arrow
  const dashed = objs.find((o) => o.stroke === '#8e44ad' && o.type === 'bezier');
  assert.ok(/dash|loose/.test(dashed.dash), dashed.dash);
  assert.ok(objs.some((o) => o.type === 'line' && o.h2 === 'tri' && o.stroke === '#8e44ad'), 'arrow head');
  // pattern 46 (45° crosshatch) in the pen color over a red background
  const tri = objs.find((o) => o.hatch);
  assert.equal(tri.hatch, 'cross');
  assert.equal(tri.fill, '#ff0000');
  assert.equal(tri.hcol, '#000000');
  // area 30 on yellow: halfway to white
  const tint = objs.find((o) => o.type === 'rect' && o.rr > 0);
  assert.equal(tint.fill, '#ffff80');
  const texts = objs.filter((o) => o.type === 'text');
  assert.equal(texts.length, 3);
  assert.equal(texts.find((t) => t.text === 'Hello xfig').font, 'serif');
  const rotated = texts.find((t) => t.text === 'rotated center');
  assert.ok(Math.abs(rotated.rot + 30) < 0.01, 'xfig angles turn counterclockwise');
  assert.equal(rotated.font, 'sans');
  assert.ok(r.objs.some((o) => o._tex), 'LaTeX text marked for formulas');
});

test('PDF: zibzo\'s own PDF comes back as the same kinds of objects', async () => {
  const lib = await pdfLib();
  const pdf = toPDF(sampleDoc(), {});
  const r = await importPDF(new Uint8Array(Buffer.from(pdf)), lib, { base: PDFJS });
  const objs = Object.values(asDoc(r.objs).objects);
  const types = objs.map((o) => o.type);
  assert.ok(types.includes('rect'), 'rectangle (rounded corners as a curve or rect)');
  assert.ok(types.includes('ellipse'), 'rotated ellipse');
  assert.ok(objs.some((o) => o.type === 'text' && o.text === 'Hello zibzo' && o.stroke === '#e03131'), 'text with its color');
  const ell = objs.find((o) => o.type === 'ellipse');
  assert.ok(Math.abs(Math.abs(ell.rot) - 30) < 0.5 || Math.abs(Math.abs(ell.rot) - 60) < 0.5, `rotation kept (${ell.rot})`);
  assert.equal(ell.dash, 'dash');
});

test('PDF: an outline painted as background, pattern and line comes back as one shape with a zibzo hatching', async () => {
  const lib = await pdfLib();
  const doc = sampleDoc();
  const L = doc.layers[0].id;
  delete doc.bg;
  doc.objects = {
    h1: { id: 'h1', type: 'ellipse', layer: L, x: 10, y: 10, w: 90, h: 60, stroke: '#1e1e1e', fill: '#ffd43b', hatch: 'diag1', hcol: '#e03131', hgap: 12, sw: 2, dash: 'solid', z: 1 },
    h2: { id: 'h2', type: 'rect', layer: L, x: 150, y: 10, w: 80, h: 60, stroke: '#1e1e1e', fill: '#ffffff', hatch: 'grid', hcol: '#1971c2', hgap: 10, sw: 2, dash: 'solid', z: 2 },
  };
  const r = await importPDF(new Uint8Array(Buffer.from(toPDF(cleanDoc(doc), {}))), lib, { base: PDFJS });
  const objs = Object.values(asDoc(r.objs).objects);
  const ell = objs.find((o) => o.type === 'ellipse'), rect = objs.find((o) => o.type === 'rect');
  assert.equal(objs.length, 2, objs.map((o) => o.type).join());
  assert.deepEqual([ell.fill, ell.hatch, ell.hcol, ell.stroke], ['#ffd43b', 'diag1', '#e03131', '#1e1e1e']);
  assert.ok(Math.abs(ell.hgap - 12) < 0.1, `spacing ${ell.hgap}`);
  assert.deepEqual([rect.fill, rect.hatch, rect.hcol], ['#ffffff', 'grid', '#1971c2']);
});

test('PDF: what lies wholly outside the page or a clip is left out (cropped PDFs bring only what shows)', async () => {
  const lib = await pdfLib();
  const r = await importPDF(new Uint8Array(fixture('clipped.pdf')), lib, { base: PDFJS });
  const objs = Object.values(asDoc(r.objs).objects);
  assert.deepEqual(objs.filter((o) => o.type === 'text').map((o) => o.text), ['Shown']);
  assert.deepEqual(objs.filter((o) => o.type === 'rect').map((o) => o.fill).sort(), ['#008000', '#ff0000'], 'the clip ends at restore');
});

test('PDF: letters zibzo\'s fonts cannot show (here Armenian) come as outlines, Latin text stays editable', async () => {
  const lib = await pdfLib();
  const r = await importPDF(new Uint8Array(fixture('scripts.pdf')), lib, { base: PDFJS });
  const objs = Object.values(asDoc(r.objs).objects);
  assert.deepEqual(objs.filter((o) => o.type === 'text').map((o) => o.text), ['Hello']);
  const outl = objs.filter((o) => o.type === 'bezier');
  assert.ok(outl.length >= 1 && outl.every((o) => o.fill === '#000000'), 'the Armenian word as filled outlines');
});

test('SVG from other programs: clip boxes cut, CSS color names, % positions, <switch> as browsers, filter notes', () => {
  const src = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
    <defs><clipPath id="c"><rect x="0" y="0" width="100" height="100"/></clipPath></defs>
    <g clip-path="url(#c)">
      <rect x="10" y="10" width="20" height="20" fill="paleturquoise"/>
      <line x1="50" y1="50" x2="150" y2="50" stroke="black"/>
      <rect x="120" y="10" width="20" height="20" fill="red"/>
    </g>
    <switch><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility"/><text x="50%" y="100%">fallback</text></switch>
    <text x="50%" y="90%">middle</text>
    <path d="M0 0h5v5z" style="filter:url(#f)"/>
  </svg>`;
  const r = importSVG(src);
  const objs = Object.values(asDoc(r.objs).objects);
  const rects = objs.filter((o) => o.type === 'rect');
  assert.deepEqual(rects.map((o) => o.fill), ['#afeeee'], 'inside kept whole, outside left out');
  const cut = objs.find((o) => o.type === 'line' || (o.type === 'bezier' && o.fill === 'none'));
  assert.ok(cut, 'the crossing line is cut at the clip');
  const xs = cut.type === 'line' ? [cut.x1, cut.x2] : cut.nodes.map((n) => n.x);
  assert.ok(Math.max(...xs) <= 100.01 && Math.max(...xs) > 99, 'cut at x = 100');
  const texts = objs.filter((o) => o.type === 'text');
  assert.deepEqual(texts.map((o) => o.text), ['middle'], 'requiredFeatures counts as supported, as in browsers');
  assert.ok(Math.abs(texts[0].x - 100) < 0.5, 'x="50%" of the viewBox');
  assert.ok(r.notes.some((n) => /filters/.test(n)));
});

test('SVG from dvisvgm (TeX): slanted clips cut exactly, shadings fill their clip shape, SVG-font letters as outlines', () => {
  const src = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="300" height="200" viewBox="0 0 300 200">
    <defs><font id="cmssbx10" horiz-adv-x="0"><font-face font-family="cmssbx10" units-per-em="1000"/>
      <glyph unicode="1" horiz-adv-x="550" d="M100 0H400V700H100Z"/></font>
      <style>text.f0 {font-family:cmssbx10;font-size:10px}</style>
      <linearGradient id="g"><stop offset="0" stop-color="#00ff00"/><stop offset="1" stop-color="#ffff00"/></linearGradient>
      <radialGradient id="r"><stop offset="0" stop-color="#ffffff"/><stop offset="0.5" stop-color="#0000ff"/><stop offset="1" stop-color="#000000"/></radialGradient>
      <clipPath id="par"><path d="M0 50L100 0L200 50L100 100ZM100 100"/></clipPath>
      <clipPath id="circ"><circle cx="250" cy="150" r="20"/></clipPath></defs>
    <g clip-path="url(#par)"><rect x="0" y="0" width="200" height="100" fill="url(#g)"/><line x1="0" y1="50" x2="200" y2="50" stroke="black"/></g>
    <g clip-path="url(#circ)"><circle cx="250" cy="150" r="40" fill="url(#r)"/></g>
    <g transform="matrix(1,0.5,0,1,0,100)"><text class="f0" x="10" y="20">11</text></g>
    <text class="f0" x="10" y="190">11</text>
  </svg>`;
  const r = importSVG(src);
  const objs = Object.values(asDoc(r.objs).objects);
  const face = objs.find((o) => o.grad === 'linear');
  assert.ok(face && face.type === 'bezier' && [4, 24].includes(face.nodes.length), 'the shading cut to the parallelogram (4 corners)');
  const line = objs.find((o) => o.type === 'line' || (o.type === 'bezier' && o.fill === 'none'));
  const xs = line.type === 'line' ? [line.x1, line.x2] : line.nodes.map((n) => n.x);
  assert.ok(Math.min(...xs) < 0.5 && Math.max(...xs) > 199.5, 'the line along the diagonal stays whole');
  const ball = objs.find((o) => o.grad === 'radial');
  assert.ok(ball && ball.type === 'ellipse' && Math.abs(ball.w - 40) < 0.5, 'the shading takes the clip circle');
  assert.equal(ball.fill2, '#0000ff', 'its outer color is the one at the clip edge');
  const glyphs = objs.filter((o) => o.type === 'bezier' && o.fill === '#000000');
  assert.ok(glyphs.length >= 1, 'the slanted digits as outlines');
  assert.deepEqual(objs.filter((o) => o.type === 'text').map((o) => o.text), ['11'], 'upright text stays editable');
  assert.ok(!r.notes.some((n) => /slanted/.test(n)));
  assert.equal(fontFor('cmtt10').font, 'mono');
  assert.equal(fontFor('cmss10').font, 'sans');
});

test('PDF: LaTeX text stays editable, the formula comes as one group of outlines', async () => {
  const lib = await pdfLib();
  const r = await importPDF(new Uint8Array(fixture('latex-formula.pdf')), lib, { base: PDFJS });
  const objs = Object.values(asDoc(r.objs).objects);
  const texts = objs.filter((o) => o.type === 'text').map((o) => o.text);
  assert.deepEqual(texts, ['Text', 'red', 'end']);
  assert.equal(objs.find((o) => o.text === 'red').stroke, '#ff0000');
  assert.equal(objs.find((o) => o.text === 'Text').font, 'lmodern');
  const glyphs = objs.filter((o) => o.type === 'bezier');
  assert.ok(glyphs.length >= 4, 'x, 2, +, alpha');
  assert.equal(new Set(glyphs.map((o) => o.group)).size, 1, 'one group');
});

test('xfig: old format 2.1, a header with lines left out, dots, hollow arrows, line widths and text sizes as fig2dev', () => {
  const old = importFig('#FIG 2.1\n80 2\n2 2 0 1 -1 0 0 11 0.000 0 0 0\n\t 0 0 80 0 80 40 0 40 0 0 9999 9999\n' +
    '3 0 0 1 -1 0 0 0 0.000 0 0\n\t 0 80 40 120 80 80 9999 9999\n4 0 0 12 0 -1 0 0.00000 4 17 53 10 160 Hello\x01\n');
  const rect = old.objs.find((o) => o.type === 'rect');
  assert.ok(rect && rect.w === 96 && rect.fill === '#808080', JSON.stringify(rect)); // 80 px at 80 per inch = 96 px; area 11 = mid gray
  assert.ok(old.objs.some((o) => o.type === 'bezier'), 'spline');
  assert.equal(old.objs.find((o) => o.type === 'text').text, 'Hello');
  // no justification line in the header; a single-point polyline with round ends is a dot; a hollow arrow is a white triangle
  const r = importFig('#FIG 3.2\nPortrait\nInches\nLetter\n100.00\nSingle\n0\n1200 2\n' +
    '2 1 0 9 0 7 100 0 -1 0.000 0 1 7 0 0 1\n\t 2400 2400\n' +
    '2 1 0 1 0 7 50 -1 -1 0.000 0 0 -1 1 0 2\n\t1 0 1.00 60.00 120.00\n\t 0 0 2400 0\n' +
    '4 0 0 50 -1 0 12 0.0000 4 135 1515 0 1200 Size\\001\n');
  const dot = r.objs.find((o) => o.type === 'ellipse');
  assert.ok(dot && Math.abs(dot.w - 9.6) < 0.01 && dot.fill === '#000000', 'dot as wide as the line (thickness 9 -> 8 units)');
  const line = r.objs.find((o) => o.type === 'line');
  assert.ok(line && !line.h2 && Math.abs(line.sw - 0.6) < 1e-9, 'thickness 1 = half a unit, no zibzo head for a hollow arrow');
  assert.ok(r.objs.some((o) => o.type === 'bezier' && o.fill === '#ffffff' && o.closed !== false), 'hollow head shape');
  assert.ok(Math.abs(r.objs.find((o) => o.type === 'text').size - 14.4) < 0.01, '12 "points" of 1/80 inch');
});

test('importVector picks the reader by name and content', async () => {
  assert.equal(vectorKind('a.svg', '<?xml version="1.0"?><svg>'), 'svg');
  assert.equal(vectorKind('x', '%PDF-1.5'), 'pdf');
  assert.equal(vectorKind('a.ai', '%PDF-1.5'), 'pdf');
  assert.equal(vectorKind('a.ai', '%!PS-Adobe'), null);
  assert.equal(vectorKind('a.fig', '#FIG 3.2'), 'fig');
  assert.equal(vectorKind('a.png', '\x89PNG'), null);
  const file = { name: 'sample.fig', arrayBuffer: async () => fixture('sample.fig') };
  const r = await importVector(file);
  assert.equal(r.kind, 'FIG');
  assert.equal(r.levels.length, 2, 'xfig depths -> levels');
  assert.ok(r.objects.every((o) => r.levels.some((l) => l.key === o.layer)));
  const svgFile = { name: 'sample.svg', arrayBuffer: async () => fixture('sample.svg') };
  const v = await importVector(svgFile);
  assert.equal(v.levels, null);
  assert.equal(new Set(v.objects.map((o) => o.group.split('/')[0])).size, 1, 'the whole import is one group');
  assert.ok(v.objects.every((o) => o.layer === LAYER));
  const pdfFile = { name: 'f.pdf', arrayBuffer: async () => fixture('latex-formula.pdf') };
  const p = await importVector(pdfFile, { pdfjs: async () => ({ lib: await pdfLib(), base: PDFJS }) });
  assert.equal(p.kind, 'PDF');
  assert.ok(p.objects.length >= 7);
});
