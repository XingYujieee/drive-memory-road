// node crash.cjs OUT.json [--st=ST01,...] [--n=20] [--seed=1] [--shots=DIR] [--q=high] [--w=1280 --h=720]
const {chromium} = require(__dirname + '/../../../tools/node_modules/playwright-core');
const fs = require('fs');
const H = process.env.CHROME_HEADLESS;                                  // a chrome-headless-shell binary (Playwright's)
const a = process.argv.slice(2), opt = Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const i = x.indexOf('='); return i < 0 ? [x.slice(2), '1'] : [x.slice(2, i), x.slice(i + 1)]; }));
const out = a.find(x => !x.startsWith('--')), STS = (opt.st || 'ST01,ST02,ST03,ST04,ST05,ST06,ST07').split(','), N = +(opt.n || 20);
(async () => {
  const b = await chromium.launch({executablePath: H, headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist']});
  const all = {};
  for (const sid of STS) {
    const ctx = await b.newContext({viewport: {width: +(opt.w || 1280), height: +(opt.h || 720)}}); const p = await ctx.newPage(); const logs = [];
    p.on('pageerror', e => logs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') logs.push(m.text().slice(0, 200)); });
    await p.goto(`${opt.base || 'http://127.0.0.1:8765/runtime/drive/'}?intro=off&q=${opt.q || 'high'}`, {timeout: 180000});
    await p.waitForFunction(() => window.__drive?.ready, null, {timeout: 240000, polling: 500});
    for (const f of ['lib.js', 'crashlib.js']) await p.addScriptTag({content: fs.readFileSync(__dirname + '/' + f, 'utf8')});
    await p.evaluate((h) => { window.L.holdOnFail = h; return window.L.init(); }, !!opt.hold);
    const o = await p.evaluate((sid) => { const e = window.__drive.world.entries.find((x) => x.r.id === sid); return [e.origin.x, e.origin.z]; }, sid);
    await p.evaluate(([x, z]) => window.L.place(x + 8, z + 8, 0, { settle: 4000 }), o);
    const tg = await p.evaluate(([sid, n, seed, f]) => window.L.targets(sid, n, seed, f), [sid, N, +(opt.seed || 1) + sid.charCodeAt(3), opt.filter || null]);
    console.log(sid, 'targets', tg.n, 'of meshes', tg.meshes, 'instances', tg.inst);
    const res = [];
    for (const [i, t] of tg.list.entries()) { if (opt.only && !opt.only.split(',').includes(String(i))) continue;
      const r = await p.evaluate((t) => window.L.ramTest(t), t); if (r.held) await p.waitForTimeout(300); r.t = { kind: t.kind, name: t.name, c: t.c.map((v) => +v.toFixed(1)) }; res.push(r);
      const bad = (r.inc || []).map((x) => x.type + ':' + (x.what || x.dT || '')).join(' ');
      console.log(' ', sid, i, t.kind, t.name.slice(0, 34), r.skip || `vmax ${r.vmax} end ${r.dEnd} climb ${r.climb} stop ${r.stop ? r.stop.ahead : '-'}`, bad ? 'FAIL ' + bad : 'ok');
      if (bad && opt.shots) { if (r.held) { await p.screenshot({path: `${opt.shots}/${sid}_${String(i).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 70}); await p.evaluate(() => { window.__drive.driver.frozen = false; }); continue; } fs.mkdirSync(opt.shots, {recursive: true}); await p.screenshot({path: `${opt.shots}/${sid}_${String(i).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 70}); }
    }
    all[sid] = { targets: tg, res, logs: [...new Set(logs)].slice(0, 5) };
    await ctx.close();
    fs.writeFileSync(out, JSON.stringify(all, null, 1));
  }
  const sum = {}; for (const [sid, v] of Object.entries(all)) { const s = sum[sid] = { rams: v.res.filter((r) => !r.skip).length }; for (const r of v.res) for (const i of r.inc || []) s[i.type] = (s[i.type] || 0) + 1; }
  console.log('SUMMARY', JSON.stringify(sum));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
