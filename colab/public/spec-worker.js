// spec-worker.js — draws a heavy object (a texture, a pattern under a lens, a surface or pattern noise) in the
// background, so the page doesn't stall while its pieces are bent: fast-draw.js sends the object, this worker runs
// the same spec() as the page and sends back the costly parts it made (the cache entries, see cachesOf in shared.js);
// the page takes them in and draws the object at once.
import { cachesOf, spec } from './shared.js';
import { setTextureDetail } from './textures.js';

self.onmessage = ({ data: { id, seq, o, detail } }) => {
  try {
    setTextureDetail(detail);
    self.postMessage({ id, seq, entries: cachesOf(() => spec(o)) });
  } catch (err) { self.postMessage({ id, seq, err: String(err) }); }
};
