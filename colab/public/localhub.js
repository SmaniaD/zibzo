// localhub.js — o modo sem servidor. O papel do server.mjs passa para dentro do navegador:
//
//   - Uma aba por desenho é a "líder" (navigator.locks): ela guarda o documento, aplica as
//     mudanças com a mesma lógica do servidor (room.js) e grava no IndexedDB (library.js).
//   - As abas falam com a líder por um BroadcastChannel, com as mesmas mensagens que usariam
//     com o servidor. Para app.js, LocalSocket parece um WebSocket.
//   - Se a líder fecha (ou trava), o navegador passa o lock para outra aba, que lê o desenho do
//     IndexedDB e assume; as abas se reconectam e reenviam o que ainda não tinha sido confirmado.
//
// Sem navigator.locks (página em http fora de localhost), cada aba fica sozinha: funciona e
// grava, mas as abas não se sincronizam (app.js avisa).

import { cleanDoc, newDoc } from './shared.js';
import { createRoom } from './room.js';
import { getDrawing, saveDoc } from './library.js';

export const canSyncTabs = typeof navigator !== 'undefined' && !!navigator.locks && typeof BroadcastChannel === 'function';

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const BEAT = 5000; // cada aba dá sinal de vida
const GONE = 180000; // aba sem sinal por 3 min (abas escondidas só andam ~1 vez por minuto) sai da sala

// Um canal por sala. Sem locks, o canal é só desta aba.
const solo = canSyncTabs ? '' : ':' + rid();
const channelName = (room) => 'zibzo-room:' + room + solo;

// ------------------------------------------------------------------ a líder

const hubs = new Map(); // sala -> promessa (uma só vez por aba)

export function startHub(roomName) {
  if (hubs.has(roomName)) return hubs.get(roomName);
  const run = async () => {
    const rec = await getDrawing(roomName).catch(() => null);
    let doc = newDoc();
    if (rec?.doc) { try { doc = cleanDoc(rec.doc); } catch { /* registro estragado: começa vazio */ } }
    const hubId = rid();
    const bc = new BroadcastChannel(channelName(roomName));
    const clients = new Map(); // cid -> cliente da sala

    // grava sem relógio: uma gravação por vez, e a próxima já leva tudo o que mudou nesse meio
    // tempo (relógios ficam lentos em abas escondidas, e a líder pode estar escondida)
    let saving = false, dirty = false;
    const save = () => {
      dirty = true;
      if (saving) return;
      saving = true;
      dirty = false;
      saveDoc(roomName, room.doc).catch((e) => console.warn('zibzo: could not save the drawing', e))
        .finally(() => { saving = false; if (dirty) save(); });
    };
    const room = createRoom(roomName, doc, { onChange: save });
    if (!rec) save(); // o desenho passa a existir na biblioteca

    const sendTo = (cid) => (obj) => bc.postMessage({ k: 'h2c', hub: hubId, to: cid, text: JSON.stringify(obj) });
    const drop = (cid) => { const c = clients.get(cid); if (!c) return; clients.delete(cid); room.leave(c); };

    bc.onmessage = (e) => {
      const m = e.data;
      if (!m || typeof m !== 'object' || typeof m.cid !== 'string') return;
      if (m.k === 'ping') return bc.postMessage({ k: 'pong', hub: hubId, to: m.cid });
      if (m.to !== hubId) return; // falando com uma líder antiga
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
      if (!c) return bc.postMessage({ k: 'gone', hub: hubId, to: m.cid }); // não conheço: que se reconecte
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
    // a aba espera na fila do lock; quando ele chega, ela é a líder até fechar
    ? navigator.locks.request('zibzo-hub:' + roomName, () => run().then(() => new Promise(() => {})))
    : run();
  hubs.set(roomName, p);
  return p;
}

// ------------------------------------------------------------ cada aba

// Imita o que app.js usa de um WebSocket: readyState, send(texto), close() e os on*.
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
    // ninguém respondeu (a líder ainda está carregando, ou acabou de sair): tenta de novo
    this.wait = setTimeout(() => { if (this.readyState === 0) this.finish(); }, 2500);
    this.beat = setInterval(() => this.post({ k: 'beat' }), BEAT);
    this.bye = () => this.close();
    addEventListener('pagehide', this.bye);
  }

  post(m) { try { this.bc.postMessage({ ...m, cid: this.cid, to: m.to ?? this.hub }); } catch { /* canal fechado */ } }

  got(m) {
    if (!m || typeof m !== 'object' || this.readyState > 1) return;
    if (m.k === 'up' || m.k === 'pong') {
      if (m.k === 'pong' && m.to !== this.cid) return;
      if (this.readyState === 0) {
        this.hub = m.hub;
        this.readyState = 1;
        clearTimeout(this.wait);
        this.onopen?.();
      } else if (m.hub !== this.hub) this.finish(); // outra líder assumiu: reconecta nela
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
    try { this.bc.close(); } catch { /* já fechado */ }
    this.onclose?.();
  }
}
