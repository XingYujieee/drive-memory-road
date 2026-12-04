// The ranges between the stations (round 9): each station is a room; ranges along the room boundaries,
// crest heights solved from sightlines, gorges where the roads cross, then sculpted (meandering crests,
// spurs, droplet erosion: gullies and fans; sandstone ledges toward the deserts) and slope-limited to 1.9.
// Every road viewpoint (10 m apart, eye 4 m up) to every landmark point of a station that is not an end
// of that road must be blocked where a ridge may stand (not in hero foreground wedges, object footprints,
// the 140 m around a station, or a road's gorge). What cannot be blocked is left to the room haze (glsl.js).
// Pipeline (RANGES_WORK, default ../.work/ranges; all heights Blender world metres, 4 m grid):
//   node tools/drive_footprints.mjs $RANGES_WORK/footprints.json      object footprints (round 8)
//   node tools/ranges/lmpts.mjs $RANGES_WORK/landmarks.json            landmark points per station (+ _plan.json)
//   node tools/ranges/hmap.mjs $RANGES_WORK/h0.f32                     the ground as drawn before the ranges
//   node tools/ranges/design.mjs                                       → ridge.f32, h1.f32 (prints open sightlines)
//   node tools/ranges/bake_relief.mjs $RANGES_WORK runtime/drive/terrain/relief.png
//   node tools/ranges/bake_rooms.mjs runtime/drive/terrain             rooms.png, roomatlas.png, region.png, rooms.json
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
for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) { const [wx, wy] = warp(X0 + gx * S, Y0 + gy * S), r = room(wx, wy), k = idx(gx, gy); RI[k] = r.i; RJ[k] = r.j; RB[k] = r.b; }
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

// ---------- ridge field from crest requirements ----------
const HMAX = +(process.env.HMAX || 170), KF = 1.35, KG = 1.9, WF = 9, MARGIN = 6;      // flank slope (z per m), gorge wall slope, gorge floor half-width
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
    // crest: what the sightlines need, or a varied base range (15-70 m) with peaks and saddles
    const base = 15 + 55 * Math.pow(fbm(x / 420 + 5, y / 420 - 3), 1.6) * 1.6;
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
  erode(F, 120000);
  for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) {
    const k = idx(gx, gy), x = X0 + gx * S, y = Y0 + gy * S;
    let h = F[k];
    // ledges: sandstone steps toward the desert rooms (ST02 / ST06)
    const arid = (ST[RI[k]].id === 'ST02' || ST[RI[k]].id === 'ST06' ? 1 : 0) * 0.55 + (ST[RJ[k]].id === 'ST02' || ST[RJ[k]].id === 'ST06' ? 0.45 : 0);
    if (arid > 0 && h > 6) { const st = 9 + 5 * fbm(x / 300, y / 300), f = h / st, fl = Math.floor(f), t = f - fl, step = (fl + Math.pow(t, 3.5)) * st; h = h + (step - h) * 0.6 * arid; }
    h = Math.min(h, Math.max(0, DR[k] - WF) * KG);               // gorge where a road crosses
    F[k] = Math.min(Math.max(0, h) * (1 - PR[k]), CAP[k]);
  }
  slopeLimit(F, 1.9);
  return F;
}

// droplet hydraulic erosion on base + ridge, only where there is ridge (gullies, fans at the toe)
function erode(F, drops) {
  const Hh = new Float32Array(N); for (let k = 0; k < N; k++) Hh[k] = H0[k] + F[k];
  let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const grad = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, k = j * NX + i;
    const a = Hh[k], b = Hh[k + 1], c = Hh[k + NX], d = Hh[k + NX + 1];
    return [(b - a) * (1 - v) + (d - c) * v, (c - a) * (1 - u) + (d - b) * u, a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v]; };
  const ridgeCells = []; for (let k = 0; k < N; k++) if (F[k] > 8) ridgeCells.push(k);
  for (let n = 0; n < drops; n++) {
    const k0 = ridgeCells[Math.floor(rnd() * ridgeCells.length)];
    let x = (k0 % NX) + rnd(), y = Math.floor(k0 / NX) + rnd(), dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
    for (let life = 0; life < 70; life++) {
      const i = Math.floor(x), j = Math.floor(y); if (i < 1 || j < 1 || i >= NX - 2 || j >= NY - 2) break;
      const [gx, gy, h] = grad(x, y);
      dx = dx * 0.05 - gx * 0.95; dy = dy * 0.05 - gy * 0.95; const l = Math.hypot(dx, dy); if (l < 1e-6) break; dx /= l; dy /= l;
      const nx = x + dx, ny = y + dy; if (nx < 1 || ny < 1 || nx >= NX - 2 || ny >= NY - 2) break;
      const dh = grad(nx, ny)[2] - h;
      const cap = Math.max(-dh * sp * water * 4, 0.01);
      const u = x - i, v = y - j, k = j * NX + i, w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], ks = [k, k + 1, k + NX, k + NX + 1];
      if (sed > cap || dh > 0) {
        const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3; sed -= dep;
        for (let q = 0; q < 4; q++) Hh[ks[q]] += dep * w[q];
      } else {
        const ero = Math.min((cap - sed) * 0.3, -dh); sed += ero;
        for (let q = 0; q < 4; q++) Hh[ks[q]] -= ero * w[q];
      }
      sp = Math.sqrt(Math.max(0, sp * sp + dh * -1 * 0.25 * 4)); water *= 0.985; x = nx; y = ny;
    }
  }
  for (let k = 0; k < N; k++) if (F[k] > 0 || Hh[k] > H0[k] + 0.05) F[k] = Math.max(0, Hh[k] - H0[k]);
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
fs.writeFileSync(OUT + '/grids.bin', Buffer.concat([Buffer.from(DR.buffer), Buffer.from(PR.buffer), Buffer.from(RB.buffer), Buffer.from(new Float32Array(RI).buffer)]));
