// vectorize/filters.js — the picture before tracing: brightness, contrast, blur, black and white by a threshold,
// and fewer colors (posterize). All work on RGBA pixels { w, h, data: Uint8ClampedArray } and return new ones.

// a smaller copy (each new pixel = the mean of the ones it covers); k <= 1
export function shrink(img, k) {
  if (k >= 1) return img;
  const w = Math.max(1, Math.round(img.w * k)), h = Math.max(1, Math.round(img.h * k)), src = img.data, out = new Uint8ClampedArray(w * h * 4);
  const fx = img.w / w, fy = img.h / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const i = 4 * (yy * img.w + xx), al = src[i + 3];
        r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al; n++;
      }
      const o = 4 * (y * w + x);
      if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
      out[o + 3] = a / n;
    }
  }
  return { w, h, data: out };
}

// brightness and contrast, each -100..100 (0 = as it is)
export function adjust(img, brightness = 0, contrast = 0) {
  if (!brightness && !contrast) return img;
  const k = Math.tan(((Math.max(-99, Math.min(99, contrast)) / 100 + 1) * Math.PI) / 4), add = brightness * 2.55;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = (v - 127.5) * k + 127.5 + add;
  const d = img.data, out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) { out[i] = lut[d[i]]; out[i + 1] = lut[d[i + 1]]; out[i + 2] = lut[d[i + 2]]; out[i + 3] = d[i + 3]; }
  return { w: img.w, h: img.h, data: out };
}

// blur of about `r` pixels (three box blurs ≈ a Gaussian), colors weighted by their opacity
export function blur(img, r) {
  r = Math.round(r);
  if (!(r > 0)) return img;
  const { w, h } = img, n = w * h;
  const ch = [0, 1, 2, 3].map(() => new Float32Array(n));
  for (let p = 0, i = 0; p < n; p++, i += 4) { const a = img.data[i + 3]; ch[0][p] = img.data[i] * a; ch[1][p] = img.data[i + 1] * a; ch[2][p] = img.data[i + 2] * a; ch[3][p] = a; }
  const tmp = new Float32Array(Math.max(w, h));
  const pass = (c, len, count, stride, step) => { // a running mean of 2r+1 values along each line
    for (let l = 0; l < count; l++) {
      const o = l * stride;
      for (let k = 0; k < len; k++) tmp[k] = c[o + k * step];
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[Math.min(len - 1, Math.max(0, k))];
      for (let k = 0; k < len; k++) {
        c[o + k * step] = s / (2 * r + 1);
        s += tmp[Math.min(len - 1, k + r + 1)] - tmp[Math.max(0, k - r)];
      }
    }
  };
  for (const c of ch) for (let t = 0; t < 3; t++) { pass(c, w, h, w, 1); pass(c, h, w, 1, w); }
  const out = new Uint8ClampedArray(4 * n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const a = ch[3][p];
    if (a > 0) { out[i] = ch[0][p] / a; out[i + 1] = ch[1][p] / a; out[i + 2] = ch[2][p] / a; }
    out[i + 3] = a;
  }
  return { w, h, data: out };
}

// gray levels 0..255 (transparent parts count as white paper)
export function grayOf(img) {
  const d = img.data, out = new Uint8Array(img.w * img.h);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2], a = d[i + 3] / 255;
    out[p] = Math.round(255 - a * (255 - l));
  }
  return out;
}

// Otsu's threshold: the gray level that best splits the histogram in two
export function otsu(gray) {
  const hist = new Float64Array(256);
  for (const v of gray) hist[v]++;
  const n = gray.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let wb = 0, sb = 0, best = 0, t = 128;
  for (let v = 0; v < 256; v++) {
    wb += hist[v];
    if (!wb) continue;
    const wf = n - wb;
    if (!wf) break;
    sb += v * hist[v];
    const mb = sb / wb, mf = (sum - sb) / wf, between = wb * wf * (mb - mf) ** 2;
    if (between > best) { best = between; t = v + 1; }
  }
  return t;
}

// black and white: ink where the gray level is below the threshold (or above it, inverted)
export function threshold(gray, w, h, t, invert = false) {
  const data = new Uint8Array(w * h);
  for (let p = 0; p < data.length; p++) data[p] = (gray[p] < t) !== invert ? 1 : 0;
  return { w, h, data };
}

// ---- fewer colors: k-means on a 5-bit-per-channel histogram (fast and always the same result for the same picture)

const dist2 = (r1, g1, b1, r2, g2, b2) => { // a rough perceptual distance (redmean)
  const rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
};

// -> { colors: [[r, g, b]...] most used first, labels: Int16Array per pixel (-1 = transparent), counts }
export function posterize(img, k) {
  const d = img.data, n = img.w * img.h;
  const bins = new Map(); // 15-bit key -> [count, r sum, g sum, b sum]
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (d[i + 3] < 128) continue;
    const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    let b = bins.get(key);
    if (!b) bins.set(key, (b = [0, 0, 0, 0]));
    b[0]++; b[1] += d[i]; b[2] += d[i + 1]; b[3] += d[i + 2];
  }
  const B = [...bins.entries()].map(([key, b]) => ({ key, c: b[0], r: b[1] / b[0], g: b[2] / b[0], b: b[3] / b[0] }));
  const labels = new Int16Array(n).fill(-1);
  if (!B.length) return { colors: [], labels, counts: [] };
  k = Math.max(1, Math.min(k, B.length));
  // start: the most used color, then each time the one that is far from those chosen and used a lot
  const C = [];
  let first = B[0];
  for (const b of B) if (b.c > first.c) first = b;
  C.push([first.r, first.g, first.b]);
  const near = B.map((b) => dist2(b.r, b.g, b.b, first.r, first.g, first.b));
  while (C.length < k) {
    let bi = -1, bv = -1;
    B.forEach((b, i) => { const v = b.c * near[i]; if (v > bv) { bv = v; bi = i; } });
    if (bv <= 0) break;
    const c = B[bi];
    C.push([c.r, c.g, c.b]);
    B.forEach((b, i) => { near[i] = Math.min(near[i], dist2(b.r, b.g, b.b, c.r, c.g, c.b)); });
  }
  // Lloyd iterations on the histogram
  const own = new Int32Array(B.length);
  for (let it = 0; it < 24; it++) {
    let moved = false;
    B.forEach((b, i) => {
      let best = 0, bv = Infinity;
      C.forEach((c, j) => { const v = dist2(b.r, b.g, b.b, c[0], c[1], c[2]); if (v < bv) { bv = v; best = j; } });
      if (own[i] !== best || it === 0) { own[i] = best; moved = true; }
    });
    const acc = C.map(() => [0, 0, 0, 0]);
    B.forEach((b, i) => { const a = acc[own[i]]; a[0] += b.c; a[1] += b.r * b.c; a[2] += b.g * b.c; a[3] += b.b * b.c; });
    acc.forEach((a, j) => { if (a[0]) C[j] = [a[1] / a[0], a[2] / a[0], a[3] / a[0]]; });
    if (!moved) break;
  }
  // most used first
  const counts = C.map(() => 0);
  B.forEach((b, i) => { counts[own[i]] += b.c; });
  const order = C.map((_, j) => j).filter((j) => counts[j] > 0).sort((a, b) => counts[b] - counts[a]);
  const rank = new Int16Array(C.length).fill(-1);
  order.forEach((j, r) => { rank[j] = r; });
  const ofKey = new Map();
  B.forEach((b, i) => ofKey.set(b.key, rank[own[i]]));
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (d[i + 3] < 128) continue;
    labels[p] = ofKey.get(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
  }
  return { colors: order.map((j) => C[j].map(Math.round)), labels, counts: order.map((j) => counts[j]) };
}

export const hexOf = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
