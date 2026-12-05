// The ranges between the stations (round 9): each station is a room; ranges along the room boundaries,
// crest heights solved from sightlines, gorges where the roads cross, then sculpted (meandering crests,
// spurs, droplet erosion: gullies and fans; sandstone ledges toward the deserts) and slope-limited to 1.9.
// Every road viewpoint (10 m apart, eye 4 m up) to every landmark point of a station that is not an end
// of that road must be blocked where a ridge may stand (not in hero foreground wedges, object footprints,
// the 140 m around a station, or a road's gorge). What cannot be blocked is left to the room haze (glsl.js).
// Round 11:
//   · the boundaries bend (rooms.mjs: a second, long warp) and each pass sits where its road, 20-40 m past the
//     crest, faces the next station's landmark (passes.mjs); a broad notch from the middle of each reveal keeps
//     the landmark in view, framed by the gorge's shoulders
//   · spurs and their branches off the crests (kept out of each road's view of its own stations), a 5x5 erosion
//     brush (gullies, not speckle), the stage-1 hills carved too (relief carries a 30 m bias), hero caps squash a
//     range instead of cutting it to the cap's cone, wandering gorge walls, regional rock (Gansu beds, Egypt
//     benches, Yunnan tors, Beijing crags, Nanjing soft hills); FLOW / DEP from the erosion for the ground shader
// Pipeline (RANGES_WORK, default ../.work/ranges; all heights Blender world metres, 4 m grid):
//   node tools/drive_footprints.mjs $RANGES_WORK/footprints.json      object footprints (round 8)
//   node tools/ranges/lmpts.mjs $RANGES_WORK/landmarks.json            landmark points per station (+ _plan.json)
//   node tools/ranges/hmap.mjs $RANGES_WORK/h0.f32                     the ground as drawn before the ranges
//   node tools/ranges/passes.mjs                                       → passes.json (round 11: where each pass is)
//   node tools/ranges/design.mjs                                       → ridge.f32, h1.f32, masks.bin, reveals.json
//   node tools/ranges/bake_relief.mjs $RANGES_WORK runtime/drive/terrain/relief.png
//   node tools/ranges/bake_rangemap.mjs $RANGES_WORK runtime/drive/terrain/rangemap.png     (round 11)
//   node tools/ranges/bake_far.mjs $RANGES_WORK runtime/drive/terrain  sunshade (work), farbase.png, faredge.json (round 11)
//   node tools/ranges/bake_rooms.mjs runtime/drive/terrain             rooms.png, roomatlas.png (+ long shadows), region.png, rooms.json
//   node tools/ranges/crossings.mjs                                     where each road changes room (transition captures)
//   node tools/ranges/map.mjs $RANGES_WORK/h1.f32 map.png $RANGES_WORK/landmarks_plan.json   hillshade check
import fs from 'node:fs';
import { ST, room, dist, fbm, ridged, warp } from './rooms.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const D = ROOT, OUT = process.argv[2] || WORK;
const man = JSON.parse(fs.readFileSync(D + '/world_manifest.json')), routes = JSON.parse(fs.readFileSync(D + '/export/routes.json'));
const meta = JSON.parse(fs.readFileSync(WORK + '/h0.json')), { X0, Y0, S, NX, NY } = meta;
const H0 = new Float32Array(fs.readFileSync(WORK + '/h0.f32').buffer.slice(0));
const LMK = JSON.parse(fs.readFileSync(WORK + '/landmarks.json'));
const foot = JSON.parse(fs.readFileSync(WORK + '/footprints.json'));
const N = NX * NY, idx = (gx, gy) => gy * NX + gx;
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- grids: room label / boundary distance, route distance, protection ----------
const RI = new Int8Array(N), RJ = new Int8Array(N), RB = new Float32Array(N);
for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { const x = X0 + gx * S, y = Y0 + gy * S, [wx, wy] = warp(x, y), r = room(wx, wy, x, y), k = idx(gx, gy); RI[k] = r.i; RJ[k] = r.j; RB[k] = r.b; }
const DR = new Float32Array(N).fill(1e4), RZ = new Float32Array(N);
for (const r of routes) for (let i = 0; i < r.points.length - 1; i++) {
  const [ax, ay, az] = r.points[i], [bx, by, bz] = r.points[i + 1], R = 320, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
  const gx0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - X0) / S)), gx1 = Math.min(NX - 1, Math.ceil((Math.max(ax, bx) + R - X0) / S));
  const gy0 = Math.max(0, Math.floor((Math.min(ay, by) - R - Y0) / S)), gy1 = Math.min(NY - 1, Math.ceil((Math.max(ay, by) + R - Y0) / S));
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
    const px = X0 + gx * S, py = Y0 + gy * S, t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / L2));
    const d = Math.hypot(px - ax - dx * t, py - ay - dy * t), k = idx(gx, gy); if (d < DR[k]) { DR[k] = d; RZ[k] = az + (bz - az) * t; }
  }
}
// protected: hero foreground wedges (to 320 m), object footprints (+25 m), a 140 m disc around each origin
const PR = new Float32Array(N);
const prot = (k, v) => { if (v > PR[k]) PR[k] = v; };
for (const s of man.stations) {
  const st = JSON.parse(fs.readFileSync(D + '/' + s.lod_assets + 'station.json')), [ox, oy] = s.origin;
  for (const c of st.cameras) {
    if (c.type === 'ORTHO') continue;
    const cx = ox + c.pos[0], cy = oy + c.pos[1], dir = Math.atan2(c.target[1] - c.pos[1], c.target[0] - c.pos[0]), half = Math.atan(c.sensor / 2 / c.lens) + 0.12;
    for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) {
      const x = X0 + gx * S - cx, y = Y0 + gy * S - cy, d = Math.hypot(x, y); if (d > 380) continue;
      let a = Math.atan2(y, x) - dir; a = Math.atan2(Math.sin(a), Math.cos(a));
      prot(idx(gx, gy), Math.min(sm(half + 0.15, half, Math.abs(a)) * sm(380, 320, d), 1));
    }
  }
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { const d = Math.hypot(X0 + gx * S - ox, Y0 + gy * S - oy); prot(idx(gx, gy), sm(190, 140, d)); }
}
const boxes0 = Object.entries(foot).flatMap(([sid, b]) => b);
for (const s of man.stations) { const st = JSON.parse(fs.readFileSync(D + '/' + s.lod_assets + 'station.json')), d = st.detail_height;
  if (d) boxes0.push([s.origin[0] + d.xy_local[0], s.origin[1] + d.xy_local[1], s.origin[0] + d.xy_local[0] + (d.shape_xy[0] - 1) * d.step_m, s.origin[1] + d.xy_local[1] + (d.shape_xy[1] - 1) * d.step_m]); }
for (const [x0, y0, x1, y1] of boxes0) {
  const gx0 = Math.max(0, Math.floor((x0 - 70 - X0) / S)), gx1 = Math.min(NX - 1, Math.ceil((x1 + 70 - X0) / S));
  const gy0 = Math.max(0, Math.floor((y0 - 70 - Y0) / S)), gy1 = Math.min(NY - 1, Math.ceil((y1 + 70 - Y0) / S));
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
    const x = X0 + gx * S, y = Y0 + gy * S, dx = Math.max(x0 - x, x - x1, 0), dy = Math.max(y0 - y, y - y1, 0);
    prot(idx(gx, gy), sm(60, 25, Math.hypot(dx, dy)));
  }
}

// hero views: inside a hero camera's view cone a range stays below 2.5 deg above its eye (the approved frames
// keep their open horizons: ST01's pasture, the river behind Pudong); a small cap grid, F <= CAP
const CAP = new Float32Array(N).fill(1e4), TAN = Math.tan(2.5 * Math.PI / 180);
for (const s of man.stations) {
  const st = JSON.parse(fs.readFileSync(D + '/' + s.lod_assets + 'station.json')), [ox, oy] = s.origin;
  for (const c of st.cameras) {
    if (c.type === 'ORTHO') continue;
    const cx = ox + c.pos[0], cy = oy + c.pos[1], cz = c.pos[2], dir = Math.atan2(c.target[1] - c.pos[1], c.target[0] - c.pos[0]), half = Math.atan(c.sensor / 2 / c.lens) + 0.1;
    for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) {
      const x = X0 + gx * S - cx, y = Y0 + gy * S - cy, d = Math.hypot(x, y); if (d < 30) continue;
      let a = Math.atan2(y, x) - dir; a = Math.atan2(Math.sin(a), Math.cos(a)); if (Math.abs(a) > half + 0.08) continue;
      const edge = sm(half + 0.08, half, Math.abs(a));                // soft side edges of the cone
      const k = idx(gx, gy), cap = Math.max(0, cz + TAN * d - H0[k]);
      CAP[k] = Math.min(CAP[k], cap + (1 - edge) * 300);
    }
  }
}

// ---------- viewpoints and landmark points ----------
const VP = [];
for (const r of routes) {
  const [A, B] = r.id.split('_'); let acc = 0, next = 0;
  for (let i = 0; i < r.points.length - 1; i++) {
    const [ax, ay, az] = r.points[i], [bx, by, bz] = r.points[i + 1], L = Math.hypot(bx - ax, by - ay);
    while (next <= acc + L) { const t = (next - acc) / (L || 1); VP.push({ r: r.id, s: next, A, B, x: ax + (bx - ax) * t, y: ay + (by - ay) * t, z: az + (bz - az) * t + 4 }); next += 10; }
    acc += L;
  }
}
const LP = [];
for (const [sid, list] of Object.entries(LMK)) {
  const o = ST.find((s) => s.id === sid);
  for (const l of list) for (const p of l.pts) LP.push({ sid, x: p[0], y: p[1], z: p[2], ox: o.x, oy: o.y, name: l.name });
}
console.log('viewpoints', VP.length, 'landmark points', LP.length);

// ---------- round 11: caps that keep views open ----------
// a soft V-shaped notch along a sightline: at distance t from the eye the ground may rise to the line minus a
// margin, plus `wall` per metre beyond a core half-width (so the cut reads as a saddle between two shoulders,
// not a slot). cap: grid of maximum ridge height (F <= cap - H0)
function notch(cap, e, p, { t0 = 12, tEnd = 30, core = (t) => 3 + 0.035 * t, margin = (t) => 1.2 + 0.004 * t, wall = 0.9 } = {}) {
  const L = Math.hypot(p.x - e.x, p.y - e.y); if (L < t0 + tEnd + 8) return;
  const ux = (p.x - e.x) / L, uy = (p.y - e.y) / L, reach = core(L) + 60;
  const xs = [e.x, p.x], ys = [e.y, p.y];
  const gx0 = Math.max(0, Math.floor((Math.min(...xs) - reach - X0) / S)), gx1 = Math.min(NX - 1, Math.ceil((Math.max(...xs) + reach - X0) / S));
  const gy0 = Math.max(0, Math.floor((Math.min(...ys) - reach - Y0) / S)), gy1 = Math.min(NY - 1, Math.ceil((Math.max(...ys) + reach - Y0) / S));
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
    const dx = X0 + gx * S - e.x, dy = Y0 + gy * S - e.y, t = dx * ux + dy * uy; if (t < t0 || t > L - tEnd) continue;
    const lat = Math.abs(dx * uy - dy * ux), c = core(t); if (lat > c + 60) continue;
    const z = e.z + (p.z - e.z) * t / L - margin(t) + Math.max(0, lat - c) * wall, k = idx(gx, gy), v = z - H0[k];
    if (v < cap[k]) cap[k] = v;
  }
}
// the reveals: 20-45 m past each pass crest (the chase camera, ~10 m behind the car, 4 m up), the next station's
// landmark is in view, framed by the gorge (passes.mjs places the crest where the road faces it)
const PASSES = JSON.parse(fs.readFileSync(D + '/tools/ranges/passes.json'));
const KEYRE = { ST01: /谷仓|木电线杆/, ST02: /丹霞 · 倾斜沉积层/, ST03: /白塔/, ST05: /紫峰|中华门/, ST06: /KHUFU|KHAFRE|MENKAURE/,
  ST07: /^东方明珠 · 468|上海中心 · 扭转|环球金融中心 · 梯|金茂大厦 · 层叠/ };
const KEYPTS = { ST04: [[752, 470, 52], [752, 520, 54], [752, 570, 54], [752, 620, 54]] };      // the ginkgo avenue's canopy along the vermilion wall
// per pass, where the station's key landmark sits out of frame (ST05 → ST07: the Pearl is ~30 deg left and high), the
// tallest Lujiazui blocks that are in frame
const KEYRE_ROUTE = { ST05_ST07: /^东方明珠 · 468|陆家嘴 · 滨水楼群\.(004|015|010|027|029|003)$/ };
// round 12: ST01 → ST03 reveals ST03's snow massif (its mountain backdrop, 5-12 km east-north-east), not the stupa: the
// road only faces the peaks before it turns north-west to the station. Skyline points of the backdrop seen from the
// reveal (.work r12 skyline.mjs), each lowered to 60% of its height above the eye so the notch shows the body of the
// mountain, not just its tips; one point on the far painted range behind it
const KEYPTS_ROUTE = { ST01_ST03: [[5121, 2919, 516], [5079, 3378, 510], [4881, 3620, 486], [4727, 3765, 455], [8070, 7041, 768], [36082, 12754, 6200]] };
function revealTargets(dest, route) {
  if (KEYPTS_ROUTE[route]) return KEYPTS_ROUTE[route].map(([x, y, z]) => ({ x, y, z, name: 'snow massif' }));
  if (KEYPTS[dest]) return KEYPTS[dest].map(([x, y, z]) => ({ x, y, z, name: 'ginkgo avenue' }));
  const re = KEYRE_ROUTE[route] ?? KEYRE[dest];
  return LMK[dest].filter((l) => re.test(l.name)).flatMap((l) => [{ x: l.pts[0][0], y: l.pts[0][1], z: l.pts[0][2], name: l.name }, { x: l.pts[1][0], y: l.pts[1][1], z: l.pts[1][2], name: l.name }]);
}
function routeAt(r, s) { let acc = 0; const P = r.points; for (let i = 0; i < P.length - 1; i++) { const L = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]); if (acc + L >= s) { const t = (s - acc) / L; return { x: P[i][0] + (P[i + 1][0] - P[i][0]) * t, y: P[i][1] + (P[i + 1][1] - P[i][1]) * t, z: P[i][2] + (P[i + 1][2] - P[i][2]) * t, hx: (P[i + 1][0] - P[i][0]) / L, hy: (P[i + 1][1] - P[i][1]) / L }; } acc += L; } return null; }
const REV = new Float32Array(N).fill(1e4), REVEALS = [];
// one broad notch per pass, seen from the middle of the reveal (crest + 32 m): over the azimuths the targets span
// (+ 3 deg), the ground stays below the sightline to the lowest target point in that direction; outside the span it
// rises at `wall` per metre of arc, so the gorge frames the view with two shoulders rather than a fan of slots
function cone(cap, e, tg, { wall = 0.55, tEnd = 40 } = {}) {
  const az = tg.map((p) => Math.atan2(p.y - e.y, p.x - e.x)), a0 = Math.atan2(e.hy, e.hx);
  const rel = az.map((a) => Math.atan2(Math.sin(a - a0), Math.cos(a - a0)));
  const lo = Math.min(...rel) - 0.05, hi = Math.max(...rel) + 0.05, Lmax = Math.max(...tg.map((p) => Math.hypot(p.x - e.x, p.y - e.y)));
  // elevation angle of the sightline per azimuth bin (lowest target point in reach of that bin)
  const NB = 64, el = new Float32Array(NB).fill(1e9), bin = (r) => Math.min(NB - 1, Math.max(0, Math.round((r - lo) / (hi - lo) * (NB - 1))));
  tg.forEach((p, i) => { const L = Math.hypot(p.x - e.x, p.y - e.y), g = (p.z - e.z) / L; for (let b = bin(rel[i]) - 3; b <= bin(rel[i]) + 3; b++) if (b >= 0 && b < NB) el[b] = Math.min(el[b], g); });
  for (let pass = 0; pass < 2; pass++) for (let b = 0; b < NB; b++) if (el[b] > 1e8) el[b] = Math.min(b ? el[b - 1] : 1e9, b < NB - 1 ? el[b + 1] : 1e9);
  const gmin = Math.min(...el);
  const R = Lmax + 20, gx0 = Math.max(0, Math.floor((e.x - R - X0) / S)), gx1 = Math.min(NX - 1, Math.ceil((e.x + R - X0) / S)), gy0 = Math.max(0, Math.floor((e.y - R - Y0) / S)), gy1 = Math.min(NY - 1, Math.ceil((e.y + R - Y0) / S));
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
    const dx = X0 + gx * S - e.x, dy = Y0 + gy * S - e.y, t = Math.hypot(dx, dy); if (t < 10 || t > Lmax - tEnd) continue;
    const r = Math.atan2(Math.sin(Math.atan2(dy, dx) - a0), Math.cos(Math.atan2(dy, dx) - a0)), out = Math.max(0, lo - r, r - hi);
    if (out * t > 140) continue;
    const g = el[bin(r)] < 1e8 ? el[bin(r)] : gmin, z = e.z + g * t - 1.5 - 0.004 * t + out * t * wall, k = idx(gx, gy), v = z - H0[k];
    if (v < cap[k]) cap[k] = v;
  }
}
for (const r of routes) {
  const T = PASSES.target[r.id]; if (!T) continue; const dest = r.id.split('_')[1];
  const eyes = []; for (let ds = 20; ds <= 46; ds += 2) { const q = routeAt(r, T.s + ds); if (q) eyes.push({ ...q, z: q.z + 4, ds }); }
  const mid = (() => { const q = routeAt(r, T.s + 32); return { ...q, z: q.z + 4 }; })();
  const tg = revealTargets(dest, r.id).filter((p) => { let a = Math.atan2(p.y - mid.y, p.x - mid.x) - Math.atan2(mid.hy, mid.hx); a = Math.atan2(Math.sin(a), Math.cos(a)); return Math.abs(a) < 0.56; });
  for (const e of [eyes[0], mid, eyes.at(-1)]) cone(REV, e, tg);
  REVEALS.push({ route: r.id, s: T.s, eyes, targets: tg });
  console.log('reveal', r.id, 'crest', T.s, 'targets in frame', tg.length, [...new Set(tg.map((p) => p.name.slice(0, 10)))].join(', '));
}
// spurs must not cut a road's view of its own two stations' landmarks (they only add mass inside the rooms)
const OWN = new Float32Array(N).fill(1e4);
{ let n = 0;
  for (const v of VP) for (const p of LP) {
    if (p.sid !== v.A && p.sid !== v.B) continue; if (Math.hypot(v.x - p.ox, v.y - p.oy) > 1300) continue;
    notch(OWN, v, p, { t0: 20, tEnd: 40, core: (t) => 2 + 0.02 * t, margin: () => 1, wall: 1.1 }); n++;
  }
  console.log('own-view lines', n);
}

// ---------- ridge field from crest requirements ----------
const HMAX = +(process.env.HMAX || 170), KF = 1.35, KG = 1.9, WF = 9, MARGIN = 6;      // flank slope (z per m), gorge wall slope, gorge floor half-width
// round 11: each cell's regional rock language (Gansu banded sandstone, Egypt limestone benches, Yunnan granite tors,
// Beijing limestone crags, Nanjing soft green hills, pasture outcrops), mixed across the boundary
const STYLE = { ST01: 'tor', ST02: 'strata', ST03: 'tor', ST04: 'crag', ST05: 'soft', ST06: 'bench', ST07: 'soft' };
const FLOW = new Float32Array(N), DEP = new Float32Array(N);
function spurs(F0) {
  // spur origins: one per 110 m block along the crest lines (the room boundaries), the lowest-RB cell in each
  const pick = new Map();
  for (let gy = 2; gy < NY - 2; gy++) for (let gx = 2; gx < NX - 2; gx++) {
    const k = idx(gx, gy); if (RB[k] > 6 || F0[k] < 22 || PR[k] > 0.2 || DR[k] < 60) continue;
    const key = Math.floor(gx * S / 110) + ',' + Math.floor(gy * S / 110), o = pick.get(key); if (!o || RB[k] < RB[o]) pick.set(key, k);
  }
  const SP = new Float32Array(N);
  let seed = 777; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const lay = (x0, y0, ang, L, h0, bend, depth) => {
    const ux = Math.cos(ang), uy = Math.sin(ang), reach = h0 / KF + 10;
    const gx0 = Math.max(0, Math.floor((Math.min(x0, x0 + ux * L) - reach - 40 - X0) / S)), gx1 = Math.min(NX - 1, Math.ceil((Math.max(x0, x0 + ux * L) + reach + 40 - X0) / S));
    const gy0 = Math.max(0, Math.floor((Math.min(y0, y0 + uy * L) - reach - 40 - Y0) / S)), gy1 = Math.min(NY - 1, Math.ceil((Math.max(y0, y0 + uy * L) + reach + 40 - Y0) / S));
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
      const x = X0 + gx * S, y = Y0 + gy * S, dx = x - x0, dy = y - y0, t = dx * ux + dy * uy; if (t < -10 || t > L) continue;
      const u = Math.max(0, t) / L, off = bend * Math.sin(u * Math.PI * 1.3 + depth) * u;   // the spur's crest wanders
      const lat = Math.abs(dx * uy - dy * ux - off);
      const crest = h0 * Math.pow(1 - u, 1.1) * (0.8 + 0.45 * ridged(x / 110 + 4, y / 110));
      const kf = KF * (0.9 + 0.5 * fbm(x / 120 - 2, y / 120 + 9)), h = crest - kf * Math.pow(lat, 1.08) * 0.92; if (h <= 0) continue;
      const k = idx(gx, gy); if (h > SP[k]) SP[k] = h;
    }
    // one branch off the spur's middle
    if (depth === 0 && L > 150 && rnd() < 0.75) { const tb = L * (0.35 + 0.25 * rnd()), sgn = rnd() < 0.5 ? -1 : 1;
      lay(x0 + ux * tb, y0 + uy * tb, ang + sgn * (0.6 + 0.4 * rnd()), L * (0.35 + 0.2 * rnd()), h0 * Math.pow(1 - tb / L, 1.25) * 0.8, 12, 1); }
  };
  let n = 0;
  for (const k of pick.values()) {
    const gx = k % NX, gy = (k - gx) / NX, x = X0 + gx * S, y = Y0 + gy * S;
    // the boundary normal: RB grows into either room
    const gxr = RB[k + 1] - RB[k - 1], gyr = RB[k + NX] - RB[k - NX], gl = Math.hypot(gxr, gyr) || 1;
    for (const side of [1, -1]) {
      if (rnd() < 0.3) continue;
      const ang = Math.atan2(gyr / gl * side, gxr / gl * side) + (rnd() - 0.5) * 1.6;
      lay(x, y, ang, 150 + 230 * rnd(), F0[k] * (0.62 + 0.3 * rnd()), 25 + 40 * rnd(), 0); n++;
    }
  }
  console.log('   spurs', n, 'from', pick.size, 'crest points');
  return SP;
}
function ridgeField(req, extra) {
  // crest height C: max of requirement stamps (plateau 70 m, fading by 260 m) + a base range for every boundary
  const C = new Float32Array(N);
  for (let k = 0; k < N; k++) C[k] = 28;
  for (const q of req) {
    const R = 280, gx0 = Math.max(0, Math.floor((q.x - R - X0) / S)), gx1 = Math.min(NX - 1, Math.ceil((q.x + R - X0) / S));
    const gy0 = Math.max(0, Math.floor((q.y - R - Y0) / S)), gy1 = Math.min(NY - 1, Math.ceil((q.y + R - Y0) / S));
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
      const d = Math.hypot(X0 + gx * S - q.x, Y0 + gy * S - q.y), k = idx(gx, gy), v = q.R * (1 - 0.65 * sm(70, 280, d));
      if (v > C[k]) C[k] = v;
    }
  }
  const F = new Float32Array(N);
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) {
    const k = idx(gx, gy), x = X0 + gx * S, y = Y0 + gy * S;
    // crest: what the sightlines need, or a varied base range (12-75 m) with peaks and saddles
    const base = 12 + 60 * Math.pow(fbm(x / 420 + 5, y / 420 - 3), 1.6) * 1.6 * (0.7 + 0.6 * fbm(x / 160 - 3, y / 160 + 1));
    const c = Math.max(C[k] + (extra?.[k] || 0), base);
    // flanks: steeper near the crest, spurs and gullies (ridged noise) that fade out at the crest and toe
    const kf = KF * (0.8 + 0.5 * fbm(x / 180, y / 180 + 7));
    let h = c - kf * RB[k]; if (h <= 0) { F[k] = 0; continue; }
    const u = h / c;
    h = c * (u * u * (3 - 2 * u) * 0.35 + u * 0.65);               // rounded toe, crest kept
    h -= c * 0.28 * u * (1 - u) * 4 * (ridged(x / 70, y / 70) - 0.45);
    h = Math.max(0, h);
    F[k] = h;
  }
  // round 11: spurs and their branches off the main crests, so a range reads as a branching system from the air
  // (not a straight wall on the bisector); kept out of the roads' views of their own stations
  const SP = spurs(F);
  for (let k = 0; k < N; k++) { const s = Math.min(SP[k], Math.max(0, OWN[k])); if (s > F[k]) F[k] = F[k] + (s - F[k]) * 0.92; }
  // the hard limits once before the erosion as well, so the gorges and notches are eroded like the rest
  for (let k = 0; k < N; k++) F[k] = Math.min(F[k], Math.max(0, DR[k] - WF) * KG, Math.max(0, REV[k]), Math.max(0, CAP[k]) * 1.1) * (1 - PR[k]);
  erode(F, +(process.env.DROPS || 220000));
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) {
    const k = idx(gx, gy), x = X0 + gx * S, y = Y0 + gy * S;
    let h = F[k];
    if (h < 0) { F[k] = h; continue; }                            // carved stage-1 hill: as eroded
    if (h > 3) {
      const wi = 0.5 + 0.5 * sm(0, 70, RB[k]), si = STYLE[ST[RI[k]].id], sj = STYLE[ST[RJ[k]].id];
      const shape = (st) => {
        if (st === 'strata' || st === 'bench') {
          // sedimentary steps: a gently dipping bedding plane, beds 7-12 m (sandstone) or 11-17 m (limestone benches)
          const thick = st === 'strata' ? 7 + 5 * fbm(x / 300, y / 300) : 11 + 6 * fbm(x / 260 + 2, y / 260);
          const dip = st === 'strata' ? (x * 0.035 - y * 0.02) : (x * 0.008 + y * 0.012);
          const z = h + dip, f = z / thick, fl = Math.floor(f), t = f - fl, step = (fl + Math.pow(t, st === 'strata' ? 2.4 : 2.8)) * thick - dip;
          return h + (step - h) * (st === 'strata' ? 0.42 : 0.5) * sm(15, 35, h);      // gentle benches: risers span >= 2 cells (the ledges themselves are the shader's)
        }
        if (st === 'tor') { const u = sm(25, 70, h); return h + 4.5 * Math.max(0, ridged(x / 16 + 3, y / 16 - 5) - 0.66) * 3 * sm(20, 50, h) + 3 * u * (fbm(x / 9, y / 9) - 0.5); }
        if (st === 'crag') { const r = ridged(x / 24 - 7, y / 24 + 2); return h + 9 * Math.max(0, r - 0.55) * 2.2 * sm(20, 60, h) + (fbm(x / 11, y / 11) - 0.5) * 3 * sm(10, 40, h); }
        return h + (fbm(x / 45 + 1, y / 45) - 0.5) * 4 * sm(5, 30, h);   // soft
      };
      h = shape(si) * wi + shape(sj) * (1 - wi);
    }
    // gorge where a road crosses: the wall's foot wanders and its steepness varies (a straight 62 deg cut along a road
    // that runs beside a range read as a planar slab from the air); joined to the range with a soft minimum
    { const g = Math.max(0, DR[k] - WF - 7 * fbm(x / 38 + 2, y / 38 - 4)) * KG * (0.6 + 0.55 * fbm(x / 110 - 6, y / 110 + 3));
      h = Math.min(h, g); }
    F[k] = Math.max(0, h) * (1 - PR[k]);
  }
  const NEG = new Float32Array(N); for (let k = 0; k < N; k++) if (F[k] < 0) NEG[k] = F[k];
  // round 11: under a hero view's cap the range is squashed as a whole (scaled by cap / local crest), not cut
  // along the cap's cone, which left planar facets radiating from the hero cameras (seen from the air)
  { const M = dilate(F, 12), s = new Float32Array(N);
    for (let k = 0; k < N; k++) s[k] = M[k] > 0.5 ? Math.min(1, Math.max(0, CAP[k]) / M[k]) : 1;
    const sb = blur(blur(s, 5), 5);
    for (let k = 0; k < N; k++) F[k] = NEG[k] < 0 ? NEG[k] : Math.min(F[k] * Math.min(sb[k], s[k] + 0.08), CAP[k], Math.max(0, REV[k])); }
  slopeLimit(F, 1.9);
  return F;
}


// separable max filter (square, radius r cells) and box blur
function dilate(A, r) {
  const T = new Float32Array(N), O = new Float32Array(N);
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { let m = 0; for (let d = -r; d <= r; d++) { const x = gx + d; if (x >= 0 && x < NX) m = Math.max(m, A[gy * NX + x]); } T[gy * NX + gx] = m; }
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { let m = 0; for (let d = -r; d <= r; d++) { const y = gy + d; if (y >= 0 && y < NY) m = Math.max(m, T[y * NX + gx]); } O[gy * NX + gx] = m; }
  return O;
}
function blur(A, r) {
  const T = new Float32Array(N), O = new Float32Array(N);
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { let s = 0, n = 0; for (let d = -r; d <= r; d++) { const x = gx + d; if (x >= 0 && x < NX) { s += A[gy * NX + x]; n++; } } T[gy * NX + gx] = s / n; }
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { let s = 0, n = 0; for (let d = -r; d <= r; d++) { const y = gy + d; if (y >= 0 && y < NY) { s += T[y * NX + gx]; n++; } } O[gy * NX + gx] = s / n; }
  return O;
}

// droplet hydraulic erosion on base + ridge, only where there is ridge (gullies, fans at the toe); FLOW and DEP
// record where water ran (gullies) and where sediment settled (scree and fans) for the ground shader
function erode(F, drops) {
  FLOW.fill(0); DEP.fill(0);
  const Hh = new Float32Array(N); for (let k = 0; k < N; k++) Hh[k] = H0[k] + F[k];
  let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const grad = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, k = j * NX + i;
    const a = Hh[k], b = Hh[k + 1], c = Hh[k + NX], d = Hh[k + NX + 1];
    return [(b - a) * (1 - v) + (d - c) * v, (c - a) * (1 - u) + (d - b) * u, a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v]; };
  const ridgeCells = [];
  for (let gy = 1; gy < NY - 1; gy++) for (let gx = 1; gx < NX - 1; gx++) { const k = idx(gx, gy);
    const sl = Math.hypot(Hh[k + 1] - Hh[k - 1], Hh[k + NX] - Hh[k - NX]) / (2 * S);
    if (F[k] > 8 || (sl > 0.3 && PR[k] < 0.2 && DR[k] > 45)) ridgeCells.push(k); }
  const BR = new Float32Array(25); { let t = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) t += BR[(b + 2) * 5 + a + 2] = Math.exp(-(a * a + b * b) / 2.2); for (let i = 0; i < 25; i++) BR[i] /= t; }
  for (let n = 0; n < drops; n++) {
    const k0 = ridgeCells[Math.floor(rnd() * ridgeCells.length)];
    let x = (k0 % NX) + rnd(), y = Math.floor(k0 / NX) + rnd(), dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
    for (let life = 0; life < 80; life++) {
      const i = Math.floor(x), j = Math.floor(y); if (i < 3 || j < 3 || i >= NX - 4 || j >= NY - 4) break;
      const [gx, gy, h] = grad(x, y);
      dx = dx * 0.05 - gx * 0.95; dy = dy * 0.05 - gy * 0.95; const l = Math.hypot(dx, dy); if (l < 1e-6) break; dx /= l; dy /= l;
      const nx = x + dx, ny = y + dy; if (nx < 3 || ny < 3 || nx >= NX - 4 || ny >= NY - 4) break;
      const dh = grad(nx, ny)[2] - h;
      const cap = Math.max(-dh * sp * water * 4, 0.01);
      const u = x - i, v = y - j, k = j * NX + i, w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], ks = [k, k + 1, k + NX, k + NX + 1];
      FLOW[k] += water * Math.min(sp, 3);
      if (sed > cap || dh > 0) {
        const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3; sed -= dep;
        for (let q = 0; q < 4; q++) { Hh[ks[q]] += dep * w[q]; DEP[ks[q]] += dep * w[q]; }
      } else {
        // a 5x5 brush: gullies a few cells wide instead of single-cell scratches (read as speckle from the air)
        const ero = Math.min((cap - sed) * 0.3, -dh); sed += ero;
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) Hh[k + b * NX + a] -= ero * BR[(b + 2) * 5 + a + 2];
      }
      sp = Math.sqrt(Math.max(0, sp * sp + dh * -1 * 0.25 * 4)); water *= 0.985; x = nx; y = ny;
    }
  }
  // round 11: the stage-1 hills are carved too (relief.png carries a 30 m bias), but never below their ground near a
  // road (the road bed is cut before the ranges are added) or on protected ground
  for (let k = 0; k < N; k++) { const d = Hh[k] - H0[k]; F[k] = d >= 0 ? d : Math.max(-15, d) * sm(25, 45, DR[k]) * (1 - PR[k]); }
}

// no face steeper than `k` (rise per metre) on the final surface: chamfer passes on H0 + F, lowering F only
// (a range clipped by a protected zone or a road cut used to end in a vertical wall, survey frame #34)
function slopeLimit(F, k) {
  const Ht = new Float32Array(N); for (let i = 0; i < N; i++) Ht[i] = H0[i] + F[i];
  const a = k * S, d = k * S * Math.SQRT2;
  const relax = (i, j, c) => { const v = Ht[j] + c; if (Ht[i] > v && F[i] > 0) { const nf = Math.max(0, F[i] - (Ht[i] - v)); Ht[i] -= F[i] - nf; F[i] = nf; } };
  for (let pass = 0; pass < 6; pass++) {
    for (let gy = 1; gy < NY; gy++) for (let gx = 1; gx < NX - 1; gx++) { const i = gy * NX + gx; relax(i, i - 1, a); relax(i, i - NX, a); relax(i, i - NX - 1, d); relax(i, i - NX + 1, d); }
    for (let gy = NY - 2; gy >= 0; gy--) for (let gx = NX - 2; gx >= 1; gx--) { const i = gy * NX + gx; relax(i, i + 1, a); relax(i, i + NX, a); relax(i, i + NX + 1, d); relax(i, i + NX - 1, d); }
  }
}

// ---------- sightline solve ----------
function lineZ(v, p, t) { return v.z + (p.z - v.z) * t; }
function solve(F, collect, boost = 0) {
  const req = [], leaks = new Map(); let pairs = 0, blocked0 = 0;
  for (const v of VP) for (const p of LP) {
    if (p.sid === v.A || p.sid === v.B) continue;
    if (Math.hypot(v.x - p.ox, v.y - p.oy) > 1650) continue;            // that station is not loaded here
    pairs++;
    const L = Math.hypot(p.x - v.x, p.y - v.y), n = Math.max(2, Math.ceil(L / S));
    let block = false, best = null, lastRoom = -1;
    for (let s = 1; s < n; s++) {
      const t = s / n, x = v.x + (p.x - v.x) * t, y = v.y + (p.y - v.y) * t;
      const gx = Math.round((x - X0) / S), gy = Math.round((y - Y0) / S); if (gx < 0 || gy < 0 || gx >= NX || gy >= NY) continue;
      const k = idx(gx, gy), z = lineZ(v, p, t), g = H0[k] + (F ? F[k] : 0);
      if (g > z + 0.5) { block = true; break; }
      if (collect && RI[k] !== lastRoom && lastRoom >= 0 && L * t > 60) {
        // crossing a room boundary: what crest would block here, and can a ridge stand here at all?
        const R = z + MARGIN + boost - H0[k];
        const room = Math.max(0, DR[k] - WF) * KG;
        if (PR[k] < 0.3 && R < room && R < CAP[k] && R < HMAX && (!best || R < best.R)) best = { x, y, R };
      }
      lastRoom = RI[k];
    }
    if (block) { blocked0++; continue; }
    if (best) req.push(best);
    const key = v.r + ' → ' + p.sid; const e = leaks.get(key) || { n: 0, ss: new Set(), unsolved: 0 }; e.n++; e.ss.add(Math.round(v.s / 50) * 50); if (!best) e.unsolved++; leaks.set(key, e);
  }
  return { req, leaks, pairs, blocked0 };
}

let F = null, req = [];
const iters = +(process.env.ITERS || 5);
for (let it = 0; it < iters; it++) {
  const r = solve(F, true, it * 10);
  console.log(`iter ${it}: pairs ${r.pairs}, blocked ${r.blocked0}, open ${r.pairs - r.blocked0}, new requirements ${r.req.length}`);
  for (const [k, e] of [...r.leaks].sort((a, b) => b[1].n - a[1].n).slice(0, 40)) console.log('   ', k.padEnd(18), e.n, 'unsolvable', e.unsolved, 's:', [...e.ss].sort((a, b) => a - b).join(','));
  // keep the tallest requirement per 24 m cell
  const cell = new Map(); for (const q of [...req, ...r.req]) { const key = Math.round(q.x / 24) + ',' + Math.round(q.y / 24); const o = cell.get(key); if (!o || q.R > o.R) cell.set(key, q); }
  req = [...cell.values()];
  F = ridgeField(req);
  let mx = 0, area = 0; for (let k = 0; k < N; k++) { mx = Math.max(mx, F[k]); if (F[k] > 20) area++; }
  console.log(`   ridge max ${mx.toFixed(0)} m, area above 20 m: ${(area * S * S / 1e6).toFixed(2)} km²`);
}
const fin = solve(F, false);
console.log(`final: open ${fin.pairs - fin.blocked0} of ${fin.pairs}`);
for (const [k, e] of [...fin.leaks].sort((a, b) => b[1].n - a[1].n)) console.log('   ', k.padEnd(18), e.n, 's:', [...e.ss].sort((a, b) => a - b).join(','));
fs.writeFileSync(OUT + '/ridge.f32', Buffer.from(F.buffer));
const HF = new Float32Array(N); for (let k = 0; k < N; k++) HF[k] = H0[k] + F[k];
fs.writeFileSync(OUT + '/h1.f32', Buffer.from(HF.buffer)); fs.writeFileSync(OUT + '/h1.json', JSON.stringify(meta));
fs.writeFileSync(OUT + '/req.json', JSON.stringify(req));
// round 11: the reveals on the final ground (fraction of eye → target lines clear), and the masks for the ground shader
for (const rv of REVEALS) {
  let open = 0, all = 0; const byDs = {};
  for (const e of rv.eyes) for (const p of rv.targets) {
    const L = Math.hypot(p.x - e.x, p.y - e.y), n = Math.ceil(L / 2); let ok = true;
    for (let s = 3; s < n - 4; s++) { const t = s / n, x = e.x + (p.x - e.x) * t, y = e.y + (p.y - e.y) * t, gx = Math.round((x - X0) / S), gy = Math.round((y - Y0) / S), k = idx(gx, gy);
      if (H0[k] + F[k] > e.z + (p.z - e.z) * t + 0.3) { ok = false; break; } }
    all++; if (ok) open++; (byDs[e.ds] ??= [0, 0])[ok ? 0 : 1]++;
  }
  console.log('reveal', rv.route.padEnd(10), `${open}/${all} clear`, Object.entries(byDs).map(([d, [o, c]]) => `+${d}:${Math.round(o / (o + c) * 100)}%`).join(' '));
}
if (process.env.DEBUG) { const B = new Uint8Array(N * 3);
  for (let k = 0; k < N; k++) { const gx = k % NX, gy = (k - gx) / NX, x = X0 + gx * S, y = Y0 + gy * S, g = Math.max(0, DR[k] - WF) * KG;
    const o = ((NY - 1 - gy) * NX + gx) * 3, v = 40 + Math.min(200, F[k] * 2);
    B[o] = B[o + 1] = B[o + 2] = v * 0.5;
    if (F[k] > 1 && Math.abs(F[k] - CAP[k]) < 0.6) B[o] = 255;
    if (F[k] > 1 && Math.abs(F[k] - REV[k]) < 0.6) B[o + 1] = 255;
    if (F[k] > 1 && OWN[k] < 200) B[o + 2] = 255; }
  fs.writeFileSync(OUT + '/bind.rgb', B); }
fs.writeFileSync(OUT + '/masks.bin', Buffer.concat([Buffer.from(FLOW.buffer), Buffer.from(DEP.buffer)]));
fs.writeFileSync(OUT + '/reveals.json', JSON.stringify(REVEALS.map((r) => ({ route: r.route, s: r.s, targets: r.targets }))));
fs.writeFileSync(OUT + '/grids.bin', Buffer.concat([Buffer.from(DR.buffer), Buffer.from(PR.buffer), Buffer.from(RB.buffer), Buffer.from(new Float32Array(RI).buffer)]));
