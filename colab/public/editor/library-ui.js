// library-ui.js — biblioteca de desenhos (sem servidor) e app instalável/offline
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { TRASH_DAYS, createDrawing, getDrawing, keepStorage, listDrawings, onLibraryChange, removeDrawing, updateDrawing } from '../library.js';
import { cleanDoc, newDoc, toSVG } from '../shared.js';
import { zipStore } from '../export.js';
import { canSyncTabs } from '../localhub.js';
import { $, LOCAL, S, focus, pageUrl, params, room, roomName } from './state.js';
import { net } from './net.js';
import { toast, updateChips } from './chips.js';
import { FILE_EXT, FILE_FORMAT, isDrawingFile } from './files.js';

// ---------------------------------------------------- biblioteca (sem servidor)
//
// Os desenhos deste aparelho (library.js): novo, abrir, renomear, duplicar, baixar, lixeira,
// abrir arquivos como desenhos novos e um backup .zip de todos. Cada desenho é uma sala.

let libDialog, libForm, libPick; // valem depois do initLibrary()

const libSay = (text, bad = false) => { $('libStatus').textContent = text; $('libStatus').className = bad ? 'bad' : ''; };
const libWhen = (t) => new Date(t).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const libGo = (id) => { net.flush(); location.href = pageUrl({ room: id }); };
const libThumbs = new Map(); // id -> { updated, url }

function libThumb(r) {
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
      if (t && t.trim()) updateDrawing(r.id, { title: t.trim().slice(0, 80) }).then(libRender);
    });
    libButton(acts, 'Duplicate', async () => {
      const id = await createDrawing(roomName((r.title || r.id) + '-copy'), `${r.title || r.id} (copy)`, r.doc);
      libRender();
      libSay(`Copy created: ${id}`);
    });
    libButton(acts, 'Download', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ format: FILE_FORMAT, version: 1, room: r.id, title: r.title, saved: new Date(r.updated).toISOString(), doc: r.doc })], { type: 'application/json' }));
      a.download = `${r.id}.${FILE_EXT}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, `Download as a .${FILE_EXT} file`);
    libButton(acts, 'Delete', () => updateDrawing(r.id, { deleted: Date.now() }).then(() => { libRender(); libSay(`"${r.title || r.id}" went to the trash (kept for ${TRASH_DAYS} days)`); }));
  }
  card.appendChild(acts);
  return card;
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
  if (!live.length) list.textContent = 'No drawings yet.';
  $('libTrashBox').hidden = !gone.length;
  $('libTrashBox').querySelector('summary').textContent = `Trash (${gone.length})`;
}

export async function openLibrary() {
  libSay('');
  libForm.elements.title.value = '';
  libDialog.showModal();
  libRender();
  const kept = await keepStorage();
  $('libKeep').textContent = kept === true ? 'The drawings are kept in this browser (it will not erase them to free space). Save to the cloud or back up to keep copies elsewhere.'
    : 'The browser may erase these drawings if it runs short of space or, on Safari, after 7 days without a visit. Install zibzo as an app, save to the cloud, or back up.';
  $('libInstall').hidden = !installPrompt;
}

async function libImport(files) {
  let made = 0, last = '';
  for (const file of files) {
    try {
      const raw = JSON.parse(await file.text());
      const src = isDrawingFile(raw) ? raw.doc : raw;
      if (!src || typeof src !== 'object' || !Array.isArray(src.layers) || !src.objects) throw new Error('not a drawing');
      const base = file.name.replace(/\.(zibzo|mexendo|json)$/i, '');
      last = await createDrawing(roomName(base), (isDrawingFile(raw) && raw.title) || base, cleanDoc(src));
      made++;
    } catch { libSay(`${file.name} is not a zibzo drawing file`, true); }
  }
  if (made) { libRender(); libSay(made === 1 ? `Created the drawing ${last}` : `Created ${made} drawings`); }
}

// ---- app instalável e offline (service worker, só sem servidor)
let installPrompt = null;
async function installApp() {
  if (!installPrompt) return libSay('Use the browser menu to install (on iPad: Share, then Add to Home Screen)');
  installPrompt.prompt();
  const r = await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  $('libInstall').hidden = true;
  if (r?.outcome === 'accepted') libSay('zibzo is installed: it opens from the dock / home screen and works offline');
}

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initLibrary() {
  libDialog = $('libDialog');
  libForm = $('libForm');
  libPick = $('libPick');

  onLibraryChange(() => libRender());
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
      const id = await createDrawing(roomName(title === 'Untitled' ? 'drawing' : title), title, newDoc());
      return libGo(id);
    }
    if (what === 'backup') {
      const all = libList.filter((r) => !r.deleted);
      if (!all.length) return libSay('There is nothing to back up yet');
      const files = all.map((r) => ({ name: `${r.id}.${FILE_EXT}`, data: JSON.stringify({ format: FILE_FORMAT, version: 1, room: r.id, title: r.title, saved: new Date(r.updated).toISOString(), doc: r.doc }) }));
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
      // versão nova publicada: avisa uma vez (o código novo vale a partir do próximo carregamento)
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) toast('zibzo was updated: reload the page to use the new version'); });
    }
    // voltou do cache de páginas do navegador (botão voltar): recarrega para a sincronização das abas recomeçar
    addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
    if (!canSyncTabs) setTimeout(() => toast('Here the tabs of the same drawing do not sync (this needs https or localhost)'), 1500);
    // Um server.mjs antigo (iniciado antes desta versão) entrega o mode.js de "sem servidor": a página
    // cairia aqui, com os desenhos do navegador e não os do servidor. Se há um servidor respondendo, avisa.
    if (!params.has('mode') && location.protocol === 'http:') { // o server.mjs é http; o GitHub Pages, https
      fetch('api/room/main.json', { cache: 'no-store' }).then((r) => {
        if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
          S.stale = S.oldServer = true;
          updateChips();
          toast('The zibzo server here runs an old version: stop it (Ctrl+C) and start it again, then reload');
        }
      }).catch(() => {});
    }
    // o nome dado na biblioteca vai para o título da aba
    if (!focus) getDrawing(room).then((r) => { if (r?.title && r.title !== room) document.title = `${r.title} — zibzo`; }).catch(() => {});
  }
}
