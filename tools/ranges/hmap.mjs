// Global height grid (Blender world, 4 m) = exported tiles + Land.adjust, as the browser draws it.
// node hmap.mjs OUT.f32  → Float32 (NX x NY, row 0 = south), plus OUT.json meta
import fs from 'node:fs';
import { Land } from './landnode.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const D = ROOT; const man = JSON.parse(fs.readFileSync(D + '/world_manifest.json')), routes = JSON.parse(fs.readFileSync(D + '/export/routes.json'));
const fetchOK = async (u) => new Response(fs.readFileSync(u));
const src = fs.readFileSync(D + '/runtime/drive/util.js', 'utf8').match(/export async function decodePNG[\s\S]*?\n}\n/)[0].replace('export ', '');
const decodePNG = (await import('data:text/javascript;base64,' + Buffer.from('const fetchOK=async(u)=>{const r=await fetch(u);return r};\n' + src + '\nexport {decodePNG};').toString('base64'))).decodePNG;
const land = await new Land().init(routes, man.stations);
const X0 = -1792, Y0 = -1280, S = 4, NX = 897, NY = 641, H = new Float32Array(NX * NY).fill(NaN), RAW = new Float32Array(NX * NY).fill(NaN);
for (const s of man.stations) {
  const st = JSON.parse(fs.readFileSync(D + '/' + s.lod_assets + 'station.json'));
  for (const t of st.tiles) {
    const { data } = await decodePNG(new URL('file://' + ROOT + '/' + s.lod_assets + t.file));
    const n = t.samples, unit = t.size_m / (n - 1), [a, b, c, d] = t.valid_samples, [z0, z1] = t.z_range_m;
    for (let iy = b; iy <= d; iy++) for (let ix = a; ix <= c; ix++) {
      const x = s.origin[0] + t.xy_local[0] + ix * unit, y = s.origin[1] + t.xy_local[1] + iy * unit;
      const gx = Math.round((x - X0) / S), gy = Math.round((y - Y0) / S); if (gx < 0 || gy < 0 || gx >= NX || gy >= NY) continue;
      const h = z0 + data[iy * n + ix] / 65535 * (z1 - z0), k = gy * NX + gx;
      RAW[k] = h; H[k] = land.ground(x, y, h);
    }
  }
}
let miss = 0; for (let i = 0; i < H.length; i++) if (isNaN(H[i])) { miss++; H[i] = 40; RAW[i] = 40; }
const out = process.argv[2];
fs.writeFileSync(out, Buffer.from(H.buffer)); fs.writeFileSync(out.replace('.f32', '_raw.f32'), Buffer.from(RAW.buffer));
fs.writeFileSync(out.replace('.f32', '.json'), JSON.stringify({ X0, Y0, S, NX, NY }));
let lo = 1e9, hi = -1e9; for (const v of H) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
console.log('grid', NX, NY, 'missing', miss, 'z', lo.toFixed(1), hi.toFixed(1));
