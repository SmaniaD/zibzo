// zibzo — saving the figures in a GitHub repository, straight from the browser.
//
// Uses the GitHub REST API with the person's own personal access token (preferably
// "fine-grained", restricted to the figures' repository, with the Contents: Read and
// write permission). Each save is a commit, so each figure's history is the git history.
// The token stays only in this browser: it doesn't go to the zibzo server or into the files.
//
// Only what talks to the API is here; what decides when to save and the menus are in app.js.

import { APP_VERSION } from './version.js';
import { isKitKey, isTileKey } from './shared.js';

const b64encode = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64decode = (b64) => {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

export class GitHubError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// "owner/repository" (also accepts the whole address pasted from the browser)
export function parseRepo(text) {
  const m = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(String(text || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

// folder inside the repository: no slashes at the ends, no ".."
export const cleanDir = (text) => String(text || '').trim().split('/').map((s) => s.trim()).filter((s) => s && s !== '.' && s !== '..').join('/');

export function github(cfg) {
  const base = (cfg.api || 'https://api.github.com').replace(/\/+$/, '');
  const repoPath = `/repos/${cfg.repo}`;
  const enc = (path) => path.split('/').map(encodeURIComponent).join('/');
  const ref = cfg.branch ? `ref=${encodeURIComponent(cfg.branch)}` : '';

  async function call(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) {
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: { Accept: accept, Authorization: `Bearer ${cfg.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
      });
    } catch {
      throw new GitHubError(0, 'Could not reach GitHub (no connection?)');
    }
    if (res.ok) return raw ? res.text() : res.status === 204 ? null : res.json();
    let detail = '';
    try { detail = (await res.json()).message || ''; } catch { /* response without JSON */ }
    const why = res.status === 401 ? 'GitHub did not accept the token (wrong, expired or revoked)'
      : res.status === 403 || res.status === 429 ? (/rate limit/i.test(detail) ? 'GitHub is asking to slow down (rate limit); try again in a while' : 'The token is not allowed to do this (it needs "Contents: Read and write" on this repository)')
        : res.status === 404 ? 'Not found on GitHub (check the repository, the branch, and that the token can see it)'
          : `GitHub answered ${res.status}${detail ? ': ' + detail : ''}`;
    throw new GitHubError(res.status, why);
  }

  return {
    // checks the repository and the token; says which is the default branch and whether it can write
    async check() {
      const r = await call(repoPath);
      return { branch: r.default_branch, private: !!r.private, canPush: r.permissions ? !!r.permissions.push : null, name: r.full_name };
    },
    // { sha, text } of the file, or null if it doesn't exist (or the repository is still empty)
    async read(path, at) {
      const q = at ? `ref=${encodeURIComponent(at)}` : ref;
      let f;
      try {
        f = await call(`${repoPath}/contents/${enc(path)}${q ? '?' + q : ''}`);
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
      if (Array.isArray(f) || f.type !== 'file') throw new GitHubError(422, `"${path}" is a folder on GitHub, not a file`);
      // files over 1 MB come without the content: then ask for the raw text
      const text = f.encoding === 'base64' && f.content ? b64decode(f.content)
        : await call(`${repoPath}/contents/${enc(path)}${q ? '?' + q : ''}`, { accept: 'application/vnd.github.raw+json', raw: true });
      return { sha: f.sha, text };
    },
    // saves (creates or replaces): a commit. `sha` is that of the file there now, if any.
    async write(path, text, message, sha) {
      const body = { message, content: b64encode(text) };
      if (sha) body.sha = sha;
      if (cfg.branch) body.branch = cfg.branch;
      const r = await call(`${repoPath}/contents/${enc(path)}`, { method: 'PUT', body });
      return { sha: r.content.sha, commit: r.commit.sha, url: r.commit.html_url || '' };
    },
    // moves (renames) a file: a commit that writes it under the new name and one that deletes the old one
    // (the repository keeps the old commits). null if there is nothing at `from`; refuses if `to` exists.
    async move(from, to, message) {
      const f = await this.read(from);
      if (!f) return null;
      if (await this.read(to)) throw new GitHubError(409, `"${to}" already exists on GitHub`);
      const w = await this.write(to, f.text, message);
      const body = { message, sha: f.sha };
      if (cfg.branch) body.branch = cfg.branch;
      await call(`${repoPath}/contents/${enc(from)}`, { method: 'DELETE', body });
      return { sha: w.sha };
    },
    // the commits that touched the file, newest to oldest
    async history(path, count = 10) {
      let list;
      try {
        list = await call(`${repoPath}/commits?path=${encodeURIComponent(path)}&per_page=${count}${cfg.branch ? '&sha=' + encodeURIComponent(cfg.branch) : ''}`);
      } catch (e) {
        if (e.status === 404 || e.status === 409) return []; // empty repository
        throw e;
      }
      return list.map((c) => ({ sha: c.sha, message: (c.commit.message || '').split('\n')[0], date: c.commit.author?.date || c.commit.committer?.date || '', who: c.commit.author?.name || '' }));
    },
    // the files and subfolders of a folder: [{ name, path, sha }] (subfolders carry folder: true)
    async list(dir) {
      let items;
      try {
        items = await call(`${repoPath}/contents/${enc(dir)}${ref ? '?' + ref : ''}`);
      } catch (e) {
        if (e.status === 404) return [];
        throw e;
      }
      return Array.isArray(items) ? items.filter((i) => i.type === 'file' || i.type === 'dir')
        .map((i) => ({ name: i.name, path: i.path, sha: i.sha, ...(i.type === 'dir' ? { folder: true } : {}) })) : [];
    },
    // a new folder: Git keeps no empty folders, so it gets a small .keep file
    async mkdir(dir) {
      const keep = `${dir}/.keep`;
      if (await this.read(keep).catch(() => null)) return;
      await this.write(keep, '', `New folder ${dir}`);
    },
  };
}

// JSON with the keys in order: two equal documents give the same text, wherever they come from
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

// The .zibzo file for the repository: valid JSON, but with one object per line and in a fixed
// order, so the git "diff" shows only what changed.
export function repoFile(room, doc, saved) {
  const ids = Object.keys(doc.objects).sort();
  // the tilings and the buttons that travel with the drawing (kit), one per line, before the levels
  const extra = Object.keys(doc).filter((k) => (isTileKey(k) || isKitKey(k)) && doc[k]).sort();
  const head = `{"format":"zibzo-drawing","version":1,"app":${JSON.stringify(APP_VERSION)},"room":${JSON.stringify(room)},"saved":${JSON.stringify(saved)},"doc":{"v":${JSON.stringify(doc.v ?? 1)},${doc.bg ? `"bg":${JSON.stringify(doc.bg)},` : ''}`
    + extra.map((k) => `\n${JSON.stringify(k)}:${canonical(doc[k])},`).join('') + `"layers":[\n`;
  // the images (those some object or object button uses), one per line, after the objects
  const kitObjs = extra.filter(isKitKey).flatMap((k) => doc[k].objs || []);
  const imgs = [...new Set([...ids.map((id) => doc.objects[id]), ...kitObjs].filter((o) => o.type === 'image').map((o) => o.img))].filter((id) => doc.images && doc.images[id]).sort();
  const tail = imgs.length ? ',"images":{\n' + imgs.map((id) => `${JSON.stringify(id)}:${canonical(doc.images[id])}`).join(',\n') + '\n}' : '';
  return head + doc.layers.map((l) => canonical(l)).join(',\n') + '\n],"objects":{\n' + ids.map((id) => `${JSON.stringify(id)}:${canonical(doc.objects[id])}`).join(',\n') + '\n}' + tail + '}}\n';
}
