// Visual export tests: each sample drawing (scenes.mjs, plus the real drawings in drawings/*.zibzo) is exported by the real app, in a headless Chromium,
// to SVG, PDF, EPS, LaTeX/TikZ, LaTeX + PSfrag and PNG; each file is turned into a picture by the program a
// reader would use, and the picture is compared pixel by pixel with the reference in reference/.
//
//   npm run test:visual           compare (needs poppler-utils, Ghostscript, MuPDF, TeX Live: latex, pdflatex, dvips,
//                                 ps2pdf, epstopdf; and the Python package pypdfium2)
//   npm run test:visual:update    write the current pictures as the new references (look at them first!)
//
// Pictures kept as references (reference/<drawing>-<name>.png):
//   svg       the .svg opened alone in Chromium          png      the app's own PNG export
//   eps       the .eps drawn by Ghostscript
//   pdf       the .pdf drawn by poppler (pdftoppm)
//   pdflatex  the .pdf placed with \includegraphics in a pdflatex document (pdfTeX puts it in a form XObject)
//   epslatex  the .eps placed with \includegraphics in a latex document, then dvips + ps2pdf
//   epspdf    the .eps placed in a pdflatex document (graphicx converts it with epstopdf, i.e. Ghostscript)
//   tikz      the TikZ export compiled with lualatex      psfrag   the PSfrag export with latex + dvips + ps2pdf
// (the PDF documents are drawn by poppler for these pictures).
// Readers differ (soft masks over patterns came out black and white, or not at all, in some of them, and only once
// the PDF sat inside a LaTeX document), so every PDF document above is also drawn by other readers: pdf.js
// (Firefox's reader and many web viewers, in Chromium), PDFium (Chrome's reader, Python package pypdfium2), MuPDF
// (mutool) and Ghostscript. Each of those pictures is compared with poppler's picture of the same file, made in
// the same run (no reference kept), in averaged 8 x 8 pixel blocks so that hatchings placed a pixel aside or edges
// smoothed otherwise pass: readers must agree with each other (READER_TOLERANCE percent of blocks, default 0.5;
// KNOWN lists the differences that are the readers' own).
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
const PDFJS = path.dirname(require.resolve('pdfjs-dist/package.json')); // build/, wasm/ (image decoders), standard_fonts/, cmaps/

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REF = path.join(HERE, 'reference');
const OUT = path.join(HERE, 'out');
const UPDATE = !!process.env.UPDATE_VISUAL;
const STRICT = !!process.env.CI;
const TOLERANCE = Number(process.env.VISUAL_TOLERANCE || 0.1); // percent of pixels
const NEAR = 48; // largest channel difference (0..255) that still counts as the same color
const SCALE = 2; // pixels per drawing pixel
const DPI = String(96 * SCALE); // the PDF/EPS page is in points: 1 drawing px = 0.75 pt
const READER_TOLERANCE = Number(process.env.READER_TOLERANCE || 0.5); // percent of pixels, reader against poppler
// VISUAL_QUICK=1: the quick pre-deploy check (branch pushes, about a minute): the app's own formats only (SVG, PNG, EPS,
// PDF), no LaTeX documents, no other PDF readers, no print path. The full run (pull requests to main) does everything.
const QUICK = !!process.env.VISUAL_QUICK;
const FORMATS = QUICK ? ['svg', 'png', 'eps', 'pdf'] : ['svg', 'png', 'eps', 'pdf', 'pdflatex', 'epslatex', 'epspdf', 'tikz', 'psfrag'];
const DOCS = ['pdf', 'pdflatex', 'epslatex', 'epspdf', 'tikz', 'psfrag']; // the PDF documents among the formats
const READ_DOCS = QUICK ? [] : DOCS; // the ones also read by the other PDF readers (not in the quick check)
const READERS = ['pdfjs', 'pdfium', 'mupdf', 'gs'];
// the print path: the app's PDF turned into PostScript as print drivers do (poppler's pdftops, as CUPS does, and
// Ghostscript's ps2write), which flattens its transparency (soft masks, opacity, image alpha); then drawn by gs
const PRINTS = ['print-pdftops', 'print-ps2write'];
// differences that are the readers' own, checked by eye: a higher tolerance (percent) for those pictures, and why
const KNOWN = [
  { scene: 'texts', docs: ['pdf', 'pdflatex'], readers: ['pdfium', 'gs'], tolerance: 1.5,
    why: 'the outline of "Gradient" (stroked text, Tr 2): poppler draws it thinner than the screen, PDFium and MuPDF; Ghostscript thicker' },
  { scene: 'tilings2', docs: ['pdflatex'], readers: ['mupdf'], tolerance: 30,
    why: 'MuPDF 1.27.0 (Ubuntu, on CI) paints the translucent fills (transparency groups with /ca) of the PDF placed by pdflatex at full strength, with seams at the tiling cells; poppler, pdf.js, PDFium and Ghostscript draw that file right, and MuPDF 1.23, 1.27.1 and 1.28 draw the same drawing right' },
  { scene: 'masks', docs: ['pdf'], readers: ['print-pdftops'], tolerance: 1.5,
    why: 'the dots inside the "MASK" text mask: Ghostscript draws pdftops\' PostScript clip of the letters a little off (the same Ghostscript glitch as in the EPS; ps2write and the PDF itself are right)' },
  { scene: 'surfaces', docs: ['pdflatex'], readers: ['pdfium'], tolerance: 1.5,
    why: 'the dew drops and pores are many small translucent pieces: in the PDF placed by pdflatex PDFium antialiases their edges a little differently from poppler (0.56% of the blocks on CI; the app\'s own PDF passes)' },
];
const known = (scene, doc, reader) => KNOWN.find((k) => k.scene === scene && k.docs.includes(doc) && k.readers.includes(reader));

// programs each format or reader needs (besides Chromium)
const LATEX = ['latex', 'dvips', 'ps2pdf'];
const NEEDS = {
  svg: [], png: [], eps: ['gs'], pdf: ['pdftoppm'], pdflatex: ['pdflatex', 'pdftoppm'], epslatex: [...LATEX, 'pdftoppm'],
  epspdf: ['pdflatex', 'repstopdf', 'gs', 'pdftoppm'], tikz: ['lualatex', 'pdftoppm'], psfrag: [...LATEX, 'pdftoppm'],
  pdfjs: [], pdfium: ['pypdfium2'], mupdf: ['mutool'], gs: ['gs'], 'print-pdftops': ['pdftops', 'pdfinfo', 'gs'], 'print-ps2write': ['pdfinfo', 'gs'],
};
const has = (cmd) => { try { execFileSync('sh', ['-c', cmd === 'pypdfium2' ? 'python3 -c "import pypdfium2"' : `command -v ${cmd}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const missing = Object.fromEntries(Object.keys(NEEDS).map((f) => [f, NEEDS[f].filter((c) => !has(c))]));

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
  await page.goto(url + '?room=visual&mode=local&lite'); // (lite: textures and lenses in the light pre-deploy detail)
  await page.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 20000 });
  scenes = await page.evaluate(`(${buildScenes})().then((s) => Object.keys(s).map((k) => [k, s[k]]))`);
  // real drawings made in the app (drawings/*.zibzo), opened as the app opens a file
  for (const f of fs.readdirSync(path.join(HERE, 'drawings')).filter((f) => f.endsWith('.zibzo')).sort()) {
    const file = JSON.parse(fs.readFileSync(path.join(HERE, 'drawings', f), 'utf8'));
    const doc = await page.evaluate(async (d) => (await import('/shared.js')).cleanDoc(d), file.doc);
    assert.equal(Object.keys(doc.objects).length, Object.keys(file.doc.objects).length, `${f}: every object kept`);
    scenes.push([f.replace(/\.zibzo$/, ''), doc]);
  }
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
    await (await import('/shared.js')).textOutlinesReady(doc);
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
    const how = e.signal ? `killed by ${e.signal}` : `exit status ${e.status}`;
    throw new Error(`${cmd} ${args.join(' ')} failed (${how}) in ${cwd}:\n${String(e.stdout || '').slice(-1500)}${String(e.stderr || '').slice(-500)}`);
  }
};
// a PDF in Ghostscript: anti-aliased by drawing at twice the resolution and scaling down (Ghostscript 10.06, on the
// GitHub runner, crashes with -dGraphicsAlphaBits on some of these PDFs)
const gsPdf = (file, png, cwd) => run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', `-r${2 * DPI}`, '-dDownScaleFactor=2', `-sOutputFile=${png}`, file], cwd);
const gs = (file, png, cwd) => run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', `-r${DPI}`, '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', '-dEPSCrop', `-sOutputFile=${png}`, file], cwd);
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
    const f = path.join(PDFJS, path.normalize(name).replace(/^(\.\.[/\\])+/, ''));
    const type = f.endsWith('.wasm') ? 'application/wasm' : f.endsWith('.js') || f.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream';
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: type, body: fs.readFileSync(f) }) : r.fulfill({ status: 404 });
  });
  await p.goto(host + 'page.html');
  const b64 = await p.evaluate(async ([host, dpi]) => {
    const P = await import(host + 'build/pdf.mjs');
    P.GlobalWorkerOptions.workerSrc = host + 'build/pdf.worker.mjs';
    const doc = await P.getDocument({ url: host + 'file.pdf', wasmUrl: host + 'wasm/', standardFontDataUrl: host + 'standard_fonts/', cMapUrl: host + 'cmaps/', cMapPacked: true }).promise;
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

const mupdf = (file, png, cwd) => run('mutool', ['draw', '-q', '-r', DPI, '-o', png, file, '1'], cwd);
// a LaTeX document holding one figure, with the size of the figure
const holder = (fig) => `\\documentclass[border=0pt]{standalone}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{${fig}}\n\\end{document}\n`;
const latexPdf = (name, d) => {
  run('latex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], d);
  run('dvips', ['-q', `${name}.dvi`, '-o', `${name}.ps`], d);
  run('ps2pdf', [`${name}.ps`, `${name}.pdf`], d);
};
// the PDF document of `format` (made the first time it is asked for): its path
function docPdf(format, dir, name) {
  if (format === 'pdf') return path.join(dir, `${name}.pdf`);
  const d = path.join(dir, format), file = path.join(d, `${name}.pdf`);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(d, { recursive: true });
  if (format === 'pdflatex' || format === 'epspdf' || format === 'epslatex') {
    const fig = format === 'pdflatex' ? 'figure.pdf' : 'figure.eps';
    fs.copyFileSync(path.join(dir, `${name}.${fig.slice(-3)}`), path.join(d, fig));
    fs.writeFileSync(path.join(d, `${name}.tex`), holder(fig));
  }
  if (format === 'epslatex' || format === 'psfrag') latexPdf(name, d);
  // TikZ with lualatex, as the manual says (pdflatex runs out of memory on big drawings, like vases)
  else run(format === 'tikz' ? 'lualatex' : 'pdflatex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], d);
  return file;
}

// the file of `format` turned into a PNG (path)
async function rasterize(format, dir, name) {
  const png = path.join(dir, `${format}.png`);
  if (format === 'png') fs.copyFileSync(path.join(dir, `${name}.png`), png);
  else if (format === 'eps') gs(`${name}.eps`, png, dir);
  else if (DOCS.includes(format)) pdf(docPdf(format, dir, name), png, dir);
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

// the PDF document of `doc` drawn by another reader (PNG path)
async function readWith(reader, doc, dir, name) {
  const file = docPdf(doc, dir, name), png = path.join(dir, `${doc}-${reader}.png`);
  if (reader === 'pdfjs') await pdfjs(file, png);
  if (reader === 'pdfium') pdfium(file, png, dir);
  if (reader === 'mupdf') mupdf(file, png, dir);
  if (reader === 'gs') gsPdf(file, png, dir);
  if (PRINTS.includes(reader)) {
    // PostScript rounds the page up to whole points (the drawing then sits up to 1 pt lower): draw it on the PDF's
    // own page size, so the pictures line up (on paper the page is placed anyway)
    const ps = path.join(dir, `${doc}-${reader}.ps`);
    if (reader === 'print-pdftops') run('pdftops', ['-level3', file, ps], dir);
    else run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=ps2write', `-sOutputFile=${ps}`, file], dir);
    const [w, h] = (/Page size:\s+([\d.]+) x ([\d.]+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'latin1' })) || []).slice(1);
    run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', `-r${2 * DPI}`, '-dDownScaleFactor=2', '-dFIXEDMEDIA',
      `-dDEVICEWIDTHPOINTS=${w}`, `-dDEVICEHEIGHTPOINTS=${h}`, `-sOutputFile=${png}`, ps], dir);
  }
  return png;
}

// compares two PNGs (in the page, with a canvas); writes the map of differences; returns the numbers.
// loose: two readers may round the page size differently: up to 3 px apart, the common part is compared
async function compare(refPng, curPng, diffPng, loose = false) {
  const r = await page.evaluate(async ([a, b, near, loose]) => {
    const bitmap = async (b64) => createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const load = (bmp, w, h) => {
      const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); // transparent = paper
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, c.width, c.height);
    };
    const bA = await bitmap(a), bB = await bitmap(b);
    const same = bA.width === bB.width && bA.height === bB.height;
    if (!same && !(loose && Math.abs(bA.width - bB.width) <= 3 && Math.abs(bA.height - bB.height) <= 3)) return { size: [`${bA.width}×${bA.height}`, `${bB.width}×${bB.height}`] };
    const w = Math.min(bA.width, bB.width), h = Math.min(bA.height, bB.height);
    // between readers: each 8 x 8 block averaged (4 drawing px), so a hatching drawn with its lines a pixel aside
    // or thinner (each reader places patterns and smooths edges its own way) gives the same color, and a missing
    // or wrong part (no light and shade, no image, black and white) still shows
    const shrink = (d, k = 8) => {
      const W2 = Math.floor(d.width / k), H2 = Math.floor(d.height / k), o = new ImageData(W2, H2);
      for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
        let r = 0, g = 0, b = 0;
        for (let v = 0; v < k; v++) for (let u = 0; u < k; u++) { const i = ((y * k + v) * d.width + x * k + u) * 4; r += d.data[i]; g += d.data[i + 1]; b += d.data[i + 2]; }
        o.data.set([r / (k * k), g / (k * k), b / (k * k), 255], (y * W2 + x) * 4);
      }
      return o;
    };
    let A = load(bA, w, h), B = load(bB, w, h);
    if (loose) { A = shrink(A); B = shrink(B); }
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
  }, [fs.readFileSync(refPng).toString('base64'), fs.readFileSync(curPng).toString('base64'), NEAR, loose]);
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
    // the same PDF documents in the other readers, each against poppler's picture of it; the app's own PDF also
    // through the print path
    for (const doc of READ_DOCS) for (const reader of [...READERS, ...(doc === 'pdf' ? PRINTS : [])]) {
      await t.test(`${name} ${doc} in ${reader}`, async (tt) => {
        const need = [...missing[doc], ...missing[reader]];
        const base = path.join(dir, `${doc}.png`);
        if (need.length || !fs.existsSync(base)) {
          const msg = need.length ? `needs ${need.join(', ')}` : `no poppler picture of ${doc}`;
          if (STRICT) assert.fail(msg);
          tt.skip(msg);
          return;
        }
        const cur = await readWith(reader, doc, dir, name);
        const entry = { name, format: `${doc} in ${reader}`, cur: path.relative(OUT, cur), ref: path.relative(OUT, base), refLabel: 'poppler' };
        results.push(entry);
        const diff = path.join(dir, `${doc}-${reader}-diff.png`);
        const r = await compare(base, cur, diff, true);
        if (r.size) { entry.note = `size ${r.size[1]}, poppler ${r.size[0]}`; entry.fail = true; assert.fail(`${name} ${doc} in ${reader}: ${entry.note}`); }
        const pct = (100 * r.bad) / r.total;
        entry.diff = path.relative(OUT, diff);
        const k = known(name, doc, reader), tol = k ? k.tolerance : READER_TOLERANCE;
        entry.note = `${r.bad} blocks differ from poppler (${pct.toFixed(3)}%)${k ? `; known: ${k.why}` : ''}`;
        entry.fail = pct > tol;
        assert.ok(!entry.fail, `${name} ${doc} in ${reader}: ${entry.note}, more than ${tol}% (see test/visual/out/report.html)`);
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
<h1>Visual export tests</h1><p>Reference (for "X in reader": poppler's picture of the same file) · current · differences (red). Failing rows are pink.</p>
<table><tr><th></th><th>reference</th><th>current</th><th>differences</th></tr>${results.map((r) => `<tr class="${r.fail ? 'fail' : ''}"><th>${r.name}<br>${r.format}<br><small>${r.note || ''}</small></th><td>${img(r.ref)}</td><td>${img(r.cur)}</td><td>${img(r.diff)}</td></tr>`).join('\n')}</table>`);
}
