// rooms (round 9): a point belongs to the station whose origin or landmarks are nearest (minus a weight),
// so a station's whole landmark cluster (ST07's Pudong skyline, ST06's pyramids, ST02's Danxia) is inside its room
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const D = ROOT; const man = JSON.parse(fs.readFileSync(D + '/world_manifest.json'));
const plan = JSON.parse(fs.readFileSync(WORK + '/landmarks_plan.json'));
export let W = { ST01: 0, ST02: 0, ST03: 0, ST04: 40, ST05: 0, ST06: 0, ST07: 0 };
export const ST = man.stations.map((s) => {
  const key = [[s.origin[0], s.origin[1]]];
  for (const [x, y] of plan[s.id] || []) if (Math.hypot(x - s.origin[0], y - s.origin[1]) < 1300) key.push([x, y]);
  // thin the key points to one per 40 m
  const seen = new Set(), pts = key.filter(([x, y]) => { const k = Math.round(x / 40) + ',' + Math.round(y / 40); if (seen.has(k)) return false; seen.add(k); return true; });
  return { id: s.id, x: s.origin[0], y: s.origin[1], pts };
});
export function setW(w) { W = { ...W, ...w }; }
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; }
export const fbm = (x, y, o = 4) => { let s = 0, a = 1, t = 0; for (let i = 0; i < o; i++) { s += vnoise(x * 2 ** i + i * 17.1, y * 2 ** i - i * 9.7) * a; t += a; a *= 0.5; } return s / t; };
export const ridged = (x, y, o = 4) => { let s = 0, a = 1, t = 0; for (let i = 0; i < o; i++) { s += (1 - Math.abs(2 * vnoise(x * 2 ** i + i * 31.3, y * 2 ** i + i * 5.9) - 1)) * a; t += a; a *= 0.5; } return s / t; };
/** the room boundaries meander: rooms are evaluated at a warped point */
export const warp = (x, y) => [x + 70 * (fbm(x / 260 + 11, y / 260) - 0.5) * 2, y + 70 * (fbm(x / 260, y / 260 + 23) - 0.5) * 2];
/** all seven room distances at (x, y) (warped) */
export function dists(x, y) { const [wx, wy] = warp(x, y); return ST.map((s) => dist(s, wx, wy)); }
export function dist(s, x, y) { let d = 1e9; for (const [px, py] of s.pts) d = Math.min(d, (px - x) ** 2 + (py - y) ** 2); return Math.sqrt(d) - W[s.id]; }
export function room(x, y) {
  let a = 1e9, b = 1e9, ia = -1, ib = -1;
  for (let i = 0; i < ST.length; i++) { const d = dist(ST[i], x, y); if (d < a) { b = a; ib = ia; a = d; ia = i; } else if (d < b) { b = d; ib = i; } }
  return { i: ia, j: ib, b: (b - a) / 2 };
}
if (process.argv[1]?.endsWith('/rooms.mjs')) {
  const routes = JSON.parse(fs.readFileSync(D + '/export/routes.json'));
  if (process.argv[2]) setW(JSON.parse(process.argv[2]));
  console.log(ST.map((s) => s.id + ':' + s.pts.length).join(' '));
  for (const r of routes) {
    const seq = []; let last = -1;
    for (const p of r.points) { const q = room(p[0], p[1]).i; if (q !== last) { seq.push(ST[q].id.slice(2)); last = q; } }
    const bad = seq.some((s) => !r.id.includes('ST' + s));
    console.log(r.id.padEnd(10), seq.join(' → '), bad ? '  ✗' : '');
  }
}
