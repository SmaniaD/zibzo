const { open, shot, add } = require('./lib.cjs');
const { demo, btn, box, union, selectIds, scr } = require('./demo.cjs');
const only = process.argv[2];
const run = (name) => !only || only.split(',').includes(name);
const hideChip = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('title')].find((t) => t.textContent.startsWith('Tap to copy the link')); t.parentNode.style.display = 'none'; });
(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  if (run('fonts')) {
    const { ctx, p } = await open({ browser });
    const fams = [['sans', 'Helvetica'], ['serif', 'Times'], ['mono', 'Courier'], ['palatino', 'Palatino'], ['bookman', 'Bookman'], ['schoolbook', 'New Century Schoolbook'], ['avantgarde', 'Avant Garde'], ['chancery', 'Zapf Chancery'], ['lmodern', 'Latin Modern'], ['symbol', 'abgdepqw'], ['dingbats', '4n3vu']];
    await add(p, fams.map(([f, s], i) => ({ type: 'text', x: (i % 2) * 330, y: Math.floor(i / 2) * 46, size: 26, text: f === 'symbol' || f === 'dingbats' ? s : s + (f === 'chancery' ? '' : ' Aa'), font: f, stroke: '#1e1e1e' })));
    // text with a gradient and an outline
    await add(p, [
      { type: 'text', x: 0, y: 300, size: 64, text: 'Styled text', font: 'avantgarde', bold: true, stroke: '#1e1e1e', fill: '#ffd43b', fill2: '#e03131', grad: 'linear', ow: 0.03 },
      { type: 'text', x: 430, y: 300, size: 64, text: 'Hatch', font: 'bookman', bold: true, stroke: '#1971c2', fill: '#e7f5ff', hatch: 'diag1', hgap: 5, hcol: '#1971c2', ow: 0.025 },
    ]);
    await p.evaluate(() => window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]));
    await p.keyboard.press('Escape');
    await p.keyboard.press('0');
    await p.evaluate(() => { document.querySelectorAll('[data-strip],[data-panel]').forEach((g) => g.style.display = 'none'); });
    await hideChip(p);
    await btn(p, 'Show / hide grid').catch(() => {});
    await p.waitForTimeout(400);
    await shot(p, 'fonts-canvas');
    await ctx.close();
  }
  if (run('copystyle')) {
    const { ctx, p } = await open({ browser });
    const ids = await demo(p, { noTex: true });
    await p.keyboard.press('Escape');
    await shot(p, 'copystyle-base');
    await btn(p, 'Copy style: tap this');
    const [x, y] = await scr(p, 0, -90);
    await p.mouse.click(x, y);
    await p.waitForTimeout(400);
    await btn(p, 'Copy style: tap this');
    const [x2, y2] = await scr(p, 300, -186);
    await p.mouse.click(x2, y2);
    await p.waitForTimeout(400);
    await p.keyboard.press('Escape');
    await shot(p, 'copystyle');
    await ctx.close();
  }
  if (run('collab')) {
    const room = 'collab' + Date.now();
    const A = await open({ browser, room, ls: { 'zibzo.name': JSON.stringify('Ana') } });
    await demo(A.p, { noTex: true });
    const B = await open({ browser, room, ls: { 'zibzo.name': JSON.stringify('Bruno') } });
    await B.p.waitForTimeout(800);
    await B.p.keyboard.press('r');
    await B.p.mouse.move(900, 600); await B.p.mouse.down(); await B.p.mouse.move(1100, 720, { steps: 8 });
    await A.p.waitForTimeout(800);
    await shot(A.p, 'collab');
    await shot(A.p, 'collab-chip', { x: 0, y: 840, width: 360, height: 60 });
    await B.p.mouse.up();
    await A.ctx.close(); await B.ctx.close();
  }
  if (run('library')) {
    const { ctx, p } = await open({ browser, q: '&mode=local', room: 'field-of-a-sphere' });
    await demo(p, { noTex: true });
    await p.waitForTimeout(800);
    const p2 = await ctx.newPage();
    await p2.goto('http://localhost:3000/?room=boolean-demo&mode=local');
    await p2.waitForFunction(() => window.zibzo && window.zibzo.S.doc);
    await p2.waitForTimeout(800);
    await add(p2, [
      { type: 'rect', x: -160, y: -100, w: 320, h: 200, rr: 30, stroke: '#1e1e1e', sw: 3, fill: '#a5d8ff' },
      { type: 'ellipse', x: 90, y: -60, w: 140, h: 140, stroke: '#1e1e1e', sw: 3, fill: '#ffc9c9' },
    ]);
    await p2.waitForTimeout(800);
    await p2.close();
    await p.evaluate(() => window.zibzo.library());
    await p.waitForTimeout(1500);
    await shot(p, 'library');
    const d = await box(p, 'dialog[open]').catch(() => null);
    if (d) await shot(p, 'library-crop', union([d], 0));
    await ctx.close();
  }
  if (run('snap')) {
    const { ctx, p } = await open({ browser });
    await btn(p, 'Snap to grid');
    await p.keyboard.press('r');
    await p.mouse.move(500, 300); await p.mouse.down(); await p.mouse.move(690, 455, { steps: 8 });
    await p.waitForTimeout(300);
    await shot(p, 'snap', { x: 440, y: 250, width: 320, height: 260 });
    await p.mouse.up();
    await ctx.close();
  }
  await browser.close();
})();
