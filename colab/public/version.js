// version.js — the version of zibzo, in one place.
//
// The help dialog shows it, every saved drawing file (.zibzo, library download/backup, GitHub,
// Dropbox) records it in the `app` field, and the manuals take it from manual/version.tex, which
// `make` in colab/manual regenerates from this file (a unit test checks that they agree).
// To publish a new version: change APP_VERSION / APP_STAGE here, then run `make` in colab/manual.

export const APP_VERSION = '0.16';
export const APP_STAGE = 'beta'; // '' for a stable release
export const APP_VERSION_LABEL = APP_STAGE ? `${APP_VERSION} ${APP_STAGE}` : APP_VERSION;

// Files saved before versions existed carry no `app` field: they were made by version 0.1.
export const LEGACY_VERSION = '0.1';

// The version of zibzo that saved a drawing file (the parsed JSON).
export function fileAppVersion(raw) {
  const v = raw && typeof raw === 'object' ? raw.app : undefined;
  return typeof v === 'string' && /^\d+(\.\d+)*$/.test(v) ? v : LEGACY_VERSION;
}

// Compares two versions like '0.1' and '0.10.2': negative, 0 or positive.
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// A file saved by a newer zibzo may use things this one doesn't know (they are left out on open).
export const isNewerFile = (raw) => compareVersions(fileAppVersion(raw), APP_VERSION) > 0;
