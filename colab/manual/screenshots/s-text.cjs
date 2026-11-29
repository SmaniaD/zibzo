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
  // a text with formulas inside (sec:textmath)
  await p.evaluate((ids) => window.zibzo.exec(ids.map((id) => ({ k: 'del', id }))), ids);
  await p.evaluate(async ({ x, y }) => {
    const { renderTex } = await import('/tex.js');
    const tm = [];
    for (const s of ['\\pi r^2', 'r', '\\frac{dA}{dr} = 2\\pi r']) tm.push({ s, mj: (await renderTex(s, { display: false })).mj });
    const z = window.zibzo;
    z.exec([{ k: 'add', o: { id: 'tmath', type: 'text', layer: z.S.doc.layers[0].id, z: 1e6, x, y, size: 24, tw: 360, al: 'c', stroke: '#1e1e1e', fill: 'none', sw: 4, dash: 'solid', op: 1, tm,
      text: 'The area of a circle is $\\pi r^2$, so it grows with $r$ as $\\frac{dA}{dr} = 2\\pi r$.' } }]);
    z.select(['tmath']);
  }, W(590, 360));
  await p.waitForTimeout(600);
  await p.evaluate(() => window.zibzo.select([])); await p.waitForTimeout(300);
  await shot(p, 'text-math', { x: 520, y: 300, width: 480, height: 170 });
  await ctx.close();
  await browser.close();
})();
