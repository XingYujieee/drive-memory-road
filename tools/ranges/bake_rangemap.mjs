// Round 11 · node bake_rangemap.mjs DESIGNDIR OUT.png : what the ground shader and the range vegetation need to know
// about the ranges, 4 m grid (as relief.png), row 0 = north, RGBA8:
//   R  range height above the ground as drawn before the ranges (0-170 m → 0-255; carved stage-1 hills 0)
//   G  where water ran in the erosion (gullies: log of the flow, 0-255)
//   B  where sediment settled (scree, talus, fans at the toe)
//   A  convexity of the final surface (crests, outcrops, ledge lips: > 128; hollows < 128)
import fs from 'node:fs'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const sharp = createRequire(ROOT + '/tools/package.json')('sharp');
const [dir, out] = process.argv.slice(2), { NX, NY, S } = JSON.parse(fs.readFileSync(dir + '/h1.json'));
const N = NX * NY, F = new Float32Array(fs.readFileSync(dir + '/ridge.f32').buffer.slice(0)), H = new Float32Array(fs.readFileSync(dir + '/h1.f32').buffer.slice(0));
const mb = fs.readFileSync(dir + '/masks.bin'), FLOW = new Float32Array(mb.buffer.slice(mb.byteOffset, mb.byteOffset + N * 4)), DEP = new Float32Array(mb.buffer.slice(mb.byteOffset + N * 4, mb.byteOffset + N * 8));
const px = Buffer.alloc(N * 4), sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
let fmax = 0; for (let k = 0; k < N; k++) fmax = Math.max(fmax, FLOW[k]);
const lf = Math.log(1 + fmax * 0.25);
for (let y = 1; y < NY - 1; y++) for (let x = 1; x < NX - 1; x++) {
  const k = y * NX + x, o = ((NY - 1 - y) * NX + x) * 4;
  // convexity over 8 m (two cells): positive on crests and lips
  const lap = (H[k - 2 >= 0 ? k - 2 : k] + H[k + 2] + H[k - 2 * NX > 0 ? k - 2 * NX : k] + H[Math.min(N - 1, k + 2 * NX)] - 4 * H[k]) / (4 * S * S) * -1;
  px[o] = Math.round(Math.min(1, Math.max(0, F[k]) / 170) * 255);
  px[o + 1] = Math.round(Math.min(1, Math.log(1 + FLOW[k]) / lf) * 255);
  px[o + 2] = Math.round(Math.min(1, Math.sqrt(DEP[k]) / 2.5) * 255);
  px[o + 3] = Math.round(Math.min(1, Math.max(0, 0.5 + lap * 6)) * 255);
}
await sharp(px, { raw: { width: NX, height: NY, channels: 4 } }).png({ compressionLevel: 9, palette: false }).toFile(out);
console.log(out, NX, NY, (fs.statSync(out).size / 1024).toFixed(0), 'KiB');
