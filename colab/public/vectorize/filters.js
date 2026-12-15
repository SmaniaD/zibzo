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

// ---- edge-preserving smoothing (photos): a bilateral filter, done along rows and then along columns. Each pixel
// becomes the mean of its neighbors weighted by how near they are and how alike their colors are, so skin and sky
// get smooth while the edges between different colors stay sharp. r = radius in pixels.
export function smoothEdges(img, r) {
  r = Math.round(r);
  if (!(r > 0)) return img;
  const { w, h } = img, sigma = 28, inv = -1 / (2 * sigma * sigma), sp = -1 / (2 * (r / 2 + 0.5) ** 2);
  const rangeW = new Float32Array(3 * 255 * 255 + 1); // weight by the squared color difference (summed over r, g, b / 3)
  for (let d = 0; d < rangeW.length; d++) rangeW[d] = Math.exp((d / 3) * inv);
  const spaceW = new Float32Array(r + 1);
  for (let k = 0; k <= r; k++) spaceW[k] = Math.exp(k * k * sp);
  let src = img.data;
  const pass = (len, count, at) => { // at(line, k) -> pixel index
    const out = new Uint8ClampedArray(src.length);
    for (let l = 0; l < count; l++) {
      for (let k = 0; k < len; k++) {
        const i = 4 * at(l, k), r0 = src[i], g0 = src[i + 1], b0 = src[i + 2];
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let d = -r; d <= r; d++) {
          const kk = k + d;
          if (kk < 0 || kk >= len) continue;
          const j = 4 * at(l, kk), dr = src[j] - r0, dg = src[j + 1] - g0, db = src[j + 2] - b0;
          const wgt = spaceW[d < 0 ? -d : d] * rangeW[dr * dr + dg * dg + db * db] * (src[j + 3] / 255);
          sr += src[j] * wgt; sg += src[j + 1] * wgt; sb += src[j + 2] * wgt; sw += wgt;
        }
        if (sw > 0) { out[i] = sr / sw; out[i + 1] = sg / sw; out[i + 2] = sb / sw; } else { out[i] = r0; out[i + 1] = g0; out[i + 2] = b0; }
        out[i + 3] = src[i + 3];
      }
    }
    src = out;
  };
  for (let t = 0; t < 2; t++) { pass(w, h, (l, k) => l * w + k); pass(h, w, (l, k) => k * w + l); }
  return { w, h, data: src };
}

// ---- fewer colors: k-means in OKLab (a color space where equal distances look about equally different), on a
// 5-bit-per-channel histogram (fast, and always the same result for the same picture)

const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const LIN = Float32Array.from({ length: 256 }, (_, v) => lin(v));
// sRGB 0..255 -> OKLab (L 0..1, a and b about -0.4..0.4), scaled by 100
export function oklab(r, g, b) {
  const R = LIN[Math.round(r)], G = LIN[Math.round(g)], B = LIN[Math.round(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), 100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s), 100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)];
}
const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

const AUTO_ERR = 3.2, AUTO_FAR = 12, AUTO_SHARE = 0.01; // (OKLab x 100: 3 is about a just visible difference)

// k-means of the histogram bins B ({ c: count, lab }) into k colors: { C (centers, OKLab), own (center of each bin) }
function kmeans(B, k) {
  // start: the most used color, then each time the one that is far from those chosen and used a lot (the square root
  // of the count, so that one big area, such as a sky with a gradient, doesn't take several colors)
  let first = B[0];
  for (const b of B) if (b.c > first.c) first = b;
  const C = [first.lab.slice()];
  const near = B.map((b) => d2(b.lab, first.lab));
  while (C.length < k) {
    let bi = -1, bv = 0;
    B.forEach((b, i) => { const v = Math.sqrt(b.c) * near[i]; if (v > bv) { bv = v; bi = i; } });
    if (bi < 0) break;
    const c = B[bi].lab;
    C.push(c.slice());
    B.forEach((b, i) => { near[i] = Math.min(near[i], d2(b.lab, c)); });
  }
  // Lloyd iterations on the histogram
  const own = new Int32Array(B.length);
  for (let it = 0; it < 30; it++) {
    let moved = false;
    B.forEach((b, i) => {
      let best = 0, bv = Infinity;
      C.forEach((c, j) => { const v = d2(b.lab, c); if (v < bv) { bv = v; best = j; } });
      if (own[i] !== best || it === 0) { own[i] = best; moved = true; }
    });
    const acc = C.map(() => [0, 0, 0, 0]);
    B.forEach((b, i) => { const a = acc[own[i]]; a[0] += b.c; a[1] += b.lab[0] * b.c; a[2] += b.lab[1] * b.c; a[3] += b.lab[2] * b.c; });
    acc.forEach((a, j) => { if (a[0]) C[j] = [a[1] / a[0], a[2] / a[0], a[3] / a[0]]; });
    if (!moved) break;
  }
  return { C, own };
}

// -> { colors: [[r, g, b]...] most used first, labels: Int16Array per pixel (-1 = transparent), counts }. k = 0: automatic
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
  const B = [...bins.entries()].map(([key, b]) => {
    const r = b[1] / b[0], g = b[2] / b[0], bl = b[3] / b[0];
    return { key, c: b[0], rgb: [r, g, bl], lab: oklab(r, g, bl) };
  });
  const labels = new Int16Array(n).fill(-1);
  if (!B.length) return { colors: [], labels, counts: [] };
  // k = 0: as few colors as describe the picture well, at most 16: the mean distance of its pixels to their color
  // below AUTO_ERR, and almost no pixel (AUTO_SHARE) farther than AUTO_FAR, so a small patch of its own color (a
  // yellow dot in a red ring) gets its color too
  let C, own;
  if (k > 0) ({ C, own } = kmeans(B, Math.min(k, B.length)));
  else {
    const total = B.reduce((s, b) => s + b.c, 0);
    for (let t = 1; t <= Math.min(16, B.length); t++) {
      ({ C, own } = kmeans(B, t));
      let err = 0, far = 0;
      B.forEach((b, i) => { const e = Math.sqrt(d2(b.lab, C[own[i]])); err += b.c * e; if (e > AUTO_FAR) far += b.c; });
      if (err / total < AUTO_ERR && far / total < AUTO_SHARE) break;
    }
  }
  // each color shown as the mean of its pixels; most used first
  const counts = C.map(() => 0), sums = C.map(() => [0, 0, 0]);
  B.forEach((b, i) => { const j = own[i]; counts[j] += b.c; for (let q = 0; q < 3; q++) sums[j][q] += b.rgb[q] * b.c; });
  const order = C.map((_, j) => j).filter((j) => counts[j] > 0).sort((a, b) => counts[b] - counts[a]);
  const rank = new Int16Array(C.length).fill(-1);
  order.forEach((j, r) => { rank[j] = r; });
  const ofKey = new Map();
  B.forEach((b, i) => ofKey.set(b.key, rank[own[i]]));
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (d[i + 3] < 128) continue;
    labels[p] = ofKey.get(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
  }
  return { colors: order.map((j) => sums[j].map((v) => Math.round(v / counts[j]))), labels, counts: order.map((j) => counts[j]) };
}

export const hexOf = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
