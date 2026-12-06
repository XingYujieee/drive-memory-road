// node perf.cjs OUT.json [--secs=120] [--base=URL] [--w=1728 --h=1117 --dpr=2] [--extra=&x] [--capped]
// The autopilot tour on the desktop profile of a MacBook (1728 x 1117 points, DPR 2). By default Chrome runs without its
// frame-rate limit and vsync (as a 120 Hz ProMotion panel lets rAF run as fast as the page can render), so the page's
// own frame cap is what limits it. Per second: frames rendered, GPU ms (timer query), draw calls and triangles per pass
// (main view, shadow maps, water mirror, sky-occlusion map), programs, render-target memory. Whole run: average
// system power from the battery controller's PowerTelemetryData (no sudo; on AC it meters the system load) and the
// GPU's 'Device Utilization %' from ioreg.
const {chromium} = require(__dirname + '/../../../tools/node_modules/playwright-core');
const {execSync} = require('child_process'); const fs = require('fs');
const H = process.env.CHROME_HEADLESS;                                  // a chrome-headless-shell binary (Playwright's)
const a = process.argv.slice(2), opt = Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const i = x.indexOf('='); return i < 0 ? [x.slice(2), '1'] : [x.slice(2, i), x.slice(i + 1)]; }));
const out = a.find(x => !x.startsWith('--')), secs = +(opt.secs || 120);
const tele = () => { const s = execSync('ioreg -rn AppleSmartBattery').toString(); const g = (k) => +(s.match(new RegExp('"' + k + '"=(\\d+)')) || [0, 0])[1]; return { load: g('AccumulatedSystemLoad'), n: g('SystemLoadAccumulatorCount') }; };
const gpuUtil = () => { const s = execSync('ioreg -r -d 1 -c IOAccelerator').toString(); return +(s.match(/"Device Utilization %"=(\d+)/) || [0, 0])[1]; };
(async () => {
  const args = ['--use-angle=metal', '--ignore-gpu-blocklist']; if (!opt.capped) args.push('--disable-frame-rate-limit', '--disable-gpu-vsync');
  const b = await chromium.launch({executablePath: H, headless: true, args});
  const ctx = await b.newContext({viewport: {width: +(opt.w || 1728), height: +(opt.h || 1117)}, deviceScaleFactor: +(opt.dpr || 2)});
  const p = await ctx.newPage(); const logs = []; p.on('pageerror', e => logs.push(e.message)); p.on('console', m => { if (m.type() === 'error') logs.push(m.text().slice(0, 200)); });
  await p.goto(`${opt.base || 'http://127.0.0.1:8765/runtime/drive/'}?auto&intro=off${opt.extra || ''}`, {timeout: 180000});
  await p.waitForFunction(() => window.__drive?.ready && window.__drive.stats, null, {timeout: 240000, polling: 500});
  await p.evaluate(() => {
    const D = window.__drive, R = D.renderer, info = R.info, P = window.__pass = {}, tgt = () => { const t = R.getRenderTarget(); return t === null ? 'screen' : t === D.R.target ? 'main' : t.__name || (t.width + 'x' + t.height); };
    const rr = R.render.bind(R); R.render = (sc, cam) => { const k = tgt(), c0 = info.render.calls, t0 = info.render.triangles; rr(sc, cam); const q = P[k] ??= { calls: 0, tris: 0 }; q.calls += info.render.calls - c0; q.tris += info.render.triangles - t0; };
    const sm = R.shadowMap, sr = sm.render.bind(sm); sm.render = (...x) => { const c0 = info.render.calls, t0 = info.render.triangles; sr(...x); const q = P.shadow ??= { calls: 0, tris: 0 }; q.calls += info.render.calls - c0; q.tris += info.render.triangles - t0; };
    window.__frames = 0; const loopR = D.R.render; D.R.render = (...x) => { window.__frames++; return loopR(...x); };
  });
  await p.waitForTimeout(3000);
  if (opt.blur) await p.evaluate(() => window.dispatchEvent(new Event('blur')));          // the window loses focus: the page should stop rendering
  const t0 = tele(), rows = [], util = []; await p.evaluate(() => { window.__frames = 0; for (const k of Object.keys(window.__pass)) delete window.__pass[k]; });
  for (let s = 0; s < secs; s++) {
    await p.waitForTimeout(1000); util.push(gpuUtil());
    const r = await p.evaluate(() => { const D = window.__drive, f = window.__frames || 1, P = window.__pass, o = { fps: window.__frames, gpu: D.R.gpuMs?.() ?? D.stats.gpuMs, programs: D.renderer.info.programs.length, rt: D.gpuMem().targets, scale: D.R.scale?.() ?? null, ratio: D.renderer.getPixelRatio() };
      for (const [k, v] of Object.entries(P)) o[k] = { calls: Math.round(v.calls / f), tris: Math.round(v.tris / f) };
      o.total = { calls: Object.entries(P).reduce((a, [k, v]) => a + (k === 'shadow' ? 0 : v.calls), 0) / f | 0, tris: Object.entries(P).reduce((a, [k, v]) => a + (k === 'shadow' ? 0 : v.tris), 0) / f | 0 };
      o.near = D.world.nearest(D.physics.car.pose(1).p).entry.r.id;
      window.__frames = 0; for (const k of Object.keys(P)) delete P[k]; return o; });
    rows.push(r);
  }
  const t1 = tele(), watts = (t1.load - t0.load) / Math.max(1, t1.n - t0.n) / 1000;
  const avg = (f) => rows.reduce((s, r) => s + (f(r) || 0), 0) / rows.length, max = (f) => Math.max(...rows.map((r) => f(r) || 0));
  const sum = { secs, fps: +avg((r) => r.fps).toFixed(1), fpsMin: Math.min(...rows.map((r) => r.fps)), gpuMs: +avg((r) => r.gpu).toFixed(2), gpuMsMax: +max((r) => r.gpu).toFixed(2),
    calls: Math.round(avg((r) => r.total.calls)), callsMax: max((r) => r.total.calls), tris: Math.round(avg((r) => r.total.tris)), trisMax: max((r) => r.total.tris),
    programs: max((r) => r.programs), rtMiB: max((r) => r.rt), ratio: rows.at(-1).ratio, scale: rows.at(-1).scale, systemW: +watts.toFixed(1), gpuUtil: +(util.reduce((a, b) => a + b, 0) / util.length).toFixed(0),
    byPass: Object.fromEntries(['main', 'shadow', 'screen', ...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => /x|water|occ/.test(k))))].map((k) => [k, { calls: Math.round(avg((r) => r[k]?.calls)), tris: Math.round(avg((r) => r[k]?.tris)) }])) };
  fs.writeFileSync(out, JSON.stringify({ sum, rows, logs }, null, 1));
  console.log(JSON.stringify(sum));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
