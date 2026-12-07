// The app version (public/version.js): one source, read the same way by the files and the manuals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APP_VERSION, APP_VERSION_LABEL, LEGACY_VERSION, compareVersions, fileAppVersion, isNewerFile } from '../../public/version.js';
import { repoFile } from '../../public/github.js';
import { sampleDoc } from './fixtures.mjs';

test('the current version is 0.17 beta', () => {
  assert.equal(APP_VERSION, '0.17');
  assert.equal(APP_VERSION_LABEL, '0.17 beta');
});

test('a file without a version counts as 0.1', () => {
  assert.equal(LEGACY_VERSION, '0.1');
  assert.equal(fileAppVersion({ format: 'zibzo-drawing', version: 1, doc: {} }), '0.1');
  assert.equal(fileAppVersion({ format: 'mexendo-drawing', doc: {} }), '0.1');
  assert.equal(fileAppVersion(null), '0.1');
  assert.equal(fileAppVersion({ app: 'garbage' }), '0.1');
  assert.equal(fileAppVersion({ app: '0.3.1' }), '0.3.1');
});

test('compareVersions orders versions by number, not as text', () => {
  assert.ok(compareVersions('0.10', '0.9') > 0);
  assert.equal(compareVersions('0.1', '0.1.0'), 0);
  assert.ok(compareVersions('0.1', '1.0') < 0);
  assert.equal(isNewerFile({ app: APP_VERSION }), false);
  assert.equal(isNewerFile({}), false);
  assert.equal(isNewerFile({ app: '99.0' }), true);
});

test('the repository file (GitHub, Dropbox) records the app version', () => {
  const raw = JSON.parse(repoFile('room1', sampleDoc(), '2026-11-30T00:00:00.000Z'));
  assert.equal(raw.app, APP_VERSION);
  assert.equal(raw.version, 1);
});

test('the manuals show the same version as the app (run make in colab/manual after changing it)', () => {
  const tex = fs.readFileSync(new URL('../../manual/version.tex', import.meta.url), 'utf8');
  assert.match(tex, new RegExp(`\\\\newcommand\\{\\\\zibzoversion\\}\\{${APP_VERSION_LABEL.replace('.', '\\.')}\\}`));
});

test('package.json carries the same version', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.version === APP_VERSION || pkg.version.startsWith(APP_VERSION + '.'), pkg.version);
});
