// spec-worker.js — draws a heavy object (a texture, a pattern under a lens, a surface or pattern noise) in the
// background, so the page doesn't stall while its pieces are bent: fast-draw.js sends the object, this worker runs
// the same spec() as the page and sends back the costly parts it made (the cache entries, see cachesOf in shared.js);
// the page takes them in and draws the object at once.
import { cachesOf, spec, tonePreview } from './shared.js';
import { TONAL, setTextureDetail } from './textures.js';

self.onmessage = ({ data: { id, seq, o, detail } }) => {
  try {
    setTextureDetail(detail);
    self.postMessage({ id, seq, entries: cachesOf(() => {
      spec(o);
      // a tonal texture: also as it shows while its light and shade is dragged (the last texture under the usual
      // tint, see tonePreview), so the drag's first step doesn't wait for the tint's mask to be bent
      if (TONAL.has(o.hatch) && o.hlum > 0 && o.id) { tonePreview.add(o.id); try { spec(o); } finally { tonePreview.delete(o.id); } }
    }) });
  } catch (err) { self.postMessage({ id, seq, err: String(err) }); }
};
