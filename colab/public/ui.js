// ui.js — the interface is all SVG, in the prototype's design:
// strips of 50×50 buttons (step of 55) with an orange→yellow gradient, blue when
// active, and 25px "covers" at the ends used to drag, collapse and flip.

export const NS = 'http://www.w3.org/2000/svg';

export function setAttrs(node, attrs) {
  for (const k in attrs) {
    const v = attrs[k];
    if (v === null || v === undefined || v === false) node.removeAttribute(k);
    else node.setAttribute(k, v);
  }
  return node;
}

export function el(tag, attrs, parent) {
  const node = document.createElementNS(NS, tag);
  if (attrs) setAttrs(node, attrs);
  if (parent) parent.appendChild(node);
  return node;
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// This browser's keys start with 'zibzo.'. Before the new name they were 'mexendo.': the first
// time, each old key moves to the new name (if it doesn't exist yet) and the old one goes away, so nothing
// that was stored is lost (palettes, styles, buttons, cloud, theme). index.html does the
// same before the first paint; this is here for whoever loads this module without it.
export const STORE_PREFIX = 'zibzo.';
const OLD_PREFIX = 'mexendo.';
export function migrateOldStore() {
  try {
    const old = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(OLD_PREFIX)) old.push(k);
    }
    for (const k of old) {
      const nk = STORE_PREFIX + k.slice(OLD_PREFIX.length);
      if (localStorage.getItem(nk) === null) localStorage.setItem(nk, localStorage.getItem(k));
      localStorage.removeItem(k);
    }
  } catch { /* no storage */ }
}
migrateOldStore();

export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(STORE_PREFIX + key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(STORE_PREFIX + key, JSON.stringify(value)); } catch { /* no storage: carry on without remembering */ }
  },
};

// ------------------------------------------------------- touchable elements
// An element registered here gets the pointer instead of the canvas.
// handler: { down(e), move(e, dx, dy, moved), up(e, moved), tap(e), cancel() }

const handlers = new WeakMap();

export function ui(node, handler) {
  handlers.set(node, handler);
  return node;
}

export function findUI(target) {
  for (let n = target; n && n.nodeType === 1; n = n.parentNode) {
    const h = handlers.get(n);
    if (h) return h;
  }
  return null;
}

// ------------------------------------------------------------------ icons

const ICONS = {
  select: [{ d: 'M16 10 L16 37 L23 31 L27.5 41 L32 39 L27.5 29.5 L37 29 Z', fill: true }],
  pan: ['M25 10 V40 M10 25 H40', 'M20 15 L25 10 L30 15 M20 35 L25 40 L30 35 M15 20 L10 25 L15 30 M35 20 L40 25 L35 30'],
  pen: ['M13 38 L15 29 L31 13 L37 19 L21 35 Z', 'M27 17 L33 23'],
  eraser: ['M12 31 L26 13 L38 22 L27 37 H18 Z', 'M19 22 L31 31', 'M14 41 H38'],
  line: ['M13 37 L37 13'],
  arrow: ['M13 37 L37 13', 'M24 13 H37 V26'],
  rect: [{ tag: 'rect', x: 12, y: 12, width: 26, height: 26 }],
  ellipse: [{ tag: 'circle', cx: 25, cy: 25, r: 14 }],
  star: ['M25 9 L29.4 19 L40.2 20.1 L32.1 27.4 L34.4 38 L25 32.5 L15.6 38 L17.9 27.4 L9.8 20.1 L20.6 19 Z'],
  polygon: ['M25 10 L39.3 20.4 L33.8 37.1 L16.2 37.1 L10.7 20.4 Z'],
  polyline: ['M11 37 L19 15 L30 31 L39 13', { tag: 'rect', x: 8, y: 34, width: 6, height: 6, fill: true }, { tag: 'rect', x: 36, y: 10, width: 6, height: 6, fill: true }],
  bezier: ['M12 37 C 14 14, 30 40, 38 14', { d: 'M12 37 L20 22 M38 14 L30 29', 'stroke-width': 1.6 }, { tag: 'rect', x: 9, y: 34, width: 6, height: 6, fill: true }, { tag: 'rect', x: 35, y: 11, width: 6, height: 6, fill: true }],
  text: ['M14 15 V12 H36 V15', 'M25 12 V38 M20 38 H30'],
  tex: ['M35 17 V12 H15 L26 25 L15 38 H35 V33'],
  // image: the frame, a hill and the sun
  image: [{ tag: 'rect', x: 10, y: 13, width: 30, height: 24, rx: 2.5 }, 'M13 34 L21 25 L27 31 L30 28 L37 34', { tag: 'circle', cx: 31, cy: 20, r: 2.6, fill: true }],
  undo: ['M17 21 H30 a8 8 0 0 1 0 16 H21', 'M23 14 L16 21 L23 28'],
  redo: ['M33 21 H20 a8 8 0 0 0 0 16 H29', 'M27 14 L34 21 L27 28'],
  duplicate: [{ tag: 'rect', x: 12, y: 12, width: 18, height: 18, rx: 2 }, 'M34 20 H38 V38 H20 V34'],
  // copy style: the eyedropper and the filled sample
  copyobject: [{ tag: 'rect', x: 8.5, y: 8.5, width: 20, height: 20, rx: 3 }, { tag: 'circle', cx: 30, cy: 30, r: 11, fill: true }, 'M36.5 9.5 V19.5 M31.5 14.5 H41.5'],
  copystyle: [{ d: 'M31 11.5 a4.3 4.3 0 0 1 6.5 6.5 l-4.2 4.2 l-6.5 -6.5 Z', fill: true }, 'M29.5 18.5 L15.5 32.5 L13.5 38.5 L19.5 36.5 L33.5 22.5', { tag: 'rect', x: 9, y: 9, width: 12, height: 12, rx: 2.5, fill: true }],
  group: [
    { tag: 'rect', x: 10, y: 10, width: 30, height: 30, rx: 3, 'stroke-width': 2, 'stroke-dasharray': '4 3.5' },
    { tag: 'rect', x: 15, y: 15, width: 11, height: 11, fill: true }, { tag: 'circle', cx: 31, cy: 31, r: 5.5, fill: true },
  ],
  ungroup: [
    { tag: 'rect', x: 10, y: 10, width: 19, height: 19, rx: 3, 'stroke-width': 2, 'stroke-dasharray': '4 3.5' },
    { tag: 'rect', x: 15, y: 15, width: 9, height: 9, fill: true },
    { tag: 'rect', x: 24, y: 24, width: 17, height: 17, rx: 3, 'stroke-width': 2, 'stroke-dasharray': '4 3.5' },
    { tag: 'circle', cx: 32.5, cy: 32.5, r: 4.5, fill: true },
  ],
  // flip: the dashed mirror line, the filled triangle on one side and the hollow reflection on the other
  flipH: [{ d: 'M25 9 V41', 'stroke-width': 2, 'stroke-dasharray': '3 3.5' }, { d: 'M20 15 L10 34 H20 Z', fill: true }, 'M30 15 L40 34 H30 Z'],
  flipV: [{ d: 'M9 25 H41', 'stroke-width': 2, 'stroke-dasharray': '3 3.5' }, { d: 'M15 20 L34 10 V20 Z', fill: true }, 'M15 30 L34 40 V30 Z'],
  // unite / intersect / subtract: two overlapping squares; the filled one is what stays
  unite: [{ d: 'M10 10 H30 V20 H40 V40 H20 V30 H10 Z', fill: true }],
  intersect: [{ d: 'M10 10 H30 V30 H10 Z M20 20 H40 V40 H20 Z', 'stroke-width': 2, 'stroke-dasharray': '3 3' }, { tag: 'rect', x: 20, y: 20, width: 10, height: 10, fill: true }],
  subtract: [{ d: 'M10 10 H30 V20 H20 V30 H10 Z', fill: true }, { d: 'M20 20 H40 V40 H20 Z', 'stroke-width': 2, 'stroke-dasharray': '3 3' }],
  trash: ['M13 17 H37', 'M21 17 V13 H29 V17', 'M16.5 17 L18.5 39 H31.5 L33.5 17', 'M22.5 23 V33 M27.5 23 V33'],
  front: ['M12 38 H38 M12 31 H38', 'M25 24 V10 M19 16 L25 10 L31 16'],
  back: ['M12 12 H38 M12 19 H38', 'M25 26 V40 M19 34 L25 40 L31 34'],
  fit: ['M12 19 V12 H19 M31 12 H38 V19 M38 31 V38 H31 M19 38 H12 V31', { tag: 'rect', x: 20, y: 20, width: 10, height: 10 }],
  grid: ['M19 11 V39 M31 11 V39 M11 19 H39 M11 31 H39'],
  // drawing background: the sheet half checkerboard (transparent) and half filled (color)
  background: [{ tag: 'rect', x: 11, y: 11, width: 28, height: 28, rx: 2 }, { d: 'M39 11 V39 H11 Z', fill: true }, { tag: 'rect', x: 15, y: 15, width: 5, height: 5, fill: true }, { tag: 'rect', x: 20, y: 20, width: 5, height: 5, fill: true }],
  theme: ['M25 11 a14 14 0 1 0 0 28 a14 14 0 1 0 0 -28', { d: 'M25 11 a14 14 0 0 1 0 28 Z', fill: true }],
  // snap to grid: the dot pinned to a crossing (small grid / large grid)
  snap: ['M19 11 V39 M31 11 V39 M11 19 H39 M11 31 H39', { tag: 'circle', cx: 31, cy: 19, r: 5, fill: true }],
  snapMajor: ['M25 9 V41 M9 25 H41', { tag: 'circle', cx: 25, cy: 25, r: 6, fill: true }],
  // align: two blocks with their tops on the same dashed guide
  align: [{ d: 'M7 14 H43', 'stroke-width': 2, 'stroke-dasharray': '3 3' }, { tag: 'rect', x: 11, y: 14, width: 11, height: 16, fill: true }, { tag: 'rect', x: 28, y: 14, width: 11, height: 24 }],
  // draft: a sheet sketched with a few sparse strokes (the light textures)
  draft: [{ tag: 'rect', x: 11, y: 11, width: 28, height: 28, rx: 2, 'stroke-dasharray': '4 3' }, 'M15 35 L35 15 M15 25 L25 15 M25 35 L35 25'],
  export: ['M25 10 V30', 'M17 23 L25 31 L33 23', 'M12 35 V40 H38 V35'],
  // library: four stored drawings, one of them open
  library: [{ tag: 'rect', x: 10, y: 11, width: 13, height: 12, rx: 2, fill: true }, { tag: 'rect', x: 27, y: 11, width: 13, height: 12, rx: 2 }, { tag: 'rect', x: 10, y: 28, width: 13, height: 12, rx: 2 }, { tag: 'rect', x: 27, y: 28, width: 13, height: 12, rx: 2 }],
  // open: the open folder
  import: ['M10 37 V13 H20 L24 17 H37 V22', 'M10 37 L15 23 H42 L37 37 Z'],
  github: ['M17 33 H34 a6.5 6.5 0 0 0 0.6 -13 a9.5 9.5 0 0 0 -18.4 -1.2 a7.2 7.2 0 0 0 0.8 14.2', 'M25 41 V26', 'M20 30.5 L25 25.5 L30 30.5'],
  // tiling: a cell cut in four by mirrors, the fundamental domain filled
  tiling: ['M10 10 H40 V40 H10 Z', { d: 'M25 10 V40 M10 25 H40 M10 10 L40 40 M40 10 L10 40', 'stroke-width': 1.6 }, { d: 'M10 10 L25 25 L10 25 Z', fill: true }],
  // lens: a grid bent by the deformation lens, with its corner points
  lens: [{ d: 'M11 15 Q25 7 39 15 V37 Q25 29 11 37 Z' }, { d: 'M25 11 V33 M11 26 Q25 18 39 26', 'stroke-width': 1.6 }, { tag: 'circle', cx: 11, cy: 15, r: 3, fill: true }, { tag: 'circle', cx: 39, cy: 15, r: 3, fill: true }, { tag: 'circle', cx: 39, cy: 37, r: 3, fill: true }, { tag: 'circle', cx: 11, cy: 37, r: 3, fill: true }],
  // mask: a picture (dashed: the hidden part) seen only through an oval window
  mask: [{ d: 'M9 12 H41 V38 H9 Z', 'stroke-dasharray': '3 3', 'stroke-width': 1.4 }, { tag: 'ellipse', cx: 25, cy: 25, rx: 12, ry: 9.5, fill: true }],
  isolate: ['M27 12 H38 V23', 'M38 12 L23 27', 'M31 29 V38 H12 V19 H21'],
  finger: ['M21 29 V14 a3 3 0 0 1 6 0 V24', 'M27 24 a3 3 0 0 1 6 1.5 a3 3 0 0 1 5 2 V32 a9 9 0 0 1 -9 9 H26 a8 8 0 0 1 -7 -4 L14.5 30 a2.6 2.6 0 0 1 4.5 -2.5 L21 30'],
  // small icons (layers panel), drawn in a 24×24 box
  eye: ['M3 12 Q12 2 21 12 Q12 22 3 12 Z', { tag: 'circle', cx: 12, cy: 12, r: 3, fill: true }],
  eyeoff: ['M3 12 Q12 2 21 12 Q12 22 3 12 Z', 'M5 20 L19 4'],
  lock: [{ tag: 'rect', x: 5, y: 11, width: 14, height: 10, rx: 2, fill: true }, 'M8 11 V8 a4 4 0 0 1 8 0 V11'],
  unlock: [{ tag: 'rect', x: 5, y: 11, width: 14, height: 10, rx: 2 }, 'M8 11 V8 a4 4 0 0 1 7.5 -2'],
  plus: ['M12 5 V19 M5 12 H19'],
  up: ['M12 19 V5 M6 11 L12 5 L18 11'],
  down: ['M12 5 V19 M6 13 L12 19 L18 13'],
  // operation of a shape inside a combined shape (in the Shapes panel)
  opUnite: [{ d: 'M3 3 H14 V9 H21 V21 H10 V15 H3 Z', fill: true }],
  opSubtract: [{ d: 'M3 3 H14 V9 H10 V15 H3 Z', fill: true }, { d: 'M10 9 H21 V21 H10 Z', 'stroke-dasharray': '2 2' }],
  opIntersect: [{ d: 'M3 3 H14 V15 H3 Z M10 9 H21 V21 H10 Z', 'stroke-dasharray': '2 2' }, { tag: 'rect', x: 10, y: 9, width: 4, height: 6, fill: true }],
  opExclude: [{ d: 'M3 3 H14 V9 H10 V15 H3 Z M14 9 H21 V21 H10 V15 H14 Z', fill: true }],
  bin: ['M4 7 H20', 'M9 7 V4 H15 V7', 'M6.5 7 L8 21 H16 L17.5 7'],
  into: ['M4 12 H15 M10 7 L15 12 L10 17', 'M19 4 V20'],
  minus: ['M5 12 H19'],
  // lock object: the closed padlock, big (palette button)
  lockobj: [{ tag: 'rect', x: 14, y: 23, width: 22, height: 16, rx: 3, fill: true }, 'M18 23 V18 a7 7 0 0 1 14 0 V23'],
  // help: the question mark in a circle
  help: [{ tag: 'circle', cx: 25, cy: 25, r: 15 }, 'M20 21 a5 5 0 1 1 7.2 4.5 c-1.4 0.7 -2.2 1.6 -2.2 3.2 V30', { tag: 'circle', cx: 25, cy: 35, r: 1.3, fill: true }],
  // align and distribute (Info panel), in a 24×24 box: the guide and the two pieces against it
  alLeft: ['M4 3 V21', { tag: 'rect', x: 7, y: 6, width: 13, height: 4, fill: true }, { tag: 'rect', x: 7, y: 14, width: 8, height: 4, fill: true }],
  alCenter: ['M12 3 V21', { tag: 'rect', x: 5, y: 6, width: 14, height: 4, fill: true }, { tag: 'rect', x: 8, y: 14, width: 8, height: 4, fill: true }],
  alRight: ['M20 3 V21', { tag: 'rect', x: 4, y: 6, width: 13, height: 4, fill: true }, { tag: 'rect', x: 9, y: 14, width: 8, height: 4, fill: true }],
  alTop: ['M3 4 H21', { tag: 'rect', x: 6, y: 7, width: 4, height: 13, fill: true }, { tag: 'rect', x: 14, y: 7, width: 4, height: 8, fill: true }],
  alMiddle: ['M3 12 H21', { tag: 'rect', x: 6, y: 5, width: 4, height: 14, fill: true }, { tag: 'rect', x: 14, y: 8, width: 4, height: 8, fill: true }],
  alBottom: ['M3 20 H21', { tag: 'rect', x: 6, y: 4, width: 4, height: 13, fill: true }, { tag: 'rect', x: 14, y: 9, width: 4, height: 8, fill: true }],
  distH: [{ tag: 'rect', x: 2, y: 7, width: 4, height: 10, fill: true }, { tag: 'rect', x: 10, y: 4, width: 4, height: 16, fill: true }, { tag: 'rect', x: 18, y: 8, width: 4, height: 8, fill: true }],
  distV: [{ tag: 'rect', x: 7, y: 2, width: 10, height: 4, fill: true }, { tag: 'rect', x: 4, y: 10, width: 16, height: 4, fill: true }, { tag: 'rect', x: 8, y: 18, width: 8, height: 4, fill: true }],
};

export function icon(name, { width = 3 } = {}) {
  const g = el('g', {
    fill: 'none', stroke: 'currentColor', 'stroke-width': width,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none',
  });
  for (const s of ICONS[name] || []) {
    if (typeof s === 'string') { el('path', { d: s }, g); continue; }
    const { tag = 'path', fill, ...attrs } = s;
    el(tag, { ...attrs, fill: fill ? 'currentColor' : 'none' }, g);
  }
  return g;
}

// ------------------------------------------------------------------ buttons

const DARK = 'var(--ink)'; // the interface colors come from the theme variables (index.html)

export function button({ icon: iconName, title, tap, dragOut, hold, w = 50, h = 50, small = false }) {
  const g = el('g', { color: DARK });
  if (title) el('title', null, g).textContent = title;
  const r = el('rect', {
    x: 0, y: 0, width: w, height: h, rx: small ? 7 : 10,
    fill: 'url(#gradOff)', 'fill-opacity': 0.88, stroke: 'var(--off-edge)', 'stroke-width': 'var(--off-edge-w)',
  }, g);
  let ic = null, lab = null;
  // with the name below (option "show button names"), the icon shrinks and moves up
  const place = () => {
    const s = small ? 24 : 50;
    if (ic) ic.setAttribute('transform', lab ? `translate(${(w - s * 0.7) / 2} 1) scale(0.7)` : `translate(${(w - s) / 2} ${(h - s) / 2})`);
  };
  const api = {
    g, w, h, active: false, enabled: true,
    setIcon(name) {
      if (ic) ic.remove();
      ic = icon(name, { width: small ? 2 : 3 });
      g.appendChild(ic);
      place();
    },
    // short name below the icon ('' removes it)
    setLabel(text) {
      if (lab) { lab.remove(); lab = null; }
      if (text && !small) {
        lab = el('text', { x: w / 2, y: h - 5, 'text-anchor': 'middle', 'font-size': 9.5, fill: 'currentColor', 'pointer-events': 'none', 'font-family': 'Helvetica, Arial, sans-serif' }, g);
        lab.textContent = text;
        if (text.length > 9) setAttrs(lab, { textLength: w - 5, lengthAdjust: 'spacingAndGlyphs' });
      }
      place();
    },
    // greyed out: nothing to act on now (it still answers a tap, see editor/button-state.js)
    setEnabled(on) {
      if (api.enabled === !!on) return;
      api.enabled = !!on;
      g.setAttribute('opacity', on ? 1 : 0.35);
      g.toggleAttribute('data-off', !on);
    },
    setActive(on) {
      api.active = !!on;
      setAttrs(r, { fill: on ? 'url(#gradOn)' : 'url(#gradOff)', stroke: on ? 'var(--on-edge)' : 'var(--off-edge)', 'stroke-width': on ? 3 : 'var(--off-edge-w)', 'fill-opacity': on ? 1 : 0.88 });
      g.setAttribute('color', on ? 'var(--ink-on)' : DARK);
    },
  };
  api.setIcon(iconName);
  let out = false;
  const release = () => r.setAttribute('fill-opacity', api.active ? 1 : 0.88);
  ui(g, {
    down() { out = false; r.setAttribute('fill-opacity', 0.6); },
    move(e, dx, dy) {
      // drag the button out of the strip (as in the prototype): drops the figure on the canvas
      if (dragOut && !out && Math.hypot(dx, dy) > 16) { out = true; release(); dragOut(e); }
    },
    up: release,
    cancel: release,
    tap(e) { if (!out && tap) tap(e); },
    // finger resting on the button: "detaches" the button to take it to another palette
    hold: hold && ((e) => { out = true; release(); hold(e); }),
  });
  return api;
}

// slider: value normalized from 0 to 1
export function slider({ w, set }) {
  const g = el('g');
  el('rect', { x: 12, y: 15, width: w - 24, height: 6, rx: 3, fill: 'var(--track)' }, g);
  const fill = el('rect', { x: 12, y: 15, width: 0, height: 6, rx: 3, fill: 'url(#gradSl)' }, g);
  const thumb = el('circle', { cx: 12, cy: 18, r: 11, fill: 'url(#gradSl)', stroke: 'var(--thumb-edge)', 'stroke-width': 2 }, g);
  const hit = el('rect', { x: 0, y: 0, width: w, height: 36, fill: 'transparent' }, g);
  const render = (t) => {
    const x = 12 + clamp(t, 0, 1) * (w - 24);
    thumb.setAttribute('cx', x);
    fill.setAttribute('width', x - 12);
  };
  const at = (e, phase) => {
    const m = g.getScreenCTM();
    if (!m) return; // the bar was rebuilt mid-drag
    const t = clamp(((e.clientX - m.e) / (m.a || 1) - 12) / (w - 24), 0, 1); // (/ m.a: in a zoomed panel or popover)
    render(t);
    set(t, phase);
  };
  ui(hit, { down: (e) => at(e, 'drag'), move: (e) => at(e, 'drag'), up: (e) => at(e, 'end'), cancel: () => set(null, 'cancel') });
  return { g, render };
}

// ------------------------------------------------------------------ tampas

function cap(parent, title) {
  const g = el('g', null, parent);
  el('title', null, g).textContent = title;
  const r = el('rect', { fill: 'url(#gradOff)', stroke: 'var(--cap-edge)', 'stroke-width': 1, rx: 4 }, g);
  const glyph = el('path', {
    fill: 'none', stroke: DARK, 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none',
  }, g);
  return { g, r, glyph };
}

export function animate(ms, step, done) {
  const t0 = performance.now();
  const tick = (now) => {
    const t = clamp((now - t0) / ms, 0, 1);
    step(t * (2 - t)); // slows down at the end
    if (t < 1) requestAnimationFrame(tick); else if (done) done();
  };
  requestAnimationFrame(tick);
}

let clipSeq = 0;

// ---- tabs: a palette (or panel) pushed against the screen edge and held there for a
// moment becomes a tab, a little flap stuck to the edge. Tapping the tab opens and closes the palette like
// a drawer; holding the tab detaches the palette, which floats again and follows the finger.
//   dock = { s: 'l' | 'r' | 't' | 'b' (edge), p: position along the edge, o: drawer open }
const TAB_T = 26; // tab thickness
const DOCK_MS = 700; // time held against the edge to become a tab
const movables = new Set(); // all palettes and panels (so the tabs don't overlap)
let edgeHint = null, hintSeq = 0;

export function validDock(d) {
  if (!d || typeof d !== 'object' || !'lrtb'.includes(d.s) || d.s.length !== 1 || !Number.isFinite(d.p)) return null;
  return { s: d.s, p: d.p, o: !!d.o };
}

function tabPath(s, w, h, r = 7) {
  // the tab is straight on the edge side and rounded on the inner side of the screen
  if (s === 'l') return `M0 0 H${w - r} Q${w} 0 ${w} ${r} V${h - r} Q${w} ${h} ${w - r} ${h} H0 Z`;
  if (s === 'r') return `M${w} 0 H${r} Q0 0 0 ${r} V${h - r} Q0 ${h} ${r} ${h} H${w} Z`;
  if (s === 't') return `M0 0 V${h - r} Q0 ${h} ${r} ${h} H${w - r} Q${w} ${h} ${w} ${h - r} V0 Z`;
  return `M0 ${h} V${r} Q0 0 ${r} 0 H${w - r} Q${w} 0 ${w} ${r} V${h} Z`;
}

class Movable {
  constructor(parent, { x, y, horizontal = false, open = true }) {
    this.x = x;
    this.y = y;
    this.horizontal = !!horizontal;
    this.open = !!open;
    this.t = this.open ? 1 : 0; // open fraction (collapse animation)
    this.g = el('g', null, parent);
    raiseTabs(parent); // the tabs stay in front of the palettes being created
    this.dock = null; // tab (see above)
    this.k = 0; // how open the tab's drawer is (animation)
    this.tab = null;
    movables.add(this);
  }
  save() { this.persist(); }
  place() {
    if (this.dock) this.placeDock();
    this.g.setAttribute('transform', `translate(${Math.round(this.x)} ${Math.round(this.y)})`);
  }
  // never lets the cover leave the screen
  clampToView() {
    if (this.dock) { this.place(); return; }
    const [w, h] = this.capSize();
    this.x = clamp(this.x, 0, Math.max(0, window.innerWidth - w));
    this.y = clamp(this.y, 0, Math.max(0, window.innerHeight - h));
    this.place();
  }
  // The window changed size: it comes back into view (a palette with all its buttons, when it fits), and
  // what had to slide in goes back to its own place once the window grows again (rotating a tablet,
  // leaving full screen); before, it stayed piled up where the small window had pushed it.
  fitToView() {
    if (this.dock) return this.clampToView();
    const p = this.pushed;
    if (p && p.cx === this.x && p.cy === this.y) { this.x = p.x; this.y = p.y; } // nobody moved it since
    const x0 = this.x, y0 = this.y, [w, h] = this.fitSize();
    this.x = clamp(this.x, 0, Math.max(0, window.innerWidth - w));
    this.y = clamp(this.y, 0, Math.max(0, window.innerHeight - h));
    this.pushed = this.x !== x0 || this.y !== y0 ? { x: x0, y: y0, cx: this.x, cy: this.y } : null;
    this.place();
  }
  fitSize() { return this.capSize(); }
  front() {
    const p = this.g.parentNode;
    if (!p) return;
    p.appendChild(this.g);
    raiseTabs(p, this);
  }
  dragHandler(tap, hold) {
    let x0 = 0, y0 = 0;
    return {
      down: () => { x0 = this.x; y0 = this.y; this.front(); },
      move: (e, dx, dy, moved) => {
        if (!moved || this.docking) return;
        if (this.dock) { this.undock(); this.calm = { x: e.clientX, y: e.clientY }; } // pulled the palette out of the drawer: floats again
        this.dragTo(e, x0 + dx, y0 + dy);
      },
      up: (e, moved) => {
        const docked = this.docking;
        this.endDrag();
        if (moved || docked) { this.save(); this.onMoved?.(); }
      },
      cancel: () => this.endDrag(),
      tap,
      hold,
    };
  }
  // moves the palette to (x, y) and, if it is being pushed against an edge, starts counting
  // the time to become a tab
  dragTo(e, x, y) {
    this.x = x;
    this.y = y;
    this.clampToView();
    const [w, h] = this.capSize(), W = window.innerWidth, H = window.innerHeight;
    // the top edge also arms when the cover just touches it, or the pointer is at the very top: in a maximized
    // (full screen) window on macOS the menu bar and the browser bar slide over the page there, and the pointer
    // can't go past the edge (Daniel, 2026-12-02: palettes would not become top tabs)
    const over = { l: -x, r: x + w - W, t: Math.max(-y, y <= 2 || e.clientY <= 4 ? 3 : -1), b: y + h - H };
    let side = null;
    for (const s in over) if (over[s] > 2 && (!side || over[s] > over[side])) side = s;
    // just left a tab: only arms again after the finger moves away a little
    if (this.calm) {
      if (Math.hypot(e.clientX - this.calm.x, e.clientY - this.calm.y) < 40) side = null;
      else this.calm = null;
    }
    if (!side) return this.armDock(null);
    const a = this.arm;
    if (a && a.side === side && Math.hypot(e.clientX - a.cx, e.clientY - a.cy) < 14) return;
    this.armDock(side, e);
  }
  armDock(side, e) {
    if (this.arm) clearTimeout(this.arm.timer);
    this.arm = null;
    hideEdgeHint();
    if (!side) return;
    this.arm = {
      side, cx: e.clientX, cy: e.clientY,
      timer: setTimeout(() => {
        this.arm = null;
        hideEdgeHint();
        this.docking = true; // the rest of the gesture doesn't move anything else
        this.dockTo(side);
      }, DOCK_MS),
    };
    showEdgeHint(this, side);
  }
  endDrag() {
    this.armDock(null);
    this.docking = false;
    this.calm = null;
  }
  fullSize() { return this.capSize(); }
  dockTo(side) {
    const along = side === 'l' || side === 'r' ? this.y : this.x;
    this.dock = { s: side, p: along, o: false };
    this.k = 0;
    this.fitTab();
    this.sync();
    this.place();
    this.save();
    // pulse: the tab was just born
    const g = this.tab.g;
    animate(400, (k) => g.setAttribute('opacity', 0.35 + 0.65 * k));
  }
  // tab on the same edge as another: slides so they don't sit on top of each other
  fitTab() {
    const d = this.dock, L = this.tabLen();
    const max = (d.s === 'l' || d.s === 'r' ? window.innerHeight : window.innerWidth) - L;
    const others = [...movables].filter((m) => m !== this && m.dock && m.dock.s === d.s && m.shown !== false)
      .map((m) => [m.dock.p, m.dock.p + m.tabLen()]).sort((a, b) => a[0] - b[0]);
    let p = clamp(d.p, 0, Math.max(0, max));
    for (let i = 0; i < 30; i++) {
      const hit = others.find(([a, b]) => p < b + 4 && p + L > a - 4);
      if (!hit) break;
      p = hit[1] + 4;
      if (p > max) { p = clamp(d.p, 0, Math.max(0, max)); break; } // didn't fit: accept touching
    }
    d.p = p;
  }
  undock(quiet = false) {
    if (!this.dock) return;
    this.dock = null;
    this.slide = null;
    this.k = 0;
    this.open = true; // the palette comes out of the tab open
    this.t = 1;
    this.sync();
    this.layout();
    if (!quiet) this.save();
  }
  // shows the palette, the tab, or both (open drawer)
  sync() {
    const vis = this.shown !== false;
    this.g.style.display = vis && (!this.dock || this.k > 0.01 || this.dock.o) ? '' : 'none';
    if (this.dock) this.makeTab();
    if (this.tab) this.tab.g.style.display = vis && this.dock ? '' : 'none';
  }
  setDrawer(on) {
    const d = this.dock;
    if (!d) return;
    d.o = !!on;
    this.save();
    if (on) { this.t = 1; this.front(); this.onDrawer?.(); }
    this.sync();
    this.layout();
    const from = this.k, to = on ? 1 : 0, seq = (this.drawerSeq = (this.drawerSeq || 0) + 1);
    animate(180, (k) => {
      if (seq !== this.drawerSeq || !this.dock) return;
      this.k = from + (to - from) * k;
      this.place();
    }, () => { if (seq === this.drawerSeq) this.sync(); });
  }
  makeTab() {
    if (this.tab) return;
    const g = el('g', { color: DARK, 'data-tab': '' }, this.g.parentNode);
    el('title', null, g).textContent = 'Tab: tap to open or close; hold to turn it back into a floating palette';
    const shape = el('path', { fill: 'url(#gradOff)', 'fill-opacity': 0.95, stroke: 'var(--cap-edge)', 'stroke-width': 1 }, g);
    const face = el('g', { 'pointer-events': 'none' }, g);
    this.tab = { g, shape, face, key: null };
    let sx = 0, sy = 0, base = null;
    ui(g, {
      down: (e) => { sx = e.clientX; sy = e.clientY; base = null; shape.setAttribute('fill-opacity', 0.6); },
      tap: () => this.setDrawer(!this.dock?.o),
      // held: the palette detaches and follows the finger
      hold: (e) => {
        shape.setAttribute('fill-opacity', 0.95);
        this.undock();
        this.front();
        const [w, h] = this.capSize();
        base = { x: sx - w / 2, y: sy - h / 2 };
        this.calm = { x: e.clientX, y: e.clientY };
        this.dragTo(e, base.x + e.clientX - sx, base.y + e.clientY - sy);
        return 'drag';
      },
      move: (e, dx, dy) => { if (base && !this.docking) this.dragTo(e, base.x + dx, base.y + dy); },
      up: () => {
        shape.setAttribute('fill-opacity', 0.95);
        if (!base) return;
        base = null;
        this.endDrag();
        this.save();
        this.onMoved?.();
      },
      cancel: () => { shape.setAttribute('fill-opacity', 0.95); base = null; this.endDrag(); },
    });
  }
  // what shows on the tab: the name (panel title or name given to the palette) or the first button's icon
  tabFace(face, w, h, s) { this.tabText(face, w, h, s, this.label()); }
  label() { return ''; }
  tabKey() { return this.label(); }
  tabLen() { const t = this.label(); return t ? Math.max(56, Math.round(t.length * 7 + 24)) : 56; }
  tabText(face, w, h, s, text) {
    const rot = s === 'l' ? -90 : s === 'r' ? 90 : 0;
    el('text', {
      'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 11.5, 'font-weight': 'bold',
      'font-family': 'Helvetica, Arial, sans-serif', fill: 'currentColor',
      transform: `translate(${w / 2} ${h / 2}) rotate(${rot})`,
    }, face).textContent = text;
  }
  placeDock() {
    const d = this.dock, W = window.innerWidth, H = window.innerHeight;
    this.makeTab();
    // open drawer: the tab shrinks and shows only the close arrow (the name doesn't need to show)
    const [fw, fh] = this.fullSize(), L = d.o ? 36 : this.tabLen(), k = this.k;
    const side = d.s === 'l' || d.s === 'r';
    d.p = clamp(d.p, 0, Math.max(0, (side ? H : W) - L));
    // the drawer may open slightly shifted along the edge (this.slide, so it doesn't cover what
    // is selected); the tab follows the drawer while it opens
    const q = this.slide ?? d.p;
    let tx, ty;
    if (side) {
      this.y = clamp(q, 0, Math.max(0, H - fh));
      this.x = d.s === 'l' ? -fw + k * fw : W - k * fw;
      tx = d.s === 'l' ? k * fw : W - TAB_T - k * fw;
      ty = clamp(d.p + (this.y - clamp(d.p, 0, Math.max(0, H - fh))) * k, 0, Math.max(0, H - L));
    } else {
      this.x = clamp(q, 0, Math.max(0, W - fw));
      this.y = d.s === 't' ? -fh + k * fh : H - k * fh;
      ty = d.s === 't' ? k * fh : H - TAB_T - k * fh;
      tx = clamp(d.p + (this.x - clamp(d.p, 0, Math.max(0, W - fw))) * k, 0, Math.max(0, W - L));
    }
    const t = this.tab, tw = side ? TAB_T : L, th = side ? L : TAB_T;
    const key = d.s + '|' + L + '|' + (d.o ? '<' : this.tabKey());
    if (t.key !== key) {
      t.key = key;
      t.shape.setAttribute('d', tabPath(d.s, tw, th));
      t.face.textContent = '';
      if (!d.o) this.tabFace(t.face, tw, th, d.s);
      else {
        // arrow pointing to the edge: tapping closes the drawer
        const cx = tw / 2, cy = th / 2;
        const v = { l: [4, 0], r: [-4, 0], t: [0, 4], b: [0, -4] }[d.s];
        const pts = v[0] ? `M${cx + v[0]} ${cy - 7} L${cx - v[0]} ${cy} L${cx + v[0]} ${cy + 7}` : `M${cx - 7} ${cy + v[1]} L${cx} ${cy - v[1]} L${cx + 7} ${cy + v[1]}`;
        el('path', { d: pts, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, t.face);
      }
    }
    t.g.setAttribute('transform', `translate(${Math.round(tx)} ${Math.round(ty)})`);
  }
  toggle() {
    this.open = !this.open;
    this.save();
    const from = this.t, to = this.open ? 1 : 0;
    animate(160, (k) => { this.t = from + (to - from) * k; this.layout(); });
  }
}

// the window changed size (maximize, restore, rotate the tablet) or the drawing just opened:
// the tabs on each edge spread out so none sits on another (a tab covered by
// another doesn't get the tap and looks stuck)
export function spreadTabs() {
  const W = window.innerWidth, H = window.innerHeight;
  for (const s of 'lrtb') {
    const list = [...movables].filter((m) => m.dock && m.dock.s === s && m.shown !== false).sort((a, b) => a.dock.p - b.dock.p);
    if (!list.length) continue;
    const lim = s === 'l' || s === 'r' ? H : W, len = list.map((m) => m.tabLen());
    let cur = 0;
    list.forEach((m, i) => { m.dock.p = Math.max(m.dock.p, cur); cur = m.dock.p + len[i] + 4; });
    let end = lim;
    for (let i = list.length - 1; i >= 0; i--) { list[i].dock.p = Math.max(0, Math.min(list[i].dock.p, end - len[i])); end = list[i].dock.p - 4; }
    for (const m of list) m.place();
  }
}

// tabs always stay in front of the loose palettes: they are thin, stuck to the edge, and a tab
// covered by a palette (Modify, at the top) doesn't get the tap and looks stuck.
// first: the tab just tapped goes on top of the others
function raiseTabs(parent, first = null) {
  for (const m of movables) if (m.tab && m !== first && m.tab.g.parentNode === parent) parent.appendChild(m.tab.g);
  if (first?.tab) parent.appendChild(first.tab.g);
}

function showEdgeHint(m, side) {
  const parent = m.g.parentNode;
  if (!parent) return;
  if (!edgeHint) edgeHint = el('rect', { fill: 'var(--accent)', rx: 3, 'pointer-events': 'none' });
  parent.appendChild(edgeHint);
  const W = window.innerWidth, H = window.innerHeight, [fw, fh] = m.fullSize();
  const along = side === 'l' || side === 'r';
  const a = along ? clamp(m.y, 0, H) : clamp(m.x, 0, W);
  const len = Math.max(40, Math.min(along ? fh : fw, (along ? H : W) - a));
  const seq = ++hintSeq;
  edgeHint.style.display = '';
  animate(DOCK_MS, (k) => {
    if (seq !== hintSeq) return;
    const th = 3 + 7 * k; // thickens as time runs
    setAttrs(edgeHint, {
      opacity: 0.25 + 0.65 * k,
      x: side === 'l' ? 0 : side === 'r' ? W - th : a, y: side === 't' ? 0 : side === 'b' ? H - th : a,
      width: along ? th : len, height: along ? len : th,
    });
  });
}

function hideEdgeHint() {
  hintSeq++;
  if (edgeHint) edgeHint.style.display = 'none';
}

// Button palette: a vertical or horizontal strip, with a cover at both ends.
// Buttons can come in and go out (insert/remove), so any button can live in any palette.
export class Strip extends Movable {
  constructor(parent, { id, x, y, horizontal, open, dock, name, cols, onChange, onHold }) {
    super(parent, { x, y, horizontal, open });
    this.id = id;
    this.cols = clamp(Math.round(cols) || 1, 1, 8); // buttons side by side (changes by holding and dragging the end cover)
    this.name = typeof name === 'string' ? name.slice(0, 40) : ''; // tab name (optional)
    this.onChange = onChange;
    this.buttons = [];
    this.gap = null; // position of the open space while a button is dragged over it
    this.g.setAttribute('data-strip', id);
    this.back = ui(el('rect', { fill: 'transparent' }, this.g), {}); // the gaps between buttons don't let the tap leak to the drawing
    this.clipId = 'clip-pal-' + ++clipSeq;
    this.clipRect = el('rect', null, el('clipPath', { id: this.clipId }, this.g));
    this.body = el('g', { 'clip-path': `url(#${this.clipId})` }, this.g);
    this.slot = el('rect', {
      width: 50, height: 50, rx: 10, fill: 'rgba(128,128,128,0.18)', stroke: 'var(--accent)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'pointer-events': 'none',
    }, this.body);
    const more = '; hold to create or delete palettes; push against a screen edge and wait to make it a tab';
    this.a = cap(this.g, 'Palette: drag to move, tap to collapse' + more);
    this.b = cap(this.g, 'Palette: drag to move, tap to flip; hold and drag to make it longer or shorter' + more);
    this.a.g.setAttribute('data-cap', 'a');
    this.b.g.setAttribute('data-cap', 'b');
    const hold = onHold && ((e) => onHold(this, e));
    ui(this.a.g, this.dragHandler(() => (this.dock ? this.setDrawer(false) : this.toggle()), hold));
    ui(this.b.g, this.resizeHandler(this.dragHandler(() => this.flip(), hold), hold));
    // label with the name, between the two covers, when the palette is collapsed (tap opens)
    this.tag = el('g', { visibility: 'hidden' }, this.g);
    el('title', null, this.tag).textContent = 'Palette: tap to open, drag to move';
    this.tagR = el('rect', { rx: 4, fill: 'var(--panel)', stroke: 'var(--cap-edge)', 'stroke-width': 1 }, this.tag);
    this.tagT = el('text', {
      'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 11, 'font-weight': 'bold',
      'font-family': 'Helvetica, Arial, sans-serif', fill: 'var(--panel-text)', 'pointer-events': 'none', // light/dark letters depending on the panel background
    }, this.tag);
    ui(this.tag, this.dragHandler(() => this.toggle(), hold));
    this.dock = validDock(dock);
    if (this.dock) { this.k = this.dock.o ? 1 : 0; this.t = 1; this.sync(); }
  }
  persist() { this.onChange?.(); }
  // End cover: hold and drag changes the palette's length, and the buttons rearrange into more
  // or fewer columns (rows, when horizontal). Hold and release without dragging opens the menu.
  resizeHandler(h, hold) {
    let rs = null;
    const { move, up, cancel } = h;
    const stop = () => { rs = null; this.b.r.setAttribute('fill', 'url(#gradOff)'); };
    h.hold = (e) => {
      if (this.dock || this.buttons.length < 2) return hold?.(e);
      rs = { x: e.clientX, y: e.clientY, changed: false };
      this.t = 1;
      this.open = true;
      this.b.r.setAttribute('fill', 'var(--accent)'); // the cover lights up: now dragging changes the size
      return 'drag';
    };
    h.move = (e, dx, dy, moved) => {
      if (!rs) return move(e, dx, dy, moved);
      if (Math.hypot(e.clientX - rs.x, e.clientY - rs.y) > 6) rs.changed = true;
      const n = this.buttons.length;
      const along = this.horizontal ? e.clientX - this.x : e.clientY - this.y;
      const rows = clamp(Math.round((along - 42) / 55), 1, n); // the end cover follows the pointer
      const per = clamp(Math.ceil(n / rows), 1, 8);
      if (per !== this.cols) { this.cols = per; this.layout(); }
    };
    h.up = (e, moved) => {
      if (!rs) return up(e, moved);
      const changed = rs.changed;
      stop();
      if (changed) { this.save(); this.onMoved?.(); } else hold?.(e); // didn't drag: the usual menu
    };
    h.cancel = () => { if (rs) { stop(); this.save(); } else cancel?.(); };
    return h;
  }
  fullSize() { return [+this.back.getAttribute('width') || this.span || 50, +this.back.getAttribute('height') || 50]; }
  fitSize() { return this.fullSize(); } // (a palette fits whole: the buttons at its end don't stay off screen)
  label() { return this.name; }
  tabKey() { return this.name || '#' + (this.buttons[0]?.name || ''); }
  // changes the name shown on the tab ('' goes back to the icon)
  setName(name) {
    this.name = String(name || '').trim().slice(0, 40);
    this.save();
    this.layout();
    if (this.dock) { this.fitTab(); this.place(); }
  }
  tabFace(face, w, h, s) {
    if (this.name) return this.tabText(face, w, h, s, this.name);
    // the first button's drawing: the icon, or the sample of a style button (which has no icon)
    const ic = [...(this.buttons[0]?.g.querySelectorAll(':scope > g') || [])].find((n) => n.childNodes.length);
    if (ic) {
      const c = ic.cloneNode(true);
      c.setAttribute('transform', `translate(${w / 2 - 11} ${h / 2 - 11}) scale(0.44)`);
      face.appendChild(c);
    } else {
      el('path', { d: `M${w / 2 - 6} ${h / 2 - 4} h12 M${w / 2 - 6} ${h / 2} h12 M${w / 2 - 6} ${h / 2 + 4} h12`, stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }, face);
    }
  }
  insert(btn, index = this.buttons.length) {
    this.buttons.splice(clamp(index, 0, this.buttons.length), 0, btn);
    this.body.appendChild(btn.g);
    btn.strip = this;
    this.gap = null;
    this.layout();
  }
  // removes the button from the palette (the caller decides where the element goes); returns the position it had
  remove(btn) {
    const i = this.buttons.indexOf(btn);
    if (i >= 0) this.buttons.splice(i, 1);
    btn.strip = null;
    this.layout();
    return i;
  }
  setGap(i) {
    if (this.gap === i) return;
    this.gap = i;
    this.layout();
  }
  // is the pointer over (or very near) this palette?
  near(cx, cy, margin = 18) {
    if (this.g.style.display === 'none') return false; // tucked into a closed tab
    const r = this.back.getBoundingClientRect();
    return cx >= r.left - margin && cx <= r.right + margin && cy >= r.top - margin && cy <= r.bottom + margin;
  }
  // at what position a button dropped at this point would go in
  indexAt(cx, cy) {
    if (this.t < 0.5) return this.buttons.length; // collapsed: goes in at the end
    const along = (this.horizontal ? cx - this.x : cy - this.y) - 30;
    const across = this.horizontal ? cy - this.y : cx - this.x;
    const row = Math.max(0, Math.floor(along / 55)), col = clamp(Math.floor(across / 55), 0, this.per - 1);
    return clamp(row * this.per + col, 0, this.buttons.length);
  }
  destroy() { this.g.remove(); this.tab?.g.remove(); movables.delete(this); hideEdgeHint(); }
  flip() { this.horizontal = !this.horizontal; this.save(); this.layout(); this.clampToView(); }
  capSize() { return this.horizontal ? [25, this.span] : [this.span, 25]; }
  layout() {
    const slots = this.buttons.slice();
    if (this.gap !== null) slots.splice(Math.min(this.gap, slots.length), 0, null);
    const empty = slots.length === 0;
    const n = Math.max(slots.length, 1); // an empty palette shows a dashed spot: "drop a button here"
    const avail = (this.horizontal ? window.innerWidth : window.innerHeight) - 16;
    let per = Math.min(this.cols, n); // how many buttons side by side; folds the strip if it doesn't fit on screen
    while (per < 4 && 55 + 55 * Math.ceil(n / per) > avail) per++;
    this.per = per;
    const rows = Math.ceil(n / per);
    const span = (this.span = 55 * per - 5);
    const len = 55 * rows; // length of the middle part
    // collapsed and with a name: the name shows between the covers
    const lab = this.name && !this.dock ? (this.horizontal ? Math.round(this.name.length * 6.8 + 18) : 22) : 0;
    const end = 25 + this.t * (len + 5) + (1 - this.t) * lab; // where the end cover starts
    const H = this.horizontal;
    const at = (i) => {
      const along = 30 + 55 * Math.floor(i / per), across = 55 * (i % per);
      return H ? `translate(${along} ${across})` : `translate(${across} ${along})`;
    };
    let hole = empty ? 0 : -1;
    slots.forEach((b, i) => { if (b) b.g.setAttribute('transform', at(i)); else hole = i; });
    setAttrs(this.slot, { transform: at(Math.max(hole, 0)), visibility: hole >= 0 ? 'visible' : 'hidden' });
    setAttrs(this.clipRect, H ? { x: 25, y: -4, width: Math.max(0, end - 25), height: span + 8 } : { x: -4, y: 25, width: span + 8, height: Math.max(0, end - 25) });
    this.body.setAttribute('visibility', this.t > 0.02 ? 'visible' : 'hidden');
    if (lab && this.t < 0.5) {
      const tl = Math.max(0, end - 25);
      setAttrs(this.tagR, H ? { x: 25, y: 0, width: tl, height: span } : { x: 0, y: 25, width: span, height: tl });
      this.tagT.textContent = this.name;
      const room = (H ? tl : span) - 8, wide = this.name.length * 6.8 > room;
      setAttrs(this.tagT, { x: H ? 25 + tl / 2 : span / 2, y: H ? span / 2 : 25 + tl / 2, textLength: wide ? room : null, lengthAdjust: wide ? 'spacingAndGlyphs' : null });
      this.tag.setAttribute('visibility', 'visible');
    } else this.tag.setAttribute('visibility', 'hidden');
    setAttrs(this.back, H ? { x: 0, y: 0, width: end + 25, height: span } : { x: 0, y: 0, width: span, height: end + 25 });
    setAttrs(this.a.r, H ? { x: 0, y: 0, width: 25, height: span } : { x: 0, y: 0, width: span, height: 25 });
    setAttrs(this.b.r, H ? { x: end, y: 0, width: 25, height: span } : { x: 0, y: end, width: span, height: 25 });
    const mid = span / 2, open = this.t > 0.5;
    // cover A: arrow showing collapse/open; cover B: two arrows (flip the strip)
    const chev = H
      ? (open ? `M${15} ${mid - 6} L${9} ${mid} L${15} ${mid + 6}` : `M${10} ${mid - 6} L${16} ${mid} L${10} ${mid + 6}`)
      : (open ? `M${mid - 6} 15 L${mid} 9 L${mid + 6} 15` : `M${mid - 6} 10 L${mid} 16 L${mid + 6} 10`);
    this.a.glyph.setAttribute('d', chev);
    const cx = H ? end + 12.5 : mid, cy = H ? mid : end + 12.5;
    this.b.glyph.setAttribute('d',
      `M${cx - 7} ${cy + 5} H${cx + 5} V${cy - 7} M${cx - 3} ${cy + 1} L${cx - 7} ${cy + 5} L${cx - 3} ${cy + 9} M${cx + 1} ${cy - 3} L${cx + 5} ${cy - 7} L${cx + 9} ${cy - 3}`);
    this.place();
  }
}

// Panel (stroke, layers): cover with a title on top and a body of free content.
const Z_MIN = 0.75, Z_MAX = 2; // how far a zoomable panel shrinks or grows
const r2 = (v) => Math.round(v * 100) / 100;
export class Panel extends Movable {
  constructor(parent, { id, x, y, width, title, build, open, zoomable, cards }) {
    const saved = store.get('pal.' + id, null) || {};
    super(parent, { x: saved.x ?? x, y: saved.y ?? y, open: saved.o ?? open ?? true });
    this.id = id;
    this.title = title;
    this.home = { x, y, open: open ?? true }; // default position (for "restore")
    this.g.setAttribute('data-panel', id);
    // a zoomable panel (Styles): dragging its bottom right corner makes everything in it bigger or smaller;
    // the body is built at baseW and drawn scaled by z (width is the size on screen)
    this.baseW = width;
    this.z = zoomable ? clamp(+saved.z || 1, Z_MIN, Z_MAX) : 1;
    this.rawH = 0;
    width = r2(width * this.z);
    this.width = width;
    this.g.setAttribute('data-zoom', this.z);
    this.build = build;
    this.clipId = 'clip-pal-' + ++clipSeq;
    this.clipRect = el('rect', { x: -2, y: 25, width: width + 4, height: 0 }, el('clipPath', { id: this.clipId }, this.g));
    this.wrap = el('g', { 'clip-path': `url(#${this.clipId})` }, this.g);
    // (a panel of cards, like Styles: the cards are drawn by the body, the background is see-through but still catches taps)
    this.bg = el('rect', cards ? { x: 0, y: 30, width, fill: 'transparent' } : { x: 0, y: 30, width, rx: 8, fill: 'var(--panel)', stroke: 'var(--panel-edge)', 'stroke-width': 1 }, this.wrap);
    // the panel background swallows the tap (doesn't draw underneath); on a panel taller than the
    // window, dragging the background (a finger between the buttons) scrolls it
    let s0 = 0;
    ui(this.bg, { down: () => { s0 = this.scroll; }, move: (e, dx, dy, moved) => { if (moved) this.scrollTo(s0 - dy); } });
    this.body = el('g', { transform: 'translate(0 30)' }, this.wrap);
    this.scroll = 0; // how far the body is scrolled up (only when the panel doesn't fit down to the window's bottom)
    this.viewH = 0; // the height shown of the body
    this.bar = el('rect', { x: width - 6, width: 4, rx: 2, fill: 'var(--panel-text)', opacity: 0.4, 'pointer-events': 'none', visibility: 'hidden' }, this.wrap);
    // wheel or two fingers on the trackpad over a panel that doesn't fit: scrolls it (not the drawing)
    this.g.addEventListener('wheel', (e) => {
      if (this.viewH >= this.height || this.t < 0.5) return;
      e.preventDefault();
      e.stopPropagation();
      this.scrollTo(this.scroll + e.deltaY * (e.deltaMode === 1 ? 16 : 1));
    }, { passive: false });
    if (zoomable) this.makeGrip();
    this.a = cap(this.g, `${title}: drag to move, tap to collapse`);
    setAttrs(this.a.r, { x: 0, y: 0, width, height: 25 });
    this.titleText = el('text', {
      x: 10, y: 17, 'font-size': 12, 'font-weight': 'bold', 'font-family': 'Helvetica, Arial, sans-serif', fill: DARK, 'pointer-events': 'none',
    }, this.a.g);
    this.fitTitle();
    ui(this.a.g, this.dragHandler(() => (this.dock ? this.setDrawer(false) : this.toggle())));
    this.height = 0;
    this.shown = true;
    this.dock = validDock(saved.d);
    if (this.dock) { this.k = this.dock.o ? 1 : 0; this.t = 1; this.sync(); }
  }
  capSize() { return [this.width, 25]; }
  // the grip at the bottom right corner (the usual place): drag it to zoom the panel; the top left
  // corner stays, the grip follows the pointer (on release, a panel past the window's edge comes back in)
  makeGrip() {
    this.grips = [1].map((side) => { // (side -1 would be a grip at the bottom left)
      const g = el('g', { 'data-grip': 'right' }, this.wrap);
      el('title', null, g).textContent = 'Drag to make the panel and its buttons bigger or smaller';
      el('rect', { x: -22, y: -22, width: 26, height: 26, fill: 'transparent' }, g);
      el('path', { d: 'M-14 -3 L-3 -14 M-9 -3 L-3 -9', stroke: 'var(--panel-text)', 'stroke-width': 1.8, 'stroke-linecap': 'round', opacity: 0.75, fill: 'none', 'pointer-events': 'none' }, g);
      let z0 = 1, cw = 1, ch = 1;
      ui(g, {
        down: () => {
          this.zooming = true;
          this.front();
          z0 = this.z; cw = this.width; ch = this.viewH || 1;
        },
        move: (e, dx, dy, moved) => {
          if (!moved) return;
          dx *= side;
          this.setZoom(z0 * (1 + (dx * cw + dy * ch) / (cw * cw + ch * ch)));
        },
        up: () => { this.zooming = false; this.persist(); this.clampToView(); },
        cancel: () => { this.zooming = false; this.persist(); },
      });
      return g;
    });
  }
  setZoom(z) {
    z = Math.round(clamp(z, Z_MIN, Z_MAX) * 100) / 100;
    if (z === this.z) return;
    this.z = z;
    this.g.setAttribute('data-zoom', z);
    this.applyWidth(r2(this.baseW * z));
    this.height = this.rawH * z;
    this.layout();
  }
  fullSize() { return [this.width, (this.viewH || this.height) + 32]; }
  scrollTo(v) {
    const s = clamp(v, 0, Math.max(0, this.height - this.viewH));
    if (s === this.scroll) return;
    this.scroll = s;
    this.fitBody();
  }
  // A panel taller than the room down to the window's bottom (Styles with a pattern chosen, on a laptop):
  // the body shows what fits and scrolls; a thin bar on the right shows where it is. The bottom
  // 50 px stay free for the zoom and the room chips.
  fitBody() {
    const room = Math.max(80, window.innerHeight - 50 - Math.max(0, this.y) - 30);
    this.viewH = Math.min(this.height, room);
    const over = this.height - this.viewH;
    this.scroll = clamp(this.scroll, 0, Math.max(0, over));
    this.bg.setAttribute('height', this.viewH);
    this.body.setAttribute('transform', `translate(0 ${r2(30 - this.scroll)})` + (this.z !== 1 ? ` scale(${this.z})` : ''));
    if (this.grips) {
      this.grips[0].setAttribute('transform', `translate(${this.width} ${30 + this.viewH})`);
    }
    // scrolled: the clip starts at the body's top edge, so nothing shows above the panel background
    if (over > 0.5) setAttrs(this.clipRect, { y: 30, height: this.t * (this.viewH + 2) });
    else setAttrs(this.clipRect, { y: 25, height: this.t * (this.viewH + 7) });
    if (over > 0.5) setAttrs(this.bar, { visibility: 'visible', y: 32 + (this.scroll / this.height) * (this.viewH - 4), height: Math.max(20, ((this.viewH - 4) * this.viewH) / this.height) });
    else this.bar.setAttribute('visibility', 'hidden');
  }
  place() {
    super.place();
    if (this.bar) this.fitBody(); // the room below depends on where the panel is
  }
  // new title (Styles palette: the name comes from the sections it has); the tab follows
  setTitle(t) {
    if (t === this.title) return;
    this.title = t;
    this.fitTitle();
    this.a.g.querySelector('title').textContent = `${t}: drag to move, tap to collapse`;
    if (this.tab) this.tab.key = null;
    this.place();
  }
  destroy() { this.g.remove(); this.tab?.g.remove(); movables.delete(this); hideEdgeHint(); }
  // the title on the cover: shortened with "…" if it doesn't fit next to the arrow
  fitTitle() {
    const t = this.titleText, max = this.width - 34;
    t.textContent = this.title;
    t.setAttribute('font-size', 12);
    if (t.getComputedTextLength?.() > max) t.setAttribute('font-size', 9.5); // first, a smaller font
    for (let n = this.title.length; n > 4 && t.getComputedTextLength?.() > max; n--) t.textContent = this.title.slice(0, n - 1).trimEnd() + '…';
  }
  label() { return this.title; }
  // changes the width (a panel that resizes, like Result)
  setWidth(w) {
    this.baseW = w;
    this.applyWidth(r2(w * this.z));
    this.refresh();
  }
  applyWidth(w) {
    this.width = w;
    this.clipRect.setAttribute('width', w + 4);
    this.bg.setAttribute('width', w);
    this.a.r.setAttribute('width', w);
    this.bar.setAttribute('x', w - 6);
    this.fitTitle();
  }
  // context panel: hides when it has nothing to show (the position stays saved)
  setShown(on) {
    if (this.shown === on) return false;
    this.shown = on;
    if (on && this.dock) spreadTabs(); // the tab that reappears doesn't land on another
    this.sync();
    return true;
  }
  persist() { store.set('pal.' + this.id, { x: this.x, y: this.y, o: this.open, d: this.dock || undefined, z: this.z !== 1 ? this.z : undefined }); }
  reset() {
    this.undock(true);
    Object.assign(this, this.home);
    this.t = this.open ? 1 : 0;
    store.set('pal.' + this.id, null);
    this.refresh();
    this.clampToView();
  }
  refresh() {
    this.body.textContent = '';
    this.rawH = this.build(this.body, this.baseW);
    this.height = this.rawH * this.z;
    this.layout();
  }
  layout() {
    this.wrap.setAttribute('visibility', this.t > 0.02 ? 'visible' : 'hidden');
    const x = this.width - 16, open = this.t > 0.5;
    this.a.glyph.setAttribute('d', open ? `M${x - 6} 15 L${x} 9 L${x + 6} 15` : `M${x - 6} 10 L${x} 16 L${x + 6} 10`);
    this.place();
  }
}
