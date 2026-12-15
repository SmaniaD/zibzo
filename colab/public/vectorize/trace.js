// vectorize/trace.js — the outlines of a black-and-white bitmap as smooth curves.
//
// Written for zibzo from the description of the method in P. Selinger, "Potrace: a polygon-based
// tracing algorithm" (2003). No code of the Potrace program is used. The four steps:
//   1. decompose: walk around every black region along the pixel edges (closed paths of unit steps).
//      After each path, the pixels inside it are inverted, so holes and islands come out as paths of
//      their own (alternating sign). Paths with area <= turdsize are dropped.
//   2. polygon: the polygon with fewest sides whose sides stay close to the path ("straight" pieces),
//      ties broken by the smallest distance to the path; then each corner is moved, within half a pixel,
//      to where the lines fitted to its two sides meet best.
//   3. curve: the polygon becomes a chain of Bézier pieces between the middles of its sides; a vertex that
//      is too sharp (alpha >= alphamax) stays a corner.
//   4. optimize: runs of curve pieces that bend the same way are joined into fewer Béziers when the result
//      stays within opttolerance pixels of the original.
//
// Input bitmap: { w, h, data } with data[y * w + x] = 1 for ink (y grows downwards). Output: shapes,
// each { subs, area } in pixel coordinates, in the middle form of import/common.js:
//   sub = { pts: [[x, y]], segs: [[c1x, c1y, c2x, c2y, x, y]...], closed: true }
// The first sub is the outer edge, the rest are its holes, turned the other way (non-zero fill).

export const TRACE_DEFAULTS = { turdsize: 2, turnpolicy: 'minority', alphamax: 1, opticurve: true, opttolerance: 0.2 };

// ---------------------------------------------------------------- 1. paths around the black regions

// the four-ring "majority" test around a vertex: true when black wins in the nearest square ring that has a winner
function blackMajority(src, w, h, x, y) {
  const at = (px, py) => (px >= 0 && py >= 0 && px < w && py < h && src[py * w + px] ? 1 : -1);
  for (let r = 2; r < 5; r++) {
    let ct = 0;
    // the pixels on the border of the 2r x 2r square of pixels around the vertex (x, y)
    for (let a = -r; a < r; a++) {
      ct += at(x + a, y - r) + at(x + a, y + r - 1); // top and bottom rows
      if (a > -r && a < r - 1) ct += at(x - r, y + a) + at(x + r - 1, y + a); // left and right columns (corners counted once)
    }
    if (ct > 0) return true;
    if (ct < 0) return false;
  }
  return false;
}

// turn right at an ambiguous vertex (two black pixels touching only at their corners)?
function turnRight(policy, sign, src, w, h, x, y) {
  switch (policy) {
    case 'right': return true;
    case 'left': return false;
    case 'black': return sign > 0; // turning right joins the pixels of the current ink
    case 'white': return sign < 0;
    case 'majority': return blackMajority(src, w, h, x, y) === sign > 0;
    default: return blackMajority(src, w, h, x, y) !== sign > 0; // 'minority'
  }
}

// one closed path along pixel edges from the top-left corner of pixel (x0, y0), ink kept on the left.
// Returns { xs, ys } (vertices; the last step goes back to the first) and the enclosed area in pixels.
function followPath(bits, src, w, h, x0, y0, sign, policy) {
  const ink = (px, py) => px >= 0 && py >= 0 && px < w && py < h && bits[py * w + px] === 1;
  const xs = [], ys = [];
  let x = x0, y = y0, dx = 0, dy = 1, area = 0;
  for (;;) {
    xs.push(x); ys.push(y);
    x += dx; y += dy;
    area += x * dy; // sum of x dy over the vertical steps: the enclosed area (with a sign)
    if (x === x0 && y === y0) break;
    // the two pixels ahead: on the left (lx, ly) = (dy, -dx) and on the right of the direction
    const lx = dy, ly = -dx;
    const L = ink(x + ((dx + lx - 1) >> 1), y + ((dy + ly - 1) >> 1));
    const R = ink(x + ((dx - lx - 1) >> 1), y + ((dy - ly - 1) >> 1));
    let right;
    if (R && !L) right = turnRight(policy, sign, src, w, h, x, y);
    else if (R) right = true; // both black: the edge turns right
    else if (!L) right = false; // both white: the edge turns left
    else continue; // ink on the left, paper on the right: straight on
    if (right) { const t = dx; dx = -dy; dy = t; } else { const t = dx; dx = dy; dy = -t; }
  }
  return { xs, ys, area: Math.abs(area) };
}

// inverts the pixels inside a path (each vertical step flips its row from there to the right)
function invertInside(bits, w, xs, ys) {
  let maxx = 0;
  for (const x of xs) if (x > maxx) maxx = x;
  const n = xs.length;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    if (xs[i] !== xs[j]) continue;
    const row = Math.min(ys[i], ys[j]) * w;
    for (let x = xs[i]; x < maxx; x++) bits[row + x] ^= 1;
  }
}

// all the paths of the bitmap: { xs, ys, sign (+1 black region, -1 hole), area, sx, sy (first pixel) }
export function decompose(bm, { turdsize = 2, turnpolicy = 'minority' } = {}) {
  const { w, h } = bm, src = bm.data, bits = Uint8Array.from(src, (v) => (v ? 1 : 0));
  const paths = [];
  let at = 0;
  for (;;) {
    const i = bits.indexOf(1, at);
    if (i < 0) break;
    at = i; // (every pixel before it is white and stays white: the paths found later lie below or to the right)
    const x = i % w, y = (i - x) / w, sign = src[i] ? 1 : -1;
    const p = followPath(bits, src, w, h, x, y, sign, turnpolicy);
    invertInside(bits, w, p.xs, p.ys);
    if (p.area > turdsize) paths.push({ ...p, sign, sx: x, sy: y });
  }
  return paths;
}

// ---------------------------------------------------------------- 2. the optimal polygon

const cross = (ax, ay, bx, by) => ax * by - ay * bx;

// prefix sums of x, y, x², xy, y² (coordinates taken from the first vertex), for any cyclic range
function sumsOf(xs, ys) {
  const n = xs.length, s = new Float64Array(5 * (n + 1)), x0 = xs[0], y0 = ys[0];
  for (let i = 0; i < n; i++) {
    const x = xs[i] - x0, y = ys[i] - y0, k = 5 * i;
    s[k + 5] = s[k] + x; s[k + 6] = s[k + 1] + y; s[k + 7] = s[k + 2] + x * x; s[k + 8] = s[k + 3] + x * y; s[k + 9] = s[k + 4] + y * y;
  }
  // sums over the vertices i..j (absolute indices, i <= j, may go round more than once)
  const upto = (a, out) => { // sums of the vertices before a
    const q = Math.floor(a / n), r = a - q * n;
    for (let c = 0; c < 5; c++) out[c] = s[5 * r + c] + q * s[5 * n + c];
  };
  const A = new Float64Array(5), B = new Float64Array(5);
  return (i, j) => { upto(j + 1, B); upto(i, A); return [B[0] - A[0], B[1] - A[1], B[2] - A[2], B[3] - A[3], B[4] - A[4], j - i + 1]; };
}

// lon[i]: the farthest k (absolute index, i < k < i + n) such that the path from vertex i to vertex k is straight:
// it does not go in all four directions, and one line from vertex i passes within 1 (in both x and y) of every vertex
function straightReach(xs, ys) {
  const n = xs.length, lon = new Int32Array(n);
  const dirOf = (k) => { // the direction of the step from vertex k: 0 right, 1 down, 2 left, 3 up
    const a = k % n, b = (k + 1) % n, dx = xs[b] - xs[a], dy = ys[b] - ys[a];
    return dx > 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3;
  };
  const dirs = new Uint8Array(n);
  for (let k = 0; k < n; k++) dirs[k] = dirOf(k);
  for (let i = 0; i < n; i++) {
    let seen = 0, c0x = 0, c0y = 0, c1x = 0, c1y = 0, k = i;
    for (;;) {
      seen |= 1 << dirs[k % n];
      if (seen === 15 || k + 1 >= i + n) break; // the next vertex would make it go every way (or round the whole path)
      const m = (k + 1) % n, cx = xs[m] - xs[i], cy = ys[m] - ys[i];
      // the next vertex must be in the cone of directions allowed so far
      if (cross(c0x, c0y, cx, cy) < 0 || cross(c1x, c1y, cx, cy) > 0) break;
      k++;
      if (Math.abs(cx) <= 1 && Math.abs(cy) <= 1) continue; // its square holds the start: no new limit
      // the square of half-side 1 around it: the directions through it lie between two of its corners
      let rx = 0, ry = 0, qx = 0, qy = 0, first = true;
      for (const [ox, oy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const px = cx + ox, py = cy + oy;
        if (first) { rx = qx = px; ry = qy = py; first = false; continue; }
        if (cross(rx, ry, px, py) < 0) { rx = px; ry = py; } // the most clockwise corner
        if (cross(qx, qy, px, py) > 0) { qx = px; qy = py; } // the most counterclockwise corner
      }
      if (cross(c0x, c0y, rx, ry) >= 0) { c0x = rx; c0y = ry; }
      if (cross(c1x, c1y, qx, qy) <= 0) { c1x = qx; c1y = qy; }
      if (cross(c0x, c0y, c1x, c1y) < 0) break; // no direction is left
    }
    lon[i] = k;
  }
  return lon;
}

// the polygon with fewest sides (ties: least squared distance to the path), as vertex indices (0 is always one)
function bestPolygon(xs, ys, sums) {
  const n = xs.length, lon = straightReach(xs, ys);
  // a side from vertex i to vertex j is allowed when the path one step wider on both ends is straight
  const reach = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const before = (i + n - 1) % n, l = lon[before] + (before > i ? -n : 0); // in the same turn as i
    reach[i] = Math.max(i + 1, l - 1);
  }
  const x0 = xs[0], y0 = ys[0];
  const penalty = (i, j) => {
    const [sx, sy, sxx, sxy, syy, m] = sums(i, j);
    const ax = xs[i % n] - x0, ay = ys[i % n] - y0, ex = xs[j % n] - x0 - ax, ey = ys[j % n] - y0 - ay;
    const c = ax * ey - ay * ex; // squared distances (times |e|²) of the vertices to the line from i to j
    const s2 = ey * ey * sxx - 2 * ex * ey * sxy + ex * ex * syy - 2 * c * (ey * sx - ex * sy) + m * c * c;
    return Math.sqrt(Math.max(0, s2) / m);
  };
  const cnt = new Int32Array(n + 1).fill(1 << 30), pen = new Float64Array(n + 1), prev = new Int32Array(n + 1);
  cnt[0] = 0;
  for (let i = 0; i < n; i++) {
    if (cnt[i] >= 1 << 30) continue;
    const top = Math.min(reach[i], n);
    for (let j = i + 1; j <= top; j++) {
      const c = cnt[i] + 1;
      if (c > cnt[j]) continue;
      const p = pen[i] + penalty(i, j);
      if (c < cnt[j] || p < pen[j]) { cnt[j] = c; pen[j] = p; prev[j] = i; }
    }
  }
  const idx = [];
  for (let j = n; j > 0; j = prev[j]) idx.push(prev[j]);
  idx.reverse();
  return idx;
}

// the line that best fits the vertices i..j: its middle point and unit direction
function fitLine(sums, i, j, x0, y0) {
  const [sx, sy, sxx, sxy, syy, m] = sums(i, j);
  const cx = sx / m, cy = sy / m;
  const a = sxx / m - cx * cx, b = sxy / m - cx * cy, c = syy / m - cy * cy;
  // the larger eigenvector of [[a, b], [b, c]]
  const l = (a + c) / 2 + Math.sqrt(((a - c) / 2) ** 2 + b * b);
  let dx = b, dy = l - a;
  if (Math.abs(a - l) < Math.abs(c - l)) { dx = l - c; dy = b; }
  const d = Math.hypot(dx, dy);
  if (d < 1e-12) { dx = 1; dy = 0; } else { dx /= d; dy /= d; }
  return { cx: cx + x0, cy: cy + y0, dx, dy };
}

// moves each polygon corner within half a pixel of its path vertex, to where it is closest (least squares) to the
// lines fitted to its two sides
function adjustVertices(xs, ys, sums, idx) {
  const n = xs.length, m = idx.length, x0 = xs[0], y0 = ys[0];
  const lines = idx.map((a, k) => { let b = idx[(k + 1) % m]; if (b <= a) b += n; return fitLine(sums, a, b, x0, y0); });
  const out = [];
  for (let k = 0; k < m; k++) {
    // f(v) = sum over the two lines of (normal . (v - c))²  =  v'Av + 2b'v + c
    let A00 = 0, A01 = 0, A11 = 0, b0 = 0, b1 = 0, cc = 0;
    for (const L of [lines[(k + m - 1) % m], lines[k]]) {
      const nx = -L.dy, ny = L.dx, d = -(nx * L.cx + ny * L.cy);
      A00 += nx * nx; A01 += nx * ny; A11 += ny * ny; b0 += nx * d; b1 += ny * d; cc += d * d;
    }
    const f = (x, y) => A00 * x * x + 2 * A01 * x * y + A11 * y * y + 2 * b0 * x + 2 * b1 * y + cc;
    const px = xs[idx[k]], py = ys[idx[k]];
    const det = A00 * A11 - A01 * A01;
    if (det > 1e-9) {
      const x = (-A11 * b0 + A01 * b1) / det, y = (A01 * b0 - A00 * b1) / det;
      if (Math.abs(x - px) <= 0.5 && Math.abs(y - py) <= 0.5) { out.push([x, y]); continue; }
    }
    // the best point on the square's border (f is convex: the minimum is there when it is not inside)
    let best = null, bv = Infinity;
    const take = (x, y) => { const v = f(x, y); if (v < bv) { bv = v; best = [x, y]; } };
    for (const s of [-0.5, 0.5]) {
      const x = px + s, y = py + s;
      if (A11 > 1e-12) take(x, Math.min(py + 0.5, Math.max(py - 0.5, -(A01 * x + b1) / A11)));
      if (A00 > 1e-12) take(Math.min(px + 0.5, Math.max(px - 0.5, -(A01 * y + b0) / A00)), y);
      take(px + s, py - 0.5); take(px + s, py + 0.5);
    }
    out.push(best || [px, py]);
  }
  return out;
}

// ---------------------------------------------------------------- 3. polygon -> Bézier pieces

// one piece per polygon vertex, from the middle of the side before it to the middle of the side after it:
// { a, v, b, corner, alpha } — a corner goes straight to v and on to b; otherwise a cubic with handles
// a + alpha (v - a) and b + alpha (v - b)
function smooth(V, alphamax) {
  const m = V.length, out = [];
  for (let k = 0; k < m; k++) {
    const p = V[(k + m - 1) % m], v = V[k], q = V[(k + 1) % m];
    const a = [(p[0] + v[0]) / 2, (p[1] + v[1]) / 2], b = [(v[0] + q[0]) / 2, (v[1] + q[1]) / 2];
    const ex = b[0] - a[0], ey = b[1] - a[1], L = Math.hypot(ex, ey);
    let alpha = 4 / 3;
    if (L > 1e-12) {
      const nx = -ey / L, ny = ex / L;
      const d = Math.abs(nx * (v[0] - a[0]) + ny * (v[1] - a[1])); // how far v sticks out from the line a-b
      const g = 0.5 * (Math.abs(nx) + Math.abs(ny)); // how far v's half-pixel square reaches towards that line
      // the curve's middle lies 3/4 alpha of the way from the line's middle to v: put it on the square's border
      alpha = d > g ? (4 / 3) * (1 - g / d) : 0;
    }
    if (alpha >= alphamax) out.push({ a, v, b, corner: true, alpha: 0 });
    else out.push({ a, v, b, corner: false, alpha: Math.min(1, Math.max(0.55, alpha)) });
  }
  return out;
}

const tri = (a, b, c) => ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2; // signed area
const bez = (p0, p1, p2, p3, t) => {
  const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
};
const ctrl = (P) => [P.a, [P.a[0] + P.alpha * (P.v[0] - P.a[0]), P.a[1] + P.alpha * (P.v[1] - P.a[1])], [P.b[0] + P.alpha * (P.v[0] - P.b[0]), P.b[1] + P.alpha * (P.v[1] - P.b[1])], P.b];

// distance from a point to a polyline's stretch from..to (indices of its points)
function distToPolyline(pt, poly, from = 0, to = poly.length - 1) {
  let best = Infinity, at = from;
  for (let i = Math.max(0, from); i < Math.min(to, poly.length - 1); i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[i + 1], ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey;
    const t = L2 ? Math.max(0, Math.min(1, ((pt[0] - ax) * ex + (pt[1] - ay) * ey) / L2)) : 0;
    const d = Math.hypot(pt[0] - ax - t * ex, pt[1] - ay - t * ey);
    if (d < best) { best = d; at = i; }
  }
  distToPolyline.at = at;
  return best;
}

// ---------------------------------------------------------------- 4. joining pieces

// pieces i..j (no corners, all bending the same way, less than half a turn) as one cubic, or null when it would stray
// more than `tol` from them. The new handles lie on the end tangents, placed so that the area under the curve is kept.
function joinPieces(P, i, j, tol) {
  const A = P[i], B = P[j];
  const t1 = [A.v[0] - A.a[0], A.v[1] - A.a[1]], t2 = [B.v[0] - B.b[0], B.v[1] - B.b[1]];
  const den = cross(t1[0], t1[1], t2[0], t2[1]);
  if (Math.abs(den) < 1e-12) return null;
  // where the two tangents meet
  const wx = B.b[0] - A.a[0], wy = B.b[1] - A.a[1];
  const s = cross(wx, wy, t2[0], t2[1]) / den, u = cross(wx, wy, t1[0], t1[1]) / den;
  if (!(s > 0 && u > 0)) return null;
  const O = [A.a[0] + s * t1[0], A.a[1] + s * t1[1]];
  // the area between the pieces and the chord a_i b_j
  let area = 0;
  for (let k = i; k <= j; k++) area += 0.3 * P[k].alpha * (4 - P[k].alpha) * tri(P[k].a, P[k].v, P[k].b) + tri(A.a, P[k].a, P[k].b);
  const T = tri(A.a, O, B.b);
  if (Math.abs(T) < 1e-12) return null;
  const r = area / (0.3 * T); // = alpha (4 - alpha)
  if (!(r >= 0 && r < 4)) return null;
  const alpha = 2 - Math.sqrt(4 - r);
  const c1 = [A.a[0] + alpha * (O[0] - A.a[0]), A.a[1] + alpha * (O[1] - A.a[1])];
  const c2 = [B.b[0] + alpha * (O[0] - B.b[0]), B.b[1] + alpha * (O[1] - B.b[1])];
  // how far it strays: points along the old pieces against the new curve
  const poly = [];
  for (let k = 0; k <= 48; k++) poly.push(bez(A.a, c1, c2, B.b, k / 48));
  let err = 0, near = 0;
  for (let k = i; k <= j; k++) {
    const [p0, p1, p2, p3] = ctrl(P[k]);
    for (const t of k === i ? [0.25, 0.5, 0.75] : [0, 0.25, 0.5, 0.75]) {
      // (the points go along the new curve in order: look near the last match first, everywhere only if that fails)
      const q = bez(p0, p1, p2, p3, t);
      let d = distToPolyline(q, poly, near - 2, near + 12);
      if (d > tol) d = distToPolyline(q, poly);
      near = distToPolyline.at;
      if (d > tol) return null;
      err += d * d;
    }
  }
  return { c1, c2, err };
}

// fewest Béziers (ties: least error) for a closed chain of pieces. Returns elements { kind: 'line'|'curve', ... }
function optimize(P, tol) {
  const m = P.length;
  // start right after a corner when there is one (a join never runs across the start)
  let s0 = 0;
  for (let k = 0; k < m; k++) if (P[k].corner) { s0 = (k + 1) % m; break; }
  const Q = P.slice(s0).concat(P.slice(0, s0));
  const turn = (k) => { // the signed turning angle at vertex k (between its two sides)
    const p = Q[k], ux = p.v[0] - p.a[0], uy = p.v[1] - p.a[1], vx = p.b[0] - p.v[0], vy = p.b[1] - p.v[1];
    return Math.atan2(cross(ux, uy, vx, vy), ux * vx + uy * vy);
  };
  const ang = Q.map((_, k) => turn(k));
  const cnt = new Int32Array(m + 1).fill(1 << 30), err = new Float64Array(m + 1), prev = new Int32Array(m + 1);
  const how = new Array(m + 1);
  cnt[0] = 0;
  for (let j = 1; j <= m; j++) {
    // the piece j-1 alone
    cnt[j] = cnt[j - 1] + 1; err[j] = err[j - 1]; prev[j] = j - 1; how[j] = null;
    if (Q[j - 1].corner) continue;
    let total = Math.abs(ang[j - 1]);
    for (let i = j - 2; i >= 0; i--) {
      const q = Q[i];
      if (q.corner || Math.sign(ang[i]) !== Math.sign(ang[j - 1]) || !ang[i]) break;
      total += Math.abs(ang[i]);
      if (total >= (179 / 180) * Math.PI) break;
      if (cnt[i] + 1 > cnt[j]) continue;
      const r = joinPieces(Q, i, j - 1, tol);
      if (!r) continue;
      if (cnt[i] + 1 < cnt[j] || err[i] + r.err < err[j]) { cnt[j] = cnt[i] + 1; err[j] = err[i] + r.err; prev[j] = i; how[j] = r; }
    }
  }
  const els = [];
  for (let j = m; j > 0; j = prev[j]) {
    const i = prev[j];
    if (how[j]) els.push({ kind: 'curve', a: Q[i].a, c1: how[j].c1, c2: how[j].c2, b: Q[j - 1].b });
    else els.push(pieceEl(Q[i]));
  }
  return els.reverse();
}
const pieceEl = (p) => (p.corner ? { kind: 'corner', a: p.a, v: p.v, b: p.b } : { kind: 'curve', a: p.a, c1: ctrl(p)[1], c2: ctrl(p)[2], b: p.b });

// elements -> a closed sub-path. Straight runs are merged: a side between two corners is one line.
const lineSeg = (a, b) => [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3, a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3, b[0], b[1]];
function toSub(els) {
  const segs = [], run = [];
  const addPt = (p) => { // a point of a straight run (the middle one goes when the three are in line)
    if (run.length >= 2) {
      const a = run[run.length - 2], b = run[run.length - 1];
      const c = cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]), dot = (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]);
      if (Math.abs(c) <= 1e-9 * (1 + (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2) && dot >= 0) run.pop();
    }
    run.push(p);
  };
  const flush = () => { for (let k = 1; k < run.length; k++) segs.push(lineSeg(run[k - 1], run[k])); run.length = 0; };
  const k0 = els.findIndex((e) => e.kind === 'curve');
  if (k0 < 0) { // only corners: a polygon through them
    for (const e of els) addPt(e.v);
    addPt(els[0].v);
    if (els.length > 2 && run.length > 2) { // the start itself may sit on a straight side
      const a = run[run.length - 2], b = run[0], c = run[1];
      if (Math.abs(cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1])) <= 1e-9 * (1 + (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2)) { run.shift(); run[run.length - 1] = run[0]; }
    }
    const start = run[0];
    flush();
    return { pts: [start.slice()], segs, closed: true };
  }
  // start with a curve: then no straight run is cut by the start
  const E = els.slice(k0).concat(els.slice(0, k0));
  for (const e of E) {
    if (e.kind === 'curve') { flush(); segs.push([e.c1[0], e.c1[1], e.c2[0], e.c2[1], e.b[0], e.b[1]]); continue; }
    if (!run.length) run.push(e.a);
    addPt(e.v); addPt(e.b);
  }
  flush();
  return { pts: [E[0].a.slice()], segs, closed: true };
}

// one path -> a sub-path (pixel coordinates)
export function tracePath(p, opt = {}) {
  const o = { ...TRACE_DEFAULTS, ...opt };
  const { xs, ys } = p, n = xs.length;
  const sums = sumsOf(xs, ys);
  let V;
  if (n < 8) V = xs.map((x, i) => [x, ys[i]]);
  else {
    const idx = bestPolygon(xs, ys, sums);
    V = idx.length >= 3 ? adjustVertices(xs, ys, sums, idx) : xs.map((x, i) => [x, ys[i]]);
  }
  const P = smooth(V, o.alphamax);
  const els = o.opticurve ? optimize(P, o.opttolerance) : P.map(pieceEl);
  return toSub(els);
}

// reverses a closed sub-path (for the holes)
export function reverseSub(s) {
  const P = [s.pts[0], ...s.segs.map((g) => [g[4], g[5]])], segs = [];
  for (let k = s.segs.length - 1; k >= 0; k--) { const g = s.segs[k], to = P[k]; segs.push([g[2], g[3], g[0], g[1], to[0], to[1]]); }
  return { pts: [P[P.length - 1].slice()], segs, closed: true };
}

// does the path (pixel edges) hold the point (px + 0.5, py + 0.5)? (counts its vertical edges to the left on that row)
function holds(p, px, py) {
  const { xs, ys } = p, n = xs.length;
  let inside = false;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    if (xs[i] === xs[j] && xs[i] <= px && Math.min(ys[i], ys[j]) === py) inside = !inside;
  }
  return inside;
}

// the whole bitmap -> shapes { subs: [outer, ...holes], area }, back to front
export function traceBitmap(bm, opt = {}) {
  const o = { ...TRACE_DEFAULTS, ...opt };
  const paths = decompose(bm, o);
  for (const p of paths) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < p.xs.length; i++) { const x = p.xs[i], y = p.ys[i]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    p.box = [x0, y0, x1, y1];
  }
  // each hole belongs to the innermost black region around it: the last one found before it that holds its first pixel
  const shapes = [], ofPath = new Map();
  for (let k = 0; k < paths.length; k++) {
    const p = paths[k];
    if (p.sign > 0) { const s = { subs: [tracePath(p, o)], area: p.area }; ofPath.set(k, s); shapes.push(s); continue; }
    for (let q = k - 1; q >= 0; q--) {
      const r = paths[q];
      if (r.sign < 0 || p.sx < r.box[0] || p.sx >= r.box[2] || p.sy < r.box[1] || p.sy >= r.box[3] || !holds(r, p.sx, p.sy)) continue;
      ofPath.get(q).subs.push(reverseSub(tracePath(p, o)));
      break;
    }
  }
  return shapes;
}
