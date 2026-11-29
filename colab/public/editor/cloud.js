// cloud.js — nuvem: GitHub, Dropbox e a gravação automática por uma aba só
// (saiu do app.js; as partes se ligam por import/export, ver o app.js)

import { el, store, STORE_PREFIX } from '../ui.js';
import { DROPBOX_APP_KEY, dropbox, dropboxCanRedirect, dropboxLogin, dropboxLoginUrl } from '../dropbox.js';
import { canonical, cleanDir, github, parseRepo, repoFile } from '../github.js';
import { toSVG } from '../shared.js';
import { $, MODE, S, actionButtons, focus, pageUrl, room, roomName } from './state.js';
import { net } from './net.js';
import { toast } from './chips.js';
import { openPopup } from './palettes.js';
import { FILE_EXT, OLD_EXT, importDrawing } from './files.js';

let ghDialog, ghForm, ghStatus; // valem depois do initCloud()

// ---- GitHub: as figuras num repositório da pessoa, um commit por gravação (ver github.js)
// Ajustes guardados só neste navegador: repositório, pasta, ramo, token, e as duas opções.
export const gh = {
  cfg: { repo: '', dir: 'figures', branch: '', token: '', svg: true, auto: false, every: 5, ...store.get('github', null) },
  shas: store.get('ghsha', null) || {}, // o último estado de cada arquivo que este navegador viu ou gravou
  lastText: null, // o desenho como estava na última gravação (para saber se mudou)
  savedRev: -1, // S.rev do desenho que está no GitHub (-1: ainda não se sabe)
  known: false, // já se conferiu com o GitHub nesta sessão?
  busy: false, lastTry: Date.now(), warned: '', dot: null, dotState: '',
};
// ---- Dropbox: a outra nuvem (ver dropbox.js). O botão, a bolinha, o menu e a gravação são os
// mesmos; só muda com quem se fala. `cloudKind` diz qual das duas está em uso neste navegador.
const dbx = { cfg: { appKey: DROPBOX_APP_KEY, dir: '', refresh: '', access: '', expires: 0, account: '', who: '', svg: true, auto: false, every: 5, ...store.get('dropbox', null) } };
const dbxStore = () => store.set('dropbox', dbx.cfg);
let cloudKind = store.get('cloud', 'github') === 'dropbox' ? 'dropbox' : 'github';
const isDbx = () => cloudKind === 'dropbox';
export const cloudCfg = () => (isDbx() ? dbx.cfg : gh.cfg);
export const cloudName = () => (isDbx() ? 'Dropbox' : 'GitHub');
const cloudApi = () => (isDbx() ? dropbox(dbx.cfg, dbxStore) : github(gh.cfg));
export const ghReady = () => (isDbx() ? !!(dbx.cfg.appKey && dbx.cfg.refresh) : !!(gh.cfg.repo && gh.cfg.token));
const ghPath = (ext, name = room) => (cloudCfg().dir ? cloudCfg().dir + '/' : '') + name + '.' + ext;
const ghKey = (path) => (isDbx() ? `dropbox:${dbx.cfg.account}/${path}` : `${gh.cfg.repo}@${gh.cfg.branch}/${path}`);
// Lido e gravado sempre no armazenamento (não só na memória): outra aba do mesmo navegador
// pode ter gravado nesse meio tempo, e a aba que assume a gravação automática precisa saber.
const ghRemember = (path, sha) => { gh.shas = { ...store.get('ghsha', null), [ghKey(path)]: sha }; store.set('ghsha', gh.shas); };
const ghKnownSha = (path) => (store.get('ghsha', null) || {})[ghKey(path)];

// ---- Uma aba só grava sozinha. Com a mesma figura aberta em várias abas deste navegador, a
// gravação automática (GitHub ou Dropbox) fica com uma delas: a que tem o "turno", um registro
// no localStorage {id da aba, quando} renovado a cada volta do relógio. Se a aba fecha, ela larga
// o turno; se morre sem largar, o turno vence em 90 s (abas escondidas só andam ~1 vez por minuto)
// e outra aba assume. Não usa navigator.locks: ele não existe em http na rede local (o tablet).
const TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
const LEAD_TTL = 90000;
const leads = {}; // nome do turno ('cloud') -> chave que esta aba tem agora
function tabLetGo(name) {
  const k = leads[name];
  if (!k) return;
  try { if (store.get(k, null)?.id === TAB_ID) localStorage.removeItem(STORE_PREFIX + k); } catch { /* sem armazenamento */ }
  leads[name] = '';
}
// `active`: esta aba quer gravar sozinha agora? Devolve se ela tem o turno de `key`.
function tabLead(name, key, active) {
  if (!active) { tabLetGo(name); return false; }
  if (leads[name] && leads[name] !== key) tabLetGo(name); // mudou de figura ou de nuvem
  const now = Date.now(), cur = store.get(key, null);
  if (cur && cur.id !== TAB_ID && now - cur.t < LEAD_TTL) return false; // outra aba viva tem o turno
  store.set(key, { id: TAB_ID, t: now });
  if (store.get(key, null)?.id !== TAB_ID) return false; // outra aba pegou no mesmo instante
  leads[name] = key;
  return true;
}
const ghLeadKey = () => (isDbx() ? 'dblead:' : 'ghlead:') + ghKey(ghPath(FILE_EXT));
const ghLead = () => tabLead('cloud', ghLeadKey(), !!(cloudCfg().auto && ghReady() && !focus));

// Avisa as outras abas que esta figura está gravada na nuvem assim (o hash do desenho), para a
// bolinha delas ficar verde e o relógio delas recomeçar a contar.
function ghHash(text) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36) + ':' + text.length; }
function ghTellTabs(path, docText) { store.set('ghsaved', { key: ghKey(path), h: ghHash(docText), t: Date.now(), tab: TAB_ID }); }
// A bolinha no canto do botão da nuvem diz como a figura está em relação ao GitHub:
//   verde = gravada lá;  vermelha = há mudanças que ainda não foram gravadas;
//   laranja = gravando agora;  cinza = ainda não conferiu.  Sem ajustes, não aparece.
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
  if (state === gh.dotState && !flash) return; // chamada a cada mudança do desenho: só mexe na tela quando o estado muda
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
  if (flash) { // acabou de gravar: a bolinha cresce por um instante
    gh.dotCircle.setAttribute('r', 10);
    setTimeout(() => gh.dotCircle.setAttribute('r', 6.5), 700);
  }
}
// marca que o desenho de número `rev` é o que está no GitHub
function ghSaved(rev, flash = false) { gh.savedRev = rev; gh.known = true; ghDot(flash); }

// ao abrir a sala (e ao mudar os ajustes): a figura que está no GitHub é igual a esta?
export async function ghCheck() {
  if (!ghReady() || focus || gh.busy) return ghDot();
  const rev = S.rev, docText = canonical(S.doc), path = ghPath(FILE_EXT), kind = cloudKind;
  try {
    const remote = await cloudApi().read(path);
    if (kind !== cloudKind) return null; // trocaram de nuvem enquanto a resposta vinha
    let same = false;
    if (remote) try { same = canonical(JSON.parse(remote.text).doc) === docText; } catch { /* não é um arquivo nosso */ }
    if (same) { gh.lastText = docText; ghRemember(path, remote.sha); ghTellTabs(path, docText); return ghSaved(rev); }
    gh.known = true; // conferido: o que está lá é diferente (ou não há nada lá)
    return ghDot();
  } catch { return ghDot(); } // sem conexão ou token recusado: continua "não conferido"
}

const ghSpot = () => { const r = actionButtons.github.g.getBoundingClientRect(); return [r.left, r.bottom + 8]; };

// Grava a figura. `auto`: chamada do relógio (não pergunta nada, não insiste);
// `replace`: a pessoa já respondeu que quer substituir a versão que está lá.
async function saveToGitHub({ auto = false, replace = false } = {}) {
  if (focus) return auto ? null : toast(`Go back to the whole drawing to save it to ${cloudName()}`);
  if (!ghReady()) return auto ? null : openGitHubDialog();
  if (gh.busy) return null;
  const rev = S.rev, docText = canonical(S.doc);
  if (docText === gh.lastText) { ghSaved(rev); return auto ? null : toast(`No changes since the last save to ${cloudName()}`); }
  // o que vai ser gravado é o desenho deste instante, mesmo que ele mude enquanto o GitHub responde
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
      try { same = canonical(JSON.parse(remote.text).doc) === docText; } catch { /* arquivo que não é nosso: será substituído se a pessoa quiser */ }
      if (same) { gh.lastText = docText; ghRemember(path, remote.sha); ghTellTabs(path, docText); gh.busy = false; ghSaved(rev); return auto ? null : toast(`${cloudName()} already has this version`); }
      // Mudou lá desde a última vez que este navegador gravou (ou nunca gravou): outra pessoa,
      // outro aparelho, ou uma figura diferente com o mesmo nome. Só a pessoa decide.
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
    ghSaved(rev, true); // a bolinha fica verde e pisca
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

// Abre uma figura do repositório (ou uma versão antiga dela) numa aba nova, numa sala própria.
// A aba é aberta já no toque (senão o navegador barra) e recebe o endereço quando o arquivo chega.
// `tag` distingue a sala de cada versão (as revisões do Dropbox começam todas parecidas: lá vai a data).
// `ext`: os arquivos antigos (.mexendo) abrem também; a figura passa a ser gravada como .zibzo.
function ghOpen(name, sha, tag = sha ? sha.slice(0, 7) : '', ext = FILE_EXT) {
  const target = roomName(sha ? `${name}-${tag}` : name);
  const tab = window.open('', '_blank');
  cloudApi().read(ghPath(ext, name), sha).then((f) => {
    if (!f) throw new Error(`That file is no longer on ${cloudName()}`);
    // a sala nova pega o arquivo daqui ao abrir; se for a própria figura (não uma versão), continua a história dela
    const pend = { text: f.text, path: sha || ext !== FILE_EXT ? null : ghPath(FILE_EXT, name), sha: f.sha };
    store.set('pending.' + target, pend);
    // grande demais para o localStorage (com imagens): a aba nova pede o arquivo a esta por mensagem
    let big = false;
    if (!store.get('pending.' + target, null)) { if (!handOver(target, pend)) throw new Error('The figure is too large to hand over to a new tab'); big = true; }
    const url = pageUrl(big ? { room: target, handoff: 1 } : { room: target });
    if (tab) tab.location = url; else location.href = url;
  }).catch((e) => { if (tab) tab.close(); toast(e.message); });
}

// ao abrir uma sala: há um arquivo do GitHub esperando por ela?
// a figura grande que outra aba guardou para esta sala (ver ghOpen)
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
  importDrawing(p.text);
  if (p.path) { ghRemember(p.path, p.sha); gh.lastText = canonical(S.doc); ghSaved(S.rev); }
}

const ghWhen = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); };

async function ghHistory() {
  const at = ghSpot();
  try {
    const list = await cloudApi().history(ghPath(FILE_EXT), 10);
    if (!list.length) return toast(`This figure has no versions on ${cloudName()} yet`);
    toast('Tap a version to open it in another tab');
    return openPopup(...at, list.map((c) => [`${ghWhen(c.date)}  ·  ${c.message.replace(room + ': ', '')}`, () => ghOpen(room, c.sha, isDbx() ? c.date.replace(/\D/g, '').slice(0, 14) : undefined)]), 340);
  } catch (e) { return toast(e.message); }
}

export async function ghList() {
  const at = ghSpot();
  try {
    // .zibzo, e os .mexendo antigos que ainda não têm um .zibzo com o mesmo nome
    const files = new Map();
    for (const f of await cloudApi().list(cloudCfg().dir)) {
      const m = /^(.+)\.(zibzo|mexendo)$/.exec(f.name);
      if (m && (m[2] === FILE_EXT || !files.has(m[1]))) files.set(m[1], m[2]);
    }
    const all = [...files.keys()].sort();
    if (!all.length) return toast(`No figures in that folder on ${cloudName()} yet`);
    if (all.length > 12) toast(`Showing 12 of the ${all.length} figures`);
    return openPopup(...at, all.slice(0, 12).map((name) => [name + (name === room ? '  (this one)' : files.get(name) === OLD_EXT ? '  (.mexendo)' : ''), () => ghOpen(name, undefined, '', files.get(name))]), 300);
  } catch (e) { return toast(e.message); }
}

export function ghMenu() {
  if (!ghReady()) return openGitHubDialog();
  return openPopup(...ghSpot(), [
    [`Save to ${cloudName()} now`, () => saveToGitHub()],
    ['Versions of this figure…', ghHistory],
    [`Open a figure from ${cloudName()}…`, ghList],
    [`Auto-save every 5 min: ${cloudCfg().auto ? 'on' : 'off'}`, () => { const c = cloudCfg(); c.auto = !c.auto; ghStore(); toast(c.auto ? 'Auto-save on: every 5 minutes, when the drawing has changed' : 'Auto-save off'); }],
    ['Settings (GitHub or Dropbox)…', openGitHubDialog],
  ], 290);
}

function ghStore() {
  store.set('github', gh.cfg);
  dbxStore();
  store.set('cloud', cloudKind);
  actionButtons.github?.setActive(ghReady() && cloudCfg().auto);
  gh.dotState = '?'; // o nome da nuvem pode ter mudado: refaz a bolinha e a dica dela
  ghDot();
}

// volta ao estado "ainda não conferido" depois de mudar de nuvem ou de ajustes
function cloudReset() {
  gh.lastText = null;
  gh.savedRev = -1;
  gh.known = false;
  gh.warned = '';
  gh.lastTry = Date.now();
  ghStore();
  ghCheck();
}

// Fim da entrada no Dropbox: troca o código pelas chaves e passa a usar o Dropbox.
// `login` é o que foi guardado no começo (dropboxLoginUrl) mais os ajustes escolhidos.
async function dbxConnect(code, login) {
  const cfg = { ...dbx.cfg, appKey: login.appKey, dir: login.dir, svg: !!login.svg, auto: !!login.auto, refresh: '', access: '', expires: 0, who: '' };
  await dropboxLogin(cfg, code, login);
  try { cfg.who = (await dropbox(cfg).check()).name; } catch { /* ligou, só não disse o nome */ }
  dbx.cfg = cfg;
  cloudKind = 'dropbox';
  cloudReset();
  toast(`Dropbox connected${cfg.who ? ' as ' + cfg.who : ''}: figures go to the app's folder${cfg.dir ? ', in ' + cfg.dir : ''}`);
}
// ao abrir a página: a pessoa está voltando da entrada no Dropbox?
export async function dbxReturn() {
  const b = S.ui.dbxBack;
  if (!b) return null;
  S.ui.dbxBack = null;
  store.set('dbxlogin', null);
  if (!b.code) return toast(`Dropbox was not connected${b.error ? ': ' + b.error : ''}`);
  try { return await dbxConnect(b.code, b); } catch (e) { return toast(e.message); }
}
let dbxLoginNow = null; // entrada pelo código colado: o que foi pedido ao Dropbox, à espera do código
function ghShowKind() {
  const d = ghForm.elements.kind.value === 'dropbox';
  $('ghPart').style.display = d ? 'none' : '';
  $('dbxPart').style.display = d ? '' : 'none';
  ghForm.querySelector('[data-do=connect]').style.display = dropboxCanRedirect() ? '' : 'none';
  $('dbxCodeRow').style.display = dbxLoginNow ? '' : 'none';
  // o endereço de volta tem de estar cadastrado no app, letra por letra: mostra qual é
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

// os botões da janela quando a nuvem escolhida é o Dropbox
async function dbxDialogDo(what) {
  const f = ghForm.elements, appKey = f.appKey.value.trim(), dir = cleanDir(f.dbxDir.value);
  if (!/^[a-z0-9]{6,40}$/i.test(appKey)) return ghSay('Paste the App key of your Dropbox app', true);
  const want = { appKey, dir, svg: f.svg.checked, auto: f.auto.checked };
  if (what === 'connect' || what === 'code') {
    // 'connect': o Dropbox devolve a pessoa para cá;  'code': ele mostra um código para colar
    const back = what === 'connect' ? location.origin + location.pathname : '';
    const tab = back ? null : window.open('', '_blank'); // aberta já no toque, senão o navegador barra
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

// o que roda ao abrir a página (o app.js chama isto, na ordem de sempre)
export function initCloud() {
  if (!dbx.cfg.appKey) dbx.cfg.appKey = DROPBOX_APP_KEY;
  addEventListener('pagehide', () => { for (const name in leads) tabLetGo(name); });
  addEventListener('storage', (e) => {
    if (!e.newValue) return;
    let v;
    try { v = JSON.parse(e.newValue); } catch { return; }
    if (e.key === 'zibzo.github' || e.key === 'zibzo.dropbox' || e.key === 'zibzo.cloud') {
      // ajustes mudados em outra aba (ligar/desligar a gravação automática, trocar de nuvem, chave renovada)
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

  // a cada 5 minutos, se a opção estiver ligada e o desenho tiver mudado; só na aba que tem o turno
  setInterval(() => {
    const every = Math.max(0.01, +cloudCfg().every || 5) * 60000;
    if (ghLead() && S.online && Date.now() - gh.lastTry >= every) saveToGitHub({ auto: true });
  }, Math.min(30000, Math.max(250, ((+cloudCfg().every || 5) * 60000) / 4)));

  // a janela de ajustes (HTML): qual das nuvens, os campos de cada uma e as duas opções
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
        if (dbx.cfg.refresh) dropbox({ ...dbx.cfg }).revoke().catch(() => {}); // avisa o Dropbox, se der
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
