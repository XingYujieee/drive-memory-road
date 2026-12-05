// node bake_rooms.mjs OUTDIR(runtime/drive/terrain): rooms.png (8 m: R nearest room, G second, B boundary distance / 2 m),
// roomdist_a.png / roomdist_b.png (16 m: per room, distance outside it / 8 m; rooms 1-4, 5-7), region.png (16 m: ground tint / 2, A red-rock share)
import fs from 'node:fs'; import {createRequire} from 'node:module';
import { ST, dists } from './rooms.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const sharp = createRequire(ROOT + '/tools/package.json')('sharp');
const out = process.argv[2], X0 = -1792, Y0 = -1280;
// regional palette (linear multipliers on the ground and the roadside vegetation), red-rock share of the cliffs
export const REGION = {
  ST01: { tint: [1.00, 0.82, 0.62], red: 0.3 },   // pasture: as before round 9
  ST02: { tint: [1.10, 0.84, 0.56], red: 1.0 },   // Gansu desert: warm gold
  ST03: { tint: [0.78, 0.96, 0.82], red: 0.0 },   // Yunnan: cool green
  ST04: { tint: [1.08, 0.84, 0.50], red: 0.2 },   // Beijing: autumn gold
  ST05: { tint: [0.76, 0.94, 0.62], red: 0.1 },   // Nanjing: deep green
  ST06: { tint: [1.16, 0.80, 0.50], red: 0.9 },   // Egypt: hot amber
  ST07: { tint: [0.84, 0.88, 0.90], red: 0.0 },   // Shanghai: blue-grey
};
async function save(name, w, h, px) { await sharp(Buffer.from(px), { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 9 }).toFile(out + '/' + name); console.log(name, w, h, (fs.statSync(out + '/' + name).size / 1024).toFixed(0), 'KiB'); }
{ const C = 8, w = 448, h = 320, px = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) {
    const d = dists(X0 + (x + 0.5) * C, Y0 + (h - 1 - r + 0.5) * C), o = (r * w + x) * 4;
    const ord = d.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    px[o] = ord[0][1] * 36; px[o + 1] = ord[1][1] * 36; px[o + 2] = Math.min(255, (ord[1][0] - ord[0][0]) / 2 / 2); px[o + 3] = 255;
  }
  await save('rooms.png', w, h, px); }
{ const C = 16, w = 224, h = 160, a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4), g = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) {
    const d = dists(X0 + (x + 0.5) * C, Y0 + (h - 1 - r + 0.5) * C), m = Math.min(...d), o = (r * w + x) * 4;
    const out = d.map((v) => Math.min(255, Math.round((v - m) / 2 / 8)));
    a.set([out[0], out[1], out[2], out[3]], o); b.set([out[4], out[5], out[6], 0], o);
    let ws = 0, t = [0, 0, 0], red = 0;
    d.forEach((v, i) => { const k = Math.exp(-((v - m) / 2) / 45); ws += k; const R = REGION[ST[i].id]; for (let c = 0; c < 3; c++) t[c] += k * R.tint[c]; red += k * R.red; });
    g.set([...t.map((v) => Math.round(v / ws * 127.5)), Math.round(red / ws * 255)], o);
  }
  // region.png kept for the CPU (roadside tint)
  await save('region.png', w, h, g);
  // one atlas for the shaders (one texture unit): [rooms 1-4 | rooms 5-7 | region], 16 m cells
  // round 11: a fourth tile, the ranges' long shadows for the noon / dusk / afternoon suns (bake_far.mjs sunshade.png, 8 m → 16 m)
  const sh = new Uint8Array(w * h * 4).fill(255);
  if (fs.existsSync(WORK + '/sunshade.png')) { const { data, info } = await sharp(WORK + '/sunshade.png').resize(w, h, { kernel: 'linear' }).raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) sh[i * 4 + c] = data[i * info.channels + c]; }
  const at = new Uint8Array(4 * w * h * 4);
  for (let r = 0; r < h; r++) for (const [t, src] of [[0, a], [1, b], [2, g], [3, sh]]) at.set(src.subarray(r * w * 4, (r + 1) * w * 4), (r * 4 * w + t * w) * 4);
  await save('roomatlas.png', 4 * w, h, at); }
fs.writeFileSync(out + '/rooms.json', JSON.stringify({ note: 'round 9: rooms baked by .work tools bake_rooms.mjs; index = manifest order', ids: ST.map((s) => s.id), rooms: { cell_m: 8, x0: X0, y0: Y0, w: 448, h: 320, index_scale: 36, b_unit_m: 2 }, atlas: { file: 'roomatlas.png', cell_m: 16, tile_w: 224, h: 160, tiles: ['distance outside rooms 1-4 (8 m units)', 'rooms 5-7', 'region tint x 0.5, A red-rock share', 'sun reaching the ground: noon, dusk, afternoon (round 11)'], unit_m: 8 }, region: REGION }, null, 1));
