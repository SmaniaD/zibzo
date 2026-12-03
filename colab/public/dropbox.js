// zibzo — saving the figures in the person's Dropbox, straight from the browser.
//
// Uses the Dropbox HTTP API with an app registered at dropbox.com/developers/apps
// ("Scoped access", "App folder"): the app only sees its own folder, Apps/<app name>.
// Sign-in is OAuth with PKCE, which needs neither the app secret nor a server:
//   - on https or localhost, Dropbox sends the person back to the editor (redirect);
//   - on any other address (the tablet on the local network, a file opened from disk), Dropbox
//     shows a code and the person pastes it into the editor.
// Each save becomes a revision of the file; the history is Dropbox's revision history.
// The access keys stay only in this browser and only go to Dropbox.
//
// It has the same shape as github.js (check, read, write, history, list), so app.js uses both
// the same way. Where that one has the file's "sha", this one has the Dropbox "rev".

// The app key. It is not a secret. If it is filled in here, nobody needs to type it.
export const DROPBOX_APP_KEY = '';

export class DropboxError extends Error {
  constructor(status, message, summary = '') { super(message); this.status = status; this.summary = summary; }
}

const WWW = 'https://www.dropbox.com', API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com';
const trim = (url) => url.replace(/\/+$/, '');

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

// Dropbox only accepts returning to https or to localhost
export const dropboxCanRedirect = () => location.protocol === 'https:'
  || (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname));

// Start of sign-in: the address to send the person to, and what to keep for the return.
// empty `redirect` = Dropbox shows the code on screen, to paste.
export async function dropboxLoginUrl(cfg, redirect) {
  const verifier = random(48), state = random(12);
  // outside https/localhost the browser doesn't offer crypto.subtle: then the challenge goes without a hash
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
  try { r = await res.json(); } catch { /* response without JSON */ }
  if (!res.ok || !r || !r.access_token) {
    const why = r && (r.error_description || r.error) ? `: ${r.error_description || r.error}` : '';
    throw new DropboxError(res.status === 400 ? 401 : res.status, `Dropbox did not accept the connection${why}`);
  }
  cfg.access = r.access_token;
  cfg.expires = Date.now() + (r.expires_in || 3600) * 1000;
  if (r.refresh_token) cfg.refresh = r.refresh_token;
  if (r.account_id) cfg.account = r.account_id;
}

// End of sign-in: exchanges the code for the keys, which go into cfg (access, expires, refresh, account).
export const dropboxLogin = (cfg, code, login) => tokenCall(cfg, {
  grant_type: 'authorization_code', code: String(code).trim(), code_verifier: login.verifier, ...(login.redirect ? { redirect_uri: login.redirect } : {}),
});

let renewing = null; // one renewal at a time, even with several requests together

const size = (n) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1048576).toFixed(1)} MB`);

// `onTokens` is called when the access key is renewed, so app.js stores the new one
export function dropbox(cfg, onTokens = () => {}) {
  const api = trim(cfg.api || API), content = trim(cfg.content || CONTENT);
  const full = (path) => (path ? '/' + path : ''); // the app folder's root is ""
  // the argument goes in an HTTP header: ASCII only
  const arg = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

  async function token(renew) {
    if (!renew && cfg.access && Date.now() < (cfg.expires || 0) - 60000) return cfg.access;
    if (!cfg.refresh) throw new DropboxError(401, 'Not connected to Dropbox');
    renewing ||= tokenCall(cfg, { grant_type: 'refresh_token', refresh_token: cfg.refresh }).then(onTokens).finally(() => { renewing = null; });
    await renewing;
    return cfg.access;
  }

  // kind: 'rpc' (JSON question and answer), 'upload' (the file goes in the body), 'download' (the file comes in the body)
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
      try { summary = JSON.parse(raw).error_summary || summary; } catch { /* response without JSON */ }
      // access key expired early: renew and try again, once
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
    // checks the connection: whose account it is
    async check() {
      const r = await (await call('rpc', 'users/get_current_account', null)).json();
      return { name: r.name?.display_name || r.email || 'your account', email: r.email || '' };
    },
    // { sha, text } of the file (or of one of its revisions), or null if it doesn't exist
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
      try { meta = JSON.parse(res.headers.get('Dropbox-API-Result')); } catch { /* header missing */ }
      if (!meta && !rev) meta = await (await call('rpc', 'files/get_metadata', { path: full(path) })).json();
      return { sha: meta ? meta.rev : rev, text };
    },
    // saves (creates or replaces): a new revision. `sha` is the rev of the file there now, if
    // any; if it changed in the meantime, Dropbox refuses (409) instead of overwriting.
    async write(path, text, message, sha) {
      const mode = sha ? { '.tag': 'update', update: sha } : { '.tag': 'add' };
      const m = await (await call('upload', 'files/upload', { path: full(path), mode, autorename: false, mute: true }, text)).json();
      return { sha: m.rev, commit: m.rev, url: '' };
    },
    // moves (renames) a file, with its revisions; null if there is nothing at `from`. Refuses (409) if `to` exists.
    async move(from, to) {
      try {
        const r = await (await call('rpc', 'files/move_v2', { from_path: full(from), to_path: full(to), autorename: false, allow_ownership_transfer: false })).json();
        return { sha: r.metadata?.rev };
      } catch (e) {
        if (e.status === 409 && /from_lookup\/not_found/.test(e.summary)) return null;
        if (e.status === 409 && /to\/conflict/.test(e.summary)) throw new DropboxError(409, `"${to}" already exists on Dropbox`, e.summary);
        throw e;
      }
    },
    // the file's revisions, newest to oldest (Dropbox keeps no message: the size goes instead)
    async history(path, count = 10) {
      let r;
      try {
        // mode 'id': the file's revisions also from before it was moved or renamed (a renamed drawing keeps its history)
        r = await (await call('rpc', 'files/list_revisions', { path: full(path), mode: 'id', limit: count })).json();
      } catch (e) {
        if (missing(e)) return [];
        throw e;
      }
      return (r.entries || []).map((v) => ({ sha: v.rev, message: size(v.size || 0), date: v.server_modified || v.client_modified || '', who: '' }));
    },
    // the files and subfolders of a folder: [{ name, path, sha }] (subfolders carry folder: true)
    async list(dir) {
      const out = [];
      let r;
      try {
        r = await (await call('rpc', 'files/list_folder', { path: full(dir) })).json();
        for (let page = 0; ; page++) {
          for (const i of r.entries || []) {
            const path = (i.path_display || '').replace(/^\//, '');
            if (i['.tag'] === 'file') out.push({ name: i.name, path, sha: i.rev });
            else if (i['.tag'] === 'folder') out.push({ name: i.name, path, folder: true });
          }
          if (!r.has_more || page >= 20) break;
          r = await (await call('rpc', 'files/list_folder/continue', { cursor: r.cursor })).json();
        }
      } catch (e) {
        if (missing(e)) return [];
        throw e;
      }
      return out;
    },
    // a new folder (nothing to do if it is already there)
    async mkdir(dir) {
      try { await call('rpc', 'files/create_folder_v2', { path: full(dir), autorename: false }); } catch (e) {
        if (!(e.status === 409 && /path\/conflict\/folder/.test(e.summary))) throw e;
      }
    },
    // undoes the connection on the Dropbox side
    async revoke() { await call('rpc', 'auth/token/revoke', null); },
  };
}
