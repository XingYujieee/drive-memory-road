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
/** the room boundaries meander: rooms are evaluated at a warped point. Round 11: a second, long warp (±WARP_L m
    over ~900 m) bends the boundaries (and so the ranges on them) out of the straight bisectors between stations,
    which read from the air as straight radial walls */
export const WARP_L = +(process.env.WARP_L ?? 210);
export const warp = (x, y) => {
  const lx = WARP_L * (fbm(x / 900 + 3.3, y / 900 - 1.7, 3) - 0.5) * 2.4, ly = WARP_L * (fbm(x / 900 - 8.1, y / 900 + 4.4, 3) - 0.5) * 2.4;
  const mx = 85 * (fbm(x / 430 - 5.2, y / 430 + 2.6, 3) - 0.5) * 2.2, my = 85 * (fbm(x / 430 + 6.9, y / 430 - 3.1, 3) - 0.5) * 2.2;
  return [x + lx + mx + 70 * (fbm(x / 260 + 11, y / 260) - 0.5) * 2, y + ly + my + 70 * (fbm(x / 260, y / 260 + 23) - 0.5) * 2];
};
/** round 11: local weights that move a pass along its road to where the road faces the next station's landmark
    (the reveal at the gorge mouth): station `id` gains `w` m within `r` of (x, y) (unwarped world) */
export let SHIFT = fs.existsSync(ROOT + '/tools/ranges/passes.json') && !process.env.NOSHIFT ? JSON.parse(fs.readFileSync(ROOT + '/tools/ranges/passes.json')).shift : [];
export function setShift(s) { SHIFT = s; }
let shiftAt = null;
/** all seven room distances at (x, y) (warped) */
export function dists(x, y) { const [wx, wy] = warp(x, y); shiftAt = [x, y]; const r = ST.map((s) => dist(s, wx, wy)); shiftAt = null; return r; }
function bump(id) { if (!shiftAt) return 0; let b = 0; for (const s of SHIFT) if (s.id === id) b += s.w * Math.exp(-((shiftAt[0] - s.x) ** 2 + (shiftAt[1] - s.y) ** 2) / (s.r * s.r)); return b; }
export function dist(s, x, y) { let d = 1e9; for (const [px, py] of s.pts) d = Math.min(d, (px - x) ** 2 + (py - y) ** 2); return Math.sqrt(d) - W[s.id] - bump(s.id); }
/** room at a warped point (wx, wy); (ux, uy): the unwarped point, for the local pass shifts */
export function room(x, y, ux, uy) {
  let a = 1e9, b = 1e9, ia = -1, ib = -1;
  shiftAt = ux === undefined ? null : [ux, uy];
  for (let i = 0; i < ST.length; i++) { const d = dist(ST[i], x, y); if (d < a) { b = a; ib = ia; a = d; ia = i; } else if (d < b) { b = d; ib = i; } }
  shiftAt = null;
  return { i: ia, j: ib, b: (b - a) / 2 };
}
if (process.argv[1]?.endsWith('/rooms.mjs')) {
  const routes = JSON.parse(fs.readFileSync(D + '/export/routes.json'));
  if (process.argv[2]) setW(JSON.parse(process.argv[2]));
  console.log(ST.map((s) => s.id + ':' + s.pts.length).join(' '));
  for (const r of routes) {
    const seq = []; let last = -1;
    let s = 0, at = [];
    for (let i = 0; i < r.points.length; i++) { const p = r.points[i]; if (i) s += Math.hypot(p[0] - r.points[i - 1][0], p[1] - r.points[i - 1][1]);
      const [wx, wy] = warp(p[0], p[1]), q = room(wx, wy, p[0], p[1]).i; if (q !== last) { seq.push(ST[q].id.slice(2)); if (last !== -1) at.push(Math.round(s)); last = q; } }
    const bad = seq.some((s) => !r.id.includes('ST' + s)) || seq.length !== 2;
    console.log(r.id.padEnd(10), seq.join(' → '), 'at', at.join(','), bad ? '  ✗' : '');
  }
}
