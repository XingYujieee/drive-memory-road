// node video.cjs OUTDIR [--secs=600] [--base=URL] : the manual-style drive (human.js), recorded; OUTDIR/drive.webm + result.json
const {chromium} = require(__dirname + '/../../../tools/node_modules/playwright-core');
const fs = require('fs');
const H = process.env.CHROME_HEADLESS;                                  // a chrome-headless-shell binary (Playwright's)
const a = process.argv.slice(2), opt = Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const i = x.indexOf('='); return i < 0 ? [x.slice(2), '1'] : [x.slice(2, i), x.slice(i + 1)]; }));
const out = a.find(x => !x.startsWith('--')), secs = +(opt.secs || 600);
(async () => {
  fs.mkdirSync(out, {recursive: true});
  const b = await chromium.launch({executablePath: H, headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist']});
  const ctx = await b.newContext({viewport: {width: 1280, height: 720}, recordVideo: {dir: out, size: {width: 1280, height: 720}}});
  const p = await ctx.newPage(); const logs = [];
  p.on('pageerror', e => logs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') logs.push(m.text().slice(0, 200)); });
  await p.goto(`${opt.base || 'http://127.0.0.1:8765/runtime/drive/'}?intro=off&q=high`, {timeout: 180000});
  await p.waitForFunction(() => window.__drive?.ready, null, {timeout: 240000, polling: 500});
  for (const f of ['lib.js', 'crashlib.js', 'human.js']) await p.addScriptTag({content: fs.readFileSync(__dirname + '/' + f, 'utf8')});
  await p.evaluate(() => window.L.init());
  const tour = ['ST01_ST02', 'ST02_ST06', '-ST01_ST06', 'ST01_ST07', '-ST05_ST07', '-ST04_ST05', '-ST03_ST04', '-ST01_ST03'];
  const res = await p.evaluate(([secs, tour]) => window.L.human({ secs, tour }), [secs, tour]);
  res.logs = [...new Set(logs)].slice(0, 10);
  fs.writeFileSync(out + '/result.json', JSON.stringify(res, null, 1));
  const v = p.video(); await ctx.close(); fs.renameSync(await v.path(), out + '/drive.webm');
  console.log(JSON.stringify({ secs: res.secs, counts: res.counts, stopsLegit: res.stopsLegit, stopsPhantom: res.stopsPhantom, safety: res.safety, logs: res.logs }));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
