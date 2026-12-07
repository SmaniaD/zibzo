// png-worker.js — packs a picture into a PNG off the main thread (fast-draw.js: the pictures shown while a heavy
// object is moved, and the screen pictures of big pattern tiles). canvas.toBlob packs on the main thread's idle
// time, which stalls the page for big pictures.
self.onmessage = async ({ data: { id, bm } }) => {
  try {
    const c = new OffscreenCanvas(bm.width, bm.height);
    c.getContext('2d').drawImage(bm, 0, 0);
    bm.close?.();
    self.postMessage({ id, blob: await c.convertToBlob({ type: 'image/png' }) });
  } catch (err) { self.postMessage({ id, blob: null, err: String(err) }); }
};
