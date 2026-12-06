// node run.cjs 'QUERY' SCRIPT.js [--w=1280 --h=720 --dpr=1 --video=DIR --base=URL --args=JSON]
// Opens the drive page, waits until ready, runs SCRIPT.js (an async function body; `A` = args, `L` = lib.js) and prints its JSON result.
const {chromium} = require(__dirname + '/../../../tools/node_modules/playwright-core');
const fs = require('fs');
const H = process.env.CHROME_HEADLESS;                                  // a chrome-headless-shell binary (Playwright's)
const a = process.argv.slice(2), opt = Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const i = x.indexOf('='); return i < 0 ? [x.slice(2), '1'] : [x.slice(2, i), x.slice(i + 1)]; }));
const [q, file] = a.filter(x => !x.startsWith('--'));
(async () => {
  const b = await chromium.launch({executablePath: H, headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist']});
  const ctx = await b.newContext({viewport: {width: +(opt.w || 1280), height: +(opt.h || 720)}, deviceScaleFactor: +(opt.dpr || 1), ...(opt.video ? {recordVideo: {dir: opt.video, size: {width: +(opt.w || 1280), height: +(opt.h || 720)}}} : {})});
  const p = await ctx.newPage(); const logs = [];
  p.on('pageerror', e => logs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') logs.push('ERR ' + m.text().slice(0, 300)); if (m.text().startsWith('@')) console.log(m.text()); });
  await p.goto((opt.base || 'http://127.0.0.1:8765/runtime/drive/') + q, {timeout: 180000});
  await p.waitForFunction(() => window.__drive?.ready, null, {timeout: 240000, polling: 500});
  for (const f of ['lib.js', 'crashlib.js', ...(opt.inject ? opt.inject.split(',') : [])]) await p.addScriptTag({content: fs.readFileSync(__dirname + '/' + f, 'utf8')});
  const code = fs.readFileSync(file, 'utf8');
  const res = await p.evaluate(async ({code, args}) => { const f = new Function('A', 'L', 'return (async () => {' + code + '})()'); return await f(args, window.L); }, {code, args: opt.args ? JSON.parse(opt.args) : {}});
  if (opt.shot) await p.screenshot({path: opt.shot, type: 'jpeg', quality: 80});
  console.log(JSON.stringify(res, null, 0));
  if (logs.length) console.log('LOGS', JSON.stringify([...new Set(logs)].slice(0, 8)));
  await ctx.close(); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
