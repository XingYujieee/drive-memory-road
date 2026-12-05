// node bake_relief.mjs DESIGNDIR OUT.png : ridge field (m) → 16-bit PNG in centimetres + 30 m, row 0 = north
import fs from 'node:fs'; import { png16 } from './png16.mjs';
const [dir, out] = process.argv.slice(2), { NX, NY } = JSON.parse(fs.readFileSync(dir + '/h1.json'));
const F = new Float32Array(fs.readFileSync(dir + '/ridge.f32').buffer.slice(0)), u = new Uint16Array(NX * NY);
for (let r = 0; r < NY; r++) for (let x = 0; x < NX; x++) u[r * NX + x] = Math.min(65535, Math.max(0, Math.round((F[(NY - 1 - r) * NX + x] + 30) * 100)));     // round 11: +30 m bias (the stage-1 hills are carved)
const b = png16(NX, NY, u); fs.writeFileSync(out, b); console.log(out, NX, NY, (b.length / 1024).toFixed(0), 'KiB');
