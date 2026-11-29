// room.js — the "room": a document's drawing and who is in it.
//
// It is the same logic in both zibzo modes:
//   - with a server (server.mjs), each client is a WebSocket connection;
//   - without a server (localhub.js), each client is a tab of this browser.
// That's why it knows nothing about the network: each client brings its own send(obj) function.
//
// Protocol (JSON messages):
//   client → room: hello {name} (done by whoever creates the client), op {n, ops}, pres {x,y,d,a}, name {name}
//   room → client: init, op, ack, sync, lorder, join, peer, leave, pres

import { applyOp, cleanObject, isLayerOp, isPts } from './shared.js';

export const PEER_COLORS = ['#e03131', '#1971c2', '#2f9e44', '#f08c00', '#9c36b5', '#0c8599', '#d6336c', '#5f3dc4'];

export const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) : '') || 'Anonymous';
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const pub = (c) => ({ id: c.id, name: c.name, color: c.color });

// `onChange()`: the document changed (to save). `fresh()`: the code of whoever hosts the room
// is up to date with the page's (the server answers false after the files are updated).
export function createRoom(name, doc, { onChange = () => {}, fresh = () => true } = {}) {
  const room = { name, doc, clients: new Set() };

  const others = (me, obj) => { for (const c of room.clients) if (c !== me) c.send(obj); };
  const everyone = (obj) => { for (const c of room.clients) c.send(obj); };

  // `me`: { id, send(obj) }; gets a name and color here
  room.join = (me, name) => {
    me.name = cleanName(name);
    const used = new Set([...room.clients].map((c) => c.color));
    me.color = PEER_COLORS.find((c) => !used.has(c)) || PEER_COLORS[room.clients.size % PEER_COLORS.length];
    room.clients.add(me);
    me.send({ t: 'init', id: me.id, color: me.color, name: me.name, fresh: fresh(), doc: room.doc, peers: [...room.clients].filter((c) => c !== me).map(pub) });
    others(me, { t: 'join', peer: pub(me) });
  };

  room.leave = (me) => {
    if (!room.clients.delete(me)) return;
    others(me, { t: 'leave', id: me.id });
  };

  // Returns false if the message violates the protocol (the caller closes the connection).
  room.handle = (me, m) => {
    if (!m || typeof m !== 'object' || !room.clients.has(me)) return true;

    if (m.t === 'op') {
      if (!Array.isArray(m.ops) || m.ops.length > 2000 || !Number.isInteger(m.n)) return false;
      const applied = [];
      let bad = false, layers = false;
      for (const op of m.ops) {
        const r = applyOp(room.doc, op);
        if (r === 'ok') { applied.push(op); if (isLayerOp(op)) layers = true; }
        else if (r === 'bad') bad = true;
      }
      if (applied.length) {
        onChange();
        others(me, { t: 'op', from: me.id, ops: applied });
      }
      // order of the layers: the room sends the official version so everyone converges
      if (layers) everyone({ t: 'lorder', order: room.doc.layers.map((l) => l.id) });
      // refused op: sends the whole document back to that client so it realigns
      if (bad) me.send({ t: 'sync', n: m.n, doc: room.doc, fresh: fresh() });
      else me.send({ t: 'ack', n: m.n });
      return true;
    }

    if (m.t === 'pres') {
      // cursor and draft of what the person is drawing now (not saved)
      const out = { t: 'pres', id: me.id };
      if (finite(m.x) && finite(m.y)) { out.x = m.x; out.y = m.y; }
      if (m.d === null) out.d = null;
      else if (m.d !== undefined) {
        const d = cleanObject({ ...m.d, id: 'draft', layer: 'draft' });
        if (d) out.d = d;
      }
      if (m.a !== undefined && isPts(m.a, 4000)) out.a = m.a;
      others(me, out);
      return true;
    }

    if (m.t === 'name') {
      me.name = cleanName(m.name);
      everyone({ t: 'peer', peer: pub(me) });
    }
    return true;
  };

  return room;
}
