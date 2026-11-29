// tex.js — LaTeX → SVG with MathJax (as in the prototype), without depending on the internet:
// MathJax 3 lives in ./vendor/mathjax and is only loaded when someone uses the tool.
//
// The result isn't stored as HTML: it is converted into a simple tree
// [tag, attributes, children] with only what shared.js allows. That tree is what goes
// into the document, so whoever receives the formula doesn't need MathJax.

import { FORMULA_ATTRS, FORMULA_TAGS, isFormula } from './shared.js';

let ready = null;

export function loadMathJax() {
  if (!ready) {
    ready = new Promise((resolve, reject) => {
      window.MathJax = {
        svg: { fontCache: 'none' }, // each formula brings its own outlines (independent SVG)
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
  const tag = node.localName === 'a' ? 'g' : node.localName; // \href becomes an ordinary group
  if (!FORMULA_TAGS.has(tag)) return null;
  const a = {};
  for (const at of node.attributes) {
    if (!KEEP.has(at.name)) continue;
    // "currentColor" = the formula's color: just inherit from the outer group
    if ((at.name === 'fill' || at.name === 'stroke') && at.value === 'currentColor') continue;
    a[at.name] = at.value;
  }
  // dashed table lines come as a MathJax CSS class
  if (node.classList.contains('mjx-dashed')) a['stroke-dasharray'] = '140';
  if (node.classList.contains('mjx-dotted')) { a['stroke-dasharray'] = '0,140'; a['stroke-linecap'] = 'round'; }
  if (tag === 'text') return [tag, a, node.textContent.slice(0, 300)];
  return [tag, a, [...node.children].map(convert).filter(Boolean)];
}

let queue = Promise.resolve();

// Returns { mj } or { error: 'message' }. Calls are made one at a time.
// display: false = inline (\textstyle, as inside a sentence: the formulas of a text)
export function renderTex(src, { display = true } = {}) {
  const job = queue.then(async () => {
    await loadMathJax();
    const MJ = window.MathJax;
    MJ.texReset();
    const svg = (await MJ.tex2svgPromise(src, { display })).querySelector('svg');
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
