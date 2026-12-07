// texture-worker.js — makes the big textures for the screen in the background (see texWorker in shared.js), so the
// page never freezes while one is made; always the full detail. The same code as in the page (textureFromJob).
import { setTextureDetail, textureFromJob } from './textures.js';

setTextureDetail('full');
self.onmessage = ({ data: { key, job } }) => {
  try { self.postMessage({ key, t: textureFromJob(job) }); } catch (err) { self.postMessage({ key, err: String(err) }); }
};
