import fs from 'node:fs';
import { ST, dists } from './rooms.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const routes = JSON.parse(fs.readFileSync(ROOT + '/export/routes.json'));
const out = [];
for (const r of routes) { let last = null, s = 0;
  for (let i = 0; i < r.points.length; i++) { const p = r.points[i]; if (i) s += Math.hypot(p[0] - r.points[i - 1][0], p[1] - r.points[i - 1][1]);
    const d = dists(p[0], p[1]), q = d.indexOf(Math.min(...d));
    if (last !== null && q !== last) out.push({ route: r.id, s: Math.round(s), from: ST[last].id, to: ST[q].id });
    last = q; } }
console.log(out); fs.writeFileSync(WORK + '/crossings.json', JSON.stringify(out, null, 1));
