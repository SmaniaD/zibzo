const { open, shot } = require('./lib.cjs');
const { demo, btn, box, union, selectIds, scr, infoTop } = require('./demo.cjs');
const only = process.argv[2];
const run = (name) => !only || only.split(',').includes(name);
(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  if (run('overview')) {
    const { ctx, p } = await open({ browser, room: 'field-of-a-sphere' });
    const ids = await demo(p);
    await p.mouse.click(1000, 780); await p.keyboard.press('Escape');
    await shot(p, 'overview');
    await selectIds(p, [ids[1]]);
    await shot(p, 'select-sphere');
    await selectIds(p, [ids[7]]);
    await shot(p, 'arrow-selected');
    await ctx.close();
  }
  if (run('panels')) {
    const { ctx, p } = await open({ browser, vp: { width: 1440, height: 2200 } });
    const ids = await demo(p);
    await p.evaluate(() => { const t = [...document.querySelectorAll('title')].find((t) => t.textContent.startsWith('Tap to copy the link')); t.parentNode.style.display = 'none'; });
    await selectIds(p, [ids[1]]);
    await infoTop(p);
    await shot(p, 'info-geo-one', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await selectIds(p, [ids[1], ids[9], ids[0]]);
    await shot(p, 'info-geo-align', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await selectIds(p, [ids[7]]);
    await shot(p, 'info-arrow', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await selectIds(p, [ids[1]]);
    await shot(p, 'styles-gradient', union([await box(p, '[data-panel=style]')], 4));
    await selectIds(p, [ids[0]]);
    await shot(p, 'styles-pattern', union([await box(p, '[data-panel=style]')], 4));
    await selectIds(p, [ids[10]]);
    await shot(p, 'info-text', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await selectIds(p, [ids[9]]);
    await shot(p, 'info-rect', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await ctx.close();
  }
  if (run('help')) {
    const { ctx, p } = await open({ browser });
    await demo(p, { noTex: true });
    await p.keyboard.press('Escape');
    await p.keyboard.type('?');
    await p.waitForTimeout(600);
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await shot(p, 'help');
    await p.keyboard.press('Escape');
    await ctx.close();
  }
  if (run('labels')) {
    const { ctx, p } = await open({ browser, room: 'field-of-a-sphere', ls: { 'zibzo.labels': 'true' } });
    await demo(p, { noTex: true });
    await p.keyboard.press('Escape');
    await shot(p, 'labels');
    await ctx.close();
  }
  await browser.close();
})();
