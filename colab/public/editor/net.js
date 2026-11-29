// net.js — rede: falar com o servidor (ou com as outras abas), salas, pessoas
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { LocalSocket } from '../localhub.js';
import { toast, updateChips } from './chips.js';
import { queueOverlay, selectionChanged, withGroups } from './selection.js';
import { applyOp, ptsBox } from '../shared.js';
import { dbxReturn, gh, ghCheck, ghPending } from './cloud.js';
import { el } from '../ui.js';
import { G, LOCAL, S, fitView, r2, room } from './state.js';
import { drawObject, renderAll, syncLayers } from './render.js';
import { apply } from './ops.js';

// ------------------------------------------------------------------- rede
//
// O cliente aplica as próprias mudanças na hora e as envia em lotes numerados.
// Enquanto um lote não é confirmado (ack), mudanças remotas nas MESMAS
// propriedades são ignoradas: a nossa vai chegar depois ao servidor e vencer.
// Assim todos terminam iguais, sem travar ninguém.

export const net = {
  ws: null,
  seq: 0,
  cur: null, // lote em montagem: { ops, keys:Set, last:Map(id -> op) }
  unacked: [], // lotes enviados, esperando confirmação
  pending: new Map(), // "id|prop" -> quantos lotes não confirmados a alteram
  timer: 0,
  retry: 500,

  connect() {
    // sem servidor, a "conexão" é com a aba líder deste desenho (localhub.js)
    const ws = LOCAL ? new LocalSocket(room) : new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 500;
      ws.send(JSON.stringify({ t: 'hello', room, name: S.me.name }));
    };
    ws.onmessage = (ev) => this.onMessage(JSON.parse(ev.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      S.online = false;
      for (const p of S.peers.values()) dropPeer(p);
      S.peers.clear();
      updateChips();
      queueOverlay();
      setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 1.7, 5000);
    };
    ws.onerror = () => ws.close();
  },

  get open() { return this.ws && this.ws.readyState === 1 && S.online; },

  mark(key) {
    if (this.cur.keys.has(key)) return;
    this.cur.keys.add(key);
    this.pending.set(key, (this.pending.get(key) || 0) + 1);
  },

  send(ops, now) {
    if (!ops.length) return;
    if (!this.cur) this.cur = { ops: [], keys: new Set(), last: new Map() };
    const c = this.cur;
    for (const op of ops) {
      if (op.k === 'set') {
        for (const k in op.p) this.mark(op.id + '|' + k);
        const last = c.last.get(op.id);
        if (last && last.k === 'set') { Object.assign(last.p, op.p); continue; } // junta arrastos seguidos
        const copy = { k: 'set', id: op.id, p: { ...op.p } };
        c.ops.push(copy);
        c.last.set(op.id, copy);
        continue;
      }
      if (op.k === 'lset') for (const k in op.p) this.mark('L|' + op.id + '|' + k);
      if (op.k === 'dset') for (const k in op.p) this.mark('D||' + k);
      c.ops.push(op);
      c.last.set(op.id ?? op.o?.id ?? op.l?.id, op);
    }
    if (now) this.flush();
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), 33);
  },

  flush() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (!this.cur) return;
    const b = { n: ++this.seq, ops: this.cur.ops, keys: this.cur.keys };
    this.cur = null;
    this.unacked.push(b);
    if (this.open) this.ws.send(JSON.stringify({ t: 'op', n: b.n, ops: b.ops }));
  },

  ack(n) {
    while (this.unacked.length && this.unacked[0].n <= n) {
      for (const k of this.unacked.shift().keys) {
        const c = this.pending.get(k) - 1;
        if (c > 0) this.pending.set(k, c); else this.pending.delete(k);
      }
    }
  },

  // recebeu o documento inteiro: recoloca por cima o que ainda não foi confirmado
  adopt(doc) {
    S.doc = doc;
    S.rev++;
    for (const b of this.unacked) for (const op of b.ops) applyOp(S.doc, op);
    if (this.cur) for (const op of this.cur.ops) applyOp(S.doc, op);
    renderAll();
    selectionChanged();
  },

  onMessage(m) {
    switch (m.t) {
      case 'init': {
        const first = S.me.id === null;
        S.online = true;
        S.me.id = m.id;
        S.me.color = m.color;
        if (!S.me.name) S.me.name = m.name;
        S.peers.clear();
        for (const p of m.peers) S.peers.set(p.id, { ...p });
        this.adopt(m.doc);
        for (const b of this.unacked) this.ws.send(JSON.stringify({ t: 'op', n: b.n, ops: b.ops })); // reenvia o que ficou pendente
        if (first) { ghPending(); if (!gh.known) ghCheck(); dbxReturn(); }
        if (first && !S.hadView) fitView();
        // servidor antigo não manda `fresh`; servidor novo manda false se os arquivos mudaram depois que ele iniciou
        S.stale = m.fresh !== true || !!S.oldServer;
        updateChips();
        if (S.stale) toast('The server is running an old version: stop it (Ctrl+C) and start it again');
        else if (!first) toast('Reconnected');
        break;
      }
      case 'op':
        for (const op of m.ops) {
          if (op.k === 'set' || op.k === 'lset' || op.k === 'dset') {
            const prefix = op.k === 'dset' ? 'D||' : (op.k === 'lset' ? 'L|' : '') + op.id + '|';
            const p = {};
            let any = false;
            for (const k in op.p) if (!this.pending.has(prefix + k)) { p[k] = op.p[k]; any = true; }
            if (any) apply(op.k === 'dset' ? { k: 'dset', p } : { k: op.k, id: op.id, p });
          } else apply(op);
        }
        if (S.sel.size && !S.ui.nodeEdit) S.sel = withGroups(S.sel); // alguém agrupou algo que eu tinha selecionado
        selectionChanged(false);
        break;
      case 'ack':
        this.ack(m.n);
        break;
      case 'sync':
        // o servidor recusou algo do último lote e mandou o desenho como ele está lá
        this.ack(m.n);
        this.adopt(m.doc);
        if (m.fresh !== true) S.stale = true;
        toast(S.stale ? 'The server rejected the change: it is running an old version. Restart the server' : 'The server rejected the last change');
        updateChips();
        break;
      case 'lorder': {
        // ordem oficial das camadas; as que só existem aqui (ainda não confirmadas) ficam por cima
        const by = new Map(S.doc.layers.map((l) => [l.id, l]));
        const out = [];
        for (const id of m.order) if (by.has(id)) { out.push(by.get(id)); by.delete(id); }
        S.doc.layers = [...out, ...by.values()];
        syncLayers();
        break;
      }
      case 'join':
      case 'peer':
        if (m.peer.id === S.me.id) { S.me.name = m.peer.name; }
        else S.peers.set(m.peer.id, { ...(S.peers.get(m.peer.id) || {}), ...m.peer });
        updateChips();
        queueOverlay();
        break;
      case 'leave': {
        const p = S.peers.get(m.id);
        if (p) dropPeer(p);
        S.peers.delete(m.id);
        updateChips();
        queueOverlay();
        break;
      }
      case 'pres': {
        const p = S.peers.get(m.id);
        if (!p) break;
        if (m.x !== undefined) { p.x = m.x; p.y = m.y; }
        if (m.d === null) dropDraft(p);
        else if (m.d) {
          p.draft = { ...m.d, id: 'draft-' + p.id }; // id próprio: a hachura do rascunho usa o id
          if (!p.dg) p.dg = el('g', { opacity: 0.6 }, G.drafts);
          drawObject(p.draft, p.dg);
        }
        if (m.a && p.draft?.type === 'path') {
          p.draft.pts = p.draft.pts.concat(m.a);
          Object.assign(p.draft, ptsBox(p.draft.pts));
          drawObject(p.draft, p.dg);
        }
        queueOverlay();
        break;
      }
    }
  },

  // ---- presença: cursor + rascunho do que estou desenhando (não é salvo)
  pres: { x: 0, y: 0, d: undefined, a: [], timer: 0, dirty: false },
  cursor(pt) { this.pres.x = r2(pt.x); this.pres.y = r2(pt.y); this.queuePres(); },
  draft(o) { this.pres.d = o; this.pres.a = []; if (o === null) this.sendPres(); else this.queuePres(); },
  draftPoints(pts) { this.pres.a.push(...pts); this.queuePres(); },
  queuePres() {
    this.pres.dirty = true;
    if (!this.pres.timer) this.pres.timer = setTimeout(() => this.sendPres(), 40);
  },
  sendPres() {
    const p = this.pres;
    clearTimeout(p.timer);
    p.timer = 0;
    p.dirty = false;
    const m = { t: 'pres', x: p.x, y: p.y };
    if (p.d !== undefined) { m.d = p.d; p.d = undefined; }
    if (p.a.length) { m.a = p.a; p.a = []; }
    if (this.open) this.ws.send(JSON.stringify(m));
  },
};

function dropDraft(p) {
  p.dg?.remove();
  p.dg = null;
  p.draft = null;
}
function dropPeer(p) {
  dropDraft(p);
  p.cg?.remove();
}
