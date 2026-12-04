// Screenshots of the features added after 2026-11-30 (start screen, lens, tilings, My Stuff, object buttons,
// magnets, images, pen tips, drag-out labels...). Full-window shots go to ../shots/x-<name>.png; crop.py and
// crop4.py cut them for img/. Serve colab/public on http://localhost:8000 first (python3 -m http.server).
const { open, shot, add } = require('./lib.cjs');
const { demo, btn, box, union, selectIds, scr } = require('./demo.cjs');
const fs = require('fs');
const only = process.argv[2];
const run = (name) => !only || only.split(',').includes(name);
const BASE = process.env.ZBASE || 'http://localhost:8000/';
const mod = (p, path, fn, arg) => p.evaluate(async ([path, src, arg]) => {
  const M = await import(path);
  return (0, eval)('(' + src + ')')(M, arg);
}, [path, fn.toString(), arg]);
// taps a row of the open popup menu whose text contains `s`
async function menu(p, s) {
  const c = await p.evaluate((s) => {
    const t = [...document.querySelectorAll('svg text')].find((t) => t.textContent.includes(s) && t.getBoundingClientRect().width > 0);
    if (!t) return null;
    const r = t.parentNode.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, s);
  if (!c) throw new Error('no menu item ' + s);
  await p.mouse.click(c[0], c[1]);
  await p.waitForTimeout(500);
}
// screen box of a title-holding button
async function btnBox(p, tip) {
  return p.evaluate((tip) => {
    const t = [...document.querySelectorAll('title')].filter((t) => t.textContent.startsWith(tip) && t.parentNode.getBoundingClientRect().width > 0);
    return t.map((t) => { const r = t.parentNode.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  }, tip);
}
const W = async (p, x, y) => p.evaluate(([x, y]) => { const v = window.zibzo.S.view; return { x: Math.round((x - v.x) / v.k), y: Math.round((y - v.y) / v.k) }; }, [x, y]);

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();

  if (run('start')) {
    const { ctx, p } = await open({ browser, room: 'field-of-a-sphere' });
    await demo(p, { noTex: true });
    await p.waitForTimeout(1500);
    const p2 = await ctx.newPage();
    await p2.goto(BASE + '?room=boolean-demo');
    await p2.waitForFunction(() => window.zibzo && window.zibzo.S.doc);
    await add(p2, [
      { type: 'rect', x: -160, y: -100, w: 320, h: 200, rr: 30, stroke: '#1e1e1e', sw: 3, fill: '#a5d8ff', hatch: 'dots', hgap: 12, hcol: '#1971c2' },
      { type: 'ellipse', x: 90, y: -60, w: 140, h: 140, stroke: '#1e1e1e', sw: 3, fill: '#ffc9c9' },
    ]);
    await p2.waitForTimeout(1500);
    await p2.close();
    await p.goto(BASE);
    await p.waitForTimeout(2500);
    await shot(p, 'x-start');
    await ctx.close();
  }

  if (run('lens')) {
    const { ctx, p } = await open({ browser });
    await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]); });
    const ids = await add(p, [
      { type: 'rect', x: -300, y: -110, w: 260, h: 170, stroke: '#1e1e1e', sw: 3, fill: '#ffd43b', hatch: 'diag1', hgap: 12, hcol: '#e8590c' },
      { type: 'ellipse', x: 0, y: -120, w: 230, h: 180, stroke: '#1e1e1e', sw: 3, fill: '#74c0fc', hatch: 'dots', hgap: 14, hcol: '#1864ab' },
      { type: 'text', x: -280, y: 90, size: 56, text: 'zibzo lens', font: 'sans', stroke: '#e03131' },
    ]);
    await p.keyboard.press('0'); await p.waitForTimeout(400);
    await selectIds(p, ids);
    await p.keyboard.press('Control+g'); await p.waitForTimeout(400);
    await btn(p, 'Lens');
    await p.waitForTimeout(400);
    await shot(p, 'x-lens-menu');
    await menu(p, 'Arc');
    await p.waitForTimeout(800);
    await shot(p, 'x-lens');
    await ctx.close();
  }

  if (run('mystuff')) {
    const { ctx, p } = await open({ browser });
    const ids = await demo(p, { noTex: true });
    await mod(p, './editor/style-buttons.js', (M, id) => M.copyStyleFrom(window.zibzo.S.doc.objects[id]), ids[1]);
    await p.waitForTimeout(400);
    await mod(p, './editor/tiling.js', (M) => M.newTiling('p4m'));
    await p.waitForTimeout(1500);
    for (const pg of ctx.pages()) if (pg !== p) await pg.close();
    await p.bringToFront();
    await mod(p, './editor/object-buttons.js', (M, id) => M.copyObjectFrom([id]), ids[9]);
    await p.waitForTimeout(800);
    await p.keyboard.press('Escape');
    await selectIds(p, []);
    await p.waitForTimeout(3000);
    await shot(p, 'x-mystuff');
    await ctx.close();
  }

  if (run('copyobject')) {
    const { ctx, p } = await open({ browser });
    await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]); });
    const ids = await add(p, [
      { type: 'rect', x: -260, y: -60, w: 150, h: 100, stroke: '#1864ab', sw: 3, fill: '#ffd43b' },
      { type: 'line', x1: -230, y1: -10, x2: -140, y2: -10, stroke: '#1e1e1e', sw: 3, h1: 'none', h2: 'tri' },
      { type: 'ellipse', x: 40, y: -55, w: 90, h: 90, stroke: '#2b8a3e', sw: 3, fill: '#b2f2bb' },
    ]);
    await p.keyboard.press('0'); await p.keyboard.press('-'); await p.keyboard.press('-'); await p.waitForTimeout(400);
    await selectIds(p, [ids[0], ids[1]]);
    await p.keyboard.press('Control+g'); await p.waitForTimeout(400);
    await btn(p, 'Copy object');
    await selectIds(p, [ids[2]]);
    await btn(p, 'Copy object');
    await selectIds(p, []);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(3000);
    await shot(p, 'x-copyobject-base');
    // drag the last object button onto the drawing
    const bs = await btnBox(p, 'Object');
    console.log('object buttons', JSON.stringify(bs));
    if (bs.length) {
      const b = bs[bs.length - 1];
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down();
      await p.mouse.move(700, 600, { steps: 15 });
      await p.mouse.move(760, 560, { steps: 10 });
      await p.waitForTimeout(500);
      await shot(p, 'x-copyobject');
      await p.mouse.up();
    }
    await ctx.close();
  }

  if (run('connect')) {
    const { ctx, p } = await open({ browser });
    await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]); });
    const ids = await add(p, [
      { type: 'rect', x: -300, y: -160, w: 170, h: 100, stroke: '#1e1e1e', sw: 3, fill: 'none' },
      { type: 'line', x1: -110, y1: -90, x2: 60, y2: 40, stroke: '#1e1e1e', sw: 3, h1: 'none', h2: 'tri' },
      { type: 'ellipse', x: 30, y: -10, w: 180, h: 160, stroke: '#1e1e1e', sw: 3, fill: 'none' },
    ]);
    await p.keyboard.press('0'); await p.waitForTimeout(400);
    await selectIds(p, [ids[1]]);
    const mag = async (m) => box(p, `[data-h="${m}"]`);
    const noInfo = () => p.evaluate(() => { const i = document.querySelector('[data-panel=info]'); if (i) i.style.display = 'none'; });
    await noInfo();
    const m2 = await mag('m2');
    const [ex, ey] = await scr(p, 120, 70);
    await p.mouse.move(m2.x + m2.width / 2, m2.y + m2.height / 2); await p.mouse.down();
    await p.mouse.move(ex, ey, { steps: 12 });
    await noInfo();
    await p.waitForTimeout(500);
    await shot(p, 'x-connect-drag');
    await p.mouse.up(); await p.waitForTimeout(400);
    const m1 = await mag('m1');
    const [rx, ry] = await scr(p, -220, -110);
    await p.mouse.move(m1.x + m1.width / 2, m1.y + m1.height / 2); await p.mouse.down();
    await p.mouse.move(rx, ry, { steps: 12 }); await p.mouse.up(); await p.waitForTimeout(400);
    // move the ellipse: the tip follows
    await p.evaluate((id) => { const o = window.zibzo.S.doc.objects[id]; window.zibzo.exec([{ k: 'set', id, p: { x: o.x + 40, y: o.y + 50 } }]); }, ids[2]);
    await p.waitForTimeout(500);
    await selectIds(p, [ids[1]]);
    const g = await mag('m2');
    await noInfo();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await p.waitForTimeout(3500);
    await shot(p, 'x-connect-follow');
    await ctx.close();
  }

  if (run('images')) {
    const { ctx, p } = await open({ browser });
    await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#f1f3f5' } }]); });
    const files = ['img-a.png', 'img-b.jpg', 'img-c.pdf'].map((f) => __dirname + '/../shots/' + f);
    for (const [i, f] of files.entries()) {
      const [fc] = await Promise.all([p.waitForEvent('filechooser'), btn(p, 'Add an image')]);
      await fc.setFiles(f);
      await p.waitForTimeout(2500);
    }
    const imgs = await p.evaluate(() => Object.values(window.zibzo.S.doc.objects).filter((o) => o.type === 'image').map((o) => o.id));
    console.log('images', imgs.length);
    // spread them, frame and rotate
    await p.evaluate((imgs) => {
      const z = window.zibzo, O = z.S.doc.objects;
      const ops = [];
      const place = [[-420, -170], [-20, -230], [-160, 60]];
      imgs.forEach((id, i) => { const o = O[id]; const k = 300 / Math.max(o.w, o.h); ops.push({ k: 'set', id, p: { x: place[i][0], y: place[i][1], w: o.w * k, h: o.h * k } }); });
      ops.push({ k: 'set', id: imgs[0], p: { stroke: '#e03131', sw: 6 } });
      ops.push({ k: 'set', id: imgs[1], p: { stroke: '#1971c2', sw: 5, dash: 'dash', rot: 18, flip: true } });
      z.exec(ops);
    }, imgs);
    await p.keyboard.press('0'); await p.waitForTimeout(400);
    await selectIds(p, [imgs[1]]);
    await p.evaluate(async () => (await import('./editor/commands.js')).setStyles([['op', 0.5]])).catch((e) => console.log('op', e.message));
    await p.waitForTimeout(600);
    await shot(p, 'x-images');
    await ctx.close();
  }

  if (run('pen')) {
    const { ctx, p } = await open({ browser });
    await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]); });
    await p.keyboard.press('p');
    const loops = async (x0, y0) => {
      await p.mouse.move(x0, y0); await p.mouse.down();
      for (let t = 0; t <= 1; t += 0.01) {
        const a = t * 3 * 2 * Math.PI;
        await p.mouse.move(x0 + t * 150 + 22 * Math.sin(a), y0 - 22 * (1 - Math.cos(a)) * 0.9);
      }
      await p.mouse.up(); await p.waitForTimeout(300);
    };
    const tip = (nib, color, sw) => p.evaluate(async ([nib, color, sw]) => {
      const z = window.zibzo; z.S.pen.nib = nib;
      const C = await import('./editor/commands.js');
      C.setStyles([['stroke', color], ['sw', sw]]);
    }, [nib, color, sw]);
    await tip('round', '#1e1e1e', 3); await loops(240, 260);
    await tip('fountain', '#1971c2', 8); await loops(470, 260);
    await tip('brush', '#c92a2a', 9); await loops(700, 260);
    await tip('marker', '#2f9e44', 7); await loops(240, 400);
    await tip('pencil', '#495057', 2); await loops(470, 400);
    await tip('round', '#862e9c', 3);
    // a circle by hand, held at the end (perfect shape), and the same one not held
    const circ = async (cx, cy, hold) => {
      await p.mouse.move(cx + 50, cy); await p.mouse.down();
      for (let t = 0; t <= 1.02; t += 0.02) { const a = t * 2 * Math.PI; await p.mouse.move(cx + 50 * Math.cos(a) + 3 * Math.sin(7 * a), cy + 46 * Math.sin(a)); }
      if (hold) await p.waitForTimeout(900);
      await p.mouse.up(); await p.waitForTimeout(400);
    };
    await circ(290, 560, true); await circ(420, 560, false);
    await p.keyboard.press('Escape'); await p.keyboard.press('v');
    const pos = await W(p, 610, 575);
    await add(p, [{ type: 'text', ...pos, size: 26, text: 'Highlighter', font: 'serif', stroke: '#1e1e1e' }]);
    await p.keyboard.press('p');
    await tip('hl', '#ffd43b', 22);
    await p.mouse.move(605, 583); await p.mouse.down(); await p.mouse.move(735, 582, { steps: 20 }); await p.mouse.up();
    await p.waitForTimeout(400);
    await shot(p, 'x-pen');
    await ctx.close();
  }

  if (run('tiling')) {
    const { ctx, p } = await open({ browser });
    await btn(p, 'Tiling');
    await p.waitForTimeout(1500);
    await shot(p, 'x-tiling-chooser');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    const [r] = await add(p, [{ type: 'rect', x: -200, y: -120, w: 400, h: 240, stroke: '#1e1e1e', sw: 3, fill: '#fff9db' }]);
    await selectIds(p, [r]);
    const tid = await mod(p, './editor/tiling.js', (M) => { const id = M.newTiling('p4m'); M.applyTiling(id); return id; });
    await p.waitForTimeout(1000);
    const [tab] = await Promise.all([ctx.waitForEvent('page'), mod(p, './editor/tiling.js', (M, id) => M.openTileTab(id), tid)]);
    await tab.waitForFunction(() => window.zibzo && window.zibzo.S.doc);
    await tab.waitForFunction(() => !document.querySelector('#splash.on'), null, { timeout: 5000 }).catch(() => {});
    await tab.waitForTimeout(2500);
    // a red dot in the motif, next to the bird
    const pos = await W(tab, 760, 520);
    await add(tab, [{ type: 'ellipse', x: pos.x, y: pos.y, w: 30, h: 30, stroke: '#c92a2a', sw: 2, fill: '#fa5252' }]);
    await tab.keyboard.press('Escape');
    await tab.waitForTimeout(1500);
    await shot(tab, 'x-tiling-tab');
    await ctx.close();
  }

  if (run('helphead')) {
    const { ctx, p } = await open({ browser });
    await p.keyboard.type('?');
    await p.waitForTimeout(800);
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await shot(p, 'x-help');
    await ctx.close();
  }

  if (run('dragout')) {
    const { ctx, p } = await open({ browser, ls: { 'zibzo.dragOut': JSON.stringify(['pdf', 'eps', 'png']) } });
    const ids = await demo(p, { noTex: true });
    await selectIds(p, [ids[1], ids[11]]);
    await p.waitForTimeout(600);
    await shot(p, 'x-dragout');
    await ctx.close();
  }

  await browser.close();
})();
