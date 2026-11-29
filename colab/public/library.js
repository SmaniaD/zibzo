// library.js — the drawing library of the serverless mode: each drawing lives in IndexedDB
// of this browser (or of the installed app), in a record
//   { id, title, doc, created, updated, deleted? }
// `id` is the room name (?room=id). `deleted` = when it went to the trash (disappears after 30 days).
// The tabs learn about changes through the 'zibzo-library' channel.

const DB = 'zibzo', STORE = 'drawings';
export const TRASH_DAYS = 30;

let opening = null;
function db() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('This browser cannot store drawings (no IndexedDB)'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => { d.close(); opening = null; };
        resolve(d);
      };
      r.onerror = () => { opening = null; reject(r.error || new Error('Could not open the drawing library')); };
      r.onblocked = () => { opening = null; reject(new Error('The drawing library is busy in another tab: reload')); };
    });
  }
  return opening;
}

const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const finished = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error || new Error('The drawing library could not save')); });

let channel = null;
const bc = () => (channel ||= typeof BroadcastChannel === 'function' ? new BroadcastChannel('zibzo-library') : null);
function changed(id) { try { bc()?.postMessage({ id }); } catch { /* no channel: the other tabs see it next time */ } }
export function onLibraryChange(fn) { const c = bc(); if (c) c.addEventListener('message', (e) => fn(e.data?.id)); }

export async function getDrawing(id) {
  const d = await db();
  return done(d.transaction(STORE).objectStore(STORE).get(id));
}

// all records (with the documents); those in the trash for more than 30 days are deleted here
export async function listDrawings() {
  const d = await db();
  const all = await done(d.transaction(STORE).objectStore(STORE).getAll());
  const old = Date.now() - TRASH_DAYS * 86400000, keep = [];
  for (const r of all) {
    if (r.deleted && r.deleted < old) removeDrawing(r.id).catch(() => {});
    else keep.push(r);
  }
  return keep;
}

// saves a room's document, keeping the rest of the record (the name may have changed in another tab)
export async function saveDoc(id, doc) {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE), now = Date.now();
  const cur = await done(st.get(id));
  const rec = cur ? { ...cur, doc, updated: now } : { id, title: id, created: now, updated: now, doc };
  delete rec.deleted; // the drawing was touched: it comes back from the trash
  st.put(rec);
  await finished(tx);
  changed(id);
}

// changes only the record's data (name, trash); `patch` null = create if it doesn't exist
export async function updateDrawing(id, patch) {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
  const cur = await done(st.get(id));
  if (!cur) { tx.abort(); return null; }
  const rec = { ...cur, ...patch };
  for (const k in patch) if (patch[k] === undefined) delete rec[k];
  st.put(rec);
  await finished(tx);
  changed(id);
  return rec;
}

// creates a new drawing with a free id similar to `base`
export async function createDrawing(base, title, doc) {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
  let id = base, n = 2;
  while (await done(st.getKey(id))) id = `${base.slice(0, 60)}-${n++}`;
  const now = Date.now();
  st.put({ id, title: title || id, created: now, updated: now, doc });
  await finished(tx);
  changed(id);
  return id;
}

export async function removeDrawing(id) {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete(id);
  await finished(tx);
  changed(id);
}

// asks the browser not to delete the library when space runs short (Safari deletes data of
// non-installed sites after 7 days without use). Returns true/false, or null if it can't tell.
export async function keepStorage() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}
