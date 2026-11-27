// zibzo — guardar as figuras num repositório do GitHub, direto do navegador.
//
// Usa a API REST do GitHub com um token de acesso pessoal da própria pessoa (de preferência
// "fine-grained", restrito ao repositório das figuras, com a permissão Contents: Read and
// write). Cada gravação é um commit, então o histórico de cada figura é o histórico do git.
// O token fica só neste navegador: não vai para o servidor do zibzo nem para os arquivos.
//
// Só o que fala com a API está aqui; o que decide quando salvar e os menus ficam em app.js.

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

// "dono/repositório" (aceita também o endereço inteiro colado do navegador)
export function parseRepo(text) {
  const m = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(String(text || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

// pasta dentro do repositório: sem barras nas pontas, sem ".."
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
    try { detail = (await res.json()).message || ''; } catch { /* resposta sem JSON */ }
    const why = res.status === 401 ? 'GitHub did not accept the token (wrong, expired or revoked)'
      : res.status === 403 || res.status === 429 ? (/rate limit/i.test(detail) ? 'GitHub is asking to slow down (rate limit); try again in a while' : 'The token is not allowed to do this (it needs "Contents: Read and write" on this repository)')
        : res.status === 404 ? 'Not found on GitHub (check the repository, the branch, and that the token can see it)'
          : `GitHub answered ${res.status}${detail ? ': ' + detail : ''}`;
    throw new GitHubError(res.status, why);
  }

  return {
    // confere o repositório e o token; diz qual é o ramo padrão e se dá para gravar
    async check() {
      const r = await call(repoPath);
      return { branch: r.default_branch, private: !!r.private, canPush: r.permissions ? !!r.permissions.push : null, name: r.full_name };
    },
    // { sha, text } do arquivo, ou null se ele não existe (ou o repositório ainda está vazio)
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
      // arquivos com mais de 1 MB vêm sem o conteúdo: aí pede o texto cru
      const text = f.encoding === 'base64' && f.content ? b64decode(f.content)
        : await call(`${repoPath}/contents/${enc(path)}${q ? '?' + q : ''}`, { accept: 'application/vnd.github.raw+json', raw: true });
      return { sha: f.sha, text };
    },
    // grava (cria ou substitui): um commit. `sha` é o do arquivo que está lá agora, se houver.
    async write(path, text, message, sha) {
      const body = { message, content: b64encode(text) };
      if (sha) body.sha = sha;
      if (cfg.branch) body.branch = cfg.branch;
      const r = await call(`${repoPath}/contents/${enc(path)}`, { method: 'PUT', body });
      return { sha: r.content.sha, commit: r.commit.sha, url: r.commit.html_url || '' };
    },
    // os commits que mexeram no arquivo, do mais novo para o mais velho
    async history(path, count = 10) {
      let list;
      try {
        list = await call(`${repoPath}/commits?path=${encodeURIComponent(path)}&per_page=${count}${cfg.branch ? '&sha=' + encodeURIComponent(cfg.branch) : ''}`);
      } catch (e) {
        if (e.status === 404 || e.status === 409) return []; // repositório vazio
        throw e;
      }
      return list.map((c) => ({ sha: c.sha, message: (c.commit.message || '').split('\n')[0], date: c.commit.author?.date || c.commit.committer?.date || '', who: c.commit.author?.name || '' }));
    },
    // os arquivos de uma pasta: [{ name, path, sha }]
    async list(dir) {
      let items;
      try {
        items = await call(`${repoPath}/contents/${enc(dir)}${ref ? '?' + ref : ''}`);
      } catch (e) {
        if (e.status === 404) return [];
        throw e;
      }
      return Array.isArray(items) ? items.filter((i) => i.type === 'file').map((i) => ({ name: i.name, path: i.path, sha: i.sha })) : [];
    },
  };
}

// JSON com as chaves em ordem: dois documentos iguais dão o mesmo texto, venha de onde vierem
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

// O arquivo .zibzo para o repositório: JSON válido, mas com um objeto por linha e em ordem
// fixa, para o "diff" do git mostrar só o que mudou.
export function repoFile(room, doc, saved) {
  const ids = Object.keys(doc.objects).sort();
  const head = `{"format":"zibzo-drawing","version":1,"room":${JSON.stringify(room)},"saved":${JSON.stringify(saved)},"doc":{"v":${JSON.stringify(doc.v ?? 1)},${doc.bg ? `"bg":${JSON.stringify(doc.bg)},` : ''}"layers":[\n`;
  // as imagens (as que algum objeto usa), uma por linha, depois dos objetos
  const imgs = [...new Set(ids.map((id) => doc.objects[id]).filter((o) => o.type === 'image').map((o) => o.img))].filter((id) => doc.images && doc.images[id]).sort();
  const tail = imgs.length ? ',"images":{\n' + imgs.map((id) => `${JSON.stringify(id)}:${canonical(doc.images[id])}`).join(',\n') + '\n}' : '';
  return head + doc.layers.map((l) => canonical(l)).join(',\n') + '\n],"objects":{\n' + ids.map((id) => `${JSON.stringify(id)}:${canonical(doc.objects[id])}`).join(',\n') + '\n}' + tail + '}}\n';
}
