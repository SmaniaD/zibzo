// Sample drawing (a scientific figure) used in several screenshots
const { add } = require('./lib.cjs');

async function formula(p, x, y, tex) {
  await p.keyboard.press('Escape');
  await p.keyboard.press('m');
  await p.mouse.click(x, y);
  await p.waitForTimeout(300);
  await p.keyboard.type(tex, { delay: 5 });
  await p.waitForTimeout(1500);
  await p.keyboard.press('Control+Enter');
  await p.waitForTimeout(500);
  await p.keyboard.press('Escape');
  await p.keyboard.press('v');
}
const scr = (p, x, y) => p.evaluate(([x, y]) => { const v = window.zibzo.S.view; return [x * v.k + v.x, y * v.k + v.y]; }, [x, y]);

async function demo(p, opts = {}) {
  const ink = '#1e1e1e', blue = '#1971c2';
  if (opts.bg !== false) await p.evaluate(() => { window.zibzo.exec([{ k: 'dset', p: { bg: '#ffffff' } }]); });
  const ids = await add(p, [
    { type: 'rect', x: -330, y: 170, w: 660, h: 34, stroke: ink, sw: 2, fill: '#e9ecef', hatch: 'diag1', hgap: 9, hcol: '#495057' },
    { type: 'ellipse', x: -80, y: -170, w: 160, h: 160, stroke: '#862e9c', sw: 2.5, fill: '#fff3bf', fill2: '#f08c00', grad: 'radial', gpts: [0.38, 0.35, 0.95, 0.75] },
    { type: 'line', x1: -70, y1: -60, x2: -260, y2: 165, stroke: blue, sw: 2, h1: 'none', h2: 'tri', bend: 0.18 },
    { type: 'line', x1: 70, y1: -60, x2: 260, y2: 165, stroke: blue, sw: 2, h1: 'none', h2: 'tri', bend: -0.18 },
    { type: 'line', x1: -30, y1: -14, x2: -95, y2: 165, stroke: blue, sw: 2, h1: 'none', h2: 'tri', bend: 0.08 },
    { type: 'line', x1: 30, y1: -14, x2: 95, y2: 165, stroke: blue, sw: 2, h1: 'none', h2: 'tri', bend: -0.08 },
    { type: 'line', x1: 0, y1: -10, x2: 0, y2: 165, stroke: blue, sw: 2, h1: 'none', h2: 'tri' },
    { type: 'line', x1: 215, y1: -140, x2: 100, y2: -105, stroke: '#a61e4d', sw: 1.5, h1: 'none', h2: 'tri', thick: 16, fill: '#ffc9c9', fill2: '#e03131', grad: 'linear', bend: 0.25 },
    { type: 'line', x1: -300, y1: -90, x2: -110, y2: -90, stroke: '#495057', sw: 1.5, dash: 'dash', h1: 'bar', h2: 'open' },
    { type: 'rect', x: 215, y: -225, w: 200, h: 78, rr: 12, stroke: '#2b8a3e', sw: 2, fill: '#ebfbee' },
    { type: 'text', x: -330, y: 238, size: 22, text: 'Grounded plate', font: 'palatino', italic: true, stroke: ink },
    { type: 'text', x: -95, y: -200, size: 22, text: 'Charged sphere', font: 'palatino', stroke: '#862e9c', bold: true },
  ]);
  await p.keyboard.press('0');
  await p.waitForTimeout(500);
  if (!opts.noTex) {
    let [sx, sy] = await scr(p, 228, -212); await formula(p, sx, sy, String.raw`\vec E=\frac{q}{4\pi\varepsilon_0 r^2}\,\hat r`);
    [sx, sy] = await scr(p, -300, -135); await formula(p, sx, sy, String.raw`r>R`);
  }
  await p.keyboard.press('Escape');
  await p.keyboard.press('0');
  await p.waitForTimeout(400);
  return ids;
}
// clicks the button whose tooltip starts with `tip`
async function btn(p, tip, opts = {}) {
  const c = await p.evaluate((tip) => {
    const t = [...document.querySelectorAll('title')].find((t) => t.textContent.startsWith(tip) && t.parentNode.getBoundingClientRect().width > 0);
    if (!t) return null;
    const r = t.parentNode.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, tip);
  if (!c) throw new Error('no button ' + tip);
  if (opts.hold) { await p.mouse.move(c[0], c[1]); await p.mouse.down(); await p.waitForTimeout(opts.hold); await p.mouse.up(); }
  else await p.mouse.click(c[0], c[1]);
  await p.waitForTimeout(400);
  return c;
}
async function box(p, sel) { return p.locator(sel).first().boundingBox(); }
// union of boxes with a margin, limited to the screen
function union(bs, pad = 8, vp = { width: 1440, height: 1600 }) {
  const x0 = Math.max(0, Math.min(...bs.map((b) => b.x)) - pad), y0 = Math.max(0, Math.min(...bs.map((b) => b.y)) - pad);
  const x1 = Math.min(vp.width, Math.max(...bs.map((b) => b.x + b.width)) + pad), y1 = Math.min(vp.height, Math.max(...bs.map((b) => b.y + b.height)) + pad);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
async function selectIds(p, ids) { await p.evaluate((ids) => window.zibzo.select(ids), ids); await p.waitForTimeout(400); }
// drags the Info panel by its title to the top left of the window, so it is not cut by the window's bottom
async function infoTop(p) {
  const b = await p.locator('[data-panel=info]').first().boundingBox();
  if (!b || !b.width) return;
  await p.mouse.move(b.x + 60, b.y + 12); await p.mouse.down();
  await p.mouse.move(b.x + 60, Math.max(140, b.y - 200), { steps: 5 });
  await p.mouse.move(1000, 160, { steps: 8 }); await p.mouse.up();
  await p.waitForTimeout(400);
}
module.exports = { infoTop, demo, formula, btn, box, union, selectIds, scr };
