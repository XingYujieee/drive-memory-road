// Round 11 · node bake_far.mjs DESIGNDIR runtime/drive/terrain
//   DESIGNDIR/sunshade.png  8 m, RGB (packed into the room atlas's tile 3 by bake_rooms.mjs): how much of the sun reaches the ground for the noon, dusk and afternoon suns (the
//                 phases' sun directions, env/phases.json), ray-marched over the final heights (h1, 4 m) up to
//                 3 km toward the sun with a soft edge: the ranges' long shadows beyond the cascaded shadow maps
//                 (whose reach is 260-600 m), so a low sun lays the ranges' shadows across the valleys
//   farbase.png   64 m, 16-bit: the lowest ground under each 64 m cell minus 3 m (cm, + 100 m), the far land's
//                 inner part (intro overview: under the stations' tiles, filling any gap between them)
import fs from 'node:fs'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import { png16 } from './png16.mjs';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const sharp = createRequire(ROOT + '/tools/package.json')('sharp');
const [dir, out] = process.argv.slice(2), { X0, Y0, S, NX, NY } = JSON.parse(fs.readFileSync(dir + '/h1.json'));
const H = new Float32Array(fs.readFileSync(dir + '/h1.f32').buffer.slice(0));
const P = JSON.parse(fs.readFileSync(ROOT + '/runtime/drive/env/phases.json')).phases;
const hAt = (x, y) => { const fx = (x - X0) / S, fy = (y - Y0) / S; if (fx < 0 || fy < 0 || fx >= NX - 1 || fy >= NY - 1) return -1e9;
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * NX + i; return H[k] * (1 - u) * (1 - v) + H[k + 1] * u * (1 - v) + H[k + NX] * (1 - u) * v + H[k + NX + 1] * u * v; };
const C = 8, w = 448, h = 320, px = Buffer.alloc(w * h * 3);
const SUNS = [1, 2, 4].map((ix) => P[ix].sun.dir);
for (const [c, d] of SUNS.entries()) {
  const hl = Math.hypot(d[0], d[1]), ux = d[0] / hl, uy = d[1] / hl, tanE = d[2] / hl;
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) {
    const wx = X0 + (x + 0.5) * C, wy = Y0 + (h - 1 - r + 0.5) * C, z0 = hAt(wx, wy) + 1.5;
    let vis = 1;
    for (let t = 6; t < 3000; t += t < 200 ? 4 : t < 800 ? 8 : 16) {
      const g = hAt(wx + ux * t, wy + uy * t); if (g < -1e8) break;
      const e = (z0 + t * tanE) - g;                                   // ray above the ground by e metres
      vis = Math.min(vis, Math.max(0, Math.min(1, (e + 1.5) / (2.5 + t * 0.006))));   // softer with distance (penumbra)
      if (vis <= 0) break;
    }
    px[(r * w + x) * 3 + c] = Math.round(vis * 255);
  }
  console.log('sun', ['noon', 'dusk', 'afternoon'][c], 'elevation', (Math.atan(tanE) * 180 / Math.PI).toFixed(1));
}
await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 9 }).toFile(dir + '/sunshade.png');      // packed into the room atlas by bake_rooms.mjs
// far land base: 64 m cells over the world rectangle (57 x 41 nodes)
const FW = 57, FH = 41, F = new Uint16Array(FW * FH);
for (let r = 0; r < FH; r++) for (let x = 0; x < FW; x++) {
  const cx = -1792 + x * 64, cy = 1280 - r * 64; let m = 1e9;
  // the whole span to the next node, so the bilinear surface stays below the ground everywhere
  for (let dy = -64; dy <= 64; dy += 4) for (let dx = -64; dx <= 64; dx += 4) { const g = hAt(cx + dx, cy + dy); if (g > -1e8) m = Math.min(m, g); }
  if (m > 1e8) m = 40;
  F[r * FW + x] = Math.max(0, Math.round((m - 3 + 100) * 100));
}
fs.writeFileSync(out + '/farbase.png', png16(FW, FH, F));
// the exact ground along the world's edge (16 m), so the far land carries a range that runs off the edge on outward
const edge = { step: 16, south: [], north: [], west: [], east: [] }, E = (x, y) => { const g = hAt(Math.max(-1791, Math.min(1791, x)), Math.max(-1279, Math.min(1279, y))); return +(g > -1e8 ? g : 40).toFixed(1); };
for (let x = -1792; x <= 1792; x += 16) { edge.south.push(E(x, -1280)); edge.north.push(E(x, 1280)); }
for (let y = -1280; y <= 1280; y += 16) { edge.west.push(E(-1792, y)); edge.east.push(E(1792, y)); }
fs.writeFileSync(out + '/faredge.json', JSON.stringify(edge));
console.log('sunshade.png', (fs.statSync(dir + '/sunshade.png').size / 1024).toFixed(0), 'KiB; farbase.png', fs.statSync(out + '/farbase.png').size, 'B');
