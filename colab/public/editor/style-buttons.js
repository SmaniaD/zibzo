// style-buttons.js — botões de estilo (Copy style, conta-gotas)
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { button, clamp, el, icon, setAttrs, store, ui } from '../ui.js';
import { HATCH_BUTTONS, setPickObject } from './object-buttons.js';
import { FONT_FAMILIES, aabb, dashArray, fillLayers, hatchTile, lineHeads, nibOf, textFont } from '../shared.js';
import { nibSample } from './styles-panel.js';
import { LINE_BUTTONS, colorName, nameOf, spacingText } from './info-panel.js';
import { BLUE, G, S, actionButtons, buttons, panels, r2, toScreen, toWorld, uid } from './state.js';
import { buildTree, isTexty, layerOf, nodes, pickable, usable } from './render.js';
import { current, exec } from './ops.js';
import { frameCorners, ov, selectionChanged, withGroups } from './selection.js';
import { fillable, textOutline } from './commands.js';
import { objectUnder, selFrame } from './actions.js';
import { toast } from './chips.js';
import { addStrip, closePopup, freeSpot, liftAction, openPopup, removeStrip, saveLayout, stripLen } from './palettes.js';
import { handOff, refreshCursor, setCursor } from './cursor.js';
import { setPickLock } from './lock-help.js';

// ---- botões de estilo
// O conta-gotas de estilo (botão "copystyle") copia o estilo de uma figura para um botão novo,
// que mora numa paleta como qualquer outro botão. Tocar no botão aplica o estilo à seleção;
// arrastá-lo para cima de uma figura aplica a ela (e ao grupo dela); segurá-lo abre o menu:
// escolher o que ele muda, mover para outra paleta, remover. Segurar e arrastar move o botão,
// como nos outros. Os botões ficam neste navegador, junto com o arranjo das paletas.
//   def = { id, s: { stroke, sw | size, dash, dl, dg, op, fill, grad, fill2, gang, hatch, hgap, hcol, h1, h2, hs }, a: [aspectos] }

const STYLE_ASPECTS = [
  ['stroke', 'Stroke color'], ['sw', 'Thickness (text: letter outline)'], ['dash', 'Line type and dash spacing'], ['op', 'Opacity'],
  ['fill', 'Fill color'], ['grad', 'Gradient'], ['hatch', 'Pattern and its color'], ['heads', 'Arrowheads'],
  ['thick', 'Thick arrow body width'], ['rr', 'Rounded corners'], ['font', 'Font, bold and italic'], ['nib', 'Pen tip'],
];
export const styleDefs = new Map(); // nome do botão ('style:<id>') -> def
const saveStyles = () => store.set('styles', [...styleDefs.values()]);
// os aspectos que um estilo tem como mudar (um traço não tem preenchimento; só a seta tem pontas)
const styleHas = (s, k) => (k === 'fill' || k === 'grad' || k === 'hatch' ? 'fill' in s : k === 'heads' ? 'h1' in s : k === 'thick' ? 'thick' in s : k === 'rr' ? 'rr' in s : k === 'font' ? 'font' in s : k === 'nib' ? 'nib' in s : k === 'sw' ? 'sw' in s || 'size' in s : true);

// (S.ui.pickingStyle: ver o estado, lá em cima)
// (S.ui.styleMove: ver o estado, lá em cima)

export function setPickStyle(on) {
  S.ui.pickingStyle = on;
  if (on && S.ui.pickingObject) setPickObject(false);
  if (on && S.ui.pickingLock) setPickLock(false);
  actionButtons.copystyle?.setActive(on);
  refreshCursor();
  if (on) toast('Tap a figure to copy its style');
}

function captureStyle(o) {
  const s = { stroke: o.stroke, dash: o.dash || 'solid', dl: o.dl ?? 1, dg: o.dg ?? 1, op: o.op ?? 1, so: o.so ?? 1, fa: o.fa ?? 1, pa: o.pa ?? 1 };
  if (isTexty(o)) s.size = o.size; else s.sw = o.sw;
  if (isTexty(o)) s.sw = o.ow > 0 ? Math.round(o.ow * o.size * 100) / 100 : 0; // contorno das letras
  const a = ['stroke', 'sw', 'dash', 'op'];
  if (fillable(o)) {
    // o preenchimento em duas camadas (fundo e padrão), já no formato novo
    const fl = fillLayers(o);
    Object.assign(s, { fill: fl.base, grad: fl.grad || 'none', fill2: o.fill2 && o.fill2 !== 'none' ? o.fill2 : '#ffffff', gang: o.gang || 0, gpts: o.gpts || [], hatch: fl.pat || 'solid', hgap: o.hgap || 10, hw: o.hw || 0, hcol: fl.pat ? fl.pcol : '#1e1e1e' });
    a.push('fill', 'grad', 'hatch');
  }
  if (o.type === 'line') {
    const [h1, h2] = lineHeads(o);
    Object.assign(s, { h1, h2, hs: o.hs ?? 1, thick: o.thick || 0 });
    a.push('heads', 'thick');
  }
  if (o.type === 'rect') { s.rr = o.rr || 0; a.push('rr'); }
  if (o.type === 'path') { s.nib = nibOf(o); s.nang = o.nang ?? 45; a.push('nib'); }
  if (o.type === 'image') s.fo = o.fo ?? 1; // a opacidade da moldura vai junto com a opacidade
  if (o.type === 'text') {
    const f = textFont(o);
    Object.assign(s, { font: f.family, bold: f.bold, italic: f.italic });
    a.push('font');
  }
  return { s, a };
}

// a figura debaixo do ponteiro; sem acerto no contorno (forma vazada), a menor cuja caixa contém o ponto
export function figureAt(ev) {
  const id = objectUnder(ev);
  if (id) return id;
  const p = toWorld(ev.clientX, ev.clientY);
  let best = null, area = Infinity;
  for (const o of Object.values(S.doc.objects)) {
    const g = nodes.get(o.id);
    if (!g || g.style.display === 'none' || g.classList.contains('nopick') || !pickable(o) || !usable(layerOf(o.layer))) continue;
    const b = aabb(o), a = b.w * b.h;
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && a < area) { best = o.id; area = a; }
  }
  return best;
}

const visible = (o) => isTexty(o) || o.type === 'image' || o.stroke !== 'none' || (fillable(o) && (() => { const fl = fillLayers(o); return fl.base !== 'none' || !!fl.pat; })());

// o que muda no objeto o para ele ficar com o estilo (só os aspectos escolhidos)
function styleOnto(o, s, a) {
  const on = (k) => a.includes(k) && styleHas(s, k);
  const p = {};
  if (on('stroke')) {
    p.stroke = s.stroke;
    // de um texto para outro, o contorno das letras vai junto com a cor do traço
  }
  if (on('op')) p.op = s.op;
  if (on('op') && o.type === 'image' && 'fo' in s) p.fo = s.fo;
  // as opacidades do traço, do fundo e do padrão (um botão de antes delas só tem o `op`)
  if (on('op') && o.type !== 'image' && 'so' in s) Object.assign(p, { so: s.so, ...(fillable({ ...o, ...p }) ? { fa: s.fa, pa: s.pa } : {}) });
  // tipo de linha e espaçamento do tracejado (nos textos e fórmulas, o do contorno das letras)
  if (on('dash')) Object.assign(p, { dash: s.dash, dl: s.dl ?? 1, dg: s.dg ?? 1 });
  // espessura de traço vai para traços; tamanho de letra, para textos
  // espessura: traço nas formas, contorno das letras nos textos, tamanho nas fórmulas
  if (on('sw')) {
    if (isTexty(o)) { if ('sw' in s) Object.assign(p, s.sw > 0 ? textOutline({ ...o, ...p }, s.sw) : { ow: 0 }); }
    else if (s.sw) p.sw = s.sw;
  }
  // seta grossa: a largura do corpo (0 = seta fina); retângulo: o raio dos cantos
  if (o.type === 'line' && on('thick')) p.thick = s.thick;
  if (o.type === 'rect' && on('rr')) p.rr = s.rr;
  if (o.type === 'path' && on('nib')) { p.nib = s.nib; if (s.nib === 'fountain') p.nang = s.nang ?? 45; }
  // (a seta que fica grossa passa a ter preenchimento)
  if (fillable({ ...o, ...p }) && (on('fill') || on('grad') || on('hatch'))) {
    // formato antigo (hachura na cor do preenchimento, sem fundo): passa para o de duas camadas
    if (o.hatch && o.hatch !== 'solid' && !o.hcol) { p.hcol = o.fill; p.fill = 'none'; }
    if (on('fill')) p.fill = s.fill;
    if (on('grad')) {
      p.grad = s.grad;
      if (s.grad !== 'none') Object.assign(p, { fill2: s.fill2, gang: s.gang });
      const gp = s.grad !== 'none' && s.gpts?.length === 4 ? s.gpts : [];
      if (gp.length || o.gpts?.length) p.gpts = gp;
    }
    if (on('hatch')) { p.hatch = s.hatch; if (s.hatch !== 'solid') Object.assign(p, { hgap: s.hgap, hcol: s.hcol, ...('hw' in s ? { hw: s.hw } : {}) }); }
  }
  if (o.type === 'line' && on('heads')) Object.assign(p, { h1: s.h1, h2: s.h2, hs: s.hs });
  if (o.type === 'text' && on('font')) Object.assign(p, { font: s.font, bold: !!s.bold, italic: !!s.italic });
  // não deixa o objeto ficar invisível (sem traço, sem fundo e sem padrão): aí o traço fica como estava
  if (!visible({ ...o, ...p })) { delete p.stroke; if (!visible({ ...o, ...p })) return null; }
  for (const k of Object.keys(p)) if (current(o, k) === p[k]) delete p[k];
  return Object.keys(p).length ? p : null;
}

// aplica o estilo do botão `name` aos objetos `ids` (um passo só no desfazer)
function applyStyle(name, ids, adopt) {
  const d = styleDefs.get(name);
  if (!d) return false;
  const ops = [];
  for (const id of ids) {
    const o = S.doc.objects[id];
    if (!o || !usable(layerOf(o.layer))) continue;
    const p = styleOnto(o, d.s, d.a);
    if (p) ops.push({ k: 'set', id, p });
  }
  if (!ops.length) { toast('Nothing to change: it already has this style'); return false; }
  exec(ops);
  if (adopt) selectionChanged(); // o painel de traço mostra o estilo novo
  return true;
}

// a miniatura do estilo, numa caixa 50×50 (o desenho do botão)
function stylePreview(parent, d, key) {
  const { s, a } = d, on = (k) => a.includes(k) && styleHas(s, k);
  const g = el('g', { 'pointer-events': 'none' }, parent);
  el('rect', { x: 5, y: 5, width: 40, height: 40, rx: 8, fill: '#ffffff', stroke: 'rgba(0,0,0,0.3)', 'stroke-width': 1 }, g);
  const art = el('g', { opacity: on('op') ? s.op * ('fill' in s ? 1 : s.so ?? 1) : 1 }, g);
  // o que o botão não muda aparece neutro (cinza, fino, contínuo, sem preenchimento)
  const stroke = on('stroke') ? s.stroke : '#adb5bd';
  const w = on('sw') && s.sw ? clamp(s.sw, 1, 7) : 2;
  const line = {
    fill: 'none', stroke, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'stroke-dasharray': on('dash') && s.dash !== 'solid' ? dashArray({ dash: s.dash, dl: s.dl, dg: s.dg, sw: w }) : null,
  };
  if ('fill' in s) {
    const box = { x: 12, y: 12, width: 26, height: 26, rx: 3 };
    let base = on('fill') ? s.fill : 'none';
    if (base !== 'none' && on('grad') && s.grad !== 'none') {
      const id = `sty-${key}-g`, c = Math.cos((s.gang * Math.PI) / 180), n = Math.sin((s.gang * Math.PI) / 180);
      const gr = el(s.grad === 'linear' ? 'linearGradient' : 'radialGradient', s.grad === 'linear' ? { id, x1: r2(0.5 - c / 2), y1: r2(0.5 - n / 2), x2: r2(0.5 + c / 2), y2: r2(0.5 + n / 2) } : { id }, g);
      el('stop', { offset: 0, 'stop-color': base }, gr);
      el('stop', { offset: 1, 'stop-color': s.fill2 === 'none' ? '#ffffff' : s.fill2 }, gr);
      base = `url(#${id})`;
    }
    const al = (k) => (on('op') && s[k] < 1 ? s[k] : null);
    el('rect', { ...box, fill: base, 'fill-opacity': al('fa') }, art);
    if (on('hatch') && s.hatch !== 'solid' && s.hcol !== 'none') {
      const id = `sty-${key}-p`;
      buildTree(hatchTile(s.hatch, 6, s.hcol), el('pattern', { id, patternUnits: 'userSpaceOnUse', width: 6, height: 6 }, g));
      el('rect', { ...box, fill: `url(#${id})`, 'fill-opacity': al('pa') }, art);
    }
    el('rect', { ...box, ...line, 'stroke-opacity': al('so') }, art);
  } else if (s.size) {
    el('text', { x: 25, y: 32, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': on('font') ? (s.bold ? 'bold' : 'normal') : 'bold', 'font-style': on('font') && s.italic ? 'italic' : 'normal', 'font-family': FONT_FAMILIES[on('font') ? s.font : 'sans'] || FONT_FAMILIES.sans, fill: stroke === 'none' ? '#1e1e1e' : stroke }, art).textContent = 'Aa';
  } else if (on('nib') && s.nib && s.nib !== 'round') {
    // traço com ponta: a miniatura da ponta, na cor do traço
    const box = el('g', { transform: 'translate(5 8)' }, art);
    nibSample(box, s.nib, 40, 34, stroke, s.nang ?? 45);
  } else {
    el('path', { d: 'M13 37 L37 13', ...line }, art);
    const solid = { ...line, 'stroke-dasharray': null, 'stroke-width': Math.min(w, 3) };
    if (on('heads') && s.h2 !== 'none') el('path', { d: 'M28 13 H37 V22', ...solid }, art);
    if (on('heads') && s.h1 !== 'none') el('path', { d: 'M13 28 V37 H22', ...solid }, art);
  }
  return g;
}

function styleTitle(d) {
  const what = STYLE_ASPECTS.filter(([k]) => d.a.includes(k) && styleHas(d.s, k)).map(([, t]) => t.toLowerCase()).join(', ');
  return `Style (${what}): tap to apply to the selection, drag onto a figure, hold for options`;
}

function addStyleButton(d) {
  const name = 'style:' + d.id;
  const b = button({
    icon: null,
    title: styleTitle(d),
    tap: () => (S.sel.size ? applyStyle(name, [...S.sel], true) : toast('Select figures first, or drag this style onto a figure')),
    dragOut: (e) => handOff(e, () => styleDropAction(name, e)),
    // segurar: o botão descola (dá para levá-lo a outra paleta); soltando no mesmo lugar, abre o menu
    hold: (e) => handOff(e, () => liftAction(b, e, (ev) => styleMenu(name, ev))),
  });
  b.name = name;
  b.preview = stylePreview(b.g, d, d.id + 'b');
  styleDefs.set(name, d);
  buttons[name] = b;
  styleLabel(b);
  return b;
}

// com os nomes dos botões ligados, o botão de estilo se chama "Style" e a amostra encolhe e sobe,
// como os ícones dos outros botões
export function styleLabel(b) {
  b.setLabel(S.labels ? 'Style' : '');
  b.preview.setAttribute('transform', S.labels ? `translate(${(b.w - 35) / 2} 1) scale(0.7)` : '');
}

function redrawStyleButton(name) {
  const b = buttons[name], d = styleDefs.get(name);
  b.preview.remove();
  b.preview = stylePreview(b.g, d, d.id + 'b');
  styleLabel(b);
  b.g.querySelector('title').textContent = styleTitle(d);
}

// os botões guardados neste navegador (conferidos: o armazenamento pode ter qualquer coisa)
export function loadStyles() {
  const list = store.get('styles', []);
  if (!Array.isArray(list)) return;
  for (const d of list.slice(0, 200)) {
    if (!d || typeof d.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(d.id) || !d.s || typeof d.s !== 'object' || !Array.isArray(d.a)) continue;
    addStyleButton({ id: d.id, s: d.s, a: d.a.filter((k) => STYLE_ASPECTS.some(([x]) => x === k)) });
  }
}

// a paleta dos estilos: a do botão de estilo mais recente; se não houver, uma nova perto do conta-gotas
function styleStrip() {
  for (const name of [...styleDefs.keys()].reverse()) if (buttons[name]?.strip) return buttons[name].strip;
  const c = actionButtons.copystyle, r = c.g.getBoundingClientRect(), H = c.strip ? c.strip.horizontal : true;
  // logo depois da paleta do conta-gotas (na mesma fila); se não couber, procura embaixo
  const spot = c.strip
    ? freeSpot(Math.round(c.strip.x + (H ? stripLen(c.strip) + 15 : 0)), Math.round(c.strip.y + (H ? 0 : stripLen(c.strip) + 15)), H ? 110 : 50, H ? 50 : 110)
    : freeSpot(Math.round(r.left), Math.round(r.bottom + 15), H ? 110 : 50, H ? 50 : 110);
  return addStrip({ id: 'p' + uid(), ...spot, h: H, o: true, b: [] });
}

export function copyStyleFrom(o) {
  const strip = styleStrip();
  const b = addStyleButton({ id: uid(), ...captureStyle(o) });
  strip.insert(b);
  strip.clampToView();
  saveStyles();
  saveLayout();
  toast('Style copied: tap it to apply to the selection, or drag it onto a figure');
}

// conta-gotas ligado: toque numa figura copia o estilo dela
export function pickStyleAction(e) {
  return {
    move() {},
    up(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) return;
      const o = S.doc.objects[figureAt(ev)];
      if (!o) return toast('Tap a figure to copy its style');
      setPickStyle(false);
      copyStyleFrom(o);
    },
    cancel() {},
  };
}

// contorno, na tela, de um conjunto de objetos (a figura que o arrasto vai atingir)
export function outlineOn(poly, objs) {
  if (!objs.length) return poly.setAttribute('visibility', 'hidden');
  const pts = frameCorners(selFrame(objs)).map(toScreen);
  setAttrs(poly, { visibility: 'visible', points: pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ') });
}
// a figura debaixo do ponteiro durante um arrasto vindo das paletas (nada se o ponteiro está numa paleta)
export function dragFigure(ev) {
  const top = document.elementFromPoint(ev.clientX, ev.clientY);
  return top && (G.menu.contains(top) || G.top.contains(top)) ? null : figureAt(ev);
}

// arrastar o conta-gotas até uma figura: o estilo dela vira um botão
export function pickDropAction(e) {
  if (S.ui.pickingStyle) setPickStyle(false);
  const ghost = el('g', { class: 'nohit', color: 'var(--ink)' }, G.top);
  el('rect', { x: 0, y: 0, width: 50, height: 50, rx: 10, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, ghost);
  ghost.appendChild(icon('copystyle'));
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let id = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    id = dragFigure(ev);
    outlineOn(hi, id && S.doc.objects[id] ? [S.doc.objects[id]] : []);
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (id && S.doc.objects[id]) copyStyleFrom(S.doc.objects[id]);
      else toast('Drop the eyedropper on a figure to copy its style');
    },
    cancel: done,
  };
}

// arrastar o botão de estilo para uma figura: ela (e o grupo dela) fica com o estilo
function styleDropAction(name, e) {
  const d = styleDefs.get(name);
  if (!d) return null;
  const ghost = el('g', { class: 'nohit' }, G.top);
  stylePreview(ghost, d, d.id + 'd');
  setCursor('copy');
  const hi = el('polygon', { fill: 'rgba(6,103,194,0.08)', stroke: BLUE, 'stroke-width': 2, 'stroke-dasharray': '6 4' }, ov.marquee);
  let ids = null;
  const track = (ev) => {
    ghost.setAttribute('transform', `translate(${ev.clientX - 25} ${ev.clientY - 40})`);
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    const id = top && (G.menu.contains(top) || G.top.contains(top)) ? null : figureAt(ev);
    ids = id ? [...withGroups([id])] : null;
    const objs = ids ? ids.map((i) => S.doc.objects[i]).filter(Boolean) : [];
    if (!objs.length) return hi.setAttribute('visibility', 'hidden');
    const pts = frameCorners(selFrame(objs)).map(toScreen);
    setAttrs(hi, { visibility: 'visible', points: pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ') });
  };
  const done = () => { ghost.remove(); hi.remove(); };
  track(e);
  return {
    move: track,
    up(ev) {
      track(ev);
      done();
      if (ids) applyStyle(name, ids, ids.some((i) => S.sel.has(i)));
      else toast('Drop the style on a figure');
    },
    cancel: done,
  };
}

// menu do botão de estilo (segurar o botão e soltar sem arrastar)
function styleMenu(name, ev) {
  const items = [];
  if (S.sel.size) items.push(['Apply to the selection', () => applyStyle(name, [...S.sel], true)]);
  items.push(
    ['Choose what it changes…', () => styleEditor(name, ev.clientX + 14, ev.clientY + 14)],
    ['Move to another palette', () => { S.ui.styleMove = name; toast('Tap the palette where it should go (or an empty spot for a new palette)'); }],
    ['Remove this style', () => removeStyle(name)],
  );
  openPopup(ev.clientX + 14, ev.clientY + 14, items);
}

// editar: cada aspecto é uma linha com o valor que o botão guarda (cor, espessura, tipo de linha…);
// as linhas ligadas ficam destacadas, como o nível ativo no painel Levels. Tocar liga/desliga.
const HEAD_NAME = { none: 'None', open: 'Open', tri: 'Triangle', dot: 'Dot', diamond: 'Diamond', bar: 'Bar' };
function styleValue(s, k) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  switch (k) {
    case 'stroke': return { text: colorName(s.stroke), colors: [s.stroke] };
    case 'sw': return { text: s.size ? (s.sw > 0 ? `Letter outline ${s.sw} px` : 'No letter outline') : `${s.sw} px` };
    case 'dash': return { text: nameOf(LINE_BUTTONS, s.dash) + (s.dash !== 'solid' ? spacingText(s) : ''), dash: s.dash, dl: s.dl, dg: s.dg };
    case 'op': {
      const v = ['so', 'fa', 'pa'].map((k) => (s[k] ?? 1) * s.op);
      return { text: 'fill' in s && (v[1] !== v[0] || v[2] !== v[0]) ? `Stroke ${pct(v[0])} · Fill ${pct(v[1])} · Pattern ${pct(v[2])}` : pct(v[0]) };
    }
    case 'fill': return { text: colorName(s.fill), colors: [s.fill] };
    case 'grad': return s.grad === 'none' ? { text: 'None' } : { text: (s.grad === 'linear' ? (s.gpts?.length === 4 ? 'Linear' : `Linear ${s.gang}°`) : 'Radial') + (s.gpts?.length === 4 ? ' · own dots' : ''), colors: [s.fill, s.fill2] };
    case 'hatch': return s.hatch === 'solid' ? { text: 'None' } : { text: `${nameOf(HATCH_BUTTONS, s.hatch)} · ${s.hgap} px${s.hw > 0 ? ` · lines ${s.hw} px` : ''}`, colors: [s.hcol] };
    case 'heads': return { text: `Start ${HEAD_NAME[s.h1] || s.h1} · End ${HEAD_NAME[s.h2] || s.h2}${s.hs !== 1 ? ` · ×${s.hs}` : ''}` };
    case 'thick': return { text: s.thick > 0 ? `${r2(s.thick)} px` : 'Thin arrow' };
    case 'rr': return { text: s.rr > 0 ? `Radius ${r2(s.rr)} px` : 'Square corners' };
    default: return { text: '' };
  }
}

function styleEditor(name, x, y) {
  const d = styleDefs.get(name);
  if (!d) return;
  closePopup();
  const RW = 340, RH = 40, TOP = 30;
  const list = STYLE_ASPECTS.filter(([k]) => styleHas(d.s, k));
  const H = TOP + (list.length + 1) * RH + 10;
  S.ui.popup = el('g', null, G.top);
  ui(el('rect', { width: RW, height: H, rx: 10, fill: 'var(--popup)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, S.ui.popup), {});
  el('text', { x: 14, y: 20, 'font-size': 12, fill: 'var(--popup-text)', opacity: 0.8, 'pointer-events': 'none' }, S.ui.popup).textContent = 'Highlighted = what this style changes (tap to switch)';
  const toggle = (k) => {
    if (d.a.includes(k)) {
      if (d.a.filter((x2) => styleHas(d.s, x2)).length <= 1) return toast('A style must change at least one thing');
      d.a = d.a.filter((x2) => x2 !== k);
    } else d.a = STYLE_ASPECTS.map(([x2]) => x2).filter((x2) => x2 === k || d.a.includes(x2));
    saveStyles();
    redrawStyleButton(name);
    styleEditor(name, x, y);
  };
  list.forEach(([k, title], i) => {
    const on = d.a.includes(k), v = styleValue(d.s, k);
    const row = el('g', { transform: `translate(6 ${TOP + i * RH})`, color: on ? 'var(--ink-on)' : 'var(--row-text)' }, S.ui.popup);
    el('title', null, row).textContent = `${title}: ${on ? 'changed by this style (tap to leave it alone)' : 'left alone (tap to change it too)'}`;
    el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: on ? 'url(#gradOn)' : 'var(--row)', stroke: 'var(--on-edge)', 'stroke-width': on ? 2 : 0 }, row);
    const fade = on ? 1 : 0.6;
    el('text', { x: 12, y: 23, 'font-size': 13.5, 'font-weight': on ? 'bold' : 'normal', fill: 'currentColor', opacity: fade, 'pointer-events': 'none' }, row).textContent = title;
    const val = el('text', { x: RW - 24, y: 23, 'font-size': 13, 'text-anchor': 'end', fill: 'currentColor', opacity: fade, 'pointer-events': 'none' }, row);
    val.textContent = v.text;
    let vx = RW - 24 - (val.getComputedTextLength?.() || v.text.length * 7) - 8;
    if (v.dash) {
      // amostra do tipo de linha
      el('line', { x1: vx - 34, y1: 18, x2: vx, y2: 18, stroke: 'currentColor', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: fade, 'stroke-dasharray': v.dash === 'solid' ? null : dashArray({ dash: v.dash, dl: v.dl, dg: v.dg, sw: 2.5 }), 'pointer-events': 'none' }, row);
    }
    for (const c of (v.colors || []).slice().reverse()) {
      vx -= 16;
      el('rect', { x: vx, y: 10, width: 16, height: 16, rx: 3, fill: c === 'none' ? 'white' : c, stroke: '#868e96', 'stroke-width': 1, opacity: on ? 1 : 0.7, 'pointer-events': 'none' }, row);
      if (c === 'none') el('path', { d: `M${vx + 2} 24 L${vx + 14} 12`, stroke: '#e03131', 'stroke-width': 1.6, 'pointer-events': 'none' }, row);
      vx -= 4;
    }
    ui(row, { tap: () => toggle(k) });
  });
  const done = el('g', { transform: `translate(6 ${TOP + list.length * RH})` }, S.ui.popup);
  el('rect', { width: RW - 12, height: RH - 4, rx: 7, fill: 'url(#gradOff)', 'fill-opacity': 0.9 }, done);
  el('text', { x: (RW - 12) / 2, y: 23, 'font-size': 14, 'font-weight': 'bold', 'text-anchor': 'middle', fill: 'var(--ink)', 'pointer-events': 'none' }, done).textContent = 'Done';
  ui(done, { tap: closePopup });
  const px = clamp(x, 6, window.innerWidth - RW - 6), py = clamp(y, 6, window.innerHeight - H - 6);
  S.ui.popup.setAttribute('transform', `translate(${px} ${py})`);
}

function removeStyle(name) {
  const b = buttons[name];
  if (!b) return;
  const from = b.strip;
  from?.remove(b);
  b.g.remove();
  delete buttons[name];
  styleDefs.delete(name);
  if (from && !from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveStyles();
  saveLayout();
  toast('Style removed');
}

// "Move to another palette": o toque seguinte escolhe a paleta (ou um lugar vazio: paleta nova)
export function finishStyleMove(e) {
  const b = buttons[S.ui.styleMove];
  S.ui.styleMove = null;
  if (!b?.strip) return;
  const from = b.strip, home = from.buttons.indexOf(b);
  const target = [...S.ui.strips].reverse().find((s) => s.near(e.clientX, e.clientY)) || null;
  const overPanel = Object.values(panels).some((p) => p.g.contains(document.elementFromPoint(e.clientX, e.clientY)));
  if (overPanel && !target) return toast('Not moved: tap a palette or an empty spot');
  const index = target ? target.indexAt(e.clientX, e.clientY) : 0;
  from.remove(b);
  if (target) target.insert(b, target === from && index > home ? index - 1 : index);
  else addStrip({ id: 'p' + uid(), x: e.clientX - 25, y: e.clientY - 25, h: from.horizontal, o: true, b: [b.name] }).clampToView();
  if (!from.buttons.length && S.ui.strips.length > 1) removeStrip(from);
  saveLayout();
}
