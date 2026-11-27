// library.js — a biblioteca de desenhos do modo sem servidor: cada desenho mora no IndexedDB
// deste navegador (ou do app instalado), num registro
//   { id, title, doc, created, updated, deleted? }
// `id` é o nome da sala (?room=id). `deleted` = quando foi para a lixeira (some depois de 30 dias).
// As abas ficam sabendo das mudanças pelo canal 'zibzo-library'.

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
function changed(id) { try { bc()?.postMessage({ id }); } catch { /* sem canal: as outras abas veem na próxima vez */ } }
export function onLibraryChange(fn) { const c = bc(); if (c) c.addEventListener('message', (e) => fn(e.data?.id)); }

export async function getDrawing(id) {
  const d = await db();
  return done(d.transaction(STORE).objectStore(STORE).get(id));
}

// todos os registros (com os documentos); os da lixeira com mais de 30 dias são apagados aqui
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

// grava o documento de uma sala, mantendo o resto do registro (o nome pode ter mudado em outra aba)
export async function saveDoc(id, doc) {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE), now = Date.now();
  const cur = await done(st.get(id));
  const rec = cur ? { ...cur, doc, updated: now } : { id, title: id, created: now, updated: now, doc };
  delete rec.deleted; // mexeu no desenho: ele volta da lixeira
  st.put(rec);
  await finished(tx);
  changed(id);
}

// muda só os dados do registro (nome, lixeira); `patch` null = criar se não existir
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

// cria um desenho novo com um id livre parecido com `base`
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

// pede ao navegador para não apagar a biblioteca quando faltar espaço (o Safari apaga dados de
// sites não instalados depois de 7 dias sem uso). Devolve true/false, ou null se não dá para saber.
export async function keepStorage() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}
