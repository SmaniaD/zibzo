// Sample drawings for the visual export tests. `buildScenes` runs INSIDE the page (the real app is open),
// because formulas need MathJax and the pictures are painted on a canvas: keep it self-contained
// (no imports from this file's scope, only dynamic imports from the app's own URLs).
//
// Each scene is a whole drawing (cleanDoc'ed), small enough for the reference images to stay light.
// Add a scene: add a key here, run `npm run test:visual:update`, look at the new images, commit them.
export async function buildScenes() {
  const { cleanDoc } = await import('/shared.js');
  const { presetWarp } = await import('/warp.js');
  const { renderTex } = await import('/tex.js');

  const L = [{ id: 'base', name: 'Level', visible: true, locked: false }];
  // cleanDoc silently drops what it doesn't accept: a scene that lost an object is an error here
  const doc = (extra, objects) => {
    const d = cleanDoc({
      v: 1, layers: L, ...extra,
      objects: Object.fromEntries(objects.map((o, i) => [o.id || 'o' + (i + 1), { id: o.id || 'o' + (i + 1), layer: 'base', z: i + 1, stroke: '#1e1e1e', fill: 'none', sw: 3, ...o }])),
    });
    const lost = objects.map((o, i) => o.id || 'o' + (i + 1)).filter((id) => !d.objects[id]);
    if (lost.length) throw new Error(`scene objects refused by cleanDoc: ${lost.join(', ')}`);
    return d;
  };
  const star = (cx, cy, R, r, n) => {
    const out = [];
    for (let i = 0; i < 2 * n; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / n, d = i % 2 ? r : R, x = cx + d * Math.cos(a), y = cy + d * Math.sin(a);
      out.push(x, y, x, y, x, y);
    }
    return out;
  };
  const pen = (x, y, nib, extra = {}) => {
    const pts = [], pw = [];
    for (let i = 0; i <= 30; i++) { const t = i / 30; pts.push(x + t * 120, y + Math.sin(t * 6.3) * 18); pw.push(Math.round(30 + 70 * Math.sin(t * 3.14))); }
    const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2);
    const bx = Math.min(...xs), by = Math.min(...ys);
    return { type: 'path', x: bx, y: by, w: Math.max(...xs) - bx, h: Math.max(...ys) - by, pts, nib, pw, stroke: '#6741d9', sw: 6, ...extra };
  };
  // pictures painted here without text (system fonts would make them differ between machines)
  const picture = (w, h, jpg, paint) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); paint(g, w, h);
    return { d: c.toDataURL(jpg ? 'image/jpeg' : 'image/png', 0.92), w, h };
  };
  const png = picture(120, 90, false, (g, w, h) => {
    const r = g.createRadialGradient(60, 45, 4, 60, 45, 50); r.addColorStop(0, 'rgba(255,0,0,1)'); r.addColorStop(1, 'rgba(0,0,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h); g.fillStyle = '#0a0'; g.fillRect(8, 8, 26, 26);
  });
  const jpg = picture(160, 110, true, (g, w, h) => {
    const l = g.createLinearGradient(0, 0, w, h); l.addColorStop(0, '#ffcc00'); l.addColorStop(1, '#3366ff'); g.fillStyle = l; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(50, 55, 30, 0, 7); g.fill(); g.fillStyle = '#c92a2a'; g.fillRect(100, 20, 40, 70);
  });
  const tex = async (src, display = true) => {
    const r = await renderTex(src, { display });
    if (!r.mj) throw new Error(`formula ${src}: ${r.error}`);
    return r.mj;
  };
  const f1 = await tex('\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}');
  const f2 = await tex('\\sum_{n=1}^{N} \\alpha_n \\beta^n');
  const inline = await tex('\\pi r^2', false);

  return {
    // fills, gradients, hatchings, opacities, dashes, arrow heads, thick arrows, a rotated group, pen nibs
    shapes: doc({ bg: '#fff9db' }, [
      { type: 'rect', x: 10, y: 10, w: 150, h: 90, rr: 12, stroke: '#c92a2a', sw: 5, fill: '#ffd43b', grad: 'linear', fill2: '#1971c2', gang: 30, hatch: 'diag1', hgap: 12, hw: 3, hcol: '#2b8a3e', so: 0.6, fa: 0.8, pa: 0.5 },
      { type: 'ellipse', x: 180, y: 10, w: 130, h: 90, rot: 15, sw: 3, dash: 'dashdot', dl: 1.6, dg: 0.7, fill: '#ffffff', grad: 'radial', fill2: '#e64980', gpts: [0.3, 0.3, 0.9, 0.5], hatch: 'dots', hgap: 14, hw: 4, hcol: '#5f3dc4' },
      { type: 'bezier', x: 330, y: 10, w: 100, h: 100, closed: true, sides: 5, star: 0.45, nodes: star(380, 60, 50, 22, 5), stroke: '#0b7285', sw: 4, fill: '#99e9f2', hatch: 'checker', hgap: 14, hcol: '#0b7285', pa: 0.35 },
      { type: 'rect', x: 10, y: 120, w: 90, h: 70, stroke: '#343a40', sw: 2, dash: 'longshort', fill: '#f08c00', hatch: 'grid', hgap: 10, hcol: '#7c2d12' },
      { type: 'rect', x: 120, y: 120, w: 70, h: 70, sw: 1.5, hatch: 'zig', hgap: 12, hw: 2, hcol: '#d6336c' },
      { type: 'ellipse', x: 210, y: 120, w: 70, h: 70, stroke: 'none', fill: '#d0ebff', hatch: 'cross', hgap: 9, hw: 1, hcol: '#1864ab', fa: 0.4 },
      { type: 'rect', x: 300, y: 120, w: 60, h: 70, stroke: '#2f9e44', sw: 3, dash: 'dot', hatch: 'horiz', hgap: 8, hcol: '#2f9e44' },
      { type: 'rect', x: 370, y: 120, w: 60, h: 70, stroke: '#2f9e44', sw: 3, dash: 'sparse', dg: 2, fill: '#ebfbee', hatch: 'vert', hgap: 7, hw: 5, hcol: '#2f9e44', so: 0.3 },
      { type: 'line', x1: 20, y1: 220, x2: 180, y2: 250, h2: 'tri', thick: 20, sw: 2, stroke: '#5c940d', fill: '#a9e34b', hatch: 'diag2', hgap: 8, hcol: '#2b8a3e', fa: 0.7 },
      { type: 'line', x1: 200, y1: 250, x2: 320, y2: 210, h1: 'diamond', h2: 'bar', bend: -0.4, sw: 3, hs: 1.8, stroke: '#862e9c', so: 0.5 },
      { type: 'line', x1: 330, y1: 215, x2: 430, y2: 250, h1: 'dot', h2: 'open', bend: 0.3, sw: 2.5, stroke: '#1864ab', dash: 'dash' },
      { type: 'rect', x: 20, y: 270, w: 50, h: 34, rot: 20, sw: 2, fill: '#b2f2bb', group: 'G1', grot: 20 },
      { type: 'ellipse', x: 55, y: 300, w: 45, h: 34, rot: 20, sw: 2, fill: '#ffec99', hatch: 'diag1', hgap: 6, hcol: '#e67700', group: 'G1', grot: 20 },
      pen(120, 280, 'fountain', { nang: 40 }), pen(260, 280, 'brush', { stroke: '#e03131' }), pen(120, 320, 'pencil', { stroke: '#495057', sw: 4 }),
      pen(260, 320, 'hl', { stroke: '#fab005', sw: 16, op: 0.5 }),
    ]),

    // fonts, bold/italic, styled texts (gradient, pattern, outline), alignment + wrap, inline formula, formulas
    texts: doc({ bg: '#ffffff' }, [
      ...['sans', 'serif', 'mono', 'palatino', 'chancery', 'lmodern'].map((font, i) => ({ type: 'text', x: 10 + (i % 3) * 150, y: 10 + Math.floor(i / 3) * 34, size: 20, text: font + ' Ágil', font, bold: i % 2 === 1, italic: i % 4 >= 2, stroke: ['#000000', '#c92a2a', '#1864ab'][i % 3] })),
      { type: 'text', x: 10, y: 85, size: 40, text: 'Gradient', font: 'sans', bold: true, fill: '#f03e3e', grad: 'linear', fill2: '#1c7ed6', stroke: '#000000', ow: 0.03 },
      { type: 'text', x: 230, y: 85, size: 40, text: 'Pattern', font: 'serif', bold: true, fill: '#fff3bf', hatch: 'diag1', hgap: 5, hw: 1.5, hcol: '#e8590c', stroke: '#e8590c', ow: 0.02 },
      { type: 'text', x: 10, y: 145, size: 18, text: 'The area is $\\pi r^2$ and this line wraps inside its box', tm: [{ s: '\\pi r^2', mj: inline }], tw: 200, al: 'c', font: 'serif', stroke: '#000000' },
      { type: 'tex', x: 240, y: 150, size: 22, tex: '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}', mj: f1, stroke: '#1e1e1e' },
      { type: 'tex', x: 240, y: 215, size: 28, rot: 8, tex: '\\sum_{n=1}^{N} \\alpha_n \\beta^n', mj: f2, fill: '#ffd43b', grad: 'linear', fill2: '#e03131', stroke: '#000000', ow: 0.015 },
    ]),

    // two tilings (one with a gradient motif, one with light and shade) used as patterns
    tilings: doc({
      bg: '#ffffff',
      t_t1: { g: 'p4m', a: 120 },
      t_t2: { g: 'p6', a: 140 },
    }, [
      { id: 'm1', type: 'rect', tl: 't1', x: 8, y: 8, w: 40, h: 26, sw: 2, fill: '#ffd43b', grad: 'linear', fill2: '#e03131', gang: 0 },
      { id: 'm2', type: 'ellipse', tl: 't2', x: 10, y: 10, w: 40, h: 22, sw: 2, stroke: '#1864ab', fill: '#a5d8ff', hatch: 'cross', hgap: 5, hcol: '#1864ab' },
      { id: 'r1', type: 'rect', x: 10, y: 10, w: 220, h: 160, fill: '#ffffff', hatch: 'tile', htl: 't1', hts: 0.5 },
      { id: 'e1', type: 'ellipse', x: 250, y: 10, w: 190, h: 160, fill: '#fff5f5', hatch: 'tile', htl: 't2', hts: 0.6, hlum: 0.7 },
    ]),

    // deformation lenses on hatchings, stripes, a tiling-free text and a picture
    lens: doc({ bg: '#ffffff', images: { iJ1: jpg } }, [
      { type: 'rect', x: 10, y: 10, w: 200, h: 110, fill: '#e7f5ff', hatch: 'horiz', hgap: 9, hw: 3, hcol: '#1864ab', wp: presetWarp('bulge', 4, 4, 0.8) },
      { type: 'ellipse', x: 230, y: 10, w: 200, h: 110, fill: '#fff3bf', hatch: 'checker', hgap: 14, hcol: '#e67700', wp: presetWarp('wave', 4, 4, 0.5) },
      { type: 'text', x: 20, y: 140, size: 36, text: 'Bent text', font: 'sans', bold: true, fill: '#5f3dc4', stroke: 'none', wp: presetWarp('arc', 4, 4, 0.5) },
      { type: 'image', img: 'iJ1', x: 240, y: 140, w: 180, h: 110, stroke: '#000000', sw: 2, wp: presetWarp('bulge', 4, 4, 0.6) },
    ]),

    // masks: plain, inverted, nested, and soft (feathered edge + fade; PDF only, the others fall back to sharp)
    masks: doc({ bg: '#f8f9fa' }, [
      { id: 'a1', type: 'rect', x: 10, y: 10, w: 150, h: 110, fill: '#e03131', hatch: 'diag1', hgap: 10, hcol: '#ffffff', group: 'g1' },
      { id: 'a2', type: 'ellipse', x: 80, y: 60, w: 100, h: 80, fill: '#1971c2', group: 'g1/g2' },
      { id: 'a3', type: 'rect', x: 90, y: 70, w: 30, h: 70, fill: '#ffd43b', group: 'g1/g2' },
      { id: 'm1', type: 'ellipse', x: 20, y: 20, w: 160, h: 110, group: 'g1', mask: 'in' },
      { id: 'm2', type: 'rect', x: 100, y: 50, w: 50, h: 120, rot: 20, group: 'g1/g2', mask: 'out' },
      { id: 'b1', type: 'rect', x: 210, y: 10, w: 220, h: 140, fill: '#2f9e44', grad: 'linear', fill2: '#fab005', group: 'g3' },
      { id: 'b2', type: 'ellipse', x: 260, y: 40, w: 120, h: 80, fill: '#862e9c', group: 'g3' },
      { id: 'm3', type: 'ellipse', x: 220, y: 20, w: 200, h: 120, group: 'g3', mask: 'in', mf: 14, mg: 'linear', mgp: [0, 0.5, 1, 0.5] },
      { id: 'c1', type: 'rect', x: 20, y: 170, w: 410, h: 70, fill: '#1c7ed6', hatch: 'dots', hgap: 10, hw: 4, hcol: '#ffffff', group: 'g4' },
      { id: 'm4', type: 'text', x: 40, y: 175, size: 50, text: 'MASK', font: 'sans', bold: true, group: 'g4', mask: 'in' },
    ]),

    // everything together: styled texts (tiling fill with light and shade, outline bent by a lens, gradient, pattern,
    // a formula) inside a soft mask over a picture; pictures cut by a bent text mask with an inverted mask nested
    // inside; transparency
    combo: doc({
      bg: '#ffffff', images: { iJ1: jpg, iP1: png },
      t_t3: { g: 'p4m', a: 60 },
    }, [
      { id: 'k1', type: 'rect', tl: 't3', x: 4, y: 4, w: 22, h: 14, sw: 1.5, fill: '#ffd43b', grad: 'linear', fill2: '#e03131' },
      { id: 'k2', type: 'ellipse', tl: 't3', x: 30, y: 30, w: 18, h: 18, sw: 1, stroke: '#1864ab', fill: '#74c0fc' },
      { id: 'c0', type: 'image', img: 'iJ1', x: 10, y: 10, w: 430, h: 200, stroke: 'none', group: 'h1' },
      { id: 'c1', type: 'text', x: 70, y: 30, size: 56, text: 'Tiling', font: 'sans', bold: true, fill: '#ffffff', hatch: 'tile', htl: 't3', hts: 0.4, hlum: 0.6, stroke: '#000000', ow: 0.03, group: 'h1' },
      { id: 'c2', type: 'text', x: 240, y: 20, size: 56, text: 'Outline', font: 'serif', bold: true, italic: true, fill: '#ffffff', stroke: '#c92a2a', ow: 0.05, fa: 0.6, group: 'h1', wp: presetWarp('arc', 4, 4, 1) },
      { id: 'c3', type: 'tex', x: 60, y: 105, size: 28, tex: '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}', mj: f1, fill: '#e7f5ff', hatch: 'dots', hgap: 4, hw: 1.5, hcol: '#1864ab', stroke: '#1864ab', ow: 0.02, group: 'h1' },
      { id: 'c4', type: 'text', x: 300, y: 140, size: 36, text: 'Fade', font: 'palatino', fill: '#2f9e44', grad: 'radial', fill2: '#fab005', stroke: '#000000', ow: 0.02, op: 0.8, group: 'h1' },
      { id: 'c5', type: 'ellipse', x: 15, y: 15, w: 420, h: 190, group: 'h1', mask: 'in', mf: 16, mg: 'radial', mgp: [0.5, 0.5, 1, 0.5] },
      { id: 'c6', type: 'image', img: 'iJ1', x: 10, y: 225, w: 300, h: 80, stroke: 'none', group: 'h2/h3' },
      { id: 'c7', type: 'image', img: 'iP1', x: 230, y: 225, w: 100, h: 80, stroke: 'none', op: 0.6, group: 'h2/h3' },
      { id: 'cA', type: 'ellipse', x: 120, y: 245, w: 70, h: 45, group: 'h2/h3', mask: 'out' },
      { id: 'c8', type: 'text', x: 20, y: 228, size: 66, text: 'PRINT', font: 'sans', bold: true, group: 'h2', mask: 'in', wp: presetWarp('wave', 4, 4, 1.2) },
      { id: 'c9', type: 'ellipse', x: 340, y: 225, w: 100, h: 80, fill: '#5f3dc4', fa: 0.5, hatch: 'tile', htl: 't3', hts: 0.3, pa: 0.8, stroke: '#000000', so: 0.7 },
    ]),

    // texture patterns (textures.js, light pre-deploy detail: the page is opened with ?lite): all 15, some with light
    // and shade (the tonal ones take it as their tone), one rotated, one under a lens, one translucent
    textures: doc({ bg: '#ffffff' }, [
      ['stipple', '#ffffff', '#1e1e1e', { hlum: 1, hlk: 'radial', hlpts: [0.3, 0.3, 1, 1] }], ['halftone', '#ffffff', '#1864ab', { hlum: 1 }],
      ['sketch', '#fff9db', '#343a40', { hlum: 1, hlang: 45 }], ['engrave', '#ffffff', '#1e1e1e', { hlum: 0.8, hlk: 'radial', hlpts: [0.35, 0.3, 1, 1] }],
      ['weave', '#ffffff', '#4263eb', {}], ['voronoi', '#f8f9fa', '#495057', { rot: 20 }], ['crackle', '#fff3bf', '#5c3d0a', {}],
      ['wood', '#e9c48f', '#8b5a2b', { wp: presetWarp('bulge', 3, 3, 0.6) }], ['marble', '#f1f3f5', '#495057', {}], ['orange', '#f59f00', '#f08c00', {}],
      ['leather', '#5c3317', '#8b5a2b', { hlum: 0.6 }], ['skin', '#f4c2a1', '#e8a989', {}], ['bark', '#6b5a45', '#7a6a55', { pa: 0.7 }],
      ['coral', '#e8907e', '#e07a6a', {}], ['lichen', '#8a8a8a', '#a9c25a', {}],
    ].map(([hatch, fill, hcol, extra], i) => ({ type: hatch === 'engrave' ? 'ellipse' : 'rect', x: 10 + (i % 5) * 88, y: 10 + Math.floor(i / 5) * 88, w: 80, h: 80, sw: 1.5, fill, hatch, hcol, hgap: 6, ...extra }))),

    // surface lenses (surface.js): noise over stripes, dew over a grid, pores over a checkerboard ellipse, noise over a
    // two-shape group (one field across both), dew over a texture
    surfaces: doc({ bg: '#ffffff' }, [
      { type: 'rect', x: 10, y: 10, w: 130, h: 130, sw: 2, fill: '#f8f1e5', hatch: 'vert', hcol: '#1c3d7a', hgap: 14, hw: 6, sf: [0, 0.35, 16, 7, 0, 0] },
      { type: 'rect', x: 155, y: 10, w: 130, h: 130, sw: 2, fill: '#ffffff', hatch: 'grid', hcol: '#0b5d3b', hgap: 16, hw: 3, sf: [1, 0.8, 16, 7, 0, 0] },
      { type: 'ellipse', x: 300, y: 10, w: 140, h: 130, sw: 2, fill: '#ffffff', hatch: 'checker', hcol: '#1e1e1e', hgap: 26, sf: [2, 0.7, 14, 7, 0, 0] },
      { type: 'rect', x: 10, y: 160, w: 140, h: 90, sw: 2, fill: '#ffe066', hatch: 'diag1', hcol: '#e8590c', hgap: 12, group: 'g1', sf: [0, 0.4, 20, 3, 0, 0] },
      { type: 'rect', x: 150, y: 160, w: 140, h: 90, sw: 2, fill: '#ffe066', hatch: 'diag1', hcol: '#e8590c', hgap: 12, group: 'g1', sf: [0, 0.4, 20, 3, 140, 0] },
      { type: 'rect', x: 305, y: 160, w: 135, h: 90, sw: 1.5, fill: '#5c3317', hatch: 'leather', hcol: '#8b5a2b', hgap: 6, sf: [1, 0.7, 14, 2, 0, 0] },
    ]),

    // pictures (PNG with alpha, JPG), frame, dash, rotation, flip, opacity
    images: doc({ bg: '#ffffff', images: { iP1: png, iJ1: jpg } }, [
      { type: 'image', img: 'iP1', x: 10, y: 10, w: 120, h: 90, stroke: 'none' },
      { type: 'image', img: 'iJ1', x: 150, y: 10, w: 160, h: 110, stroke: '#c92a2a', sw: 4, dash: 'dash' },
      { type: 'image', img: 'iJ1', x: 320, y: 20, w: 120, h: 82, rot: 25, flip: true, stroke: '#000000', sw: 2, op: 0.5 },
      { type: 'image', img: 'iP1', x: 20, y: 140, w: 200, h: 80, flip: true, stroke: '#1864ab', sw: 3, op: 0.7 },
    ]),
  };
}
