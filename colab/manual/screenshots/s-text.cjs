// Screenshot for the manual: aligned and wrapped texts (sec:textlines)
const { open, add, shot } = require('./lib.cjs');
(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const { ctx, p } = await open({ browser, vp: { width: 1440, height: 900 } });
  const v = await p.evaluate(() => window.zibzo.S.view);
  const W = (x, y) => ({ x: Math.round((x - v.x) / v.k), y: Math.round((y - v.y) / v.k) });
  const txt = 'Lines wrap at the width of the text box, and line up inside it.';
  const ids = await add(p, [
    { type: 'text', ...W(480, 380), size: 22, text: txt, tw: 170, stroke: '#1e1e1e', fill: 'none', sw: 4, dash: 'solid', op: 1 },
    { type: 'text', ...W(690, 380), size: 22, text: txt, tw: 170, al: 'c', stroke: '#1864ab', fill: 'none', sw: 4, dash: 'solid', op: 1 },
    { type: 'text', ...W(900, 380), size: 22, text: txt, tw: 170, al: 'r', stroke: '#c92a2a', fill: 'none', sw: 4, dash: 'solid', op: 1 },
  ]);
  await p.evaluate((id) => window.zibzo.select([id]), ids[1]);
  await p.waitForTimeout(500);
  await shot(p, 'text-lines', { x: 450, y: 320, width: 650, height: 200 });
  await ctx.close();
  await browser.close();
})();
