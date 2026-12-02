// Screenshots of the Styles panel (Stroke / Fill / Pattern sections with popovers), 2026-12-02
const { open, shot, add } = require('./lib.cjs');
const { demo, btn, box, union, selectIds } = require('./demo.cjs');
const only = process.argv[2];
const run = (name) => !only || only.split(',').includes(name);
const VP = { width: 1440, height: 1000 };
const U = (bs, pad = 6) => union(bs, pad, VP);
async function tap(p, re) {
  const c = await p.evaluate((src) => {
    const re = new RegExp(src);
    const t = [...document.querySelectorAll('[data-panel] title, [data-gridpop] title')].find((t) => re.test(t.textContent) && t.parentNode.getBoundingClientRect().width > 0);
    if (!t) return null;
    const r = t.parentNode.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, re.source);
  if (!c) throw new Error('nothing matches ' + re);
  await p.mouse.click(c[0], c[1]);
  await p.waitForTimeout(400);
}
const hideRoom = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('title')].find((t) => t.textContent.startsWith('Tap to copy the link')); if (t) t.parentNode.style.display = 'none'; const l = document.querySelector('[data-panel=layers]'); if (l) l.style.display = 'none'; });
(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  if (run('panels')) {
    const { ctx, p } = await open({ browser, vp: VP });
    const ids = await demo(p, { noTex: true });
    await hideRoom(p);
    await selectIds(p, [ids[1]]);
    await shot(p, 'styles-gradient', U([await box(p, '[data-panel=style]')]));
    await selectIds(p, [ids[0]]);
    await shot(p, 'styles-pattern', U([await box(p, '[data-panel=style]')]));
    // a popover: the stroke color of the sphere
    await selectIds(p, [ids[1]]);
    await tap(p, /^Stroke color: .*Tap to change it$/);
    await shot(p, 'styles-popover', U([await box(p, '[data-panel=style]'), await box(p, '[data-gridpop]')]));
    // the color picker: "+" in the popover of the gradient's end color
    await p.keyboard.press('Escape');
    await p.evaluate(async () => (await import('./editor/palettes.js')).closePopup());
    await tap(p, /^Fill end color: .*Tap to change it$|^End color: .*Tap to change it$|^Gradient end color: .*Tap to change it$/);
    await tap(p, /^Pick another color$/);
    await p.evaluate(async () => (await import('./editor/palettes.js')).closePopup());
    await p.waitForTimeout(400);
    await shot(p, 'color-picker', U([await box(p, '[data-panel=style]'), await box(p, '[data-panel=color]')]));
    await ctx.close();
  }
  if (run('arrange')) {
    const ls = { 'zibzo.styleGroups': JSON.stringify([{ id: 'style', s: ['stroke', 'pen', 'fill'] }, { id: 'style-pat', s: ['pattern'] }]) };
    const { ctx, p } = await open({ browser, vp: VP, ls });
    const ids = await demo(p, { noTex: true });
    await hideRoom(p);
    await selectIds(p, [ids[0]]);
    await shot(p, 'styles-arrange', U([await box(p, '[data-panel=style]'), await box(p, '[data-panel=style-pat]')]));
    await ctx.close();
  }
  if (run('tiling')) {
    const { ctx, p } = await open({ browser, vp: VP });
    await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]); });
    const [r, c] = await add(p, [
      { type: 'rect', x: -560, y: -200, w: 440, h: 340, rr: 14, stroke: '#1e1e1e', sw: 3, fill: '#fff3bf' },
      { type: 'ellipse', x: -60, y: -190, w: 320, h: 320, stroke: '#1971c2', sw: 3, fill: '#e7f5ff' },
    ]);
    await p.keyboard.press('0');
    await p.waitForTimeout(400);
    await p.evaluate(async ([r, c]) => {
      const T = await import('./editor/tiling.js');
      const z = window.zibzo;
      z.select([c]); T.applyTiling(T.newTiling('p3'));
      z.select([r]); T.applyTiling(T.newTiling('p4m'));
      const C = await import('./editor/commands.js');
      C.setStyles([['hlk', 'linear'], ['hlum', 1]]);
    }, [r, c]);
    await p.waitForTimeout(600);
    await hideRoom(p);
    await tap(p, /^Pattern: .*Tap to choose/);
    await p.waitForTimeout(600);
    await shot(p, 'tiling-fill', { x: 0, y: 60, width: 1440, height: 640 });
    await ctx.close();
  }
  await browser.close();
})();
