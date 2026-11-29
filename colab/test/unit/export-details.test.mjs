// Casos pontuais das exportações achados no teste completo de 29/11/2026 (todas as exportações
// comparadas com a tela). Cada teste é um bug que já aconteceu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { cleanDoc } from '../../public/shared.js';
import { formulaPieces, toEPS, toPSfrag, toTikZ } from '../../public/export.js';
import { remapHolds } from '../../public/connect.js';

const one = (o, extra = {}) => cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, ...o } }, ...extra });

test('EPS: traço com opacidade 0 não é pintado (antes saía um contorno cor de papel por cima do preenchimento)', () => {
  const rect = { type: 'rect', x: 0, y: 0, w: 100, h: 60, stroke: '#ff0000', sw: 6, fill: '#00ff00' };
  assert.doesNotMatch(toEPS(one({ ...rect, so: 0 })), / d stroke\n/);
  assert.match(toEPS(one({ ...rect, so: 0.5 })), / d stroke\n/);
  // e o preenchimento continua lá
  assert.match(toEPS(one({ ...rect, so: 0 })), /rg fill\n/);
});

test('PSfrag: texto invisível (opacidade 0) não vira etiqueta', () => {
  const t = { type: 'text', x: 10, y: 40, size: 20, text: 'oculto', stroke: '#000000', fill: 'none' };
  assert.match(toPSfrag(one(t)).tex, /\\psfrag\{tx1\}/);
  assert.doesNotMatch(toPSfrag(one({ ...t, so: 0 })).tex, /\\psfrag\{tx/);
});

test('TikZ: fórmula com fundo claro + padrão sai na cor do padrão (antes quase sumia, na cor do fundo)', () => {
  const mj = { vb: [0, -700, 1200, 900], n: [['path', { d: 'M0 0L1000 0L1000 -600L0 -600Z' }, []]] };
  const f = { type: 'tex', x: 10, y: 10, size: 30, tex: 'E = mc^2', mj, fill: '#e7f5ff', hatch: 'cross', hgap: 4, hcol: '#1864ab', stroke: '#1864ab', ow: 0.01 };
  const s = toTikZ(cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, ...f } } }));
  assert.match(s, /text=\{rgb,255:red,24;green,100;blue,171\}[^\n]*E = mc\^2/);
  // fundo claro e contorno escuro, sem padrão: a cor do contorno
  const g = toTikZ(cleanDoc({ v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, ...f, hatch: 'solid', hcol: '', fill: '#fff3bf', stroke: '#000000' } } }));
  assert.match(g, /text=\{rgb,255:red,0;green,0;blue,0\}[^\n]*E = mc\^2/);
});

// PNG RGBA 2×1: um pixel vermelho meio transparente e um quase transparente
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

test('EPS: a borda meio transparente de um PNG sai misturada com o fundo, não na cor crua', () => {
  const d = cleanDoc({ v: 1, bg: '#ffffff', images: { im1: { d: png2x1(128, 60), w: 2, h: 1 } }, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], objects: { a: { id: 'a', layer: 'base', z: 1, type: 'image', img: 'im1', x: 0, y: 0, w: 20, h: 10, stroke: 'none' } } });
  const eps = toEPS(d);
  const m = eps.match(/\/zI1 currentfile \/ASCII85Decode filter \/ReusableStreamDecode filter\n([\s\S]*?~>)/);
  assert.ok(m, 'imagem no prólogo');
  const rgb = zlib.inflateSync(a85decode(m[1]));
  // vermelho com alfa 128 sobre branco: (255, 127, 127), não (255, 0, 0)
  assert.deepEqual([...rgb.subarray(0, 3)], [255, 127, 127]);
  // o pixel de alfa 60 (23%) agora entra na máscara (antes só a partir de 50%)
  const mk = eps.match(/\/zM1 currentfile \/ASCII85Decode filter \/ReusableStreamDecode filter\n([\s\S]*?~>)/);
  assert.equal(zlib.inflateSync(a85decode(mk[1]))[0] & 0xc0, 0xc0);
});

test('abrir um arquivo dentro do desenho: os conectores seguem os ids novos', () => {
  const ids = new Map([['r1', 'n1'], ['e1', 'n2']]);
  assert.deepEqual(remapHolds({ type: 'line', c1: ['r1', 1, 0.5, 0, 0], c2: ['e1'] }, ids), { type: 'line', c1: ['n1', 1, 0.5, 0, 0], c2: ['n2'] });
  // preso a um objeto que não veio junto: fica solto
  assert.deepEqual(remapHolds({ type: 'line', c1: ['zz'], c2: '' }, ids), { type: 'line', c1: '', c2: '' });
});

test('fórmula em formas: a cor de \\color{red} vem como #rrggbb (com o nome, a peça era recusada e sumia)', () => {
  const mj = { vb: [0, -700, 2000, 900], n: [['g', { fill: 'red', stroke: 'red' }, [['path', { d: 'M0 0L500 0L500 -500Z' }, []]]], ['path', { d: 'M800 0L1500 0L1500 -500Z' }, []]] };
  const cols = formulaPieces({ type: 'tex', x: 0, y: 0, size: 30, tex: 'x', mj }).map((p) => p.color);
  assert.deepEqual(cols, ['#ff0000', null]);
});
