// Mexendo — transformar um traço de caneta (centenas de pontos) numa curva de Bézier com
// poucos pontos, para que dê para editar. É o método clássico de Schneider ("An algorithm for
// automatically fitting digitized curves", Graphics Gems, 1990): tenta uma única cúbica; se
// o erro passa do tolerado, divide no ponto pior e tenta de novo em cada metade. Antes disso
// o traço é cortado nos bicos (mudanças bruscas de direção), para eles ficarem pontiagudos.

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

// a melhor cúbica (mínimos quadrados) com as pontas e as direções das pontas fixas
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
  if (al < eps || ar < eps || al > seg * 3 || ar > seg * 3) al = ar = seg / 3; // conta instável: alças de um terço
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

// aproxima cada parâmetro do ponto mais perto na curva (um passo de Newton)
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

// direção do traço numa ponta, olhando alguns pontos à frente para o tremor não mandar
function endTangent(d, at, dir, reach) {
  let i = at + dir;
  while (i + dir >= 0 && i + dir < d.length && len(sub(d[i], d[at])) < reach) i += dir;
  return unit(sub(d[i], d[at]));
}

// Devolve os nós da curva: [x, y, alça de entrada x, y, alça de saída x, y] por ponto, no
// mesmo formato dos objetos "bezier". `flat` = [x0, y0, x1, y1, ...]; `tol` = erro aceito.
export function strokeToNodes(flat, tol = 1.5) {
  const d = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const p = [flat[i], flat[i + 1]];
    if (!d.length || len(sub(p, d[d.length - 1])) > 1e-6) d.push(p); // sem pontos repetidos
  }
  if (d.length < 2) return null;
  // bicos: onde a direção vira mais de ~60° de um lado para o outro do ponto
  const reach = Math.max(tol * 4, 6), cuts = [0];
  for (let i = 1; i < d.length - 1; i++) {
    if (len(sub(d[i], d[cuts[cuts.length - 1]])) < reach) continue;
    if (len(sub(d[d.length - 1], d[i])) < reach) break;
    const a = endTangent(d, i, -1, reach), b = endTangent(d, i, 1, reach);
    if (dot(a, b) > -0.5) { // os dois lados deveriam apontar para lados opostos; aqui não apontam
      // dentro do bico, fica o ponto mais agudo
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
