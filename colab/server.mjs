// server.mjs — servidor local do Mexendo colaborativo.
//
//   node server.mjs            (porta 3000)
//   PORT=8080 node server.mjs
//
// Sem dependências: só o Node (18 ou mais novo). Ele
//   - entrega os arquivos de ./public
//   - mantém uma "sala" por desenho (?sala=nome) e sincroniza todos por WebSocket
//   - guarda cada desenho em ./data/<sala>.json
//   - exporta: /api/room/<nome>.svg, .pdf, .eps, .tikz, .tex (vetoriais, do mesmo tamanho) e .json

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { applyOp, cleanDoc, cleanObject, fontFaceCSS, fontsUsed, isLayerOp, isPts, newDoc, toSVG } from './public/shared.js';
import { fontFiles, toEPS, toPDF, toTikZ } from './public/export.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(DIR, 'public');
const DATA = process.env.DATA_DIR || path.join(DIR, 'data');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_MSG = 2 * 1024 * 1024; // maior mensagem aceita de um cliente
const MAX_BUFFERED = 16 * 1024 * 1024; // cliente lento demais é desconectado
const SAVE_DELAY = 700;
const ROOM_RE = /^[a-z0-9_-]{1,64}$/;
const PEER_COLORS = ['#e03131', '#1971c2', '#2f9e44', '#f08c00', '#9c36b5', '#0c8599', '#d6336c', '#5f3dc4'];

fs.mkdirSync(DATA, { recursive: true });

// O servidor só lê o próprio código ao iniciar. Se os arquivos mudarem depois (uma
// atualização do editor), o navegador passa a usar o código novo e este processo continua
// no antigo — e recusa o que não conhece. Por isso ele avisa cada cliente se está em dia.
const CODE = [path.join(DIR, 'server.mjs'), path.join(PUBLIC, 'shared.js'), path.join(PUBLIC, 'export.js')];
const stamp = () => CODE.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join('/');
const STARTED_WITH = stamp();
const upToDate = () => stamp() === STARTED_WITH;

// ------------------------------------------------------------------ salas

const rooms = new Map(); // nome -> Promise<sala>

function getRoom(name) {
  let p = rooms.get(name);
  if (!p) {
    p = loadDoc(name).then((doc) => ({ name, doc, clients: new Set(), timer: null, dirty: false }));
    rooms.set(name, p);
  }
  return p;
}

const fileOf = (name) => path.join(DATA, name + '.json');
const canon = (name) => (name === 'principal' ? 'main' : name); // nome antigo da sala padrão

async function loadDoc(name) {
  try {
    return cleanDoc(JSON.parse(await fsp.readFile(fileOf(name), 'utf8')));
  } catch (err) {
    if (err.code === 'ENOENT' && name === 'main' && fs.existsSync(fileOf('principal'))) {
      // a sala padrão se chamava "principal": o desenho antigo continua valendo
      try { return cleanDoc(JSON.parse(await fsp.readFile(fileOf('principal'), 'utf8'))); } catch { /* segue vazio */ }
    }
    if (err.code !== 'ENOENT') console.warn(`[${name}] could not read the saved file (${err.message}); starting empty`);
    return newDoc();
  }
}

function touch(room) {
  room.dirty = true;
  if (!room.timer) room.timer = setTimeout(() => save(room).catch((e) => console.error('error while saving', e)), SAVE_DELAY);
}

async function save(room) {
  clearTimeout(room.timer);
  room.timer = null;
  if (!room.dirty) return;
  room.dirty = false;
  const tmp = fileOf(room.name) + '.' + process.pid + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(room.doc));
  await fsp.rename(tmp, fileOf(room.name)); // troca atômica: nunca fica arquivo pela metade
  if (room.dirty) touch(room);
  else if (!room.clients.size) rooms.delete(room.name);
}

function saveAllSync() {
  // as salas em memória já estão resolvidas; grava o que estiver pendente
  for (const p of rooms.values()) {
    p.then((room) => {
      if (room.dirty) fs.writeFileSync(fileOf(room.name), JSON.stringify(room.doc));
    });
  }
}

// -------------------------------------------------------------- WebSocket
// Implementação mínima do protocolo (RFC 6455), só mensagens de texto.

class Conn extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.fragLen = 0;
    this.alive = true;
    this.closed = false;
    socket.setNoDelay(true);
    socket.on('data', (d) => this.onData(d));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
  }

  onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (!this.closed) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, opcode = b0 & 0x0f;
      if (b0 & 0x70 || !(b1 & 0x80)) return this.close(1002); // extensões não negociadas / cliente sem máscara
      let len = b1 & 0x7f, off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        if (this.buf.readUInt32BE(2) !== 0) return this.close(1009);
        len = this.buf.readUInt32BE(6);
        off = 10;
      }
      if (len > MAX_MSG) return this.close(1009);
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4);
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = this.buf[off + 4 + i] ^ mask[i & 3];
      this.buf = this.buf.subarray(off + 4 + len);
      this.onFrame(fin, opcode, payload);
    }
  }

  onFrame(fin, opcode, payload) {
    if (opcode >= 8) {
      if (opcode === 8) this.close(1000);
      else if (opcode === 9) this.frame(10, payload);
      else if (opcode === 10) this.alive = true;
      return;
    }
    if (opcode === 2) return this.close(1003);
    if ((opcode === 1) === (this.frags.length > 0)) return this.close(1002);
    this.frags.push(payload);
    this.fragLen += payload.length;
    if (this.fragLen > MAX_MSG) return this.close(1009);
    if (!fin) return;
    const data = this.frags.length === 1 ? this.frags[0] : Buffer.concat(this.frags);
    this.frags = [];
    this.fragLen = 0;
    this.alive = true;
    this.emit('message', data.toString('utf8'));
  }

  frame(opcode, payload) {
    if (this.closed || this.socket.destroyed) return;
    const len = payload.length;
    let head;
    if (len < 126) {
      head = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | opcode;
      head[1] = 126;
      head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | opcode;
      head[1] = 127;
      head.writeUInt32BE(0, 2);
      head.writeUInt32BE(len, 6);
    }
    this.socket.write(head);
    this.socket.write(payload);
    if (this.socket.writableLength > MAX_BUFFERED) this.finish();
  }

  send(text) { this.frame(1, Buffer.from(text, 'utf8')); }
  ping() { this.frame(9, Buffer.alloc(0)); }

  close(code = 1000) {
    if (this.closed) return;
    const b = Buffer.alloc(2);
    b.writeUInt16BE(code);
    this.frame(8, b);
    this.closed = true;
    this.socket.end();
    setTimeout(() => this.finish(), 1000).unref();
  }

  finish() {
    if (this.done) return;
    this.done = true;
    this.closed = true;
    this.socket.destroy();
    this.emit('close');
  }
}

const conns = new Set();

function onUpgrade(req, socket) {
  const url = new URL(req.url, 'http://localhost');
  const key = req.headers['sec-websocket-key'];
  const origin = req.headers.origin;
  let sameOrigin = !origin;
  try { if (origin) sameOrigin = new URL(origin).host === req.headers.host; } catch { /* origem inválida */ }
  if (url.pathname !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket' || !sameOrigin) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const conn = new Conn(socket);
  conns.add(conn);
  attach(conn);
}

// vigia conexões mortas (tablet que dormiu, wi-fi que caiu)
setInterval(() => {
  for (const c of conns) {
    if (!c.alive) { c.finish(); continue; }
    c.alive = false;
    c.ping();
  }
}, 25000).unref();

// --------------------------------------------------------------- protocolo

const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) : '') || 'Anonymous';
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function attach(conn) {
  const me = { id: crypto.randomBytes(5).toString('hex'), name: 'Anonymous', color: PEER_COLORS[0], conn, room: null };
  let joining = false;

  const send = (obj) => conn.send(JSON.stringify(obj));
  const others = (obj) => {
    const text = JSON.stringify(obj);
    for (const c of me.room.clients) if (c !== me) c.conn.send(text);
  };
  const everyone = (obj) => {
    const text = JSON.stringify(obj);
    for (const c of me.room.clients) c.conn.send(text);
  };
  const pub = (c) => ({ id: c.id, name: c.name, color: c.color });

  conn.on('message', async (text) => {
    let m;
    try { m = JSON.parse(text); } catch { return conn.close(1003); }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'hello') {
      if (me.room || joining || typeof m.room !== 'string' || !ROOM_RE.test(m.room)) return conn.close(1008);
      joining = true;
      m.room = canon(m.room);
      const loading = getRoom(m.room);
      const room = await loading;
      if (conn.closed) return;
      if (rooms.get(m.room) !== loading) rooms.set(m.room, loading); // a sala foi descarregada enquanto carregava
      me.name = cleanName(m.name);
      const used = new Set([...room.clients].map((c) => c.color));
      me.color = PEER_COLORS.find((c) => !used.has(c)) || PEER_COLORS[room.clients.size % PEER_COLORS.length];
      me.room = room;
      room.clients.add(me);
      send({ t: 'init', id: me.id, color: me.color, name: me.name, fresh: upToDate(), doc: room.doc, peers: [...room.clients].filter((c) => c !== me).map(pub) });
      others({ t: 'join', peer: pub(me) });
      console.log(`[${room.name}] + ${me.name} (${room.clients.size} online)`);
      return;
    }

    const room = me.room;
    if (!room) return;

    if (m.t === 'op') {
      if (!Array.isArray(m.ops) || m.ops.length > 2000 || !Number.isInteger(m.n)) return conn.close(1008);
      const applied = [];
      let bad = false, layers = false;
      for (const op of m.ops) {
        const r = applyOp(room.doc, op);
        if (r === 'ok') { applied.push(op); if (isLayerOp(op)) layers = true; }
        else if (r === 'bad') bad = true;
      }
      if (applied.length) {
        touch(room);
        others({ t: 'op', from: me.id, ops: applied });
      }
      // ordem das camadas: o servidor manda a versão oficial para todos convergirem
      if (layers) everyone({ t: 'lorder', order: room.doc.layers.map((l) => l.id) });
      // op recusada: devolve o documento inteiro para esse cliente se realinhar
      if (bad) send({ t: 'sync', n: m.n, doc: room.doc, fresh: upToDate() });
      else send({ t: 'ack', n: m.n });
      return;
    }

    if (m.t === 'pres') {
      // cursor e rascunho do que a pessoa está desenhando agora (não é salvo)
      const out = { t: 'pres', id: me.id };
      if (finite(m.x) && finite(m.y)) { out.x = m.x; out.y = m.y; }
      if (m.d === null) out.d = null;
      else if (m.d !== undefined) {
        const d = cleanObject({ ...m.d, id: 'draft', layer: 'draft' });
        if (d) out.d = d;
      }
      if (m.a !== undefined && isPts(m.a, 4000)) out.a = m.a;
      others(out);
      return;
    }

    if (m.t === 'name') {
      me.name = cleanName(m.name);
      everyone({ t: 'peer', peer: pub(me) });
    }
  });

  conn.on('close', () => {
    conns.delete(conn);
    const room = me.room;
    if (!room) return;
    room.clients.delete(me);
    others({ t: 'leave', id: me.id });
    console.log(`[${room.name}] - ${me.name} (${room.clients.size} online)`);
    if (!room.clients.size && !room.dirty) rooms.delete(room.name);
  });
}

// -------------------------------------------------------------------- HTTP

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.otf': 'font/otf',
  '.pfa': 'application/x-font-type1',
};

// as fontes que vêm com o editor (public/fonts), para o PDF, o EPS e o SVG do endereço /api
const fontCache = new Map();
const fontFile = (file) => {
  if (!fontCache.has(file)) {
    let v = null;
    try { v = fs.readFileSync(path.join(PUBLIC, 'fonts', file)); } catch { /* sem o arquivo: a fonte padrão parecida */ }
    fontCache.set(file, v);
  }
  return fontCache.get(file);
};
const fontsFor = (doc, ext) => {
  const out = {};
  for (const file of fontFiles(doc, ext)) { const b = fontFile(file); if (b) out[file] = ext === '.otf' ? new Uint8Array(b) : b.toString('latin1'); }
  return out;
};
const svgFontCSS = (doc) => {
  const ok = new Set([...fontsUsed(doc)].filter((id) => fontFile(id + '.otf')));
  return fontFaceCSS((id) => `data:font/otf;base64,${fontFile(id + '.otf').toString('base64')}`, ok);
};

async function onRequest(req, res) {
  const reply = (code, body, type = 'text/plain; charset=utf-8', extra = {}) => {
    res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...extra });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'method not allowed');
    const url = new URL(req.url, 'http://localhost');
    let p = decodeURIComponent(url.pathname);

    const api = /^\/api\/(?:room|sala)\/([a-z0-9_-]{1,64})\.(svg|pdf|eps|tikz|tex|json)$/.exec(p);
    if (api) {
      const name = canon(api[1]);
      const live = rooms.get(name);
      const doc = live ? (await live).doc : await loadDoc(name);
      if (api[2] !== 'json') {
        const extra = (url.searchParams.has('download') || url.searchParams.has('baixar')) ? { 'Content-Disposition': `attachment; filename="${api[1]}.${api[2]}"` } : {};
        if (api[2] === 'pdf') return reply(200, toPDF(doc, { title: api[1], fonts: fontsFor(doc, '.otf') }), 'application/pdf', extra);
        if (api[2] === 'eps') return reply(200, toEPS(doc, { title: api[1], fonts: fontsFor(doc, '.pfa') }), 'application/postscript', extra);
        if (api[2] === 'tikz' || api[2] === 'tex') return reply(200, toTikZ(doc, { title: api[1], standalone: api[2] === 'tex' }), 'text/plain; charset=utf-8', extra);
        return reply(200, toSVG(doc, { fontCSS: svgFontCSS(doc) }), MIME['.svg'], extra);
      }
      return reply(200, JSON.stringify(doc), MIME['.json']);
    }

    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC + path.sep)) return reply(403, 'forbidden');
    const body = await fsp.readFile(file);
    // as fontes não mudam: o navegador pode guardar
    const keep = /[\\/]fonts[\\/][^\\/]+\.(otf|pfa)$/.test(file) ? { 'Cache-Control': 'max-age=604800' } : {};
    return reply(200, body, MIME[path.extname(file)] || 'application/octet-stream', keep);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') return reply(404, 'not found');
    if (err instanceof URIError) return reply(400, 'bad address');
    console.error(err);
    return reply(500, 'internal error');
  }
}

const server = http.createServer(onRequest);
server.on('upgrade', onUpgrade);
server.listen(PORT, HOST, () => {
  console.log('\nMexendo collaborative drawing is running.\n');
  console.log(`  on this computer:      http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const i of list || []) {
        if (i.family === 'IPv4' && !i.internal) console.log(`  on the network (tablet): http://${i.address}:${PORT}`);
      }
    }
  }
  console.log(`\n  drawings are saved in ${DATA}`);
  console.log('  another room: add ?room=name to the address. Ctrl+C to stop.');
  console.log('  after updating the files, restart (or run with: node --watch server.mjs).\n');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    saveAllSync();
    setImmediate(() => process.exit(0));
  });
}
