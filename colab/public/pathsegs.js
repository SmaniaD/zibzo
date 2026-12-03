// pathsegs.js — SVG shapes as plain path segments, shared by the exporters (export.js) and the lens
// (warp.js). Everything becomes a list of ['M', x, y], ['L', x, y], ['C', x1, y1, x2, y2, x, y] and ['Z'].

// SVG elliptical arc (rx ry rotation large sweep x y) as Bézier curves
export function arcToCubics(x0, y0, rx, ry, phiDeg, large, sweep, x, y, out) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || (x0 === x && y0 === y)) { if (x0 !== x || y0 !== y) out.push(['L', x, y]); return; }
  const phi = (phiDeg * Math.PI) / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (k * rx * y1) / ry, cyp = (-k * ry * x1) / rx;
  const cx = cp * cxp - sp * cyp + (x0 + x) / 2, cy = sp * cxp + cp * cyp + (y0 + y) / 2;
  const ang = (ux, uy) => Math.atan2(uy, ux);
  const t1 = ang((x1 - cxp) / rx, (y1 - cyp) / ry);
  let dt = ang((-x1 - cxp) / rx, (-y1 - cyp) / ry) - t1;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), step = dt / n, t = (4 / 3) * Math.tan(step / 4);
  const P = (a) => [cx + rx * Math.cos(a) * cp - ry * Math.sin(a) * sp, cy + rx * Math.cos(a) * sp + ry * Math.sin(a) * cp];
  const D = (a) => [-rx * Math.sin(a) * cp - ry * Math.cos(a) * sp, -rx * Math.sin(a) * sp + ry * Math.cos(a) * cp];
  for (let i = 0; i < n; i++) {
    const a = t1 + i * step, b = a + step, p0 = P(a), p3 = P(b), d0 = D(a), d3 = D(b);
    out.push(['C', p0[0] + t * d0[0], p0[1] + t * d0[1], p3[0] - t * d3[0], p3[1] - t * d3[1], i === n - 1 ? x : p3[0], i === n - 1 ? y : p3[1]]);
  }
}

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

export function parsePath(d) {
  const out = [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, px = 0, py = 0, prev = '', cmd = '';
  const n = d.length;
  const skip = () => { while (i < n && (d[i] === ' ' || d[i] === ',' || d[i] === '\n' || d[i] === '\t' || d[i] === '\r')) i++; };
  const num = () => {
    skip();
    const m = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(d.slice(i, i + 40));
    if (!m) return NaN;
    i += m[0].length;
    return +m[0];
  };
  const flag = () => { skip(); const c = d[i]; if (c === '0' || c === '1') { i++; return +c; } return NaN; };
  while (i < n) {
    skip();
    if (i >= n) break;
    if (/[a-zA-Z]/.test(d[i])) cmd = d[i++];
    else if (!cmd) break;
    else if (cmd === 'M') cmd = 'L'; // pairs following an "M" are lines
    else if (cmd === 'm') cmd = 'l';
    const C = cmd.toUpperCase(), rel = cmd !== C, need = ARGS[C];
    if (need === undefined) break;
    if (C === 'Z') { out.push(['Z']); x = sx; y = sy; prev = 'Z'; cmd = ''; continue; }
    const a = [];
    for (let k = 0; k < need; k++) a.push(C === 'A' && (k === 3 || k === 4) ? flag() : num());
    if (a.some((v) => Number.isNaN(v))) break;
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': x = a[0] + ox; y = a[1] + oy; sx = x; sy = y; out.push(['M', x, y]); break;
      case 'L': x = a[0] + ox; y = a[1] + oy; out.push(['L', x, y]); break;
      case 'H': x = a[0] + ox; out.push(['L', x, y]); break;
      case 'V': y = a[0] + oy; out.push(['L', x, y]); break;
      case 'C':
        out.push(['C', a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy, a[4] + ox, a[5] + oy]);
        px = a[2] + ox; py = a[3] + oy; x = a[4] + ox; y = a[5] + oy;
        break;
      case 'S': {
        const c1x = prev === 'C' ? 2 * x - px : x, c1y = prev === 'C' ? 2 * y - py : y;
        out.push(['C', c1x, c1y, a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy]);
        px = a[0] + ox; py = a[1] + oy; x = a[2] + ox; y = a[3] + oy;
        break;
      }
      case 'Q': case 'T': {
        const qx = C === 'Q' ? a[0] + ox : prev === 'Q' ? 2 * x - px : x, qy = C === 'Q' ? a[1] + oy : prev === 'Q' ? 2 * y - py : y;
        const ex = (C === 'Q' ? a[2] : a[0]) + ox, ey = (C === 'Q' ? a[3] : a[1]) + oy;
        out.push(['C', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
        px = qx; py = qy; x = ex; y = ey;
        break;
      }
      case 'A': arcToCubics(x, y, a[0], a[1], a[2], a[3], a[4], a[5] + ox, a[6] + oy, out); x = a[5] + ox; y = a[6] + oy; break;
    }
    prev = C === 'S' ? 'C' : C === 'T' ? 'Q' : C;
  }
  return out;
}

export const KAPPA = 0.5522847498;
export function ellipseSegs(cx, cy, rx, ry) {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [
    ['M', cx + rx, cy],
    ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
    ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
    ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
    ['Z'],
  ];
}

export function shapeSegs(tag, a) {
  const N = (k) => +a[k] || 0;
  switch (tag) {
    case 'path': return parsePath(String(a.d || ''));
    case 'rect': {
      const x = N('x'), y = N('y'), w = N('width'), h = N('height');
      if (!(w > 0 && h > 0)) return [];
      // rounded corners (rx/ry): each corner is a quarter ellipse as a Bézier curve
      const rx = Math.min(N('rx') || N('ry'), w / 2), ry = Math.min(N('ry') || N('rx'), h / 2);
      if (!(rx > 0 && ry > 0)) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
      const kx = rx * KAPPA, ky = ry * KAPPA, X = x + w, Y = y + h;
      return [
        ['M', x + rx, y], ['L', X - rx, y], ['C', X - rx + kx, y, X, y + ry - ky, X, y + ry],
        ['L', X, Y - ry], ['C', X, Y - ry + ky, X - rx + kx, Y, X - rx, Y],
        ['L', x + rx, Y], ['C', x + rx - kx, Y, x, Y - ry + ky, x, Y - ry],
        ['L', x, y + ry], ['C', x, y + ry - ky, x + rx - kx, y, x + rx, y], ['Z'],
      ];
    }
    case 'ellipse': return N('rx') > 0 && N('ry') > 0 ? ellipseSegs(N('cx'), N('cy'), N('rx'), N('ry')) : [];
    case 'circle': return N('r') > 0 ? ellipseSegs(N('cx'), N('cy'), N('r'), N('r')) : [];
    case 'line': return [['M', N('x1'), N('y1')], ['L', N('x2'), N('y2')]];
    case 'polygon': case 'polyline': {
      const v = String(a.points || '').trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      const out = [];
      for (let i = 0; i + 1 < v.length; i += 2) out.push([i ? 'L' : 'M', v[i], v[i + 1]]);
      if (tag === 'polygon' && out.length) out.push(['Z']);
      return out;
    }
    default: return [];
  }
}
