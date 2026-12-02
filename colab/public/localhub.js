// localhub.js — the serverless mode. The role of server.mjs moves into the browser:
//
//   - One tab per drawing is the "leader" (navigator.locks): it keeps the document, applies the
//     changes with the same logic as the server (room.js) and saves to IndexedDB (library.js).
//   - The tabs talk to the leader through a BroadcastChannel, with the same messages they would use
//     with the server. For app.js, LocalSocket looks like a WebSocket.
//   - If the leader closes (or freezes), the browser passes the lock to another tab, which reads the drawing from
//     IndexedDB and takes over; the tabs reconnect and resend what hadn't been confirmed yet.
//
// Without navigator.locks (page over http outside localhost), each tab is on its own: it works and
// saves, but the tabs don't sync (app.js warns).

import { cleanDoc, newDoc } from './shared.js';
import { createRoom } from './room.js';
import { getDrawing, saveDoc } from './library.js';

export const canSyncTabs = typeof navigator !== 'undefined' && !!navigator.locks && typeof BroadcastChannel === 'function';

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const BEAT = 5000; // each tab sends a sign of life
const GONE = 180000; // a tab without a signal for 3 min (hidden tabs only tick ~once a minute) leaves the room

// One channel per room. Without locks, the channel belongs only to this tab.
const solo = canSyncTabs ? '' : ':' + rid();
const channelName = (room) => 'zibzo-room:' + room + solo;

// ------------------------------------------------------------------ the leader

const hubs = new Map(); // room -> promise (only once per tab)
const saveNow = new Map(); // room -> () => promise: stores the drawing now (this tab's leader)
// before this tab leaves for another view of the same drawing (no tab sync: see chips.js openSameDrawing)
export const saveHubNow = (roomName) => saveNow.get(roomName)?.() || Promise.resolve();

export function startHub(roomName) {
  if (hubs.has(roomName)) return hubs.get(roomName);
  const run = async () => {
    const rec = await getDrawing(roomName).catch(() => null);
    let doc = newDoc();
    if (rec?.doc) { try { doc = cleanDoc(rec.doc); } catch { /* broken record: start empty */ } }
    const hubId = rid();
    const bc = new BroadcastChannel(channelName(roomName));
    const clients = new Map(); // cid -> room client

    // saves without a timer: one save at a time, and the next one already carries everything that changed in the
    // meantime (timers are slow in hidden tabs, and the leader may be hidden). A big drawing (thousands of
    // shapes) takes tens of ms to store and, while it is dragged, changes at every frame: then it rests a few
    // times as long as the save took before the next one, so saving doesn't eat the drag (closing the tab
    // still saves what is pending, see 'down' below).
    let saving = false, dirty = false;
    const save = () => {
      dirty = true;
      if (saving) return;
      saving = true;
      dirty = false;
      const t0 = performance.now();
      saveDoc(roomName, room.doc).catch((e) => console.warn('zibzo: could not save the drawing', e))
        .finally(() => {
          const rest = Math.min(2000, (performance.now() - t0) * 4), next = () => { saving = false; if (dirty) save(); };
          if (rest < 40) next(); else setTimeout(next, rest);
        });
    };
    const room = createRoom(roomName, doc, { onChange: save });
    saveNow.set(roomName, () => saveDoc(roomName, room.doc).catch(() => {}));
    if (!rec) save(); // the drawing now exists in the library

    const sendTo = (cid) => (obj) => bc.postMessage({ k: 'h2c', hub: hubId, to: cid, text: JSON.stringify(obj) });
    const drop = (cid) => { const c = clients.get(cid); if (!c) return; clients.delete(cid); room.leave(c); };

    bc.onmessage = (e) => {
      const m = e.data;
      if (!m || typeof m !== 'object' || typeof m.cid !== 'string') return;
      if (m.k === 'ping') return bc.postMessage({ k: 'pong', hub: hubId, to: m.cid });
      if (m.to !== hubId) return; // talking to an old leader
      if (m.k === 'bye') return drop(m.cid);
      let c = clients.get(m.cid);
      if (m.k === 'beat') { if (c) c.seen = Date.now(); return; }
      if (m.k !== 'msg' || typeof m.text !== 'string') return;
      let msg;
      try { msg = JSON.parse(m.text); } catch { return; }
      if (msg?.t === 'hello') {
        if (c) drop(m.cid);
        c = { id: rid(), send: sendTo(m.cid), seen: Date.now() };
        clients.set(m.cid, c);
        room.join(c, msg.name);
        return;
      }
      if (!c) return bc.postMessage({ k: 'gone', hub: hubId, to: m.cid }); // I don't know it: let it reconnect
      c.seen = Date.now();
      if (!room.handle(c, msg)) { drop(m.cid); bc.postMessage({ k: 'gone', hub: hubId, to: m.cid }); }
    };
    setInterval(() => {
      const old = Date.now() - GONE;
      for (const [cid, c] of clients) if (c.seen < old) drop(cid);
    }, 30000);
    addEventListener('pagehide', () => {
      if (dirty || saving) saveDoc(roomName, room.doc).catch(() => {});
      bc.postMessage({ k: 'down', hub: hubId });
    });
    bc.postMessage({ k: 'up', hub: hubId });
  };

  const p = canSyncTabs
    // the tab waits in the lock's queue; when it gets it, it is the leader until it closes
    ? navigator.locks.request('zibzo-hub:' + roomName, () => run().then(() => new Promise(() => {})))
    : run();
  hubs.set(roomName, p);
  return p;
}

// ------------------------------------------------------------ each tab

// Imitates what app.js uses from a WebSocket: readyState, send(text), close() and the on* handlers.
export class LocalSocket {
  constructor(roomName) {
    this.readyState = 0;
    this.cid = rid();
    this.hub = null;
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
    this.bc = new BroadcastChannel(channelName(roomName));
    this.bc.onmessage = (e) => this.got(e.data);
    startHub(roomName);
    this.post({ k: 'ping' });
    // nobody answered (the leader is still loading, or just left): try again
    this.wait = setTimeout(() => { if (this.readyState === 0) this.finish(); }, 2500);
    this.beat = setInterval(() => this.post({ k: 'beat' }), BEAT);
    this.bye = () => this.close();
    addEventListener('pagehide', this.bye);
  }

  post(m) { try { this.bc.postMessage({ ...m, cid: this.cid, to: m.to ?? this.hub }); } catch { /* channel closed */ } }

  got(m) {
    if (!m || typeof m !== 'object' || this.readyState > 1) return;
    if (m.k === 'up' || m.k === 'pong') {
      if (m.k === 'pong' && m.to !== this.cid) return;
      if (this.readyState === 0) {
        this.hub = m.hub;
        this.readyState = 1;
        clearTimeout(this.wait);
        this.onopen?.();
      } else if (m.hub !== this.hub) this.finish(); // another leader took over: reconnect to it
      return;
    }
    if (m.hub !== this.hub) return;
    if (m.k === 'down') return this.finish();
    if (m.to !== this.cid) return;
    if (m.k === 'gone') return this.finish();
    if (m.k === 'h2c' && this.readyState === 1) this.onmessage?.({ data: m.text });
  }

  send(text) {
    if (this.readyState !== 1) return;
    this.post({ k: 'msg', text });
  }

  close() {
    if (this.readyState === 1) this.post({ k: 'bye' });
    this.finish();
  }

  finish() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.wait);
    clearInterval(this.beat);
    removeEventListener('pagehide', this.bye);
    try { this.bc.close(); } catch { /* already closed */ }
    this.onclose?.();
  }
}
