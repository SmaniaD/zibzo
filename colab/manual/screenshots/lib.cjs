const { chromium } = require('playwright');
const BASE = process.env.ZBASE || 'http://localhost:8000/';
let n = 0;
async function open(opts = {}) {
  const b = opts.browser || await chromium.launch();
  const ctx = await b.newContext({ viewport: opts.vp || { width: 1440, height: 900 }, deviceScaleFactor: opts.dpr || 2 });
  await ctx.addInitScript((extra) => {
    try {
      localStorage.setItem('zibzo.helpSeen', 'true');
      for (const [k, v] of Object.entries(extra || {})) localStorage.setItem(k, v);
    } catch (e) {}
  }, opts.ls || {});
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('ERR', e.message));
  const room = opts.room || ('r' + Date.now().toString(36) + (n++));
  await p.goto(BASE + '?room=' + room + (opts.q || ''));
  await p.waitForFunction(() => window.zibzo && window.zibzo.S.doc);
  // the splash screen (logo, 1.6 s) covers the canvas and takes the first taps
  await p.waitForFunction(() => !document.querySelector('#splash.on'), null, { timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(800);
  return { b, ctx, p, room };
}
let idn = 0;
const id = () => 'demo' + (idn++).toString(36).padStart(4, '0') + Math.random().toString(36).slice(2, 8);
async function add(p, objs) {
  return p.evaluate((objs) => {
    const z = window.zibzo; const layer = z.S.layer || z.S.doc.layers[0].id;
    let zz = 1000 + Object.keys(z.S.doc.objects).length;
    const ops = objs.map((o) => ({ k: 'add', o: { layer, z: zz++, ...o } }));
    z.exec(ops);
    return objs.map(o => o.id);
  }, objs.map(o => ({ id: id(), ...o })));
}
async function shot(p, name, clip) {
  await p.waitForTimeout(300);
  await p.screenshot({ path: __dirname + '/../shots/' + name + '.png', clip });
}
async function el(p, name, sel, pad = 0) {
  const bb = await p.locator(sel).first().boundingBox();
  await shot(p, name, { x: bb.x - pad, y: bb.y - pad, width: bb.width + 2 * pad, height: bb.height + 2 * pad });
}
module.exports = { open, add, shot, el, id };
