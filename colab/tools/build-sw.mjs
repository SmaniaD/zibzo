// tools/build-sw.mjs — regenerates the file list and the version in public/sw.js.
//
//   node tools/build-sw.mjs
//
// The GitHub Pages workflow runs this before publishing. The version is a hash of the content of
// all the files: if anything changed, the browser downloads the new sw.js and stores everything again.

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
