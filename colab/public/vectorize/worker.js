// vectorize/worker.js — runs vectorize() away from the page, so the screen doesn't freeze while a picture is traced.
// Message in: { id, img: { w, h, data }, opts }; out: { id, items, preview, info } or { id, error }.

import { vectorize } from './vectorize.js';

self.onmessage = (e) => {
  const { id, img, opts } = e.data;
  try {
    const r = vectorize(img, opts);
    self.postMessage({ id, ...r }, [r.preview.data.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
