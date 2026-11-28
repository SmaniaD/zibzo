// images.js — imagens coladas ou arrastadas para o desenho (PNG, JPG, SVG e a 1ª página de um PDF).
//
// Tudo no navegador. O arquivo vira uma imagem do desenho (shared.js, doc.images): sempre
// regravada por uma tela de pintura (canvas), para o resto do editor só ver dois formatos
// simples (PNG de 8 bits ou JPEG comum), que o PDF e o EPS sabem levar dentro do arquivo.
//   - JPEG (foto) continua JPEG; PNG, GIF, WebP... viram PNG (sem perda), ou JPEG se não têm
//     transparência e o PNG fica pesado demais;
//   - lado maior até MAX_SIDE px, e o arquivo até MAX_IMAGE_CHARS (diminui até caber);
//   - PDF: a 1ª página, pintada pelo pdf.js (vendor/pdfjs, carregado só quando precisa) a
//     ~300 dpi, com o fundo transparente; o tamanho no desenho é o da página.

import { MAX_IMAGE_CHARS } from './shared.js';

const MAX_SIDE = 2400;
const PDF_DPI = 300;

export const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
export const isSvg = (f) => f.type === 'image/svg+xml' || /\.svg$/i.test(f.name || '');
export const isImageFile = (f) => !!f && (/^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(f.type) || isPdf(f) || isSvg(f) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name || ''));

// data URL -> Blob (para a tela usar um endereço blob:, mais leve que repetir o data URL)
export function dataURLBlob(d) {
  const c = d.indexOf(','), bin = atob(d.slice(c + 1)), b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return new Blob([b], { type: d.slice(5, d.indexOf(';')) });
}

const blobURL = (blob) => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => fail(new Error('could not read the file'));
  r.readAsDataURL(blob);
});
const toBlob = (c, type, q) => new Promise((ok) => c.toBlob(ok, type, q));

async function decode(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* o <img> abaixo tenta de novo */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error('this image format is not supported by the browser');
  } finally { URL.revokeObjectURL(url); }
}

// pinta src (w × h) numa tela com o lado maior até `side`; devolve a tela e se há transparência
function paint(src, w, h, side) {
  const k = Math.min(1, side / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d');
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function hasAlpha(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}

// tela -> { d, w, h }: o formato e o tamanho que cabem
async function encode(c, photo) {
  const alpha = hasAlpha(c);
  for (let tries = 0; tries < 8; tries++) {
    let blob = !alpha && photo ? await toBlob(c, 'image/jpeg', 0.9) : await toBlob(c, 'image/png');
    // sem transparência, um PNG pesado (foto colada como PNG) vai como JPEG
    if (blob && !alpha && blob.type === 'image/png' && blob.size > 2.5e6) blob = await toBlob(c, 'image/jpeg', 0.92);
    if (!blob) throw new Error('the browser could not encode the image');
    // PNG ou JPEG (um navegador sem o tipo pedido devolveria PNG: tudo bem)
    const d = await blobURL(blob);
    if (d.length <= MAX_IMAGE_CHARS && /^data:image\/(png|jpeg);base64,/.test(d)) return { d, w: c.width, h: c.height };
    const s = document.createElement('canvas');
    s.width = Math.max(1, Math.round(c.width * 0.75));
    s.height = Math.max(1, Math.round(c.height * 0.75));
    s.getContext('2d').drawImage(c, 0, 0, s.width, s.height);
    c = s;
  }
  throw new Error('the image is too large');
}

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const base = new URL('./vendor/pdfjs/', import.meta.url).href;
  const lib = await import('./vendor/pdfjs/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  pdfjs = { lib, base };
  return pdfjs;
}

async function readPdf(file) {
  const { lib, base } = await loadPdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/',
    isEvalSupported: false,
  });
  const pdf = await task.promise;
  try {
    const page = await pdf.getPage(1);
    const vp1 = page.getViewport({ scale: 1 }); // em pontos (1/72")
    const k = Math.min(PDF_DPI / 72, MAX_SIDE / Math.max(vp1.width, vp1.height));
    const vp = page.getViewport({ scale: k });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vp.width));
    c.height = Math.max(1, Math.round(vp.height));
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: 'rgba(0,0,0,0)' }).promise;
    const out = await encode(c, false);
    // no desenho, o tamanho da página: 1 pt = 1/0,75 px (como nas exportações)
    return { ...out, dw: vp1.width / 0.75, dh: vp1.height / 0.75, pages: pdf.numPages, kind: 'PDF' };
  } finally { pdf.destroy(); }
}

// SVG (de outro programa, ou um arquivo .svg): não vira formas editáveis; o navegador o pinta
// numa tela com folga (até 4× o tamanho natural, para ficar nítido ao ampliar) e ele entra como
// uma imagem PNG, como a página de um PDF. O tamanho no desenho é o natural do SVG.
const SVG_UNITS = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, '': 1 };
function svgLength(v) {
  const m = /^\s*([\d.]+(?:e[-+]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(v || '');
  return m ? parseFloat(m[1]) * SVG_UNITS[(m[2] || '').toLowerCase()] : 0;
}
async function readSvg(file) {
  const text = await file.text();
  const dom = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = dom.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || dom.getElementsByTagName('parsererror').length) throw new Error('not a valid SVG');
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const hasVb = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
  let w = svgLength(root.getAttribute('width')), h = svgLength(root.getAttribute('height'));
  if (!w && !h) [w, h] = hasVb ? [vb[2], vb[3]] : [300, 150];
  else if (!w) w = hasVb ? (h * vb[2]) / vb[3] : h;
  else if (!h) h = hasVb ? (w * vb[3]) / vb[2] : w;
  if (!hasVb) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  if (!root.getAttribute('preserveAspectRatio')) root.setAttribute('preserveAspectRatio', 'none');
  const k = Math.min(4, MAX_SIDE / Math.max(w, h));
  const pw = Math.max(1, Math.round(w * k)), ph = Math.max(1, Math.round(h * k));
  root.setAttribute('width', pw);
  root.setAttribute('height', ph);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('the browser could not draw this SVG'); }
    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    c.getContext('2d').drawImage(img, 0, 0, pw, ph);
    const out = await encode(c, false);
    return { ...out, dw: w, dh: h, pages: 1, kind: 'SVG' };
  } finally { URL.revokeObjectURL(url); }
}

// arquivo (File/Blob) -> { d, w, h (pixels), dw, dh (tamanho natural no desenho), kind, pages }
export async function readImage(file) {
  if (isPdf(file)) return readPdf(file);
  if (isSvg(file)) return readSvg(file);
  const src = await decode(file);
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  if (!w || !h) throw new Error('empty image');
  const photo = file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name || '');
  const out = await encode(paint(src, w, h, MAX_SIDE), photo);
  if (src.close) src.close();
  return { ...out, dw: w, dh: h, pages: 1, kind: photo ? 'JPG' : (file.type.split('/')[1] || 'image').toUpperCase() };
}
