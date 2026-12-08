// library-ui.js — drawing library (without a server) and installable/offline app
// (moved out of app.js; the parts connect through import/export, see app.js)

import { TRASH_DAYS, createDrawing, getDrawing, keepStorage, listDrawings, onLibraryChange, removeDrawing, updateDrawing } from '../library.js';
import { cleanDoc, newDoc, toSVG } from '../shared.js';
import { zipStore } from '../export.js';
import { canSyncTabs } from '../localhub.js';
import { $, LOCAL, S, focus, home, pageUrl, params, randomRoom, room, roomName } from './state.js';
import { net } from './net.js';
import { soloNote, syncAddress, toast, updateChips } from './chips.js';
import { FILE_EXT, FILE_FORMAT, isDrawingFile } from './files.js';
import { APP_VERSION, fileAppVersion, isNewerFile } from '../version.js';
import { cloudRename } from './cloud.js';

// ---------------------------------------------------- library (without a server)
//
// The drawings on this device (library.js): new, open, rename, duplicate, download, trash,
// open files as new drawings and a .zip backup of all of them. Each drawing is a room.

let libDialog, libForm, libPick; // valid after initLibrary()

const libSay = (text, bad = false) => { $('libStatus').textContent = text; $('libStatus').className = bad ? 'bad' : ''; };
const libWhen = (t) => new Date(t).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const libGo = (id) => { net.flush(); location.href = pageUrl({ room: id }); };
const libThumbs = new Map(); // id -> { updated, url }

export function libThumb(r) {
  const have = libThumbs.get(r.id);
  if (have && have.updated === r.updated) return have.url;
  let url = '';
  try {
    if (r.doc && Object.keys(r.doc.objects || {}).length) {
      const doc = cleanDoc(r.doc);
      url = URL.createObjectURL(new Blob([toSVG(doc)], { type: 'image/svg+xml' }));
    }
  } catch { url = ''; }
  if (have?.url) URL.revokeObjectURL(have.url);
  libThumbs.set(r.id, { updated: r.updated, url });
  return url;
}

// the tab title shows the drawing's name from the library (the room code when it has none)
// (every tab of the drawing learns the name, also the isolation ones: GitHub and Dropbox save under it, see cloud.js)
function showTitle() {
  if (home) return; // the start screen keeps its own title
  getDrawing(room).then((r) => {
    S.title = r?.title && r.title !== room ? r.title : null;
    if (!focus) document.title = S.title ? `${S.title} — zibzo` : `zibzo — ${room}`;
  }).catch(() => {});
}
function libButton(parent, text, fn, title = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (title) b.title = title;
  b.onclick = (e) => { e.preventDefault(); fn(); };
  parent.appendChild(b);
  return b;
}

function libCard(r, trash) {
  const card = document.createElement('div');
  card.className = 'libcard' + (r.id === room ? ' here' : '');
  const thumb = document.createElement('button');
  thumb.type = 'button';
  thumb.className = 'libthumb';
  const url = libThumb(r);
  if (url) thumb.style.backgroundImage = `url("${url}")`; else thumb.classList.add('empty');
  thumb.title = trash ? 'In the trash' : 'Open';
  if (!trash) thumb.onclick = () => (r.id === room ? libDialog.close() : libGo(r.id));
  card.appendChild(thumb);
  const info = document.createElement('div');
  info.className = 'libinfo';
  const b = document.createElement('b');
  b.textContent = r.title || r.id;
  b.title = r.title || r.id;
  const n = Object.keys(r.doc?.objects || {}).length;
  const span = document.createElement('span');
  span.textContent = trash ? `deleted ${libWhen(r.deleted)}` : `${libWhen(r.updated)} · ${n} object${n === 1 ? '' : 's'}${r.id === room ? ' · open here' : ''}`;
  info.append(b, span);
  card.appendChild(info);
  const acts = document.createElement('div');
  acts.className = 'libacts';
  if (trash) {
    libButton(acts, 'Restore', () => updateDrawing(r.id, { deleted: undefined }).then(libRender));
    libButton(acts, 'Delete forever', () => {
      if (!confirm(`Delete "${r.title || r.id}" forever? This cannot be undone.`)) return;
      removeDrawing(r.id).then(libRender);
    });
  } else {
    libButton(acts, 'Open', () => (r.id === room ? libDialog.close() : libGo(r.id)));
    libButton(acts, 'New tab', () => window.open(pageUrl({ room: r.id }), '_blank'), 'Open in another tab (the tabs stay in sync)');
    libButton(acts, 'Rename', () => {
      const t = prompt('New name of the drawing', r.title || r.id);
      if (!t || !t.trim()) return;
      const title = t.trim().slice(0, 80);
      // the file on GitHub or Dropbox moves to the new name first (the saves go on there)
      cloudRename(r.id, r.title, title).finally(() => updateDrawing(r.id, { title }).then(() => { libRender(); if (r.id === room) showTitle(); }));
    });
    libButton(acts, 'Duplicate', async () => {
      const id = await createDrawing(roomName((r.title || r.id) + '-copy'), `${r.title || r.id} (copy)`, r.doc);
      libRender();
      libSay(`Copy created: ${id}`);
    });
    libButton(acts, 'Download', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ format: FILE_FORMAT, version: 1, app: APP_VERSION, room: r.id, title: r.title, saved: new Date(r.updated).toISOString(), doc: r.doc })], { type: 'application/json' }));
      a.download = `${r.id}.${FILE_EXT}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, `Download as a .${FILE_EXT} file`);
    libButton(acts, 'Delete', () => updateDrawing(r.id, { deleted: Date.now() }).then(() => { libRender(); libSay(`"${r.title || r.id}" went to the trash (kept for ${TRASH_DAYS} days)`); }));
  }
  card.appendChild(acts);
  return card;
}

// ---- examples shipped with the site (public/examples/index.json + one .zibzo file each)
//
// They are plain files next to the app (the service worker stores them too, so they work offline).
// "Add" copies one into the library as a new drawing named after it (vases, vases-2, ...); the example never changes.

export const EXAMPLES_INDEX = 'examples/index.json';
let examples = null; // promise of [{ file, title, about, raw }]

export function loadExamples() {
  if (!examples) {
    examples = fetch(EXAMPLES_INDEX).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`examples: ${r.status}`))))
      .then((list) => Promise.all((list.examples || []).map(async (ex) => {
        const r = await fetch(`examples/${ex.file}`);
        const raw = r.ok ? await r.json() : null;
        return isDrawingFile(raw) ? { ...ex, raw } : null;
      })))
      .then((all) => all.filter(Boolean))
      .catch((e) => { examples = null; throw e; });
  }
  return examples;
}

// copies an example into the library; returns the new drawing's id
export async function addExample(ex) {
  return createDrawing(roomName(ex.title || ex.file.replace(/\.zibzo$/i, '')), ex.title, cleanDoc(ex.raw.doc));
}

function exampleCard(ex) {
  const r = { id: `example:${ex.file}`, updated: 0, doc: ex.raw.doc };
  const card = document.createElement('div');
  card.className = 'libcard';
  const thumb = document.createElement('button');
  thumb.type = 'button';
  thumb.className = 'libthumb';
  const url = libThumb(r);
  if (url) thumb.style.backgroundImage = `url("${url}")`; else thumb.classList.add('empty');
  thumb.title = 'Add to my drawings and open it';
  const info = document.createElement('div');
  info.className = 'libinfo';
  const b = document.createElement('b');
  b.textContent = ex.title;
  const span = document.createElement('span');
  span.className = 'about';
  span.textContent = ex.about || '';
  info.append(b, span);
  const acts = document.createElement('div');
  acts.className = 'libacts';
  const add = async (open) => {
    try {
      const id = await addExample(ex);
      if (open) return libGo(id);
      libRender();
      libSay(`"${ex.title}" is now among your drawings (${id})`);
    } catch (e) { libSay(e.message, true); }
    return null;
  };
  thumb.onclick = () => add(true);
  libButton(acts, 'Add and open', () => add(true));
  libButton(acts, 'Add', () => add(false), 'Add to my drawings without opening it');
  card.append(thumb, info, acts);
  return card;
}

let examplesShown = null; // the cards are made once per page
function examplesRender() { return (examplesShown ||= examplesFill()); }
async function examplesFill() {
  const box = $('libExamples');
  box.textContent = 'Loading the examples…';
  try {
    const list = await loadExamples();
    box.textContent = '';
    for (const ex of list) box.appendChild(exampleCard(ex));
    if (!list.length) box.textContent = 'No examples here.';
  } catch {
    box.textContent = 'The examples could not be loaded (they need the internet the first time).';
    examplesShown = null; // try again next time
  }
}

let libList = [];
async function libRender() {
  if (!libDialog.open) return;
  try { libList = await listDrawings(); } catch (e) { return libSay(e.message, true); }
  const live = libList.filter((r) => !r.deleted).sort((a, b) => b.updated - a.updated);
  const gone = libList.filter((r) => r.deleted).sort((a, b) => b.deleted - a.deleted);
  const list = $('libList'), trash = $('libTrash');
  list.textContent = '';
  trash.textContent = '';
  for (const r of live) list.appendChild(libCard(r, false));
  for (const r of gone) trash.appendChild(libCard(r, true));
  if (!live.length) {
    const p = document.createElement('p');
    p.style.gridColumn = '1 / -1'; // the whole width of the grid
    p.style.margin = '0';
    p.textContent = 'No drawings yet. Start a new one, or add an example below.';
    list.appendChild(p);
  }
  // with no drawings yet, the examples are open; otherwise they wait folded until tapped
  const exBox = $('libExamplesBox');
  if (!live.length && !exBox.dataset.touched) exBox.open = true;
  if (exBox.open) examplesRender();
  $('libTrashBox').hidden = !gone.length;
  $('libTrashBox').querySelector('summary').textContent = `Trash (${gone.length})`;
}

// { examples: true } opens it with the examples unfolded and in view (start screen "An example")
export async function openLibrary({ examples: showExamples = false } = {}) {
  libSay('');
  libForm.elements.title.value = '';
  libDialog.showModal();
  const exBox = $('libExamplesBox');
  if (showExamples) { exBox.open = true; exBox.dataset.touched = '1'; }
  await libRender();
  if (showExamples) exBox.scrollIntoView({ block: 'start' });
  const kept = await keepStorage();
  $('libKeep').textContent = kept === true ? 'The drawings are kept in this browser (it will not erase them to free space). Save to the cloud or back up to keep copies elsewhere.'
    : 'The browser may erase these drawings if it runs short of space or, on Safari, after 7 days without a visit. Install zibzo as an app, save to the cloud, or back up.';
  $('libInstall').hidden = !installPrompt;
}

async function libImport(files) {
  let made = 0, last = '';
  const newer = []; // files saved by a newer zibzo: what this version doesn't know was left out
  for (const file of files) {
    try {
      const raw = JSON.parse(await file.text());
      const src = isDrawingFile(raw) ? raw.doc : raw;
      if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects) throw new Error('not a drawing');
      const base = file.name.replace(/\.(zibzo|mexendo|json)$/i, '');
      last = await createDrawing(roomName(base), (isDrawingFile(raw) && raw.title) || base, cleanDoc(src));
      made++;
      if (isNewerFile(raw)) newer.push(`${file.name} (zibzo ${fileAppVersion(raw)})`);
    } catch { libSay(`${file.name} is not a zibzo drawing file`, true); }
  }
  if (made) {
    libRender();
    const done = made === 1 ? `Created the drawing ${last}` : `Created ${made} drawings`;
    if (newer.length) libSay(`${done}. From a newer zibzo than this one (${APP_VERSION}), so what it does not know was left out: ${newer.join(', ')}`, true);
    else libSay(done);
  }
}

// ---- installable and offline app (service worker, only without a server)
let installPrompt = null;
async function installApp() {
  if (!installPrompt) return libSay('Use the browser menu to install (on iPad: Share, then Add to Home Screen)');
  installPrompt.prompt();
  const r = await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  $('libInstall').hidden = true;
  if (r?.outcome === 'accepted') libSay('zibzo is installed: it opens from the dock / home screen and works offline');
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initLibrary() {
  libDialog = $('libDialog');
  libForm = $('libForm');
  libPick = $('libPick');

  onLibraryChange(() => libRender());
  const exBox = $('libExamplesBox');
  exBox.addEventListener('toggle', () => { if (exBox.open) examplesRender(); });
  exBox.querySelector('summary').addEventListener('click', () => { exBox.dataset.touched = '1'; });
  libPick.onchange = () => { if (libPick.files?.length) libImport([...libPick.files]); libPick.value = ''; };

  libForm.addEventListener('submit', (e) => e.preventDefault());
  libForm.addEventListener('click', async (e) => {
    const what = e.target.closest('button')?.getAttribute('data-do');
    if (!what) return;
    if (what === 'close') return libDialog.close();
    if (what === 'import') return libPick.click();
    if (what === 'install') return installApp();
    if (what === 'new') {
      const title = libForm.elements.title.value.trim().slice(0, 80) || 'Untitled';
      const id = await createDrawing(title === 'Untitled' ? randomRoom() : roomName(title), title, newDoc());
      return libGo(id);
    }
    if (what === 'backup') {
      const all = libList.filter((r) => !r.deleted);
      if (!all.length) return libSay('There is nothing to back up yet');
      const files = all.map((r) => ({ name: `${r.id}.${FILE_EXT}`, data: JSON.stringify({ format: FILE_FORMAT, version: 1, app: APP_VERSION, room: r.id, title: r.title, saved: new Date(r.updated).toISOString(), doc: r.doc }) }));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([zipStore(files)], { type: 'application/zip' }));
      a.download = `zibzo-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      return libSay(`${a.download}: ${all.length} drawing${all.length === 1 ? '' : 's'}. "Open files as new drawings" brings them back (unzip first).`);
    }
    return null;
  });
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (libDialog.open) $('libInstall').hidden = false; });

  if (LOCAL) {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      const hadWorker = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('zibzo: no offline mode', e));
      // new version published: notify once (the new code applies from the next load)
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) toast('zibzo was updated: reload the page to use the new version'); });
    }
    // came back from the browser's page cache (back button): reload so tab syncing starts again
    addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
    if (!canSyncTabs && !soloNote()) setTimeout(() => toast(`On this address the tabs of the same drawing do not sync, and zibzo does not work offline. Open ${syncAddress()} instead`), 1500);
    // An old server.mjs (started before this version) serves the "no server" mode.js: the page
    // would land here, with the browser's drawings and not the server's. If a server is answering, warn.
    if (!params.has('mode') && location.protocol === 'http:') { // server.mjs is http; GitHub Pages, https
      fetch('api/room/main.json', { cache: 'no-store' }).then((r) => {
        if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
          S.stale = S.oldServer = true;
          updateChips();
          toast('The zibzo server here runs an old version: stop it (Ctrl+C) and start it again, then reload');
        }
      }).catch(() => {});
    }
    // the name given in the library goes into the tab title, and follows a rename (here or in another tab)
    showTitle();
    onLibraryChange((id) => { if (id === room) showTitle(); });
  }
}
