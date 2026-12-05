// Visual export tests: each sample drawing (scenes.mjs) is exported by the real app, in a headless Chromium,
// to SVG, PDF, EPS, LaTeX/TikZ, LaTeX + PSfrag and PNG; each file is turned into a picture by the program a
// reader would use, and the picture is compared pixel by pixel with the reference in reference/.
//
//   npm run test:visual           compare (needs poppler-utils, Ghostscript and TeX Live: latex, pdflatex, dvips, ps2pdf)
//   npm run test:visual:update    write the current pictures as the new references (look at them first!)
//
// Rasterizers: SVG = Chromium opening the .svg file on its own; PDF = poppler (pdftoppm); EPS = Ghostscript;
// TikZ = pdflatex then pdftoppm; PSfrag = latex + dvips + ps2pdf then pdftoppm; PNG = the app's own PNG export.
// More readers of the PDF, because readers differ (soft masks over patterns came out black and white, or not at
// all, in some of them): pdfjs = the PDF drawn by pdf.js (Firefox's reader, many web viewers) in Chromium;
// pdfium = drawn by PDFium (Chrome's reader; Python package pypdfium2); pdflatex = the PDF placed in a LaTeX
// document with \includegraphics (pdfTeX puts it in a form XObject, where readers went wrong too), drawn by PDFium.
// (Ghostscript is not used for PDFs: it takes minutes on a tiling with light and shade.)
// Everything at 2 pixels per drawing pixel (192 dpi for the PDF/EPS pages).
//
// A pixel counts as different only if no pixel within 1 px around it, in the other picture, is close in color
// (so antialiasing and half-pixel shifts pass, a missing line or a wrong color doesn't). A picture fails when
// more than VISUAL_TOLERANCE percent of its pixels differ (default 0.1). Results go to test/visual/out/:
// report.html shows reference, current and the differences in red, side by side.
//
// Without a program (e.g. no TeX on this machine) its formats are skipped, unless CI is set: then they fail.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '../smoke/serve.mjs';
import { buildScenes } from './scenes.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PDFJS = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REF = path.join(HERE, 'reference');
const OUT = path.join(HERE, 'out');
const UPDATE = !!process.env.UPDATE_VISUAL;
const STRICT = !!process.env.CI;
const TOLERANCE = Number(process.env.VISUAL_TOLERANCE || 0.1); // percent of pixels
const NEAR = 48; // largest channel difference (0..255) that still counts as the same color
const SCALE = 2; // pixels per drawing pixel
const DPI = String(96 * SCALE); // the PDF/EPS page is in points: 1 drawing px = 0.75 pt
const FORMATS = ['svg', 'pdf', 'pdfjs', 'pdfium', 'pdflatex', 'eps', 'tikz', 'psfrag', 'png'];

// programs each format needs (besides Chromium)
const NEEDS = { svg: [], png: [], pdf: ['pdftoppm'], pdfjs: [], pdfium: ['pypdfium2'], pdflatex: ['pdflatex', 'pypdfium2'], eps: ['gs'], tikz: ['pdflatex', 'pdftoppm'], psfrag: ['latex', 'dvips', 'ps2pdf', 'pdftoppm'] };
const has = (cmd) => { try { execFileSync('sh', ['-c', cmd === 'pypdfium2' ? 'python3 -c "import pypdfium2"' : `command -v ${cmd}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const missing = Object.fromEntries(FORMATS.map((f) => [f, NEEDS[f].filter((c) => !has(c))]));

let server, url, browser, page, scenes;
const results = []; // for the report

before(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  ({ server, url } = await serve());
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(url + '?room=visual&mode=local');
  await page.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 20000 });
  scenes = await page.evaluate(`(${buildScenes})().then((s) => Object.keys(s).map((k) => [k, s[k]]))`);
  assert.deepEqual(problems, [], 'the app opened without errors');
});

after(async () => {
  writeReport();
  await browser?.close();
  server?.close();
});

// all exports of one drawing, made in the page by the app's own functions (as the Export menu does)
async function exportAll(doc, name) {
  return page.evaluate(async ([doc, name]) => {
    const { toSVG } = await import('/shared.js');
    const E = await import('/export.js');
    const R = await import('/editor/render.js');
    const F = await import('/editor/files.js');
    await R.fontsReady();
    await document.fonts.ready;
    const b64 = (data) => {
      const b = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
      let t = '';
      for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      return btoa(t);
    };
    // PDF and EPS strings are byte strings (latin1), not UTF-8
    const bytes = (data) => (typeof data === 'string' ? btoa(data) : b64(data));
    const out = {};
    out[`${name}.svg`] = b64(toSVG(doc, { fontCSS: await R.embeddedFontCSS(doc) }));
    out[`${name}.pdf`] = bytes(E.toPDF(doc, { title: name, fonts: await R.loadFonts(E.fontFiles(doc, '.otf')) }));
    out[`${name}.eps`] = bytes(E.toEPS(doc, { title: name, fonts: await R.loadFonts(E.fontFiles(doc, '.pfa')) }));
    const files = [];
    out[`tikz/${name}.tex`] = b64(E.toTikZ(doc, { title: name, standalone: true, files, imgBase: name }));
    for (const f of files) out[`tikz/${f.name}`] = b64(f.data);
    const ps = E.toPSfrag(doc, { title: name, name, fonts: await R.loadFonts(E.fontFiles(doc, '.pfa')) });
    out[`psfrag/${name}.tex`] = b64(ps.tex);
    out[`psfrag/${name}.eps`] = bytes(ps.eps);
    const { blob } = await F.imageBlob(doc, 'png', 2);
    out[`${name}.png`] = b64(await blob.arrayBuffer());
    return out;
  }, [doc, name]);
}

const run = (cmd, args, cwd) => {
  try { execFileSync(cmd, args, { cwd, stdio: 'pipe', timeout: 120000 }); } catch (e) {
    throw new Error(`${cmd} ${args.join(' ')} failed in ${cwd}:\n${String(e.stdout || '').slice(-1500)}${String(e.stderr || '').slice(-500)}`);
  }
};
const gs = (file, png, cwd) => run('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', `-r${DPI}`, '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', '-dEPSCrop', `-sOutputFile=${png}`, file], cwd);
// PDFium (pypdfium2): first page at the same resolution as pdftoppm, on white
const PDFIUM = 'import sys, pypdfium2 as P\nd = P.PdfDocument(sys.argv[1])\nd[0].render(scale=float(sys.argv[3]) / 72, fill_color=(255, 255, 255, 255)).to_pil().save(sys.argv[2])';
const pdfium = (file, png, cwd) => run('python3', ['-c', PDFIUM, file, png, DPI], cwd);
const pdf = (file, png, cwd) => run('pdftoppm', ['-r', DPI, '-png', '-singlefile', file, png.replace(/\.png$/, '')], cwd);

// a PDF drawn by pdf.js in Chromium, at the same resolution as pdftoppm (its first page, on white)
async function pdfjs(file, png) {
  const p = await browser.newPage();
  const host = 'http://pdfjs.test/';
  await p.route(host + '**', (r) => {
    const name = r.request().url().slice(host.length);
    if (name === 'page.html') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas></canvas>' });
    if (name === 'file.pdf') return r.fulfill({ contentType: 'application/pdf', body: fs.readFileSync(file) });
    const f = path.join(PDFJS, path.basename(name));
    return fs.existsSync(f) ? r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(f) }) : r.fulfill({ status: 404 });
  });
  await p.goto(host + 'page.html');
  const b64 = await p.evaluate(async ([host, dpi]) => {
    const P = await import(host + 'pdf.mjs');
    P.GlobalWorkerOptions.workerSrc = host + 'pdf.worker.mjs';
    const doc = await P.getDocument({ url: host + 'file.pdf' }).promise;
    const pg = await doc.getPage(1), vp = pg.getViewport({ scale: dpi / 72 });
    const c = document.querySelector('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvas: c, canvasContext: g, viewport: vp }).promise;
    return c.toDataURL('image/png').split(',')[1];
  }, [host, Number(DPI)]);
  fs.writeFileSync(png, Buffer.from(b64, 'base64'));
  await p.close();
}

// the file of `format` turned into a PNG (path)
async function rasterize(format, dir, name) {
  const png = path.join(dir, `${format}.png`);
  if (format === 'png') fs.copyFileSync(path.join(dir, `${name}.png`), png);
  if (format === 'pdf') pdf(`${name}.pdf`, png, dir);
  if (format === 'eps') gs(`${name}.eps`, png, dir);
  if (format === 'tikz') {
    const d = path.join(dir, 'tikz');
    run('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], d);
    pdf(`${name}.pdf`, png, d);
  }
  if (format === 'psfrag') {
    const d = path.join(dir, 'psfrag');
    run('latex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], d);
    run('dvips', ['-q', `${name}.dvi`, '-o', `${name}.ps`], d);
    run('ps2pdf', [`${name}.ps`, `${name}.pdf`], d);
    pdf(`${name}.pdf`, png, d);
  }
  if (format === 'pdfjs') await pdfjs(path.join(dir, `${name}.pdf`), png);
  if (format === 'pdfium') pdfium(`${name}.pdf`, png, dir);
  if (format === 'pdflatex') {
    const d = path.join(dir, 'pdflatex');
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(path.join(dir, `${name}.pdf`), path.join(d, 'figure.pdf'));
    fs.writeFileSync(path.join(d, `${name}.tex`), '\\documentclass{standalone}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{figure.pdf}\n\\end{document}\n');
    run('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], d);
    pdfium(`${name}.pdf`, png, d);
  }
  if (format === 'svg') {
    // the .svg opened alone, as a browser shows a downloaded file
    const p = await browser.newPage({ deviceScaleFactor: SCALE });
    await p.goto(pathToFileURL(path.join(dir, `${name}.svg`)).href);
    const { w, h } = await p.evaluate(() => { const r = document.documentElement.getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; });
    await p.setViewportSize({ width: w, height: h });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: png, clip: { x: 0, y: 0, width: w, height: h } });
    await p.close();
  }
  return png;
}

// compares two PNGs (in the page, with a canvas); writes the map of differences; returns the numbers
async function compare(refPng, curPng, diffPng) {
  const r = await page.evaluate(async ([a, b, near]) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); // transparent = paper
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, c.width, c.height);
    };
    const A = await load(a), B = await load(b);
    if (A.width !== B.width || A.height !== B.height) return { size: [`${A.width}×${A.height}`, `${B.width}×${B.height}`] };
    const W = A.width, H = A.height, a8 = A.data, b8 = B.data;
    const close = (p, q, i, j) => Math.abs(p[i] - q[j]) <= near && Math.abs(p[i + 1] - q[j + 1]) <= near && Math.abs(p[i + 2] - q[j + 2]) <= near;
    // is pixel (x, y) of p matched by some pixel of q within 1 px?
    const found = (p, q, x, y) => {
      const i = (y * W + x) * 4;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < W && Y < H && close(p, q, i, (Y * W + X) * 4)) return true;
      }
      return false;
    };
    const map = new ImageData(W, H);
    let bad = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const wrong = !found(a8, b8, x, y) || !found(b8, a8, x, y);
      if (wrong) bad++;
      // map: the reference faded to light gray, the different pixels red
      const l = 0.3 * a8[i] + 0.59 * a8[i + 1] + 0.11 * a8[i + 2];
      map.data.set(wrong ? [230, 0, 0, 255] : [165 + l * 0.35, 165 + l * 0.35, 165 + l * 0.35, 255], i);
    }
    const c = new OffscreenCanvas(W, H);
    c.getContext('2d').putImageData(map, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let t = ''; for (let i = 0; i < buf.length; i += 0x8000) t += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { bad, total: W * H, map: btoa(t) };
  }, [fs.readFileSync(refPng).toString('base64'), fs.readFileSync(curPng).toString('base64'), NEAR]);
  if (r.map) fs.writeFileSync(diffPng, Buffer.from(r.map, 'base64'));
  return r;
}

test('visual exports', async (t) => {
  for (const [name, doc] of scenes) {
    const dir = path.join(OUT, name);
    let files;
    await t.test(`${name}: exports without errors`, async () => {
      files = await exportAll(doc, name);
      for (const [f, data] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), Buffer.from(data, 'base64'));
      }
    });
    if (!files) continue;
    for (const format of FORMATS) {
      await t.test(`${name} ${format}`, async (tt) => {
        if (missing[format].length) {
          const msg = `needs ${missing[format].join(', ')}`;
          if (STRICT) assert.fail(msg);
          tt.skip(msg);
          return;
        }
        const cur = await rasterize(format, dir, name);
        const ref = path.join(REF, `${name}-${format}.png`);
        const entry = { name, format, cur: path.relative(OUT, cur), ref: fs.existsSync(ref) ? path.relative(OUT, ref) : null };
        results.push(entry);
        if (UPDATE) {
          fs.mkdirSync(REF, { recursive: true });
          fs.copyFileSync(cur, ref);
          entry.ref = path.relative(OUT, ref);
          entry.note = 'reference updated';
          return;
        }
        assert.ok(entry.ref, `no reference picture ${path.relative(HERE, ref)}: run npm run test:visual:update`);
        const diff = path.join(dir, `${format}-diff.png`);
        const r = await compare(ref, cur, diff);
        if (r.size) { entry.note = `size ${r.size[1]}, reference ${r.size[0]}`; assert.fail(`${name} ${format}: picture size changed: ${r.size[1]}, reference ${r.size[0]}`); }
        const pct = (100 * r.bad) / r.total;
        entry.diff = path.relative(OUT, diff);
        entry.note = `${r.bad} different pixels (${pct.toFixed(3)}%)`;
        entry.fail = pct > TOLERANCE;
        assert.ok(!entry.fail, `${name} ${format}: ${entry.note}, more than ${TOLERANCE}% (see test/visual/out/report.html)`);
      });
    }
  }
});

function writeReport() {
  const img = (p) => (p ? `<img src="${p}">` : '<i>none</i>');
  // the references are linked from the repository folder, so copy them next to the report
  for (const r of results) if (r.ref && r.ref.startsWith('..')) {
    const dst = path.join(OUT, 'reference', path.basename(r.ref));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(OUT, r.ref), dst);
    r.ref = path.relative(OUT, dst);
  }
  fs.writeFileSync(path.join(OUT, 'report.html'), `<!doctype html><meta charset="utf-8"><title>zibzo visual export tests</title>
<style>body{font:14px sans-serif;margin:16px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px;vertical-align:top}
th{text-align:left;white-space:nowrap}tr.fail th{background:#ffe3e3}img{max-width:420px;background:#fff}</style>
<h1>Visual export tests</h1><p>Reference · current · differences (red). Failing rows are pink.</p>
<table><tr><th></th><th>reference</th><th>current</th><th>differences</th></tr>${results.map((r) => `<tr class="${r.fail ? 'fail' : ''}"><th>${r.name}<br>${r.format}<br><small>${r.note || ''}</small></th><td>${img(r.ref)}</td><td>${img(r.cur)}</td><td>${img(r.diff)}</td></tr>`).join('\n')}</table>`);
}
