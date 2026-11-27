// sw.js — o zibzo sem internet (só no modo sem servidor; o server.mjs nunca registra isto).
//
// Na instalação, guarda todos os arquivos do editor (código, fontes, MathJax). Depois:
//   - com internet, busca a versão nova de cada arquivo (e atualiza a cópia guardada);
//   - sem internet (ou se a rede demorar mais de 4 s), usa a cópia guardada.
// A lista abaixo é refeita por tools/build-sw.mjs (o workflow do GitHub Pages roda ele antes de
// publicar); com a versão nova, o navegador instala este arquivo de novo e guarda tudo outra vez.

const VERSION = '1c6b0a0bddee';
const FILES = [
  './',
  'app.js',
  'boolean.js',
  'dropbox.js',
  'export.js',
  'fit.js',
  'fonts/avantgarde-b.otf',
  'fonts/avantgarde-b.pfa',
  'fonts/avantgarde-bi.otf',
  'fonts/avantgarde-bi.pfa',
  'fonts/avantgarde-i.otf',
  'fonts/avantgarde-i.pfa',
  'fonts/avantgarde-r.otf',
  'fonts/avantgarde-r.pfa',
  'fonts/bookman-b.otf',
  'fonts/bookman-b.pfa',
  'fonts/bookman-bi.otf',
  'fonts/bookman-bi.pfa',
  'fonts/bookman-i.otf',
  'fonts/bookman-i.pfa',
  'fonts/bookman-r.otf',
  'fonts/bookman-r.pfa',
  'fonts/chancery-r.otf',
  'fonts/chancery-r.pfa',
  'fonts/dingbats.otf',
  'fonts/greek.otf',
  'fonts/lmodern-b.otf',
  'fonts/lmodern-b.pfa',
  'fonts/lmodern-bi.otf',
  'fonts/lmodern-bi.pfa',
  'fonts/lmodern-i.otf',
  'fonts/lmodern-i.pfa',
  'fonts/lmodern-r.otf',
  'fonts/lmodern-r.pfa',
  'fonts/outline-mono-b.otf',
  'fonts/outline-mono-bi.otf',
  'fonts/outline-mono-i.otf',
  'fonts/outline-mono-r.otf',
  'fonts/outline-sans-b.otf',
  'fonts/outline-sans-bi.otf',
  'fonts/outline-sans-i.otf',
  'fonts/outline-sans-r.otf',
  'fonts/outline-serif-b.otf',
  'fonts/outline-serif-bi.otf',
  'fonts/outline-serif-i.otf',
  'fonts/outline-serif-r.otf',
  'fonts/palatino-b.otf',
  'fonts/palatino-b.pfa',
  'fonts/palatino-bi.otf',
  'fonts/palatino-bi.pfa',
  'fonts/palatino-i.otf',
  'fonts/palatino-i.pfa',
  'fonts/palatino-r.otf',
  'fonts/palatino-r.pfa',
  'fonts/schoolbook-b.otf',
  'fonts/schoolbook-b.pfa',
  'fonts/schoolbook-bi.otf',
  'fonts/schoolbook-bi.pfa',
  'fonts/schoolbook-i.otf',
  'fonts/schoolbook-i.pfa',
  'fonts/schoolbook-r.otf',
  'fonts/schoolbook-r.pfa',
  'fonts/symbol.otf',
  'github.js',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon.svg',
  'icons/maskable-512.png',
  'icons/maskable.svg',
  'icons/zibzo-logo-white.svg',
  'icons/zibzo-logo.svg',
  'index.html',
  'library.js',
  'localhub.js',
  'manifest.webmanifest',
  'mode.js',
  'room.js',
  'shared.js',
  'tex.js',
  'ui.js',
  'vendor/mathjax/input/tex/extensions/action.js',
  'vendor/mathjax/input/tex/extensions/ams.js',
  'vendor/mathjax/input/tex/extensions/amscd.js',
  'vendor/mathjax/input/tex/extensions/autoload.js',
  'vendor/mathjax/input/tex/extensions/bbox.js',
  'vendor/mathjax/input/tex/extensions/boldsymbol.js',
  'vendor/mathjax/input/tex/extensions/braket.js',
  'vendor/mathjax/input/tex/extensions/bussproofs.js',
  'vendor/mathjax/input/tex/extensions/cancel.js',
  'vendor/mathjax/input/tex/extensions/cases.js',
  'vendor/mathjax/input/tex/extensions/centernot.js',
  'vendor/mathjax/input/tex/extensions/color.js',
  'vendor/mathjax/input/tex/extensions/colortbl.js',
  'vendor/mathjax/input/tex/extensions/colorv2.js',
  'vendor/mathjax/input/tex/extensions/configmacros.js',
  'vendor/mathjax/input/tex/extensions/empheq.js',
  'vendor/mathjax/input/tex/extensions/enclose.js',
  'vendor/mathjax/input/tex/extensions/extpfeil.js',
  'vendor/mathjax/input/tex/extensions/gensymb.js',
  'vendor/mathjax/input/tex/extensions/html.js',
  'vendor/mathjax/input/tex/extensions/mathtools.js',
  'vendor/mathjax/input/tex/extensions/mhchem.js',
  'vendor/mathjax/input/tex/extensions/newcommand.js',
  'vendor/mathjax/input/tex/extensions/noerrors.js',
  'vendor/mathjax/input/tex/extensions/noundefined.js',
  'vendor/mathjax/input/tex/extensions/physics.js',
  'vendor/mathjax/input/tex/extensions/require.js',
  'vendor/mathjax/input/tex/extensions/setoptions.js',
  'vendor/mathjax/input/tex/extensions/tagformat.js',
  'vendor/mathjax/input/tex/extensions/textcomp.js',
  'vendor/mathjax/input/tex/extensions/textmacros.js',
  'vendor/mathjax/input/tex/extensions/unicode.js',
  'vendor/mathjax/input/tex/extensions/upgreek.js',
  'vendor/mathjax/input/tex/extensions/verb.js',
  'vendor/mathjax/tex-svg.js',
  'vendor/opentype/opentype.min.js',
  'vendor/paper/paper-core.min.js',
  'zibzo-manual-pt.pdf',
  'zibzo-manual.pdf',
];
const CACHE = 'zibzo-' + VERSION;
const TIMEOUT = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // um arquivo que falhe não impede os outros (ele é guardado na primeira vez que for usado)
    await Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('zibzo-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // GitHub, Dropbox: direto
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    // index.html?room=x é o mesmo arquivo para qualquer sala
    const key = req.mode === 'navigate' ? new Request(new URL('./', location).href) : req;
    const net = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok && res.type === 'basic') c.put(key, res.clone()).catch(() => {});
      return res;
    });
    const late = new Promise((resolve) => setTimeout(resolve, TIMEOUT, null));
    try {
      const res = await Promise.race([net, late]);
      if (res) return res;
    } catch { /* sem rede */ }
    const kept = await c.match(key, { ignoreSearch: true });
    if (kept) return kept;
    return net; // nada guardado: espera a rede mesmo (ou falha)
  })());
});
