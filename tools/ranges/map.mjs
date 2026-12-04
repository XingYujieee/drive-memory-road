// node map.mjs H.f32 OUT.png [extra.json]: hillshade + height tint, routes, station cores, landmarks
import fs from 'node:fs'; import {createRequire} from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const req = createRequire(ROOT + '/tools/package.json'); const sharp = req('sharp');
const D = ROOT;
const [f, out, extra] = process.argv.slice(2), meta = JSON.parse(fs.readFileSync(f.replace(/(_raw)?\.f32$/, '.json').replace('_relief', '')));
const {X0, Y0, S, NX, NY} = meta, Hh = new Float32Array(fs.readFileSync(f).buffer.slice(0));
const man = JSON.parse(fs.readFileSync(D + '/world_manifest.json')), routes = JSON.parse(fs.readFileSync(D + '/export/routes.json'));
const img = Buffer.alloc(NX * NY * 3);
const h = (x, y) => Hh[Math.min(NY - 1, Math.max(0, y)) * NX + Math.min(NX - 1, Math.max(0, x))];
for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
  const dx = (h(x + 1, y) - h(x - 1, y)) / (2 * S), dy = (h(x, y + 1) - h(x, y - 1)) / (2 * S);
  const n = [-dx, -dy, 1], l = Math.hypot(...n), sh = Math.max(0, (-n[0] * 0.5 + n[1] * 0.5 + n[2] * 0.7) / l / 1.0);
  const z = h(x, y), t = Math.min(1, Math.max(0, (z - 20) / 280));
  const base = [90 + 140 * t, 110 + 110 * t, 80 + 120 * t];
  const o = ((NY - 1 - y) * NX + x) * 3; for (let c = 0; c < 3; c++) img[o + c] = Math.min(255, base[c] * (0.35 + 0.75 * sh));
}
const put = (wx, wy, col, r = 1) => { const gx = Math.round((wx - X0) / S), gy = Math.round((wy - Y0) / S);
  for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const x = gx + a, y = gy + b; if (x < 0 || y < 0 || x >= NX || y >= NY) continue; const o = ((NY - 1 - y) * NX + x) * 3; img[o] = col[0]; img[o + 1] = col[1]; img[o + 2] = col[2]; } };
for (const r of routes) for (const p of r.points) put(p[0], p[1], [255, 255, 255], 0);
const COL = {ST01: [80, 220, 80], ST02: [255, 200, 40], ST03: [80, 160, 255], ST04: [255, 140, 0], ST05: [40, 200, 160], ST06: [255, 80, 40], ST07: [200, 80, 255]};
for (const s of man.stations) { put(s.origin[0], s.origin[1], COL[s.id], 4); for (let a = 0; a < 360; a += 2) put(s.origin[0] + 200 * Math.cos(a * Math.PI / 180), s.origin[1] + 200 * Math.sin(a * Math.PI / 180), COL[s.id], 0); }
if (extra) for (const [sid, pts] of Object.entries(JSON.parse(fs.readFileSync(extra)))) for (const p of pts) put(p[0], p[1], COL[sid] || [255, 0, 0], 1);
// 500 m grid ticks
for (let x = -1500; x <= 1500; x += 500) for (let y = -1000; y <= 1000; y += 500) put(x, y, [0, 0, 0], 1);
await sharp(img, {raw: {width: NX, height: NY, channels: 3}}).png().toFile(out);
