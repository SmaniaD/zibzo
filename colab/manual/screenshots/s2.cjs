const { open, shot, add } = require('./lib.cjs');
const { demo, btn, box, union, selectIds, scr, formula, infoTop } = require('./demo.cjs');
const only = process.argv[2];
const run = (name) => !only || only.split(',').includes(name);
const hideChip = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('title')].find((t) => t.textContent.startsWith('Tap to copy the link')); t.parentNode.style.display = 'none'; });
(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  if (run('star')) {
    const { ctx, p } = await open({ browser, vp: { width: 1440, height: 2200 } });
    await hideChip(p);
    await p.keyboard.press('s');
    await p.mouse.move(520, 380); await p.mouse.down(); await p.mouse.move(700, 560, { steps: 6 }); await p.mouse.up();
    await p.waitForTimeout(400);
    await shot(p, 'star-canvas', { x: 480, y: 330, width: 280, height: 280 });
    await infoTop(p);
    await shot(p, 'info-star', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await p.keyboard.press('g');
    await p.mouse.move(820, 380); await p.mouse.down(); await p.mouse.move(1000, 560, { steps: 6 }); await p.mouse.up();
    await p.waitForTimeout(400);
    await infoTop(p);
    await shot(p, 'info-poly', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await ctx.close();
  }
  if (run('formula')) {
    const { ctx, p } = await open({ browser });
    await p.keyboard.press('m');
    await p.mouse.click(500, 350);
    await p.waitForTimeout(300);
    await p.keyboard.type(String.raw`\int_0^\infty e^{-x^2}\,dx=\frac{\sqrt{\pi}}{2}`, { delay: 5 });
    await p.waitForTimeout(2000);
    await shot(p, 'formula-edit', { x: 440, y: 300, width: 560, height: 200 });
    await ctx.close();
  }
  if (run('nodes')) {
    const { ctx, p } = await open({ browser, vp: { width: 1440, height: 2200 } });
    await hideChip(p);
    await p.keyboard.press('b');
    const pts = [[450, 500, 0], [560, 360, 1], [700, 520, 1], [820, 380, 0]];
    for (const [x, y, sm] of pts) {
      await p.mouse.move(x, y); await p.mouse.down();
      if (sm) await p.mouse.move(x + 60, y - 10, { steps: 4 });
      await p.mouse.up(); await p.waitForTimeout(150);
    }
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    const id = await p.evaluate(() => Object.keys(window.zibzo.S.doc.objects)[0]);
    await selectIds(p, [id]);
    await p.keyboard.press('v');
    await p.mouse.dblclick(450, 500);
    await p.waitForTimeout(400);
    await shot(p, 'nodes-canvas', { x: 400, y: 300, width: 520, height: 280 });
    await shot(p, 'info-nodes', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    await ctx.close();
  }
  if (run('bool')) {
    const { ctx, p } = await open({ browser });
    await hideChip(p);
    const ids = await add(p, [
      { type: 'rect', x: -160, y: -100, w: 320, h: 200, rr: 30, stroke: '#1e1e1e', sw: 3, fill: '#a5d8ff', hatch: 'dots', hgap: 12, hcol: '#1971c2' },
      { type: 'ellipse', x: 90, y: -60, w: 140, h: 140, stroke: '#1e1e1e', sw: 3, fill: '#ffc9c9' },
      { type: 'ellipse', x: -100, y: -40, w: 80, h: 80, stroke: '#1e1e1e', sw: 3, fill: '#b2f2bb' },
    ]);
    await p.evaluate(() => { const v = window.zibzo.S.view; });
    await p.keyboard.press('0'); await p.keyboard.press('-'); await p.keyboard.press('-'); await p.keyboard.press('-');
    await p.waitForTimeout(400);
    const [cx, cy] = await scr(p, 35, 0);
    const clip = { x: cx - 330, y: cy - 200, width: 660, height: 400 };
    await selectIds(p, ids);
    await shot(p, 'bool-before', clip);
    await selectIds(p, [ids[0], ids[1]]);
    await btn(p, 'Unite shapes');
    await p.waitForTimeout(2000);
    let rid = await p.evaluate(() => Object.values(window.zibzo.S.doc.objects).find((o) => o.live && !o.cmp).id);
    await selectIds(p, [rid, ids[2]]);
    await btn(p, 'Cut the front shapes');
    await p.waitForTimeout(2000);
    rid = await p.evaluate(() => Object.values(window.zibzo.S.doc.objects).find((o) => o.live && !o.cmp).id);
    await selectIds(p, [rid]);
    await shot(p, 'bool-result', clip);
    await shot(p, 'info-bool', union([await box(p, '[data-panel=info]')], 1, { width: 1440, height: 2200 }));
    const [np] = await Promise.all([ctx.waitForEvent('page'), p.evaluate((id) => window.zibzo.openShapeTab(id), rid)]);
    await np.waitForFunction(() => window.zibzo && window.zibzo.S.doc);
    await np.waitForTimeout(2500);
    await shot(np, 'bool-tab');
    await ctx.close();
  }
  if (run('levels')) {
    const { ctx, p } = await open({ browser });
    const ids = await demo(p, { noTex: true });
    await p.evaluate((ids) => {
      const z = window.zibzo;
      z.exec([{ k: 'ladd', l: { id: 'lvann', name: 'Labels', visible: true, locked: false }, at: 0 }, { k: 'ladd', l: { id: 'lvbg', name: 'Background', visible: true, locked: false } }]);
      z.exec([...[10, 11, 9, 7].map((i) => ({ k: 'set', id: ids[i], p: { layer: 'lvann' } })), { k: 'set', id: ids[0], p: { layer: 'lvbg' } }]);
    }, ids);
    await p.waitForTimeout(300);
    await selectIds(p, [ids[2]]);
    await p.keyboard.press('Escape');
    await btn(p, 'Highlight the active level');
    await p.waitForTimeout(500);
    await shot(p, 'levels-highlight');
    await shot(p, 'levels-panel', union([await box(p, '[data-panel=layers]')], 2));
    await ctx.close();
  }
  if (run('guides')) {
    const { ctx, p } = await open({ browser });
    const ids = await demo(p, { noTex: true });
    await btn(p, 'Align: snap');
    await p.keyboard.press('v');
    // drags the caption box near alignment with the sphere
    const [x, y] = await scr(p, 315, -186);
    const [tx, ty] = await scr(p, 315 + 0, -186 + 58);
    await p.mouse.move(x, y); await p.mouse.down();
    await p.mouse.move(tx, ty, { steps: 12 });
    await p.waitForTimeout(400);
    await shot(p, 'guides');
    await p.mouse.up();
    await ctx.close();
  }
  if (run('menus')) {
    const { ctx, p } = await open({ browser });
    await demo(p, { noTex: true });
    await p.keyboard.press('Escape');
    await shot(p, 'menu-base');
    await btn(p, 'Interface theme'); await shot(p, 'menu-theme'); await p.keyboard.press('Escape'); await p.mouse.click(700, 120);
    await btn(p, 'Background color'); await shot(p, 'menu-bg'); await p.keyboard.press('Escape'); await p.mouse.click(700, 120);
    await btn(p, 'Download the drawing'); await shot(p, 'menu-export'); await p.keyboard.press('Escape'); await p.mouse.click(700, 120);
    await btn(p, 'Save to the cloud'); await shot(p, 'menu-cloud', union([await box(p, 'dialog[open]')], 0)); await p.keyboard.press('Escape'); await p.mouse.click(700, 120);
    await btn(p, 'Palette: drag to move, tap to collapse', { hold: 900 }); await shot(p, 'menu-palette'); await p.keyboard.press('Escape');
    await ctx.close();
  }
  if (run('themes')) {
    for (const t of ['dark', 'pro', 'pastel', 'ocean']) {
      const { ctx, p } = await open({ browser, dpr: 1, ls: { 'zibzo.theme': JSON.stringify(t) } });
      const ids = await demo(p, { noTex: true });
      await selectIds(p, [ids[1]]);
      await shot(p, 'theme-' + t);
      await ctx.close();
    }
  }
  await browser.close();
})();
