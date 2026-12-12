// import/pdf.js — a PDF page (also Illustrator .ai, which is a PDF inside) as editable zibzo objects.
//
// pdf.js reads the file and lists the page's drawing operators; this module plays them like a small
// PDF interpreter (graphics state, transforms, paths, colors, dashes, opacities, text) and writes zibzo
// objects instead of pixels:
//   - paths -> curves, rectangles, ellipses and lines, with their stroke, fill, fill rule and dash;
//   - axial/radial shadings (gradients) -> zibzo gradients (first and last color);
//   - text -> editable Text objects (font, size, color, angle), joined into words and lines;
//   - formulas (math fonts: Computer Modern math, AMS symbols...) -> the glyphs' outlines as curves, one
//     group per formula, identical to the original (a PDF keeps no LaTeX source to edit);
//   - images -> image objects (when the caller can encode pixels: the browser).
// Clipping is not reproduced (the shapes come in whole).
//
// Works with the pdf.js bundled in vendor/pdfjs (4.x) and with newer ones (the tests use 5.x/6.x): the two
// write paths and some arguments differently.

import { ID, apply, angleOf, clippedShapes, fontFor, subsBox, invert, isConformal, mul, newId, newSub, lineSeg, quadSeg, scaleOf, shapeObjects, textObject } from './common.js';

// letters outside the scripts zibzo's text fonts cover (Latin, Greek, Cyrillic, punctuation and symbols)
const FOREIGN = /[^\u0000-\u052f\u1e00-\u1fff\u2000-\u2bff\ufb00-\ufb06]/u;
// fonts whose glyphs are math: their text becomes outlines
const MATH_FONT = /^(?:[A-Z]{6}\+)?(?:CMMI|CMSY|CMEX|CMBSY|CMMIB|MSAM|MSBM|EUFM|EUSM|EUEX|RSFS|STMARY|WASY|ESINT|LASY|LMMATH|LMMI|LMSY|LMEX|TXSY|TXEX|TXMI|PXSY|PXEX|PXMI|MTMI|MTSY|MTEX|STIXMath|STIXGeneral-?Italic|CambriaMath|Cambria-Math|LatinModernMath|XITSMath|TeXGyre\w*Math|Asana|Symbol|Mathematica|MT-?Extra|Euclid|NewCM\w*Math)/i;
const MATH_CHARS = /[Α-ω∀-⋿←-⇿⟀-⟿⦀-⫿\u{1d400}-\u{1d7ff}′-‷⁡-⁤]/u;

// a pdf.js glyph path (pdf.js 4: an SVG path string; 5+: numbers with draw codes) -> sub-paths in glyph units
function glyphSubs(path) {
  const subs = [];
  let cur = null, x = 0, y = 0;
  const move = (a, b) => { cur = newSub(a, b); subs.push(cur); x = a; y = b; };
  const line = (a, b) => { if (!cur) move(x, y); cur.segs.push(lineSeg(x, y, a, b)); x = a; y = b; };
  const curve = (s) => { if (!cur) move(x, y); cur.segs.push(s); x = s[4]; y = s[5]; };
  const close = () => { if (cur) { cur.closed = true; x = cur.pts[0][0]; y = cur.pts[0][1]; } cur = null; };
  if (typeof path === 'string') {
    const t = path.match(/[MLCQZ]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/gi) || [];
    let i = 0;
    const n = () => +t[i++];
    while (i < t.length) {
      const c = t[i++].toUpperCase();
      if (c === 'M') move(n(), n());
      else if (c === 'L') line(n(), n());
      else if (c === 'C') curve([n(), n(), n(), n(), n(), n()]);
      else if (c === 'Q') { const qx = n(), qy = n(), ex = n(), ey = n(); curve(quadSeg(x, y, qx, qy, ex, ey)); }
      else if (c === 'Z') close();
    }
  } else if (path && path.length) {
    for (let i = 0; i < path.length;) {
      switch (path[i++]) {
        case 0: move(path[i++], path[i++]); break;
        case 1: line(path[i++], path[i++]); break;
        case 2: curve([path[i++], path[i++], path[i++], path[i++], path[i++], path[i++]]); break;
        case 3: { const qx = path[i++], qy = path[i++], ex = path[i++], ey = path[i++]; curve(quadSeg(x, y, qx, qy, ex, ey)); break; }
        case 4: close(); break;
        default: return subs;
      }
    }
  }
  return subs;
}

const hexColor = (args) => {
  if (typeof args[0] === 'string') return args[0];
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(args[0])}${h(args[1])}${h(args[2])}`;
};
const matrixArg = (args) => (args.length === 1 && args[0] && args[0].length === 6 ? Array.from(args[0]) : Array.from(args).slice(0, 6));

// Plays a page's operator list. ctx = { OPS, commonObjs, objs, viewport (pdf.js), encodeImage? }
// -> { objs (zibzo objects, not yet finished), images, notes }
export function playPage(ol, ctx) {
  const { OPS } = ctx;
  const notes = new Set(), out = [], images = {};
  const V = Array.from(ctx.viewport.transform);
  const st0 = () => ({
    ctm: V, fill: '#000000', stroke: '#000000', lw: 1, cap: 'butt', dash: null, fa: 1, sa: 1,
    fillPat: null, strokePat: null,
    font: null, fs: 0, fm: [0.001, 0, 0, 0.001, 0, 0], dir: 1, tc: 0, tw: 0, th: 1, tl: 0, rise: 0, mode: 0,
    tm: ID, lm: [0, 0], tx: 0, ty: 0, clip: null,
    cbox: ctx.viewport.cbox || [0, 0, ctx.viewport.width, ctx.viewport.height], // what can be seen: the page and the clips, as one box
  });
  let st = st0();
  const stack = [];
  let path = []; // sub-paths in drawing pixels
  let cur = null, px = 0, py = 0; // (user space)
  let pendingClip = null, hidden = 0;

  const P = (x, y) => apply(st.ctm, x, y);
  // Clipping is not reproduced, but what lies wholly outside the visible region (the page, cut down by each clip)
  // is left out: a PDF cropped by clipping (TeXShop, Preview, LaTeXiT) brings only what shows, not the whole page.
  const seen = (b, pad = 0) => b[0] - pad <= st.cbox[2] && b[2] + pad >= st.cbox[0] && b[1] - pad <= st.cbox[3] && b[3] + pad >= st.cbox[1];
  const cut = (b) => { st.cbox = [Math.max(st.cbox[0], b[0]), Math.max(st.cbox[1], b[1]), Math.min(st.cbox[2], b[2]), Math.min(st.cbox[3], b[3])]; };
  const moveTo = (x, y) => { cur = newSub(...P(x, y)); cur.user = [x, y]; path.push(cur); px = x; py = y; };
  const lineTo = (x, y) => { if (!cur) moveTo(px, py); const a = P(px, py), b = P(x, y); cur.segs.push(lineSeg(a[0], a[1], b[0], b[1])); px = x; py = y; };
  const curveTo = (a, b, c, d, e, f) => { if (!cur) moveTo(px, py); cur.segs.push([...P(a, b), ...P(c, d), ...P(e, f)]); px = e; py = f; };
  const closePath = () => { if (cur) { cur.closed = true; [px, py] = cur.user; } cur = null; };
  const rect = (x, y, w, h) => { moveTo(x, y); lineTo(x + w, y); lineTo(x + w, y + h); lineTo(x, y + h); closePath(); };

  // a shading (gradient) from pdf.js's description, in drawing pixels; m = what maps its space to the page
  const shading = (id, m) => {
    let ir = null;
    try { ir = Array.isArray(id) ? id : typeof id === 'string' ? (id.startsWith('g_') ? ctx.commonObjs.get(id) : ctx.objs.get(id)) : null; } catch { ir = null; }
    if (!ir || ir[0] !== 'RadialAxial') { notes.add('mesh gradients (made solid)'); return null; }
    // (pdf.js adds 'transparent' stops past the ends of a gradient that doesn't extend)
    const stops = (ir[3] || []).filter((s) => typeof s[1] === 'string' && /^#[0-9a-f]{6}/i.test(s[1])).map((s) => ({ c: s[1].slice(0, 7).toLowerCase() }));
    if (!stops.length) return null;
    if (ir[1] === 'radial') {
      const c = apply(m, ir[5][0], ir[5][1]), e = apply(m, ir[5][0] + ir[7], ir[5][1]);
      return { kind: 'radial', stops, c, r: Math.hypot(e[0] - c[0], e[1] - c[1]) };
    }
    return { kind: 'linear', stops, p1: apply(m, ir[4][0], ir[4][1]), p2: apply(m, ir[5][0], ir[5][1]) };
  };
  const patternOf = (args) => {
    if (args[0] === 'TilingPattern') {
      const h = hatchOf(args, ctx);
      if (h) return { hatch: h };
      notes.add('tiling patterns (made gray)');
      return { solid: '#808080' };
    }
    if (args[0] === 'Shading') {
      const mm = args[2] ? mul(V, Array.from(args[2])) : V;
      const g = shading(args[1], mm);
      return g ? { grad: g } : { solid: '#808080' };
    }
    return { solid: '#808080' };
  };

  // A painted path. PDFs (zibzo's own, Illustrator's...) often paint one outline several times: a solid fill, then a
  // pattern over it, then its line (zibzo: the line inside a transparency group). The same outline painted again
  // right after is joined into one zibzo shape: background + pattern + line, as it was drawn.
  const paintPath = (kind) => {
    const subs = path.filter((s) => s.segs.length || s.closed);
    path = []; cur = null;
    if (pendingClip) { st.clip = { subs, rule: pendingClip }; pendingClip = null; cut(subsBox(subs)); }
    if (!subs.length || kind === 'none') return;
    if (!seen(subsBox(subs), kind.includes('stroke') ? st.lw * scaleOf(st.ctm) : 0)) { hidden++; return; }
    const fill = kind.includes('fill'), stroke = kind.includes('stroke');
    const k = scaleOf(st.ctm);
    let F = null, L = null;
    if (fill) {
      const fp = st.fillPat;
      F = fp?.grad ? { fill: fp.grad.stops[0].c, grad: fp.grad, fa: st.fa } : fp?.hatch ? { fill: 'none', hatch: fp.hatch, fa: st.fa } : { fill: fp?.solid || st.fill, fa: st.fa };
    }
    if (stroke) {
      L = { stroke: st.strokePat ? (st.strokePat.grad ? st.strokePat.grad.stops[0].c : st.strokePat.solid || st.strokePat.hatch?.hcol || '#808080') : st.stroke,
        sw: st.lw > 0 ? st.lw * k : 0.5, so: st.sa }; // (width 0 = the thinnest line the device can draw)
      if (st.dash && st.dash.length) L.dash = st.dash.map((v) => v * k);
    }
    const it = { subs, flat: flatOf(subs), rule: kind.includes('eo') ? 'evenodd' : 'nonzero', cap: st.cap, F, L, box: st.cbox.slice() };
    const last = out[out.length - 1];
    if (last && last.flat && sameFlat(last.flat, it.flat)) {
      // a pattern over the same outline's background (one shape with both), and/or the line after the fill
      const hatchOver = F && F.hatch && last.F && !last.F.hatch;
      if (!last.L && (F ? hatchOver : L)) {
        if (F) last.F = { ...last.F, hatch: F.hatch, pa: F.fa };
        if (L) last.L = L;
        build(last);
        return;
      }
    }
    build(it);
    out.push(it);
  };
  const build = (it) => {
    const { F, L } = it;
    const p = { op: 1, rule: it.rule, cap: it.cap, fill: 'none', stroke: 'none' };
    if (F) {
      Object.assign(p, { fill: F.fill, fa: F.fa });
      if (F.grad) p.grad = F.grad;
      if (F.hatch) p.hatch = { ...F.hatch, ...(F.pa != null && F.pa < 1 ? { pa: Math.round(F.pa * 100) / 100 } : {}) };
    }
    if (L) Object.assign(p, L);
    const fill = !!F, stroke = !!L;
    if (fill && stroke && Math.abs(p.fa - p.so) < 1e-3 && p.fa < 1) { p.op = p.fa; p.fa = 1; p.so = 1; }
    else if (fill && !stroke && p.fa < 1) { p.op = p.fa; p.fa = 1; }
    else if (!fill && stroke && p.so < 1) { p.op = p.so; p.so = 1; }
    it.shape = clippedShapes(it.subs, p, {}, it.box);
  };

  // ---- text
  // A run: glyphs shown by one text operator, as { str, at (baseline start, pixels), end, ang, size, font, color,
  // math, glyphs: [{ subs }] } (glyph outlines kept for the runs that end up as formulas)
  const runs = [];
  const fontObj = (name) => { try { return ctx.commonObjs.get(name); } catch { return null; } };
  const showText = (glyphs) => {
    const f = st.font;
    if (!f || !st.fs) return;
    const fs = st.fs, hs = st.th * st.dir, M = mul(st.ctm, st.tm), fm = st.fm;
    const mathFont = MATH_FONT.test(f.name || '');
    let x = 0, str = '', gl = [];
    const start = apply(M, st.tx, st.ty + st.rise);
    const visible = (st.mode & 3) !== 3 && st.mode < 7;
    for (const g of glyphs) {
      if (typeof g === 'number') { x -= (g * fs) / 1000; if (-g > 250 && str && !str.endsWith(' ')) str += ' '; continue; }
      if (!g) continue;
      const ox = st.tx + hs * x, oy = st.ty + st.rise;
      if (visible && g.fontChar !== undefined && !f.isType3Font) {
        let gp = null;
        try { gp = ctx.commonObjs.get(`${f.loadedName}_path_${g.fontChar}`); } catch { gp = null; }
        const raw = gp && (typeof gp === 'string' ? gp : gp.path !== undefined ? gp.path : gp);
        if (raw) {
          const subs = glyphSubs(raw);
          const G = mul(M, [hs * fs, 0, 0, fs, ox, oy]);
          gl.push(subs.map((s) => ({ closed: s.closed, pts: [apply(G, ...s.pts[0])], segs: s.segs.map((q) => [...apply(G, q[0], q[1]), ...apply(G, q[2], q[3]), ...apply(G, q[4], q[5])]) })));
        }
      }
      const u = g.unicode || '';
      str += u === ' ' ? ' ' : u;
      const spacing = (g.isSpace ? st.tw : 0) + st.tc;
      x += g.width * fs * fm[0] + spacing * st.dir;
    }
    const endPt = apply(M, st.tx + hs * x, st.ty + st.rise);
    st.tx += x * hs;
    if (!visible || (!str && !gl.length)) return;
    // letters zibzo's text fonts can't show (other scripts, private-use codes, glyphs with no Unicode at all) come in
    // as the glyphs' outlines, like formulas
    const foreign = gl.length > 0 && (!str.trim() ? !str : FOREIGN.test(str));
    if (!str) str = '\ufffd';
    const up = apply([M[0], M[1], M[2], M[3], 0, 0], 0, 1), sizePx = fs * Math.hypot(up[0], up[1]);
    runs.push({
      idx: runs.length, str, at: start, end: endPt, ang: angleOf(M), size: sizePx, font: f, fs, color: st.fillPat?.solid || st.fill, alpha: st.fa,
      math: mathFont || foreign || MATH_CHARS.test(str), type3: !!f.isType3Font, glyphs: gl.flat(), clipText: st.mode >= 4,
    });
    if (!seen(runBox(runs[runs.length - 1]))) { runs.pop(); hidden++; return; }
    out.push({ run: runs.length - 1 }); // (the text goes in the paint order: here)
  };

  const fnName = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k]));
  const fns = ol.fnArray, argsArr = ol.argsArray;
  for (let i = 0; i < fns.length; i++) {
    const fn = fns[i], args = argsArr[i] || [];
    switch (fnName[fn]) {
      case 'save': stack.push({ ...st, dash: st.dash && st.dash.slice() }); if (stack.length > 200) stack.shift(); break;
      case 'restore': if (stack.length) st = stack.pop(); break;
      case 'transform': st.ctm = mul(st.ctm, matrixArg(args)); break;
      case 'setLineWidth': st.lw = +args[0] || 0; break;
      case 'setLineCap': st.cap = ['butt', 'round', 'square'][args[0]] || 'butt'; break;
      case 'setDash': st.dash = args[0] && args[0].length ? Array.from(args[0]) : null; break;
      case 'setGState':
        for (const [k, v] of args[0] || []) {
          if (k === 'LW') st.lw = v;
          else if (k === 'LC') st.cap = ['butt', 'round', 'square'][v] || 'butt';
          else if (k === 'D') st.dash = v && v[0] && v[0].length ? Array.from(v[0]) : null;
          else if (k === 'ca') st.fa = v;
          else if (k === 'CA') st.sa = v;
          else if (k === 'Font') { st.font = fontObj(v[0]); st.fs = Math.abs(v[1]); }
          else if (k === 'SMask' && v) notes.add('soft masks');
        }
        break;
      case 'setFillRGBColor': st.fill = hexColor(args); st.fillPat = null; break;
      case 'setStrokeRGBColor': st.stroke = hexColor(args); st.strokePat = null; break;
      case 'setFillTransparent': st.fill = 'none'; st.fillPat = null; break;
      case 'setStrokeTransparent': st.stroke = 'none'; st.strokePat = null; break;
      case 'setFillColorN': st.fillPat = patternOf(args); break;
      case 'setStrokeColorN': st.strokePat = patternOf(args); break;
      // ---- paths: pdf.js 4 lists the pieces, then a separate paint operator
      case 'constructPath': {
        if (typeof args[0] === 'number' && !Array.isArray(args[0])) {
          // pdf.js 5+: [paint op, [path data], box]: the path and its painting in one
          const data = args[1] && args[1][0];
          const subs = data ? glyphSubs(data) : [];
          for (const s of subs) {
            const w = { closed: s.closed, pts: [P(...s.pts[0])], segs: s.segs.map((q) => [...P(q[0], q[1]), ...P(q[2], q[3]), ...P(q[4], q[5])]) };
            path.push(w);
          }
          doPaint(fnName[args[0]]);
        } else {
          const ops = args[0] || [], a = args[1] || [];
          let j = 0;
          for (const op of ops) {
            switch (fnName[op]) {
              case 'moveTo': moveTo(a[j++], a[j++]); break;
              case 'lineTo': lineTo(a[j++], a[j++]); break;
              case 'curveTo': curveTo(a[j++], a[j++], a[j++], a[j++], a[j++], a[j++]); break;
              case 'curveTo2': { const x1 = px, y1 = py; curveTo(x1, y1, a[j++], a[j++], a[j++], a[j++]); break; }
              case 'curveTo3': { const c1x = a[j++], c1y = a[j++], ex = a[j++], ey = a[j++]; curveTo(c1x, c1y, ex, ey, ex, ey); break; }
              case 'closePath': closePath(); break;
              case 'rectangle': rect(a[j++], a[j++], a[j++], a[j++]); break;
            }
          }
        }
        break;
      }
      case 'stroke': case 'closeStroke': case 'fill': case 'eoFill': case 'fillStroke': case 'eoFillStroke':
      case 'closeFillStroke': case 'closeEOFillStroke': case 'endPath':
        doPaint(fnName[fn]);
        break;
      case 'clip': pendingClip = 'nonzero'; break;
      case 'eoClip': pendingClip = 'evenodd'; break;
      case 'shadingFill': {
        // a gradient painted over the clip region: the clip's outline gets the gradient
        const g = shading(args[0], st.ctm);
        if (g && st.clip && st.clip.subs.length && st.cbox[0] <= st.cbox[2] && st.cbox[1] <= st.cbox[3]) out.push({ shape: shapeObjects(st.clip.subs, { fill: g.stops[0].c, grad: g, stroke: 'none', rule: st.clip.rule, op: st.fa }, {}) });
        else if (g) notes.add('gradients without a shape');
        break;
      }
      // ---- text
      case 'beginText': st.tm = ID; st.tx = st.ty = 0; st.lm = [0, 0]; break;
      case 'setFont': {
        const f = fontObj(args[0]);
        st.font = f; st.fs = Math.abs(+args[1] || 0); st.dir = +args[1] < 0 ? -1 : 1;
        st.fm = (f && f.fontMatrix) || [0.001, 0, 0, 0.001, 0, 0];
        break;
      }
      case 'setCharSpacing': st.tc = +args[0] || 0; break;
      case 'setWordSpacing': st.tw = +args[0] || 0; break;
      case 'setHScale': st.th = (+args[0] || 100) / 100; break;
      case 'setLeading': st.tl = -(+args[0] || 0); break;
      case 'setTextRise': st.rise = +args[0] || 0; break;
      case 'setTextRenderingMode': st.mode = +args[0] || 0; break;
      case 'setTextMatrix': st.tm = matrixArg(args); st.tx = st.ty = 0; st.lm = [0, 0]; break;
      case 'moveText': st.lm = [st.lm[0] + (+args[0] || 0), st.lm[1] + (+args[1] || 0)]; st.tx = st.lm[0]; st.ty = st.lm[1]; break;
      case 'setLeadingMoveText': st.tl = +args[1] || 0; st.lm = [st.lm[0] + (+args[0] || 0), st.lm[1] + (+args[1] || 0)]; st.tx = st.lm[0]; st.ty = st.lm[1]; break;
      case 'nextLine': st.lm = [st.lm[0], st.lm[1] + st.tl]; st.tx = st.lm[0]; st.ty = st.lm[1]; break;
      case 'showText': case 'showSpacedText': {
        const list = args[0] || [];
        showText(list);
        break;
      }
      // ---- images
      case 'paintImageXObject': case 'paintInlineImageXObject': case 'paintImageMaskXObject': {
        if (fnName[fn] === 'paintImageMaskXObject') { notes.add('stencil masks'); break; }
        let img = null;
        try { img = typeof args[0] === 'string' ? ctx.objs.get(args[0]) ?? null : args[0]; } catch { img = null; }
        if (!img) break;
        if (!ctx.encodeImage) { notes.add('images (only in the browser)'); break; }
        // the image fills the unit square of user space; its first row is at the top (y = 1)
        const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => apply(st.ctm, u, v));
        if (!seen([Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))])) { hidden++; break; }
        out.push({ image: img, M: mul(st.ctm, [1, 0, 0, -1, 0, 1]), op: st.fa });
        break;
      }
      case 'paintFormXObjectBegin':
        stack.push({ ...st });
        if (args[0] && args[0].length === 6) st.ctm = mul(st.ctm, Array.from(args[0]));
        if (args[1] && args[1].length === 4) { // the form's own box clips it
          const c = [[args[1][0], args[1][1]], [args[1][2], args[1][1]], [args[1][0], args[1][3]], [args[1][2], args[1][3]]].map(([u, v]) => apply(st.ctm, u, v));
          cut([Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1])), Math.max(...c.map((q) => q[0])), Math.max(...c.map((q) => q[1]))]);
        }
        break;
      case 'paintFormXObjectEnd': if (stack.length) st = stack.pop(); break;
      // annotations drawn on the page (stamps, form fields, drawings made in a PDF reader): their appearance, placed
      case 'beginAnnotation': {
        stack.push({ ...st });
        const [, rect, tr, m] = args;
        if (rect && rect.length === 4) {
          const c = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[0], rect[3]], [rect[2], rect[3]]].map(([u, v]) => apply(st.ctm, u, v));
          cut([Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1])), Math.max(...c.map((q) => q[0])), Math.max(...c.map((q) => q[1]))]);
        }
        if (tr && tr.length === 6) st.ctm = mul(st.ctm, Array.from(tr));
        if (m && m.length === 6) st.ctm = mul(st.ctm, Array.from(m));
        break;
      }
      case 'endAnnotation': if (stack.length) st = stack.pop(); break;
      // (pdf.js also sends the group's form matrix here, but paintFormXObjectBegin applies it)
      case 'beginGroup': stack.push({ ...st }); break;
      case 'endGroup': if (stack.length) st = stack.pop(); break;
    }
  }
  function doPaint(name) {
    const map = { stroke: 'stroke', closeStroke: 'stroke', fill: 'fill', eoFill: 'eofill', fillStroke: 'fillstroke', eoFillStroke: 'eofillstroke', closeFillStroke: 'fillstroke', closeEOFillStroke: 'eofillstroke', endPath: 'none' };
    if (name === 'closeStroke' || name === 'closeFillStroke' || name === 'closeEOFillStroke') closePath();
    paintPath(map[name] || 'none');
  }
  return { items: out, runs, images, notes, hidden };
}

// an outline as a flat list of numbers, to tell the same outline painted twice (a little rounding apart)
function flatOf(subs) {
  const f = [];
  for (const sb of subs) { f.push(sb.closed ? 1 : 0, ...sb.pts[0]); for (const q of sb.segs) f.push(...q); }
  return f;
}
const sameFlat = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.05);

// A tiling pattern made of straight lines in a row (zibzo's hatchings, Illustrator's and others' line patterns) or dots
// -> a zibzo hatching { hatch, hcol, hgap, hw }; null = some other picture (it becomes gray).
// args: pdf.js's ['TilingPattern', color, operatorList, matrix, bbox, xstep, ystep, paintType]
function hatchOf(args, ctx) {
  const [, , ol, matrix, , xstep, ystep] = args;
  if (!ol || !ol.fnArray || !(xstep > 0) || !(ystep > 0)) return null;
  const V = Array.from(ctx.viewport.transform), M = mul(V, Array.isArray(matrix) || matrix?.length === 6 ? Array.from(matrix) : [1, 0, 0, 1, 0, 0]);
  if (!isConformal(M)) return null;
  const k = scaleOf(M);
  if (Math.abs(xstep - ystep) > 1e-6 * xstep) return null;
  const inner = playPage(ol, { ...ctx, viewport: { transform: [1, 0, 0, 1, 0, 0], cbox: [-1e9, -1e9, 1e9, 1e9] } });
  const shapes = inner.items.filter((it) => it.subs);
  if (!shapes.length || inner.runs.length) return null;
  const dirs = new Set();
  let color = null, lw = 0, dots = 0;
  for (const it of shapes) {
    if (it.L && !it.F) {
      for (const sb of it.subs) {
        let [px, py] = sb.pts[0];
        for (const q of sb.segs) {
          const straight = Math.abs((q[0] - px) * (q[5] - py) - (q[1] - py) * (q[4] - px)) < 1e-3 * (Math.hypot(q[4] - px, q[5] - py) ** 2 + 1e-9) && Math.abs((q[2] - px) * (q[5] - py) - (q[3] - py) * (q[4] - px)) < 1e-3 * (Math.hypot(q[4] - px, q[5] - py) ** 2 + 1e-9);
          if (!straight) return null;
          const a = apply([M[0], M[1], M[2], M[3], 0, 0], q[4] - px, q[5] - py), len = Math.hypot(a[0], a[1]);
          if (len > 1e-6) {
            const ang = ((Math.atan2(a[1], a[0]) * 180) / Math.PI + 360) % 180;
            const d = Math.abs(ang) < 3 || Math.abs(ang - 180) < 3 ? 'h' : Math.abs(ang - 90) < 3 ? 'v' : Math.abs(ang - 45) < 3 ? 'down' : Math.abs(ang - 135) < 3 ? 'up' : null;
            if (!d) return null;
            dirs.add(d);
          }
          [px, py] = q.slice(4, 6);
        }
      }
      color = color || it.L.stroke; lw = lw || it.L.sw;
    } else if (it.F && !it.L && it.subs.length === 1 && it.subs[0].segs.length >= 4 && it.subs[0].segs.some((q) => Math.abs(q[0] - q[2]) + Math.abs(q[1] - q[3]) > 1e-6)) {
      dots++; color = color || it.F.fill;
    } else return null;
  }
  if (dots && dirs.size) return null;
  const has = (d) => dirs.has(d);
  const hatch = dots ? 'dots' : has('up') && has('down') ? 'cross' : has('h') && has('v') ? 'grid' : dirs.size !== 1 ? null : has('up') ? 'diag1' : has('down') ? 'diag2' : has('h') ? 'horiz' : 'vert';
  if (!hatch || !/^#[0-9a-f]{6}$/.test(color || '')) return null;
  const out = { hatch, hcol: color, hgap: Math.round(xstep * k * 100) / 100 };
  if (lw && !dots) out.hw = Math.round(lw * k * 100) / 100;
  return out;
}


// ---- runs -> words and lines of editable text; formulas -> outlines
function sameLine(a, b) {
  if (Math.abs(a.ang - b.ang) > 0.5) return false;
  const r = (a.ang * Math.PI) / 180, nx = -Math.sin(r), ny = Math.cos(r);
  // distance across the line between the two baselines
  return Math.abs((b.at[0] - a.at[0]) * nx + (b.at[1] - a.at[1]) * ny) < 0.25 * Math.max(a.size, b.size);
}
const along = (a, p) => { const r = (a.ang * Math.PI) / 180; return (p[0] - a.at[0]) * Math.cos(r) + (p[1] - a.at[1]) * Math.sin(r); };

// box of a run: from its glyph outlines, or from its baseline and size
function runBox(r) {
  if (r.box) return r.box;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const see = (p) => { x1 = Math.min(x1, p[0]); y1 = Math.min(y1, p[1]); x2 = Math.max(x2, p[0]); y2 = Math.max(y2, p[1]); };
  if (r.glyphs.length) for (const s of r.glyphs) for (const p of [s.pts[0], ...s.segs.map((q) => q.slice(4, 6))]) see(p);
  else {
    const a = (r.ang * Math.PI) / 180, up = [Math.sin(a) * r.size, -Math.cos(a) * r.size];
    for (const p of [r.at, r.end]) { see([p[0] + 0.75 * up[0], p[1] + 0.75 * up[1]]); see([p[0] - 0.25 * up[0], p[1] - 0.25 * up[1]]); }
  }
  return (r.box = [x1, y1, x2, y2]);
}
const near = (a, b, px, py) => a[0] - px <= b[2] && b[0] - px <= a[2] && a[1] - py <= b[3] && b[1] - py <= a[3];

// marks as formula the short runs that touch a formula (digits, parentheses, "=" in a roman font inside it, the
// numbers of a fraction), so a formula is never split between outlines and editable text
function spreadMath(runs) {
  // (no letters but one: a word beside a formula stays text)
  const short = (r) => { const t = r.str.replace(/\s/g, ''); return /^[^\p{L}]{1,12}$/u.test(t) || /^\p{L}[^\p{L}]{0,2}$/u.test(t); };
  for (let n = 0, changed = true; changed && n < 20; n++) {
    changed = false;
    for (const a of runs) {
      if (a.math || a.type3 || !short(a)) continue;
      const A = runBox(a);
      if (runs.some((b) => b.math && near(A, runBox(b), 0.65 * b.size, 0.3 * b.size))) { a.math = true; changed = true; }
    }
  }
}

// formula runs close together -> clusters (one group each)
function mathClusters(runs) {
  const m = runs.filter((r) => r.math && r.glyphs.length), B = m.map(runBox), parent = m.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) {
    const sz = Math.max(m[i].size, m[j].size);
    if (near(B[i], B[j], 0.6 * sz, 0.35 * sz)) parent[find(i)] = find(j);
  }
  const groups = new Map();
  m.forEach((r, i) => { const k = find(i); if (!groups.has(k)) groups.set(k, { runs: [], box: [Infinity, Infinity, -Infinity, -Infinity] }); const g = groups.get(k); g.runs.push(r); g.box = [Math.min(g.box[0], B[i][0]), Math.min(g.box[1], B[i][1]), Math.max(g.box[2], B[i][2]), Math.max(g.box[3], B[i][3])]; });
  return [...groups.values()];
}

// plain runs on one line, one after the other -> one text each
function joinRuns(runs) {
  const out = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    const sameStyle = last && last.font === r.font && Math.abs(last.size - r.size) < 0.05 * r.size && last.color === r.color && last.alpha === r.alpha;
    if (last && sameStyle && sameLine(last, r)) {
      const gap = along(last, r.at) - along(last, last.end);
      if (gap > -0.3 * r.size && gap < 1.2 * r.size) {
        const sp = gap > 0.18 * r.size && !last.str.endsWith(' ') && !r.str.startsWith(' ') ? ' ' : '';
        last.str += sp + r.str;
        last.end = r.end;
        continue;
      }
    }
    out.push({ ...r });
  }
  return out;
}

// all items -> zibzo objects (in paint order); text runs are placed where their first run was painted
function buildObjects(play, { encode }) {
  const { items, runs } = play;
  spreadMath(runs);
  const objs = [], images = {};
  const textAt = new Map(); // first run index -> objects
  // formulas: the glyphs of each one, plus the thin bars painted inside it (fraction bars, roots' tops)
  const clusters = mathClusters(runs);
  for (const cl of clusters) {
    cl.gid = newId('g');
    const list = [];
    for (const r of cl.runs) list.push(...shapeObjects(r.glyphs, { fill: r.color, stroke: 'none', rule: 'nonzero', op: r.alpha ?? 1 }, { group: cl.gid, grot: 0 }));
    const first = Math.min(...cl.runs.map((r) => r.idx));
    textAt.set(first, [...(textAt.get(first) || []), ...list]);
  }
  const isBar = (o) => (o.type === 'rect' && !o.rot && Math.min(o.w, o.h) < 3 && o.stroke === 'none') || (o.type === 'line' && o.y1 === o.y2 && o.sw < 3);
  for (const it of items) {
    if (!it.shape || it.shape.length !== 1 || !isBar(it.shape[0])) continue;
    const o = it.shape[0], b = o.type === 'line' ? [Math.min(o.x1, o.x2), o.y1, Math.max(o.x1, o.x2), o.y1] : [o.x, o.y, o.x + o.w, o.y + o.h];
    const cl = clusters.find((c) => b[0] >= c.box[0] - 2 && b[2] <= c.box[2] + 2 && b[1] >= c.box[1] - 2 && b[3] <= c.box[3] + 2);
    if (cl) Object.assign(o, { group: cl.gid, grot: 0 });
  }
  // plain text (and formulas whose glyphs could not be read)
  const plain = runs.filter((r) => !r.math || !r.glyphs.length);
  for (const t of joinRuns(plain)) {
    const props = { ...fontFor(t.font?.name || t.font?.loadedName || '', t.font?.black ? 900 : t.font?.bold ? 700 : 400, t.font?.italic ? 'italic' : ''), stroke: t.color === 'none' ? '#000000' : t.color, fill: 'none' };
    const o = textObject(t.str.replace(/\s+/g, ' ').trim(), t.at, t.ang, t.size, props, {});
    if (!o) continue;
    if (t.alpha < 1) o.op = Math.max(0.02, t.alpha);
    const first = t.idx;
    textAt.set(first, [...(textAt.get(first) || []), o]);
  }
  for (const it of items) {
    if (it.shape) objs.push(...it.shape);
    else if (it.run !== undefined && textAt.has(it.run)) { objs.push(...textAt.get(it.run)); textAt.delete(it.run); }
    else if (it.image && encode) {
      const e = encode(it.image);
      if (!e) continue;
      images[e.id] = e.im;
      objs.push({ type: '#image', img: e.id, w: e.im.w, h: e.im.h, M: it.M, op: it.op });
    }
  }
  for (const rest of textAt.values()) objs.push(...rest);
  return { objs, images };
}

// a PDF (bytes) -> { objs, images, W, H, pages, notes }. lib = the pdf.js module; base = where its cmaps and fonts are
export async function importPDF(data, lib, { base = '', page: pageNum = 1, encodeImage = null } = {}) {
  const task = lib.getDocument({
    data, isEvalSupported: false, disableFontFace: true, fontExtraProperties: true,
    ...(base ? { cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/' } : {}),
  });
  const pdf = await task.promise;
  try {
    const page = await pdf.getPage(Math.min(Math.max(1, pageNum), pdf.numPages));
    const viewport = page.getViewport({ scale: 1 / 0.75 }); // 1 pt = 4/3 px, as zibzo's exports
    const ol = await page.getOperatorList();
    // the images' pixels arrive from pdf.js's worker on their own time: wait for them (at most a few seconds)
    const pics = new Map();
    if (encodeImage) {
      const ids = new Set();
      ol.fnArray.forEach((f, i) => { if (f === lib.OPS.paintImageXObject && typeof ol.argsArray[i]?.[0] === 'string') ids.add(ol.argsArray[i][0]); });
      await Promise.all([...ids].map((id) => new Promise((ok) => {
        const store = id.startsWith('g_') ? page.commonObjs : page.objs;
        const t = setTimeout(ok, 8000);
        try { store.get(id, (v) => { clearTimeout(t); pics.set(id, v); ok(); }); } catch { clearTimeout(t); ok(); }
      })));
    }
    const pageObjs = { get: (id) => (pics.has(id) ? pics.get(id) : id.startsWith('g_') ? page.commonObjs.get(id) : page.objs.get(id)) };
    const play = playPage(ol, { OPS: lib.OPS, commonObjs: page.commonObjs, objs: pageObjs, viewport, encodeImage });
    const { objs, images } = buildObjects(play, { encode: encodeImage });
    return { objs, images, W: viewport.width, H: viewport.height, pages: pdf.numPages, notes: [...play.notes] };
  } finally { task.destroy(); }
}
