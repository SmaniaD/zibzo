// object-buttons.js — botões de objeto (Copy object)
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { membersOf } from '../boolean.js';
import { pasteZibzo, selectionDoc, selectionObjects } from './clipboard.js';
import { drawingBox, fillLayers, hatchTile, imageOf, toSVG } from '../shared.js';
import { button, clamp, el, icon, store, STORE_PREFIX, ui } from '../ui.js';
import { refreshStyles } from './styles-panel.js';
import { $, BLUE, COLORS, G, S, actionButtons, buttons, colorpick, panels, r2, toWorld, uid } from './state.js';
import { buildTree, embeddedFontCSS, fontsReady } from './render.js';
import { clone, exec, seenImages } from './ops.js';
import { ov, selected, withGroups } from './selection.js';
import { activeLayerOK, fillable, setStyle } from './commands.js';
import { toast } from './chips.js';
import { addStrip, freeSpot, openPopup, removeStrip, saveLayout } from './palettes.js';
import { handOff, refreshCursor, setCursor } from './cursor.js';
import { setPickLock } from './lock-help.js';
import { dragFigure, figureAt, outlineOn, setPickStyle } from './style-buttons.js';

// ---- botões de objeto
// O botão "Copy object" (Modify) guarda uma cópia da seleção (ou da figura tocada / onde ele é
// solto, com o grupo dela) num botão novo, chamado "Object", cujo desenho é a miniatura dela.
// Tocar no botão põe uma cópia idêntica no meio da tela; arrastá-lo até o desenho põe a cópia
// onde ele for solto; segurá-lo abre o menu (pôr no meio, trocar pela seleção, mover para outra
// paleta, remover). Ficam neste navegador: os objetos e a miniatura no localStorage
// (`zibzo.objbtns`), as imagens que eles usam no IndexedDB (zibzo-objects), pelo hash.
//   def = { id, objs: [objetos, com as formas guardadas nas combinadas], th: miniatura (PNG), im?: imagens (sem IndexedDB) }

export const objDefs = new Map(); // nome do botão ('obj:<id>') -> def
// (S.ui.pickingObject: ver o estado, lá em cima)

// as imagens dos botões de objeto, no IndexedDB (uma imagem grande não cabe no localStorage)
let objDBp = null;
function objDB() {
  return (objDBp ||= new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('zibzo-objects', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('images');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
}
async function objImages(mode, fn) {
  const db = await objDB();
  return new Promise((ok, fail) => {
    const t = db.transaction('images', mode), out = fn(t.objectStore('images'));
    t.oncomplete = () => ok(out);
    t.onerror = t.onabort = () => fail(t.error);
  });
}
const usedImages = (objs) => [...new Set(objs.filter((o) => o.type === 'image' && typeof o.img === 'string').map((o) => o.img))];

function saveObjects() {
  try { localStorage.setItem(STORE_PREFIX + 'objbtns', JSON.stringify([...objDefs.values()])); return true; } catch { return false; }
}

// a figura e o grupo dela, com as formas guardadas nas combinadas
function objectsWithMembers(ids) {
  const out = [], seen = new Set();
  const add = (o) => { if (!o || seen.has(o.id)) return; seen.add(o.id); out.push(o); for (const m of membersOf(S.doc, o.id)) add(m); };
  for (const id of ids) add(S.doc.objects[id]);
  return out;
}

// a miniatura: o desenho dos objetos num PNG de até 96 px (o botão mostra 40×40)
async function objectThumb(objs) {
  await fontsReady();
  const doc = selectionDoc(objs), box = drawingBox(doc, 4);
  const k = 96 / Math.max(box.w, box.h);
  const url = URL.createObjectURL(new Blob([toSVG(doc, { fontCSS: await embeddedFontCSS(doc) })], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (objs.some((o) => o.type === 'image')) await new Promise((r) => setTimeout(r, 250)); // o Safari ainda abrindo as imagens
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * k));
    c.height = Math.max(1, Math.round(box.h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

// o desenho do botão: a miniatura numa caixa clara de 40×40
function objectPreview(parent, d) {
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  if (d.th) el('image', { href: d.th, x: 8, y: 8, width: 34, height: 34, preserveAspectRatio: 'xMidYMid meet' }, g);
  return g;
}
export function objectLabel(b) {
  b.setLabel(S.labels ? 'Object' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}
const OBJ_TITLE = 'Object: tap to add a copy in the middle of the screen; drag it (or hold and drag it) onto the drawing to put the copy there; hold without moving for options';

function addObjectButton(d) {
  const name = 'obj:' + d.id;
  const b = button({
    icon: null,
    title: OBJ_TITLE,
    tap: () => dropObjectCopy(name, null),
    dragOut: (e) => handOff(e, () => objectDropAction(name, e)),
    // segurar e arrastar também põe a cópia onde soltar; segurar e soltar sem mexer abre o menu
    hold: (e) => handOff(e, () => objectDropAction(name, e, true)),
  });
  b.name = name;
  b.preview = objectPreview(b.g, d);
  objDefs.set(name, d);
  buttons[name] = b;
  objectLabel(b);
  return b;
}
function redrawObjectButton(name) {
  const b = buttons[name], d = objDefs.get(name);
  b.preview.remove();
  b.preview = objectPreview(b.g, d);
  objectLabel(b);
}

export function loadObjects() {
  const list = store.get('objbtns', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, 200)) {
    if (!d || typeof d.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(d.id) || !Array.isArray(d.objs) || !d.objs.length) continue;
    const objs = d.objs.filter((o) => o && typeof o === 'object' && typeof o.id === 'string' && typeof o.type === 'string');
    if (!objs.length) continue;
    addObjectButton({ id: d.id, objs, th: typeof d.th === 'string' && d.th.startsWith('data:image/') ? d.th : '', ...(d.im && typeof d.im === 'object' ? { im: d.im } : {}) });
  }
}

export function setPickObject(on) {
  S.ui.pickingObject = on;
  if (on && S.ui.pickingStyle) setPickStyle(false);
  if (on && S.ui.pickingLock) setPickLock(false);
  actionButtons.copyobject?.setActive(on);
  refreshCursor();
  if (on) toast('Tap a figure to keep a copy of it in a button (or select objects first)');
}

// a paleta dos botões de objeto: a do mais recente; se não houver, uma nova perto do "Copy object"
function objectStrip() {
  for (const name of [...objDefs.keys()].reverse()) if (buttons[name]?.strip) return buttons[name].strip;
  const c = actionButtons.copyobject, r = c.g.getBoundingClientRect(), H = c.strip ? c.strip.horizontal : true;
  const spot = c.strip
    ? freeSpot(Math.round(c.strip.x + (H ? 0 : c.strip.span + 15)), Math.round(c.strip.y + (H ? c.strip.span + 15 : 0)), H ? 110 : 50, H ? 50 : 110)
    : freeSpot(Math.round(r.left), Math.round(r.bottom + 15), H ? 110 : 50, H ? 50 : 110);
  return addStrip({ id: 'p' + uid(), ...spot, h: H, o: true, b: [] });
}

// guarda os objetos (e as imagens deles) no botão `name` (novo, se ele não existir)
async function storeObject(objs, name = null) {
  if (!objs.length) return;
  const copy = objs.map(clone);
  for (const o of copy) delete o.lock; // a cópia nasce livre
  if (JSON.stringify(copy).length > 2e6) return toast('Too big for a button: select fewer objects');
  let th = '';
  try { th = await objectThumb(copy); } catch { th = ''; }
  const d = { id: name ? objDefs.get(name).id : uid(), objs: copy, th };
  const imgs = usedImages(copy).map((id) => [id, imageOf(S.doc, id) || seenImages.get(id)]).filter(([, im]) => im);
  if (imgs.length) {
    try { await objImages('readwrite', (st) => { for (const [id, im] of imgs) st.put({ d: im.d, w: im.w, h: im.h }, id); }); }
    catch { d.im = Object.fromEntries(imgs.map(([id, im]) => [id, { d: im.d, w: im.w, h: im.h }])); } // sem IndexedDB: junto do botão
  }
  const old = name && objDefs.get(name);
  if (old) { objDefs.set(name, d); redrawObjectButton(name); }
  else {
    const strip = objectStrip(), b = addObjectButton(d);
    name = b.name;
    strip.insert(b);
    strip.clampToView();
  }
  if (!saveObjects()) {
    // não coube no armazenamento do navegador: desfaz
    if (old) { objDefs.set(name, old); redrawObjectButton(name); } else removeObject(name, true);
    saveObjects();
    return toast('Not enough room in this browser for this object button');
  }
  saveLayout();
  pruneObjectImages();
  toast(old ? 'Object button replaced' : 'Object kept: tap the new button to add a copy, or drag it onto the drawing');
}

export function copyObjectFrom(ids) {
  setPickObject(false);
  const objs = objectsWithMembers(ids);
  if (!objs.length) return toast('Select objects first, or tap Copy object and then a figure');
  storeObject(objs);
}

// as imagens que nenhum botão usa mais saem do IndexedDB
function pruneObjectImages() {
  const keep = new Set([...objDefs.values()].flatMap((d) => usedImages(d.objs)));
  objImages('readwrite', (st) => {
    const r = st.getAllKeys();
    r.onsuccess = () => { for (const k of r.result) if (!keep.has(k)) st.delete(k); };
  }).catch(() => {});
}

// as imagens que os objetos usam, para a cópia levar junto (do botão, do IndexedDB ou deste desenho)
async function objectImages(d) {
  const out = {}, missing = [];
  for (const id of usedImages(d.objs)) {
    const im = d.im?.[id] || imageOf(S.doc, id) || seenImages.get(id);
    if (im) out[id] = im; else missing.push(id);
  }
  if (missing.length) {
    try {
      await objImages('readonly', (st) => {
        for (const id of missing) { const r = st.get(id); r.onsuccess = () => { if (r.result?.d) out[id] = r.result; }; }
      });
    } catch { /* sem IndexedDB */ }
  }
  return out;
}

// põe uma cópia dos objetos do botão com o centro em `at` (no mundo; null = meio da tela)
async function dropObjectCopy(name, at) {
  const d = objDefs.get(name);
  if (!d || !activeLayerOK()) return;
  if (S.ui.pickingObject) setPickObject(false);
  const images = await objectImages(d);
  // um objeto cuja imagem se perdeu (armazenamento do navegador limpo) fica de fora
  const objs = d.objs.filter((o) => o.type !== 'image' || images[o.img]);
  if (objs.length < d.objs.length) toast(objs.length ? 'Some images of this object were lost in this browser' : 'The image of this object was lost in this browser');
  if (!objs.length) return;
  pasteZibzo({ objects: objs, images, room: null }, at || toWorld(window.innerWidth / 2, window.innerHeight / 2));
}

// arrastar o botão de objeto até o desenho: a cópia fica onde ele for solto
function objectDropAction(name, e, held = false) {
  const d = objDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  objectPreview(ghost, d);
  setCursor('copy');
  let at = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 25})`);
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    const overPanel = Object.values(panels).some((p) => p.g.contains(top));
    at = top && (G.menu.contains(top) || G.top.contains(top) || overPanel) ? null : toWorld(ev.clientX, ev.clientY);
  };
  const done = () => ghost.remove();
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (held && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) return objectMenu(name, ev);
      if (at) dropObjectCopy(name, at);
      else if (!held) toast('Drop the object on the drawing');
    },
    cancel: done,
  };
}

// "Copy object" ligado: o toque numa figura guarda ela (e o grupo dela)
export function pickObjectAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const id = figureAt(ev);
      if (!id) return toast('Tap a figure to keep a copy of it in a button');
      copyObjectFrom([...withGroups([id])]);
    },
    cancel() {},
  };
}

// arrastar o "Copy object" até uma figura: ela (e o grupo dela) vira um botão
export function objectPickDropAction(e) {
  if (S.ui.pickingObject) setPickObject(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('copyobject'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let ids = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    const id = dragFigure(ev);
    ids = id && S.doc.objects[id] ? [...withGroups([id])] : null;
    outlineOn(hi, ids ? ids.map((i) => S.doc.objects[i]).filter(Boolean) : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (ids) copyObjectFrom(ids);
      else toast('Drop Copy object on a figure to keep a copy of it in a button');
    },
    cancel: done,
  };
}

function objectMenu(name, ev) {
  const items = [['Add a copy in the middle', () => dropObjectCopy(name, null)]];
  if (S.sel.size) items.push(['Replace with the selection', () => storeObject(selectionObjects(), name)]);
  items.push(
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this object button', () => removeObject(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}

function removeObject(name, quiet = false) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  objDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  if (quiet) return;
  saveObjects();
  saveLayout();
  pruneObjectImages();
  toast('Object button removed');
}

export function setGrid(on) {
  S.grid = on;
  store.set('grid', on);
  $('gridRect').setAttribute('visibility', on ? 'visible' : 'hidden');
  actionButtons.grid?.setActive(on);
}

export const label = (parent, x, y, text, attrs) => {
  const t = el('text', { x, y, 'font-size': 11, fill: 'var(--panel-text)', 'pointer-events': 'none', ...attrs }, parent);
  t.textContent = text;
  return t;
};

// espessura: a barra é quadrática (mais precisão nos traços finos)
export const swFromT = (t) => Math.round((1 + 59 * t * t) * 2) / 2;
export const tFromSw = (sw) => Math.sqrt(clamp((sw - 1) / 59, 0, 1));

export function swatchRow(body, y, key, pad, noNone = false) {
  const SZ = 36, GAP = 4;
  const current = S.style[key];
  const items = [noNone ? '#868e96' : 'none', ...COLORS, 'custom']; // cor que não pode faltar: cinza no lugar de "sem cor"
  const isCustom = !items.includes(current);
  items.forEach((c, i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    const on = c === 'custom' ? isCustom : c === current;
    el('title', null, g).textContent = c === 'none' ? 'No color' : c === 'custom' ? 'Pick another color' : c;
    // a cor numa peça e a borda em outra
    el('rect', { width: SZ, height: SZ, rx: 7, fill: c === 'none' ? 'white' : c === 'custom' ? (isCustom ? current : 'url(#rainbow)') : c }, g);
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'none', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (on) el('rect', { x: 3, y: 3, width: SZ - 6, height: SZ - 6, rx: 5, fill: 'none', stroke: 'white', 'stroke-width': 1.5 }, g);
    if (c === 'none') el('path', { d: `M6 ${SZ - 6} L${SZ - 6} 6`, stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    if (c === 'custom' && !isCustom) el('path', { d: 'M18 11 V25 M11 18 H25', stroke: 'white', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    ui(g, {
      tap() {
        if (c !== 'custom') return setStyle(key, c);
        colorpick.value = isCustom ? current.slice(0, 7) : '#1971c2';
        colorpick.oninput = () => setStyle(key, colorpick.value);
        colorpick.onchange = null; // (o seletor do fundo usa o onchange)
        colorpick.click();
      },
    });
  });
  return y + 2 * (SZ + GAP);
}

export const HATCH_BUTTONS = [
  ['solid', 'No pattern'], ['diag1', 'Hatch /'], ['diag2', 'Hatch \\'], ['horiz', 'Horizontal hatch'], ['vert', 'Vertical hatch'],
  ['cross', 'Cross hatch'], ['grid', 'Grid'], ['checker', 'Checkerboard'], ['dots', 'Dots'], ['zig', 'Zigzag'],
];

export const HGAP = [3, 60]; // menor e maior espaçamento da barra

function setHatch(kind) {
  // padrão sem cor não apareceria: usa a cor do traço
  if (kind !== 'solid' && S.style.hcol === 'none') S.style.hcol = S.style.stroke === 'none' ? '#1e1e1e' : S.style.stroke;
  if (kind !== 'solid' && S.style.hatch === 'solid') fillTarget = 'hcol'; // a próxima cor escolhida pinta o padrão
  setStyle('hatch', kind);
}

// Tipo do fundo: cor lisa ou degradê (linear, radial)
const GRAD_BUTTONS = [['none', 'Solid color'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']];
// qual cor a grade de cores do preenchimento está mudando: 'fill' (fundo ou começo do degradê) ou
// 'fill2' (fim do degradê) ou 'hcol' (padrão)
export let fillTarget = 'stroke';

function setGrad(kind) {
  // degradê sem cor de começo não apareceria: usa a cor do traço
  if (kind !== 'none' && S.style.fill === 'none') setStyle('fill', S.style.stroke === 'none' || S.style.stroke === S.style.fill2 ? '#1971c2' : S.style.stroke);
  if (kind !== 'none' && S.style.grad === 'none') fillTarget = 'fill2';
  if (kind !== S.style.grad) S.style.gpts = [];
  setStyle('grad', kind);
}

// Inverte as cores do degradê (começo <-> fim) no estilo e nos objetos selecionados
function invertGrad() {
  const st = S.style;
  if (st.fill !== 'none' && st.fill2 !== 'none') [st.fill, st.fill2] = [st.fill2, st.fill];
  store.set('style', st);
  const ops = [];
  for (const o of selected()) {
    if (!fillable(o)) continue;
    const fl = fillLayers(o);
    if (fl.grad) ops.push({ k: 'set', id: o.id, p: { fill: fl.c2, fill2: fl.base } });
  }
  if (ops.length) exec(ops);
  refreshStyles();
}

export function gradRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  GRAD_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + i * (SZ + GAP)} ${y})` }, body);
    const on = kind === S.style.grad;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    let fill = '#1b1b1b';
    if (kind !== 'none') {
      const id = 'ui-g-' + kind, grad = el(kind === 'linear' ? 'linearGradient' : 'radialGradient', { id }, g);
      el('stop', { offset: 0, 'stop-color': '#1b1b1b' }, grad);
      el('stop', { offset: 1, 'stop-color': '#e9ecef' }, grad);
      fill = `url(#${id})`;
    }
    el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
    ui(g, { tap: () => setGrad(kind) });
  });
  return y + SZ + GAP;
}

// Abas da grade de cores do preenchimento (só quando há mais de uma cor para escolher)
// Abas da seção Colors: qual cor a grade muda. O traço sempre; com preenchimento, o fundo (ou, com
// degradê, o começo e o fim, com o botão de inverter entre eles) e o padrão, se houver.
export function colorTargets(body, y, pad, inner, withFill) {
  const st = S.style, grad = withFill && st.grad !== 'none', pat = withFill && st.hatch !== 'solid';
  const list = [['stroke', 'Stroke'], ...(withFill ? [['fill', grad ? 'Start' : 'Background']] : []), ...(grad ? [['fill2', 'End']] : []), ...(pat ? [['hcol', 'Pattern']] : [])];
  if (!list.some(([k]) => k === fillTarget)) fillTarget = 'stroke';
  if (list.length < 2) return y;
  // duas abas por linha (os nomes não cabem em três); com degradê, a segunda linha é começo, inverter
  // e fim, perto das duas cores, e o padrão vai ao lado do traço
  const GAP = 4, INV = 26;
  const find = (k) => list.find((it) => it[0] === k);
  const rows = grad ? [[find('stroke'), ...(pat ? [find('hcol')] : [])], [find('fill'), find('fill2')]] : [list.slice(0, 2), ...(list.length > 2 ? [list.slice(2)] : [])];
  const tab = ([key, text], x, ty, w) => {
    const on = key === fillTarget, c = st[key];
    const g = el('g', { transform: `translate(${r2(x)} ${ty})` }, body);
    el('title', null, g).textContent = key === 'stroke' ? 'Stroke color (lines, outlines, pen, plain text)' : key === 'fill' ? (grad ? 'Gradient start color' : 'Fill background color') : key === 'fill2' ? 'Gradient end color' : 'Pattern color';
    el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
    el('rect', { x: 6, y: 7, width: 12, height: 12, rx: 3, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1 }, g);
    if (c === 'none') el('path', { d: 'M7 18L17 8', stroke: '#e03131', 'stroke-width': 1.5 }, g);
    el('text', { x: 23, y: 17.5, 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
    ui(g, { tap: () => { fillTarget = key; refreshStyles(); } });
  };
  rows.forEach((row, r) => {
    const ty = y + r * (26 + GAP);
    if (grad && r === 1) {
      const w = (inner - INV - 2 * GAP) / 2;
      tab(row[0], pad, ty, w);
      const g = el('g', { transform: `translate(${r2(pad + w + GAP)} ${ty})` }, body);
      el('title', null, g).textContent = 'Swap the gradient colors (start <-> end)';
      el('rect', { width: INV, height: 26, rx: 6, fill: 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
      // duas setas em sentidos opostos
      el('path', { d: 'M5 10H19M15 6L19 10L15 14M19 17H5M9 13L5 17L9 21', fill: 'none', stroke: '#1b1b1b', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
      ui(g, { tap: invertGrad });
      tab(row[1], pad + w + INV + 2 * GAP, ty, w);
    } else {
      const w = (inner - GAP * (row.length - 1)) / row.length;
      row.forEach((it, i) => tab(it, pad + i * (w + GAP), ty, w));
    }
  });
  return y + rows.length * (26 + GAP) + 4;
}

export function hatchRow(body, y, pad) {
  const SZ = 36, GAP = 4;
  HATCH_BUTTONS.forEach(([kind, title], i) => {
    const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + GAP)} ${y + Math.floor(i / 5) * (SZ + GAP)})` }, body);
    const on = kind === S.style.hatch;
    el('title', null, g).textContent = title;
    el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    if (kind === 'solid') el('path', { d: `M8 ${SZ - 8} L${SZ - 8} 8`, stroke: '#e03131', 'stroke-width': 3, 'stroke-linecap': 'round' }, g); // sem padrão
    else {
      const id = 'ui-h-' + kind;
      buildTree(hatchTile(kind, 8, '#1b1b1b'), el('pattern', { id, patternUnits: 'userSpaceOnUse', width: 8, height: 8 }, g));
      el('rect', { x: 5, y: 5, width: SZ - 10, height: SZ - 10, rx: 3, fill: `url(#${id})`, stroke: '#1b1b1b', 'stroke-width': 1 }, g);
    }
    ui(g, { tap: () => setHatch(kind) });
  });
  return y + 2 * (SZ + GAP);
}
