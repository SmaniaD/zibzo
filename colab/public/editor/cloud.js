// cloud.js — cloud: GitHub, Dropbox and autosave by a single tab
// (moved out of app.js; the parts connect through import/export, see app.js)

import { el, store, STORE_PREFIX } from '../ui.js';
import { DROPBOX_APP_KEY, dropbox, dropboxCanRedirect, dropboxLogin, dropboxLoginUrl } from '../dropbox.js';
import { canonical, cleanDir, github, parseRepo, repoFile } from '../github.js';
import { toSVG } from '../shared.js';
import { $, LOCAL, MODE, S, actionButtons, focus, home, pageUrl, room, roomName } from './state.js';
import { updateDrawing } from '../library.js';
import { net } from './net.js';
import { toast } from './chips.js';
import { openPopup } from './palettes.js';
import { FILE_EXT, OLD_EXT, importDrawing } from './files.js';

let ghDialog, ghForm, ghStatus; // valid after initCloud()

// ---- GitHub: the figures in the person's repository, one commit per save (see github.js)
// Settings kept only in this browser: repository, folder, branch, token, and the two options.
export const gh = {
  cfg: { repo: '', dir: 'figures', branch: '', token: '', svg: true, auto: false, every: 5, ...store.get('github', null) },
  shas: store.get('ghsha', null) || {}, // the last state of each file this browser saw or saved
  lastText: null, // the drawing as it was at the last save (to know whether it changed)
  savedRev: -1, // S.rev of the drawing that is on GitHub (-1: not known yet)
  known: false, // already checked against GitHub in this session?
  busy: false, lastTry: Date.now(), warned: '', dot: null, dotState: '',
};
// ---- Dropbox: the other cloud (see dropbox.js). The button, the dot, the menu and the saving are the
// same; only who we talk to changes. `cloudKind` says which of the two is in use in this browser.
const dbx = { cfg: { appKey: DROPBOX_APP_KEY, dir: '', refresh: '', access: '', expires: 0, account: '', who: '', svg: true, auto: false, every: 5, ...store.get('dropbox', null) } };
const dbxStore = () => store.set('dropbox', dbx.cfg);
let cloudKind = store.get('cloud', 'github') === 'dropbox' ? 'dropbox' : 'github';
const isDbx = () => cloudKind === 'dropbox';
export const cloudCfg = () => (isDbx() ? dbx.cfg : gh.cfg);
export const cloudName = () => (isDbx() ? 'Dropbox' : 'GitHub');
const cloudApi = () => (isDbx() ? dropbox(dbx.cfg, dbxStore) : github(gh.cfg));
export const ghReady = () => (isDbx() ? !!(dbx.cfg.appKey && dbx.cfg.refresh) : !!(gh.cfg.repo && gh.cfg.token));
// The file is named after the drawing's name in the library (Daniel, 2026-12-02: a renamed drawing saves under
// its new name from then on; the old file stays); without a name, after the room code
export const cloudBase = (title = S.title, id = room) => {
  const t = String(title || '').replace(/[\u0000-\u001f/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.-]+$/g, '').slice(0, 80);
  return t || cloudFile(id) || id;
};
// A drawing was renamed in the library: its file (and its SVG copy) is moved on GitHub or Dropbox to the
// new name, so the next saves continue it (Daniel, 2026-12-02). Dropbox carries the revisions along; GitHub
// keeps the old commits in the repository. Nothing there yet: nothing to move.
export async function cloudRename(id, oldTitle, newTitle) {
  if (!ghReady()) return;
  const from = cloudBase(oldTitle, id), to = cloudBase(newTitle, id);
  if (from === to) return;
  const api = cloudApi(), mine = id === room;
  if (mine) gh.busy = true; // (this tab doesn't save while the file moves)
  try {
    const sub = cloudSub(id);
    const m = await api.move(ghPath(FILE_EXT, from, sub), ghPath(FILE_EXT, to, sub), `${id}: renamed to "${to}"`);
    if (!m) return;
    if (m.sha) ghRemember(ghPath(FILE_EXT, to, sub), m.sha);
    try { await api.move(ghPath('svg', from, sub), ghPath('svg', to, sub), `${id}: SVG copy renamed`); } catch { /* the SVG copy is rewritten at the next save */ }
    toast(`Renamed on ${cloudName()}: ${to}.${FILE_EXT}`);
  } catch (e) {
    toast(`${cloudName()}: could not rename the file (${e.message}); the next save goes to "${to}.${FILE_EXT}"`);
  } finally {
    if (mine) gh.busy = false;
  }
}
// Each drawing may live in a subfolder of the cloud folder (Daniel, 2026-12-02: folders to organize the
// drawings). Kept per room in this browser: zibzo.cloudsub = { room: 'sub/folder' } ('' = the top folder).
export const cloudSub = (id = room) => String((store.get('cloudsub', null) || {})[id] || '');
const setCloudSub = (id, sub) => { const m = { ...store.get('cloudsub', null) }; if (sub) m[id] = sub; else delete m[id]; store.set('cloudsub', m); };
// the file name a drawing opened from the cloud came with (its room is "sub-name"): it keeps saving under it
const cloudFile = (id) => String((store.get('cloudfile', null) || {})[id] || '');
const setCloudFile = (id, name) => store.set('cloudfile', { ...store.get('cloudfile', null), [id]: name });
const cloudJoin = (...parts) => parts.filter(Boolean).join('/');
const ghPath = (ext, name = cloudBase(), sub = cloudSub()) => cloudJoin(cloudCfg().dir, sub, name + '.' + ext);
const ghKey = (path) => (isDbx() ? `dropbox:${dbx.cfg.account}/${path}` : `${gh.cfg.repo}@${gh.cfg.branch}/${path}`);
// Always read and written in storage (not only in memory): another tab of the same browser
// may have saved in the meantime, and the tab that takes over autosave needs to know.
const ghRemember = (path, sha) => { gh.shas = { ...store.get('ghsha', null), [ghKey(path)]: sha }; store.set('ghsha', gh.shas); };
const ghKnownSha = (path) => (store.get('ghsha', null) || {})[ghKey(path)];

// ---- Only one tab saves on its own. With the same figure open in several tabs of this browser,
// autosave (GitHub or Dropbox) belongs to one of them: the one holding the "turn", a record
// in localStorage {tab id, when} renewed at every clock tick. If the tab closes, it releases
// the turn; if it dies without releasing, the turn expires in 90 s (hidden tabs only tick ~once a minute)
// and another tab takes over. Doesn't use navigator.locks: it doesn't exist over http on the local network (the tablet).
const TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
const LEAD_TTL = 90000;
const leads = {}; // turn name ('cloud') -> key this tab holds now
function tabLetGo(name) {
  const k = leads[name];
  if (!k) return;
  try { if (store.get(k, null)?.id === TAB_ID) localStorage.removeItem(STORE_PREFIX + k); } catch { /* no storage */ }
  leads[name] = '';
}
// `active`: does this tab want to save on its own now? Returns whether it holds the turn for `key`.
function tabLead(name, key, active) {
  if (!active) { tabLetGo(name); return false; }
  if (leads[name] && leads[name] !== key) tabLetGo(name); // switched figure or cloud
  const now = Date.now(), cur = store.get(key, null);
  if (cur && cur.id !== TAB_ID && now - cur.t < LEAD_TTL) return false; // another live tab holds the turn
  store.set(key, { id: TAB_ID, t: now });
  if (store.get(key, null)?.id !== TAB_ID) return false; // another tab took it at the same instant
  leads[name] = key;
  return true;
}
const ghLeadKey = () => (isDbx() ? 'dblead:' : 'ghlead:') + ghKey(ghPath(FILE_EXT));
const ghLead = () => tabLead('cloud', ghLeadKey(), !!(cloudCfg().auto && ghReady() && !focus));

// Tells the other tabs that this figure is saved in the cloud like this (the drawing's hash), so
// their dot turns green and their clock starts counting again.
function ghHash(text) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36) + ':' + text.length; }
function ghTellTabs(path, docText) { store.set('ghsaved', { key: ghKey(path), h: ghHash(docText), t: Date.now(), tab: TAB_ID }); }
// The dot on the corner of the cloud button says how the figure stands relative to GitHub:
//   green = saved there;  red = there are changes not saved yet;
//   orange = saving now;  gray = not checked yet.  Without settings, it doesn't show.
const GH_DOT = {
  saved: ['#2f9e44', 'Saved to %'],
  dirty: ['#e03131', 'Changes not saved to % yet'],
  busy: ['#f08c00', 'Saving to %…'],
  unknown: ['#868e96', 'Not checked against % yet'],
};
export function ghDot(flash = false) {
  const b = actionButtons.github;
  if (!b) return;
  const state = !ghReady() || focus ? '' : gh.busy ? 'busy' : !gh.known ? 'unknown' : S.rev === gh.savedRev ? 'saved' : 'dirty';
  if (state === gh.dotState && !flash) return; // called on every drawing change: only touches the screen when the state changes
  gh.dotState = state;
  if (!gh.dot) {
    gh.dot = el('g', { transform: 'translate(41 9)', 'pointer-events': 'none' }, b.g);
    gh.dotTip = el('title', null, gh.dot);
    gh.dotCircle = el('circle', { r: 6.5, stroke: 'white', 'stroke-width': 2 }, gh.dot);
  }
  gh.dot.setAttribute('display', state ? 'inline' : 'none');
  gh.dot.setAttribute('data-state', state);
  if (!state) return;
  gh.dotCircle.setAttribute('fill', GH_DOT[state][0]);
  gh.dotTip.textContent = GH_DOT[state][1].replace('%', cloudName());
  if (flash) { // just saved: the dot grows for a moment
    gh.dotCircle.setAttribute('r', 10);
    setTimeout(() => gh.dotCircle.setAttribute('r', 6.5), 700);
  }
}
// marks that drawing number `rev` is the one on GitHub
function ghSaved(rev, flash = false) { gh.savedRev = rev; gh.known = true; ghDot(flash); }

// when opening the room (and when changing settings): is the figure on GitHub the same as this one?
export async function ghCheck() {
  if (!ghReady() || focus || gh.busy) return ghDot();
  const rev = S.rev, docText = canonical(S.doc), path = ghPath(FILE_EXT), kind = cloudKind;
  try {
    const remote = await cloudApi().read(path);
    if (kind !== cloudKind) return null; // the cloud was switched while the answer was coming
    let same = false;
    if (remote) try { same = canonical(JSON.parse(remote.text).doc) === docText; } catch { /* not one of our files */ }
    if (same) { gh.lastText = docText; ghRemember(path, remote.sha); ghTellTabs(path, docText); return ghSaved(rev); }
    gh.known = true; // checked: what is there is different (or there is nothing there)
    return ghDot();
  } catch { return ghDot(); } // no connection or token refused: stays "not checked"
}

const ghSpot = () => { const r = actionButtons.github.g.getBoundingClientRect(); return [r.left, r.bottom + 8]; };

// On closing the drawing: saves it to the cloud now, if autosave is on and it changed (resolves when done)
export async function cloudSaveNow() {
  if (!ghReady() || !cloudCfg().auto || focus || home) return;
  for (let i = 0; gh.busy && i < 100; i++) await new Promise((ok) => setTimeout(ok, 100)); // a save in progress
  if (canonical(S.doc) !== gh.lastText) await saveToGitHub({ auto: true }).catch(() => {});
}

// Saves the figure. `auto`: called by the clock (asks nothing, doesn't insist);
// `replace`: the person already answered that they want to replace the version there.
async function saveToGitHub({ auto = false, replace = false } = {}) {
  if (focus) return auto ? null : toast(`Go back to the whole drawing to save it to ${cloudName()}`);
  if (!ghReady()) return auto ? null : openGitHubDialog();
  if (gh.busy) return null;
  const rev = S.rev, docText = canonical(S.doc);
  if (docText === gh.lastText) { ghSaved(rev); return auto ? null : toast(`No changes since the last save to ${cloudName()}`); }
  // what will be saved is the drawing as of this instant, even if it changes while GitHub answers
  const n = Object.keys(S.doc.objects).length;
  const fileText = repoFile(room, S.doc, new Date().toISOString()), svgText = cloudCfg().svg ? toSVG(S.doc) : null;
  gh.busy = true;
  gh.lastTry = Date.now();
  ghDot();
  try {
    const api = cloudApi(), path = ghPath(FILE_EXT);
    const remote = await api.read(path);
    if (remote) {
      let same = false;
      try { same = canonical(JSON.parse(remote.text).doc) === docText; } catch { /* a file that isn't ours: replaced if the person wants */ }
      if (same) { gh.lastText = docText; ghRemember(path, remote.sha); ghTellTabs(path, docText); gh.busy = false; ghSaved(rev); return auto ? null : toast(`${cloudName()} already has this version`); }
      // Changed there since the last time this browser saved (or it never saved): another person,
      // another device, or a different figure with the same name. Only the person decides.
      if (!replace && remote.sha !== ghKnownSha(path)) {
        if (!auto) return ghAskReplace();
        if (gh.warned !== remote.sha) { gh.warned = remote.sha; toast(`${cloudName()} has another version of this figure: use "Save to ${cloudName()} now" to decide`); }
        return null;
      }
    }
    const w = await api.write(path, fileText, `${room}: ${auto ? 'auto-save' : 'save'} (${n} object${n === 1 ? '' : 's'})`, remote ? remote.sha : undefined);
    ghRemember(path, w.sha);
    ghTellTabs(path, docText);
    gh.lastText = docText;
    gh.warned = '';
    gh.busy = false;
    ghSaved(rev, true); // the dot turns green and blinks
    if (svgText !== null) {
      try {
        const sp = ghPath('svg'), old = await api.read(sp);
        if (!old || old.text !== svgText) await api.write(sp, svgText, `${room}: SVG copy`, old ? old.sha : undefined);
      } catch (e) { return toast(`Saved to ${cloudName()}, but the SVG copy failed: ${e.message}`); }
    }
    return toast(`${auto ? 'Auto-saved' : 'Saved'} to ${cloudName()}${isDbx() ? '' : ` (commit ${w.commit.slice(0, 7)})`}`);
  } catch (e) {
    return toast(e.status === 409 || e.status === 422 ? `The figure changed on ${cloudName()} this very moment: try again` : (auto ? `Auto-save to ${cloudName()} failed: ` : '') + e.message);
  } finally {
    gh.busy = false;
    gh.known = true;
    ghDot();
  }
}

function ghAskReplace() {
  toast(`${cloudName()} has another version of this figure (saved elsewhere). Its history is kept either way.`);
  openPopup(...ghSpot(), [
    [`Replace the version on ${cloudName()}`, () => saveToGitHub({ replace: true })],
    ['Cancel', () => {}],
  ], 300);
}

// Opens a figure from the repository (or an old version of it) in a new tab, in its own room.
// The tab is opened right at the tap (otherwise the browser blocks it) and gets the address when the file arrives.
// `tag` tells apart the room of each version (Dropbox revisions all start alike: the date goes there).
// `ext`: old files (.mexendo) open too; the figure is then saved as .zibzo.
// `sub`: the subfolder the file is in (the new room keeps saving there). `here`: open in this tab (start screen).
function ghOpen(name, sha, tag = sha ? sha.slice(0, 7) : '', ext = FILE_EXT, sub = cloudSub(), here = false) {
  const base = sub ? `${sub}-${name}` : name;
  const target = roomName(sha ? `${base}-${tag}` : base);
  const tab = here ? null : window.open('', '_blank');
  cloudApi().read(ghPath(ext, name, sub), sha).then((f) => {
    if (!f) throw new Error(`That file is no longer on ${cloudName()}`);
    if (!sha) { setCloudSub(target, sub); if (name !== target) setCloudFile(target, name); }
    // the new room takes the file from here when it opens; if it is the figure itself (not a version), its history continues
    const pend = { text: f.text, path: sha || ext !== FILE_EXT ? null : ghPath(FILE_EXT, name, sub), sha: f.sha };
    store.set('pending.' + target, pend);
    // too big for localStorage (with images): the new tab asks this one for the file by message
    let big = false;
    if (!store.get('pending.' + target, null)) { if (!handOver(target, pend)) throw new Error('The figure is too large to hand over to a new tab'); big = true; }
    const url = pageUrl(big ? { room: target, handoff: 1 } : { room: target });
    if (tab) tab.location = url; else location.href = url;
  }).catch((e) => { if (tab) tab.close(); toast(e.message); });
}

// when opening a room: is there a GitHub file waiting for it?
// the big figure another tab kept for this room (see ghOpen)
const handoffs = new Map();
let handoffCh = null;
export function handOver(target, pend) {
  if (!('BroadcastChannel' in window)) return false;
  if (!handoffCh) {
    handoffCh = new BroadcastChannel('zibzo-handoff');
    handoffCh.onmessage = (e) => {
      const m = e.data;
      if (m && m.ask && handoffs.has(m.ask)) { handoffCh.postMessage({ give: m.ask, p: handoffs.get(m.ask) }); handoffs.delete(m.ask); }
    };
  }
  handoffs.set(target, pend);
  return true;
}
export function ghPending() {
  const p = store.get('pending.' + room, null);
  if (!p) {
    if (!new URLSearchParams(location.search).has('handoff') || !('BroadcastChannel' in window)) return;
    const ch = new BroadcastChannel('zibzo-handoff');
    const t = setTimeout(() => ch.close(), 10000);
    ch.onmessage = (e) => { if (e.data && e.data.give === room) { clearTimeout(t); ch.close(); usePending(e.data.p); } };
    ch.postMessage({ ask: room });
    return;
  }
  store.set('pending.' + room, null);
  usePending(p);
}
function usePending(p) {
  if (Object.keys(S.doc.objects).length) return toast('This room already has a drawing: the saved figure was not loaded');
  importDrawing(p.text, { keep: true });
  // a figure from a subfolder: its library name is the file's name, not the room code "sub-name"
  if (LOCAL && cloudFile(room)) {
    updateDrawing(room, { title: cloudFile(room) }).then((r) => {
      if (!r) return;
      S.title = r.title; // (the library tells only the other tabs)
      if (!focus) document.title = `${r.title} — zibzo`;
    }).catch(() => {});
  }
  if (p.path) { ghRemember(p.path, p.sha); gh.lastText = canonical(S.doc); ghSaved(S.rev); }
}

const ghWhen = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); };

async function ghHistory() {
  const at = ghSpot();
  try {
    const list = await cloudApi().history(ghPath(FILE_EXT), 10);
    if (!list.length) return toast(`This figure has no versions on ${cloudName()} yet`);
    toast('Tap a version to open it in another tab');
    return openPopup(...at, list.map((c) => [`${ghWhen(c.date)}  ·  ${c.message.replace(room + ': ', '')}`, () => ghOpen(cloudBase(), c.sha, isDbx() ? c.date.replace(/\D/g, '').slice(0, 14) : undefined)]), 340);
  } catch (e) { return toast(e.message); }
}

// ---- The cloud folder as a browser: subfolders and figures; open one, make a folder, move this figure into one
let cbDialog, cbSub = '';
// an HTML element (ui.js el() makes SVG ones)
const hel = (tag, attrs = {}, text = '') => { const n = document.createElement(tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text) n.textContent = text; return n; };
const cbSay = (text, bad = false) => { const p = $('cbStatus'); p.textContent = text; p.className = bad ? 'bad' : ''; };
export async function ghList() {
  if (!ghReady()) return openGitHubDialog();
  cbSub = home ? '' : cloudSub();
  cbSay('');
  if (!cbDialog.open) cbDialog.showModal();
  return cbRender();
}
async function cbRender() {
  $('cbTitle').textContent = `Drawings on ${cloudName()}`;
  $('cbMove').hidden = home || !!focus;
  $('cbMove').textContent = cbSub === cloudSub() ? 'This drawing is saved here' : 'Move this drawing here';
  $('cbMove').disabled = cbSub === cloudSub();
  // the path: the top folder and each subfolder, tap to go up
  const path = $('cbPath');
  path.textContent = '';
  const crumbs = [['Top folder', '']];
  cbSub.split('/').filter(Boolean).forEach((n, i, all) => crumbs.push([n, all.slice(0, i + 1).join('/')]));
  crumbs.forEach(([n, sub], i) => {
    if (i) path.append(' / ');
    const b = hel('button', { type: 'button', class: 'crumb' + (sub === cbSub ? ' here' : '') });
    b.textContent = n;
    b.onclick = () => { cbSub = sub; cbRender(); };
    path.append(b);
  });
  const list = $('cbList');
  list.textContent = 'Asking ' + cloudName() + '…';
  let items;
  try { items = await cloudApi().list(cloudJoin(cloudCfg().dir, cbSub)); } catch (e) { list.textContent = ''; return cbSay(e.message, true); }
  // .zibzo, and the old .mexendo files that don't yet have a .zibzo with the same name
  const files = new Map(), folders = [];
  for (const f of items) {
    if (f.folder) { if (!f.name.startsWith('.')) folders.push(f.name); continue; }
    const m = /^(.+)\.(zibzo|mexendo)$/.exec(f.name);
    if (m && (m[2] === FILE_EXT || !files.has(m[1]))) files.set(m[1], m[2]);
  }
  list.textContent = '';
  const row = (icon, text, fn, cls) => {
    const b = hel('button', { type: 'button', class: 'cbitem ' + cls });
    b.append(hel('span', { class: 'cbicon' }, icon), hel('span', {}, text));
    b.onclick = fn;
    list.append(b);
  };
  for (const n of folders.sort((x, y) => x.localeCompare(y))) row('📁', n, () => { cbSub = cloudJoin(cbSub, n); cbRender(); }, 'folder');
  const mine = !home && cbSub === cloudSub();
  for (const n of [...files.keys()].sort((x, y) => x.localeCompare(y))) {
    row('🖉', n + (mine && n === cloudBase() ? '  (this one)' : files.get(n) === OLD_EXT ? '  (.mexendo)' : ''),
      () => { if (!home) cbDialog.close(); ghOpen(n, undefined, '', files.get(n), cbSub, home); if (home) cbSay('Opening…'); }, 'file');
  }
  if (!folders.length && !files.size) list.textContent = 'This folder is empty.';
}
async function cbNewFolder() {
  const t = prompt('Name of the new folder');
  const n = String(t || '').replace(/[\u0000-\u001f/\\:*?"<>|]+/g, '-').trim().replace(/^\.+/, '').slice(0, 60);
  if (!n) return;
  cbSay('Creating the folder…');
  try { await cloudApi().mkdir(cloudJoin(cloudCfg().dir, cbSub, n)); } catch (e) { return cbSay(e.message, true); }
  cbSub = cloudJoin(cbSub, n);
  cbSay(`Folder "${n}" created`);
  return cbRender();
}
// moves this figure's file (and its SVG copy) into the folder on screen; the next saves go there
async function cbMoveHere() {
  const sub = cbSub, from = ghPath(FILE_EXT), to = ghPath(FILE_EXT, cloudBase(), sub);
  if (from === to) return;
  gh.busy = true;
  cbSay('Moving…');
  try {
    const api = cloudApi();
    const m = await api.move(from, to, `${room}: moved to ${sub || 'the top folder'}`);
    if (m?.sha) ghRemember(to, m.sha);
    if (m) { try { await api.move(ghPath('svg'), ghPath('svg', cloudBase(), sub), `${room}: SVG copy moved`); } catch { /* rewritten at the next save */ } }
    setCloudSub(room, sub);
    cbSay(m ? `Moved to ${sub || 'the top folder'}` : `Not saved on ${cloudName()} yet: it will be saved in ${sub || 'the top folder'}`);
  } catch (e) {
    cbSay(e.message, true);
  } finally { gh.busy = false; }
  return cbRender();
}

export function ghMenu() {
  if (!ghReady()) return openGitHubDialog();
  return openPopup(...ghSpot(), [
    [`Save to ${cloudName()} now`, () => saveToGitHub()],
    ['Versions of this figure…', ghHistory],
    [`Open a figure or organize folders on ${cloudName()}…`, ghList],
    [`Auto-save every 5 min: ${cloudCfg().auto ? 'on' : 'off'}`, () => { const c = cloudCfg(); c.auto = !c.auto; ghStore(); toast(c.auto ? 'Auto-save on: every 5 minutes, when the drawing has changed' : 'Auto-save off'); }],
    ['Settings (GitHub or Dropbox)…', openGitHubDialog],
  ], 290);
}

function ghStore() {
  store.set('github', gh.cfg);
  dbxStore();
  store.set('cloud', cloudKind);
  actionButtons.github?.setActive(ghReady() && cloudCfg().auto);
  gh.dotState = '?'; // the cloud's name may have changed: redo the dot and its tooltip
  ghDot();
}

// back to the "not checked yet" state after changing cloud or settings
function cloudReset() {
  gh.lastText = null;
  gh.savedRev = -1;
  gh.known = false;
  gh.warned = '';
  gh.lastTry = Date.now();
  ghStore();
  ghCheck();
}

// End of Dropbox sign-in: exchanges the code for the keys and switches to Dropbox.
// `login` is what was stored at the start (dropboxLoginUrl) plus the chosen settings.
async function dbxConnect(code, login) {
  const cfg = { ...dbx.cfg, appKey: login.appKey, dir: login.dir, svg: !!login.svg, auto: !!login.auto, refresh: '', access: '', expires: 0, who: '' };
  await dropboxLogin(cfg, code, login);
  try { cfg.who = (await dropbox(cfg).check()).name; } catch { /* connected, just didn't say the name */ }
  dbx.cfg = cfg;
  cloudKind = 'dropbox';
  cloudReset();
  toast(`Dropbox connected${cfg.who ? ' as ' + cfg.who : ''}: figures go to the app's folder${cfg.dir ? ', in ' + cfg.dir : ''}`);
}
// when the page opens: is the person coming back from Dropbox sign-in?
export async function dbxReturn() {
  const b = S.ui.dbxBack;
  if (!b) return null;
  S.ui.dbxBack = null;
  store.set('dbxlogin', null);
  if (!b.code) return toast(`Dropbox was not connected${b.error ? ': ' + b.error : ''}`);
  try { return await dbxConnect(b.code, b); } catch (e) { return toast(e.message); }
}
let dbxLoginNow = null; // sign-in by pasted code: what was asked of Dropbox, waiting for the code
function ghShowKind() {
  const d = ghForm.elements.kind.value === 'dropbox';
  $('ghPart').style.display = d ? 'none' : '';
  $('dbxPart').style.display = d ? '' : 'none';
  ghForm.querySelector('[data-do=connect]').style.display = dropboxCanRedirect() ? '' : 'none';
  $('dbxCodeRow').style.display = dbxLoginNow ? '' : 'none';
  // the return address must be registered in the app, letter by letter: show which one it is
  $('dbxBack').textContent = dropboxCanRedirect() ? `"Connect to Dropbox" only works if the app's Redirect URIs (Settings tab) has exactly: ${location.origin + location.pathname} — "Connect with a code" needs none.` : '';
  $('dbxWho').textContent = dbx.cfg.refresh ? `Connected${dbx.cfg.who ? ' as ' + dbx.cfg.who : ''}.` : 'Not connected yet.';
}
function openGitHubDialog() {
  const f = ghForm.elements;
  f.kind.value = cloudKind;
  f.repo.value = gh.cfg.repo;
  f.dir.value = gh.cfg.dir;
  f.branch.value = gh.cfg.branch;
  f.token.value = '';
  f.token.placeholder = gh.cfg.token ? '(saved: leave empty to keep it)' : 'github_pat_...';
  f.appKey.value = dbx.cfg.appKey;
  f.dbxDir.value = dbx.cfg.dir;
  f.code.value = '';
  dbxLoginNow = null;
  f.svg.checked = !!cloudCfg().svg;
  f.auto.checked = !!cloudCfg().auto;
  ghStatus.textContent = '';
  ghStatus.className = '';
  ghShowKind();
  ghDialog.showModal();
}
function ghFormCfg() {
  const f = ghForm.elements, repo = parseRepo(f.repo.value);
  if (!repo) return { error: 'Write the repository as user/name' };
  const token = f.token.value.trim() || gh.cfg.token;
  if (!token) return { error: 'Paste the access token' };
  return { cfg: { ...gh.cfg, repo, dir: cleanDir(f.dir.value), branch: f.branch.value.trim(), token, svg: f.svg.checked, auto: f.auto.checked } };
}
const ghSay = (text, bad = false) => { ghStatus.textContent = text; ghStatus.className = bad ? 'bad' : ''; };

// the dialog buttons when the chosen cloud is Dropbox
async function dbxDialogDo(what) {
  const f = ghForm.elements, appKey = f.appKey.value.trim(), dir = cleanDir(f.dbxDir.value);
  if (!/^[a-z0-9]{6,40}$/i.test(appKey)) return ghSay('Paste the App key of your Dropbox app', true);
  const want = { appKey, dir, svg: f.svg.checked, auto: f.auto.checked };
  if (what === 'connect' || what === 'code') {
    // 'connect': Dropbox sends the person back here;  'code': it shows a code to paste
    const back = what === 'connect' ? location.origin + location.pathname : '';
    const tab = back ? null : window.open('', '_blank'); // opened right at the tap, otherwise the browser blocks it
    let l;
    try { l = await dropboxLoginUrl({ ...dbx.cfg, appKey }, back); } catch (err) { if (tab) tab.close(); return ghSay(err.message, true); }
    const login = { ...want, verifier: l.verifier, state: l.state, redirect: l.redirect, room, mode: MODE };
    if (back) {
      store.set('dbxlogin', login);
      net.flush();
      location.href = l.url;
      return null;
    }
    dbxLoginNow = login;
    if (tab) { tab.opener = null; tab.location = l.url; }
    $('dbxLink').href = l.url;
    f.code.value = '';
    ghShowKind();
    f.code.focus();
    return ghSay(`${tab ? 'Allow the access in the Dropbox tab' : 'Open the Dropbox page (link above) and allow the access'}, then paste the code here and press Save settings`);
  }
  if (what === 'test') {
    if (!dbx.cfg.refresh) return ghSay('Connect to Dropbox first', true);
    ghSay('Asking Dropbox…');
    try {
      const api = dropbox(dbx.cfg, dbxStore), info = await api.check();
      const n = (await api.list(dir)).filter((i) => /\.(zibzo|mexendo)$/.test(i.name)).length;
      return ghSay(`OK: ${info.name}, ${n} figure${n === 1 ? '' : 's'} in ${dir ? 'the folder ' + dir : "the app's folder"}`);
    } catch (err) { return ghSay(err.message, true); }
  }
  const code = f.code.value.trim();
  if (dbxLoginNow && code) {
    ghSay('Asking Dropbox…');
    try { await dbxConnect(code, { ...dbxLoginNow, ...want }); } catch (err) { return ghSay(err.message, true); }
    dbxLoginNow = null;
    return ghDialog.close();
  }
  if (!dbx.cfg.refresh) return ghSay(dbxLoginNow ? 'Paste the code shown by Dropbox' : 'Connect to Dropbox first', true);
  if (appKey !== dbx.cfg.appKey) return ghSay('The App key changed: connect again', true);
  Object.assign(dbx.cfg, want);
  cloudKind = 'dropbox';
  cloudReset();
  ghDialog.close();
  return toast(`Dropbox: figures go to the app's folder${dir ? ', in ' + dir : ''}`);
}

// what runs when the page opens (app.js calls this, in the usual order)
export function initCloud() {
  if (!dbx.cfg.appKey) dbx.cfg.appKey = DROPBOX_APP_KEY;
  addEventListener('pagehide', () => { for (const name in leads) tabLetGo(name); });
  addEventListener('storage', (e) => {
    if (!e.newValue) return;
    let v;
    try { v = JSON.parse(e.newValue); } catch { return; }
    if (e.key === 'zibzo.github' || e.key === 'zibzo.dropbox' || e.key === 'zibzo.cloud') {
      // settings changed in another tab (turning autosave on/off, switching cloud, renewed key)
      if (e.key === 'zibzo.github') gh.cfg = { ...gh.cfg, ...v };
      else if (e.key === 'zibzo.dropbox') dbx.cfg = { ...dbx.cfg, ...v };
      else {
        const kind = v === 'dropbox' ? 'dropbox' : 'github';
        if (kind === cloudKind) return;
        cloudKind = kind;
        Object.assign(gh, { lastText: null, savedRev: -1, known: false, warned: '', lastTry: Date.now() });
        ghCheck();
      }
      actionButtons.github?.setActive(ghReady() && cloudCfg().auto);
      gh.dotState = '?';
      ghDot();
    } else if (e.key === 'zibzo.ghsaved') {
      if (!v || v.tab === TAB_ID || !ghReady() || focus || v.key !== ghKey(ghPath(FILE_EXT))) return;
      gh.lastTry = Math.max(gh.lastTry, v.t || 0);
      if (gh.busy) return;
      const docText = canonical(S.doc);
      if (ghHash(docText) === v.h) { gh.lastText = docText; ghSaved(S.rev); }
    }
  });

  // every 5 minutes, if the option is on and the drawing has changed; only in the tab holding the turn
  setInterval(() => {
    const every = Math.max(0.01, +cloudCfg().every || 5) * 60000;
    if (!home && ghLead() && S.online && Date.now() - gh.lastTry >= every) saveToGitHub({ auto: true });
  }, Math.min(30000, Math.max(250, ((+cloudCfg().every || 5) * 60000) / 4)));

  // the settings dialog (HTML): which cloud, the fields of each one and the two options
  cbDialog = $('cloudDialog');
  $('cloudForm').addEventListener('submit', (e) => e.preventDefault());
  $('cloudForm').addEventListener('click', (e) => {
    const what = e.target.closest('button')?.getAttribute('data-do');
    if (what === 'close') cbDialog.close();
    else if (what === 'mkdir') cbNewFolder();
    else if (what === 'move') cbMoveHere();
  });
  ghDialog = $('ghDialog');
  ghForm = $('ghForm');
  ghStatus = $('ghStatus');
  ghForm.addEventListener('submit', (e) => e.preventDefault());
  ghForm.addEventListener('change', (e) => { if (e.target.name === 'kind') { ghSay(''); ghShowKind(); } });
  ghForm.addEventListener('click', async (e) => {
    const what = e.target.closest('button')?.getAttribute('data-do');
    if (!what) return;
    if (what === 'cancel') return ghDialog.close();
    const toDropbox = ghForm.elements.kind.value === 'dropbox';
    if (what === 'forget') {
      if (toDropbox) {
        if (dbx.cfg.refresh) dropbox({ ...dbx.cfg }).revoke().catch(() => {}); // tell Dropbox, if possible
        Object.assign(dbx.cfg, { refresh: '', access: '', expires: 0, who: '', auto: false });
      } else {
        gh.cfg.token = '';
        gh.cfg.auto = false;
      }
      ghStore();
      ghDialog.close();
      return toast(toDropbox ? 'Dropbox disconnected: its keys were removed from this browser' : 'GitHub disconnected: the token was removed from this browser');
    }
    if (toDropbox) return dbxDialogDo(what);
    const r = ghFormCfg();
    if (r.error) return ghSay(r.error, true);
    if (what === 'test') {
      ghSay('Asking GitHub…');
      try {
        const info = await github(r.cfg).check();
        if (info.canPush === false) return ghSay(`${info.name} was found, but this token cannot write to it`, true);
        return ghSay(`OK: ${info.name} (${info.private ? 'private' : 'public'}), branch ${r.cfg.branch || info.branch}`);
      } catch (err) { return ghSay(err.message, true); }
    }
    gh.cfg = r.cfg;
    cloudKind = 'github';
    cloudReset();
    ghDialog.close();
    return toast(`GitHub: figures go to ${gh.cfg.repo}${gh.cfg.dir ? '/' + gh.cfg.dir : ''}`);
  });
}
