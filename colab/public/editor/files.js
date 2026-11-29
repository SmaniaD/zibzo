// files.js — arquivos: baixar (SVG, PDF, EPS, TikZ, PNG, JPG), o formato .zibzo e o botão Open
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { MAX_OBJECTS, cleanDoc, docBg, drawingBox, imageOf, sortedObjects, toSVG } from '../shared.js';
import { fontFiles, toEPS, toPDF, toPSfrag, toTikZ, zipStore } from '../export.js';
import { openLibrary } from './library-ui.js';
import { cloudName, ghList, ghReady, handOver } from './cloud.js';
import { createDrawing } from '../library.js';
import { store } from '../ui.js';
import { isImageFile } from '../images.js';
import { remapHolds } from '../connect.js';
import { LOCAL, S, actionButtons, filepick, fitView, focus, pageUrl, room, roomName, toWorld, uid } from './state.js';
import { embeddedFontCSS, fontsReady, inFocus, layerOf, loadFonts, usable } from './render.js';
import { clone, exec, seenImages } from './ops.js';
import { net } from './net.js';
import { select } from './selection.js';
import { nextZ } from './commands.js';
import { toast } from './chips.js';
import { openPopup } from './palettes.js';
import { setTool } from './cursor.js';
import { insertImages } from './clipboard.js';

// ---- baixar o desenho. Todos os formatos têm a mesma caixa (a do SVG): SVG, PDF e EPS são
// vetoriais; PNG e JPG são o próprio SVG pintado pelo navegador numa tela.

// na aba de isolamento sai só o que está aberto

export const exportDoc = () => (focus ? { ...S.doc, objects: Object.fromEntries(Object.entries(S.doc.objects).filter(([, o]) => inFocus(o))) } : S.doc);

export function saveFile(parts, type, ext, note = '') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type }));
  a.download = room + (focus ? '-object' : '') + '.' + ext;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${a.download} downloaded${note}`);
}

async function exportSVG() { await fontsReady(); const doc = exportDoc(); saveFile([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], 'image/svg+xml', 'svg'); }
export async function exportPDF() { await fontsReady(); const doc = exportDoc(); saveFile([toPDF(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.otf')) })], 'application/pdf', 'pdf'); }
async function exportEPS() { await fontsReady(); const doc = exportDoc(); saveFile([toEPS(doc, { title: room, fonts: await loadFonts(fontFiles(doc, '.pfa')) })], 'application/postscript', 'eps'); }
// TikZ: só a figura, para dar \input num documento; LaTeX: um .tex completo, que compila sozinho
// Com imagens: um .zip com o arquivo e as imagens (o includegraphics procura ao lado dele)
async function exportTikZ(standalone) {
  await fontsReady();
  const ext = standalone ? 'tex' : 'tikz', name = (room + (focus ? '-object' : '')).replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing', files = [];
  const text = toTikZ(exportDoc(), { title: room, standalone, files, imgBase: name });
  if (!files.length) return saveFile([text], 'text/plain', ext);
  saveFile([zipStore([{ name: `${name}.${ext}`, data: text }, ...files])], 'application/zip', 'zip', ` (${name}.${ext} + ${files.length} image${files.length === 1 ? '' : 's'})`);
}
// LaTeX + PSfrag: um .zip com o EPS (textos e fórmulas trocados por etiquetas) e o .tex que
// as substitui com \psfrag; os dois com o mesmo nome, simples, para o \includegraphics achar
async function exportPSfrag() {
  await fontsReady();
  const name = (room + (focus ? '-object' : '')).replace(/[^A-Za-z0-9_-]/g, '_') || 'drawing';
  const doc = exportDoc();
  // fontes: só para os textos com degradê, padrão ou contorno, que continuam desenhados no EPS
  const { eps, tex } = toPSfrag(doc, { title: room, name, fonts: await loadFonts(fontFiles(doc, '.pfa')) });
  saveFile([zipStore([{ name: `${name}.tex`, data: tex }, { name: `${name}.eps`, data: eps }])], 'application/zip', 'zip', ` (${name}.tex + ${name}.eps, compile with latex + dvips)`);
}

// PNG ou JPG; scale = pontos por px do desenho. O fundo é o do desenho: a cor escolhida (que
// já vem no SVG), transparente se o fundo escolhido for transparente, ou branco, como o papel
// do editor, se nada foi escolhido. JPG não tem transparência: fica branco. A opção "fundo
// transparente" do menu tira qualquer fundo.
async function exportImage(kind, scale, transparent = false) {
  await fontsReady();
  let doc = exportDoc();
  if (transparent) doc = { ...doc, bg: 'none' };
  else if (docBg(doc) === 'none') transparent = true;
  const box = drawingBox(doc);
  // as telas de pintura dos navegadores têm limite de tamanho (o do iPad é o mais apertado)
  const k = Math.min(scale, 8192 / box.w, 8192 / box.h, Math.sqrt(16e6 / (box.w * box.h)));
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  const img = new Image();
  const fail = () => { URL.revokeObjectURL(url); toast('Could not create the image'); };
  // com imagens dentro do SVG, um respiro antes de pintar (o Safari pode ainda estar abrindo as imagens)
  img.onload = () => setTimeout(() => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    const g = c.getContext('2d');
    if (!transparent || kind === 'jpg') { g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    c.toBlob((b) => (b ? saveFile([b], b.type, kind, ` (${c.width} × ${c.height}${k < scale ? ', reduced to fit' : ''})`) : fail()), kind === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
  }, Object.keys(doc.images || {}).length ? 250 : 0);
  img.onerror = fail;
  img.src = url;
}

// ---- formato próprio (.zibzo): o documento como ele é, para abrir de novo aqui ou no
// zibzo de outra pessoa. É JSON: { format, version, room, saved, doc }. Os arquivos antigos
// (.mexendo, formato 'mexendo-drawing') continuam abrindo.
export const FILE_FORMAT = 'zibzo-drawing';
export const FILE_EXT = 'zibzo';
export const OLD_EXT = 'mexendo';
export const isDrawingFile = (raw) => !!raw && (raw.format === FILE_FORMAT || raw.format === 'mexendo-drawing');

function exportNative() {
  // (cleanDoc: só as imagens que os objetos usam)
  saveFile([JSON.stringify({ format: FILE_FORMAT, version: 1, room, saved: new Date().toISOString(), doc: cleanDoc(exportDoc()) })], 'application/json', FILE_EXT);
}

// Abrir um arquivo ACRESCENTA o desenho dele a este (numa sala vazia, dá o desenho do arquivo).
// Tudo ganha identificadores novos, então abrir o mesmo arquivo duas vezes dá duas cópias. O
// nível N do arquivo vai para o nível N daqui; os níveis que faltarem são criados no fundo.
// Também aceita o .json que o servidor entrega em /api/room/<sala>.json.
export function importDrawing(text) {
  if (focus) return toast('Go back to the whole drawing to open a file');
  let raw;
  try { raw = JSON.parse(text); } catch { raw = null; }
  const src = isDrawingFile(raw) ? raw.doc : raw;
  if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects || typeof src.objects !== 'object') return toast('This is not a zibzo drawing file');
  const doc = cleanDoc(src); // a mesma conferência que o servidor faz: o que não for válido fica de fora
  const by = sortedObjects(doc, true), total = Object.keys(doc.objects).length;
  if (!total) return toast('The file has no objects');
  if (Object.keys(S.doc.objects).length + total > MAX_OBJECTS) return toast('Too many objects: the file does not fit in this drawing');
  const wasEmpty = !Object.keys(S.doc.objects).length;
  const ops = [], here = S.doc.layers.map((l) => l.id), shift = here.length - doc.layers.length, target = [];
  doc.layers.forEach((l, i) => { target[i] = i + shift >= 0 ? here[i + shift] : uid(); });
  // os níveis novos entram um a um no fundo; começando pelo mais raso deles, o mais fundo termina embaixo
  for (let i = Math.min(doc.layers.length, -shift) - 1; i >= 0; i--) {
    ops.push({ k: 'ladd', l: { id: target[i], name: doc.layers[i].name, visible: doc.layers[i].visible, locked: doc.layers[i].locked }, at: 0 });
  }
  const groups = new Map(), ids = [], newId = new Map();
  for (const id in doc.objects) newId.set(id, uid());
  doc.layers.forEach((l, i) => {
    for (const o of by.get(l.id)) {
      const c = clone(o);
      c.id = newId.get(o.id); c.layer = target[i];
      if (c.cmp) c.cmp = newId.get(c.cmp) || ''; c.z = nextZ(); // na ordem em que eram pintados, por cima do que já existe no nível
      remapHolds(c, newId); // conectores: as pontas presas seguem os ids novos (sem isto a seta perdia o ímã)
      if (c.group) { if (!groups.has(c.group)) groups.set(c.group, uid()); c.group = groups.get(c.group); }
      ids.push(c.id);
      ops.push({ k: 'add', o: c });
    }
  });
  // as imagens do arquivo (antes dos objetos que as usam), as que este desenho ainda não tem
  const imgs = Object.entries(doc.images || {}).filter(([id]) => !imageOf(S.doc, id));
  for (const [id, im] of imgs) seenImages.set(id, im);
  ops.unshift(...imgs.map(([id, im]) => ({ k: 'img', id, im })));
  // num desenho vazio, o fundo escolhido no arquivo vem junto
  if (wasEmpty && docBg(doc) && docBg(doc) !== docBg(S.doc)) ops.unshift({ k: 'dset', p: { bg: docBg(doc) } });
  // em pedaços, para nenhuma mensagem ao servidor passar do limite (cada pedaço é um passo do desfazer)
  let part = [], size = 0;
  const flush = () => { if (part.length) exec(part); part = []; size = 0; };
  for (const op of ops) {
    const n = JSON.stringify(op).length;
    if (size + n > 400000) flush();
    part.push(op); size += n;
  }
  flush();
  const got = ids.filter((id) => S.doc.objects[id]);
  setTool('select');
  select(got.filter((id) => usable(layerOf(S.doc.objects[id].layer)) && inFocus(S.doc.objects[id])));
  if (wasEmpty) fitView();
  toast(got.length === total ? `${got.length} object${got.length === 1 ? '' : 's'} added from the file` : `${got.length} of ${total} objects added from the file`);
}

// ---- Open (o botão "import"): um arquivo no lugar deste desenho (que continua guardado), numa
// aba nova, ou acrescentado a este; e os desenhos deste aparelho ou da nuvem
const openpick = Object.assign(document.createElement('input'), { id: 'openpick', type: 'file', accept: '.zibzo,.mexendo,.json,application/json' });
let openWhere = 'here';
const openSpot = () => { const r = actionButtons.import.g.getBoundingClientRect(); return [r.left, r.bottom + 8]; };
export function openMenu() {
  const pick = (where) => () => { openWhere = where; openpick.value = ''; openpick.click(); };
  const items = [
    ['Open a file, closing this drawing', pick('here')],
    ['Open a file in a new tab', pick('tab')],
    ['Add a file into this drawing', () => { filepick.value = ''; filepick.click(); }],
  ];
  if (LOCAL) items.push(['Drawings on this device…', openLibrary]);
  if (ghReady()) items.push([`Saved on ${cloudName()}…  (new tab)`, ghList]);
  openPopup(...openSpot(), items, 300);
}
// com servidor: uma sala vazia com o nome do arquivo (nome, nome-2, nome-3...)
async function freeRoom(base) {
  for (let i = 1; i < 40; i++) {
    const name = i === 1 ? base : `${base.slice(0, 60)}-${i}`;
    if (name === room) continue;
    try {
      const r = await fetch(`api/room/${name}.json`, { cache: 'no-store' });
      const d = r.ok ? await r.json() : null;
      if (!d || !Object.keys(d.objects || {}).length) return name;
    } catch { return name; }
  }
  return roomName(`${base.slice(0, 50)}-${Date.now().toString(36)}`);
}
export function exportMenu() {
  const r = actionButtons.export.g.getBoundingClientRect();
  openPopup(r.left, r.bottom + 8, [
    ['zibzo file  (to open again)', exportNative],
    ['SVG  (vector)', exportSVG],
    ['PDF  (vector, same size)', exportPDF],
    ['EPS  (vector)', exportEPS],
    ['TikZ  (to \\input in LaTeX)', () => exportTikZ(false)],
    ['LaTeX  (standalone file)', () => exportTikZ(true)],
    ['LaTeX + PSfrag  (.tex + .eps, zip)', exportPSfrag],
    ['PNG', () => exportImage('png', 1)],
    ['PNG  3× resolution', () => exportImage('png', 3)],
    ['JPG', () => exportImage('jpg', 1)],
    ['JPG  3× resolution', () => exportImage('jpg', 3)],
    ['PNG  3×, transparent background', () => exportImage('png', 3, true)],
  ]);
}

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initFiles() {
  filepick.onchange = () => {
    const file = filepick.files && filepick.files[0];
    if (file) file.text().then(importDrawing, () => toast('Could not read the file'));
    filepick.value = ''; // para o mesmo arquivo poder ser aberto de novo
  };
  openpick.style.display = 'none';
  document.body.appendChild(openpick);
  openpick.onchange = async () => {
    const file = openpick.files && openpick.files[0], where = openWhere;
    openpick.value = '';
    if (!file) return;
    let text = '', raw = null;
    try { text = await file.text(); raw = JSON.parse(text); } catch { raw = null; }
    const src = isDrawingFile(raw) ? raw.doc : raw;
    if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects || typeof src.objects !== 'object') return toast(`${file.name} is not a zibzo drawing file`);
    const base = file.name.replace(/\.(zibzo|mexendo|json)$/i, '');
    const title = (isDrawingFile(raw) && raw.title) || base;
    try {
      let target, big = false;
      // sem servidor: vira um desenho da biblioteca; com servidor: a sala nova pega o arquivo ao abrir (como no ghOpen)
      if (LOCAL) target = await createDrawing(roomName(base), title, cleanDoc(src));
      else {
        target = await freeRoom(roomName(base));
        const pend = { text, path: null };
        store.set('pending.' + target, pend);
        if (!store.get('pending.' + target, null)) { if (!handOver(target, pend)) throw new Error('The drawing is too large to hand over to another page'); big = true; }
      }
      const url = pageUrl(big ? { room: target, handoff: 1 } : { room: target });
      net.flush();
      // a entrega por mensagem precisa desta página viva: um desenho grande abre numa aba nova
      if (where === 'here' && !big) { location.href = url; return; }
      if (window.open(url, '_blank')) return toast(`"${title}" opened in a new tab`);
      // o navegador barrou a aba nova (passou tempo desde o toque): mais um toque abre
      openPopup(...openSpot(), [[`Open "${title.slice(0, 24)}" in a new tab`, () => { if (!window.open(url, '_blank')) location.href = url; }]], 300);
    } catch (e) { toast(e && e.message ? e.message : String(e)); }
  };
  // também dá para arrastar o arquivo para cima do desenho
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (!files.length) return;
    e.preventDefault();
    // imagens (PNG, JPG, PDF...) entram onde foram soltas; um desenho (.zibzo) é acrescentado
    const imgs = files.filter(isImageFile);
    if (imgs.length) return insertImages(imgs, toWorld(e.clientX, e.clientY));
    files[0].text().then(importDrawing, () => toast('Could not read the file'));
  });
}
