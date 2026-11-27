const { open, shot } = require('./lib.cjs');
const fs = require('fs');
(async () => {
  const { b, p } = await open({ dpr: 4, vp: { width: 1000, height: 900 }, q: '&mode=local' });
  await p.keyboard.type('?');
  await p.waitForTimeout(500);
  const rows = await p.$$eval('#helpButtons .hbtn', rs => rs.map(r => ({ name: r.querySelector('b').textContent, text: r.querySelector('div').textContent.slice(r.querySelector('b').textContent.length).trim() })));
  fs.writeFileSync(__dirname + '/help-local.json', JSON.stringify(rows, null, 1));
  const icons = await p.$$('#helpButtons .hbtn svg');
  fs.mkdirSync(__dirname + '/../icons-new', { recursive: true });
  for (let i = 0; i < icons.length; i++) await icons[i].screenshot({ path: __dirname + '/../icons-new/' + rows[i].name.replace(/[^A-Za-z0-9]+/g, '_') + '.png' });
  console.log(rows.length);
  await b.close();
})();
