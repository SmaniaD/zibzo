// tools/build-sw.mjs — refaz a lista de arquivos e a versão em public/sw.js.
//
//   node tools/build-sw.mjs
//
// O workflow do GitHub Pages roda isto antes de publicar. A versão é um resumo do conteúdo de
// todos os arquivos: mudou qualquer coisa, o navegador baixa o sw.js novo e guarda tudo de novo.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SKIP = new Set(['sw.js']);
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (!SKIP.has(e.name) && !/\.(md|txt)$/i.test(e.name) && e.name !== 'LICENSE') files.push(path.relative(PUBLIC, full).split(path.sep).join('/'));
  }
})(PUBLIC);
files.sort();

const hash = crypto.createHash('sha256');
for (const f of files) hash.update(f).update(fs.readFileSync(path.join(PUBLIC, f)));
const version = hash.digest('hex').slice(0, 12);

const swPath = path.join(PUBLIC, 'sw.js');
let sw = fs.readFileSync(swPath, 'utf8');
sw = sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`);
sw = sw.replace(/const FILES = \[[\s\S]*?\n\];/, `const FILES = [\n  './',\n${files.map((f) => `  '${f}',`).join('\n')}\n];`);
fs.writeFileSync(swPath, sw);
console.log(`sw.js: version ${version}, ${files.length} files`);
