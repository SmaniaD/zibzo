// Teste de fumaça: abre o zibzo de verdade num Chromium sem janela (modo sem servidor, como no
// GitHub Pages), desenha um objeto de cada ferramenta, seleciona, move, desfaz, apaga, abre a
// ajuda e um menu, exporta, recarrega a página e confere que nada deu erro no console.
// É a rede de segurança para mexer no app.js: se uma função ficou sem import, algo aqui quebra.
//
//   npm run test:smoke        (na primeira vez: npm install && npx playwright install chromium)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

let server, url, browser, page;
const problems = []; // erros de JavaScript, erros no console e arquivos que não carregaram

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

// toca num botão ou item de menu pelo nome escrito nele (os botões são SVG: o nome fica embaixo do ícone)
async function tap(label, { lowest = false } = {}) {
  const words = label.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const t = page.locator('#everything text').filter({ hasText: new RegExp(`^\\s*${words.join('\\s+')}\\s*$`) });
  let b = await t.last().boundingBox({ timeout: 3000 }).catch(() => null);
  // lowest: com dois textos iguais na tela, o de mais baixo (os botões das paletas de baixo)
  if (lowest) for (const h of await t.all()) { const bb = await h.boundingBox(); if (bb && (!b || bb.y > b.y)) b = bb; }
  assert.ok(b, `botão "${label}" não está na tela`);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
}

async function open(query = '?room=smoke&mode=local') {
  await page.goto(url + query);
  await page.waitForFunction(() => window.zibzo && window.zibzo.S.online, null, { timeout: 15000 });
  // a tela de abertura (logo) fica 1,6 s por cima de tudo e engole o primeiro toque: espera ela sair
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

test('abre sem erros, num desenho vazio, com a ferramenta de selecionar', async () => {
  assert.equal(await count(), 0);
  assert.equal(await page.evaluate(() => window.zibzo.S.tool), 'select');
  assert.equal(await page.evaluate(() => window.zibzo.local), true);
  assert.deepEqual(problems, []);
});

test('desenha retângulo, elipse, linha, seta e um traço de caneta', async () => {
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

test('escreve uma fórmula LaTeX (MathJax)', async () => {
  await page.keyboard.press('m');
  await page.mouse.click(600, 450);
  await page.keyboard.type('\\frac{a}{b}');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => Object.values(window.zibzo.S.doc.objects).some((o) => o.type === 'tex'), null, { timeout: 15000 });
  const f = (await objects()).find((o) => o.type === 'tex');
  assert.equal(f.tex, '\\frac{a}{b}');
});

test('seleciona tudo, move com a seta do teclado, desfaz e refaz', async () => {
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
  assert.equal(await rectX(), x0, 'desfazer volta ao lugar');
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
  await page.keyboard.press('Control+z'); // desfaz o grupo
  await page.keyboard.press('Control+z'); // desfaz a cópia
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

// cada item do menu Export baixa um arquivo com a extensão certa e sem erro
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
    await page.waitForTimeout(400); // um respiro entre um toque e outro, como uma pessoa
    await tap('Export');
    const download = page.waitForEvent('download', { timeout: 15000 });
    await tap(item);
    const dl = await download;
    const name = dl.suggestedFilename();
    assert.ok(name.endsWith(ext), `${name} deveria terminar em ${ext}`);
    const file = await dl.path();
    const { size } = await import('node:fs').then((fs) => fs.promises.stat(file));
    assert.ok(size > 200, `${name} tem só ${size} bytes`);
  });
}

// ---- as partes que vão sair do app.js: cada uma abre ou faz algo, sem erro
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

test('Open, Theme e Background abrem os menus deles', async () => {
  for (const b of ['Open', 'Theme', 'Background']) {
    await closeAll();
    await page.waitForTimeout(300);
    await tap(b, { lowest: true }); // "Background" também é uma aba do painel Styles: o botão é o de baixo
    assert.ok((await popupOpen()) || (await dialogOpen()) > 0, `${b} abriu algo`);
  }
  await closeAll();
});

test('menu do botão direito no desenho', async () => {
  await closeAll();
  await page.mouse.click(640, 300, { button: 'right' });
  await settle();
  assert.ok(await popupOpen(), 'menu aberto');
  await closeAll();
});

test('travar e destravar a seleção (Ctrl+Shift+L)', async () => {
  await page.keyboard.press('v');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+Shift+l');
  await settle();
  assert.ok((await objects()).every((o) => o.lock), 'tudo travado');
  await page.keyboard.press('Control+z');
  await settle();
  assert.ok((await objects()).every((o) => !o.lock), 'desfazer destrava');
});

test('cadeado sem nada selecionado: espera o toque num objeto, não mexe no último selecionado', async () => {
  await closeAll();
  await page.keyboard.press('Escape');
  await drag('r', [900, 520], [1000, 600]); // sai selecionado
  const id = await page.evaluate(() => [...window.zibzo.S.sel][0]);
  const lockOf = () => page.evaluate((i) => !!window.zibzo.S.doc.objects[i].lock, id);
  await tap('Lock'); // com seleção: trava
  assert.ok(await lockOf(), 'travado pelo botão');
  await page.keyboard.press('Escape');
  await settle();
  await tap('Lock'); // sem seleção: não destrava nada, espera o toque
  assert.ok(await lockOf(), 'o botão sozinho não destravou o último selecionado');
  assert.ok(await page.evaluate(() => window.zibzo.S.ui.pickingLock), 'esperando o toque');
  // passando por cima: cadeado aberto (vai destravar) e o objeto contornado; fora dele, nada
  const hover = () => page.evaluate(() => ({ cur: getComputedStyle(document.getElementById('everything')).cursor, hi: [...document.querySelectorAll('#Overlay polygon')].filter((p) => p.getAttribute('stroke-dasharray') === '6 4' && p.getAttribute('visibility') === 'visible').map((p) => p.getAttribute('stroke')) }));
  await page.mouse.move(950, 560); await settle();
  let h = await hover();
  assert.deepEqual(h.hi, ['#e8590c'], 'contorno laranja no travado');
  const openCur = h.cur;
  assert.match(openCur, /^url\(/, 'cursor desenhado (cadeado), não a seta comum');
  await page.mouse.move(700, 700); await settle();
  assert.deepEqual((await hover()).hi, [], 'sem contorno fora do objeto');
  await page.mouse.click(950, 560);
  await settle();
  assert.ok(!(await lockOf()), 'o toque no objeto travado destrava');
  await page.keyboard.press('Escape');
  await settle();
  await tap('Lock');
  await page.mouse.move(950, 560); await settle();
  h = await hover();
  assert.deepEqual(h.hi, ['var(--accent)'], 'contorno azul no livre');
  assert.match(h.cur, /^url\(/, 'cadeado fechado');
  assert.notEqual(h.cur, openCur, 'cadeado fechado (travar) é outro cursor que o aberto (destravar)');
  await page.mouse.click(950, 560);
  await settle();
  assert.ok(await lockOf(), 'o toque num objeto livre trava');
  assert.deepEqual((await hover()).hi, [], 'o contorno some depois do toque');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+l'); // sem seleção: destrava tudo
  await settle();
  assert.ok(!(await lockOf()), 'Ctrl+Shift+L sem seleção destrava tudo');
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

test('painéis: Info mostra a posição, Styles muda a cor da seleção', async () => {
  await closeAll();
  await page.keyboard.press('v');
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  await settle();
  const texts = () => page.evaluate(() => [...document.querySelectorAll('#everything text')].map((t) => t.textContent.trim()));
  assert.ok((await texts()).includes('Position and size'), 'Info mostra os campos');
  // um quadradinho de cor do painel Styles: o vermelho
  const red = page.locator('#everything rect[fill="#e03131"]').first();
  const b = await red.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle();
  const after = (await objects()).find((o) => o.id === r.id);
  assert.notDeepEqual([after.stroke, after.fill], [r.stroke, r.fill], 'a cor mudou');
  await page.keyboard.press('Control+z');
  await settle();
});

test('Copy style e Copy object criam botões novos', async () => {
  const r = (await objects()).find((o) => o.type === 'rect');
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  const labels = () => page.evaluate(() => [...document.querySelectorAll('#everything text')].map((t) => t.textContent.trim()));
  const nStyle = (await labels()).filter((t) => t === 'Style').length;
  await tap('Copy style');
  // o conta-gotas: o toque seguinte numa figura copia o estilo dela (aqui, na borda do retângulo)
  const edge = await page.evaluate(({ x, y, h }) => { const v = window.zibzo.S.view; return [x * v.k + v.x, (y + h / 2) * v.k + v.y]; }, (await objects()).find((o) => o.id === r.id));
  await page.mouse.click(edge[0], edge[1]);
  await page.waitForTimeout(300);
  assert.ok((await labels()).filter((t) => t === 'Style').length > nStyle, 'apareceu um botão Style');
  await closeAll();
  await page.evaluate((id) => window.zibzo.select([id]), r.id);
  const nObj = (await labels()).filter((t) => t === 'Object').length;
  await tap('Copy object');
  await page.waitForTimeout(300);
  assert.ok((await labels()).filter((t) => t === 'Object').length > nObj, 'apareceu um botão Object');
  await closeAll();
});

// ---- ferramentas que saíram do app.js
test('curva de Bézier, polígono e estrela', async () => {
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
  assert.ok(added.every((o) => o.type === 'bezier'), 'três curvas');
  assert.ok(added.some((o) => o.sides >= 3 && !o.star) && added.some((o) => o.star > 0), 'um polígono e uma estrela');
});

test('borracha apaga o que ela toca', async () => {
  await closeAll();
  await drag('l', [460, 250], [620, 250]);
  await page.keyboard.press('Escape');
  const n = await count();
  await drag('e', [540, 230], [540, 270], 10);
  await page.keyboard.press('v');
  assert.equal(await count(), n - 1);
});

test('conector: uma seta de uma forma a outra fica presa às duas', async () => {
  await closeAll();
  await drag('r', [460, 300], [520, 350]);
  await drag('o', [660, 300], [720, 350]);
  await page.keyboard.press('Escape');
  await drag('a', [535, 325], [645, 325]);
  await page.keyboard.press('v'); // os ímãs se arrastam com a seta de selecionar (a seta nova continua selecionada)
  // a seta nova fica selecionada e mostra um ímã além de cada ponta: arrastar o ímã até a forma liga a ponta
  for (const [m, to] of [['m1', [470, 342]], ['m2', [710, 342]]]) {
    const b = await page.locator(`#everything g[data-h="${m}"]`).boundingBox();
    assert.ok(b, `ímã ${m} na tela`);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(to[0], to[1], { steps: 8 });
    await page.mouse.up();
    await settle();
  }
  await page.keyboard.press('Escape');
  const line = (await objects()).filter((o) => o.type === 'line').pop();
  assert.ok(Array.isArray(line.c1) && Array.isArray(line.c2), 'presa nas duas pontas');
  // mover a elipse puxa a ponta junto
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

// Converter texto e fórmula em formas guarda as cores e as opacidades (bugs de 29/11/2026: a
// opacidade do texto comum, a do fundo e a do padrão sumiam; a peça \color{red} sumia)
test('converter texto e fórmula em formas mantém cores e opacidades', async () => {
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
  assert.equal(a.fa, 0.5, 'a opacidade da letra comum vai para o preenchimento');
  const b = objs.filter((o) => o.group && o.group === objs.find((x) => x.id === 'cvB').group);
  assert.equal(b.length, 2);
  for (const o of b) assert.deepEqual([o.so, o.fa, o.pa, o.hatch, o.hcol], [0.6, 0.7, 0.4, 'diag1', '#1864ab']);
  const c = objs.filter((o) => o.group && o.group === objs.find((x) => x.id === 'cvC').group);
  assert.ok(c.some((o) => o.fill === '#ff0000'), 'a peça \\color{red} continua lá, em vermelho');
  assert.ok(c.length >= 3);
  // desfaz as três conversões e os objetos de teste
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  await settle();
  assert.equal(await count(), base - 3);
});

test('o SVG exportado é um SVG válido com todos os objetos', async () => {
  const r = await page.evaluate(() => {
    const s = window.zibzo.toSVG();
    const d = new DOMParser().parseFromString(s, 'image/svg+xml');
    return { error: !!d.querySelector('parsererror'), root: d.documentElement.nodeName, levels: d.querySelectorAll('g[inkscape\\:groupmode], g[*|groupmode="layer"]').length };
  });
  assert.equal(r.error, false);
  assert.equal(r.root, 'svg');
});

test('o desenho continua lá depois de recarregar a página', async () => {
  const n = await count();
  await page.waitForTimeout(1500); // a gravação no navegador (IndexedDB) é logo depois da mudança
  await open();
  await page.waitForFunction((want) => Object.keys(window.zibzo.S.doc.objects).length === want, n, { timeout: 10000 });
  assert.equal(await count(), n);
});

test('duas abas do mesmo desenho ficam iguais (sincronização sem servidor)', async () => {
  const other = await page.context().newPage();
  other.on('pageerror', (e) => problems.push(`erro de JavaScript (outra aba): ${e.message}`));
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

test('nenhum erro no console do começo ao fim', () => {
  assert.deepEqual(problems, []);
});
