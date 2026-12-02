// kit.js — the buttons that travel with the drawing
// The style buttons and object buttons live in this browser (localStorage), and also go into the open
// drawing's document as doc['sb_…'] / doc['ob_…'] (see cleanKit in shared.js). So whatever saves the document
// (the library, the .zibzo file, GitHub, Dropbox, the server) keeps them, and opening the drawing elsewhere
// brings them into that browser's palettes. The key comes from the button's content: a button that is
// already here is not added again, however many times the drawing is opened or added into another one.
//   - opening a drawing: its buttons that this browser doesn't have come in; then this browser's buttons go
//     into the drawing (all of them: a saved drawing carries every button made so far)
//   - making, changing or removing a button here: the open drawing follows
//   - another tab or person adds or removes one in the same drawing: this browser follows
// The tiling buttons (tile-buttons.js) are only a reference to one of the drawing's tilings ('tb_…' = { id }).
// The style buttons carry their tiling (settings and motif) inside the style; the tilings themselves
// (doc['t_…']) were already part of the document.
// None of this goes into undo.

import { imageOf, isKitKey, kitEntries } from '../shared.js';
import { S } from './state.js';
import { exec } from './ops.js';

// each kind of button: { prefix: 'sb' | 'ob' | 'tb', list(): [[key, value, name]] (this browser's buttons),
//   add(value, doc): true if a button was made, remove(name), images?(value): Promise<{ id: image }>,
//   adopt?(): the document arrived }
const kinds = [];
export const registerKit = (kind) => kinds.push(kind);

const kindOf = (key) => kinds.find((k) => key.startsWith(k.prefix + '_'));
// this browser's buttons, by key (two equal buttons have the same key)
function localKit() {
  const out = new Map();
  for (const k of kinds) for (const [key, v, name] of k.list()) {
    if (!key) continue;
    if (!out.has(key)) out.set(key, { v, names: [] });
    out.get(key).names.push(name);
  }
  return out;
}

let ready = false; // the document has arrived
let known = new Set(); // this browser's keys at the last sync: one missing now was removed here

// the drawing's buttons that this browser doesn't have yet are made here (only `keys`, if given)
function pull(doc, keys = kitEntries(doc)) {
  const have = localKit();
  let n = 0;
  for (const key of keys) {
    if (!isKitKey(key) || !doc[key] || have.has(key)) continue;
    const kind = kindOf(key);
    if (kind && kind.add(doc[key], doc)) { have.set(key, { v: doc[key], names: [] }); n++; }
  }
  return n;
}

// the open drawing gets this browser's buttons (and loses those removed here)
let syncing = null, again = false, timer = 0;
export function kitChanged() {
  if (!ready) return;
  clearTimeout(timer);
  timer = setTimeout(syncKit, 200);
}
export async function syncKit() {
  if (!ready) return;
  if (syncing) { again = true; return; }
  syncing = (async () => {
    const local = localKit(), ops = [];
    const gone = [...known].filter((key) => !local.has(key) && S.doc[key]);
    if (gone.length) ops.push({ k: 'dset', p: Object.fromEntries(gone.map((key) => [key, ''])) });
    known = new Set(local.keys());
    for (const [key, { v }] of local) {
      if (S.doc[key]) continue;
      const kind = kindOf(key);
      // an object button's images go into the drawing first (op 'img'), so they are saved with it
      if (kind?.images) {
        const imgs = await kind.images(v).catch(() => ({}));
        for (const [id, im] of Object.entries(imgs)) if (!imageOf(S.doc, id)) ops.push({ k: 'img', id, im: { d: im.d, w: im.w, h: im.h } });
      }
      ops.push({ k: 'dset', p: { [key]: v } });
    }
    if (ops.length) exec(ops, { undoable: false, members: false });
  })();
  try { await syncing; } finally {
    syncing = null;
    if (again) { again = false; syncKit(); }
  }
}

// the document arrived (opening, reconnecting): its buttons come in, then ours go out
export function kitAdopt() {
  ready = true;
  for (const k of kinds) k.adopt?.(); // (tiling buttons: their pictures show this drawing's tilings)
  pull(S.doc);
  known = new Set(localKit().keys());
  syncKit();
}

// a file added into this drawing ("Add a file", a figure from the cloud): its buttons come in too
export function kitImport(doc) {
  const n = pull(doc);
  if (n) kitChanged();
  return n;
}

// ops from another tab or person: buttons added there come in, buttons removed there leave
export function kitRemote(ops) {
  const added = [], removed = [];
  for (const op of ops) if (op.k === 'dset') for (const k in op.p) if (isKitKey(k)) (op.p[k] === '' ? removed : added).push(k);
  if (!added.length && !removed.length) return;
  const local = localKit();
  for (const key of removed) {
    if (S.doc[key] || !local.has(key)) continue;
    const kind = kindOf(key);
    for (const name of local.get(key).names) kind?.remove(name);
  }
  pull(S.doc, added);
  known = new Set(localKit().keys());
}
