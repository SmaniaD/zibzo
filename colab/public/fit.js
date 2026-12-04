// zibzo — turning a pen stroke (hundreds of points) into a Bézier curve with
// few points, so it can be edited. It is Schneider's classic method ("An algorithm for
// automatically fitting digitized curves", Graphics Gems, 1990): tries a single cubic; if
// the error exceeds the tolerance, splits at the worst point and tries again on each half. Before that
// the stroke is cut at the corners (abrupt direction changes), so they stay sharp.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0]; };

const bez = (b, t) => {
  const s = 1 - t;
  return [
    s * s * s * b[0][0] + 3 * s * s * t * b[1][0] + 3 * s * t * t * b[2][0] + t * t * t * b[3][0],
    s * s * s * b[0][1] + 3 * s * s * t * b[1][1] + 3 * s * t * t * b[2][1] + t * t * t * b[3][1],
  ];
};

function chord(d, first, last) {
  const u = [0];
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + len(sub(d[i], d[i - 1])));
  const total = u[u.length - 1] || 1;
  return u.map((v) => v / total);
}

// the best cubic (least squares) with the ends and the end directions fixed
function generate(d, first, last, u, t1, t2) {
  const p0 = d[first], p3 = d[last], n = last - first + 1;
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < n; i++) {
    const t = u[i], s = 1 - t, b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
    const a0 = mul(t1, b1), a1 = mul(t2, b2);
    c00 += dot(a0, a0); c01 += dot(a0, a1); c11 += dot(a1, a1);
    const tmp = sub(d[first + i], add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
    x0 += dot(a0, tmp); x1 += dot(a1, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let al = Math.abs(det) > 1e-12 ? (x0 * c11 - x1 * c01) / det : 0, ar = Math.abs(det) > 1e-12 ? (c00 * x1 - c01 * x0) / det : 0;
  const seg = len(sub(p3, p0)), eps = 1e-6 * seg;
  if (al < eps || ar < eps || al > seg * 3 || ar > seg * 3) al = ar = seg / 3; // unstable math: handles of one third
  return [p0, add(p0, mul(t1, al)), add(p3, mul(t2, ar)), p3];
}

function maxError(d, first, last, b, u) {
  let worst = 0, at = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i++) {
    const e = sub(bez(b, u[i - first]), d[i]), dist = dot(e, e);
    if (dist >= worst) { worst = dist; at = i; }
  }
  return [worst, at];
}

// approximates each parameter to the nearest point on the curve (one Newton step)
function reparam(d, first, last, u, b) {
  const q1 = [0, 1, 2].map((i) => mul(sub(b[i + 1], b[i]), 3)), q2 = [0, 1].map((i) => mul(sub(q1[i + 1], q1[i]), 2));
  return u.map((t, i) => {
    const s = 1 - t, p = bez(b, t);
    const d1 = add(add(mul(q1[0], s * s), mul(q1[1], 2 * s * t)), mul(q1[2], t * t)), d2 = add(mul(q2[0], s), mul(q2[1], t));
    const diff = sub(p, d[first + i]), den = dot(d1, d1) + dot(diff, d2);
    return Math.abs(den) < 1e-12 ? t : Math.min(1, Math.max(0, t - dot(diff, d1) / den));
  });
}

function fitCubic(d, first, last, t1, t2, err, out, depth = 0) {
  if (last - first === 1) {
    const k = len(sub(d[last], d[first])) / 3;
    out.push([d[first], add(d[first], mul(t1, k)), add(d[last], mul(t2, k)), d[last]]);
    return;
  }
  let u = chord(d, first, last), b = generate(d, first, last, u, t1, t2), [e, split] = maxError(d, first, last, b, u);
  if (e < err) { out.push(b); return; }
  if (e < err * 16) {
    for (let i = 0; i < 4; i++) {
      u = reparam(d, first, last, u, b);
      b = generate(d, first, last, u, t1, t2);
      [e, split] = maxError(d, first, last, b, u);
      if (e < err) { out.push(b); return; }
    }
  }
  if (depth > 40) { out.push(b); return; }
  const tc = unit(sub(d[Math.max(first, split - 1)], d[Math.min(last, split + 1)]));
  fitCubic(d, first, split, t1, tc, err, out, depth + 1);
  fitCubic(d, split, last, mul(tc, -1), t2, err, out, depth + 1);
}

// stroke direction at one end, looking a few points ahead so the jitter doesn't throw
function endTangent(d, at, dir, reach) {
  let i = at + dir;
  while (i + dir >= 0 && i + dir < d.length && len(sub(d[i], d[at])) < reach) i += dir;
  return unit(sub(d[i], d[at]));
}

// Returns the curve's nodes: [x, y, incoming handle x, y, outgoing handle x, y] per point, in the
// same format as "bezier" objects. `flat` = [x0, y0, x1, y1, ...]; `tol` = accepted error.
export function strokeToNodes(flat, tol = 1.5) {
  const d = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const p = [flat[i], flat[i + 1]];
    if (!d.length || len(sub(p, d[d.length - 1])) > 1e-6) d.push(p); // no repeated points
  }
  if (d.length < 2) return null;
  // corners: where the direction turns more than ~60° from one side of the point to the other
  const reach = Math.max(tol * 4, 6), cuts = [0];
  for (let i = 1; i < d.length - 1; i++) {
    if (len(sub(d[i], d[cuts[cuts.length - 1]])) < reach) continue;
    if (len(sub(d[d.length - 1], d[i])) < reach) break;
    const a = endTangent(d, i, -1, reach), b = endTangent(d, i, 1, reach);
    if (dot(a, b) > -0.5) { // the two sides should point in opposite directions; here they don't
      // within the corner, the sharpest point stays
      let best = i, sharp = dot(a, b);
      for (let j = i + 1; j < d.length - 1 && len(sub(d[j], d[i])) < reach; j++) {
        const s = dot(endTangent(d, j, -1, reach), endTangent(d, j, 1, reach));
        if (s > sharp) { sharp = s; best = j; }
      }
      cuts.push(best);
      i = best;
    }
  }
  cuts.push(d.length - 1);
  const segs = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const a = cuts[c], b = cuts[c + 1];
    if (b <= a) continue;
    const piece = d.slice(a, b + 1);
    fitCubic(piece, 0, piece.length - 1, endTangent(piece, 0, 1, reach), endTangent(piece, piece.length - 1, -1, reach), tol * tol, segs);
  }
  if (!segs.length) return null;
  const nodes = [];
  segs.forEach((s, i) => {
    const inn = i ? segs[i - 1][2] : s[0];
    nodes.push(s[0][0], s[0][1], inn[0], inn[1], s[1][0], s[1][1]);
  });
  const last = segs[segs.length - 1];
  nodes.push(last[3][0], last[3][1], last[2][0], last[2][1], last[3][0], last[3][1]);
  return nodes;
}

// ---- Simplify: fewer points, same shape
// Removes points from a Bézier curve ("bezier" nodes, 6 numbers per point) while every part of the
// new curve stays within `tol` of the original one. Greedy: at each step the point whose removal
// changes the shape least goes, and its two segments become one cubic that keeps the end points and
// the original directions there (so corners stay corners and the points left don't move). The error
// is always measured against the original curve, so it doesn't pile up.
// parts: points per outline (shapes with holes), as in "bezier" objects. Returns { nodes, parts, removed }.
const SAMPLES = 16; // samples per original segment
const P = (W, k, at) => [W[6 * k + at], W[6 * k + at + 1]];
const near0 = (v) => len(v) < 1e-9;

function distToPolyline(p, d) {
  let best = Infinity;
  for (let i = 0; i + 1 < d.length; i++) {
    const a = d[i], ab = sub(d[i + 1], a), l2 = dot(ab, ab);
    const t = l2 > 1e-18 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / l2)) : 0;
    best = Math.min(best, len(sub(p, add(a, mul(ab, t)))));
  }
  return best;
}

// largest distance between the cubic b and the samples d, both ways (worst case of the two);
// stops early (with a value over `stop`) once it is clearly too big
function spanError(d, u, b, stop = Infinity) {
  let e = 0;
  for (let i = 0; i < d.length; i++) e = Math.max(e, len(sub(bez(b, u[i]), d[i])));
  for (let k = 1; k < 32 && e <= stop; k++) e = Math.max(e, distToPolyline(bez(b, k / 32), d));
  return e;
}

function simplifyRing(W, s, c, closed, tol) {
  const N = (k) => s + (((k % c) + c) % c); // node index in W
  const segs = closed ? c : c - 1;
  // samples of each original segment k (from point k to point k+1), without its last point
  const samp = [];
  for (let k = 0; k < segs; k++) {
    const b = [P(W, N(k), 0), P(W, N(k), 4), P(W, N(k + 1), 2), P(W, N(k + 1), 0)], out = [];
    for (let j = 0; j < SAMPLES; j++) out.push(bez(b, j / SAMPLES));
    samp.push(out);
  }
  // the original directions leaving and arriving at each point (the first control point that differs)
  const outDir = [], inDir = [];
  for (let k = 0; k < c; k++) {
    const A = P(W, N(k), 0);
    if (closed || k < c - 1) { const o = [P(W, N(k), 4), P(W, N(k + 1), 2), P(W, N(k + 1), 0)].find((q) => !near0(sub(q, A))); outDir[k] = o ? unit(sub(o, A)) : null; }
    if (closed || k > 0) { const o = [P(W, N(k), 2), P(W, N(k - 1), 4), P(W, N(k - 1), 0)].find((q) => !near0(sub(q, A))); inDir[k] = o ? unit(sub(o, A)) : null; }
  }
  // current curve: linked list of the points left, with their handles
  const prev = [], next = [], hin = [], hout = [], alive = new Array(c).fill(true);
  for (let k = 0; k < c; k++) {
    prev[k] = closed ? (k + c - 1) % c : k - 1;
    next[k] = closed ? (k + 1) % c : k + 1 < c ? k + 1 : -1;
    hin[k] = P(W, N(k), 2); hout[k] = P(W, N(k), 4);
  }
  let count = c;
  const minCount = closed ? 3 : 2;
  // the best single cubic from point p to point q, replacing everything between them
  const merge = (p, q) => {
    const d = [];
    for (let k = p; k !== q; k = (k + 1) % c) d.push(...samp[k]);
    const A = P(W, N(p), 0), B = P(W, N(q), 0);
    d.push(B);
    let u = chord(d, 0, d.length - 1);
    // a straight segment (handles on the points) when everything lies on the line from A to B
    const straight = [A, A, B, B], line = [A, B];
    let es = 0;
    for (const q of d) es = Math.max(es, distToPolyline(q, line));
    for (let k = 1; k < 32 && es <= tol; k++) es = Math.max(es, distToPolyline(add(A, mul(sub(B, A), k / 32)), d));
    if (es <= tol) return { e: es, b: straight };
    const t1 = outDir[p], t2 = inDir[q];
    if (!t1 || !t2) return null;
    const stop = tol * 8;
    let b = generate(d, 0, d.length - 1, u, t1, t2), e = spanError(d, u, b, stop);
    for (let it = 0; it < 4 && e > tol * 0.5 && e <= stop; it++) {
      u = reparam(d, 0, d.length - 1, u, b);
      const b2 = generate(d, 0, d.length - 1, u, t1, t2), e2 = spanError(d, u, b2, stop);
      if (e2 >= e) break;
      b = b2; e = e2;
    }
    return { e, b };
  };
  const cost = [];
  const evaluate = (j) => {
    cost[j] = null;
    if (!alive[j] || count <= minCount || prev[j] < 0 || next[j] < 0) return;
    const m = merge(prev[j], next[j]);
    if (m && m.e <= tol) cost[j] = m;
  };
  for (let k = 0; k < c; k++) evaluate(k);
  for (;;) {
    let j = -1;
    for (let k = 0; k < c; k++) if (cost[k] && (j < 0 || cost[k].e < cost[j].e)) j = k;
    if (j < 0) break;
    const { b } = cost[j], p = prev[j], q = next[j];
    hout[p] = b[1]; hin[q] = b[2];
    alive[j] = false; cost[j] = null; count--;
    next[p] = q; prev[q] = p;
    if (count <= minCount) break;
    evaluate(p); evaluate(q);
  }
  const out = [];
  let k = 0;
  while (!alive[k]) k++;
  for (let n = 0; n < count; n++, k = next[k]) out.push(...P(W, N(k), 0), ...hin[k], ...hout[k]);
  return out;
}

export function simplifyNodes(W, closed, parts, tol = 0.5) {
  const count = W.length / 6;
  const rings = Array.isArray(parts) && parts.length > 1 && parts.reduce((a, b) => a + b, 0) === count
    ? parts.map((c, i) => ({ s: parts.slice(0, i).reduce((a, b) => a + b, 0), c })) : [{ s: 0, c: count }];
  const nodes = [], newParts = [];
  for (const { s, c } of rings) {
    const r = c >= (closed ? 4 : 3) ? simplifyRing(W, s, c, !!closed, tol) : W.slice(6 * s, 6 * (s + c));
    nodes.push(...r);
    newParts.push(r.length / 6);
  }
  return { nodes, parts: rings.length > 1 ? newParts : parts, removed: count - nodes.length / 6 };
}
