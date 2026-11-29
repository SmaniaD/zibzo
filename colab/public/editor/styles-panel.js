// styles-panel.js — painel Styles: seção Pen e as paletas Styles (seções, ordem, grupos)
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { Panel, el, setAttrs, slider, store, ui } from '../ui.js';
import { dashArray, fillLayers, hatchWidth, nibOf, nibOutline, ptsBox, smoothPath } from '../shared.js';
import { G, S, panels, r2, uid } from './state.js';
import { beginTx, exec, transient } from './ops.js';
import { endStyleDrag, fillable, setStyle, styleTargets } from './commands.js';
import { toast } from './chips.js';
import { HL_COLOR, HL_OP, NIB_NAMES, NIB_PRESET, bottomZ, savePen } from './pen.js';
import { PW, panelHomes } from './palettes.js';
import { setCursor } from './cursor.js';
import { HGAP, colorTargets, fillTarget, gradRow, hatchRow, label, swFromT, swatchRow, tFromSw } from './object-buttons.js';
import { LINE_BUTTONS, colorName, dashSum, dspaceAt, dspaceT, fmtX, hasDashes, nameOf, styleSection } from './info-panel.js';

// ---- seção Pen do painel Styles: a ponta, o ângulo da pena, a suavização e as formas
// Com traços de caneta selecionados, a ponta e o ângulo mudam neles; sem seleção, valem para os
// próximos traços (e cada ponta lembra a sua espessura; o marca-texto, a sua cor).

function setNib(nib, targets) {
  if (targets.length) {
    const ops = [];
    for (const o of targets) {
      if (nibOf(o) === nib) continue;
      const p = { nib };
      if (nib === 'fountain' && o.nang === undefined) p.nang = S.pen.nang;
      // virar marca-texto: fica semitransparente e vai para trás
      if (nib === 'hl') { if ((o.op ?? 1) > HL_OP) p.op = HL_OP; p.z = bottomZ(); }
      ops.push({ k: 'set', id: o.id, p });
    }
    S.pen.nib = nib;
    savePen();
    if (ops.length) exec(ops);
    refreshStyles();
    return;
  }
  const old = S.pen.nib;
  if (nib === old) return;
  S.pen.mem[old] = { sw: S.style.sw };
  if (old === 'hl') S.pen.hlc = S.style.stroke;
  else S.pen.ink = S.style.stroke;
  S.style.sw = S.pen.mem[nib]?.sw ?? NIB_PRESET[nib];
  if (nib === 'hl') S.style.stroke = S.pen.hlc || HL_COLOR;
  else if (old === 'hl') S.style.stroke = S.pen.ink || '#1e1e1e';
  store.set('style', S.style);
  S.pen.nib = nib;
  savePen();
  refreshStyles();
}

let nangTx = null;
function setNang(v, phase, targets) {
  S.pen.nang = v;
  savePen();
  const list = targets.filter((o) => nibOf(o) === 'fountain');
  const ops = list.map((o) => ({ k: 'set', id: o.id, p: { nang: v } }));
  if (phase === 'set') { if (ops.length) exec(ops); return; }
  if (!nangTx) nangTx = beginTx(list.map((o) => o.id), () => ['nang']);
  transient(ops);
  if (phase === 'end') { nangTx.commit(); nangTx = null; }
}

// a miniatura de uma ponta (um S), na caixa w×h
export function nibSample(parent, nib, w, h, color, nang = 45) {
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push(r2(6 + t * (w - 12)), r2(h / 2 - Math.sin(t * Math.PI * 2) * (h / 2 - 8)));
  }
  const o = { type: 'path', nib, nang, pts, ...ptsBox(pts), sw: nib === 'hl' ? 9 : nib === 'pencil' ? 1.6 : nib === 'marker' ? 5 : nib === 'round' ? 2.5 : 5.5 };
  const ink = nib === 'hl' ? HL_COLOR : color;
  if (nib === 'round') return el('path', { d: smoothPath(pts), fill: 'none', stroke: ink, 'stroke-width': o.sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, parent);
  return el('path', {
    d: nibOutline(o), fill: ink, 'fill-opacity': nib === 'hl' ? 0.6 : null, 'pointer-events': 'none',
    stroke: nib === 'fountain' ? ink : 'none', 'stroke-width': nib === 'fountain' ? 0.5 : null,
    filter: nib === 'pencil' ? 'url(#pencilTex)' : null,
  }, parent);
}

function penSection(body, y, width, targets) {
  const pad = 8, inner = width - 2 * pad;
  const cur = targets.length ? nibOf(targets[0]) : S.pen.nib;
  const nang = targets.find((o) => nibOf(o) === 'fountain')?.nang ?? S.pen.nang;
  const sec = styleSection(body, y, width, 'pen', 'Pen', { text: nameOf(NIB_NAMES, cur) });
  if (!sec.open) return sec.y + 10;
  y = sec.y;
  const TW = (inner - 8) / 3, TH = 34;
  NIB_NAMES.forEach(([nib, title], i) => {
    const on = cur === nib;
    const g = el('g', { transform: `translate(${pad + (i % 3) * (TW + 4)} ${y + Math.floor(i / 3) * (TH + 4)})` }, body);
    el('title', null, g).textContent = title;
    el('rect', { width: TW, height: TH, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
    nibSample(g, nib, TW, TH, '#1b1b1b', nib === 'fountain' ? nang : 45);
    ui(g, { tap: () => setNib(nib, targets) });
  });
  y += 2 * (TH + 4) + 14;
  if (cur === 'fountain') {
    const t = label(body, pad, y, `Nib angle ${Math.round(nang)}°`);
    const sl = slider({
      w: inner,
      set: (v, phase) => {
        if (v === null) { if (nangTx) { nangTx.commit(); nangTx = null; } return; }
        setNang(Math.round(v * 180), phase, targets);
        t.textContent = `Nib angle ${Math.round(S.pen.nang)}°`;
      },
    });
    sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
    sl.render(nang / 180);
    body.appendChild(sl.g);
    y += 54;
  }
  // suavização dos traços novos: à esquerda fiel à mão, à direita bem liso (e com menos pontos)
  const smText = () => `Smoothing ${Math.round(S.pen.smooth * 100)}%`;
  const t2 = label(body, pad, y, smText());
  el('title', null, t2).textContent = 'For new strokes: left = faithful to the hand, right = smoother, with fewer points';
  const s2 = slider({
    w: inner,
    set: (v, phase) => {
      if (v === null) return;
      S.pen.smooth = Math.round(v * 20) / 20;
      savePen();
      t2.textContent = smText();
    },
  });
  s2.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
  s2.render(S.pen.smooth);
  body.appendChild(s2.g);
  y += 50;
  // reconhecimento de formas: liga/desliga
  const g = el('g', { transform: `translate(${pad} ${y - 12})`, class: 'fold' }, body);
  el('title', null, g).textContent = 'Draw a line, circle, ellipse, rectangle or triangle and hold still at the end: it becomes the perfect shape';
  el('rect', { width: inner, height: 22, fill: 'transparent' }, g);
  el('rect', { x: 0, y: 3, width: 16, height: 16, rx: 4, fill: S.pen.shapes ? 'var(--pick)' : 'var(--tile)', stroke: 'var(--tile-edge)', 'stroke-width': 1 }, g);
  if (S.pen.shapes) el('path', { d: 'M4 11 L7 14.5 L12.5 7', fill: 'none', stroke: 'white', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
  label(g, 22, 15, 'Hold at the end: perfect shape');
  ui(g, { tap() { S.pen.shapes = !S.pen.shapes; savePen(); refreshStyles(); } });
  return y + 20;
}

// As seções do painel Styles. Cada uma desenha a partir de y (a linha do título dela) e devolve
// o y do título da seguinte; assim a ordem delas, e em qual paleta Styles cada uma mora, pode ser
// de cada pessoa (ver styleGroups).
// só imagens selecionadas: elas não têm preenchimento (nem fundo, degradê ou padrão)
const styleNoFill = () => { const t = styleTargets(); return t.length > 0 && t.every((o) => o.type === 'image'); };
const styleSecs = {
  colors(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // cores: uma grade só; as abas escolhem qual cor ela muda (traço, fundo ou começo e fim do
    // degradê, padrão), como as abas da opacidade
    const colorList = [st.stroke, ...(noFill ? [] : [st.fill, ...(st.grad !== 'none' ? [st.fill2] : []), ...(st.hatch !== 'solid' ? [st.hcol] : [])])];
    sec = styleSection(body, y, width, 'colors', 'Colors', { colors: colorList });
    if (sec.open) {
      // (só traços sem preenchimento possível selecionados, como linhas finas: só a aba do traço)
      const t = styleTargets();
      y = colorTargets(body, sec.y, pad, inner, !noFill && (!t.length || t.some(fillable)));
      y = swatchRow(body, y, fillTarget, pad, fillTarget === 'fill2' || fillTarget === 'hcol') + 16;
    } else y = sec.y + 10;
    return y;
  },
  stroke(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // espessura: uma barra só, com abas como as de Colors e Opacity: a do traço (num texto, a do
    // contorno das letras) e, havendo um padrão de linhas ou bolinhas, a das linhas do padrão
    const swList = [['sw', 'Stroke', 'Thickness of the stroke (text: letter outline)'], ...(patLines() ? [['hw', 'Pattern', 'Thickness of the pattern lines (and size of its dots)']] : [])];
    if (!swList.some(([k]) => k === swTarget)) swTarget = 'sw';
    const hwNow = () => r2(hatchWidth(S.style.hgap || 10, S.style.hw));
    const swVal = (k) => (k === 'hw' ? hwNow() : S.style.sw);
    const strokeSum = () => `${S.style.sw} px${swList.length > 1 ? ` · P ${S.style.hw > 0 ? '' : 'auto '}${hwNow()} px` : ''}`;
    sec = styleSection(body, y, width, 'stroke', 'Thickness', { text: strokeSum() });
    const strokeText = sec.text;
    if (sec.open) {
      y = sec.y;
      if (swList.length > 1) {
        const GAP = 4, w = (inner - GAP) / 2;
        swList.forEach(([key, text, tip], i) => {
          const on = key === swTarget;
          const g = el('g', { transform: `translate(${r2(pad + i * (w + GAP))} ${y})` }, body);
          el('title', null, g).textContent = tip;
          el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
          el('text', { x: r2(w / 2), y: 17.5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
          ui(g, { tap: () => { swTarget = key; refreshStyles(); } });
        });
        y += 26 + 16;
      } else y += 16;
      // espessura, com amostra ao lado do nome (do traço, ou de uma linha do padrão na cor dele)
      const swName = () => (swTarget === 'hw' ? `Pattern lines ${S.style.hw > 0 ? '' : '(auto) '}${hwNow()} px` : `Thickness ${S.style.sw} px`);
      const swLabel = label(body, pad, y, swName());
      const sample = el('line', { x1: pad + 130, x2: width - pad - 6, 'stroke-linecap': 'round', 'pointer-events': 'none' }, body);
      const showSw = () => {
        const s = S.style, pat = swTarget === 'hw', c = pat ? s.hcol : s.stroke;
        swLabel.textContent = swName();
        strokeText.textContent = strokeSum();
        setAttrs(sample, {
          y1: y - 4, y2: y - 4, stroke: c === 'none' || c === '#1e1e1e' ? 'var(--panel-text)' : c, 'stroke-opacity': c === 'none' ? 0.25 : 1,
          // amostra: com linha interrompida a espessura é limitada, para o desenho dela caber
          'stroke-width': pat ? Math.min(hwNow(), 10) : Math.min(s.sw, s.dash === 'solid' ? 10 : 4),
          'stroke-dasharray': pat || s.dash === 'solid' ? null : dashArray({ dash: s.dash, dl: s.dl, dg: s.dg, sw: Math.min(s.sw, 4) }),
        });
      };
      showSw();
      const s1 = slider({
        w: inner,
        set: (t, phase) => {
          if (t === null) return endStyleDrag();
          setStyle(swTarget, swFromT(t), phase);
          showSw();
        },
      });
      s1.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
      s1.render(tFromSw(swVal(swTarget)));
      body.appendChild(s1.g);
      y += 52;
      // padrão com a espessura escolhida: volta à automática (acompanha o espaçamento)
      if (swTarget === 'hw' && S.style.hw > 0) {
        const g = el('g', { transform: `translate(${pad} ${y - 14})`, class: 'fold' }, body);
        el('title', null, g).textContent = 'The pattern lines follow the pattern spacing again';
        el('rect', { width: inner, height: 20, fill: 'transparent' }, g);
        label(g, 0, 14, '↺ Automatic (follows the spacing)').setAttribute('opacity', 0.8);
        ui(g, { tap: () => setStyle('hw', 0) });
        y += 26;
      }
    } else y = sec.y + 10;
    return y;
  },
  pen(body, y, width) {
    // caneta: com a ferramenta Pen ou com traços de caneta selecionados
    const penTargets = styleTargets().filter((o) => o.type === 'path');
    return S.tool === 'pen' || penTargets.length ? penSection(body, y, width, penTargets) : y;
  },
  fill(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // preenchimento: o fundo (cor lisa ou degradê) e o padrão por cima, com uma grade de cores só;
    // as abas escolhem qual cor ela muda (fundo ou começo do degradê, fim do degradê, padrão)
    const PAT_SHORT = { diag1: 'Hatch /', diag2: 'Hatch \\', horiz: 'Horizontal', vert: 'Vertical', cross: 'Cross', grid: 'Grid', checker: 'Checker', dots: 'Dots', zig: 'Zigzag' };
    const fillSum = () => {
      const s = S.style, pat = s.hatch !== 'solid' ? PAT_SHORT[s.hatch] || s.hatch : '';
      const base = s.grad === 'linear' ? (pat ? 'Linear' : `Linear ${s.gang}°`) : s.grad === 'radial' ? 'Radial' : pat ? '' : colorName(s.fill);
      return [base, pat].filter(Boolean).join(' · ');
    };
    sec = noFill ? { open: false, y: y - 10 } : styleSection(body, y, width, 'fill', 'Fill', { text: fillSum() });
    if (sec.open) {
      const fillText = sec.text;
      y = gradRow(body, sec.y, pad) + 14;
      label(body, pad, y, 'Pattern on top');
      y = hatchRow(body, y + 7, pad) + 14;
      if (st.grad !== 'none') {
        // a direção e o tamanho do degradê se ajustam no próprio desenho, pelas bolinhas
        const t = label(body, pad, y, 'Drag the gradient dots on the drawing');
        t.setAttribute('opacity', 0.75);
        y += st.hatch !== 'solid' ? 16 : 26;
      }
      if (st.hatch !== 'solid') {
        const gapText = label(body, pad, y, `Pattern spacing ${st.hgap} px`);
        const s0 = slider({
          w: inner,
          set: (t, phase) => {
            if (t === null) return endStyleDrag();
            setStyle('hgap', Math.round(HGAP[0] + (HGAP[1] - HGAP[0]) * t), phase);
            gapText.textContent = `Pattern spacing ${S.style.hgap} px`;
          },
        });
        s0.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
        s0.render((st.hgap - HGAP[0]) / (HGAP[1] - HGAP[0]));
        body.appendChild(s0.g);
        y += 54;
      }
      y += 2;
    } else y = sec.y + 10;
    return y;
  },
  dash(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // tipos de linha, no mesmo formato dos tipos de preenchimento
    sec = styleSection(body, y, width, 'dash', 'Line type', { text: dashSum(st) });
    if (sec.open) {
      y = sec.y;
      LINE_BUTTONS.forEach(([dash, title], i) => {
        const on = st.dash === dash, SZ = 36;
        const g = el('g', { transform: `translate(${pad + (i % 5) * (SZ + 4)} ${y + Math.floor(i / 5) * (SZ + 4)})` }, body);
        el('title', null, g).textContent = title;
        el('rect', { width: SZ, height: SZ, rx: 7, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 4 : 1 }, g);
        // amostra em diagonal: cabe mais do desenho da linha no botão
        el('line', { x1: 6, y1: 30, x2: 30, y2: 6, stroke: '#1b1b1b', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-dasharray': dashArray({ dash, sw: 2 }) }, g);
        ui(g, { tap: () => setStyle('dash', dash) });
      });
      y += 2 * 40 + 16;
      // espaçamento: comprimento dos traços e dos vãos, em relação ao desenho do tipo de linha
      if (st.dash !== 'solid') {
        const dashText = sec.text;
        const rows = [...(hasDashes(st.dash) ? [['dl', 'Dash length']] : []), ['dg', 'Gap']];
        for (const [key, name] of rows) {
          const t0 = label(body, pad, y, `${name} ${fmtX(st[key])}`);
          const sl = slider({
            w: inner,
            set: (t, phase) => {
              if (t === null) return endStyleDrag();
              setStyle(key, dspaceAt(t), phase);
              t0.textContent = `${name} ${fmtX(S.style[key])}`;
              dashText.textContent = dashSum(S.style);
            },
          });
          sl.g.setAttribute('transform', `translate(${pad} ${y + 4})`);
          sl.render(dspaceT(st[key]));
          body.appendChild(sl.g);
          y += 54;
        }
      }
    } else y = sec.y + 10;
    return y;
  },
  op(body, y, width) {
    const pad = 8, inner = width - 2 * pad, st = S.style, noFill = styleNoFill();
    let sec;
    // opacidade: uma barra só; as abas escolhem o que ela muda (traço, fundo, padrão), como as da
    // grade de cores do preenchimento. Numa imagem: a imagem e a moldura.
    const list = opTabs(), pct = (v) => `${Math.round(v * 100)}%`;
    if (!list.some(([k]) => k === opTarget)) opTarget = list[0][0];
    const opVal = (k) => (k === 'fo' ? S.style.fo ?? 1 : S.style[k] ?? 1);
    const opSum = () => (list.every(([k]) => opVal(k) === opVal(list[0][0])) ? pct(opVal(list[0][0])) : list.map(([k, t]) => `${t[0]} ${pct(opVal(k))}`).join(' · '));
    sec = styleSection(body, y, width, 'op', 'Opacity', { text: opSum() });
    if (!sec.open) return sec.y + 10;
    const opText = sec.text;
    y = sec.y;
    if (list.length > 1) {
      const GAP = 4, w = (inner - GAP * (list.length - 1)) / list.length;
      list.forEach(([key, text, tip], i) => {
        const on = key === opTarget;
        const g = el('g', { transform: `translate(${r2(pad + i * (w + GAP))} ${y})` }, body);
        el('title', null, g).textContent = tip;
        el('rect', { width: r2(w), height: 26, rx: 6, fill: 'var(--tile)', stroke: on ? 'var(--pick)' : 'var(--tile-edge)', 'stroke-width': on ? 3 : 1 }, g);
        el('text', { x: r2(w / 2), y: 17.5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': on ? 'bold' : 'normal', fill: '#1b1b1b', 'pointer-events': 'none' }, g).textContent = text;
        ui(g, { tap: () => { opTarget = key; refreshStyles(); } });
      });
      y += 26 + 14;
    }
    const s2 = slider({
      w: inner,
      set: (t, phase) => {
        if (t === null) return endStyleDrag();
        setStyle(opTarget, Math.max(opTarget === 'fo' ? 0 : 0.05, Math.round(t * 20) / 20), phase);
        opText.textContent = opSum();
      },
    });
    s2.g.setAttribute('transform', `translate(${pad} ${y})`);
    s2.render(opVal(opTarget));
    body.appendChild(s2.g);
    return y + 44;
  },
};

// ---- as paletas Styles: arrastar o título de uma seção muda a ordem dela; solta fora dos painéis,
// ela vira uma paleta Styles só dela (que pode virar aleta como as outras); solta em outra paleta
// Styles, entra nela, no lugar marcado. Arrastar uma paleta Styles pela tampa e soltá-la em cima de
// outra junta as duas. Todas as paletas Styles são iguais: o nome vem das seções que têm
// ("Styles: Colors and Thickness"), e a que fica vazia some.
// Guardado no navegador: [{ id: 'style' | 'style-<uid>', s: [seções, na ordem] }];
// a posição de cada paleta fica com ela (pal.<id>), como a dos outros painéis.
const STYLE_SECS = [['colors', 'Colors'], ['stroke', 'Thickness'], ['pen', 'Pen'], ['fill', 'Fill'], ['dash', 'Line type'], ['op', 'Opacity']];
const secName = (k) => nameOf(STYLE_SECS, k);
const defaultStyleGroups = () => [{ id: 'style', s: STYLE_SECS.map(([k]) => k) }];
function loadStyleGroups() {
  const keys = STYLE_SECS.map(([k]) => k), seen = new Set(), out = [];
  for (const g of store.get('styleGroups', null) || []) {
    if (!g || typeof g.id !== 'string' || !/^style(-[\w-]+)?$/.test(g.id) || !Array.isArray(g.s) || out.some((x) => x.id === g.id)) continue;
    const s = g.s.filter((k) => keys.includes(k) && !seen.has(k));
    for (const k of s) seen.add(k);
    if (s.length) out.push({ id: g.id, s });
  }
  if (!out.length) return defaultStyleGroups();
  // seção que não está em nenhuma (nova, de uma versão mais nova): entra na primeira paleta, perto
  // do lugar dela na ordem de fábrica
  const first = out[0];
  keys.forEach((k, i) => {
    if (seen.has(k)) return;
    const at = first.s.findIndex((x) => keys.indexOf(x) > i);
    first.s.splice(at < 0 ? first.s.length : at, 0, k);
  });
  return out;
}
let styleGroups = loadStyleGroups();
// o nome: "Styles" com todas as seções; senão "Styles: Colors and Thickness" (encurtado na tampa
// se não couber; a aleta mostra o nome inteiro)
const styleGroupTitle = (g) => {
  if (STYLE_SECS.every(([k]) => k === 'pen' || g.s.includes(k))) return 'Styles'; // (a Pen só aparece com a caneta: não conta)
  const n = g.s.map(secName);
  return 'Styles: ' + (n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0] || '');
};
// tudo que muda o estilo refaz todas as paletas Styles
export function refreshStyles() {
  for (const g of styleGroups) panels[g.id]?.refresh();
}

export let curStyle = null; // a paleta Styles sendo desenhada (os títulos das seções se registram nela)
function buildStyleGroup(id, body, width) {
  const g = styleGroups.find((x) => x.id === id) || { id, s: [] }, P = panels[id];
  curStyle = [];
  let y = 18;
  for (const k of g.s) y = styleSecs[k](body, y, width);
  const heads = curStyle;
  curStyle = null;
  if (P) P.heads = heads;
  // paleta só com seções que agora não aparecem (como a Pen, sem a caneta): some junto
  if (P?.setShown(heads.length > 0) && heads.length) P.fitTitle();
  if (!heads.length) return 32;
  return y - 6;
}

function makeStylePanel(g, x, y, open = true) {
  const P = new Panel(G.menu, { id: g.id, title: styleGroupTitle(g), width: PW, x, y, open, build: (body, w) => buildStyleGroup(g.id, body, w) });
  panels[g.id] = P;
  P.onMoved = () => joinIfOver(P);
  return P;
}

// a primeira fica no lugar de fábrica do painel Styles; as outras, à esquerda dela (até cada uma
// ter o seu lugar guardado)
export function makeStylePanels(h) {
  styleGroups.forEach((g, i) => makeStylePanel(g, Math.max(0, h.style.x - i * (PW + 10)), h.style.y, i ? true : h.style.open));
}

function dropStylePanel(id) {
  panels[id]?.destroy();
  delete panels[id];
  store.set('pal.' + id, null);
}

function saveStyleGroups() {
  for (const g of styleGroups.filter((x) => !x.s.length)) dropStylePanel(g.id);
  styleGroups = styleGroups.filter((x) => x.s.length);
  store.set('styleGroups', styleGroups);
  for (const g of styleGroups) panels[g.id]?.setTitle(styleGroupTitle(g));
  refreshStyles();
}

// uma paleta Styles solta (pela tampa) em cima de outra: as seções dela vão para o fim da outra
function joinIfOver(P) {
  const src = styleGroups.find((g) => panels[g.id] === P);
  if (!src || P.dock) return;
  const cx = P.x + P.width / 2, cy = P.y + 12;
  const dst = [...styleGroups].reverse().find((g) => {
    const Q = panels[g.id];
    if (g === src || !Q || !Q.shown || Q.g.style.display === 'none') return false;
    const r = Q.g.getBoundingClientRect();
    return cx > r.left + 10 && cx < r.right - 10 && cy > r.top + 4 && cy < r.bottom - 4;
  });
  if (!dst) return;
  dst.s.push(...src.s);
  src.s = [];
  saveStyleGroups();
  toast(`Joined: ${styleGroupTitle(dst)}`);
}

// "restaurar as paletas": todas as seções voltam para uma paleta Styles só, na ordem de fábrica
export function resetStyleGroups() {
  for (const g of styleGroups) if (g.id !== 'style') dropStylePanel(g.id);
  styleGroups = defaultStyleGroups();
  store.set('styleGroups', null);
  if (!panels.style) {
    const h = panelHomes();
    makeStylePanel(styleGroups[0], h.style.x, h.style.y, h.style.open);
  }
  panels.style.setTitle('Styles');
}

// o arrasto do título de uma seção (o toque, sem arrastar, recolhe ou abre a seção)
export function secDrag(key, title) {
  let d = null;
  return {
    move(e, dx, dy, moved) {
      if (!moved) return;
      if (!d) d = startSecDrag(key, title);
      d.track(e);
    },
    up(e) { if (d) { d.track(e); d.drop(e); d = null; } },
    cancel() { if (d) { d.end(); d = null; } },
  };
}

function startSecDrag(key, title) {
  // o título que vai junto com o ponteiro, com a cara das tampas e dos menus
  const ghost = el('g', { class: 'nohit' }, G.top);
  el('rect', { width: PW - 16, height: 24, rx: 6, fill: 'url(#gradOff)', stroke: 'var(--pick)', 'stroke-width': 2 }, ghost);
  el('text', { x: 12, y: 16.5, 'font-size': 12, 'font-weight': 'bold', 'font-family': 'Helvetica, Arial, sans-serif', fill: 'var(--ink)' }, ghost).textContent = title;
  const mark = el('line', { class: 'nohit', stroke: 'var(--pick)', 'stroke-width': 3, 'stroke-linecap': 'round', visibility: 'hidden' }, G.top);
  let at = null; // { g: a paleta (grupo), i: posição } onde a seção entraria
  const inside = (r, x, y, m = 6) => r.width > 0 && x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
  const track = (ev) => {
    const x = ev.clientX, y = ev.clientY;
    ghost.setAttribute('transform', `translate(${x - 30} ${y + 10})`); // embaixo do ponteiro: a marca de onde entra fica à vista
    setCursor('grabbing');
    at = null;
    for (const g of [...styleGroups].reverse()) {
      const P = panels[g.id];
      if (!P || !P.shown) continue;
      const body = P.g.style.display !== 'none' ? P.g.getBoundingClientRect() : null;
      const tab = P.tab && P.tab.g.style.display !== 'none' ? P.tab.g.getBoundingClientRect() : null;
      const onBody = body && inside(body, x, y), onTab = tab && inside(tab, x, y);
      if (!onBody && !onTab) continue;
      // em cima de uma seção: entra antes dela se o ponteiro está na metade de cima
      let i = g.s.length, ly = body ? body.bottom - 5 : tab.bottom + 3, r = body || tab;
      if (onBody && P.t > 0.5) {
        for (const h of P.heads || []) {
          const hr = h.g.getBoundingClientRect();
          if (hr.top + hr.height / 2 > y) { i = g.s.indexOf(h.key); ly = hr.top - 4; break; }
        }
      }
      at = { g, i };
      setAttrs(mark, { x1: r.left + 8, x2: r.right - 8, y1: ly, y2: ly, visibility: 'visible' });
      return;
    }
    mark.setAttribute('visibility', 'hidden');
  };
  const end = () => { ghost.remove(); mark.remove(); };
  const drop = (ev) => {
    end();
    const src = styleGroups.find((g) => g.s.includes(key));
    if (!src) return;
    const from = src.s.indexOf(key);
    if (at) {
      let i = at.i;
      if (at.g === src && from < i) i--;
      if (at.g === src && i === from) return;
      src.s.splice(from, 1);
      at.g.s.splice(i, 0, key);
      return saveStyleGroups();
    }
    // fora: em cima de outra paleta ou painel não é lugar
    const t = document.elementFromPoint(ev.clientX, ev.clientY);
    if (t && (G.menu.contains(t) || G.top.contains(t))) return toast('Drop the section on an empty spot, or on a Styles palette');
    const px = ev.clientX - 30, py = ev.clientY - 12;
    if (src.s.length === 1) {
      // a única seção da paleta: é a paleta que muda de lugar
      const P = panels[src.id];
      P.undock(true);
      Object.assign(P, { x: px, y: py, open: true, t: 1 });
      P.layout();
      P.clampToView();
      P.save();
      return;
    }
    src.s.splice(from, 1);
    const g = { id: 'style-' + uid(), s: [key] };
    styleGroups.push(g);
    const P = makeStylePanel(g, px, py);
    saveStyleGroups();
    P.clampToView();
    P.save(); // o lugar dela fica guardado, como o dos outros painéis
    if (!store.get('styleSplitTip', false)) {
      store.set('styleSplitTip', true);
      toast('New Styles palette: drag a section title onto another Styles palette to join them');
    }
  };
  return { track, drop, end };
}

// A aba Pattern da espessura: há um padrão de linhas ou bolinhas (o xadrez não tem espessura)
let swTarget = 'sw';
function patLines() {
  const t = styleTargets(), ok = (k) => !!k && k !== 'solid' && k !== 'checker';
  if (t.length) return t.some((o) => fillable(o) && ok(fillLayers(o).pat));
  return ok(S.style.hatch) && S.style.hcol !== 'none';
}

// As abas da opacidade: o traço sempre; o fundo e o padrão quando há (na seleção ou, sem
// seleção, no estilo das formas novas). Só imagens: a imagem e a moldura.
let opTarget = 'so';
function opTabs() {
  const t = styleTargets();
  if (t.length && t.every((o) => o.type === 'image')) return [['op', 'Image', 'Opacity of the image (and its frame)'], ['fo', 'Frame', 'Opacity of the frame, on its own']];
  const st = S.style, fls = t.filter(fillable).map((o) => fillLayers(o));
  const base = t.length ? fls.some((f) => f.base !== 'none') : st.fill !== 'none';
  const pat = t.length ? fls.some((f) => f.pat) : st.hatch !== 'solid' && st.hcol !== 'none';
  return [
    ['so', 'Stroke', 'Opacity of the stroke (lines, outlines, pen strokes, plain text)'],
    ...(base ? [['fa', 'Fill', 'Opacity of the fill background (color or gradient)']] : []),
    ...(pat ? [['pa', 'Pattern', 'Opacity of the pattern on top of the fill']] : []),
  ];
}
