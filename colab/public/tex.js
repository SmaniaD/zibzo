// tex.js — LaTeX → SVG com o MathJax (como no protótipo), sem depender da internet:
// o MathJax 3 fica em ./vendor/mathjax e só é carregado quando alguém usa a ferramenta.
//
// O resultado não é guardado como HTML: é convertido numa árvore simples
// [tag, atributos, filhos] só com o que shared.js permite. É essa árvore que vai
// para o documento, então quem recebe a fórmula não precisa do MathJax.

import { FORMULA_ATTRS, FORMULA_TAGS, isFormula } from './shared.js';

let ready = null;

export function loadMathJax() {
  if (!ready) {
    ready = new Promise((resolve, reject) => {
      window.MathJax = {
        svg: { fontCache: 'none' }, // cada fórmula traz os próprios contornos (SVG independente)
        startup: { typeset: false },
        options: { enableMenu: false, enableAssistiveMml: false },
      };
      const s = document.createElement('script');
      s.src = 'vendor/mathjax/tex-svg.js';
      s.onload = () => window.MathJax.startup.promise.then(resolve, reject);
      s.onerror = () => { ready = null; reject(new Error('could not load MathJax')); };
      document.head.appendChild(s);
    });
  }
  return ready;
}

const KEEP = new Set(FORMULA_ATTRS);

function convert(node) {
  const tag = node.localName === 'a' ? 'g' : node.localName; // \href vira um grupo comum
  if (!FORMULA_TAGS.has(tag)) return null;
  const a = {};
  for (const at of node.attributes) {
    if (!KEEP.has(at.name)) continue;
    // "currentColor" = cor da fórmula: basta herdar do grupo de fora
    if ((at.name === 'fill' || at.name === 'stroke') && at.value === 'currentColor') continue;
    a[at.name] = at.value;
  }
  // linhas tracejadas de tabelas vêm como classe CSS do MathJax
  if (node.classList.contains('mjx-dashed')) a['stroke-dasharray'] = '140';
  if (node.classList.contains('mjx-dotted')) { a['stroke-dasharray'] = '0,140'; a['stroke-linecap'] = 'round'; }
  if (tag === 'text') return [tag, a, node.textContent.slice(0, 300)];
  return [tag, a, [...node.children].map(convert).filter(Boolean)];
}

let queue = Promise.resolve();

// Devolve { mj } ou { error: 'mensagem' }. As chamadas são feitas uma de cada vez.
export function renderTex(src) {
  const job = queue.then(async () => {
    await loadMathJax();
    const MJ = window.MathJax;
    MJ.texReset();
    const svg = (await MJ.tex2svgPromise(src, { display: true })).querySelector('svg');
    const err = svg.querySelector('[data-mml-node="merror"]');
    if (err) return { error: err.getAttribute('data-mjx-error') || 'LaTeX error' };
    const vb = svg.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number);
    const mj = { vb, n: [...svg.children].map(convert).filter(Boolean) };
    if (!(vb[2] > 0 && vb[3] > 0)) return { error: 'empty formula' };
    if (!isFormula(mj)) return { error: 'formula too large or complex to store' };
    return { mj };
  }).catch((e) => ({ error: e.message || String(e) }));
  queue = job;
  return job;
}
