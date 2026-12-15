// Smoke test: opens the real zibzo in a headless Chromium (serverless mode, as on
// GitHub Pages), draws one object with each tool, selects, moves, undoes, deletes, opens the
// help and a menu, exports, reloads the page and checks that nothing logged an error in the console.
// It is the safety net for working on app.js: if a function lost its import, something here breaks.
//
//   npm run test:smoke        (the first time: npm install && npx playwright install chromium)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

let server, url, browser, page;
const problems = []; // JavaScript errors, console errors and files that didn't load

const count = () => page.evaluate(() => Object.keys(window.zibzo.S.doc.objects).length);
const objects = () => page.evaluate(() => Object.values(window.zibzo.S.doc.objects));
const settle = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));

async function drag(tool, from, to, steps = 8) {
  await page.keyboard.press(tool);
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps });
  await page.mouse.up();
  await settle();
}

// taps a button or menu item by the name written on it (buttons are SVG: the name is below the icon)
async function tap(label, { lowest = false } = {}) {
  const words = label.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const t = page.locator('#everything text').filter({ hasText: new RegExp(`^\\s*${words.join('\\s+')}\\s*$`) });
  let b = await t.last().boundingBox({ timeout: 3000 }).catch(() => null);
  // lowest: with two identical texts on screen, the lowest one (the buttons of the bottom palettes)
  if (lowest) for (const h of await t.all()) { const bb = await h.boundingBox(); if (bb && (!b || bb.y > b.y)) b = bb; }
  assert.ok(b, `button "${label}" is not on screen`);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
}

async function open(query = '?room=smoke&mode=local') {
  await page.goto(url + query);
  await page.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  // the splash screen (logo) stays 1.6 s on top of everything and swallows the first tap: wait for it to go
  await page.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
  await settle();
}

before(async () => {
  ({ server, url } = await serve());
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage();
  page.on('pageerror', (e) => problems.push(`erro de JavaScript: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  await open();
});

after(async () => {
  await browser?.close();
  server?.close();
});

test('opens without errors, on an empty drawing, with the select tool', async () => {
  assert.equal(await count(), 0);
  assert.equal(await page.evaluate(() => window.zibzo.S.tool), 'select');
  assert.equal(await page.evaluate(() => window.zibzo.local), true);
  assert.deepEqual(problems, []);
});

test('draws a rectangle, ellipse, line, arrow and a pen stroke', async () => {
  await drag('r', [300, 520], [400, 600]);
  await drag('o', [450, 520], [540, 600]);
  await drag('l', [300, 650], [420, 700]);
  await drag('a', [450, 650], [560, 690]);
  await drag('p', [600, 520], [700, 640], 20);
  await page.keyboard.press('Escape');
  const types = (await objects()).map((o) => o.type).sort();
  assert.deepEqual(types, ['ellipse', 'line', 'line', 'path', 'rect']);
});

test('escreve um texto', async () => {
  await page.keyboard.press('t');
  await page.mouse.click(300, 450);
  await page.keyboard.type('Hello zibzo');
  await page.keyboard.press('Control+Enter');
  await settle();
  const t = (await objects()).find((o) => o.type === 'text');
  assert.equal(t?.text, 'Hello zibzo');
});

test('writes a LaTeX formula (MathJax)', async () => {
  await page.keyboard.press('m');
  await page.mouse.click(600, 450);
  await page.keyboard.type('\\frac{a}{b}');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => Object.values(window.zibzo.S.doc.objects).some((o) => o.type === 'tex'), null, { timeout: 15000 });
  const f = (await objects()).find((o) => o.type === 'tex');
  assert.equal(f.tex, '\\frac{a}{b}');
});

test('selects all, moves with the arrow key, undoes and redoes', async () => {
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.keyboard.press('Control+a');
  const n = await count();
  assert.equal(await page.evaluate(() => window.zibzo.S.sel.size), n);
  const rectX = async () => (await objects()).find((o) => o.type === 'rect').x;
  const x0 = await rectX();
  await page.keyboard.press('Shift+ArrowRight');
  await settle();
  assert.ok((await rectX()) > x0, 'andou para a direita');
  await page.keyboard.press('Control+z');
  await settle();
  assert.equal(await rectX(), x0, 'undo goes back to the place');
  await page.keyboard.press('Control+Shift+z');
  await settle();
  assert.ok((await rectX()) > x0, 'refazer anda de novo');
});

test('duplica, agrupa, apaga e desfaz', async () => {
  const n = await count();
  await page.keyboard.press('Control+d');
  await settle();
  assert.equal(await count(), 2 * n);
  await page.keyboard.press('Control+g');
  await settle();
  const groups = new Set((await objects()).map((o) => o.group).filter(Boolean));
  assert.ok(groups.size >= 1, 'agrupou');
  await page.keyboard.press('Delete');
  await settle();
  assert.equal(await count(), n);
  await page.keyboard.press('Control+z');
  await settle();
  assert.equal(await count(), 2 * n);
  await page.keyboard.press('Control+z'); // undoes the group
  await page.keyboard.press('Control+z'); // undoes the copy
  await settle();
  assert.equal(await count(), n);
});

test('abre e fecha a ajuda', async () => {
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  await page.waitForSelector('dialog[open]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 3000 }).catch(() => {});
  assert.equal(await page.locator('dialog[open]').count(), 0);
});

// each item of the Export menu downloads a file with the right extension and without errors
const EXPORTS = [
  ['zibzo file (to open again)', '.zibzo'],
  ['SVG (vector)', '.svg'],
  ['PDF (vector, same size)', '.pdf'],
  ['EPS (vector)', '.eps'],
  ['TikZ (to \\input in LaTeX)', '.tikz'],
  ['LaTeX (standalone file)', '.tex'],
  ['LaTeX + PSfrag (.tex + .eps, zip)', '.zip'],
  ['PNG', '.png'],
  ['PNG 3× resolution', '.png'],
  ['JPG', '.jpg'],
  ['JPG 3× resolution', '.jpg'],
  ['PNG 3×, transparent background', '.png'],
];
for (const [item, ext] of EXPORTS) {
  test(`Export → ${item}`, async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400); // a pause between one tap and the next, like a person
    await tap('Export');
    const download = page.waitForEvent('download', { timeout: 15000 });
    await tap(item);
    const dl = await download;
    const name = dl.suggestedFilename();
    assert.ok(name.endsWith(ext), `${name} deveria terminar em ${ext}`);
    const file = await dl.path();
    const { size } = await import('node:fs').then((fs) => fs.promises.stat(file));
    assert.ok(size > 200, `${name} is only ${size} bytes`);
  });
}

// ---- the parts moving out of app.js: each one opens or does something, without errors
const popupOpen = () => page.evaluate(() => !!window.zibzo.S.ui.popup);
const dialogOpen = () => page.locator('dialog[open]').count();
async function closeAll() {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  if (await dialogOpen()) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
}

test('Cloud: o menu da nuvem abre', async () => {
  await closeAll();
  await tap('Cloud');
  assert.ok((await popupOpen()) || (await dialogOpen()) > 0, 'abriu um menu ou a janela de ajustes');
  await closeAll();
});

test('Library: a biblioteca de desenhos abre', async () => {
  await tap('Library');
  await page.waitForSelector('dialog[open]', { timeout: 5000 });
  await closeAll();
  assert.equal(await dialogOpen(), 0);
});

test('start screen "An example": the library shows the examples, "Add and open" copies one in and opens it', async () => {
  const other = await page.context().newPage();
  other.on('pageerror', (e) => problems.push(`JavaScript error (examples tab): ${e.message}`));
  await other.goto(url + '?mode=local');
  await other.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
  await other.click('#homeExamples');
  await other.waitForSelector('#libExamplesBox[open] #libExamples .libcard', { timeout: 10000 });
  const titles = await other.$$eval('#libExamples .libcard .libinfo b', (bs) => bs.map((b) => b.textContent));
  assert.ok(titles.includes('Vases'), `examples shown: ${titles}`);
  const card = other.locator('#libExamples .libcard', { hasText: 'Vases' });
  await card.locator('button', { hasText: 'Add and open' }).click();
  await other.waitForURL(/[?&]room=vases/, { timeout: 10000 });
  await other.waitForFunction(() => window.zibzo && window.zibzo.S.online && Object.keys(window.zibzo.S.doc.objects).length > 0, null, { timeout: 15000 });
  // a second copy gets a name of its own, and the first one is not touched
  await other.goto(url + '?mode=local');
  await other.click('#homeExamples');
  await other.waitForSelector('#libExamples .libcard', { timeout: 10000 });
  await other.locator('#libExamples .libcard', { hasText: 'Vases' }).locator('button', { hasText: /^Add$/ }).click();
  await other.waitForFunction(() => /vases-2/.test(document.getElementById('libStatus').textContent), null, { timeout: 10000 });
  await other.close();
});

test('Open, Theme e Background abrem os menus deles', async () => {
  for (const b of ['Open', 'Theme', 'Background']) {
    await closeAll();
    await page.waitForTimeout(300);
    await tap(b, { lowest: true }); // "Background" is also a tab of the Styles panel: the button is the lower one
    assert.ok((await popupOpen()) || (await dialogOpen()) > 0, `${b} abriu algo`);
  }
  await closeAll();
});

test('right-click menu on the drawing', async () => {
  await closeAll();
  await page.mouse.click(640, 300, { button: 'right' });
  await settle();
  assert.ok(await popupOpen(), 'menu aberto');
  await closeAll();
});

test('lock and unlock the selection (Ctrl+Shift+L)', async () => {
  await page.keyboard.press('v');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+Shift+l');
  await settle();
  assert.ok((await objects()).every((o) => o.lock), 'tudo travado');
  await page.keyboard.press('Control+z');
  await settle();
  assert.ok((await objects()).every((o) => !o.lock), 'desfazer destrava');
});

test('padlock with nothing selected: waits for a tap on an object, does not touch the last selected one', async () => {
  await closeAll();
  await page.keyboard.press('Escape');
  await drag('r', [900, 520], [1000, 600]); // comes out selected
  const id = await page.evaluate(() => [...window.zibzo.S.sel][0]);
  const lockOf = () => page.evaluate((i) => !!window.zibzo.S.doc.objects[i].lock, id);
  await tap('Lock'); // with a selection: locks
  assert.ok(await lockOf(), 'locked by the button');
  await page.keyboard.press('Escape');
  await settle();
  await tap('Lock'); // without a selection: unlocks nothing, waits for the tap
  assert.ok(await lockOf(), 'the button alone did not unlock the last selected one');
  assert.ok(await page.evaluate(() => window.zibzo.S.ui.pickingLock), 'esperando o toque');
  // hovering: open padlock (will unlock) and the object outlined; outside it, nothing
  const hover = () => page.evaluate(() => ({ cur: getComputedStyle(document.getElementById('everything')).cursor, hi: [...document.querySelectorAll('#Overlay polygon')].filter((p) => p.getAttribute('stroke-dasharray') === '6 4' && p.getAttribute('visibility') === 'visible').map((p) => p.getAttribute('stroke')) }));
  await page.mouse.move(950, 560); await settle();
  let h = await hover();
  assert.deepEqual(h.hi, ['#e8590c'], 'orange outline on the locked one');
  const openCur = h.cur;
  assert.match(openCur, /^url\(/, 'drawn cursor (padlock), not the plain arrow');
  await page.mouse.move(700, 700); await settle();
  assert.deepEqual((await hover()).hi, [], 'no outline outside the object');
  await page.mouse.click(950, 560);
  await settle();
  assert.ok(!(await lockOf()), 'tapping the locked object unlocks it');
  await page.keyboard.press('Escape');
  await settle();
  await tap('Lock');
  await page.mouse.move(950, 560); await settle();
  h = await hover();
  assert.deepEqual(h.hi, ['var(--accent)'], 'contorno azul no livre');
  assert.match(h.cur, /^url\(/, 'cadeado fechado');
  assert.notEqual(h.cur, openCur, 'the closed padlock (lock) is a different cursor from the open one (unlock)');
  await page.mouse.click(950, 560);
  await settle();
  assert.ok(await lockOf(), 'tapping an unlocked object locks it');
  assert.deepEqual((await hover()).hi, [], 'the outline goes away after the tap');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+l'); // without a selection: unlocks everything
  await settle();
  assert.ok(!(await lockOf()), 'Ctrl+Shift+L without a selection unlocks everything');
  await page.keyboard.press('Delete');
  await settle();
});

test('copiar e colar (Ctrl+C, Ctrl+V)', async () => {
  await closeAll();
  await page.keyboard.press('v');
  await page.keyboard.press('Control+a');
  const n = await count();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.waitForFunction((want) => Object.keys(window.zibzo.S.doc.objects).length === want, 2 * n, { timeout: 3000 });
  await page.keyboard.press('Control+z');
  await page.waitForFunction((want) => Object.keys(window.zibzo.S.doc.objects).length === want, n, { timeout: 3000 });
});

test('trocar o tema da interface', async () => {
  await closeAll();
  const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  await tap('Theme');
  const names = () => page.evaluate(() => [...document.querySelectorAll('#everything text')].map((t) => t.textContent.trim()).filter((t) => /^[○●]\s/.test(t)));
  const items = await names();
  const mine = items.find((t) => t.startsWith('●')), other = items.find((t) => t.startsWith('○'));
  assert.ok(mine && other, 'o menu mostra o tema atual e outros');
  await tap(other);
  const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  assert.notEqual(after, before);
  await tap('Theme');
  await tap('○ ' + mine.slice(1).trim());
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), before);
});

test('panels: Info shows the position, Styles changes the selection color', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  await settle();
  const texts = () => page.evaluate(() => [...document.querySelectorAll('#everything text')].map((t) => t.textContent.trim()));
  assert.ok((await texts()).includes('Position and size'), 'Info mostra os campos');
  // the Stroke color button opens the color grid; the red one in it
  const sc = page.locator('#everything g').filter({ has: page.locator('title', { hasText: /^Stroke color: .*Tap to change it$/ }) }).last();
  const sb = await sc.boundingBox();
  await page.mouse.click(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await settle();
  const red = page.locator('[data-gridpop] rect[fill="#e03131"]').first();
  const b = await red.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
  const after = (await objects()).find((o) => o.id === r.id);
  assert.notDeepEqual([after.stroke, after.fill], [r.stroke, r.fill], 'a cor mudou');
  await page.keyboard.press('Control+z');
  await settle();
});

test('Color palette: "+" opens it, typed and dragged colors apply, a drag is one undo step', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  await settle();
  const rect = async () => (await objects()).find((o) => o.id === r.id);
  const colorsOf = (o) => [o.stroke, o.fill, o.fill2, o.hcol];
  const byTitle = (re) => page.locator('#everything g').filter({ has: page.locator('title', { hasText: re }) }).last(); // (the last: the panels around it contain the title too)
  const center = async (loc, fx = 0.5, fy = 0.5) => { const b = await loc.boundingBox(); return [b.x + b.width * fx, b.y + b.height * fy]; };
  await page.mouse.click(...await center(byTitle(/^Stroke color: .*Tap to change it$/))); // the Stroke color button opens the grid, with the "+"
  await settle();
  await page.mouse.click(...await center(byTitle(/^Pick another color$/)));
  await settle();
  const shown = () => page.evaluate(() => { const g = document.querySelector('[data-panel="color"]'); return !!g && g.style.display !== 'none'; });
  assert.ok(await shown(), 'the Color palette opens');
  // a typed hex code
  await page.mouse.click(...await center(byTitle(/^Hexadecimal code/)));
  await page.keyboard.press('Control+a');
  await page.keyboard.type('#123456');
  await page.keyboard.press('Enter');
  await settle();
  assert.ok(colorsOf(await rect()).includes('#123456'), 'the typed color is applied');
  // a drag on the square: the color changes, and one undo brings back the typed one
  const [x0, y0] = await center(byTitle(/^Saturation \(left/), 0.2, 0.2);
  const [x1, y1] = await center(byTitle(/^Saturation \(left/), 0.8, 0.3);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 6 });
  await page.mouse.up();
  await settle();
  assert.ok(!colorsOf(await rect()).includes('#123456'), 'the drag changed the color');
  await page.keyboard.press('Control+z');
  await settle();
  assert.ok(colorsOf(await rect()).includes('#123456'), 'one undo undoes the whole drag');
  assert.ok((await page.evaluate(() => JSON.parse(localStorage.getItem('zibzo.recentColors') || '[]'))).length > 0, 'recent colors remembered');
  // "Save to My colors", then the "Mine" set of the Styles grid shows it; "Drawing" shows the drawing's colors
  await tap('Save to My colors');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('zibzo.myColors'))), ['#123456']);
  const gridHas = (c) => page.locator(`[data-gridpop] rect[fill="${c}"][width="36"]`).count();
  await page.mouse.click(...await center(byTitle(/^Stroke color: .*Tap to change it$/))); // the grid again (the typed color closed it)
  await settle();
  await tap('Mine');
  assert.ok(await gridHas('#123456'), 'Mine shows the saved color');
  await tap('Drawing');
  assert.ok(await gridHas('#123456'), 'Drawing shows the colors of the drawing');
  await tap('Default');
  assert.equal(await gridHas('#123456'), 0, 'Default shows only the standard colors');
  await page.mouse.click(...await center(byTitle(/^Stroke color: .*Tap to change it$/))); // a tap outside closes the grid
  await settle();
  await tap('Remove from My colors');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('zibzo.myColors'))), []);
  await tap('Close');
  assert.ok(!(await shown()), 'Close hides the palette');
  await page.keyboard.press('Control+z');
  await settle();
});

test('Color palette keeps its color: several fill colors in a row stay on the fill, then stroke ones on the stroke', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate(async (id) => { window.zibzo.select([id]); (await import('./editor/commands.js')).setStyles([['fill', '#ffd43b'], ['stroke', '#1e1e1e']]); }, r.id);
  await settle();
  const rect = async () => (await objects()).find((o) => o.id === r.id);
  const byTitle = (re) => page.locator('#everything g').filter({ has: page.locator('title', { hasText: re }) }).last();
  const center = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const title = () => page.evaluate(() => document.querySelector('[data-panel="color"]')?.textContent || '');
  const typeHex = async (hex) => {
    await page.mouse.click(...await center(byTitle(/^Hexadecimal code/)));
    await page.keyboard.press('Control+a');
    await page.keyboard.type(hex);
    await page.keyboard.press('Enter');
    await settle();
  };
  const tapMini = async (hex) => { await page.mouse.click(...await center(page.locator('[data-panel="color"] g').filter({ has: page.locator('title', { hasText: new RegExp(`^${hex}$`) }) }).last())); await settle(); };
  const openFor = async (re) => {
    await page.mouse.click(...await center(byTitle(re)));
    await settle();
    await page.mouse.click(...await center(byTitle(/^Pick another color$/)));
    await settle();
  };
  // fill: typed colors and taps on the palette's own squares, several in a row
  await openFor(/^Fill color: .*Tap to change it$/);
  for (const c of ['#aa0000', '#00aa00', '#0000aa']) await typeHex(c);
  await tapMini('#aa0000');
  await tapMini('#00aa00');
  await page.evaluate((id) => { window.zibzo.select([]); window.zibzo.select([id]); }, r.id); // the Styles panel refreshes
  await settle();
  await tapMini('#0000aa');
  assert.match(await title(), /Fill color/, 'the palette still edits the fill');
  assert.equal((await rect()).fill, '#0000aa', 'the last fill color is applied');
  assert.equal((await rect()).stroke, '#1e1e1e', 'the stroke did not change');
  // stroke: the same, and the fill stays
  await openFor(/^Stroke color: .*Tap to change it$/);
  for (const c of ['#cc5500', '#5500cc']) await typeHex(c);
  await tapMini('#cc5500');
  assert.match(await title(), /Stroke color/, 'the palette now edits the stroke');
  assert.equal((await rect()).stroke, '#cc5500', 'the stroke color is applied');
  assert.equal((await rect()).fill, '#0000aa', 'the fill did not change');
  await tap('Close');
});

test('a filled shape without stroke can lose its background too (it becomes invisible, but stays)', async () => {
  await closeAll();
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate(async (id) => {
    window.zibzo.select([id]);
    const c = await import('./editor/commands.js');
    c.setStyle('fill', '#ffd43b');
    c.setStyle('stroke', 'none');
    c.setStyle('fill', 'none');
  }, r.id);
  await settle();
  const o = (await objects()).find((x) => x.id === r.id);
  assert.deepEqual([o.stroke, o.fill], ['none', 'none']);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await settle();
});

test('Copy style and Copy object create new buttons', async () => {
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  const labels = () => page.evaluate(() => [...document.querySelectorAll('#everything text')].map((t) => t.textContent.trim()));
  const nStyle = (await labels()).filter((t) => t === 'Style').length;
  await tap('Copy style');
  // the eyedropper: the next tap on a figure copies its style (here, on the rectangle's border)
  const edge = await page.evaluate(({ x, y, h }) => { const v = window.zibzo.S.view; return [x * v.k + v.x, (y + h / 2) * v.k + v.y]; }, (await objects()).find((o) => o.id === r.id));
  await page.mouse.click(edge[0], edge[1]);
  await page.waitForTimeout(300);
  assert.ok((await labels()).filter((t) => t === 'Style').length > nStyle, 'a Style button appeared');
  await closeAll();
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  const nObj = (await labels()).filter((t) => t === 'Object').length;
  await tap('Copy object');
  await page.waitForTimeout(300);
  assert.ok((await labels()).filter((t) => t === 'Object').length > nObj, 'an Object button appeared');
  // both went into the "My Stuff" palette
  const mine = await page.evaluate(() => window.zibzo.S.ui.strips.find((s) => s.id === 'mystuff')?.buttons.map((b) => b.name) || []);
  assert.ok(mine.some((n) => n.startsWith('style:')) && mine.some((n) => n.startsWith('obj:')), 'style and object buttons in My Stuff');
  await closeAll();
});

// ---- tools that moved out of app.js
test('Bézier curve, polygon and star', async () => {
  await closeAll();
  const before = await count();
  await page.keyboard.press('b');
  for (const [x, y] of [[460, 140], [540, 200], [620, 140]]) { await page.mouse.click(x, y); await page.waitForTimeout(80); }
  await page.keyboard.press('Enter');
  await settle();
  await drag('g', [660, 130], [720, 190]);
  await drag('s', [740, 130], [800, 190]);
  await page.keyboard.press('Escape');
  const added = (await objects()).slice(-3);
  assert.equal(await count(), before + 3);
  assert.ok(added.every((o) => o.type === 'bezier'), 'three curves');
  assert.ok(added.some((o) => o.sides >= 3 && !o.star) && added.some((o) => o.star > 0), 'a polygon and a star');
});

test('the eraser erases what it touches', async () => {
  await closeAll();
  await drag('l', [460, 250], [620, 250]);
  await page.keyboard.press('Escape');
  const n = await count();
  await drag('e', [540, 230], [540, 270], 10);
  await page.keyboard.press('v');
  assert.equal(await count(), n - 1);
});

test('connector: an arrow from one shape to another stays attached to both', async () => {
  await closeAll();
  await drag('r', [460, 300], [520, 350]);
  await drag('o', [660, 300], [720, 350]);
  await page.keyboard.press('Escape');
  await drag('a', [535, 325], [645, 325]);
  await page.keyboard.press('v'); // the magnets are dragged with the select arrow (the new arrow stays selected)
  // the new arrow stays selected and shows a magnet beyond each end: dragging the magnet onto the shape links the end
  for (const [m, to] of [['m1', [470, 342]], ['m2', [710, 342]]]) {
    const b = await page.locator(`#everything g[data-h="${m}"]`).boundingBox();
    assert.ok(b, `magnet ${m} on screen`);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(to[0], to[1], { steps: 8 });
    await page.mouse.up();
    await settle();
  }
  await page.keyboard.press('Escape');
  const line = (await objects()).filter((o) => o.type === 'line').pop();
  assert.ok(Array.isArray(line.c1) && Array.isArray(line.c2), 'presa nas duas pontas');
  // moving the ellipse pulls the end along
  const e = (await objects()).filter((o) => o.type === 'ellipse').pop();
  await page.keyboard.press('v');
  await page.evaluate((id) => window.zibzo.select([id]), e.id);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await settle();
  const line2 = (await objects()).find((o) => o.id === line.id);
  assert.ok(line2.y2 > line.y2, 'a ponta desceu com a elipse');
});

test('Snap gruda na grade e Guides liga o alinhamento', async () => {
  await closeAll();
  const snap0 = await page.evaluate(() => window.zibzo.S.snap);
  await tap('Snap', { lowest: true });
  await closeAll();
  const snap1 = await page.evaluate(() => window.zibzo.S.snap);
  assert.notEqual(snap1, snap0);
  if (snap1 !== 'off') {
    await drag('r', [463, 393], [531, 437]);
    await page.keyboard.press('Escape');
    const r = (await objects()).filter((o) => o.type === 'rect').pop();
    const step = snap1 === 'major' ? 80 : 8;
    assert.ok([r.x, r.y, r.w, r.h].every((v) => Math.abs(v / step - Math.round(v / step)) < 1e-6), `na grade de ${step}: ${[r.x, r.y, r.w, r.h]}`);
  }
  while ((await page.evaluate(() => window.zibzo.S.snap)) !== snap0) { await tap('Snap', { lowest: true }); await closeAll(); }
  const al0 = await page.evaluate(() => window.zibzo.S.align);
  await tap('Guides', { lowest: true });
  assert.notEqual(await page.evaluate(() => window.zibzo.S.align), al0);
  await tap('Guides', { lowest: true });
  assert.equal(await page.evaluate(() => window.zibzo.S.align), al0);
});

// Converting text and formula to shapes keeps the colors and opacities (bugs of 2026-11-29: the
// opacity of plain text, of the background and of the pattern were lost; the \color{red} piece was lost)
test('converting text and formula to shapes keeps colors and opacities', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const base = await page.evaluate(async () => {
    const z = window.zibzo, layer = z.S.doc.layers[z.S.doc.layers.length - 1].id;
    const { renderTex } = await import('/tex.js');
    const { mj } = await renderTex('x + {\\color{red} \\alpha}');
    z.exec([
      { k: 'add', o: { id: 'cvA', type: 'text', layer, x: 60, y: 120, size: 40, text: 'Ab', stroke: '#1864ab', fill: 'none', so: 0.5, z: 1e6 } },
      { k: 'add', o: { id: 'cvB', type: 'text', layer, x: 60, y: 200, size: 40, text: 'Cd', fill: '#ffd43b', hatch: 'diag1', hgap: 6, hcol: '#1864ab', stroke: '#000000', ow: 0.03, so: 0.6, fa: 0.7, pa: 0.4, z: 1e6 + 1 } },
      { k: 'add', o: { id: 'cvC', type: 'tex', layer, x: 60, y: 280, size: 30, tex: 'x + {\\color{red} \\alpha}', mj, stroke: '#000000', fill: 'none', z: 1e6 + 2 } },
    ]);
    return Object.keys(z.S.doc.objects).length;
  });
  const convert = async (id, label) => {
    await page.evaluate((id) => window.zibzo.select([id]), id);
    await settle();
    await tap(label);
    await page.waitForFunction((id) => window.zibzo.S.doc.objects[id]?.type === 'bezier', id, { timeout: 10000 });
  };
  await convert('cvA', 'One shape');
  await convert('cvB', 'Each letter');
  await convert('cvC', 'Each symbol');
  const objs = await objects();
  const a = objs.find((o) => o.id === 'cvA');
  assert.equal(a.fill, '#1864ab');
  assert.equal(a.fa, 0.5, 'the plain letter opacity goes to the fill');
  const b = objs.filter((o) => o.group && o.group === objs.find((x) => x.id === 'cvB').group);
  assert.equal(b.length, 2);
  for (const o of b) assert.deepEqual([o.so, o.fa, o.pa, o.hatch, o.hcol], [0.6, 0.7, 0.4, 'diag1', '#1864ab']);
  const c = objs.filter((o) => o.group && o.group === objs.find((x) => x.id === 'cvC').group);
  assert.ok(c.some((o) => o.fill === '#ff0000'), 'the \\color{red} piece is still there, in red');
  assert.ok(c.length >= 3);
  // undoes the three conversions and the test objects
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  await settle();
  assert.equal(await count(), base - 3);
});

test('text: center, wrap, and the side handle changes the wrap width (not the letter size)', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const n0 = await page.evaluate(() => {
    const z = window.zibzo, layer = z.S.doc.layers[z.S.doc.layers.length - 1].id;
    const x = (560 - z.S.view.x) / z.S.view.k, y = (300 - z.S.view.y) / z.S.view.k;
    z.exec([{ k: 'add', o: { id: 'wrapT', type: 'text', layer, x, y, size: 24, text: 'The quick brown fox jumps over the lazy dog', stroke: '#1e1e1e', fill: 'none', z: 2e6 } }]);
    z.select(['wrapT']);
    return Object.keys(z.S.doc.objects).length;
  });
  await settle();
  // the Info tiles are found by their tooltip (they show icons, not names)
  const tapTip = async (re) => {
    const g = page.locator('#everything g').filter({ has: page.locator('title', { hasText: re }) }).last();
    const b = await g.boundingBox({ timeout: 3000 });
    assert.ok(b, `tile ${re} is not on screen`);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await settle();
  };
  await tapTip(/^Center/);
  await tapTip(/^Wrap the lines/);
  let o = await page.evaluate(() => window.zibzo.S.doc.objects.wrapT);
  assert.equal(o.al, 'c');
  assert.ok(o.tw > 0, 'wrapping on: the text got a width');
  const h = await page.locator('[data-h="e"]').last().boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 - 200, h.y + h.height / 2, { steps: 8 });
  await page.mouse.up();
  await settle();
  const o2 = await page.evaluate(() => window.zibzo.S.doc.objects.wrapT);
  assert.ok(o2.tw < o.tw - 150, `narrower: ${o.tw} -> ${o2.tw}`);
  assert.equal(o2.size, 24, 'the letters keep their size');
  assert.equal(await page.locator('[data-id="wrapT"] tspan').count() > 1, true, 'the text wrapped into several lines');
  // undo: the width, the wrap and the alignment go back
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await settle();
  o = await page.evaluate(() => window.zibzo.S.doc.objects.wrapT);
  assert.equal(o.tw || 0, 0);
  assert.equal(o.al || 'l', 'l');
  await page.evaluate(() => window.zibzo.exec([{ k: 'del', id: 'wrapT' }]));
  assert.equal(await count(), n0 - 1);
});

test('text with a formula inside: $...$ is drawn by MathJax inside the sentence', async () => {
  await closeAll();
  const n0 = await count();
  await page.keyboard.press('t');
  await page.mouse.click(560, 420);
  await settle();
  await page.keyboard.type('The area is $\\pi r^2$ here');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => Object.values(window.zibzo.S.doc.objects).some((o) => o.type === 'text' && Array.isArray(o.tm) && o.tm.length), null, { timeout: 15000 });
  const o = await page.evaluate(() => Object.values(window.zibzo.S.doc.objects).find((x) => x.type === 'text' && Array.isArray(x.tm) && x.tm.length));
  assert.equal(o.text, 'The area is $\\pi r^2$ here');
  assert.equal(o.tm[0].s, '\\pi r^2');
  // the formula is drawn (a MathJax group with paths) and its code is not shown as letters
  assert.ok(await page.locator(`[data-id="${o.id}"] g path`).count() > 0);
  assert.equal(await page.locator(`[data-id="${o.id}"] tspan`).filter({ hasText: 'pi' }).count(), 0);
  await page.evaluate((id) => window.zibzo.exec([{ k: 'del', id }]), o.id);
  assert.equal(await count(), n0);
});

test('the exported SVG is a valid SVG with all the objects', async () => {
  const r = await page.evaluate(() => {
    const s = window.zibzo.toSVG();
    const d = new DOMParser().parseFromString(s, 'image/svg+xml');
    return { error: !!d.querySelector('parsererror'), root: d.documentElement.nodeName, levels: d.querySelectorAll('g[inkscape\\:groupmode], g[*|groupmode="layer"]').length };
  });
  assert.equal(r.error, false);
  assert.equal(r.root, 'svg');
});

test('the drawing is still there after reloading the page', async () => {
  const n = await count();
  await page.waitForTimeout(1500); // saving in the browser (IndexedDB) happens right after the change
  await open();
  await page.waitForFunction((want) => Object.keys(window.zibzo.S.doc.objects).length === want, n, { timeout: 10000 });
  assert.equal(await count(), n);
});

test('two tabs of the same drawing stay the same (serverless sync)', async () => {
  const other = await page.context().newPage();
  other.on('pageerror', (e) => problems.push(`JavaScript error (other tab): ${e.message}`));
  await other.goto(url + '?room=smoke&mode=local');
  await other.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  const n = await count();
  await other.waitForFunction((want) => Object.keys(window.zibzo.S.doc.objects).length === want, n, { timeout: 10000 });
  await page.bringToFront();
  await closeAll();
  await drag('r', [470, 420], [520, 470]);
  await page.keyboard.press('Escape');
  await other.waitForFunction((want) => Object.keys(window.zibzo.S.doc.objects).length === want, n + 1, { timeout: 10000 });
  await other.close();
});

test('nested groups: group a group, rotate, ungroup one level, copy, open the inner group', async () => {
  const tab = await page.context().newPage();
  tab.on('pageerror', (e) => problems.push(`JavaScript error (nested groups): ${e.message}`));
  tab.on('console', (m) => { if (m.type() === 'error') problems.push(`console (nested groups): ${m.text()}`); });
  const go = async (q) => {
    await tab.goto(url + q);
    await tab.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
    await tab.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
  };
  const objs = () => tab.evaluate(() => Object.fromEntries(Object.values(window.zibzo.S.doc.objects).map((o) => [o.id, o])));
  const sel = (ids) => tab.evaluate((ids) => { window.zibzo.select(ids); return [...window.zibzo.S.sel].sort(); }, ids);
  const key = async (k) => { await tab.keyboard.press(k); await tab.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))); };
  await go('?room=nested&mode=local');
  await tab.evaluate(() => {
    const L = window.zibzo.S.layer;
    window.zibzo.exec(['nA', 'nB', 'nC'].map((id, i) => ({ k: 'add', o: { id, type: 'rect', layer: L, x: 100 + i * 80, y: 100, w: 50, h: 40, z: i + 1, stroke: '#1e1e1e', fill: 'none', sw: 2, dash: 'solid', op: 1 } })));
  });
  await tab.keyboard.press('Escape');
  await tab.keyboard.press('v');
  // A+B → inner group; (A+B)+C → outer group
  await sel(['nA', 'nB']);
  await key('Control+g');
  let o = await objs();
  const inner = o.nA.group;
  assert.ok(inner && o.nB.group === inner && !o.nC.group, 'A and B grouped');
  assert.deepEqual(await sel(['nA', 'nC']), ['nA', 'nB', 'nC'], 'tapping A brings its group');
  await key('Control+g');
  o = await objs();
  const outer = o.nC.group;
  assert.equal(o.nA.group, `${outer}/${inner}`, 'A is in the inner group, inside the outer one');
  assert.equal(o.nB.group, `${outer}/${inner}`);
  assert.deepEqual(await sel(['nB']), ['nA', 'nB', 'nC'], 'in the drawing, the outer group is picked');
  // rotating the outer group turns both frames
  await tab.evaluate(async () => (await import('./editor/info-panel.js')).setGeo('rot', 30));
  o = await objs();
  assert.equal(o.nC.grot, 30);
  assert.equal(o.nA.grot, 30);
  assert.deepEqual(o.nA.grots, [30]);
  // ungroup: only the outer level goes; the inner group keeps its tilted frame
  await key('Control+Shift+g');
  o = await objs();
  assert.equal(o.nA.group, inner);
  assert.equal(o.nA.grot, 30);
  assert.equal(o.nC.group, '');
  assert.deepEqual(await sel(['nA']), ['nA', 'nB'], 'the inner group is still a group');
  // undo brings the outer group back
  await key('Escape');
  await key('Control+z');
  o = await objs();
  assert.equal(o.nA.group, `${outer}/${inner}`, 'undo restores the nesting');
  // double-click on a selected group of groups: one level deeper each time, down to the object
  await sel([]);
  // a point on A's outline (it is rotated and has no fill): the middle of its left side, on screen
  const [px, py] = await tab.evaluate(() => {
    const r = document.querySelector('[data-id="nA"] rect'), m = r.getScreenCTM();
    const pt = new DOMPoint(r.x.baseVal.value, r.y.baseVal.value + r.height.baseVal.value / 2).matrixTransform(m);
    return [pt.x, pt.y];
  });
  assert.ok(px > 0, 'found a point on A');
  const current = () => tab.evaluate(() => [...window.zibzo.S.sel].sort());
  const pause = () => tab.waitForTimeout(600); // so two double-clicks don't read as one
  await tab.mouse.click(px, py);
  assert.deepEqual(await current(), ['nA', 'nB', 'nC'], 'a click picks the outer group');
  await pause();
  await tab.mouse.dblclick(px, py);
  assert.deepEqual(await current(), ['nA', 'nB'], 'double-click: the inner group');
  await pause();
  await tab.mouse.dblclick(px, py);
  assert.deepEqual(await current(), ['nA'], 'double-click again: the object itself');
  await pause();
  await tab.mouse.click(px, py);
  assert.deepEqual(await current(), ['nA'], 'a click on it keeps it');
  await key('Escape');
  await sel([]);
  // copy and paste: the copy is a new nested group, with new ids at each level
  await sel(['nA']);
  await key('Control+c');
  await key('Control+v');
  o = await objs();
  const copies = Object.values(o).filter((x) => !['nA', 'nB', 'nC'].includes(x.id));
  assert.equal(copies.length, 3, 'three copies');
  const paths = copies.map((x) => x.group.split('/'));
  const outs = new Set(paths.map((p) => p[0]));
  assert.equal(outs.size, 1, 'one outer group for the copies');
  assert.ok(!outs.has(outer), 'the copy is a new outer group');
  assert.equal(paths.filter((p) => p.length === 2).length, 2, 'two copies in a new inner group');
  assert.ok(paths.every((p) => !p.includes(inner)), 'the inner group is new too');
  // the exported SVG nests the groups
  const svg = await tab.evaluate(() => window.zibzo.toSVG());
  assert.match(svg, new RegExp(`<g data-group="${outer}">\\s*<g data-group="${inner}">`));
  // the tab of the inner group: only A and B, picked one by one
  await go(`?room=nested&mode=local&focus=nA&g=${inner}`);
  const shown = await tab.evaluate(() => Object.keys(window.zibzo.S.doc.objects).filter((id) => document.querySelector(`[data-id="${id}"]`)?.style.display !== 'none').sort());
  assert.deepEqual(shown, ['nA', 'nB']);
  assert.deepEqual(await sel(['nA']), ['nA'], 'inside the inner group, members are picked alone');
  // the tab of the outer group: the inner group is picked as a whole
  await go(`?room=nested&mode=local&focus=nC&g=${outer}`);
  assert.deepEqual(await sel(['nA']), ['nA', 'nB'], 'inside the outer group, the inner group is one piece');
  // grouping inside the open group adds a level right below it
  await sel(['nA', 'nC']);
  await key('Control+g');
  o = await objs();
  const mid = o.nC.group.split('/')[1];
  assert.ok(mid && o.nC.group === `${outer}/${mid}`, 'C goes into a new group inside the outer one');
  assert.equal(o.nA.group, `${outer}/${mid}/${inner}`, 'A gets one more level in the middle');
  await key('Control+Shift+g');
  o = await objs();
  assert.equal(o.nA.group, `${outer}/${inner}`, 'ungrouping in the tab undoes only that level');
  await tab.close();
});

test('tilings: chooser, new tiling as a pattern, the tiling tab draws into the motif, exports', async () => {
  const tab = await page.context().newPage();
  tab.on('pageerror', (e) => problems.push(`JavaScript error (tilings): ${e.message}`));
  tab.on('console', (m) => { if (m.type() === 'error') problems.push(`console (tilings): ${m.text()}`); });
  const go = async (t, q) => {
    await t.goto(url + q);
    await t.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
    await t.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
  };
  await go(tab, '?room=tiles&mode=local');
  await tab.evaluate(() => {
    const L = window.zibzo.S.layer;
    window.zibzo.exec([{ k: 'add', o: { id: 'tR', type: 'rect', layer: L, x: 300, y: 300, w: 300, h: 200, z: 1, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, dash: 'solid', op: 1 } }]);
    window.zibzo.select(['tR']);
  });
  // Pattern > Type opens the patterns and tilings; Tilings > "+": the chooser shows the 17 groups; pick p4g
  await tab.evaluate(() => { for (const t of document.querySelectorAll('[data-panel] title')) if (/^Pattern: .*Tap to choose/.test(t.textContent)) { const b = t.parentNode.getBoundingClientRect(); window.__pt = [b.x + b.width / 2, b.y + b.height / 2]; } });
  await tab.mouse.click(...await tab.evaluate(() => window.__pt));
  const plus = tab.locator('[data-gridpop] title').filter({ hasText: /^New tiling/ });
  assert.ok(await plus.count() >= 1, 'the pattern popover has the New tiling tile');
  const box = await plus.first().locator('..').boundingBox();
  const popup = tab.context().waitForEvent('page');
  await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await tab.waitForSelector('#tileDialog[open] .card');
  assert.equal(await tab.locator('#tileDialog .card').count(), 17);
  await tab.locator('#tileDialog .card', { hasText: 'p4g' }).click();
  const tt = await popup; // the tiling's tab opens
  tt.on('pageerror', (e) => problems.push(`JavaScript error (tiling tab): ${e.message}`));
  const st = await tab.evaluate(() => { const o = window.zibzo.S.doc.objects.tR; return { hatch: o.hatch, htl: o.htl, def: window.zibzo.S.doc['t_' + o.htl] }; });
  assert.equal(st.hatch, 'tile');
  assert.equal(st.def.g, 'p4g');
  assert.match(tt.url(), new RegExp(`tile=${st.htl}`));
  await tt.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  // one tab per tiling: editing it again doesn't open a second tab; a second tab opened anyway becomes the drawing
  await tt.waitForFunction(async (id) => (await navigator.locks.query()).held.some((l) => l.name.endsWith(':' + id)), st.htl, { timeout: 5000 });
  const extra = [];
  const onPage = (x) => extra.push(x);
  tab.context().on('page', onPage);
  await tab.evaluate(async (id) => (await import('./editor/tiling.js')).openTileTab(id), st.htl);
  await tab.waitForTimeout(800);
  assert.equal(extra.length, 0, 'no second tab of the same tiling');
  const dup = await tab.context().newPage();
  await dup.goto(tt.url());
  await dup.waitForURL((u) => !u.searchParams.has('tile'), { timeout: 10000 });
  await dup.close();
  tab.context().off('page', onPage);
  // the starter motif (the bird: body, wing, eye) shows, with its copies all around
  await tt.waitForFunction(() => document.querySelectorAll('#TileView use').length > 20, null, { timeout: 5000 });
  // a rectangle drawn in the tiling's tab goes into the motif, and the shape in the drawing changes
  const before = await tab.evaluate(() => document.querySelector('[data-id="tR"] pattern')?.innerHTML.length || 0);
  // a style button holding the tiling (it carries a copy of the motif, which must follow the motif's changes)
  await tab.evaluate(async () => (await import('./editor/style-buttons.js')).copyStyleFrom(window.zibzo.S.doc.objects.tR));
  // an object button of the shape carries the tiling too (and follows the motif as well)
  await tab.evaluate(async () => (await import('./editor/object-buttons.js')).copyObjectFrom(['tR']));
  await tab.waitForFunction(() => (JSON.parse(localStorage.getItem('zibzo.objbtns')) || []).some((d) => d.tiles?.[0]?.motif?.length === 3), null, { timeout: 5000 });
  await tt.evaluate(() => { const T = window.zibzo.S; });
  await tt.keyboard.press('r');
  const c = await tt.evaluate(() => { const [ax, ay] = [0, 0]; const v = window.zibzo.S.view; return { x: v.x + 20 * v.k, y: v.y + 10 * v.k, k: v.k }; });
  await tt.mouse.move(c.x, c.y); await tt.mouse.down(); await tt.mouse.move(c.x + 20 * c.k, c.y + 12 * c.k, { steps: 4 }); await tt.mouse.up();
  await tab.waitForFunction((id) => Object.values(window.zibzo.S.doc.objects).filter((o) => o.tl === id).length === 4, st.htl, { timeout: 10000 });
  await tab.waitForFunction((n) => (document.querySelector('[data-id="tR"] pattern')?.innerHTML.length || 0) > n, before, { timeout: 5000 });
  await tab.waitForFunction(() => (JSON.parse(localStorage.getItem('zibzo.styles')) || []).some((d) => d.s?.tile?.motif?.length === 4), null, { timeout: 5000 });
  await tab.waitForFunction(() => (JSON.parse(localStorage.getItem('zibzo.objbtns')) || []).some((d) => d.tiles?.[0]?.motif?.length === 4), null, { timeout: 5000 });
  // the motif is not part of the drawing itself
  const svg = await tab.evaluate(() => window.zibzo.toSVG());
  assert.match(svg, /<pattern id="h-tR"/);
  assert.equal((svg.match(/<rect /g) || []).length >= 1, true);
  // light and shade: a gradient masked by the motif (SVG); PDF/EPS draw the cells one by one
  await tab.evaluate(() => window.zibzo.exec([{ k: 'set', id: 'tR', p: { hlum: 0.7 } }]));
  assert.match(await tab.evaluate(() => window.zibzo.toSVG()), /mask="url\(#m-tR\)"/);
  const pdf = await tab.evaluate(async () => { const E = await import('./export.js'); const out = E.toPDF(window.zibzo.S.doc); return typeof out === 'string' ? out.length : out.length || Object.keys(out).length; });
  assert.ok(pdf > 1000);
  // shape operations in the tiling's tab: the result stays in the motif (it vanished from the tab)
  const comb = await tt.evaluate(async (id) => {
    const z = window.zibzo, vis = () => Object.values(z.S.doc.objects).filter((o) => o.tl === id && !o.cmp);
    const two = vis().filter((o) => o.type === 'rect' || o.type === 'bezier').slice(0, 2), n = vis().length;
    z.select(two.map((o) => o.id));
    await (await import('./editor/commands.js')).combineSelection('subtract');
    return { before: n, after: vis().length, live: vis().filter((o) => o.live).length };
  }, st.htl);
  assert.deepEqual(comb, { before: comb.before, after: comb.before - 1, live: 1 });
  // copies land where they are pasted: in the tab into the motif, in the drawing out of it
  const pasted = await tt.evaluate(async (id) => {
    const z = window.zibzo, C = await import('./editor/commands.js'), was = new Set(Object.keys(z.S.doc.objects));
    C.addCopies([z.S.doc.objects.tR], 10, 10);
    return Object.values(z.S.doc.objects).filter((o) => !was.has(o.id)).map((o) => o.tl === id);
  }, st.htl);
  assert.deepEqual(pasted, [true]);
  const out = await tab.evaluate(async (id) => {
    const z = window.zibzo, C = await import('./editor/commands.js'), was = new Set(Object.keys(z.S.doc.objects));
    C.addCopies([Object.values(z.S.doc.objects).find((o) => o.tl === id && !o.cmp)], 10, 10);
    const r = Object.values(z.S.doc.objects).filter((o) => !was.has(o.id)).map((o) => o.tl || '');
    z.undo();
    return r;
  }, st.htl);
  assert.deepEqual(out, ['']);
  // a group of the motif opened alone: its tab shows it, and what is drawn there joins the motif
  const gid = await tt.evaluate(async (id) => {
    const z = window.zibzo, two = Object.values(z.S.doc.objects).filter((o) => o.tl === id && !o.cmp).slice(0, 2);
    z.select(two.map((o) => o.id));
    (await import('./editor/commands.js')).groupSelection();
    return { id: two[0].id, g: z.S.doc.objects[two[0].id].group };
  }, st.htl);
  const al = await tab.context().newPage();
  al.on('pageerror', (e) => problems.push(`JavaScript error (motif group alone): ${e.message}`));
  await go(al, `?room=tiles&focus=${gid.id}&g=${gid.g}&mode=local`);
  await al.waitForTimeout(300);
  assert.equal(await al.evaluate(async () => Object.values(window.zibzo.S.doc.objects).filter((await import('./editor/render.js')).inFocus).length), 2);
  assert.equal(await al.evaluate(async () => (await import('./editor/render.js')).newProps().tl), st.htl);
  await al.close();
  await tt.close();
  // many tilings: the Fill row keeps one line (the last used, "…" and "+"); "…" lists them all
  await tab.evaluate(async () => { const T = await import('./editor/tiling.js'); for (const g of ['p1', 'p2', 'pm', 'pg', 'cm', 'p4', 'p6']) T.newTiling(g); window.zibzo.select(['tR']); });
  await tab.waitForTimeout(300);
  await tab.mouse.click(...await tab.evaluate(() => { for (const t of document.querySelectorAll('[data-panel] title')) if (/^Pattern: .*Tap to choose/.test(t.textContent)) { const b = t.parentNode.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; } }));
  const row = await tab.evaluate(() => [...document.querySelectorAll('[data-gridpop] title')].filter((t) => /^(Tiling |All the tilings|New tiling)/.test(t.textContent)).map((t) => t.parentNode.querySelector('rect').getBoundingClientRect().top)); // (the button's square: a picture's copies may reach past it)
  assert.ok(row.length <= 7 && new Set(row.map(Math.round)).size === 1, 'one line');
  await tab.evaluate(() => { for (const t of document.querySelectorAll('[data-gridpop] title')) if (/^All the tilings/.test(t.textContent)) { const r = t.parentNode.getBoundingClientRect(); t.parentNode.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + 5, clientY: r.y + 5 })); t.parentNode.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.x + 5, clientY: r.y + 5 })); } });
  await tab.waitForSelector('#tileList[open] .card');
  assert.equal(await tab.locator('#tileList .card').count(), 8);
  await tab.locator('#tileList .card', { hasText: 'p6' }).locator('.pic').click();
  assert.equal(await tab.evaluate(() => window.zibzo.S.doc['t_' + window.zibzo.S.doc.objects.tR.htl].g), 'p6');
  // "Tiling to shapes" (Styles > Fill): the tiling becomes ordinary shapes, a group per copy of the motif,
  // all in one group with the shape; Undo brings the pattern back
  await tab.evaluate(() => window.zibzo.select(['tR']));
  await tab.waitForTimeout(300);
  const toShapes = tab.locator('[data-panel] text', { hasText: /^Tiling to shapes$/ });
  assert.equal(await toShapes.count(), 1, 'the Tiling to shapes button');
  const tb = await toShapes.boundingBox();
  await tab.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await tab.waitForFunction(() => window.zibzo.S.doc.objects.tR.hatch === 'solid', null, { timeout: 10000 });
  const ex = await tab.evaluate(() => {
    const z = window.zibzo, r = z.S.doc.objects.tR, made = Object.values(z.S.doc.objects).filter((o) => o.id !== 'tR' && o.group && r.group && o.group.startsWith(r.group + '/'));
    return { outer: r.group.split('/').length, copies: new Set(made.map((o) => o.group.split('/')[1])).size, n: made.length, motifLeft: made.filter((o) => o.tl).length, sel: z.S.sel.size };
  });
  assert.equal(ex.outer, 1);
  assert.ok(ex.copies >= 4 && ex.n >= ex.copies, JSON.stringify(ex));
  assert.equal(ex.motifLeft, 0);
  assert.equal(ex.sel, ex.n + 2); // (with the shape and its outline, on top of the copies)
  await tab.evaluate(() => window.zibzo.undo());
  assert.equal(await tab.evaluate(() => window.zibzo.S.doc.objects.tR.hatch), 'tile');
  // after reloading, the Fill row still shows the drawing's tilings (it was built before the drawing came)
  await tab.reload();
  await tab.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  await tab.waitForTimeout(300);
  // the Pattern button opens the patterns and tilings
  const openPat = async () => {
    await tab.mouse.click(...await tab.evaluate(() => { for (const t of document.querySelectorAll('[data-panel] title')) if (/^Pattern: .*Tap to choose/.test(t.textContent)) { const b = t.parentNode.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; } }));
    await tab.waitForTimeout(200);
  };
  await openPat();
  assert.ok(await tab.evaluate(() => [...document.querySelectorAll('[data-gridpop] title')].filter((t) => /^Tiling /.test(t.textContent)).length) >= 1, 'tilings in the pattern popover after reload');
  await tab.keyboard.press('Escape');
  // a tap on a tiling gives it to the selection and closes the popover; a double tap opens no tab
  const fillRow = () => tab.evaluate(() => [...document.querySelectorAll('[data-gridpop] title')].filter((t) => /^Tiling /.test(t.textContent)).map((t) => { const r = t.parentNode.getBoundingClientRect(); return { id: t.parentNode.querySelector('pattern')?.id.split('-')[2], x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  await tab.evaluate(async () => {
    const z = window.zibzo, T = await import('./editor/tiling.js');
    T.newTiling('p6');
    z.exec([{ k: 'add', o: { id: 'tS', type: 'rect', layer: z.S.layer, x: 700, y: 300, w: 200, h: 150, z: 3, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, dash: 'solid', op: 1 } }]);
    z.select(['tS']);
  });
  await tab.waitForTimeout(600);
  await openPat();
  const r0 = await fillRow();
  assert.ok(r0.length >= 2, JSON.stringify(r0));
  const last = r0[r0.length - 1], pages = tab.context().pages().length;
  await tab.mouse.dblclick(last.x, last.y);
  await tab.waitForTimeout(900);
  assert.equal(await tab.evaluate(() => window.zibzo.S.doc.objects.tS.htl), last.id, 'the tapped tiling went to the selected shape');
  await openPat();
  assert.deepEqual((await fillRow()).map((t) => t.id), r0.map((t) => t.id), 'the row keeps its order');
  await tab.keyboard.press('Escape');
  assert.equal(tab.context().pages().length, pages, 'a double tap opens no tab');
  // Tiling to shapes with a small tiling and a rotated motif shape with a thin line: every shape made is
  // one the drawing accepts (lines scaled under 0.1 px were refused and that part of the motif vanished)
  const small = await tab.evaluate(async () => {
    const z = window.zibzo, T = await import('./editor/tiling.js'), Sh = await import('./shared.js'), B = await import('./boolean.js');
    const id = T.newTiling('p3m1'), D = (await import('./wallpaper.js')).domain(z.S.doc['t_' + id]);
    const cx = (D[0][0] + D[1][0] + D[2][0]) / 3, cy = (D[0][1] + D[1][1] + D[2][1]) / 3;
    z.exec([{ k: 'add', o: { id: 'tm1', type: 'rect', layer: z.S.layer, z: 30, tl: id, x: cx - 300, y: cy - 20, w: 600, h: 40, rot: 37, stroke: '#1e1e1e', sw: 1.1, dash: 'solid', op: 1, fill: '#e03131', hgap: 10 } },
      { k: 'add', o: { id: 'tSm', type: 'rect', layer: z.S.layer, x: 100, y: 600, w: 300, h: 200, z: 31, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, dash: 'solid', op: 1, hatch: 'tile', htl: id, hts: 0.075 } }]);
    const r = T.explodeOps(z.S.doc.objects.tSm, await B.loadPaper());
    const adds = r.ops.filter((op) => op.k === 'add').map((op) => op.o);
    return { refused: adds.filter((o) => !Sh.cleanObject(o)).length, red: adds.filter((o) => o.fill === '#e03131').length, rotated: adds.filter((o) => o.fill === '#e03131' && o.rot).length };
  });
  assert.equal(small.refused, 0, JSON.stringify(small));
  assert.ok(small.red > 0, JSON.stringify(small));
  assert.equal(small.rotated, 0, 'the pieces carry their rotation in their points');
  // changing the tiling size (or light/shade) keeps the background and its gradient
  const kept = await tab.evaluate(async () => {
    const z = window.zibzo, C = await import('./editor/commands.js');
    z.exec([{ k: 'set', id: 'tSm', p: { fill: '#ffd43b', fill2: '#1971c2', grad: 'linear' } }]);
    z.select(['tSm']);
    C.setStyle('hts', 0.2); C.setStyle('hlum', 0.3);
    const o = z.S.doc.objects.tSm;
    return { fill: o.fill, fill2: o.fill2, grad: o.grad, hts: o.hts, hcol: o.hcol || '' };
  });
  assert.deepEqual(kept, { fill: '#ffd43b', fill2: '#1971c2', grad: 'linear', hts: 0.2, hcol: '' });
  // Pattern to shapes: every dot of the pattern becomes its own shape (a circle when the edge doesn't cut
  // it), each one a shape the drawing accepts, all in the shape's group; the shape keeps its background;
  // the light and shade goes on as each dot's own gradient
  const pat = await tab.evaluate(async () => {
    const z = window.zibzo, PS = await import('./editor/pattern-shapes.js'), Sh = await import('./shared.js'), B = await import('./boolean.js');
    z.exec([{ k: 'add', o: { id: 'pS', type: 'ellipse', layer: z.S.layer, x: 900, y: 600, w: 300, h: 200, z: 40, rot: 20, stroke: '#1e1e1e', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, hatch: 'dots', hcol: '#c92a2a', hgap: 20, hlum: 0.8, hlk: 'linear' } }]);
    const r = PS.patternOps(z.S.doc.objects.pS, await B.loadPaper());
    const adds = r.ops.filter((op) => op.k === 'add').map((op) => op.o), dots = adds.filter((q) => q.stroke === 'none');
    const ok = z.exec(r.ops), o = z.S.doc.objects.pS;
    return { ok, circles: dots.filter((q) => q.type === 'ellipse').length > 80, refused: adds.filter((q) => !Sh.cleanObject(q)).length, graded: dots.every((q) => q.grad === 'linear'), fill: o.fill, hatch: o.hatch, together: new Set(adds.map((q) => q.group)).size === 1 && adds[0].group === o.group };
  });
  assert.deepEqual(pat, { ok: true, circles: true, refused: 0, graded: true, fill: '#ffd43b', hatch: 'solid', together: true });
  // a filled piece with an outline (a tiling's motif shape): the light and shade reaches its outline too
  const edged = await tab.evaluate(async () => {
    const PS = await import('./editor/pattern-shapes.js');
    const lum = PS.lumOf({ id: 'x', type: 'rect', x: 0, y: 0, w: 1000, h: 100, hatch: 'tile', hlum: 1, hlk: 'linear', hlang: 0 });
    const piece = { id: 'y', type: 'ellipse', x: 880, y: 40, w: 20, h: 20, fill: '#e03131', stroke: '#1971c2', sw: 4 };
    PS.shadePiece(piece, lum);
    return { grad: piece.grad, stroke: piece.stroke };
  });
  assert.equal(edged.grad, 'linear');
  assert.notEqual(edged.stroke, '#1971c2', 'the outline darkens with the light and shade');
  // a hatching with light and shade is drawn once, in its tinted colors (an overlay left a ring of the plain
  // color around each dot, where the soft edges were counted twice)
  const ring = await tab.evaluate(async () => {
    const Sh = await import('./shared.js');
    const s = Sh.spec({ id: 'r', type: 'rect', x: 0, y: 0, w: 200, h: 100, stroke: '#1e1e1e', sw: 2, fill: '#ffffff', hatch: 'dots', hcol: '#c92a2a', hgap: 20, hlum: 1, hlk: 'linear' });
    const drawn = s.els.filter((e) => !e.defs), grad = s.els.find((e) => e.a.id === 'hl-r');
    return { plain: drawn.filter((e) => e.a.fill === 'url(#h-r)').length, tinted: drawn.filter((e) => e.lum).length, stops: grad.tree.map((t) => t[1]['stop-color']) };
  });
  assert.deepEqual(ring, { plain: 0, tinted: 1, stops: ['#ffffff', '#c92a2a', '#000000'] });
  await tab.close();
});

// ---- interface bugs found on 2026-12-02 (thread "Procurar bugs na interface")
test('a gradient on a shape without background is one undo step', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate(async (id) => {
    window.zibzo.select([id]);
    const c = await import('./editor/commands.js');
    c.setStyle('fill', 'none');
  }, r.id);
  await settle();
  const before = (await objects()).find((o) => o.id === r.id);
  const ft = page.locator('#everything g').filter({ has: page.locator('title', { hasText: /^Solid color\. Tap/ }) }).last();
  const fb = await ft.boundingBox();
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2); // the fill type opens its popover
  await settle();
  const g = page.locator('[data-gridpop] g').filter({ has: page.locator('title', { hasText: /^Linear gradient$/ }) }).last();
  const b = await g.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
  const mid = (await objects()).find((o) => o.id === r.id);
  assert.equal(mid.grad, 'linear');
  assert.notEqual(mid.fill, 'none', 'the gradient got a start color');
  await page.keyboard.press('Control+z');
  await settle();
  const after = (await objects()).find((o) => o.id === r.id);
  assert.equal(after.fill, before.fill, 'one undo takes the start color away too');
  assert.equal(after.grad || 'none', 'none');
});

test('Reverse colors in Fill swaps the gradient ends in one undo step', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = { id: 'revG' };
  await page.evaluate(async (id) => {
    const z = window.zibzo, layer = z.S.doc.layers[z.S.doc.layers.length - 1].id;
    window.zibzo.exec([{ k: 'add', o: { id, type: 'rect', layer, x: 300, y: 300, w: 120, h: 80, stroke: '#000000', sw: 2, fill: '#ffd43b', fill2: '#1971c2', grad: 'radial', z: 2e6 } }]);
    window.zibzo.select([]);
    window.zibzo.select([id]);
  }, r.id);
  await settle();
  const t = page.locator('#everything g').filter({ has: page.locator('title', { hasText: /^Reverse the gradient/ }) }).last();
  const b = await t.boundingBox();
  assert.ok(b, 'the Reverse colors button is in Fill');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
  const mid = (await objects()).find((o) => o.id === r.id);
  assert.deepEqual([mid.fill, mid.fill2, mid.grad], ['#1971c2', '#ffd43b', 'radial']);
  await page.keyboard.press('Control+z');
  await settle();
  const back = (await objects()).find((o) => o.id === r.id);
  assert.deepEqual([back.fill, back.fill2], ['#ffd43b', '#1971c2'], 'one undo brings the colors back');
});

test('a selected one-line text moves when dragged by its middle (the handles do not cover it)', async () => {
  await closeAll();
  await page.keyboard.press('t');
  await page.mouse.click(700, 150);
  await page.keyboard.type('Drag me');
  await page.keyboard.press('Control+Enter');
  await settle();
  await page.keyboard.press('v');
  const t = (await objects()).find((o) => o.type === 'text' && o.text === 'Drag me');
  await page.evaluate((id) => window.zibzo.select([id]), t.id);
  await settle();
  const box = await page.evaluate((id) => { const b = document.querySelector(`#Layers [data-id="${id}"]`).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, t.id);
  await page.mouse.move(box[0], box[1]);
  await page.mouse.down();
  await page.mouse.move(box[0] + 60, box[1] + 40, { steps: 6 });
  await page.mouse.up();
  await settle();
  const moved = (await objects()).find((o) => o.id === t.id);
  assert.equal(moved.size, t.size, 'the letters keep their size');
  assert.ok(moved.x > t.x + 30 && moved.y > t.y + 20, 'the text moved');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await settle();
});

test('palettes pushed in by a smaller window go back to their place when it grows again', async () => {
  await closeAll();
  const where = () => page.evaluate(async () => {
    const { S, panels } = await import('./editor/state.js');
    return { view: S.ui.strips.find((s) => s.id === 'view').x, style: panels.style.x };
  });
  const big = await where();
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(300);
  const small = await page.evaluate(async () => {
    const { S } = await import('./editor/state.js');
    const s = S.ui.strips.find((x) => x.id === 'view');
    return s.x + s.fullSize()[0];
  });
  assert.ok(small <= 900, 'the Config palette fits whole in the small window');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  assert.deepEqual(await where(), big);
});

test('a panel taller than the window scrolls (wheel, or dragging its background) and stays above the zoom', async () => {
  await closeAll();
  await page.setViewportSize({ width: 1280, height: 440 });
  await page.waitForTimeout(300);
  await page.keyboard.press('v');
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate(async (id) => {
    window.zibzo.select([id]);
    const c = await import('./editor/commands.js');
    c.setStyle('hatch', 'cross'); // the pattern rows make Styles taller than 800 px
  }, r.id);
  await settle();
  const st = () => page.evaluate(async () => {
    const { panels } = await import('./editor/state.js');
    const p = panels.style, b = p.bg.getBoundingClientRect();
    return { h: p.height, v: p.viewH, s: p.scroll, bottom: b.bottom, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  const a = await st();
  assert.ok(a.h > a.v, 'the body is taller than what shows');
  assert.ok(a.bottom <= 440 - 45, 'the panel ends above the zoom chip');
  await page.mouse.move(a.x, a.y);
  await page.mouse.wheel(0, 2000);
  await settle();
  const b = await st();
  assert.equal(b.s, b.h - b.v, 'scrolled to the end');
  // its last section (Opacity) is now on screen and answers the tap
  const op = page.locator('#everything g').filter({ has: page.locator('title', { hasText: /^Light and shade from a center/ }) }).last();
  const ob = await op.boundingBox();
  assert.ok(ob && ob.y + ob.height < b.bottom, 'the last buttons show');
  await page.mouse.wheel(0, -2000);
  await settle();
  assert.equal((await st()).s, 0);
  await page.keyboard.press('Control+z');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  await settle();
});

test('dragging the Styles corner zooms the panel and its buttons; the zoom is remembered', async () => {
  await closeAll();
  await settle();
  const st = () => page.evaluate(async () => {
    const { panels } = await import('./editor/state.js');
    const p = panels.style;
    return { z: p.z, w: p.width, right: p.x + p.width, saved: JSON.parse(localStorage.getItem('zibzo.pal.style') || '{}').z };
  });
  const a = await st();
  const gb = await page.locator('[data-panel=style] [data-grip=right] rect').boundingBox();
  const gx = gb.x + gb.width / 2, gy = gb.y + gb.height / 2;
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(gx + i, gy + i * 14);
  await page.mouse.up();
  await settle();
  const b = await st();
  assert.ok(b.z > a.z + 0.2, `zoomed in (${a.z} -> ${b.z})`);
  assert.ok(Math.abs(b.w - 212 * b.z) < 2, 'the width follows the zoom');
  assert.ok(b.right <= 1280 + 1, 'a panel that grew past the window comes back in');
  assert.equal(b.saved, b.z, 'saved');
  // the popovers take the same zoom
  await page.locator('[data-panel=style] title', { hasText: /^Stroke color: .*Tap to change it$/ }).first().locator('..').click();
  await settle();
  const pop = await page.locator('[data-gridpop]').boundingBox();
  assert.ok(pop.width > 212 * b.z - 4, 'the popover is zoomed too');
  // a slider in a zoomed popover: the thumb lands where the pointer is (tap at 3/4 of the stroke opacity track)
  await page.evaluate(async () => (await import('./editor/palettes.js')).closePopup());
  await page.locator('[data-panel=style] title', { hasText: /^Stroke opacity: / }).first().locator('..').click();
  await settle();
  const track = await page.locator('[data-gridpop] rect[fill="var(--track)"]').first().boundingBox();
  await page.mouse.click(track.x + track.width * 0.75, track.y + track.height / 2);
  await settle();
  const so = await page.evaluate(() => window.zibzo.S.style.so);
  assert.ok(Math.abs(so - 0.75) <= 0.05, `the slider follows the pointer in a zoomed popover (so = ${so})`);
  await page.keyboard.press('Control+z');
  await page.evaluate(async () => {
    const { panels } = await import('./editor/state.js');
    (await import('./editor/palettes.js')).closePopup();
    panels.style.setZoom(1);
    panels.style.persist();
  });
  await settle();
});

test('holding a tiling in the Pattern popover opens its menu and the popover stays open under it', async () => {
  await closeAll();
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate(async (id) => {
    const T = await import('./editor/tiling.js');
    window.zibzo.select([id]);
    T.applyTiling(T.newTiling('p4m'));
  }, r.id);
  await settle();
  await page.locator('[data-panel=style] title', { hasText: /^Pattern: .*Tap to choose/ }).first().locator('..').click();
  await settle();
  const tile = page.locator('[data-gridpop] title', { hasText: /^Tiling p4m/ }).first().locator('..');
  const b = await tile.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await settle();
  assert.equal(await page.locator('[data-gridpop]').count(), 1, 'the popover is still open');
  const item = page.locator('text', { hasText: 'Use it as the pattern' });
  assert.equal(await item.count(), 1, 'the menu is open');
  // a tap on the popover (not on the menu) closes only the menu
  const pb = await page.locator('[data-gridpop]').boundingBox();
  await page.mouse.click(pb.x + 20, pb.y + 12);
  await settle();
  assert.equal(await item.count(), 0, 'the menu closed');
  assert.equal(await page.locator('[data-gridpop]').count(), 1, 'the popover stays');
  await page.evaluate(async () => (await import('./editor/palettes.js')).closePopup());
  await page.keyboard.press('Control+z');
  await settle();
});

test('a style button changes only the items chosen in its sections (stroke color and thickness, not the fill)', async () => {
  await closeAll();
  const res = await page.evaluate(async () => {
    const Z = window.zibzo, L = Z.S.doc.layers[0].id, O = await import('./editor/ops.js'), SB = await import('./editor/style-buttons.js');
    O.exec([{ k: 'add', o: { id: 'sbA', type: 'rect', layer: L, x: 40, y: 500, w: 60, h: 40, stroke: '#c92a2a', sw: 8, so: 0.5, fill: '#ffe066', fa: 0.8, hatch: 'solid', z: 900 } },
      { k: 'add', o: { id: 'sbB', type: 'ellipse', layer: L, x: 140, y: 500, w: 60, h: 40, stroke: '#1e1e1e', sw: 2, fill: '#d0ebff', hatch: 'solid', z: 901 } }]);
    SB.copyStyleFrom(Z.S.doc.objects.sbA);
    const name = [...SB.styleDefs.keys()].pop();
    SB.styleDefs.get(name).a = ['stroke', 'sw'];
    return name;
  });
  await page.evaluate(() => window.zibzo.select(['sbB']));
  await page.mouse.click(...await page.evaluate(async (n) => { const r = (await import('./editor/state.js')).buttons[n].g.getBoundingClientRect(); return [r.x + 25, r.y + 25]; }, res));
  await settle();
  const o = (await objects()).find((x) => x.id === 'sbB');
  assert.equal(o.stroke, '#c92a2a');
  assert.equal(o.sw, 8);
  assert.equal(o.fill, '#d0ebff', 'the fill is left alone');
  assert.ok(o.so === undefined || o.so === 1, 'the stroke opacity is left alone');
  await page.keyboard.press('Control+z');
  await settle();
});

test('a tiling button in My Stuff refers to the same tiling: tap gives it to the selection, drag gives it to a figure', async () => {
  await closeAll();
  const tid = await page.evaluate(async () => {
    const T = await import('./editor/tiling.js'), B = await import('./editor/tile-buttons.js');
    window.zibzo.select([]);
    const id = T.newTiling('p4');
    B.makeTileButton(id);
    B.makeTileButton(id); // a second time: still one button
    return id;
  });
  await settle();
  const info = () => page.evaluate((id) => ({
    strip: window.zibzo.S.ui.strips.find((s) => s.buttons.some((b) => b.name === 'tile:' + id))?.id,
    count: window.zibzo.S.ui.strips.flatMap((s) => s.buttons).filter((b) => b.name === 'tile:' + id).length,
    tilings: Object.keys(window.zibzo.S.doc).filter((k) => /^t_/.test(k) && window.zibzo.S.doc[k]).length,
  }), tid);
  const before = await info();
  assert.equal(before.strip, 'mystuff');
  assert.equal(before.count, 1);
  const center = () => page.evaluate(async (id) => { const r = (await import('./editor/state.js')).buttons['tile:' + id].g.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, tid);
  // tap with an ellipse selected
  const el = (await objects()).find((o) => o.type === 'ellipse');
  await page.evaluate((id) => window.zibzo.select([id]), el.id);
  await page.mouse.click(...await center());
  await settle();
  assert.equal((await objects()).find((o) => o.id === el.id).htl, tid, 'the selected ellipse got the tiling');
  // drag onto the rectangle (not selected)
  await page.evaluate(() => window.zibzo.select([]));
  const r = (await objects()).find((o) => o.type === 'rect' && o.htl !== tid);
  const to = await page.evaluate(({ x, y, w, h }) => { const v = window.zibzo.S.view; return [(x + w / 2) * v.k + v.x, (y + 2) * v.k + v.y]; }, r);
  const from = await center();
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 12 });
  await page.mouse.up();
  await settle();
  assert.equal((await objects()).find((o) => o.id === r.id).htl, tid, 'the rectangle got the tiling');
  assert.equal((await info()).tilings, before.tilings, 'no tiling was duplicated');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await settle();
});

test('a section dragged out of a zoomed Styles palette keeps its zoom in the new palette', async () => {
  await closeAll();
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate(async (id) => {
    window.zibzo.select([id]);
    const { panels } = await import('./editor/state.js');
    panels.style.setZoom(1.4);
    panels.style.persist();
  }, r.id);
  await settle();
  const t = await page.locator('[data-panel=style] .fold title', { hasText: /^Pattern: tap to/ }).first().locator('..').boundingBox();
  await page.mouse.move(t.x + 40, t.y + t.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(t.x + 40 - i * 40, t.y + t.height / 2 + i * 20);
  await page.mouse.up();
  await settle();
  const z = await page.evaluate(async () => {
    const { panels } = await import('./editor/state.js');
    return Object.keys(panels).filter((k) => k.startsWith('style')).map((k) => panels[k].z);
  });
  assert.equal(z.length, 2, 'a new Styles palette');
  assert.deepEqual(z, [1.4, 1.4], 'both palettes keep the zoom');
  await page.evaluate(async () => {
    (await import('./editor/styles-panel.js')).resetStyleGroups();
    const { panels } = await import('./editor/state.js');
    panels.style.setZoom(1);
    panels.style.persist();
  });
  await settle();
});

test('Modify buttons are greyed out when they have nothing to act on', async () => {
  await closeAll();
  await page.evaluate(() => window.zibzo.select([]));
  await page.waitForTimeout(100);
  const off = () => page.evaluate(() => [...document.querySelectorAll('[data-off] > title')].map((t) => t.textContent.split(' (')[0]));
  const a = await off();
  for (const name of ['Delete selection', 'Group selection', 'Flip horizontally', 'Bring to front']) assert.ok(a.includes(name), `${name} greyed with nothing selected`);
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  await page.waitForTimeout(100);
  const b = await off();
  for (const name of ['Delete selection', 'Flip horizontally', 'Bring to front']) assert.ok(!b.includes(name), `${name} active with a selection`);
  assert.ok(b.includes('Group selection'), 'Group needs two objects');
  await page.evaluate(() => window.zibzo.select([]));
});

test('where tabs cannot sync (http outside localhost), a tiling opens in the same tab', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined }); });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`JavaScript error (no locks): ${e.message}`));
  const pages = [];
  ctx.on('page', (x) => pages.push(x));
  await p.goto(url + '?room=solo&mode=local');
  await p.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  const id = await p.evaluate(async () => (await import('./editor/tiling.js')).newTiling('p1'));
  // (opening it navigates this page: the evaluation may lose its page before it returns)
  await p.evaluate(async (t) => (await import('./editor/tiling.js')).openTileTab(t), id).catch((e) => { if (!/context was destroyed|navigation/i.test(e.message)) throw e; });
  await p.waitForURL(new RegExp(`tile=${id}`), { timeout: 10000 });
  await p.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  assert.equal(pages.length, 0, 'no second tab');
  // the tiling made in the first view is here (same tab, same copy of the drawing)
  assert.ok(await p.evaluate((t) => !!window.zibzo.S.doc['t_' + t], id));
  await ctx.close();
});

test('a drawing opened from the cloud keeps its identifiers, so its tiling buttons still point at its tilings', async () => {
  const p = await page.context().newPage();
  await p.goto(url + '?room=keepids&mode=local');
  await p.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  const res = await p.evaluate(async () => {
    const F = await import('./editor/files.js'), S = window.zibzo.S;
    const doc = {
      v: 1, layers: [{ id: 'base', name: 'Level', visible: true, locked: false }], t_tk1: { g: 'p4', a: 400, r: 1, ang: 90 },
      objects: {
        a1: { id: 'a1', type: 'rect', layer: 'base', x: 0, y: 0, w: 100, h: 80, stroke: '#000000', sw: 2, fill: '#ffffff', hatch: 'tile', htl: 'tk1', z: 3 },
        m1: { id: 'm1', type: 'ellipse', layer: 'base', tl: 'tk1', x: 10, y: 10, w: 20, h: 20, stroke: '#000000', sw: 1, fill: '#ff0000', z: 4 },
      },
    };
    const text = JSON.stringify({ format: 'zibzo-drawing', version: 1, doc });
    F.importDrawing(text, { keep: true }); // as GitHub / Dropbox open it, into the empty room
    const kept = { ids: Object.keys(S.doc.objects).sort(), tiling: !!S.doc.t_tk1, htl: S.doc.objects.a1?.htl, z: S.doc.objects.a1?.z };
    F.importDrawing(text); // the same file added again: a copy, with a tiling of its own (the motif isn't doubled)
    const tilings = Object.keys(S.doc).filter((k) => /^t_/.test(k) && S.doc[k]).length;
    return { kept, tilings, n: Object.keys(S.doc.objects).length, motif: Object.values(S.doc.objects).filter((o) => o.tl === 'tk1').length };
  });
  await p.close();
  assert.deepEqual(res.kept, { ids: ['a1', 'm1'], tiling: true, htl: 'tk1', z: 3 });
  assert.equal(res.tilings, 2);
  assert.equal(res.n, 4);
  assert.equal(res.motif, 1);
});

test('the step arrows on the Width and Opacity buttons of the Styles panel change the value right there', async () => {
  await closeAll();
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  await settle();
  const btn = (re) => page.locator('[data-panel=style] title', { hasText: re }).first().locator('..');
  const arrow = (re, dir) => btn(re).locator('title', { hasText: dir }).first().locator('..');
  const sw0 = await page.evaluate(() => window.zibzo.S.style.sw);
  await arrow(/^Stroke thickness: /, 'Up one step').click();
  await settle();
  assert.equal(await page.evaluate(() => window.zibzo.S.style.sw), sw0 + 0.5, 'one step up = +0.5 px');
  assert.equal(await page.locator('[data-gridpop]').count(), 0, 'no popover opens');
  assert.ok(await page.locator('[data-panel=style] text', { hasText: `${sw0 + 0.5} px` }).count() >= 1, 'the button shows the new width');
  await arrow(/^Stroke opacity: /, 'Down one step').click();
  await settle();
  await arrow(/^Stroke opacity: /, 'Down one step').click();
  await settle();
  assert.equal(await page.evaluate(() => window.zibzo.S.style.so), 0.98, 'two steps down = 98%');
  assert.equal((await objects()).find((o) => o.id === r.id).so, 0.98, 'the shape follows');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await settle();
});

test('a step arrow held down repeats faster and faster, and the whole press is one undo step', async () => {
  await closeAll();
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  await settle();
  const so0 = (await objects()).find((o) => o.id === r.id).so ?? 1;
  const b = await page.locator('[data-panel=style] title', { hasText: /^Stroke opacity: / }).first().locator('..').locator('title', { hasText: 'Down one step' }).first().locator('..').boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.mouse.up();
  await settle();
  const so = await page.evaluate(() => window.zibzo.S.style.so);
  assert.ok(so <= so0 - 0.1, `held 1.5 s: more than 10 steps (${so0} -> ${so})`);
  assert.equal((await objects()).find((o) => o.id === r.id).so, so, 'the shape follows');
  assert.ok(await page.locator('[data-panel=style] text', { hasText: `${Math.round(so * 100)}%` }).count() >= 1, 'the button shows the new value');
  await page.keyboard.press('Control+z');
  await settle();
  assert.equal((await objects()).find((o) => o.id === r.id).so ?? 1, so0, 'one undo brings it back');
});

test('stretching a shape scales its pattern along; with the pattern padlock closed it keeps its size', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const id = 'patS';
  await page.evaluate((id) => {
    const z = window.zibzo, layer = z.S.doc.layers[z.S.doc.layers.length - 1].id;
    z.exec([{ k: 'add', o: { id, type: 'rect', layer, x: -200, y: -250, w: 120, h: 80, stroke: '#000000', sw: 2, fill: 'none', hatch: 'diag1', hgap: 10, hw: 2, hcol: '#1971c2', hox: 4, hoy: 6, z: 2e6 } }]);
    z.select([]);
    z.select([id]);
  }, id);
  await settle();
  const pull = async (dx, dy) => {
    const k = await page.evaluate(() => window.zibzo.S.view.k);
    const h = await page.locator('#everything g[data-h="se"]').last().boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx * k, h.y + h.height / 2 + dy * k, { steps: 8 });
    await page.mouse.up();
    await settle();
  };
  const get = () => page.evaluate((id) => window.zibzo.S.doc.objects[id], id);
  await pull(120, 80);
  let o = await get();
  const fx = o.w / 120, fy = o.h / 80, s = Math.sqrt(fx * fy);
  assert.ok(fx > 1.5 && fy > 1.5, `the shape grew: ${o.w} x ${o.h}`);
  assert.ok(Math.abs(o.hgap - 10 * s) < 0.02, `spacing follows: ${o.hgap}`);
  assert.ok(Math.abs(o.hw - 2 * s) < 0.02, `line width follows: ${o.hw}`);
  assert.ok(Math.abs(o.hox - 4 * fx) < 0.02 && Math.abs(o.hoy - 6 * fy) < 0.02, 'the pattern start follows');
  assert.equal(await page.evaluate(() => window.zibzo.S.style.hgap), o.hgap, 'the Styles panel shows the new spacing');
  await page.keyboard.press('Control+z');
  await settle();
  o = await get();
  assert.deepEqual([o.w, o.h, o.hgap, o.hw, o.hox, o.hoy], [120, 80, 10, 2, 4, 6], 'one undo brings it all back');
  // the Spacing button in the Pattern section: its up arrow adds 1 px right there, no slider opens
  const spacing = page.locator('[data-panel=style] title', { hasText: /^Pattern spacing: / }).first().locator('..');
  await spacing.locator('title', { hasText: 'Up one step' }).first().locator('..').click();
  await settle();
  assert.equal((await get()).hgap, 11, 'one step up = +1 px');
  assert.equal(await page.locator('[data-gridpop]').count(), 0, 'no popover opens');
  await page.keyboard.press('Control+z');
  await settle();
  assert.equal((await get()).hgap, 10);
  // light and shade: its Strength button sits beside the kinds; one step down = 99%, and linear <-> radial keeps it
  const kind = (re) => page.locator('#everything g').filter({ has: page.locator('title', { hasText: re }) }).last();
  await kind(/^Light and shade from one side/).click();
  await settle();
  assert.equal((await get()).hlum, 1, 'turned on at full strength');
  const strength = page.locator('[data-panel=style] title', { hasText: /^Light and shade strength: / }).first().locator('..');
  await strength.locator('title', { hasText: 'Down one step' }).first().locator('..').click();
  await settle();
  assert.equal((await get()).hlum, 0.99, 'one step down = 99%');
  await kind(/^Light and shade from a center/).click();
  await settle();
  assert.deepEqual([(await get()).hlk, (await get()).hlum], ['radial', 0.99], 'radial keeps the strength');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await settle();
  assert.ok(!((await get()).hlum > 0), 'undone');
  // the padlock in the Pattern section: closed, the pattern keeps its size
  const t = page.locator('#everything g').filter({ has: page.locator('title', { hasText: /^The pattern scales with the shape/ }) }).last();
  const b = await t.boundingBox();
  assert.ok(b, 'the pattern padlock is in Pattern');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
  assert.equal((await get()).pfix, true);
  await pull(120, 80);
  o = await get();
  assert.ok(o.w > 180, 'the shape grew');
  assert.deepEqual([o.hgap, o.hw], [10, 2], 'the locked pattern keeps its size');
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z');
  await settle();
  assert.equal(!!(await get()).pfix, false);
  await page.evaluate((id) => { window.zibzo.select([]); window.zibzo.exec([{ k: 'del', id }]); }, id);
  await settle();
});

test('a bent shape turned into shapes (Pattern / Tiling / Text to shapes) stays bent: the new shapes share its lens', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), T = await import('/editor/tiling.js'), PS = await import('/editor/pattern-shapes.js');
    const SO = await import('/editor/shape-options.js');
    const layer = z.S.doc.layers[z.S.doc.layers.length - 1].id, base = { layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1, z: 3e6 };
    const t = T.newTiling('p4');
    z.exec([
      { k: 'add', o: { ...base, id: 'lensT', type: 'rect', x: -900, y: -900, w: 300, h: 200, rot: 15, fill: '#ffffff', hatch: 'tile', htl: t, hts: 0.3, wp: W.presetWarp('bulge', 4, 4, 0.8) } },
      { k: 'add', o: { ...base, id: 'lensH', type: 'ellipse', x: -500, y: -900, w: 300, h: 200, fill: '#ffffff', hatch: 'cross', hgap: 20, hcol: '#1971c2', wp: W.presetWarp('wave', 4, 4, 0.8) } },
      { k: 'add', o: { ...base, id: 'lensX', type: 'text', x: -900, y: -600, size: 60, text: 'Bent', font: 'sans', fill: '#e03131', stroke: 'none', wp: W.presetWarp('arc', 4, 4, 0.8) } },
    ]);
    z.select(['lensT']); await T.explodeTiling();
    const tiles = [...z.S.sel].map((id) => z.S.doc.objects[id]);
    z.select(['lensH']); await PS.explodePattern();
    const hatch = [...z.S.sel].map((id) => z.S.doc.objects[id]);
    z.select(['lensX']); await SO.textToShapes();
    const text = [...z.S.sel].map((id) => z.S.doc.objects[id]);
    const keys = (list) => new Set(list.map((o) => (o.gw || []).map((e) => e[0]).join(',')));
    const out = {
      tiles: tiles.length, tileKeys: [...keys(tiles)], tileWp: tiles.filter((o) => o.wp?.length).length,
      hatch: hatch.length, hatchKeys: [...keys(hatch)], text: text.length, textKeys: [...keys(text)],
    };
    // clean up (one undo per conversion, then the three shapes)
    for (let i = 0; i < 3; i++) z.undo();
    z.exec(['lensT', 'lensH', 'lensX'].filter((id) => z.S.doc.objects[id]).map((id) => ({ k: 'del', id })));
    z.select([]);
    return out;
  });
  assert.ok(r.tiles > 2 && r.tileKeys.length === 1 && r.tileKeys[0] !== '', `tiling copies share one lens: ${JSON.stringify(r)}`);
  assert.equal(r.tileWp, 0, 'the shape\'s own lens moved into the shared one');
  assert.ok(r.hatch > 2 && r.hatchKeys.length === 1 && r.hatchKeys[0] !== '', `pattern pieces share one lens: ${JSON.stringify(r)}`);
  assert.ok(r.text >= 1 && r.textKeys.length === 1 && r.textKeys[0] !== '', `text shapes keep the lens: ${JSON.stringify(r)}`);
  await settle();
});

test('lens on an image (button and handle), Copy style carries the lens, Unite uses the bent outlines', async () => {
  await closeAll();
  await page.keyboard.press('v');
  await page.evaluate(async () => {
    const z = window.zibzo, layer = z.S.doc.layers[z.S.doc.layers.length - 1].id;
    const c = document.createElement('canvas'); c.width = 120; c.height = 80;
    const g = c.getContext('2d'); g.fillStyle = '#1971c2'; g.fillRect(0, 0, 120, 80); g.fillStyle = '#ffffff'; g.fillRect(30, 20, 60, 40);
    z.exec([{ k: 'img', id: 'lensimg1', im: { d: c.toDataURL('image/png'), w: 120, h: 80 } },
      { k: 'add', o: { id: 'lensI', type: 'image', layer, img: 'lensimg1', x: -900, y: -500, w: 240, h: 160, stroke: 'none', sw: 2, z: 4e6 } }]);
    z.select([]); z.select(['lensI']);
    const st = await import('/editor/state.js'); st.fitView();
  });
  await settle();
  await tap('Lens');
  const item = page.locator('text=/Bulge/').last();
  const ib = await item.boundingBox();
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await settle();
  const wp0 = await page.evaluate(() => window.zibzo.S.doc.objects.lensI.wp);
  assert.ok(wp0?.length === 34 && wp0.slice(2).some((v) => v), 'the image has a bulge lens');
  // a lens point dragged: one undo step
  const h = await page.locator('#everything g[data-h="wp5"]').last().boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 40, h.y + h.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await settle();
  const r = await page.evaluate((wp0) => {
    const g = document.querySelector('[data-id="lensI"]');
    return { moved: JSON.stringify(window.zibzo.S.doc.objects.lensI.wp) !== JSON.stringify(wp0), uses: g ? g.querySelectorAll('use').length : -1 };
  }, wp0);
  assert.ok(r.moved, 'the lens point moved');
  assert.ok(r.uses > 100, `drawn as a mesh: ${r.uses}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await settle();
  assert.deepEqual(await page.evaluate(() => window.zibzo.S.doc.objects.lensI.wp), wp0, 'one undo brings the bulge back');
  const out = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), SB = await import('/editor/style-buttons.js'), C = await import('/editor/commands.js');
    const layer = z.S.doc.layers[z.S.doc.layers.length - 1].id, base = { layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1, fill: '#a5d8ff', z: 4e6 };
    z.exec([{ k: 'add', o: { ...base, id: 'lensA', type: 'rect', x: -900, y: -200, w: 200, h: 120, wp: W.presetWarp('arc', 4, 4, 0.8) } },
      { k: 'add', o: { ...base, id: 'lensB', type: 'ellipse', x: -760, y: -160, w: 160, h: 120 } }]);
    // copy style from the bent rectangle onto the ellipse (the button's own apply path)
    SB.copyStyleFrom(z.S.doc.objects.lensA);
    const name = [...SB.styleDefs.keys()].pop(), def = SB.styleDefs.get(name);
    const got = { aspects: def.a.includes('wp') };
    // Unite: the result follows the bent rectangle (its top rises above the straight box, y = -200)
    z.select(['lensA', 'lensB']);
    await C.combineSelection('unite');
    const res = [...z.S.sel].map((id) => z.S.doc.objects[id])[0];
    got.top = Math.min(...res.nodes.filter((v, i) => i % 6 === 1));
    z.undo();
    // Subtract: the bent rectangle minus the ellipse keeps the bend, also when a kept shape moves later
    // (the live result is rebuilt from its shapes)
    z.select(['lensA', 'lensB']);
    await C.combineSelection('subtract');
    const sub = [...z.S.sel].map((id) => z.S.doc.objects[id])[0];
    const topOf = (o) => Math.min(...o.nodes.filter((v, i) => i % 6 === 1));
    got.subTop = topOf(sub);
    const before = JSON.stringify(sub.nodes);
    z.exec([{ k: 'set', id: 'lensB', p: { x: z.S.doc.objects.lensB.x + 30 } }]);
    const sub2 = z.S.doc.objects[sub.id];
    got.subMoved = JSON.stringify(sub2.nodes) !== before;
    got.subTop2 = topOf(sub2);
    z.undo(); z.undo();
    z.exec(['lensA', 'lensB', 'lensI'].filter((id) => z.S.doc.objects[id]).map((id) => ({ k: 'del', id })));
    z.select([]);
    return got;
  });
  assert.ok(out.aspects, 'the style button carries the lens');
  assert.ok(out.top < -220, `the united shape is bent like the rectangle (top ${out.top})`);
  assert.ok(out.subTop < -220, `the subtracted shape is bent like the rectangle (top ${out.subTop})`);
  assert.ok(out.subMoved && out.subTop2 < -220, `rebuilt after a kept shape moved, still bent (top ${out.subTop2})`);
  await settle();
});

test('Shapes tree: a shape bent by a lens shows a "Lens" tag; tapping it selects the shape and opens the lens', async () => {
  const tab = await page.context().newPage();
  tab.on('pageerror', (e) => problems.push(`JavaScript error (lens tag): ${e.message}`));
  tab.on('console', (m) => { if (m.type() === 'error') problems.push(`console (lens tag): ${m.text()}`); });
  const go = async (q) => {
    await tab.goto(url + q);
    await tab.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
    await tab.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
    await tab.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  };
  await go('?room=lenstree&mode=local');
  const rid = await tab.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), C = await import('/editor/commands.js');
    const layer = z.S.layer, base = { layer, stroke: '#000000', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'ltA', type: 'rect', x: 100, y: 100, w: 200, h: 120, z: 1, wp: W.presetWarp('arc', 4, 4, 0.8) } },
      { k: 'add', o: { ...base, id: 'ltB', type: 'ellipse', x: 220, y: 140, w: 160, h: 120, z: 2 } }]);
    z.select(['ltA', 'ltB']);
    await C.combineSelection('unite');
    return [...z.S.sel][0];
  });
  await tab.waitForTimeout(1000); // the drawing is kept in the browser (IndexedDB) before the tab reloads
  await go(`?room=lenstree&mode=local&focus=${rid}&shape=1`);
  await tab.waitForSelector('.lens-tag', { state: 'attached', timeout: 15000 });
  assert.equal(await tab.locator('.lens-tag:not(.lens-tag-off)').count(), 1, 'only the bent rectangle has a filled tag');
  assert.equal(await tab.locator('.lens-tag-off').count(), 1, 'Result has an outlined tag (no lens yet)');
  // the panels settle first (they can still slide out of the way), then the tag is tapped where it is
  await tab.waitForTimeout(600);
  const b = await tab.locator('.lens-tag:not(.lens-tag-off)').first().boundingBox();
  await tab.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await tab.evaluate(() => new Promise((ok) => setTimeout(ok, 150)));
  const st = await tab.evaluate(() => ({ sel: [...window.zibzo.S.sel], lens: window.zibzo.S.ui.lens, dots: document.querySelectorAll('[data-h^="wp"]').length }));
  assert.deepEqual(st.sel, ['ltA'], 'the bent shape is selected');
  assert.ok(st.lens && st.dots === 16, `lens editing is on with its grid: ${JSON.stringify(st)}`);
  // the lens menu opens touching the tapped tag (where it was when tapped)
  const pop = await tab.evaluate(() => { const r = window.zibzo.S.ui.popup.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; });
  const gap = Math.max(pop.l - (b.x + b.width), b.x - pop.r, 0) + Math.max(pop.t - (b.y + b.height), b.y - pop.b, 0);
  assert.ok(gap <= 12, `the menu is next to the tag: ${JSON.stringify({ pop, b })}`);
  // Result's tag: the whole shape gets its own lens, its shapes stay as they are
  await tab.keyboard.press('Escape');
  const rb = await tab.locator('.lens-tag-off').first().boundingBox();
  await tab.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await tab.evaluate(() => new Promise((ok) => setTimeout(ok, 150)));
  assert.deepEqual(await tab.evaluate(() => [...window.zibzo.S.sel]), [rid], 'Result is selected');
  // the menu opened beside the tag: Bulge, then a point dragged
  const mb = await tab.locator('#everything text').filter({ hasText: /Bulge/ }).last().boundingBox();
  await tab.mouse.click(mb.x + 5, mb.y + mb.height / 2);
  await tab.evaluate(() => new Promise((ok) => setTimeout(ok, 150)));
  const d = await tab.locator('[data-h="wp5"]').boundingBox();
  await tab.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  await tab.mouse.down();
  await tab.mouse.move(d.x + 40, d.y - 50, { steps: 6 });
  await tab.mouse.up();
  const R = await tab.evaluate((rid) => { const o = window.zibzo.S.doc.objects; return { wp: (o[rid].wp || []).slice(2).some((v) => v), a: o.ltA.wp.length, b: (o.ltB.wp || []).length }; }, rid);
  assert.ok(R.wp, 'the whole shape is bent');
  assert.equal(R.b, 0, 'its shapes did not get the lens');
  // the Lens button with nothing selected in this tab also takes the whole shape
  await tab.evaluate(async () => { (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup(); window.zibzo.select([]); });
  await tab.evaluate(async () => (await import('/editor/lens.js')).lensButton());
  assert.deepEqual(await tab.evaluate(() => [...window.zibzo.S.sel]), [rid], 'Lens with nothing selected: Result');
  // the Result row selects the whole shape too; Delete leaves it alone here (it is deleted in the drawing)
  await tab.evaluate(async () => { (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup(); window.zibzo.select([]); });
  await tab.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const row = await tab.evaluate(() => { const t = [...document.querySelectorAll('#everything text')].find((n) => n.textContent === 'Result' && n.getAttribute('font-size') === '12'); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await tab.mouse.click(row.x, row.y);
  await tab.evaluate(() => new Promise((ok) => setTimeout(ok, 150)));
  assert.deepEqual(await tab.evaluate(() => [...window.zibzo.S.sel]), [rid], 'tapping the Result row selects it');
  await tab.keyboard.press('Delete');
  assert.ok(await tab.evaluate((rid) => !!window.zibzo.S.doc.objects[rid], rid), 'Delete in the tab keeps the whole shape');
  await tab.close();
});

test('Make plain curve and Separate shapes keep every lens (the shapes\' own and the combined shape\'s)', async () => {
  await closeAll();
  const out = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), C = await import('/editor/commands.js'), O = await import('/editor/ops.js');
    const layer = z.S.layer, base = { layer, stroke: '#000000', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, z: 5e6 };
    const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const box = (ids) => {
      let u = null;
      for (const id of ids) {
        const q = document.querySelector(`[data-id="${id}"]`).getBBox();
        u = u ? { x: Math.min(u.x, q.x), y: Math.min(u.y, q.y), r: Math.max(u.r, q.x + q.width), b: Math.max(u.b, q.y + q.height) } : { x: q.x, y: q.y, r: q.x + q.width, b: q.y + q.height };
      }
      return [u.x, u.y, u.r, u.b].map(Math.round).join(' ');
    };
    const got = {};
    for (const how of ['flatten', 'release']) {
      z.exec([{ k: 'add', o: { ...base, id: 'pcA', type: 'rect', x: -900, y: 600, w: 200, h: 120, wp: W.presetWarp('arc', 4, 4, 0.8) } },
        { k: 'add', o: { ...base, id: 'pcB', type: 'ellipse', x: -780, y: 640, w: 160, h: 120 } }]);
      z.select(['pcA', 'pcB']);
      await C.combineSelection('unite');
      const rid = [...z.S.sel][0];
      z.exec([{ k: 'set', id: rid, p: { wp: W.presetWarp('bulge', 4, 4, 0.5) } }]);
      await frame();
      const before = box([rid]);
      O.breakCompound(rid, how);
      await frame();
      const ids = how === 'flatten' ? [rid] : ['pcA', 'pcB'];
      got[how] = { before, after: box(ids) };
      z.exec(ids.map((id) => ({ k: 'del', id })));
    }
    z.select([]);
    return got;
  });
  assert.equal(out.flatten.after, out.flatten.before, 'Make plain curve: the curve looks the same');
  assert.equal(out.release.after, out.release.before, 'Separate shapes: the shapes stay bent by the combined shape\'s lens');
  await settle();
});

test('Make plain curve and Convert to shape bake every lens (own, combined shape\'s, group\'s; also on an ordinary curve) into a curve with no lens', async () => {
  // Daniel (2026-12-04): turning a shape into a plain shape takes in the effect of all its lenses, the root one too
  await closeAll();
  const out = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), C = await import('/editor/commands.js'), O = await import('/editor/ops.js'), SH = await import('/shared.js');
    const layer = z.S.layer, base = { layer, stroke: '#000000', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, z: 5e6 };
    const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    // the outline's tight box on the screen, from points along it (the rotation counts; a rotated element's
    // getBoundingClientRect is looser: the box of its turned box)
    const box = (id) => {
      const p = document.querySelector(`[data-id="${id}"] path`), M = p.getScreenCTM(), L = p.getTotalLength(), u = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i <= 400; i++) { const q = p.getPointAtLength((L * i) / 400).matrixTransform(M); u[0] = Math.min(u[0], q.x); u[1] = Math.min(u[1], q.y); u[2] = Math.max(u[2], q.x); u[3] = Math.max(u[3], q.y); }
      return u.map(Math.round).join(' ');
    };
    // a lens over a group/selection, as the Lens button puts it (a piece of it on the object)
    const groupLens = (o, kind) => {
      const b = SH.localBox(o), I = { box: b, c: SH.boxCenter(b), rot: o.rot || 0 };
      return [[W.newLensKey(), ...W.makeGWarp({ c: { x: I.c.x + 40, y: I.c.y - 30 }, w: 520, h: 380, rot: 0 }, I, W.presetWarp(kind, 4, 4, 0.7))]];
    };
    const got = {};
    // a combined shape: a bent member, its own (root) lens and a group lens over it
    z.exec([{ k: 'add', o: { ...base, id: 'bkA', type: 'rect', x: -900, y: 600, w: 200, h: 120, wp: W.presetWarp('arc', 4, 4, 0.8) } },
      { k: 'add', o: { ...base, id: 'bkB', type: 'ellipse', x: -780, y: 640, w: 160, h: 120 } }]);
    z.select(['bkA', 'bkB']);
    await C.combineSelection('unite');
    const rid = [...z.S.sel][0];
    z.exec([{ k: 'set', id: rid, p: { rot: 20, wp: W.presetWarp('bulge', 4, 4, 0.5) } }]);
    z.exec([{ k: 'set', id: rid, p: { gw: groupLens(z.S.doc.objects[rid], 'wave') } }]);
    await frame();
    let before = box(rid);
    O.breakCompound(rid, 'flatten');
    await frame();
    let R = z.S.doc.objects[rid];
    got.flatten = { before, after: box(rid), bent: SH.bentByLens(R), live: !!R.live };
    z.exec([{ k: 'del', id: rid }]);
    // Convert to shape: a rotated, bent rectangle under a group lens
    z.exec([{ k: 'add', o: { ...base, id: 'bkC', type: 'rect', x: -900, y: 900, w: 220, h: 140, rot: -15, wp: W.presetWarp('squeeze', 4, 4, 0.8) } }]);
    z.exec([{ k: 'set', id: 'bkC', p: { gw: groupLens(z.S.doc.objects.bkC, 'shear') } }]);
    await frame();
    before = box('bkC');
    z.exec(O.curveOps(z.S.doc.objects.bkC));
    await frame();
    R = z.S.doc.objects.bkC;
    got.convert = { before, after: box('bkC'), bent: SH.bentByLens(R), type: R.type };
    z.exec([{ k: 'del', id: 'bkC' }]);
    // an ordinary curve under a lens (a star already converted, then bent): Info offers Convert to shape too
    z.exec([{ k: 'add', o: { ...base, id: 'bkD', type: 'bezier', closed: true, x: -900, y: 1200, w: 200, h: 200, nodes: [-900, 1200, -900, 1200, -900, 1200, -700, 1200, -700, 1200, -700, 1200, -800, 1400, -800, 1400, -800, 1400], wp: W.presetWarp('wave', 4, 4, 0.8) } }]);
    z.select(['bkD']);
    await frame();
    const btn = [...document.querySelectorAll('#everything text')].some((t) => t.textContent === 'Convert to shape');
    before = box('bkD');
    z.exec(O.curveOps(z.S.doc.objects.bkD));
    await frame();
    R = z.S.doc.objects.bkD;
    got.curve = { btn, before, after: box('bkD'), bent: SH.bentByLens(R), closed: R.closed };
    z.exec([{ k: 'del', id: 'bkD' }]);
    z.select([]);
    return got;
  });
  assert.equal(out.flatten.bent, false, 'Make plain curve: no lens left');
  assert.equal(out.flatten.live, false);
  assert.equal(out.flatten.after, out.flatten.before, 'Make plain curve: the curve looks the same');
  assert.equal(out.convert.bent, false, 'Convert to shape: no lens left');
  assert.equal(out.convert.type, 'bezier');
  assert.equal(out.convert.after, out.convert.before, 'Convert to shape: the curve looks the same');
  assert.ok(out.curve.btn, 'a bent ordinary curve shows Convert to shape');
  assert.equal(out.curve.bent, false, 'bent curve: no lens left');
  assert.equal(out.curve.closed, true);
  assert.equal(out.curve.after, out.curve.before, 'bent curve: it looks the same');
  await settle();
});

test('switching a shape between a pattern and a tiling (with light and shade) leaves no stale attribute: the stroke stays visible and editable', async () => {
  // the screen reuses each shape's elements; an attribute the new look no longer has (the light-and-shade `mask`)
  // stayed on the outline and hid the stroke, so Width seemed to do nothing (Daniel, 2026-12-03)
  const bad = await page.evaluate(async () => {
    const z = window.zibzo, C = await import('./editor/commands.js'), R = await import('./editor/render.js'), T = await import('./editor/tiling.js');
    const tid = T.newTiling('p3m1');
    z.exec([{ k: 'add', o: { id: 'stA', type: 'rect', layer: z.S.layer, z: 40, x: 900, y: 600, w: 300, h: 200, stroke: '#1e1e1e', fill: '#ffffff', sw: 12, dash: 'solid', op: 1, hatch: 'tile', htl: tid, hlum: 1, hgap: 30, hcol: '#1971c2' } }]);
    z.select(['stA']);
    const sig = (g) => [...g.querySelectorAll('*')].map((n) => n.tagName + [...n.attributes].map((a) => a.name + '=' + a.value).sort().join(';')).join('\n');
    const out = [];
    for (const [k, v] of [['hatch', 'diag1'], ['sw', 20], ['hatch', 'tile'], ['htl', tid], ['hlum', 0], ['hatch', 'cross'], ['hlum', 1], ['hatch', 'tile'], ['dash', 'dashed'], ['hatch', 'solid']]) {
      C.setStyle(k, v);
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const fresh = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      R.drawObject(z.S.doc.objects.stA, fresh);
      if (sig(document.querySelector('[data-id="stA"]')) !== sig(fresh)) out.push(`${k}=${v}`);
    }
    z.exec([{ k: 'del', id: 'stA' }]);
    z.select([]);
    return out;
  });
  assert.deepEqual(bad, [], 'after these style changes the shape on screen differs from the same shape drawn anew');
  await settle();
});

test('Simplify on a curve with too many points: fewer points, same shape, one undo step', async () => {
  await closeAll();
  // a circle drawn with 40 smooth points (4 would do)
  await page.evaluate(() => {
    const z = window.zibzo, n = 40, R = 120, cx = 640, cy = 400, k = (4 / 3) * Math.tan(Math.PI / (2 * n)), nodes = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n, x = cx + R * Math.cos(a), y = cy + R * Math.sin(a), tx = -Math.sin(a) * R * k, ty = Math.cos(a) * R * k;
      nodes.push(x, y, x - tx, y - ty, x + tx, y + ty);
    }
    z.exec([{ k: 'add', o: { id: 'simp1', type: 'bezier', layer: z.S.layer, z: 5e6, stroke: '#000000', fill: 'none', sw: 2, dash: 'solid', op: 1, closed: true, nodes, x: cx - R, y: cy - R, w: 2 * R, h: 2 * R } }]);
    z.select(['simp1']);
  });
  await settle();
  const box = () => page.evaluate(() => { const b = document.querySelector('[data-id="simp1"]').getBBox(); return [b.x, b.y, b.width, b.height]; });
  const before = await box();
  await tap('Simplify');
  const left = await page.evaluate(() => window.zibzo.S.doc.objects.simp1.nodes.length / 6);
  assert.ok(left < 10, `${left} points left`);
  // same shape: within the tolerance (0.75 px on screen) at the current zoom
  const tol = await page.evaluate(() => 0.75 / window.zibzo.S.view.k), after = await box();
  after.forEach((v, i) => assert.ok(Math.abs(v - before[i]) <= 2 * tol + 0.01, `same shape: ${after} vs ${before}`));
  await page.evaluate(() => window.zibzo.undo());
  assert.equal(await page.evaluate(() => window.zibzo.S.doc.objects.simp1.nodes.length / 6), 40, 'one undo brings the 40 points back');
  await page.evaluate(() => { window.zibzo.exec([{ k: 'del', id: 'simp1' }]); window.zibzo.select([]); });
  await settle();
});

test('Selection frame of an object bent by a lens hugs the bent drawing (own lens, rotated, group lens); stretching keeps the opposite side', async () => {
  // Daniel (2026-12-04): the frame sat around the straight shape, not around what the lens shows
  await closeAll();
  const out = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), SH = await import('/shared.js'), A = await import('/editor/actions.js'), ST = await import('/editor/state.js');
    const base = { layer: z.S.layer, stroke: '#000000', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, z: 5e6 };
    const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    // screen points along the drawn outline and the dashed frame's corners, both turned back by `rot`
    const turn = (q, rot) => { const a = (-rot * Math.PI) / 180; return { x: q.x * Math.cos(a) - q.y * Math.sin(a), y: q.x * Math.sin(a) + q.y * Math.cos(a) }; };
    const bbox = (pts) => { const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
    const shape = (id, rot) => {
      const p = document.querySelector(`[data-id="${id}"] path`), M = p.getScreenCTM(), L = p.getTotalLength(), pts = [];
      for (let i = 0; i <= 600; i++) pts.push(turn(p.getPointAtLength((L * i) / 600).matrixTransform(M), rot));
      return bbox(pts);
    };
    const sel = (rot) => {
      const pg = [...document.querySelectorAll('polygon[stroke-dasharray="6 4"]')].find((e) => e.closest('svg') && !e.classList.contains('lens'));
      const pts = pg.getAttribute('points').trim().split(/\s+/).map((s) => { const [x, y] = s.split(',').map(Number); return turn({ x, y }, rot); });
      return bbox(pts);
    };
    const diff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    const got = {};
    z.exec([{ k: 'add', o: { ...base, id: 'lfA', type: 'rect', x: 200, y: 200, w: 240, h: 140, wp: W.presetWarp('arc', 4, 4, 0.8) } }]);
    z.select(['lfA']); await frame();
    got.own = diff(shape('lfA', 0), sel(0));
    z.exec([{ k: 'set', id: 'lfA', p: { rot: 25 } }]); await frame();
    got.rotated = diff(shape('lfA', 25), sel(25));
    // a lens over a group (its piece on the object)
    const o = z.S.doc.objects.lfA, b = SH.localBox(o), I = { box: b, c: SH.boxCenter(b), rot: 25 };
    z.exec([{ k: 'set', id: 'lfA', p: { gw: [[W.newLensKey(), ...W.makeGWarp({ c: { x: I.c.x + 60, y: I.c.y - 20 }, w: 500, h: 360, rot: 0 }, I, W.presetWarp('wave', 4, 4, 0.7))]] } }]);
    await frame();
    got.group = diff(shape('lfA', 25), sel(25));
    // stretching by the right handle: the left side of the frame stays where it was
    const left0 = sel(25)[0];
    const lb = SH.shownBox(z.S.doc.objects.lfA), c = SH.boxCenter(SH.localBox(z.S.doc.objects.lfA));
    const e = SH.rotatePoint({ x: lb.x + lb.w + 60, y: lb.y + lb.h / 2 }, c, 25), s = ST.toScreen(e);
    const act = A.resizeAction('e', {});
    act.move({ clientX: s.x, clientY: s.y }); act.up(); await frame();
    got.left = Math.abs(sel(25)[0] - left0);
    got.grew = SH.shownBox(z.S.doc.objects.lfA).w - lb.w;
    got.follow = diff(shape('lfA', 25), sel(25));
    z.exec([{ k: 'del', id: 'lfA' }]); z.select([]);
    return got;
  });
  for (const k of ['own', 'rotated', 'group', 'follow']) assert.ok(out[k] < 3, `${k}: frame ${out[k]} px off the bent drawing`);
  assert.ok(out.left < 2, `left side moved ${out.left} px`);
  assert.ok(Math.abs(out.grew - 60) < 2, `grew ${out.grew}`);
});

test('An object bent by a lens turns around the middle of its frame as seen (rotate handle, Info angle, flip)', async () => {
  // Daniel (2026-12-04): the frame was right, but the rotation turned around the straight shape's center
  await closeAll();
  const out = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), A = await import('/editor/actions.js'), C = await import('/editor/commands.js'), ST = await import('/editor/state.js');
    const base = { layer: z.S.layer, stroke: '#000000', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, z: 5e6 };
    z.exec([{ k: 'add', o: { ...base, id: 'lrA', type: 'rect', x: 200, y: 200, w: 240, h: 140, rot: 10, wp: W.presetWarp('arc', 4, 4, 0.9) } }]);
    z.select(['lrA']);
    const cur = () => z.S.doc.objects.lrA, mid = () => C.shownCenter(cur());
    const c0 = mid(), dist = (p) => Math.hypot(p.x - c0.x, p.y - c0.y);
    const got = {};
    // the handle: from straight above the middle to its right (a quarter turn)
    const s1 = ST.toScreen({ x: c0.x, y: c0.y - 200 }), s2 = ST.toScreen({ x: c0.x + 200, y: c0.y });
    const act = A.rotateAction({ clientX: s1.x, clientY: s1.y });
    act.move({ clientX: s2.x, clientY: s2.y }); act.up();
    got.handle = { rot: cur().rot, off: dist(mid()) };
    // the Info panel's angle field
    const IP = await import('/editor/info-panel.js');
    IP.setGeo('rot', -35);
    got.info = { rot: cur().rot, off: dist(mid()) };
    // flipping keeps the frame where it is too
    C.flipSelection('x');
    got.flip = dist(mid());
    z.exec([{ k: 'del', id: 'lrA' }]); z.select([]);
    return got;
  });
  assert.ok(Math.abs(out.handle.rot - 100) < 0.2, `handle angle ${out.handle.rot}`);
  assert.ok(out.handle.off < 0.5, `handle: the middle moved ${out.handle.off}`);
  assert.ok(out.info.off < 0.5, `Info: the middle moved ${out.info.off} (angle ${out.info.rot})`);
  assert.ok(out.flip < 0.5, `flip: the middle moved ${out.flip}`);
});

test('Mask: the top shape masks the others (on screen, over a lens); Invert, Edit, Done, undo, copy and paste, Delete', async () => {
  await closeAll();
  const setup = await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), ST = await import('/editor/state.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    z.exec([
      { k: 'add', o: { ...base, id: 'mkA', type: 'rect', x: 300, y: 300, w: 260, h: 160, fill: '#e03131', z: 6e6, wp: W.presetWarp('bulge', 4, 4, 0.6) } },
      { k: 'add', o: { ...base, id: 'mkM', type: 'ellipse', x: 340, y: 320, w: 150, h: 110, fill: '#40c057', z: 6e6 + 1 } },
    ]);
    z.select(['mkA', 'mkM']);
    const p = ST.toScreen({ x: 305, y: 305 }); // inside the rectangle, outside the oval
    return { x: p.x, y: p.y };
  });
  await tap('Mask');
  const made = await page.evaluate(({ x, y }) => {
    const z = window.zibzo, d = z.S.doc.objects, g = document.querySelector('[data-id="mkA"]');
    const hit = document.elementsFromPoint(x, y).map((e) => e.closest('[data-id]')?.getAttribute('data-id')).filter(Boolean);
    return {
      mask: d.mkM.mask, same: !!d.mkA.group && d.mkA.group === d.mkM.group, clip: g.getAttribute('clip-path'),
      hidden: document.querySelector('[data-id="mkM"]').style.display, hitA: hit.includes('mkA'), sel: [...z.S.sel].sort(),
      svg: (z.toSVG().match(/clip-path="url\(#mk-mkA-0\)"/) || []).length,
    };
  }, setup);
  assert.equal(made.mask, 'in');
  assert.ok(made.same, 'the shapes went into one group with their mask');
  assert.equal(made.clip, 'url(#mk-mkA-0)');
  assert.equal(made.hidden, 'none', 'the mask itself is not drawn');
  assert.equal(made.hitA, false, 'a tap outside the mask does not reach the hidden part');
  assert.deepEqual(made.sel, ['mkA', 'mkM']);
  assert.equal(made.svg, 1);
  // Info: Invert, then Edit and Done
  await tap('Invert mask');
  assert.equal(await page.evaluate(() => window.zibzo.S.doc.objects.mkM.mask), 'out');
  await tap('Edit mask');
  const editing = await page.evaluate(() => ({ edit: window.zibzo.S.ui.maskEdit, sel: [...window.zibzo.S.sel], shown: document.querySelector('[data-id="mkM"]').style.display }));
  assert.deepEqual(editing, { edit: 'mkM', sel: ['mkM'], shown: '' });
  await tap('Done');
  const done = await page.evaluate(() => ({ edit: window.zibzo.S.ui.maskEdit, sel: [...window.zibzo.S.sel].sort(), shown: document.querySelector('[data-id="mkM"]').style.display }));
  assert.deepEqual(done, { edit: null, sel: ['mkA', 'mkM'], shown: 'none' });
  // undo goes back to the positive mask; copy and paste makes a second masked group with its own mask
  const copy = await page.evaluate(async () => {
    const z = window.zibzo, SH = await import('/shared.js');
    z.undo();
    const back = z.S.doc.objects.mkM.mask;
    return { back, n: Object.keys(z.S.doc.objects).length };
  });
  assert.equal(copy.back, 'in');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await settle();
  const pasted = await page.evaluate(async () => {
    const z = window.zibzo, SH = await import('/shared.js'), objs = Object.values(z.S.doc.objects);
    const masks = objs.filter((o) => o.mask), copyA = objs.find((o) => o.type === 'rect' && o.id !== 'mkA' && o.wp?.length && o.group && o.group !== z.S.doc.objects.mkA.group);
    return { masks: masks.length, clipped: copyA ? SH.masksOf(z.S.doc, copyA).map((m) => m.id !== 'mkM') : null, ids: objs.filter((o) => o.id !== 'mkA' && o.id !== 'mkM' && (o.group === copyA?.group)).map((o) => o.id) };
  });
  assert.equal(pasted.masks, 2);
  assert.deepEqual(pasted.clipped, [true], 'the copy is clipped by its own copy of the mask');
  // Delete mask: the group stays, nothing is clipped any more
  await page.evaluate((ids) => { window.zibzo.exec(ids.map((id) => ({ k: 'del', id }))); window.zibzo.select(['mkA']); }, pasted.ids);
  await tap('Delete mask');
  await settle();
  const gone = await page.evaluate(() => ({ m: !!window.zibzo.S.doc.objects.mkM, clip: document.querySelector('[data-id="mkA"]').getAttribute('clip-path'), group: window.zibzo.S.doc.objects.mkA.group }));
  assert.deepEqual({ m: gone.m, clip: gone.clip }, { m: false, clip: null });
  assert.ok(gone.group, 'the group stays');
  await page.evaluate(() => { window.zibzo.exec([{ k: 'del', id: 'mkA' }]); window.zibzo.select([]); });
});

test('Mask on one object: a new oval mask, opened for editing; Ungroup turns the mask into an ordinary shape', async () => {
  await closeAll();
  await page.evaluate(() => {
    const z = window.zibzo;
    z.exec([{ k: 'add', o: { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1, id: 'mkB', type: 'rect', x: 300, y: 300, w: 200, h: 120, fill: '#1971c2', z: 7e6 } }]);
    z.select(['mkB']);
  });
  await tap('Mask');
  const r = await page.evaluate(() => {
    const z = window.zibzo, m = Object.values(z.S.doc.objects).find((o) => o.mask);
    return { m: m && { type: m.type, x: m.x, w: m.w, group: m.group }, group: z.S.doc.objects.mkB.group, edit: z.S.ui.maskEdit === m?.id, sel: [...z.S.sel].length };
  });
  assert.equal(r.m?.type, 'ellipse');
  assert.ok(r.m.group && r.m.group === r.group);
  assert.deepEqual({ edit: r.edit, sel: r.sel }, { edit: true, sel: 1 });
  await tap('Done');
  await page.keyboard.press('Control+Shift+G');
  await settle();
  const u = await page.evaluate(() => {
    const z = window.zibzo, m = Object.values(z.S.doc.objects).find((o) => o.type === 'ellipse' && o.id !== 'mkB' && o.z > 7e6 - 1);
    const out = { mask: m?.mask || '', group: z.S.doc.objects.mkB.group, clip: document.querySelector('[data-id="mkB"]').getAttribute('clip-path'), shown: document.querySelector(`[data-id="${m?.id}"]`)?.style.display };
    z.exec([{ k: 'del', id: 'mkB' }, ...(m ? [{ k: 'del', id: m.id }] : [])]); z.select([]);
    return out;
  });
  assert.deepEqual(u, { mask: '', group: '', clip: null, shown: '' });
});

test('Shapes tree: a combined shape cut by a mask (or used as a mask) shows a "Mask" tag on its Result row', async () => {
  const tab = await page.context().newPage();
  tab.on('pageerror', (e) => problems.push(`JavaScript error (mask tag): ${e.message}`));
  tab.on('console', (m) => { if (m.type() === 'error') problems.push(`console (mask tag): ${m.text()}`); });
  const go = async (q) => {
    await tab.goto(url + q);
    await tab.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
    await tab.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
    await tab.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  };
  await go('?room=masktree&mode=local');
  const ids = await tab.evaluate(async () => {
    const z = window.zibzo, C = await import('/editor/commands.js'), M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'mtA', type: 'rect', x: 100, y: 100, w: 200, h: 120, z: 1 } },
      { k: 'add', o: { ...base, id: 'mtB', type: 'ellipse', x: 220, y: 140, w: 160, h: 120, z: 2 } }]);
    z.select(['mtA', 'mtB']);
    await C.combineSelection('unite');
    const rid = [...z.S.sel][0];
    M.maskSelection(); // one piece: a new oval mask around it
    const mid = Object.values(z.S.doc.objects).find((o) => o.mask).id;
    z.select([]);
    return { rid, mid };
  });
  await tab.waitForTimeout(1000); // (kept in IndexedDB before the reload)
  await go(`?room=masktree&mode=local&focus=${ids.rid}&shape=1`);
  await tab.waitForSelector('.mask-tag', { state: 'attached', timeout: 15000 });
  assert.equal(await tab.locator('.mask-tag').count(), 1, 'one tag, on Result (its shapes are in no group)');
  assert.equal(await tab.locator('.mask-tag title').textContent(), 'Cut by a mask: in the drawing, select its group and use Edit mask in Info');
  // the mask deleted (from another tab): the tag goes away
  await page.evaluate(() => new Promise((ok) => setTimeout(ok, 50)));
  await tab.evaluate((mid) => window.zibzo.exec([{ k: 'del', id: mid }]), ids.mid);
  await tab.evaluate(async () => { (await import('/editor/shapes-panel.js')).queueShapesPanel(); await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); });
  assert.equal(await tab.locator('.mask-tag').count(), 0);
  await tab.close();
});

test('Lens and Mask shortcut chips at the frame\'s bottom-right corner open the lens / the mask, and can be turned off', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, W = await import('/warp.js'), M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    // placed in the middle of the current view, at screen size
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'chA', type: 'rect', x: X(450), y: Y(250), w: D(200), h: D(120), fill: '#e03131', z: 8e6, wp: W.presetWarp('arc', 4, 4, 0.6) } },
      { k: 'add', o: { ...base, id: 'chM', type: 'ellipse', x: X(480), y: Y(260), w: D(150), h: D(100), fill: '#40c057', z: 8e6 + 1 } }]);
    z.select(['chA', 'chM']); M.maskSelection();
  });
  await settle();
  const chips = () => page.evaluate(() => [...document.querySelectorAll('[data-h^="chip-"]')].map((g) => g.getAttribute('data-h')));
  assert.deepEqual(await chips(), ['chip-lens', 'chip-mask'], 'Invert only shows while the mask is edited');
  const click = async (h) => { const b = await page.locator(`[data-h="${h}"]`).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(150); };
  await click('chip-mask');
  assert.equal(await page.evaluate(() => window.zibzo.S.ui.maskEdit), 'chM');
  assert.deepEqual(await chips(), ['chip-mask', 'chip-minv', 'chip-mdel']);
  // Invert, beside Mask: flips the mask, and back
  await click('chip-minv');
  assert.equal(await page.evaluate(() => window.zibzo.S.doc.objects.chM.mask), 'out');
  await click('chip-minv');
  assert.equal(await page.evaluate(() => window.zibzo.S.doc.objects.chM.mask), 'in');
  // still editing with a masked piece selected (to fit the piece and the mask together); the chip stays on
  await page.evaluate(() => window.zibzo.select(['chA'], true, true));
  await settle();
  assert.equal(await page.evaluate(() => window.zibzo.S.ui.maskEdit), 'chM');
  assert.deepEqual(await chips(), ['chip-mask', 'chip-minv', 'chip-mdel']);
  await click('chip-mask'); // done
  const after = await page.evaluate(() => ({ edit: window.zibzo.S.ui.maskEdit, sel: [...window.zibzo.S.sel].sort() }));
  assert.deepEqual(after, { edit: null, sel: ['chA', 'chM'] });
  // moving the group: the chip stays, and follows the frame
  const before = await page.locator('[data-h="chip-mask"]').boundingBox();
  await page.mouse.move(560, 300); await page.mouse.down(); await page.mouse.move(590, 320, { steps: 5 });
  assert.deepEqual(await chips(), ['chip-lens', 'chip-mask'], 'the chips stay while moving');
  await page.mouse.move(600, 330, { steps: 3 }); await page.mouse.up(); await settle();
  assert.deepEqual(await chips(), ['chip-lens', 'chip-mask'], 'and after the move');
  const moved = await page.locator('[data-h="chip-mask"]').boundingBox();
  assert.ok(Math.abs(moved.x - before.x - 40) < 3 && Math.abs(moved.y - before.y - 30) < 3, JSON.stringify({ before, moved }));
  await click('chip-lens');
  assert.equal(await page.evaluate(() => window.zibzo.S.ui.lens), true);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => { (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup(); window.zibzo.select(['chA']); });
  await settle();
  // turned off in the shortcuts menu (here through its setting): no chips
  await page.evaluate(() => { localStorage.setItem('zibzo.editChips', JSON.stringify({ lens: false, mask: false })); window.dispatchEvent(new StorageEvent('storage', { key: 'zibzo.editChips' })); });
  await page.waitForTimeout(100); await settle();
  assert.deepEqual(await chips(), []);
  await page.evaluate(() => { localStorage.removeItem('zibzo.editChips'); window.dispatchEvent(new StorageEvent('storage', { key: 'zibzo.editChips' })); });
  await page.evaluate(() => { const z = window.zibzo; z.exec(Object.values(z.S.doc.objects).filter((o) => o.id === 'chA' || o.id === 'chM').map((o) => ({ k: 'del', id: o.id }))); z.select([]); });
});

test('a lens on a masked group bends the pieces, never their mask (the mask cuts after the lens)', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'lmA', type: 'rect', x: X(450), y: Y(250), w: D(200), h: D(120), fill: '#e03131', z: 9e6 } },
      { k: 'add', o: { ...base, id: 'lmM', type: 'ellipse', x: X(480), y: Y(260), w: D(150), h: D(100), fill: '#40c057', z: 9e6 + 1 } }]);
    z.select(['lmA', 'lmM']); M.maskSelection();
  });
  await settle();
  await page.evaluate(async () => (await import('/editor/lens.js')).openLens({ left: 200, right: 240, top: 100, bottom: 120 }));
  await page.waitForTimeout(200);
  const ib = await page.locator('text=/Bulge/').last().boundingBox();
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await settle();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, sh = await import('/shared.js'), o = z.S.doc.objects;
    return { piece: sh.bentByLens(o.lmA), mask: !!(o.lmM.gw && o.lmM.gw.length), maskBent: sh.bentByLens(o.lmM) };
  });
  assert.deepEqual(r, { piece: true, mask: false, maskBent: false });
  await page.evaluate(async () => {
    (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup();
    const z = window.zibzo; z.exec(['lmA', 'lmM'].map((id) => ({ k: 'del', id }))); z.select([]);
  });
});

test('a lens on a group around a masked group bends the inner mask too (only the masked group\'s own lens leaves it alone)', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js'), C = await import('/editor/commands.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'olA', type: 'rect', x: X(450), y: Y(250), w: D(200), h: D(120), fill: '#e03131', z: 9.1e6 } },
      { k: 'add', o: { ...base, id: 'olM', type: 'ellipse', x: X(480), y: Y(260), w: D(150), h: D(100), fill: '#40c057', z: 9.1e6 + 1 } },
      { k: 'add', o: { ...base, id: 'olB', type: 'rect', x: X(680), y: Y(250), w: D(80), h: D(120), fill: '#1971c2', z: 9.1e6 + 2 } }]);
    z.select(['olA', 'olM']); M.maskSelection();
    z.select(['olA', 'olM', 'olB']); C.groupSelection();
  });
  await settle();
  await page.evaluate(async () => (await import('/editor/lens.js')).openLens({ left: 200, right: 240, top: 100, bottom: 120 }));
  await page.waitForTimeout(200);
  const ib = await page.locator('text=/Bulge/').last().boundingBox();
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await settle();
  const r = await page.evaluate(async () => {
    const sh = await import('/shared.js'), o = window.zibzo.S.doc.objects;
    return { piece: sh.bentByLens(o.olA), other: sh.bentByLens(o.olB), mask: sh.bentByLens(o.olM), nested: o.olM.group.split('/').length };
  });
  assert.deepEqual(r, { piece: true, other: true, mask: true, nested: 2 });
  await page.evaluate(async () => {
    (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup();
    const z = window.zibzo; z.exec(['olA', 'olB', 'olM'].map((id) => ({ k: 'del', id }))); z.select([]);
  });
});

test('a lens on a loose selection holding a masked group bends that mask too; picked inside the masked group, its mask stays straight', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'lsA', type: 'rect', x: X(450), y: Y(250), w: D(200), h: D(120), fill: '#e03131', z: 9.2e6 } },
      { k: 'add', o: { ...base, id: 'lsM', type: 'ellipse', x: X(480), y: Y(260), w: D(150), h: D(100), fill: '#40c057', z: 9.2e6 + 1 } },
      { k: 'add', o: { ...base, id: 'lsB', type: 'rect', x: X(680), y: Y(250), w: D(80), h: D(120), fill: '#1971c2', z: 9.2e6 + 2 } }]);
    z.select(['lsA', 'lsM']); M.maskSelection();
    z.select(['lsA', 'lsM', 'lsB']); // (the masked group and a loose shape, not grouped)
  });
  await settle();
  const bulge = async () => {
    await page.evaluate(async () => (await import('/editor/lens.js')).openLens({ left: 200, right: 240, top: 100, bottom: 120 }));
    await page.waitForTimeout(200);
    const ib = await page.locator('text=/Bulge/').last().boundingBox();
    await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2);
    await settle();
  };
  await bulge();
  const bent = () => page.evaluate(async () => {
    const sh = await import('/shared.js'), o = window.zibzo.S.doc.objects;
    return { piece: sh.bentByLens(o.lsA), other: sh.bentByLens(o.lsB), mask: sh.bentByLens(o.lsM) };
  });
  assert.deepEqual(await bent(), { piece: true, other: true, mask: true });
  // undone, then picked inside the masked group (the piece and its mask): the mask stays straight
  await page.evaluate(async () => {
    const z = window.zibzo; (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup();
    z.undo(); z.S.ui.drill = z.S.doc.objects.lsM.group; z.select(['lsA', 'lsM'], true, true);
  });
  await settle();
  await bulge();
  assert.deepEqual(await bent(), { piece: true, other: false, mask: false });
  await page.evaluate(async () => {
    (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup();
    const z = window.zibzo; z.S.ui.drill = ''; z.exec(['lsA', 'lsB', 'lsM'].map((id) => ({ k: 'del', id }))); z.select([]);
  });
});

test('a piece picked inside a masked group is exported (selection PDF, copy, drag-out) with the masks around it; an object button keeps it alone', async () => {
  await closeAll();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js'), Cl = await import('/editor/clipboard.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'spA', type: 'rect', x: 0, y: 0, w: 200, h: 120, fill: '#e03131', z: 9.3e6 } },
      { k: 'add', o: { ...base, id: 'spB', type: 'rect', x: 20, y: 20, w: 40, h: 40, fill: '#1971c2', z: 9.3e6 + 1 } },
      { k: 'add', o: { ...base, id: 'spM', type: 'ellipse', x: 30, y: 10, w: 150, h: 100, fill: 'none', z: 9.3e6 + 2 } }]);
    z.select(['spA', 'spB', 'spM']); M.maskSelection();
    z.S.ui.drill = z.S.doc.objects.spM.group; z.select(['spA'], true, true);
    const ids = (d) => Object.keys(d.objects).sort().join(',');
    const out = { seen: ids(Cl.selectionDoc(Cl.selectionObjects())), alone: ids(Cl.selectionDoc(Cl.selectionObjects(), false)) };
    z.S.ui.drill = ''; z.exec(['spA', 'spB', 'spM'].map((id) => ({ k: 'del', id }))); z.select([]);
    return out;
  });
  assert.deepEqual(r, { seen: 'spA,spM', alone: 'spA' });
});

test('the mask\'s own lens: a "Lens (mask)" chip, only while the mask is edited, opens it on the mask alone; no export labels while the mask is edited', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js'), W = await import('/warp.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'mlA', type: 'rect', x: X(450), y: Y(250), w: D(200), h: D(120), fill: '#e03131', z: 9.5e6 } },
      { k: 'add', o: { ...base, id: 'mlM', type: 'ellipse', x: X(480), y: Y(260), w: D(150), h: D(100), fill: '#40c057', z: 9.5e6 + 1, wp: W.presetWarp('wave', 4, 4, 0.6) } }]);
    z.select(['mlA', 'mlM']); M.maskSelection();
  });
  await settle();
  const chips = () => page.evaluate(() => [...document.querySelectorAll('[data-h^="chip-"]')].map((g) => g.getAttribute('data-h')));
  assert.deepEqual(await chips(), ['chip-mask'], 'the pieces have no lens; the mask\'s lens shows only while the mask is edited');
  const bm = await page.locator('[data-h="chip-mask"]').boundingBox();
  await page.mouse.click(bm.x + bm.width / 2, bm.y + bm.height / 2); await settle();
  assert.deepEqual(await chips(), ['chip-mlens', 'chip-mask', 'chip-minv', 'chip-mdel']);
  const b = await page.locator('[data-h="chip-mlens"]').boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(200); await settle();
  const r = await page.evaluate(() => ({ edit: window.zibzo.S.ui.maskEdit, lens: window.zibzo.S.ui.lens, sel: [...window.zibzo.S.sel] }));
  assert.deepEqual(r, { edit: 'mlM', lens: true, sel: ['mlM'] });
  // the outline in the mask look: a "mask" label and the gray veil over what is cut away (screen only)
  const look = await page.evaluate(() => [...document.querySelectorAll('.mask-outline')].map((g) => ({ label: g.querySelector('text')?.textContent, veil: !!g.querySelector('path[fill="#495057"]') })));
  assert.deepEqual(look, [{ label: 'mask', veil: true }]);
  assert.deepEqual(await chips(), ['chip-mlens', 'chip-mask', 'chip-minv', 'chip-mdel']);
  const shown = await page.evaluate(() => [...document.querySelectorAll('a[draggable], .drag-out, [data-drag-out]')].filter((a) => a.offsetParent && getComputedStyle(a).display !== 'none').length);
  assert.equal(shown, 0, 'no export labels on the mask being edited');
  await page.evaluate(async () => {
    (await import('/editor/lens.js')).setLens(false); (await import('/editor/palettes.js')).closePopup();
    const z = window.zibzo; z.exec(['mlA', 'mlM'].map((id) => ({ k: 'del', id }))); z.select([]);
  });
});

test('while a mask is edited: a new shape joins the masked group; a mask never takes part in Unite/Subtract/Intersect', async () => {
  await closeAll();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js'), R = await import('/editor/render.js'), C = await import('/editor/commands.js'), SH = await import('/shared.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'adA', type: 'rect', x: 0, y: 0, w: 300, h: 200, fill: '#e03131', z: 9.7e6 } },
      { k: 'add', o: { ...base, id: 'adM', type: 'ellipse', x: 20, y: 20, w: 100, h: 100, fill: '#40c057', z: 9.7e6 + 1 } }]);
    z.select(['adA', 'adM']); M.maskSelection(); M.editMask('adM');
    const g = z.S.doc.objects.adM.group;
    z.exec([{ k: 'add', o: { ...base, id: 'adN', type: 'ellipse', x: 150, y: 50, w: 100, h: 100, fill: '#1971c2', ...R.newProps() } }]);
    const joined = z.S.doc.objects.adN.group === g && SH.masksOf(z.S.doc, z.S.doc.objects.adN).map((m) => m.id).join();
    z.select(['adM', 'adN'], true, true);
    await C.combineSelection('unite');
    const o = z.S.doc.objects;
    const out = { joined, kept: !o.adM.cmp && !o.adN.cmp && o.adM.mask, results: Object.values(o).filter((x) => x.live).length, edit: z.S.ui.maskEdit };
    M.doneMask('adM');
    z.exec(Object.values(z.S.doc.objects).filter((o) => o.group === g).map((o) => ({ k: 'del', id: o.id }))); z.select([]);
    return out;
  });
  assert.deepEqual(r, { joined: 'adM', kept: 'in', results: 0, edit: 'adM' });
});

test('mask edit with the real tools: picking Ellipse keeps the edit, the drawn circle joins alone, Shift+tap on the outline, no Unite with the mask, Delete chip', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'rtA', type: 'rect', x: X(400), y: Y(250), w: D(260), h: D(160), fill: '#e03131', z: 9.8e6 } },
      { k: 'add', o: { ...base, id: 'rtM', type: 'ellipse', x: X(420), y: Y(240), w: D(200), h: D(170), fill: '#40c057', z: 9.8e6 + 1 } }]);
    z.select(['rtA', 'rtM']); M.maskSelection();
  });
  await settle();
  const bm = await page.locator('[data-h="chip-mask"]').boundingBox();
  await page.mouse.click(bm.x + bm.width / 2, bm.y + bm.height / 2); await settle();
  const st = () => page.evaluate(() => ({ edit: window.zibzo.S.ui.maskEdit, sel: [...window.zibzo.S.sel] }));
  await page.evaluate(async () => (await import('/editor/cursor.js')).setTool('ellipse'));
  assert.deepEqual(await st(), { edit: 'rtM', sel: [] }, 'picking a drawing tool keeps the mask edited');
  await page.mouse.move(560, 300); await page.mouse.down(); await page.mouse.move(640, 380, { steps: 6 }); await page.mouse.up(); await settle();
  const drawn = await page.evaluate(() => { const z = window.zibzo, o = z.S.doc.objects, n = [...z.S.sel][0]; return { n, alone: z.S.sel.size === 1 && n !== 'rtM' && n !== 'rtA', joined: o[n]?.group === o.rtM.group, edit: z.S.ui.maskEdit }; });
  assert.deepEqual({ ...drawn, n: undefined }, { n: undefined, alone: true, joined: true, edit: 'rtM' });
  await page.evaluate(async () => (await import('/editor/cursor.js')).setTool('select'));
  await page.keyboard.down('Shift'); await page.mouse.click(421, 325); await page.keyboard.up('Shift'); await settle();
  assert.deepEqual((await st()).sel.sort(), [drawn.n, 'rtM'].sort(), 'Shift+tap on the mask outline adds the mask');
  // Unite with the mask is refused (and its button greys out): the mask stays as it was
  assert.equal(await page.evaluate(() => window.zibzo.S.ui.maskEdit), 'rtM');
  await page.evaluate(async () => (await import('/editor/commands.js')).combineSelection('unite'));
  await settle();
  const r = await page.evaluate(() => { const z = window.zibzo, m = z.S.doc.objects.rtM; return { mask: m.mask, cmp: !!m.cmp, edit: z.S.ui.maskEdit === m.id, id: m.id, g: m.group }; });
  assert.deepEqual({ mask: r.mask, cmp: r.cmp, edit: r.edit }, { mask: 'in', cmp: false, edit: true });
  await page.evaluate(() => window.zibzo.select(['rtM'], true, true)); await settle();
  // "✕ Delete", beside Invert: the mask goes, the pieces stay (uncut), the edit ends; Undo brings the mask back
  const bd = await page.locator('[data-h="chip-mdel"]').boundingBox();
  await page.mouse.click(bd.x + bd.width / 2, bd.y + bd.height / 2); await settle();
  const del = await page.evaluate((id) => ({ gone: !window.zibzo.S.doc.objects[id], edit: window.zibzo.S.ui.maskEdit, sel: window.zibzo.S.sel.size }), r.id);
  assert.deepEqual(del, { gone: true, edit: null, sel: 2 }); // (the red rectangle and the circle are left)
  await page.evaluate(() => window.zibzo.undo());
  assert.equal(await page.evaluate((id) => window.zibzo.S.doc.objects[id]?.mask, r.id), 'in');
  await page.evaluate(async (r) => {
    const z = window.zibzo; (await import('/editor/mask.js')).doneMask(r.id);
    z.exec(Object.values(z.S.doc.objects).filter((o) => o.group === r.g || o.cmp === r.id || o.id === r.id).map((o) => ({ k: 'del', id: o.id }))); z.select([]);
  }, r);
});

test('a piece of a masked group edited alone shows the mask (outline, veil) and is seen whole; the mask is not touchable then', async () => {
  await closeAll();
  await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, D = (d) => d / v.k;
    z.exec([{ k: 'add', o: { ...base, id: 'pvA', type: 'rect', x: X(400), y: Y(250), w: D(260), h: D(160), fill: '#e03131', z: 9.9e6 } },
      { k: 'add', o: { ...base, id: 'pvM', type: 'ellipse', x: X(420), y: Y(240), w: D(200), h: D(170), fill: '#40c057', z: 9.9e6 + 1 } }]);
    z.select(['pvA', 'pvM']); M.maskSelection(); z.select([]);
  });
  await settle();
  const st = () => page.evaluate(() => ({ sel: [...window.zibzo.S.sel].sort().join(), outline: document.querySelectorAll('.mask-outline').length, clip: !!document.querySelector('[data-id="pvA"]')?.getAttribute('clip-path'), edit: window.zibzo.S.ui.maskEdit }));
  assert.deepEqual(await st(), { sel: '', outline: 0, clip: true, edit: null });
  // the group, then a double tap: the rectangle alone
  await page.mouse.click(520, 325); await page.waitForTimeout(600); await page.mouse.dblclick(520, 325); await settle();
  assert.deepEqual(await st(), { sel: 'pvA', outline: 1, clip: false, edit: null });
  // a tap on the mask's line does not pick the mask
  await page.mouse.click(421, 325); await settle();
  assert.equal((await st()).sel, 'pvA');
  await page.mouse.click(900, 600); await settle();
  assert.deepEqual(await st(), { sel: '', outline: 0, clip: true, edit: null });
  // its points edited (a double tap on a curve): the same look
  await page.evaluate(async () => {
    const z = window.zibzo, v = z.S.view, X = (sx) => (sx - v.x) / v.k, Y = (sy) => (sy - v.y) / v.k, a = z.S.doc.objects.pvA;
    const pt = [[X(430), Y(400)], [X(650), Y(400)], [X(540), Y(260)]].flatMap(([x, y]) => [x, y, x, y, x, y]);
    z.exec([{ k: 'add', o: { id: 'pvB', type: 'bezier', layer: a.layer, group: a.group, grot: 0, grots: a.grots, stroke: '#000000', sw: 2, dash: 'solid', op: 1, fill: '#1971c2', z: 9.9e6 + 0.5, x: X(430), y: Y(260), w: (650 - 430) / v.k, h: 140 / v.k, rot: 0, nodes: pt, closed: true } }]);
    (await import('/editor/bezier.js')).enterNodeEdit('pvB');
  });
  await settle();
  const ne = await page.evaluate(() => ({ sel: [...window.zibzo.S.sel].join(), outline: document.querySelectorAll('.mask-outline').length, clip: !!document.querySelector('[data-id="pvB"]')?.getAttribute('clip-path'), ne: window.zibzo.S.ui.nodeEdit?.id }));
  assert.deepEqual(ne, { sel: 'pvB', outline: 1, clip: false, ne: 'pvB' });
  await page.mouse.click(900, 600); await settle();
  await page.evaluate(() => { const z = window.zibzo; z.exec(['pvA', 'pvB', 'pvM'].map((id) => ({ k: 'del', id }))); z.select([]); });
});

test('a masked object open alone in its own tab shows its mask (outline, veil) and is seen whole', async () => {
  const tab = await page.context().newPage();
  tab.on('pageerror', (e) => problems.push(`JavaScript error (mask tab): ${e.message}`));
  const go = async (q) => {
    await tab.goto(url + q);
    await tab.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
    await tab.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
  };
  await go('?room=masktab&mode=local');
  await tab.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'mtA', type: 'rect', x: 0, y: 0, w: 260, h: 160, fill: '#e03131', z: 1 } },
      { k: 'add', o: { ...base, id: 'mtM', type: 'ellipse', x: 20, y: -10, w: 200, h: 170, fill: '#40c057', z: 2 } }]);
    z.select(['mtA', 'mtM']); M.maskSelection(); z.select([]);
  });
  await tab.waitForTimeout(800);
  const look = () => tab.evaluate(() => ({ outline: document.querySelectorAll('.mask-outline').length, clip: !!document.querySelector('[data-id="mtA"]')?.getAttribute('clip-path') }));
  assert.deepEqual(await look(), { outline: 0, clip: true }, 'in the drawing: cut, no outline');
  await go('?room=masktab&mode=local&focus=mtA');
  await tab.waitForTimeout(300);
  assert.deepEqual(await look(), { outline: 1, clip: false }, 'open alone: the mask seen, the rectangle whole');
  await tab.close();
});

test('a shape kept in a combined one, opened alone (from the shapes tab), shows in its tab', async () => {
  const tab = await page.context().newPage();
  tab.on('pageerror', (e) => problems.push(`JavaScript error (member tab): ${e.message}`));
  const go = async (q) => {
    await tab.goto(url + q);
    await tab.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
    await tab.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.hidden; }, null, { timeout: 5000 });
  };
  await go('?room=membertab&mode=local');
  await tab.evaluate(async () => {
    const z = window.zibzo, C = await import('/editor/commands.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1, fill: '#e03131' };
    z.exec([{ k: 'add', o: { ...base, id: 'cmA', type: 'rect', x: 0, y: 0, w: 200, h: 120, z: 1 } },
      { k: 'add', o: { ...base, id: 'cmB', type: 'ellipse', x: 120, y: 40, w: 160, h: 160, z: 2 } }]);
    z.select(['cmA', 'cmB']); await C.combineSelection('unite'); z.select([]);
  });
  await tab.waitForTimeout(800);
  assert.ok(await tab.evaluate(() => !!window.zibzo.S.doc.objects.cmA.cmp), 'combined');
  await go('?room=membertab&mode=local&focus=cmA');
  await tab.waitForTimeout(300);
  const shown = await tab.evaluate(() => [...document.querySelectorAll('[data-id]')].filter((g) => g.getBoundingClientRect().width > 0 && getComputedStyle(g).display !== 'none').map((g) => g.getAttribute('data-id')));
  assert.deepEqual(shown, ['cmA']);
  await tab.close();
});

test('the selection frame and the alignment guides of a masked group follow the mask (what shows), not the hidden part', async () => {
  await closeAll();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, M = await import('/editor/mask.js'), A = await import('/editor/actions.js'), N = await import('/editor/snap.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'sfA', type: 'rect', x: 0, y: 0, w: 400, h: 300, fill: '#e03131', z: 9.95e6 } },
      { k: 'add', o: { ...base, id: 'sfM', type: 'ellipse', x: 100, y: 80, w: 160, h: 120, fill: '#40c057', z: 9.95e6 + 1 } }]);
    z.select(['sfA', 'sfM']); M.maskSelection();
    const o = z.S.doc.objects, round = (f) => [Math.round(f.c.x), Math.round(f.c.y), Math.round(f.w), Math.round(f.h)];
    const frame = round(A.selFrame([o.sfA, o.sfM]));
    const was = z.S.align; z.S.align = true;
    const t = N.alignTargets(new Set());
    z.S.align = was;
    const g = o.sfM.group, mine = t.filter((q) => q.grp === g || (!q.grp && Math.round(q.w) === 160 && Math.round(q.x) === 100 && Math.round(q.y) === 80)).map((q) => [Math.round(q.x), Math.round(q.y), Math.round(q.w), Math.round(q.h)]);
    M.editMask('sfM');
    const editing = round(A.selFrame([o.sfA, o.sfM]));
    M.doneMask('sfM');
    z.exec(['sfA', 'sfM'].map((id) => ({ k: 'del', id }))); z.select([]);
    return { frame, mine, editing };
  });
  assert.deepEqual(r.frame, [180, 140, 160, 120], 'the frame hugs the mask');
  assert.ok(r.mine.length && r.mine.every((b) => JSON.stringify(b) === JSON.stringify([100, 80, 160, 120])), JSON.stringify(r.mine));
  assert.deepEqual(r.editing, [200, 150, 400, 300], 'while the mask is edited, the frame holds everything');
});

test('soft mask: Info\'s Soft edge and Fade blur and fade the mask on the screen (an SVG <mask>), the fade has its two dots while the mask is edited', async () => {
  await closeAll();
  await page.evaluate(() => {
    const z = window.zibzo, base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    z.exec([{ k: 'add', o: { ...base, id: 'smA', type: 'rect', x: 0, y: 0, w: 400, h: 300, fill: '#e03131', z: 9.96e6 } },
      { k: 'add', o: { ...base, id: 'smM', type: 'ellipse', x: 100, y: 80, w: 160, h: 120, fill: '#40c057', z: 9.96e6 + 1 } }]);
    z.select(['smA', 'smM']);
  });
  await tap('Mask');
  await settle();
  await tap('Sharp edge'); // a tap on the value: a 10 px soft edge
  await settle();
  const soft = await page.evaluate(() => {
    const g = document.querySelector('[data-id="smA"]');
    // (on the screen the soft edge is a ready gray picture, shared by the pieces; the SVG file blurs with a filter)
    return { mf: window.zibzo.S.doc.objects.smM.mf, clip: g.getAttribute('clip-path'), mask: g.getAttribute('mask'), pic: /^blob:/.test(g.querySelector('mask image')?.getAttribute('href') || ''), file: /feGaussianBlur/.test(window.zibzo.toSVG()) };
  });
  assert.deepEqual(soft, { mf: 10, clip: null, mask: 'url(#mk-smA-0)', pic: true, file: true });
  await tap('+');
  await tap('Fade: none');
  await settle();
  const fade = await page.evaluate(() => {
    const o = window.zibzo.S.doc.objects.smM, g = document.querySelector('[data-id="smA"]');
    return { mf: o.mf, mg: o.mg, grad: /<linearGradient id="mk-smA-0-f"/.test(window.zibzo.toSVG()), svg: /<mask [^>]*id="mk-smA-0"/.test(window.zibzo.toSVG()) };
  });
  assert.deepEqual(fade, { mf: 12, mg: 'linear', grad: true, svg: true });
  // the fade's dots, while the mask is edited: dragging the end one moves mgp
  await tap('Edit mask');
  await settle();
  const f2 = await page.locator('#everything g[data-h="f2"]').boundingBox();
  assert.ok(f2 && (await page.locator('#everything g[data-h="f1"]').count()) === 1, 'both fade dots show');
  // (unlike a sharp mask, a soft one keeps working while edited: its softness and fade are seen as they are set)
  assert.equal(await page.evaluate(() => document.querySelector('[data-id="smA"]').getAttribute('mask')), 'url(#mk-smA-0)');
  await page.mouse.move(f2.x + f2.width / 2, f2.y + f2.height / 2);
  await page.mouse.down();
  await page.mouse.move(f2.x + f2.width / 2 - 40, f2.y + f2.height / 2, { steps: 4 });
  await page.mouse.up();
  await settle();
  const moved = await page.evaluate(() => window.zibzo.S.doc.objects.smM.mgp);
  assert.ok(Array.isArray(moved) && moved.length === 4 && moved[2] < 1, JSON.stringify(moved));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/soft-mask.png` });
  await tap('Done');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/soft-mask-info.png` });
  await page.evaluate(() => { const z = window.zibzo; z.exec(['smA', 'smM'].map((id) => ({ k: 'del', id }))); z.select([]); });
});

test('the Info panel\'s title names what is selected: "Info: Arrow", "Info: Group", "Info: Masked group", "Info: 2 objects"', async () => {
  await closeAll();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, ST = await import('/editor/state.js'), M = await import('/editor/mask.js'), base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1 };
    const wait = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 30)));
    const title = async (ids) => { z.select(ids); ST.panels.info.refresh(); await wait(); return ST.panels.info.title; };
    z.exec([{ k: 'add', o: { ...base, id: 'itL', type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, h2: 'tri', z: 9.97e6 } },
      { k: 'add', o: { ...base, id: 'itR', type: 'rect', x: 0, y: 50, w: 100, h: 60, fill: '#e03131', z: 9.97e6 + 1 } },
      { k: 'add', o: { ...base, id: 'itE', type: 'ellipse', x: 20, y: 60, w: 40, h: 40, fill: '#40c057', z: 9.97e6 + 2 } }]);
    const out = { arrow: await title(['itL']), rect: await title(['itR']), two: await title(['itL', 'itR']) };
    z.select(['itR', 'itE']); M.maskSelection(); M.doneMask('itE'); await wait();
    out.masked = ST.panels.info.title;
    out.none = await title([]);
    z.exec(['itL', 'itR', 'itE'].map((id) => ({ k: 'del', id })));
    return out;
  });
  assert.equal(r.arrow, 'Info: Arrow');
  assert.equal(r.rect, 'Info: Rectangle');
  assert.equal(r.two, 'Info: 2 objects');
  assert.equal(r.masked, 'Info: Masked group');
  assert.equal(r.none, 'Info');
});

test('Styles shows Fill and Pattern as soon as a curve or polyline is closed, and hides them when it is opened (also by undo or another way)', async () => {
  await closeAll();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, B = await import('/editor/bezier.js'), base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1, fill: '#ffd43b' };
    const wait = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 30))));
    const secs = () => [...document.querySelectorAll('#everything text')].map((t) => t.textContent).filter((t) => t === 'Fill' || t === 'Pattern').join(',');
    const nodes = [0, 0, 0, 0, 0, 0, 120, 0, 120, 0, 120, 0, 60, 90, 60, 90, 60, 90].map((v, i) => v + (i % 2 ? 300 : 200));
    z.exec([{ k: 'add', o: { ...base, id: 'clP', type: 'bezier', nodes, closed: false, x: 200, y: 300, w: 120, h: 90, z: 9.98e6 } }]);
    z.select(['clP']); await wait();
    const out = { open: secs() };
    B.enterNodeEdit('clP'); B.toggleClosed(); await wait();
    out.closed = secs();
    z.undo(); await wait();
    out.undone = secs();
    z.exec([{ k: 'set', id: 'clP', p: { closed: true } }]); await wait(); // (no style refresh asked for: the sections follow anyway)
    out.setClosed = secs();
    z.exec([{ k: 'set', id: 'clP', p: { closed: false } }]); await wait();
    out.setOpen = secs();
    z.select([]); await wait();
    out.none = secs();
    z.exec([{ k: 'del', id: 'clP' }]);
    return out;
  });
  assert.equal(r.open, '');
  assert.equal(r.closed, 'Fill,Pattern');
  assert.equal(r.undone, '');
  assert.equal(r.setClosed, 'Fill,Pattern');
  assert.equal(r.setOpen, '');
  assert.equal(r.none, 'Fill,Pattern', 'nothing selected: Styles sets the next shape, which may be filled');
});

test('a curve whose last point is put on its first one closes (drawn that way, dragged there, or with Close shape): one point there, Fill and Pattern show', async () => {
  await closeAll();
  const r = await page.evaluate(async () => {
    const z = window.zibzo, B = await import('/editor/bezier.js'), ST = await import('/editor/state.js');
    const base = { layer: z.S.layer, stroke: '#000000', sw: 2, dash: 'solid', op: 1, fill: 'none' };
    const wait = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 30))));
    const secs = () => [...document.querySelectorAll('#everything text')].map((t) => t.textContent).filter((t) => t === 'Fill' || t === 'Pattern').join(',');
    // (Daniel's file: the last point 0.3 px from the first, the curve left open)
    const ends = [-49.23, -97.69, -49.23, -97.69, 23.49, -144.07, 221.31, -190.8, 370.88, -148.65, 352.52, -174.27, 197.53, 30.74, -161.65, -26.87, -149.5, 42.63, -49.27, -98.02, -73.57, -77.3, -49.27, -98.02];
    const box = (await import('/shared.js')).bezBox(ends, false);
    const out = {};
    z.exec([{ k: 'add', o: { ...base, ...box, id: 'jnA', type: 'bezier', nodes: ends, closed: false, z: 9.99e6 } }]);
    z.select(['jnA']); B.enterNodeEdit('jnA'); B.toggleClosed(); await wait();
    const a = z.S.doc.objects.jnA;
    out.toggle = [a.closed, a.nodes.length / 6, a.nodes[2], a.nodes[3]]; // the joined point takes the last one's incoming handle
    out.toggleSecs = secs();
    B.leaveNodeEdit();
    // dragged: the last point of an open curve dropped on the first one
    const open = [0, 0, 0, 0, 0, 0, 200, 0, 200, 0, 200, 0, 200, 150, 200, 150, 200, 150, 40, 160, 40, 160, 40, 160].map((v, i) => v + (i % 2 ? 300 : 200));
    z.exec([{ k: 'add', o: { ...base, id: 'jnB', type: 'bezier', nodes: open, closed: false, x: 200, y: 300, w: 200, h: 160, z: 9.99e6 + 1 } }]);
    z.select(['jnB']); B.enterNodeEdit('jnB'); await wait();
    const scr = (x, y) => ST.toScreen({ x, y }), p0 = scr(240, 460), p1 = scr(200.5, 300.4);
    const act = B.nodeAction('a', 3, { clientX: p0.x, clientY: p0.y });
    act.move({ clientX: p1.x, clientY: p1.y }); act.up({ clientX: p1.x, clientY: p1.y }); await wait();
    const b = z.S.doc.objects.jnB;
    out.drag = [b.closed, b.nodes.length / 6];
    out.dragSecs = secs();
    z.undo(); await wait();
    out.undo = [z.S.doc.objects.jnB.closed, z.S.doc.objects.jnB.nodes.length / 6];
    B.leaveNodeEdit();
    z.exec([{ k: 'del', id: 'jnA' }, { k: 'del', id: 'jnB' }]);
    return out;
  });
  assert.deepEqual(r.toggle, [true, 3, -73.57, -77.3]);
  assert.equal(r.toggleSecs, 'Fill,Pattern');
  assert.deepEqual(r.drag, [true, 3]);
  assert.equal(r.dragSecs, 'Fill,Pattern');
  assert.deepEqual(r.undo, [false, 4], 'one undo: the drag and the closing');
});

test('a textured shape is moved without being drawn again (shifted as it was), and drawn in full once the gesture ends', async () => {
  await page.evaluate(() => {
    const z = window.zibzo, L = z.S.doc.layers[0].id;
    z.exec([{ k: 'add', o: { id: 'fastT', type: 'rect', layer: L, x: 0, y: 0, w: 300, h: 200, z: 3e6, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, hatch: 'voronoi', hcol: '#5a3a1a', hgap: 8 } }]);
    z.select(['fastT']);
  });
  await page.waitForTimeout(800); // (the picture is made while the page is idle)
  const r = await page.evaluate(() => { const b = document.querySelector('[data-id="fastT"]').getBoundingClientRect(); return [b.x + b.width * 0.4, b.y + b.height * 0.4]; });
  const snaps = () => page.evaluate(() => /translate\(/.test(document.querySelector('[data-id="fastT"]').getAttribute('transform') || '') ? 1 : 0);
  await page.mouse.move(r[0], r[1]);
  await page.mouse.down();
  await page.mouse.move(r[0] + 40, r[1] + 30, { steps: 6 });
  assert.equal(await snaps(), 1, 'shifted during the move');
  await page.mouse.up();
  await page.waitForTimeout(900);
  assert.equal(await snaps(), 0, 'the full drawing after it');
  const o = await page.evaluate(() => window.zibzo.S.doc.objects.fastT);
  assert.ok(o.x > 20 && o.y > 15, `moved: ${o.x}, ${o.y}`);
  await page.evaluate(() => window.zibzo.exec([{ k: 'del', id: 'fastT' }]));
});

test('a big texture is made in the background (the shape shows without it meanwhile), and Draft keeps the light ones on the screen while exports stay full', async () => {
  const add = () => page.evaluate(() => {
    const z = window.zibzo, L = z.S.doc.layers[0].id, t0 = performance.now();
    z.exec([{ k: 'add', o: { id: 'bgT', type: 'rect', layer: L, x: 0, y: 0, w: 900, h: 600, z: 3e6, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, hatch: 'marble', hcol: '#495057', hgap: 5 } }]);
    return performance.now() - t0;
  });
  const shown = () => page.evaluate(() => { const p = document.getElementById('h-bgT'); return p ? p.querySelectorAll('path, image').length : -1; });
  const ms = await add();
  assert.ok(ms < 400, `added without waiting for the texture: ${ms} ms`);
  const lite = await shown();
  await page.waitForFunction(() => { const p = document.getElementById('h-bgT'); return p && (p.querySelector('image') || p.querySelectorAll('path').length > 20); }, null, { timeout: 15000 });
  assert.equal(lite, -1, 'no pattern yet right after it is made');
  const full = await page.evaluate(() => window.zibzo.toSVG());
  await tap('Draft', { lowest: true });
  assert.equal(await page.evaluate(() => localStorage.getItem('zibzo.draft')), '1');
  // the screen is drawn again after the tap: the pattern element can be missing for a moment (slow machines)
  await page.waitForFunction(() => document.getElementById('h-bgT'), null, { timeout: 15000 });
  const draftShown = await page.evaluate(() => document.getElementById('h-bgT').querySelectorAll('path').length);
  assert.ok(draftShown <= 20, `Draft shows the light texture: ${draftShown} paths`);
  assert.equal(await page.evaluate(() => window.zibzo.toSVG()), full, 'exports are the same in Draft');
  await tap('Draft', { lowest: true });
  assert.equal(await page.evaluate(() => localStorage.getItem('zibzo.draft')), '0');
  await page.evaluate(() => window.zibzo.exec([{ k: 'del', id: 'bgT' }]));
});

test('a surface lens put on from the Lens menu shows its settings in Info at once; pattern noise under a lens leaves no seam', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, L = z.S.doc.layers[0].id;
    z.exec([{ k: 'add', o: { id: 'sfI', type: 'rect', layer: L, x: 0, y: 0, w: 300, h: 200, z: 3e6, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, hatch: 'horiz', hgap: 7, hcol: '#4263eb', pnz: 0.05,
      wp: [2, 2, 0, 0, 0.5, 0.2, 0, 0, 0.3, 0.1] } }]);
    z.select(['sfI']);
    const info = () => [...document.querySelectorAll('#everything text')].some((t) => /^Noise: strength/.test(t.textContent));
    const before = info();
    (await import('./editor/surface-ui.js')).applySurface('noise');
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const Sh = await import('./shared.js');
    // the bent, noisy tile covers the bent shape: nothing of the tile's next copy inside it
    const s = Sh.spec({ ...z.S.doc.objects.sfI, sf: [] }), pat = s.els.find((e) => e.tag === 'pattern');
    return { before, after: info(), bent: !!pat.bent, side: +pat.a.width };
  });
  assert.deepEqual([r.before, r.after, r.bent], [false, true, true]);
  assert.ok(r.side >= 300 * 1.2, `the tile spans the bent shape: ${r.side}`);
  await page.evaluate(() => window.zibzo.exec([{ k: 'del', id: 'sfI' }]));
});

test('reshaping a heavy shape never waits for its drawing: the noise slider\'s steps and the full drawing after a resize are made in the background', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, ops = await import('./editor/ops.js'), L = z.S.doc.layers[0].id;
    z.exec([{ k: 'add', o: { id: 'bgD', type: 'ellipse', layer: L, x: 0, y: 0, w: 420, h: 300, z: 3e6, stroke: '#1e1e1e', fill: '#ffffff', sw: 2, hatch: 'skin', hgap: 5, hcol: '#1c3d7a', pnz: 0.3,
      wp: [2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2] } }]);
    // (made in the background: first without its pattern, never waiting for it)
    const first = !document.getElementById('h-bgD');
    z.select(['bgD']);
    await new Promise((ok) => setTimeout(ok, 1500));
    const g = document.querySelector('[data-id="bgD"]'), html = () => document.getElementById('h-bgD')?.innerHTML.length || 0;
    const steps = async (keys, patch) => {
      const tx = ops.beginTx(['bgD'], keys ? () => keys : undefined);
      let worst = 0;
      for (let i = 1; i <= 5; i++) { const t = performance.now(); ops.transient([{ k: 'set', id: 'bgD', p: patch(i) }]); worst = Math.max(worst, performance.now() - t); await new Promise((ok) => requestAnimationFrame(ok)); }
      tx.commit();
      return worst;
    };
    const h0 = html();
    const noise = await steps(['pnz'], (i) => ({ pnz: 0.3 + 0.05 * i }));
    await new Promise((ok) => setTimeout(ok, 2500));
    const h1 = html();
    const size = await steps(null, (i) => ({ w: 420 + 20 * i }));
    await new Promise((ok) => setTimeout(ok, 2500));
    return { first, noise, size, redrawn: [h0 > 0, h1 > 0 && h1 !== h0, html() !== h1], fast: !!g.querySelector('.fastsnap'), pnz: z.S.doc.objects.bgD.pnz, w: z.S.doc.objects.bgD.w };
  });
  assert.ok(r.noise < 150 && r.size < 150, `steps don't wait: ${r.noise} ms, ${r.size} ms`);
  assert.deepEqual([r.first, r.redrawn, r.fast, r.pnz, r.w], [true, [true, true, true], false, 0.55, 520], 'the pattern arrived after it was made, and the full drawing after each gesture');
  await page.evaluate(() => window.zibzo.exec([{ k: 'del', id: 'bgD' }]));
});

test('a big group with surface noise moves, turns and takes a noise slider without stalling (no picture mesh per member)', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, ops = await import('./editor/ops.js'), A = await import('./editor/actions.js'), L = z.S.doc.layers[0].id, ids = [];
    const add = [];
    for (let i = 0; i < 40; i++) {
      const id = 'nzG' + i;
      ids.push(id);
      add.push({ k: 'add', o: { id, type: i % 2 ? 'ellipse' : 'rect', layer: L, group: 'nzgrp', x: 20 + (i % 8) * 60, y: 20 + Math.floor(i / 8) * 60, w: 50, h: 50, z: 4e6 + i, stroke: 'none', fill: '#222222', sf: [0, 0.3, 12, 5, (i % 8) * 60, Math.floor(i / 8) * 60] } });
    }
    z.exec(add);
    z.select(ids);
    await new Promise((ok) => setTimeout(ok, 1200));
    const frame = () => new Promise((ok) => requestAnimationFrame(ok));
    const timed = async (step, n) => { let worst = 0; for (let i = 1; i <= n; i++) { const t = performance.now(); step(i); await frame(); worst = Math.max(worst, performance.now() - t); } return worst; };
    const mv = ops.beginTx(ids), b0 = new Map(ids.map((id) => [id, { ...z.S.doc.objects[id] }]));
    const move = await timed((i) => ops.transient(ids.map((id) => ({ k: 'set', id, p: { x: b0.get(id).x + 3 * i, y: b0.get(id).y + 2 * i } }))), 8);
    mv.commit();
    const rot = A.rotateAction({ clientX: 900, clientY: 300 });
    const turn = await timed((i) => rot.move({ clientX: 900 - 10 * i, clientY: 300 + 15 * i }), 8);
    rot.up({});
    const sl = ops.beginTx(ids, () => ['sf']);
    const noise = await timed((i) => ops.transient(ids.map((id) => { const s = [...z.S.doc.objects[id].sf]; s[1] = 0.3 + 0.05 * i; return { k: 'set', id, p: { sf: s } }; })), 6);
    const meshes = document.querySelectorAll('g.fastsnap clipPath').length;
    sl.commit();
    await new Promise((ok) => setTimeout(ok, 1500));
    const o = z.S.doc.objects.nzG0;
    z.exec(ids.map((id) => ({ k: 'del', id })));
    return { move, turn, noise, meshes, moved: o.x > 30, turned: Math.abs(o.rot || 0) > 1, s: Math.round(o.sf[1] * 100) / 100 };
  });
  assert.equal(r.meshes, 0, 'no bent picture per member');
  assert.ok(r.move < 120 && r.turn < 120 && r.noise < 120, `steps: move ${r.move} ms, turn ${r.turn} ms, noise ${r.noise} ms`);
  assert.deepEqual([r.moved, r.turned, r.s], [true, true, 0.6]);
});

test('a noisy group moved, then zoomed, turns around its own middle (its pictures are made from where it really is)', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, ops = await import('./editor/ops.js'), A = await import('./editor/actions.js'), st = await import('./editor/state.js'), L = z.S.doc.layers[0].id, ids = [];
    const add = [];
    for (let i = 0; i < 8; i++) { const id = 'rcG' + i; ids.push(id); add.push({ k: 'add', o: { id, type: 'rect', layer: L, group: 'rcgrp', x: 100 + i * 40, y: 120 + (i % 3) * 30, w: 60, h: 90, z: 5e6 + i, stroke: 'none', fill: '#222222', sf: [0, 0.3, 14, 5, i * 40, (i % 3) * 30] } }); }
    z.exec(add);
    z.select(ids);
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    await wait(1000);
    const mv = ops.beginTx(ids), b0 = new Map(ids.map((id) => [id, { ...z.S.doc.objects[id] }]));
    for (let i = 1; i <= 5; i++) { ops.transient(ids.map((id) => ({ k: 'set', id, p: { x: b0.get(id).x + 30 * i, y: b0.get(id).y + 12 * i } }))); await new Promise((ok) => requestAnimationFrame(ok)); }
    mv.commit();
    await wait(800);
    const v = z.S.view;
    st.setView({ x: v.x, y: v.y, k: v.k * 1.25 });
    (await import('./editor/fast-draw.js')).queueWarm(); // (its pictures, made again for the new zoom)
    await wait(1200);
    const F = A.selFrame(ids.map((id) => z.S.doc.objects[id])), c = st.toScreen(F.c);
    const rot = A.rotateAction({ clientX: c.x + 200, clientY: c.y });
    let worst = 0;
    for (let i = 1; i <= 6; i++) {
      const a = (i * 25 * Math.PI) / 180;
      rot.move({ clientX: c.x + 200 * Math.cos(a), clientY: c.y + 200 * Math.sin(a) });
      await new Promise((ok) => requestAnimationFrame(ok));
      // each member drawn where it is: its picture's middle on the screen vs its box's middle
      for (const id of ids) {
        const q = document.querySelector(`[data-id="${id}"]`).getBoundingClientRect(), o = z.S.doc.objects[id], lb = { x: o.x + o.w / 2, y: o.y + o.h / 2 }, m = st.toScreen(lb);
        worst = Math.max(worst, Math.hypot(q.left + q.width / 2 - m.x, q.top + q.height / 2 - m.y));
      }
    }
    rot.up({});
    st.setView(v);
    z.exec(ids.map((id) => ({ k: 'del', id })));
    return worst;
  });
  assert.ok(r < 6, `the drawing stays around the frame's middle while it turns: ${r} px off`);
});

test('Pattern to shapes keeps the pattern\'s noise (in the pieces\' outlines), the lens and a surface noise (on each piece, the same field)', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, PS = await import('./editor/pattern-shapes.js'), Sh = await import('./shared.js'), B = await import('./boolean.js'), L = z.S.doc.layers[0].id;
    const base = { type: 'rect', layer: L, x: 0, y: 0, w: 300, h: 200, rot: 20, z: 3e6, stroke: '#1e1e1e', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, hcol: '#c92a2a', hgap: 30, hw: 6 };
    const P = await B.loadPaper(), out = {};
    for (const [name, extra] of [['plain', { hatch: 'horiz' }], ['noisy', { hatch: 'horiz', pnz: 0.4 }], ['all', { hatch: 'dots', pnz: 0.4, sf: [0, 0.5, 30, 9, 4, 6], wp: [2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2] }]]) {
      const o = { ...base, ...extra, id: 'pn' + name };
      z.exec([{ k: 'add', o }]);
      const can = PS.canExplodePattern(z.S.doc.objects[o.id]), res = PS.patternOps(z.S.doc.objects[o.id], P);
      const adds = res.ops.filter((op) => op.k === 'add').map((op) => op.o).filter((q) => q.stroke === 'none');
      const ok = z.exec(res.ops), now = z.S.doc.objects[o.id];
      out[name] = { can, ok, n: adds.length > 3, refused: adds.filter((q) => !Sh.cleanObject(q)).length, curves: adds.every((q) => q.type === 'bezier'), bent: adds.some((q) => q.nodes?.length > 6 * 8),
        turned: adds.every((q) => (q.rot || 0) === 20), sf: adds.every((q) => q.sf?.length === 6), gw: adds.every((q) => q.gw?.length > 0), pnz: now.pnz || 0, keeps: (now.sf || []).length };
      z.exec(Object.keys(z.S.doc.objects).filter((k) => /^pn/.test(k) || adds.some((q) => q.id === k) || res.ids.includes(k)).map((k) => ({ k: 'del', id: k })));
    }
    return out;
  });
  assert.deepEqual(r.plain, { can: true, ok: true, n: true, refused: 0, curves: true, bent: false, turned: false, sf: false, gw: false, pnz: 0, keeps: 0 }, 'without noise: the lines cut at the edge, straight, as before');
  assert.deepEqual(r.noisy, { can: true, ok: true, n: true, refused: 0, curves: true, bent: true, turned: false, sf: false, gw: false, pnz: 0, keeps: 0 }, 'pattern noise: in the outlines');
  assert.deepEqual(r.all, { can: true, ok: true, n: true, refused: 0, curves: true, bent: true, turned: true, sf: true, gw: true, pnz: 0, keeps: 6 }, 'lens and surface noise carried');
});

// (bug of 2026-12-07: under a lens the formula's outline kept its width in the formula's inner space, 1000 per em:
// a 1.2 px outline was drawn 20 px wide, on the screen and in every export)
test('a formula under a lens: its outline keeps its width and dashes, and a plain formula bends too', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, Sh = await import('./shared.js'), { renderTex } = await import('./tex.js'), L = z.S.doc.layers[0].id;
    const { mj } = await renderTex('\\frac{a}{b}');
    const o = { id: 'fow', type: 'tex', layer: L, x: 40, y: 80, size: 60, tex: '\\frac{a}{b}', mj, z: 4e6, stroke: '#1e1e1e', fill: '#ffd43b', ow: 0.02, dash: 'dash', op: 1, wp: [2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2] };
    const ok = z.exec([{ k: 'add', o }]);
    const widths = (q) => Sh.spec(q).els.filter((e) => !e.defs && e.a['stroke-width'] > 0).map((e) => [e.a['stroke-width'], String(e.a['stroke-dasharray']).split(' ').map(Number)[0]]);
    const bent = widths(z.S.doc.objects.fow), gw = widths({ ...z.S.doc.objects.fow, wp: [], gw: [[7, 0.5, 0.5, 1, 1, 0, 2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2]] });
    // (a plain formula was left straight: it stayed MathJax's drawing, which no lens bends)
    const plain = { ...z.S.doc.objects.fow, fill: 'none', ow: 0 }, shape = (q) => Sh.spec(q).els.filter((e) => !e.defs).map((e) => (e.tree ? 'tree' : e.tag)).join();
    const plains = [shape(plain), shape({ ...plain, wp: [], sf: [0, 0.4, 30, 7, 0, 0] }), shape({ ...plain, wp: [] })];
    z.exec([{ k: 'del', id: 'fow' }]);
    return { ok, bent, gw, plains };
  });
  assert.ok(r.ok);
  assert.deepEqual(r.plains, ['path', 'path', 'tree'], 'a plain formula bends under a lens and under a surface noise');
  for (const list of [r.bent, r.gw]) {
    assert.ok(list.length > 0, 'the outline is drawn');
    for (const [w, d] of list) { assert.ok(Math.abs(w - 1.2) < 0.01, `outline ${w} px, expected 1.2`); assert.ok(d > 0 && d < 12, `dash ${d} px`); }
  }
});

// (like a group's lens: the mask cuts after the surface, as drawn; a mask of a group inside the selection bends)
test('a surface lens put on a masked group leaves that group\'s own mask alone; an inner group\'s mask gets it', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, SU = await import('./editor/surface-ui.js'), L = z.S.doc.layers[0].id, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const st = { layer: L, stroke: '#1e1e1e', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1 };
    z.exec([
      { k: 'add', o: { ...st, id: 'smr', type: 'rect', x: 100, y: 100, w: 300, h: 200, z: 5e6, group: 'smK' } },
      { k: 'add', o: { ...st, id: 'smm', type: 'ellipse', x: 150, y: 120, w: 200, h: 160, z: 5e6 + 1, group: 'smK', mask: 'in' } },
      { k: 'add', o: { ...st, id: 'smr2', type: 'rect', x: 500, y: 100, w: 300, h: 200, z: 5e6 + 2, group: 'smG/smH' } },
      { k: 'add', o: { ...st, id: 'smm2', type: 'ellipse', x: 550, y: 120, w: 200, h: 160, z: 5e6 + 3, group: 'smG/smH', mask: 'in' } },
      { k: 'add', o: { ...st, id: 'smq', type: 'rect', x: 820, y: 100, w: 60, h: 200, z: 5e6 + 4, group: 'smG' } },
    ]);
    const sf = (ids) => ids.map((k) => (z.S.doc.objects[k].sf || []).length);
    z.select(['smr', 'smm']); await wait(100); SU.applySurface('noise');
    const own = sf(['smr', 'smm']);
    z.select(['smr2', 'smm2', 'smq']); await wait(100); SU.applySurface('dew');
    const inner = sf(['smr2', 'smm2', 'smq']);
    z.exec(['smr', 'smm', 'smr2', 'smm2', 'smq'].map((id) => ({ k: 'del', id })));
    return { own, inner };
  });
  assert.deepEqual(r, { own: [6, 0], inner: [6, 6, 6] });
});

// (Daniel, 2026-12-07: every way of turning something into shapes keeps its lens, pattern noise and surface)
test('conversions to shapes keep the pattern noise, the surface and the lens', async () => {
  const r = await page.evaluate(async () => {
    const z = window.zibzo, SO = await import('./editor/shape-options.js'), O = await import('./editor/ops.js'), T = await import('./editor/tiling.js'), B = await import('./boolean.js'), Sh = await import('./shared.js'), L = z.S.doc.layers[0].id;
    const wp = [2, 2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0.2], sf = [0, 0.4, 40, 7, 3, 4];
    const st = { layer: L, stroke: '#1e1e1e', fill: '#ffd43b', sw: 2, dash: 'solid', op: 1, hcol: '#c92a2a' };
    const fx = { hatch: 'weave', hgap: 10, hsd: 5, pnz: 0.5, png: 30, sf, wp };
    z.exec([
      { k: 'add', o: { ...st, ...fx, id: 'cvT', type: 'text', x: 40, y: 60, size: 80, text: 'Ab', z: 6e6 } },
      { k: 'add', o: { ...st, ...fx, id: 'cvR', type: 'rect', x: 40, y: 200, w: 200, h: 120, z: 6e6 + 1 } },
      { k: 'add', o: { ...st, id: 'cvP', type: 'rect', x: 300, y: 200, w: 200, h: 120, z: 6e6 + 2, sf, wp } },
      { k: 'dset', p: { t_cvt: { g: 'p4m', a: 60 } } },
      { k: 'add', o: { ...st, id: 'cvk', type: 'rect', tl: 'cvt', x: 4, y: 4, w: 22, h: 14, z: 1 } },
      { k: 'add', o: { ...st, id: 'cvG', type: 'rect', x: 40, y: 360, w: 200, h: 120, z: 6e6 + 3, hatch: 'tile', htl: 'cvt', pnz: 0.5 } },
      { k: 'add', o: { ...st, id: 'cvH', type: 'rect', x: 300, y: 360, w: 200, h: 120, z: 6e6 + 4, hatch: 'tile', htl: 'cvt', pnz: 0.5, sf } },
    ]);
    await Sh.textOutlinesReady(z.S.doc);
    const out = {}, lb = Sh.localBox(z.S.doc.objects.cvT);
    // text to shapes: pattern, its noise and seed, the lens (carried) and the surface, its field kept in place
    const letters = (await SO.textShapeOps(z.S.doc.objects.cvT, true)).filter((op) => op.k === 'add').map((op) => op.o);
    out.text = letters.length === 2 && letters.every((q) => q.pnz === 0.5 && q.png === 30 && q.hsd === 5 && q.gw?.length === 1 && q.sf?.length === 6 && Math.abs(q.sf[4] - (3 + q.x - lb.x)) < 0.02);
    // Convert to shape: with a pattern the lens stays (baked, the pattern would go straight); without, it is baked,
    // and the surface stays on the curve either way (once: it was baked in and kept too)
    z.exec(O.curveOps(z.S.doc.objects.cvR)); z.exec(O.curveOps(z.S.doc.objects.cvP));
    const R = z.S.doc.objects.cvR, P = z.S.doc.objects.cvP;
    out.keeps = [R.type, R.wp.length, R.sf.length, R.pnz];
    out.baked = [P.type, (P.wp || []).length, P.sf.length, P.nodes.length > 24];
    // Tiling to shapes: the tiling's noise goes on the copies as a surface noise; a surface noise on the shape does
    const paper = await B.loadPaper(), copies = (id) => T.explodeOps(z.S.doc.objects[id], paper).ops.filter((op) => op.k === 'add' && op.o.fill !== 'none').map((op) => op.o);
    const g = copies('cvG'), h = copies('cvH');
    out.tiling = [g.length > 3 && g.every((q) => q.sf?.[0] === 0 && q.sf[1] === 0.5), h.length > 3 && h.every((q) => q.sf?.[1] === 0.4 && q.sf[3] === 7)];
    z.exec(Object.keys(z.S.doc.objects).filter((k) => /^cv/.test(k)).map((id) => ({ k: 'del', id })));
    return out;
  });
  assert.deepEqual(r, { text: true, keeps: ['bezier', 10, 6, 0.5], baked: ['bezier', 0, 6, true], tiling: [true, true] });
});

test('a .zibzo file opened from the computer (installed app, launchQueue) loads as its own drawing', async () => {
  // the manifest asks the system to send .zibzo files to the installed app
  const manifest = await (await fetch(url + 'manifest.webmanifest')).json();
  const exts = (manifest.file_handlers || []).flatMap((h) => Object.values(h.accept || {}).flat());
  assert.ok(exts.includes('.zibzo'), 'manifest file_handlers should accept .zibzo');
  // a drawing file with two rectangles, as "zibzo file (to open again)" writes it
  const text = await page.evaluate(() => {
    const doc = structuredClone(window.zibzo.S.doc);
    const layer = doc.layers[0].id, rect = { type: 'rect', layer, y: 10, w: 50, h: 40, stroke: '#1e1e1e', fill: '#ffd43b', sw: 2 };
    doc.objects = { la1: { ...rect, id: 'la1', x: 10, z: 1 }, la2: { ...rect, id: 'la2', x: 90, z: 2 } };
    return JSON.stringify({ format: 'zibzo-drawing', version: 1, doc });
  });
  // the page cannot be launched as an installed app here: a stand-in launchQueue (defineProperty, since
  // Chromium has a built-in one that ignores assignment) hands the file over as the system would
  const p2 = await page.context().newPage();
  p2.on('pageerror', (e) => problems.push(`JavaScript error (launch page): ${e.message}`));
  await p2.addInitScript((t) => {
    Object.defineProperty(window, 'launchQueue', { configurable: true, value: {
      setConsumer(fn) {
        if (location.search.includes('room=')) return; // only the launch page (start screen) gets the file
        setTimeout(() => fn({ files: [{ kind: 'file', name: 'from-finder.zibzo', getFile: async () => new File([t], 'from-finder.zibzo') }] }), 50);
      },
    } });
  }, text);
  await p2.goto(url + '?mode=local');
  await p2.waitForURL(/room=from-finder/, { timeout: 15000 });
  await p2.waitForFunction(() => window.zibzo && window.zibzo.S.online && Object.keys(window.zibzo.S.doc.objects).length === 2, null, { timeout: 15000 });
  await p2.close();
});

test('imports SVG, xfig and PDF drawings as editable shapes (bundled pdf.js)', async () => {
  const fs = await import('node:fs');
  const dir = new URL('../unit/import/', import.meta.url);
  const files = ['sample.svg', 'sample.fig', 'latex-formula.pdf', 'shapes-gradient-image.pdf'].map((n) => ({ n, b: fs.readFileSync(new URL(n, dir)).toString('base64') }));
  await open('?room=smoke-import&mode=local');
  const got = await page.evaluate(async (list) => {
    const C = await import('./editor/clipboard.js'), z = window.zibzo, out = {};
    for (const { n, b } of list) {
      const before = new Set(Object.keys(z.S.doc.objects)), levels = z.S.doc.layers.length;
      const bin = atob(b), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      await C.insertFiles([new File([u], n)], { x: 300, y: 300 });
      const made = Object.values(z.S.doc.objects).filter((o) => !before.has(o.id));
      out[n] = { types: made.map((o) => o.type), texts: made.filter((o) => o.type === 'text').map((o) => o.text), grads: made.filter((o) => o.grad && o.grad !== 'none').length, groups: new Set(made.map((o) => (o.group || '').split('/')[0])).size, images: made.filter((o) => o.type === 'image' && z.S.doc.images?.[o.img]).length, newLevels: z.S.doc.layers.slice(levels).length && z.S.doc.layers.filter((l) => /^xfig depth/.test(l.name)).map((l) => l.name), levels: new Set(made.map((o) => o.layer)).size };
    }
    // one undo takes the xfig drawing's levels away with its objects
    const O = await import('./editor/ops.js');
    const n = z.S.doc.layers.length;
    for (let i = 0; i < 3; i++) O.undo();
    out.undone = { levels: n - z.S.doc.layers.length, objects: Object.keys(z.S.doc.objects).length };
    // zibzo's own PDF (bundled pdf.js 4): background + pattern + line come back as one shape with its hatching
    const { toPDF } = await import('./export.js'), { cleanDoc } = await import('./shared.js');
    const pdf = toPDF(cleanDoc({ v: 1, layers: [{ id: 'a', name: 'L', visible: true, locked: false }], objects: { h: { id: 'h', type: 'ellipse', layer: 'a', x: 0, y: 0, w: 90, h: 60, stroke: '#1e1e1e', fill: '#ffd43b', hatch: 'diag1', hcol: '#e03131', hgap: 12, sw: 2, dash: 'solid', z: 1 } } }), {});
    const before = new Set(Object.keys(z.S.doc.objects));
    await C.insertFiles([new File([Uint8Array.from(pdf, (c) => c.charCodeAt(0))], 'hatch.pdf')], { x: 300, y: 300 });
    out.hatch = Object.values(z.S.doc.objects).filter((o) => !before.has(o.id)).map((o) => [o.type, o.fill, o.hatch, o.hcol, o.stroke]);
    return out;
  }, files);
  assert.ok(got['sample.svg'].types.length >= 10 && got['sample.svg'].grads >= 2, JSON.stringify(got['sample.svg']));
  assert.equal(got['sample.svg'].groups, 1, 'one group');
  assert.ok(got['sample.fig'].types.length >= 12, JSON.stringify(got['sample.fig']));
  assert.deepEqual(got['sample.fig'].newLevels, ['xfig depth 50', 'xfig depth 40'], 'xfig depths become levels');
  assert.equal(got['sample.fig'].levels, 2);
  assert.equal(got['sample.svg'].levels, 1);
  assert.deepEqual(got.hatch, [['ellipse', '#ffd43b', 'diag1', '#e03131', '#1e1e1e']], 'zibzo PDF with a pattern comes back as one shape');
  assert.deepEqual(got.undone, { levels: 2, objects: Object.keys({}).length + got['sample.svg'].types.length }, 'one undo per file, levels included');
  assert.deepEqual(got['latex-formula.pdf'].texts, ['Text', 'red', 'end']);
  assert.ok(got['latex-formula.pdf'].types.filter((t) => t === 'bezier').length >= 4, 'formula outlines');
  const rl = got['shapes-gradient-image.pdf'];
  assert.ok(rl.types.includes('rect') && rl.types.includes('ellipse') && rl.types.includes('line'), JSON.stringify(rl));
  assert.equal(rl.grads, 1, 'gradient from a shading');
  assert.equal(rl.images, 1, 'image');
  assert.deepEqual(rl.texts, ['Report Lab']);
});

test('Vectorize: an image becomes a group of shapes over it, in a Web Worker, with one undo', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const before = await count();
  await page.evaluate(async () => {
    const z = window.zibzo, layer = z.S.doc.layers[z.S.doc.layers.length - 1].id;
    const c = document.createElement('canvas'); c.width = 160; c.height = 100;
    const g = c.getContext('2d');
    g.fillStyle = '#fafafa'; g.fillRect(0, 0, 160, 100);
    g.fillStyle = '#c92a2a'; g.beginPath(); g.arc(50, 50, 35, 0, 7); g.fill();
    g.fillStyle = '#1864ab'; g.fillRect(100, 20, 45, 60);
    z.exec([{ k: 'img', id: 'vecimg1', im: { d: c.toDataURL('image/png'), w: 160, h: 100 } },
      { k: 'add', o: { id: 'vecI', type: 'image', layer, img: 'vecimg1', x: -600, y: -400, w: 320, h: 200, rot: 10, stroke: 'none', sw: 2, z: 5e6 } }]);
    z.select([]); z.select(['vecI']);
    const st = await import('/editor/state.js'); st.fitView();
  });
  await settle();
  await tap('Vectorize…');
  await page.waitForSelector('#vecDialog[open]');
  await page.click('#vecDialog [data-mode="color"]');
  await page.waitForFunction(() => /2 shapes/.test(document.querySelector('#vecDialog .vecinfo').textContent), null, { timeout: 15000 });
  assert.equal(await page.locator('#vecDialog svg path').count(), 2, 'preview: the disk and the rectangle');
  await page.click('#vecDialog [data-do="ok"]');
  await page.waitForFunction(() => !document.querySelector('#vecDialog[open]'), null, { timeout: 15000 });
  await settle();
  const made = await page.evaluate(() => Object.values(window.zibzo.S.doc.objects).filter((o) => o.id !== 'vecI' && o.group && o.grot === 10));
  assert.equal(made.length, 2, JSON.stringify(made.map((o) => o.type)));
  const near = (a, b) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 4);
  const fills = made.map((o) => o.fill).sort();
  assert.ok(near(fills[0], '#1864ab') && near(fills[1], '#c92a2a'), `the picture's colors: ${fills}`);
  assert.ok(made.some((o) => o.type === 'rect'), 'the rectangle stays a rectangle');
  assert.equal(await count(), before + 3, 'the image is kept under them');
  await page.keyboard.press('Control+z');
  await settle();
  assert.equal(await count(), before + 1, 'one undo takes the shapes away');
});

test('no console errors from start to finish', () => {
  assert.deepEqual(problems, []);
});
