// vectorize/centerline.js — strokes along the middle of the lines of a black-and-white bitmap (pencil sketches,
// handwriting): the ink is thinned to one-pixel lines (Zhang–Suen), the lines are followed from end to end
// (or from crossing to crossing), and each one becomes a smooth curve (fit.js, the same fitting as the Pen).
// The width of each stroke is twice the mean distance from its middle line to the paper. Ink too thick to be a line
// is handed back as a bitmap, to be traced as filled shapes.

import { strokeToNodes } from '../fit.js';

const N8 = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]; // clockwise from up

// how many separate groups the set neighbors of a pixel form (8-connected among themselves)
function ringParts(p) {
  const lab = [0, 1, 2, 3, 4, 5, 6, 7];
  const find = (i) => (lab[i] === i ? i : (lab[i] = find(lab[i])));
  const join = (i, j) => { if (p[i] && p[j]) lab[find(i)] = find(j); };
  for (let k = 0; k < 8; k++) join(k, (k + 1) % 8); // ring neighbors touch
  for (const k of [0, 2, 4, 6]) join(k, (k + 2) % 8); // two side neighbors touch at a corner
  const roots = new Set();
  for (let k = 0; k < 8; k++) if (p[k]) roots.add(find(k));
  return roots.size;
}

// thins the ink to lines one pixel wide (keeps the topology); returns a new bitmap
export function thin(bm) {
  const { w, h } = bm, a = Uint8Array.from(bm.data);
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? a[y * w + x] : 0);
  // only pixels on the edge of the ink can go: start with those, then the neighbors of each pixel that went
  let edge = [];
  const queued = new Uint8Array(w * h);
  const p = new Uint8Array(8);
  const look = (x, y) => { for (let k = 0; k < 8; k++) p[k] = at(x + N8[k][0], y + N8[k][1]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!a[y * w + x]) continue;
    look(x, y);
    if (p.includes(0)) { edge.push(y * w + x); queued[y * w + x] = 1; }
  }
  const kill = [];
  for (let changed = true; changed;) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      kill.length = 0;
      for (const i of edge) {
        if (!a[i]) continue;
        const x = i % w, y = (i - x) / w;
        look(x, y); // p2..p9 of the usual description
        const b = p[0] + p[1] + p[2] + p[3] + p[4] + p[5] + p[6] + p[7];
        if (b < 2 || b > 6) continue;
        let t = 0;
        for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) & 7]) t++;
        if (t !== 1) continue;
        if (step === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
        kill.push(i);
      }
      if (!kill.length) continue;
      changed = true;
      for (const i of kill) a[i] = 0;
      // the next round looks at the pixels left on the edge and the newly uncovered ones
      const next = [];
      for (const i of edge) { queued[i] = 0; if (a[i]) { next.push(i); queued[i] = 1; } }
      for (const i of kill) {
        const x = i % w, y = (i - x) / w;
        for (const [dx, dy] of N8) {
          const xx = x + dx, yy = y + dy, j = yy * w + xx;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && a[j] && !queued[j]) { queued[j] = 1; next.push(j); }
        }
      }
      edge = next;
    }
  }
  // the thinned lines can still be two pixels wide at diagonal steps; remove every pixel that sits in the inner
  // corner of a step (two perpendicular side neighbors) when its neighbors stay connected without it
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!a[y * w + x]) continue;
    const p = N8.map(([dx, dy]) => at(x + dx, y + dy));
    if (!((p[0] && p[2]) || (p[2] && p[4]) || (p[4] && p[6]) || (p[6] && p[0]))) continue;
    if (p.reduce((s, v) => s + v, 0) < 2 || ringParts(p) !== 1) continue;
    a[y * w + x] = 0;
  }
  return { w, h, data: a };
}

// distance (in pixels, chamfer 3-4) from each ink pixel to the nearest paper
function distances(bm) {
  const { w, h, data } = bm, D = new Float32Array(w * h), BIG = 1e9;
  for (let i = 0; i < D.length; i++) D[i] = data[i] ? BIG : 0;
  const get = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? D[y * w + x] : 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!D[i]) continue;
    D[i] = Math.min(D[i], get(x - 1, y) + 3, get(x, y - 1) + 3, get(x - 1, y - 1) + 4, get(x + 1, y - 1) + 4);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (!D[i]) continue;
    D[i] = Math.min(D[i], get(x + 1, y) + 3, get(x, y + 1) + 3, get(x + 1, y + 1) + 4, get(x - 1, y + 1) + 4);
  }
  for (let i = 0; i < D.length; i++) D[i] /= 3;
  return D;
}

// the thin lines as point lists (pixel centers), each with its mean distance to the paper
function lines(sk, D) {
  const { w, h, data } = sk;
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] === 1;
  const deg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) deg[y * w + x] = N8.reduce((s, [dx, dy]) => s + (on(x + dx, y + dy) ? 1 : 0), 0);
  const isNode = (i) => deg[i] !== 2;
  const seen = new Uint8Array(w * h), usedPair = new Set();
  const out = [];
  const walk = (x0, y0, x1, y1) => { // from node (x0, y0) through (x1, y1) until a node or back to the start
    const pts = [[x0, y0]];
    let px = x0, py = y0, x = x1, y = y1;
    for (;;) {
      pts.push([x, y]);
      const i = y * w + x;
      if (isNode(i) || (x === x0 && y === y0)) break;
      seen[i] = 1;
      let nx = -1, ny = -1;
      for (const [dx, dy] of N8) {
        const qx = x + dx, qy = y + dy;
        if (!on(qx, qy) || (qx === px && qy === py)) continue;
        const j = qy * w + qx;
        if (seen[j] && !(qx === x0 && qy === y0)) continue;
        nx = qx; ny = qy;
        if (!(Math.abs(dx) && Math.abs(dy))) break; // prefer a side neighbor
      }
      if (nx < 0) break;
      px = x; py = y; x = nx; y = ny;
    }
    return pts;
  };
  const pairKey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!data[i] || !isNode(i)) continue;
    if (!deg[i]) { out.push([[x, y], [x, y]]); continue; } // a lone dot
    for (const [dx, dy] of N8) {
      const qx = x + dx, qy = y + dy;
      if (!on(qx, qy)) continue;
      const j = qy * w + qx;
      if (isNode(j)) { // two nodes side by side: one short line, once
        const key = pairKey(i, j);
        if (!usedPair.has(key)) { usedPair.add(key); out.push([[x, y], [qx, qy]]); }
        continue;
      }
      if (seen[j]) continue;
      const pts = walk(x, y, qx, qy);
      out.push(pts);
    }
  }
  // closed loops with no node (circles)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!data[i] || seen[i] || isNode(i)) continue;
    seen[i] = 1;
    const next = N8.map(([dx, dy]) => [x + dx, y + dy]).find(([qx, qy]) => on(qx, qy));
    if (!next) continue;
    const pts = walk(x, y, next[0], next[1]);
    pts.closed = true;
    out.push(pts);
  }
  return out.map((pts) => {
    const ds = pts.map(([x, y]) => D[y * w + x]).sort((a, b) => a - b);
    const ends = [pts[0], pts[pts.length - 1]].map(([x, y]) => (pts.closed ? 2 : deg[y * w + x] > 2 ? 1 : 0));
    // (the middle distance: crossings, where the ink is thicker, don't count much)
    return { pts: pts.map(([x, y]) => [x + 0.5, y + 0.5]), r: ds[ds.length >> 1], closed: !!pts.closed, joined: ends[0] + ends[1] };
  }).filter(Boolean);
}

// a line's points eased (a running mean of 5; ends stay), so pixel steps don't become wiggles
function ease(P, closed) {
  if (P.length < 5) return P;
  const n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i < 1 || i > n - 2)) { out.push(P[i]); continue; }
    let sx = 0, sy = 0, c = 0;
    for (let k = -2; k <= 2; k++) {
      let j = i + k;
      if (closed) j = (j + n - 1) % (n - 1); // (the last point repeats the first)
      else j = Math.max(0, Math.min(n - 1, j));
      sx += P[j][0]; sy += P[j][1]; c++;
    }
    out.push([sx / c, sy / c]);
  }
  if (closed) out[n - 1] = out[0];
  return out;
}

// the bitmap -> strokes { nodes (bezier nodes, pixel coordinates), closed, width }. minLen: shorter lines are dropped;
// tol: how far (px) the curve may stray from the thin line
export function centerlines(bm, { minLen = 4, tol = 1, maxWidth = Infinity } = {}) {
  const D = distances(bm), out = [];
  // ink thicker than maxWidth is no line (a dark area of a photo, a filled shape): it is left to be traced as a filled
  // outline (`thick`), with everything within that half width of its core, and the lines stop at its edge
  let lineInk = bm, thick = null;
  const R = maxWidth / 2;
  if (Number.isFinite(R)) {
    const core = { w: bm.w, h: bm.h, data: new Uint8Array(bm.data.length) };
    let any = false;
    for (let i = 0; i < D.length; i++) if (D[i] >= R) { core.data[i] = 1; any = true; }
    if (any) {
      // distance from the core (through anything), by the same chamfer transform on the inverted core
      const notCore = { w: bm.w, h: bm.h, data: core.data.map((v) => 1 - v) }, Dc = distances(notCore);
      thick = { w: bm.w, h: bm.h, data: new Uint8Array(bm.data.length) };
      lineInk = { w: bm.w, h: bm.h, data: Uint8Array.from(bm.data) };
      for (let i = 0; i < D.length; i++) if (bm.data[i] && Dc[i] <= R + 1) { thick.data[i] = 1; lineInk.data[i] = 0; }
    }
  }
  const sk = thin(lineInk), all = lines(sk, D);
  // one width for lines of about the same thickness: the middle of them all (a thicker line keeps its own)
  const rs = all.map((l) => l.r).sort((a, b) => a - b), mid = rs.length ? rs[rs.length >> 1] : 1;
  for (const l of all) {
    let len = 0;
    for (let i = 1; i < l.pts.length; i++) len += Math.hypot(l.pts[i][0] - l.pts[i - 1][0], l.pts[i][1] - l.pts[i - 1][1]);
    // short loose bits go (spots, and the little spurs thinning leaves at the ends of thick lines); a short piece
    // between two crossings stays, or the line would have a gap
    if (len < minLen && l.joined < 2) continue;
    const r = len < minLen || Math.abs(l.r - mid) < 0.35 * mid ? mid : l.r;
    const P = ease(l.pts, l.closed);
    let nodes = len > 0 ? strokeToNodes(P.flat(), tol) : null;
    if (!nodes) { const [x, y] = P[0]; nodes = [x, y, x, y, x, y, x + 0.01, y, x + 0.01, y, x + 0.01, y]; }
    let closed = l.closed;
    if (closed && nodes.length >= 18) {
      // the last point repeats the first: drop it (its incoming handle moves to the first)
      const k = nodes.length - 6;
      if (Math.hypot(nodes[k] - nodes[0], nodes[k + 1] - nodes[1]) < 1e-6) { nodes[2] = nodes[k + 2]; nodes[3] = nodes[k + 3]; nodes = nodes.slice(0, k); }
    } else closed = false;
    out.push({ nodes, closed, width: Math.max(1, 2 * r - 1) });
  }
  out.thick = thick;
  return out;
}
