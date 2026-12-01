// Color conversions and statistics used by the color picker (public/editor/color-math.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hexToRgb, hslToRgb, hsvToRgb, normHex, pushRecent, rgbToHex, rgbToHsl, rgbToHsv, usedColors } from '../../public/editor/color-math.js';

test('normHex accepts short, long and alpha forms', () => {
  assert.equal(normHex('#ABC'), '#aabbcc');
  assert.equal(normHex('1971c2'), '#1971c2');
  assert.equal(normHex(' #1971C2ff '), '#1971c2');
  assert.equal(normHex('none'), null);
  assert.equal(normHex('#12345'), null);
  assert.equal(normHex(undefined), null);
});

test('hex <-> rgb round trip', () => {
  for (const h of ['#000000', '#ffffff', '#e03131', '#1971c2', '#9c36b5']) assert.equal(rgbToHex(hexToRgb(h)), h);
  assert.deepEqual(hexToRgb('#ff8000'), { r: 255, g: 128, b: 0 });
});

test('hsv and hsl round trips keep the color', () => {
  for (const h of ['#000000', '#ffffff', '#808080', '#e03131', '#f08c00', '#2f9e44', '#1971c2', '#9c36b5', '#ffd43b']) {
    const rgb = hexToRgb(h);
    assert.equal(rgbToHex(hsvToRgb(rgbToHsv(rgb))), h, `hsv ${h}`);
    assert.equal(rgbToHex(hslToRgb(rgbToHsl(rgb))), h, `hsl ${h}`);
  }
});

test('known hsv and hsl values', () => {
  assert.deepEqual(rgbToHsv({ r: 255, g: 0, b: 0 }), { h: 0, s: 1, v: 1 });
  const b = rgbToHsv({ r: 0, g: 0, b: 255 });
  assert.equal(b.h, 240);
  const l = rgbToHsl({ r: 0, g: 255, b: 0 });
  assert.deepEqual([l.h, l.s, l.l], [120, 1, 0.5]);
  assert.equal(rgbToHex(hslToRgb({ h: 60, s: 1, l: 0.5 })), '#ffff00');
});

test('usedColors counts each object once per color, most used first', () => {
  const objs = [
    { stroke: '#1E1E1E', fill: 'none' },
    { stroke: '#e03131', fill: '#e03131' }, // the same color twice in one object counts once
    { stroke: '#1e1e1e', fill: '#ffd43b', hcol: '#e03131' },
    { stroke: '#1e1e1e' },
    { type: 'image' },
  ];
  assert.deepEqual(usedColors(objs), ['#1e1e1e', '#e03131', '#ffd43b']);
  assert.deepEqual(usedColors([]), []);
});

test('pushRecent moves a color to the front without repeats', () => {
  assert.deepEqual(pushRecent(['#111111', '#222222'], '#222222'), ['#222222', '#111111']);
  assert.deepEqual(pushRecent(['#111111'], 'nope'), ['#111111']);
  assert.equal(pushRecent(Array.from({ length: 10 }, (_, i) => '#00000' + i), '#ffffff', 10).length, 10);
});
