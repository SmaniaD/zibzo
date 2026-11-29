// textbox.js — text box: the <textarea> on top of the drawing while typing
// (moved out of app.js; the parts connect through import/export, see app.js)

import { FONT_FAMILIES, hasMath, mathSources, textFont, textLayout } from '../shared.js';
import { setTool } from './cursor.js';
import { el, setAttrs } from '../ui.js';
import { renderTex } from '../tex.js';
import { G, S, editor, r2, toScreen, uid } from './state.js';
import { addNew, drawObject, newProps, nodes } from './render.js';
import { exec } from './ops.js';
import { queueOverlay, select } from './selection.js';
import { opGaps, styleFor } from './commands.js';
import { toast } from './chips.js';
import { showInfo, textStyleNew } from './shape-options.js';

// --------------------------------------------------------- text box
// The only piece that isn't SVG: a <textarea> on top, only while typing.

// (S.ui.editing: see the state, up above)

// anchorBottom: instead of growing down from y, the box keeps its base fixed at that height
// align ('l' | 'c' | 'r'): how the lines line up; alignX (screen x): without a fixed width, the box
// grows around that point (centered text) or to its left (right-aligned), not only to the right
// wrap: the lines wrap at `width` (a text with a wrap width)

export function openEditor({ x, y = 0, size, color = '#1e1e1e', value = '', single = false, width = null, mono = false, font = null, placeholder = '', anchorBottom = null, onInput = null, onTab = null, align = 'l', alignX = null, wrap = false, done }) {
  if (S.ui.editing) closeEditor(true);
  S.ui.editing = { done, single, width, anchorBottom, onInput, onTab, font: font && { ...font }, alignX: align !== 'l' && !width ? alignX : null, alignK: align === 'c' ? 0.5 : align === 'r' ? 1 : 0 };
  if (S.tool === 'text') showInfo(false); // new text: Info shows the font while typing
  Object.assign(editor.style, {
    display: 'block', left: x + 'px', top: y + 'px', fontSize: size + 'px',
    color: color === '#ffffff' ? '#888' : color,
    fontFamily: mono ? 'ui-monospace, Menlo, Consolas, monospace' : font ? FONT_FAMILIES[font.family] : '',
    fontWeight: font?.bold ? 'bold' : '', fontStyle: font?.italic ? 'italic' : '',
    borderColor: '', textAlign: align === 'c' ? 'center' : align === 'r' ? 'right' : '', whiteSpace: wrap ? 'pre-wrap' : '',
  });
  editor.placeholder = placeholder;
  editor.rows = 1;
  editor.value = value;
  fitEditor();
  editor.focus({ preventScroll: true });
  if (single) editor.select();
  queueOverlay();
}

function fitEditor() {
  const size = parseFloat(editor.style.fontSize);
  if (S.ui.editing.width) editor.style.width = S.ui.editing.width + 'px';
  else { editor.style.width = '10px'; editor.style.width = Math.max(editor.scrollWidth + size, size * 3) + 'px'; }
  editor.style.height = '10px';
  editor.style.height = editor.scrollHeight + 2 + 'px';
  if (S.ui.editing.anchorBottom !== null) editor.style.top = Math.max(4, S.ui.editing.anchorBottom - editor.offsetHeight) + 'px';
  if (S.ui.editing.alignX !== null) editor.style.left = S.ui.editing.alignX - S.ui.editing.alignK * editor.offsetWidth + 'px';
}

export function closeEditor(commit) {
  if (!S.ui.editing) return;
  const e = S.ui.editing;
  S.ui.editing = null;
  if (S.tool === 'text') showInfo(false);
  editor.style.display = 'none';
  editor.blur();
  e.done(commit ? editor.value : null, e.font);
  queueOverlay();
}

export function editText(o, at) {
  const size = o ? o.size : S.text.size;
  const st = o || styleFor('text');
  const pos = toScreen(o || at);
  const node = o && nodes.get(o.id);
  if (node) node.setAttribute('visibility', 'hidden');
  // aligned text: the box lines up the same way; with a wrap width, it is that wide and wraps
  const al = o ? o.al || 'l' : S.text.al || 'l', tw = o?.tw > 0 ? o.tw : 0;
  const lay0 = o && textLayout(o);
  openEditor({
    x: pos.x - 3, y: pos.y - size * S.view.k * 0.1, size: size * S.view.k, color: st.stroke, value: o ? o.text : '',
    font: o ? textFont(o) : { family: S.text.font, bold: S.text.bold, italic: S.text.italic },
    align: al, wrap: tw > 0, width: tw > 0 ? tw * S.view.k + 1 : null, alignX: (o ? toScreen({ x: lay0.ax, y: o.y }) : pos).x,
    done(value, font) {
      if (node) node.removeAttribute('visibility');
      if (value === null) return;
      const text = value.replace(/\s+$/, '');
      const f0 = o ? textFont(o) : null;
      // formulas inside the text ($...$): drawn by MathJax before the text is saved
      const finish = (math) => {
        if (o) {
          if (!S.doc.objects[o.id]) return;
          const p = {};
          if (text !== o.text) p.text = text;
          if (font.bold !== f0.bold) p.bold = font.bold;
          if (font.italic !== f0.italic) p.italic = font.italic;
          if (math !== undefined && JSON.stringify(math) !== JSON.stringify(o.tm ?? 0)) p.tm = math;
          // centered or right-aligned without a wrap width: the box grows around its center (or to
          // the left), so the line stays where it was anchored
          if ((p.text !== undefined || p.tm !== undefined) && !tw && al !== 'l') {
            const k = al === 'c' ? 0.5 : 1, W1 = textLayout({ ...o, ...p }).W;
            if (Math.abs(W1 - lay0.W) > 0.01) p.x = r2(o.x + k * (lay0.W - W1));
          }
          if (!text.trim()) { exec([{ k: 'del', id: o.id }]); select([]); }
          else if (Object.keys(p).length) exec([{ k: 'set', id: o.id, p }]);
        } else if (text.trim()) {
          const n = { id: uid(), type: 'text', ...newProps(), x: r2(at.x), y: r2(at.y), size, text, ...styleFor('text'), ...textStyleNew(), ...(font.bold ? { bold: true } : {}), ...(font.italic ? { italic: true } : {}), ...(Array.isArray(math) ? { tm: math } : {}) };
          // a new centered (right-aligned) text is centered on (ends at) the point where it was typed
          if (n.al) n.x = r2(at.x - (n.al === 'c' ? 0.5 : 1) * textLayout(n).W);
          if (!font.bold) delete n.bold;
          if (!font.italic) delete n.italic;
          if (addNew([n])) { leaveTextTool(); select([n.id], false); }
        }
      };
      if (!text.trim()) return finish(undefined);
      textMath(text, o).then(finish);
    },
  });
}

// The formulas of a text, drawn: [{ s: code, mj }] (the ones already drawn come from the text as it was).
// A text reads $...$ as formulas once it has a pair of them, or a \$; then it keeps reading them
// (an array, even empty). A text without either stays an ordinary text (0, or nothing for a new one).
// A formula with an error stays as its code, with a warning.
export async function textMath(text, o = null) {
  const srcs = mathSources(text).slice(0, 64);
  if (!srcs.length && !text.includes('\\$')) return hasMath(o || {}) ? [] : o ? 0 : undefined;
  const have = new Map((hasMath(o || {}) ? o.tm : []).map((e) => [e.s, e.mj])), out = [], errs = [];
  for (const src of srcs) {
    let mj = have.get(src);
    if (!mj) { const r = await renderTex(src, { display: false }); if (r.mj) mj = r.mj; else errs.push(`$${src}$: ${r.error}`); }
    if (mj) out.push({ s: src, mj });
  }
  if (errs.length) toast(`LaTeX: ${errs[0]}`);
  return out;
}

// after creating a text or formula, the tool goes back to selection (the next key doesn't
// end up in a new text)
function leaveTextTool() { if (S.tool === 'text' || S.tool === 'tex') setTool('select'); }

// LaTeX formula: you type the code in a box above; the formula shows up drawn
// below, where it will stay, and is redone on every key.
export function editTex(o, at, initial) {
  const size = o ? o.size : S.text.size;
  const st = o || styleFor('tex');
  const origin = o ? { x: o.x, y: o.y } : at;
  const node = o && nodes.get(o.id);
  if (node) node.setAttribute('visibility', 'hidden');
  const g = el('g', null, G.drafts);
  const fg = el('g', null, g);
  const errText = el('text', { fill: '#e03131', 'font-size': 13 / S.view.k }, g);
  const preview = { id: 'preview', type: 'tex', layer: S.layer, z: 0, x: origin.x, y: origin.y, size, rot: o?.rot || 0, stroke: st.stroke, fill: 'none', sw: 1, dash: 'solid', op: st.op, ...opGaps(st, false) };
  let last = o ? { src: o.tex, mj: o.mj } : { src: '' };
  let seq = 0, timer = 0;
  const show = (r) => {
    if (r.mj) { drawObject({ ...preview, tex: r.src, mj: r.mj }, fg); preview.mj = r.mj; }
    else if (!r.src) { fg.textContent = ''; fg._sig = null; preview.mj = null; }
    // with an error (half-typed formula), the last good version stays plus the warning in red
    const h = preview.mj ? (preview.mj.vb[3] * size) / 1000 : 0;
    setAttrs(errText, { x: origin.x, y: origin.y + h + 18 / S.view.k });
    errText.textContent = r.error ? `LaTeX: ${r.error}` : '';
    if (S.ui.editing) editor.style.borderColor = r.error ? '#e03131' : '';
  };
  const render = async (value) => {
    const src = value.trim(), mine = ++seq;
    const r = src ? { src, ...(await renderTex(src)) } : { src };
    if (mine === seq) { last = r; if (g.isConnected) show(r); }
    return r;
  };
  if (o) show(last);
  const pos = toScreen(origin);
  openEditor({
    x: pos.x, anchorBottom: pos.y - 10, size: 16, mono: true, value: initial ?? (o ? o.tex : ''), placeholder: '\\frac{a}{b}',
    onInput(value) {
      clearTimeout(timer);
      timer = setTimeout(() => render(value), 120);
    },
    done(value) {
      clearTimeout(timer);
      const close = () => { g.remove(); if (node) node.removeAttribute('visibility'); };
      if (value === null) return close();
      const src = value.trim();
      if (!src) {
        close();
        if (o && S.doc.objects[o.id]) { exec([{ k: 'del', id: o.id }]); select([]); }
        return;
      }
      if (o && src === o.tex) return close();
      const commit = (r) => {
        close();
        if (!r.mj) {
          // code with an error: reopens the box to fix it (Esc gives up)
          toast(`LaTeX: ${r.error}`);
          setTimeout(() => { if (!S.ui.editing) editTex(o, at, src); }, 0);
          return;
        }
        if (o) {
          if (S.doc.objects[o.id]) exec([{ k: 'set', id: o.id, p: { tex: src, mj: r.mj } }]);
        } else {
          const n = { id: uid(), type: 'tex', ...newProps(), x: r2(at.x), y: r2(at.y), size, tex: src, mj: r.mj, ...styleFor('tex') };
          if (addNew([n])) { leaveTextTool(); select([n.id], false); }
        }
      };
      if (last.src === src && (last.mj || last.error)) commit(last);
      else render(src).then(commit);
    },
  });
  if (initial !== undefined) render(initial);
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initTextbox() {
  editor.addEventListener('input', () => { fitEditor(); S.ui.editing?.onInput?.(editor.value); });
  editor.addEventListener('blur', () => closeEditor(true));
  editor.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') closeEditor(false);
    else if (e.key === 'Tab' && S.ui.editing?.onTab) { e.preventDefault(); const go = S.ui.editing.onTab; closeEditor(true); go(e.shiftKey); }
    else if (e.key === 'Enter' && (S.ui.editing?.single || e.ctrlKey || e.metaKey)) { e.preventDefault(); closeEditor(true); }
    else if (S.ui.editing?.font && (e.ctrlKey || e.metaKey) && !e.altKey && /^[bi]$/i.test(e.key)) {
      // bold / italic of the whole text while typing
      e.preventDefault();
      const key = e.key.toLowerCase() === 'b' ? 'bold' : 'italic';
      S.ui.editing.font[key] = !S.ui.editing.font[key];
      editor.style.fontWeight = S.ui.editing.font.bold ? 'bold' : '';
      editor.style.fontStyle = S.ui.editing.font.italic ? 'italic' : '';
      fitEditor();
    }
  });
}
