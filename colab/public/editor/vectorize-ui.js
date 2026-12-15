// editor/vectorize-ui.js — "Vectorize…" for a selected image (Info panel): a dialog with the filters and the tracing
// options, a live preview, and the result pasted as a group of editable shapes right over the image (one undo).
// The work runs in a Web Worker (vectorize/worker.js); the tracing itself is in public/vectorize/.

import { MAX_OBJECTS, imageOf } from '../shared.js';
import { store } from '../ui.js';
import { vectorObjects } from '../vectorize/objects.js';
import { DEFAULTS, PRESETS, suggest } from '../vectorize/vectorize.js';
import { shrink } from '../vectorize/filters.js';
import { S } from './state.js';
import { exec, joinUndo, undoSteps } from './ops.js';
import { addCopies } from './commands.js';
import { toast } from './chips.js';

const PREVIEW_SIDE = 800; // the preview works on a copy at most this big (the final tracing uses every pixel)
const KEY = 'vectorize'; // localStorage: whether to keep the image

// ---- the worker: one job at a time; while it works only the newest request waits
let worker = null, busy = false, waiting = null, seq = 0;
const pending = new Map();
function run(img, opts) {
  return new Promise((resolve, reject) => {
    const job = { id: ++seq, img, opts, resolve, reject };
    if (busy) { if (waiting) waiting.resolve(null); waiting = job; } else send(job);
  });
}
function send(job) {
  if (!worker) {
    worker = new Worker(new URL('../vectorize/worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const job = pending.get(e.data.id);
      pending.delete(e.data.id);
      busy = false;
      if (job) { if (e.data.error) job.reject(new Error(e.data.error)); else job.resolve(e.data); }
      if (waiting) { const w = waiting; waiting = null; send(w); }
    };
    worker.onerror = (e) => {
      busy = false;
      for (const j of pending.values()) j.reject(new Error(e.message || 'the tracer stopped'));
      pending.clear();
      worker.terminate(); worker = null;
    };
  }
  busy = true;
  pending.set(job.id, job);
  // (the pixels are copied: the dialog keeps its own)
  worker.postMessage({ id: job.id, img: { w: job.img.w, h: job.img.h, data: job.img.data.slice() }, opts: job.opts });
}

// ---- pixels of a stored image
function pixelsOf(im) {
  return new Promise((resolve, reject) => {
    const pic = new Image();
    pic.onload = () => {
      const c = document.createElement('canvas');
      c.width = im.w; c.height = im.h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(pic, 0, 0, im.w, im.h);
      const d = g.getImageData(0, 0, im.w, im.h);
      resolve({ w: im.w, h: im.h, data: d.data });
    };
    pic.onerror = () => reject(new Error('the image could not be read'));
    pic.src = im.d;
  });
}

// ---- the dialog
const CONTROLS = [
  // key, label, min, max, step, modes (b = black and white, c = colors, l = center lines), text of the value
  ['colors', 'Colors', 1, 16, 1, 'c', (v) => (v < 2 ? 'auto' : String(v))],
  ['threshold', 'Threshold', 1, 255, 1, 'bl', (v) => String(v)],
  ['brightness', 'Brightness', -100, 100, 1, 'bcl', (v) => (v > 0 ? `+${v}` : String(v))],
  ['contrast', 'Contrast', -100, 100, 1, 'bcl', (v) => (v > 0 ? `+${v}` : String(v))],
  ['blur', 'Blur (smooths noise)', 0, 10, 0.5, 'bcl', (v) => (v ? `${v} px` : 'off')],
  ['smooth', 'Smooth, keeping edges', 0, 8, 1, 'bcl', (v) => (v ? `${v} px` : 'off')],
  ['turdsize', 'Ignore spots up to', 0, 400, 1, 'bcl', (v) => `${v} px²`],
  ['alphamax', 'Corners', 0, 1.34, 0.01, 'bc', (v) => (v <= 0.05 ? 'all sharp (polygon)' : v >= 1.33 ? 'all round' : v.toFixed(2))],
  ['opttolerance', 'Fewer points', 0, 1.5, 0.05, 'bcl', (v) => (v ? v.toFixed(2) : 'off')],
];
const PRESET_BUTTONS = [['logo', 'Logo', 'Black and white shapes (logos, ink drawings, scanned text)'],
  ['drawing', 'Drawing', 'Flat colors, as many as needed, background kept (illustrations, diagrams, screenshots)'],
  ['photo', 'Photo', '16 colors after an edge-keeping smoothing, specks merged (photos)'],
  ['sketch', 'Sketch', 'Strokes along the middle of the lines (pencil sketches, handwriting)']];
const MODES = [['bw', 'Black and white', 'One color: the dark parts become shapes (logos, ink drawings, scans of text)'],
  ['color', 'Colors', 'A few colors, one stack of shapes for each (posters, flat illustrations)'],
  ['center', 'Center lines', 'Lines become strokes along their middle (pencil sketches, handwriting)']];

let dlg = null, state = null;

function build() {
  dlg = document.createElement('dialog');
  dlg.id = 'vecDialog';
  dlg.innerHTML = `
  <form method="dialog" autocomplete="off">
    <h2>Vectorize image</h2>
    <div class="vecbody">
      <div class="vecview"><div class="vecstage"><img alt="" data-v="original"><canvas data-v="filtered"></canvas><svg data-v="result" xmlns="http://www.w3.org/2000/svg"></svg></div></div>
      <div class="vecside">
        <div class="vecseg" data-g="preset">${PRESET_BUTTONS.map(([k, t, tip]) => `<button type="button" data-preset="${k}" title="${tip}">${t}</button>`).join('')}</div>
        <div class="vecseg" data-g="mode">${MODES.map(([k, t, tip]) => `<button type="button" data-mode="${k}" title="${tip}">${t}</button>`).join('')}</div>
        <div class="vecseg" data-g="view"><button type="button" data-view="result">Result</button><button type="button" data-view="filtered">Filtered</button><button type="button" data-view="original">Original</button></div>
        ${CONTROLS.map(([k, t, min, max, step]) => `<label class="vecrange" data-k="${k}"><span>${t}<b></b></span><input type="range" min="${min}" max="${max}" step="${step}"></label>`).join('')}
        <label class="check" data-k="auto"><input type="checkbox" data-c="auto"> Automatic threshold</label>
        <label class="check" data-k="invert"><input type="checkbox" data-c="invert"> Invert (light lines on a dark ground)</label>
        <label class="check" data-k="background"><input type="checkbox" data-c="background"> Keep the background color as a shape</label>
        <label class="check"><input type="checkbox" data-c="keep"> Keep the image under the shapes</label>
        <p class="vecinfo"></p>
      </div>
    </div>
    <div class="row"><span class="gap"></span><button type="button" data-do="cancel">Cancel</button><button type="button" data-do="ok" class="main">Vectorize</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.preset) { usePreset(b.dataset.preset); refresh(true); }
    else if (b.dataset.mode) { state.opts.mode = b.dataset.mode; state.preset = null; refresh(true); }
    else if (b.dataset.view) { state.view = b.dataset.view; refresh(false); }
    else if (b.dataset.do === 'cancel') dlg.close();
    else if (b.dataset.do === 'ok') finish();
  });
  for (const lab of dlg.querySelectorAll('.vecrange')) {
    const inp = lab.querySelector('input'), k = lab.dataset.k;
    inp.addEventListener('input', () => {
      state.opts[k] = +inp.value;
      if (k === 'threshold') state.opts.auto = false;
      state.preset = null;
      refresh(true);
    });
  }
  for (const c of dlg.querySelectorAll('input[type=checkbox]')) {
    c.addEventListener('change', () => {
      const k = c.dataset.c;
      if (k === 'keep') state.keep = c.checked; else { state.opts[k] = c.checked; state.preset = null; }
      refresh(k !== 'keep');
    });
  }
  dlg.addEventListener('close', () => { if (state) { store.set(KEY, { keep: state.keep }); state = null; } });
}

// a preset's options over the defaults (the threshold goes back to automatic)
function usePreset(name) {
  const p = PRESETS[name];
  state.opts = { ...DEFAULTS, ...p, threshold: 128, auto: true };
  state.preset = name;
}

// the controls show the options; `again` = run the preview
let timer = 0;
function refresh(again) {
  const o = state.opts, mode = o.mode === 'color' ? 'c' : o.mode === 'center' ? 'l' : 'b';
  for (const b of dlg.querySelectorAll('[data-preset]')) b.classList.toggle('on', b.dataset.preset === state.preset);
  for (const b of dlg.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === o.mode);
  for (const b of dlg.querySelectorAll('[data-view]')) b.classList.toggle('on', b.dataset.view === state.view);
  for (const v of dlg.querySelectorAll('[data-v]')) v.style.display = v.dataset.v === state.view ? '' : 'none';
  for (const [k, , , , , modes, text] of CONTROLS) {
    const lab = dlg.querySelector(`.vecrange[data-k="${k}"]`), inp = lab.querySelector('input');
    lab.style.display = modes.includes(mode) ? '' : 'none';
    const v = k === 'threshold' && o.auto ? state.autoT ?? 128 : o[k];
    inp.value = v;
    lab.querySelector('b').textContent = k === 'threshold' && o.auto ? `${v} (automatic)` : text(+v);
  }
  dlg.querySelector('[data-k="auto"]').style.display = mode === 'c' ? 'none' : '';
  dlg.querySelector('[data-k="invert"]').style.display = mode === 'c' ? 'none' : '';
  dlg.querySelector('[data-k="background"]').style.display = mode === 'c' ? '' : 'none';
  dlg.querySelector('[data-c="auto"]').checked = !!o.auto;
  dlg.querySelector('[data-c="invert"]').checked = !!o.invert;
  dlg.querySelector('[data-c="background"]').checked = !!o.background;
  dlg.querySelector('[data-c="keep"]').checked = state.keep;
  if (!again) return;
  clearTimeout(timer);
  timer = setTimeout(preview, 60);
}

const optsFor = (o, scale) => ({ ...o, threshold: o.auto ? null : o.threshold, scale });

async function preview() {
  if (!state) return;
  const st = state, info = dlg.querySelector('.vecinfo');
  info.textContent = 'Tracing…';
  let r;
  try { r = await run(st.px, optsFor(st.opts, st.k)); } catch (e) { if (st === state) info.textContent = `Could not trace: ${e.message}`; return; }
  if (!r || st !== state) return; // a newer preview took its place, or the dialog closed
  if (r.info.threshold != null) { st.autoT = r.info.threshold; if (st.opts.auto) refresh(false); }
  // the filtered picture
  const cv = dlg.querySelector('canvas');
  cv.width = r.preview.w; cv.height = r.preview.h;
  cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.preview.data), r.preview.w, r.preview.h), 0, 0);
  // the result, as SVG paths (picture pixels)
  const svg = dlg.querySelector('svg');
  const f = (v) => Math.round(v * 10) / 10;
  let html = '', pts = 0;
  for (const it of r.items) {
    if (it.kind === 'fill') {
      let d = '';
      for (const s of it.subs) { d += `M${f(s.pts[0][0])} ${f(s.pts[0][1])}`; for (const g of s.segs) d += `C${g.map(f).join(' ')}`; d += 'Z'; pts += s.segs.length; }
      html += `<path d="${d}" fill="${it.color}"/>`;
    } else {
      const n = it.nodes;
      let d = `M${f(n[0])} ${f(n[1])}`;
      for (let i = 6; i < n.length; i += 6) d += `C${f(n[i - 2])} ${f(n[i - 1])} ${f(n[i + 2])} ${f(n[i + 3])} ${f(n[i])} ${f(n[i + 1])}`;
      if (it.closed) { const L = n.length - 6; d += `C${f(n[L + 4])} ${f(n[L + 5])} ${f(n[2])} ${f(n[3])} ${f(n[0])} ${f(n[1])}Z`; }
      pts += n.length / 6;
      html += `<path d="${d}" fill="none" stroke="${it.color}" stroke-width="${f(it.width)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  }
  svg.innerHTML = html;
  const n = r.items.length;
  info.textContent = `${n} shape${n === 1 ? '' : 's'}, ${pts} points${st.k < 1 ? ' (preview of a smaller copy: the result uses every pixel)' : ''}${r.info.colors ? `. Colors: ${r.info.colors.join(' ')}` : ''}`;
}

// trace at full size and paste the shapes over the image
async function finish() {
  const st = state;
  if (!st) return;
  const ok = dlg.querySelector('[data-do="ok"]'), info = dlg.querySelector('.vecinfo');
  ok.disabled = true;
  info.textContent = 'Tracing every pixel…';
  let r;
  try { r = await run(st.px, optsFor(st.opts, 1)); } catch (e) { info.textContent = `Could not trace: ${e.message}`; ok.disabled = false; return; }
  ok.disabled = false;
  if (!r || st !== state) return;
  const img = S.doc.objects[st.id];
  if (!img) { dlg.close(); toast('The image is gone'); return; }
  const objs = vectorObjects(r.items, img, st.px.w, st.px.h);
  if (!objs.length) { info.textContent = 'Nothing to trace with these options'; return; }
  if (Object.keys(S.doc.objects).length + objs.length > MAX_OBJECTS) { info.textContent = `Too many shapes (${objs.length}) for this drawing: ignore bigger spots or use fewer colors`; return; }
  for (const o of objs) o.layer = img.layer; // (addCopies moves them to the current level when that one is hidden or locked)
  dlg.close();
  const from = undoSteps();
  addCopies(objs, 0, 0, { objects: Object.fromEntries(objs.map((o) => [o.id, o])) });
  if (!st.keep) exec([{ k: 'del', id: img.id }]);
  joinUndo(from); // shapes in, image out: one undo
  toast(`${objs.length} shape${objs.length === 1 ? '' : 's'} made from the image, as one group${st.keep ? ' (the image is still under them)' : ''}`);
}

// opens the dialog for an image object
export async function openVectorize(o) {
  const im = o && o.type === 'image' && imageOf(S.doc, o.img);
  if (!im) return toast('Select an image to vectorize');
  let px;
  try { px = await pixelsOf(im); } catch (e) { return toast(`Vectorize: ${e.message}`); }
  if (!dlg) build();
  const saved = store.get(KEY, {});
  state = { id: o.id, px, opts: null, preset: null, keep: saved?.keep !== false, view: 'result', k: Math.min(1, PREVIEW_SIDE / Math.max(px.w, px.h)), autoT: null };
  // the preset that suits this picture (a photo, a logo or a drawing; see suggest)
  const s = suggest(shrink(px, Math.min(1, 600 / Math.max(px.w, px.h))));
  usePreset(s.preset);
  state.opts.background = s.opts.background ?? state.opts.background;
  const stage = dlg.querySelector('.vecstage');
  stage.style.aspectRatio = `${px.w} / ${px.h}`;
  dlg.querySelector('img').src = im.d;
  dlg.querySelector('svg').setAttribute('viewBox', `0 0 ${px.w} ${px.h}`);
  dlg.querySelector('svg').innerHTML = '';
  dlg.querySelector('.vecinfo').textContent = '';
  dlg.showModal();
  refresh(true);
}
