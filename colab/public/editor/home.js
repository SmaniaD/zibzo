// home.js — the start screen: "What are we drawing today?"
//
// Shows when the address has no ?room (first launch, the installed app, or after "Close this drawing").
// No drawing is opened behind it (app.js skips net.connect()), so nothing lands in the library until the
// person picks: a new drawing (with a name; empty = "draw" + 6 random digits), a recent one, the drawings on
// this device, GitHub / Dropbox (with folders, see cloud.js), a file from this computer, or an example.

import { createDrawing, listDrawings } from '../library.js';
import { newDoc } from '../shared.js';
import { store } from '../ui.js';
import { $, LOCAL, home, pageUrl, randomRoom, roomName } from './state.js';
import { libThumb, openLibrary } from './library-ui.js';
import { cloudName, ghList, ghReady } from './cloud.js';
import { pickFile } from './files.js';

const go = (id) => { location.href = pageUrl({ room: id }); };
const say = (text) => { $('homeStatus').textContent = text; };
const when = (t) => new Date(t).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric' });

async function createNew() {
  const input = $('homeName');
  const title = input.value.trim().slice(0, 80);
  const fresh = input.placeholder;
  if (!LOCAL) return go(title ? roomName(title) : fresh); // with a server: the room is born when it opens
  try {
    go(await createDrawing(title ? roomName(title) : fresh, title || fresh, newDoc()));
  } catch (e) { say(e.message); }
}

function card(parent, title, sub, thumb, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'hcard';
  const pic = document.createElement('span');
  pic.className = 'hthumb' + (thumb ? '' : ' empty');
  if (thumb) pic.style.backgroundImage = `url("${thumb}")`;
  const t = document.createElement('b');
  t.textContent = title;
  const s = document.createElement('span');
  s.textContent = sub;
  b.append(pic, t, s);
  b.onclick = fn;
  parent.append(b);
}

// the last drawings: from the library (with pictures) or, with a server, the rooms opened in this browser
async function recent() {
  const box = $('homeRecent');
  box.textContent = '';
  if (LOCAL) {
    let all = [];
    try { all = (await listDrawings()).filter((r) => !r.deleted).sort((a, b) => b.updated - a.updated); } catch { /* no library */ }
    for (const r of all.slice(0, 6)) card(box, r.title || r.id, when(r.updated), libThumb(r), () => go(r.id));
  } else {
    for (const r of (store.get('recent', []) || []).slice(0, 6)) if (r && r.id) card(box, r.id, when(r.t), '', () => go(r.id));
  }
  $('homeRecentBox').hidden = !box.childElementCount;
}

export function initHome() {
  const screen = $('home');
  if (!home) { screen.remove(); return; }
  // the splash (logo, copyright, license) shows alone first, over the start screen, which is already there
  // under it (so the editor never shows in between); the name field takes the keys once the splash is gone
  screen.hidden = false;
  if (window.zibzoSplash && document.getElementById('splash')) addEventListener('zibzo-splash-done', () => $('homeName').focus(), { once: true });
  document.title = 'zibzo';
  const name = $('homeName');
  name.placeholder = randomRoom();
  name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); createNew(); } });
  $('homeCreate').onclick = createNew;
  $('homeLibrary').hidden = !LOCAL;
  $('homeLibrary').onclick = () => openLibrary();
  $('homeExamples').hidden = !LOCAL; // examples go into the library, which only exists without a server
  $('homeExamples').onclick = () => openLibrary({ examples: true });
  const cloud = $('homeCloud');
  const label = () => { cloud.textContent = ghReady() ? `From ${cloudName()}` : 'From GitHub or Dropbox'; };
  label();
  cloud.onclick = () => { ghList(); };
  addEventListener('storage', label);
  $('homeFile').onclick = () => pickFile('here');
  // keys typed here are not the editor's shortcuts
  for (const t of ['keydown', 'keyup']) screen.addEventListener(t, (e) => e.stopPropagation());
  // this tab was sent here because the drawing was closed in another tab that could not close this one
  const closed = new URLSearchParams(location.search).get('closed');
  if (closed) say(`"${closed}" was closed and saved in another tab.`);
  recent();
}
