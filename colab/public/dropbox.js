// Mexendo — guardar as figuras no Dropbox da pessoa, direto do navegador.
//
// Usa a API HTTP do Dropbox com um app registrado em dropbox.com/developers/apps
// ("Scoped access", "App folder"): o app só enxerga a pasta dele, Apps/<nome do app>.
// A entrada é por OAuth com PKCE, que não precisa do segredo do app nem de servidor:
//   - em https ou em localhost, o Dropbox devolve a pessoa para o editor (redirecionamento);
//   - em qualquer outro endereço (o tablet na rede local, um arquivo aberto do disco), o Dropbox
//     mostra um código e a pessoa cola no editor.
// Cada gravação vira uma revisão do arquivo; o histórico é o das revisões do Dropbox.
// As chaves de acesso ficam só neste navegador e só vão para o Dropbox.
//
// Tem a mesma cara de github.js (check, read, write, history, list), para app.js usar os dois
// do mesmo jeito. Onde lá há o "sha" do arquivo, aqui há a "rev" do Dropbox.

// A chave do app (App key). Não é segredo. Se ficar preenchida aqui, ninguém precisa digitá-la.
export const DROPBOX_APP_KEY = '';

export class DropboxError extends Error {
  constructor(status, message, summary = '') { super(message); this.status = status; this.summary = summary; }
}

const WWW = 'https://www.dropbox.com', API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com';
const trim = (url) => url.replace(/\/+$/, '');

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

// o Dropbox só aceita voltar para https ou para localhost
export const dropboxCanRedirect = () => location.protocol === 'https:'
  || (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname));

// Começo da entrada: o endereço para onde mandar a pessoa, e o que guardar para a volta.
// `redirect` vazio = o Dropbox mostra o código na tela, para colar.
export async function dropboxLoginUrl(cfg, redirect) {
  const verifier = random(48), state = random(12);
  // fora de https/localhost o navegador não oferece crypto.subtle: aí o desafio vai sem hash
  let challenge = verifier, method = 'plain';
  if (crypto.subtle) {
    challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    method = 'S256';
  }
  const q = new URLSearchParams({ client_id: cfg.appKey, response_type: 'code', code_challenge: challenge, code_challenge_method: method, token_access_type: 'offline' });
  if (redirect) { q.set('redirect_uri', redirect); q.set('state', state); }
  return { url: `${trim(cfg.www || WWW)}/oauth2/authorize?${q}`, verifier, state, redirect: redirect || '' };
}

async function tokenCall(cfg, fields) {
  let res;
  try {
    res = await fetch(`${trim(cfg.api || API)}/oauth2/token`, { method: 'POST', body: new URLSearchParams({ ...fields, client_id: cfg.appKey }), cache: 'no-store' });
  } catch {
    throw new DropboxError(0, 'Could not reach Dropbox (no connection?)');
  }
  let r = null;
  try { r = await res.json(); } catch { /* resposta sem JSON */ }
  if (!res.ok || !r || !r.access_token) {
    const why = r && (r.error_description || r.error) ? `: ${r.error_description || r.error}` : '';
    throw new DropboxError(res.status === 400 ? 401 : res.status, `Dropbox did not accept the connection${why}`);
  }
  cfg.access = r.access_token;
  cfg.expires = Date.now() + (r.expires_in || 3600) * 1000;
  if (r.refresh_token) cfg.refresh = r.refresh_token;
  if (r.account_id) cfg.account = r.account_id;
}

// Fim da entrada: troca o código pelas chaves, que ficam em cfg (access, expires, refresh, account).
export const dropboxLogin = (cfg, code, login) => tokenCall(cfg, {
  grant_type: 'authorization_code', code: String(code).trim(), code_verifier: login.verifier, ...(login.redirect ? { redirect_uri: login.redirect } : {}),
});

let renewing = null; // uma renovação por vez, mesmo com vários pedidos juntos

const size = (n) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1048576).toFixed(1)} MB`);

// `onTokens` é chamada quando a chave de acesso é renovada, para app.js guardar a nova
export function dropbox(cfg, onTokens = () => {}) {
  const api = trim(cfg.api || API), content = trim(cfg.content || CONTENT);
  const full = (path) => (path ? '/' + path : ''); // a raiz da pasta do app é ""
  // o argumento vai num cabeçalho HTTP: só ASCII
  const arg = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

  async function token(renew) {
    if (!renew && cfg.access && Date.now() < (cfg.expires || 0) - 60000) return cfg.access;
    if (!cfg.refresh) throw new DropboxError(401, 'Not connected to Dropbox');
    renewing ||= tokenCall(cfg, { grant_type: 'refresh_token', refresh_token: cfg.refresh }).then(onTokens).finally(() => { renewing = null; });
    await renewing;
    return cfg.access;
  }

  // kind: 'rpc' (pergunta e resposta em JSON), 'upload' (o arquivo vai no corpo), 'download' (o arquivo vem no corpo)
  async function call(kind, endpoint, a, text) {
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bearer ${await token(attempt > 0)}` };
      let body;
      if (kind === 'rpc') { headers['Content-Type'] = 'application/json'; body = JSON.stringify(a); } else {
        headers['Dropbox-API-Arg'] = arg(a);
        if (kind === 'upload') { headers['Content-Type'] = 'application/octet-stream'; body = new TextEncoder().encode(text); }
      }
      let res;
      try {
        res = await fetch(`${kind === 'rpc' ? api : content}/2/${endpoint}`, { method: 'POST', headers, body, cache: 'no-store' });
      } catch {
        throw new DropboxError(0, 'Could not reach Dropbox (no connection?)');
      }
      if (res.ok) return res;
      const raw = await res.text().catch(() => '');
      let summary = raw.slice(0, 160);
      try { summary = JSON.parse(raw).error_summary || summary; } catch { /* resposta sem JSON */ }
      // chave de acesso vencida antes da hora: renova e tenta de novo, uma vez
      if (res.status === 401 && attempt === 0 && cfg.refresh && !/missing_scope/.test(summary)) continue;
      const why = /missing_scope/.test(summary) ? 'The Dropbox app lacks a permission: tick files.content.write and files.content.read in its Permissions tab, press Submit, and connect again'
        : res.status === 401 ? 'Dropbox did not accept the connection (revoked?): connect again'
          : res.status === 429 ? 'Dropbox is asking to slow down; try again in a while'
            : /insufficient_space/.test(summary) ? 'Your Dropbox is full'
              : `Dropbox answered ${res.status}${summary ? ': ' + summary : ''}`;
      throw new DropboxError(res.status, why, summary);
    }
  }
  const missing = (e) => e.status === 409 && /not_found/.test(e.summary);

  return {
    // confere a ligação: de quem é a conta
    async check() {
      const r = await (await call('rpc', 'users/get_current_account', null)).json();
      return { name: r.name?.display_name || r.email || 'your account', email: r.email || '' };
    },
    // { sha, text } do arquivo (ou de uma revisão dele), ou null se ele não existe
    async read(path, rev) {
      let res;
      try {
        res = await call('download', 'files/download', { path: rev ? 'rev:' + rev : full(path) });
      } catch (e) {
        if (missing(e)) return null;
        if (e.status === 409 && /not_file/.test(e.summary)) throw new DropboxError(422, `"${path}" is a folder on Dropbox, not a file`);
        throw e;
      }
      const text = await res.text();
      let meta = null;
      try { meta = JSON.parse(res.headers.get('Dropbox-API-Result')); } catch { /* cabeçalho não veio */ }
      if (!meta && !rev) meta = await (await call('rpc', 'files/get_metadata', { path: full(path) })).json();
      return { sha: meta ? meta.rev : rev, text };
    },
    // grava (cria ou substitui): uma revisão nova. `sha` é a rev do arquivo que está lá agora, se
    // houver; se ele mudou nesse meio tempo, o Dropbox recusa (409) em vez de gravar por cima.
    async write(path, text, message, sha) {
      const mode = sha ? { '.tag': 'update', update: sha } : { '.tag': 'add' };
      const m = await (await call('upload', 'files/upload', { path: full(path), mode, autorename: false, mute: true }, text)).json();
      return { sha: m.rev, commit: m.rev, url: '' };
    },
    // as revisões do arquivo, da mais nova para a mais velha (o Dropbox não guarda mensagem: vai o tamanho)
    async history(path, count = 10) {
      let r;
      try {
        r = await (await call('rpc', 'files/list_revisions', { path: full(path), mode: 'path', limit: count })).json();
      } catch (e) {
        if (missing(e)) return [];
        throw e;
      }
      return (r.entries || []).map((v) => ({ sha: v.rev, message: size(v.size || 0), date: v.server_modified || v.client_modified || '', who: '' }));
    },
    // os arquivos de uma pasta: [{ name, path, sha }]
    async list(dir) {
      const out = [];
      let r;
      try {
        r = await (await call('rpc', 'files/list_folder', { path: full(dir) })).json();
        for (let page = 0; ; page++) {
          for (const i of r.entries || []) if (i['.tag'] === 'file') out.push({ name: i.name, path: (i.path_display || '').replace(/^\//, ''), sha: i.rev });
          if (!r.has_more || page >= 20) break;
          r = await (await call('rpc', 'files/list_folder/continue', { cursor: r.cursor })).json();
        }
      } catch (e) {
        if (missing(e)) return [];
        throw e;
      }
      return out;
    },
    // desfaz a ligação do lado do Dropbox
    async revoke() { await call('rpc', 'auth/token/revoke', null); },
  };
}
