// color-math.js — color conversions and color statistics, with no DOM: used by the color picker
// (color-picker.js) and by the Styles panel, and tested in test/unit/color-math.test.mjs

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// '#abc', 'abc', '#aabbcc', 'AABBCC' (also '#aabbccdd': the alpha part is dropped) -> '#aabbcc'; anything else -> null
export function normHex(s) {
  if (typeof s !== 'string') return null;
  let h = s.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(h)) h = h.replace(/./g, '$&$&');
  else if (/^[0-9a-f]{8}$/.test(h)) h = h.slice(0, 6);
  return /^[0-9a-f]{6}$/.test(h) ? '#' + h : null;
}

export function hexToRgb(hex) {
  const h = normHex(hex);
  if (!h) return null;
  const n = parseInt(h.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }) {
  const p = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return '#' + p(r) + p(g) + p(b);
}

// h in degrees [0, 360), s and v in [0, 1]
export function rgbToHsv({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

export function hsvToRgb({ h, s, v }) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return { r: f(5) * 255, g: f(3) * 255, b: f(1) * 255 };
}

// h in degrees, s and l in [0, 1]
export function rgbToHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const { h } = rgbToHsv({ r: r * 255, g: g * 255, b: b * 255 });
  return { h, s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l };
}

export function hslToRgb({ h, s, l }) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
}

// The object fields that hold a color (stroke, background, gradient end, pattern)
export const COLOR_KEYS = ['stroke', 'fill', 'fill2', 'hcol'];

// Colors used in the drawing, the most used first (ties: the one found first). Each object counts once
// per color, whatever the field. Values come back as '#rrggbb'.
export function usedColors(objects, keys = COLOR_KEYS) {
  const count = new Map();
  for (const o of objects) {
    const mine = new Set();
    for (const k of keys) { const h = normHex(o?.[k]); if (h) mine.add(h); }
    for (const h of mine) count.set(h, (count.get(h) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h); // (sort is stable: ties keep their order)
}

// Adds a color to the front of a recent colors list, without repeats, at most `max` long
export function pushRecent(list, hex, max = 10) {
  const h = normHex(hex);
  if (!h) return list.slice(0, max);
  return [h, ...list.filter((c) => c !== h)].slice(0, max);
}
