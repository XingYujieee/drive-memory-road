// node tools/build_colliders.mjs STxx [STxx ...]
// Round 15 · the collision set of a station, made offline from its LOD0 and independent of the drawn LOD: the physics
// used to take its colliders from whatever LOD the station was drawn at, rebuilt in slices after each LOD switch, so
// what the car could hit depended on timing (and the LOD1 / LOD2 sets differed from what is drawn near the car).
// Writes export/STxx/collision.json (the shapes) and collision.bin (their numbers), in the station's local frame
// (the glTF scene: y up, metres; the runtime applies the station group's placement):
//   cap    trunks of trees and palms: a capsule along the trunk's own lean, its radius measured from the trunk's
//          vertices in its lowest 2.2 m (what a car can touch)
//   hull   solid objects that are close to convex (houses, pyramids, rocks, hay bales, boards, posts, walls without
//          openings): the points extreme in 66 directions; Rapier builds the hull. Each connected part of a mesh is
//          tested on its own: points sampled inside the hull's bounds must lie inside the mesh (else: a trimesh)
//   mesh   everything else solid (arches, gates, walls that follow the ground) and the drivable surfaces the station
//          draws itself (roads, paving, fields, the foreground dune), simplified to 3 cm
// kinds: ground (drivable), solid, roof (roof tiles and the parts above the eaves: no friction, the car slides off).
// Not solid: water, foliage cards and anything alpha-tested, grass and reeds, crops, decals, photo prints, window panes
// and light washes on a facade (the facade itself is), the parked wagon (the runtime drives it).
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const req = createRequire(import.meta.url);
const {NodeIO} = req('@gltf-transform/core');
const {ALL_EXTENSIONS} = req('@gltf-transform/extensions');
const {MeshoptDecoder, MeshoptSimplifier} = await import(req.resolve('meshoptimizer'));
await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const T = await import(new URL('../runtime/vendor/three/build/three.module.js', import.meta.url).href);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder': MeshoptDecoder});
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const SKIP = /经幡|绳|rope|flag|旗|扇叶|卷叶|水|water|Cards|叶团|羽叶|芦苇|甘蔗|草叶|草地|sky|Decal|crack|patch|PHOTO · |相纸|报刊栏版面|标线|Recessed window|泛光|窗 · |灯罩|冠灯|Pearl ring|塔檐暖光|媒体立面|船尾浪花|wake/i;
const GROUND = /Terrain|ROAD|路面|沥青|路肩|铺地|地面|田块|田埂|水渠|gravel|asphalt|earth|落葉土|落叶|树池|沙|scree|grass|铺|步道|行道灰石|石岸頂沿|台阶|stone path/i;
const TRUNK = /trunk|树干|樹皮|树皮|bark/i;
const ROOF = /瓦|roof|顶|tile|檐/i;
const DIRS26 = []; for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) DIRS26.push([x, y, z]);
const DIRS = (() => { const n = 66, out = []; for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; out.push(new T.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); } return out; })();
const r2 = (v) => Math.round(v * 100) / 100;

function readPrim(p) {
  const pa = p.getAttribute('POSITION'), n = pa.getCount(), pos = new Float32Array(n * 3), e = [0, 0, 0];
  for (let i = 0; i < n; i++) { pa.getElement(i, e); pos[i * 3] = e[0]; pos[i * 3 + 1] = e[1]; pos[i * 3 + 2] = e[2]; }
  const ix = p.getIndices(); const idx = ix ? Uint32Array.from(ix.getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
  return { pos, idx };
}
const xform = (pos, m) => { const out = new Float32Array(pos.length), v = new T.Vector3(); for (let i = 0; i < pos.length; i += 3) { v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(m); out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z; } return out; };
/** weld by position (1 cm) and split into connected parts: [{pos, idx}] */
function components(pos, idx) {
  const key = new Map(), remap = new Uint32Array(pos.length / 3), wp = [];
  for (let i = 0; i < pos.length / 3; i++) { const k = `${Math.round(pos[i * 3] * 100)},${Math.round(pos[i * 3 + 1] * 100)},${Math.round(pos[i * 3 + 2] * 100)}`; let j = key.get(k); if (j === undefined) { j = wp.length / 3; key.set(k, j); wp.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); } remap[i] = j; }
  const nv = wp.length / 3, par = new Int32Array(nv).map((_, i) => i), find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const tri = []; for (let t = 0; t < idx.length; t += 3) { const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]]; if (a === b || b === c || a === c) continue; tri.push(a, b, c); par[find(a)] = find(b); par[find(b)] = find(c); }
  const groups = new Map(); for (let t = 0; t < tri.length; t += 3) { const g = find(tri[t]); let l = groups.get(g); if (!l) groups.set(g, l = []); l.push(tri[t], tri[t + 1], tri[t + 2]); }
  const out = []; for (const l of groups.values()) { const m = new Map(), p = [], ix = []; for (const v of l) { let j = m.get(v); if (j === undefined) { j = p.length / 3; m.set(v, j); p.push(wp[v * 3], wp[v * 3 + 1], wp[v * 3 + 2]); } ix.push(j); } out.push({ pos: new Float32Array(p), idx: new Uint32Array(ix) }); }
  return out;
}
const bbox = (pos) => { const b = new T.Box3(); for (let i = 0; i < pos.length; i += 3) b.expandByPoint(new T.Vector3(pos[i], pos[i + 1], pos[i + 2])); return b; };
const DIRS162 = (() => { const n = 162, out = []; for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; out.push(new T.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); } return out; })();
function extremes(pos, few = false) {
  // the hull's points: all the vertices if there are few (the hull of a subset lies inside the drawn surface: on a curved rock the
  // camera came within 0.15 m of it), else those extreme in 162 directions (26 for parts under 4 m)
  if (pos.length / 3 <= (few ? 64 : 256)) { const seen = new Set(), pts = []; for (let i = 0; i < pos.length; i += 3) { const k = `${Math.round(pos[i] * 100)},${Math.round(pos[i + 1] * 100)},${Math.round(pos[i + 2] * 100)}`; if (!seen.has(k)) { seen.add(k); pts.push(pos[i], pos[i + 1], pos[i + 2]); } }
    return { pts, planes: DIRS.map((d) => { let m = -Infinity; for (let i = 0; i < pts.length; i += 3) m = Math.max(m, d.x * pts[i] + d.y * pts[i + 1] + d.z * pts[i + 2]); return m; }) }; }
  const D = few ? DIRS : DIRS162, best = D.map(() => [-Infinity, -1]), v = new T.Vector3();
  for (let i = 0; i < pos.length / 3; i++) { v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); D.forEach((d, k) => { const s = d.dot(v); if (s > best[k][0]) best[k] = [s, i]; }); }
  const ids = [...new Set(best.map((b) => b[1]))], out = []; for (const i of ids) out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  return { pts: out, planes: DIRS.map((d) => { let m = -Infinity; for (let i = 0; i < out.length; i += 3) m = Math.max(m, d.x * out[i] + d.y * out[i + 1] + d.z * out[i + 2]); return m; }) };
}
/** is the part close to its convex hull? points inside the hull's 66-plane bounds must be inside the mesh */
function convexEnough(c, b, tol = 0.06) {
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(c.pos, 3)); g.setIndex(new T.BufferAttribute(c.idx, 1));
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ side: T.DoubleSide })); mesh.updateMatrixWorld();
  const { planes } = extremes(c.pos), size = b.getSize(new T.Vector3()), rc = new T.Raycaster(), axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((a) => new T.Vector3(...a));
  let s = 12345, inK = 0, out = 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296, p = new T.Vector3();
  for (let k = 0; k < 400 && inK < 60; k++) {
    p.set(b.min.x + rnd() * size.x, b.min.y + rnd() * size.y, b.min.z + rnd() * size.z);
    if (DIRS.some((d, j) => d.dot(p) > planes[j] - 0.02)) continue; inK++;
    let hits = 0, back = 0; for (const a of axes) { rc.set(p, a); const h = rc.intersectObject(mesh, false)[0]; if (!h) continue; hits++; if (h.face.normal.dot(a) > 0) back++; }
    if (!(hits >= 3 && back >= hits - 1)) out++;
  }
  return inK < 8 ? true : out / inK < tol;
}
function simplify(c, err = 0.03) {
  if (c.idx.length / 3 < 200) return c;
  const [ix] = MeshoptSimplifier.simplify(c.idx, c.pos, 3, Math.max(36, Math.floor(c.idx.length * 0.05 / 3) * 3), err, ['ErrorAbsolute', 'Permissive']);   // (no pruning: a railing is many thin bars)
  return ix.length >= 36 ? { pos: c.pos, idx: Uint32Array.from(ix) } : c;
}
/** several parts as one mesh */
function merge(cs) { let nv = 0, ni = 0; for (const c of cs) { nv += c.pos.length; ni += c.idx.length; }
  const pos = new Float32Array(nv), idx = new Uint32Array(ni); let o = 0, oi = 0;
  for (const c of cs) { pos.set(c.pos, o); for (let k = 0; k < c.idx.length; k++) idx[oi + k] = c.idx[k] + o / 3; o += c.pos.length; oi += c.idx.length; }
  return { pos, idx }; }
/** a trunk capsule from its lowest 2.2 m: [x0, y0, z0, x1, y1, z1, r] (local frame of the positions given) */
function trunkCapsule(pos) {
  let y0 = Infinity; for (let i = 1; i < pos.length; i += 3) y0 = Math.min(y0, pos[i]);
  const band = (a, b) => { const v = []; for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] >= y0 + a && pos[i + 1] <= y0 + b) v.push([pos[i], pos[i + 2]]); return v; };
  let y1 = -Infinity; for (let i = 1; i < pos.length; i += 3) y1 = Math.max(y1, pos[i]);
  const top = Math.max(2.4, (y1 - y0) * 0.6);                                 // the stem to 60 % of the tree's height (a car on higher ground beside it meets it higher up)
  const lo = band(0, 0.9), hi = band(top - 1.0, top), cen = (v) => v.length ? [v.reduce((s, q) => s + q[0], 0) / v.length, v.reduce((s, q) => s + q[1], 0) / v.length] : null;
  const c0 = cen(lo), c1 = cen(hi) ?? c0; if (!c0) return null;
  const rs = lo.map((q) => Math.hypot(q[0] - c0[0], q[1] - c0[1])).sort((a, b) => a - b), r = (rs[Math.floor(rs.length * 0.85)] || 0.2) + 0.02;   // (the trunk's base, not its root flare: wider, a car stopped short of a ginkgo)
  return [c0[0], y0 + 0.45, c0[1], c1[0], y0 + top - 0.5, c1[1], Math.max(0.12, Math.min(1.2, r))];
}

/** Road clearance (runtime/drive/world.js clearRoads applies the same rule to what is drawn): an instance (tree, rock, prop)
 *  with geometry in a road's driving band (over the 5.5 m deck, 0.3–2.5 m above its surface: the car's height) is not
 *  placed. Vertices, not boxes: a crown that overhangs the road above the car stays. The ST02 oasis
 *  poplars stood 7 m below the dune road and their crowns filled it; a car stopped dead in the leaves.
 *  The road points (and the midpoints between them), station-local glTF (x, up, -y), bucketed by 16 m. */
const ROAD_HALF = 2.75, ROAD_LO = 0.3, ROAD_HI = 2.5;
function roadIndex(routes, origin) {
  const cell = new Map(), add = (x, y, z) => { if (Math.abs(x) > 900 || Math.abs(z) > 900) return; const k = Math.floor(x / 16) + ',' + Math.floor(z / 16); let l = cell.get(k); if (!l) cell.set(k, l = []); l.push(x, y, z); };
  for (const r of routes) { const P = r.points.map((p) => [p[0] - origin[0], p[2], -(p[1] - origin[1])]);
    P.forEach((p, i) => { add(...p); if (i + 1 < P.length) add((p[0] + P[i + 1][0]) / 2, (p[1] + P[i + 1][1]) / 2, (p[2] + P[i + 1][2]) / 2); }); }
  return cell;
}
function onRoad(pts, cell) {                                     // pts: world positions (x, y, z, ...)
  for (let j = 0; j < pts.length; j += 3) { const px = pts[j], py = pts[j + 1], pz = pts[j + 2];
    for (let gx = Math.floor((px - ROAD_HALF) / 16); gx <= Math.floor((px + ROAD_HALF) / 16); gx++)
      for (let gz = Math.floor((pz - ROAD_HALF) / 16); gz <= Math.floor((pz + ROAD_HALF) / 16); gz++) {
        const l = cell.get(gx + ',' + gz); if (!l) continue;
        for (let i = 0; i < l.length; i += 3) { const dy = py - l[i + 1]; if (dy < ROAD_LO || dy > ROAD_HI) continue;
          const dx = px - l[i], dz = pz - l[i + 2]; if (dx * dx + dz * dz < ROAD_HALF * ROAD_HALF) return true; } } }
  return false;
}
function nearRoad(B, cell) { for (let gx = Math.floor((B.min.x - ROAD_HALF) / 16); gx <= Math.floor((B.max.x + ROAD_HALF) / 16); gx++) for (let gz = Math.floor((B.min.z - ROAD_HALF) / 16); gz <= Math.floor((B.max.z + ROAD_HALF) / 16); gz++) if (cell.has(gx + ',' + gz)) return true; return false; }
function sample(pos, max = 600) { const n = pos.length / 3, st = Math.max(1, Math.ceil(n / max)), out = []; for (let i = 0; i < n; i += st) out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); return new Float32Array(out); }
const ROUTES = JSON.parse(fs.readFileSync(path.join(ROOT, 'export/routes.json'), 'utf8'));
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'world_manifest.json'), 'utf8'));

for (const sid of process.argv.slice(2)) {
  const dir = path.join(ROOT, 'export', sid), doc = await io.read(path.join(dir, 'LOD0.glb'));
  const F = [], I = [], shapes = [], stat = { cap: 0, hull: 0, mesh: 0, tris: 0, skipped: 0, offRoad: 0 };
  const roads = roadIndex(ROUTES, MANIFEST.stations.find((s) => s.id === sid).origin);
  const addF = (a) => { const o = F.length; for (const v of a) F.push(v); return o; };
  const push = (sh, b, kind, name) => { sh.k = kind; sh.bb = [b.min.x, b.min.y, b.min.z].map((v) => Math.floor(v * 100) / 100).concat([b.max.x, b.max.y, b.max.z].map((v) => Math.ceil(v * 100) / 100)); sh.nm = name.split(' | ')[0].slice(0, 24); shapes.push(sh); };
  const meshShape = (c, kind, name, err) => { const b = bbox(c.pos), sm = simplify(c, err), o = I.length; for (const v of sm.idx) I.push(v);
    push({ t: 'mesh', f: addF(sm.pos), n: sm.pos.length / 3, i: o, m: sm.idx.length }, b, kind, name); stat.mesh++; stat.tris += sm.idx.length / 3; };
  const hullShape = (c, kind, name) => { const B0 = bbox(c.pos), z = B0.getSize(new T.Vector3());
    if (Math.min(z.x, z.y, z.z) < 0.05) {                                   // flat (a railing panel, a sign): a box 5 cm thick, Rapier cannot hull a plane
      const m = B0.getCenter(new T.Vector3()), h = z.clone().multiplyScalar(0.5).max(new T.Vector3(0.025, 0.025, 0.025)), P = [];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) P.push(m.x + sx * h.x, m.y + sy * h.y, m.z + sz * h.z);
      push({ t: 'hull', f: addF(P), n: 8 }, new T.Box3(new T.Vector3(m.x - h.x, m.y - h.y, m.z - h.z), new T.Vector3(m.x + h.x, m.y + h.y, m.z + h.z)), kind, name); stat.hull++; return; }
    const { pts } = extremes(c.pos, Math.max(z.x, z.y, z.z) < 4); push({ t: 'hull', f: addF(pts), n: pts.length / 3 }, bbox(c.pos), kind, name); stat.hull++; };
  /** one primitive (world positions): drivable ground as one simplified mesh; solids as one hull if the whole is close to
      convex, else small parts (< 4 m) and convex parts as hulls, the rest merged into one simplified mesh */
  let small = [];
  const emitPrim = (wp, idx, kind, name, mat) => {
    const roof = kind !== 'ground' && ROOF.test(mat), k = kind === 'ground' ? 'ground' : roof ? 'roof' : 'solid';
    const all = { pos: wp, idx }, B = bbox(wp), S = B.getSize(new T.Vector3()); if (Math.max(S.x, S.y, S.z) < 0.3) { stat.skipped++; return; }
    if (kind === 'ground') return meshShape(all, k, name, 0.03);
    const cs = components(wp, idx).filter((c) => { const z = bbox(c.pos).getSize(new T.Vector3()); return Math.max(z.x, z.y, z.z) >= 0.2; });
    if (!cs.length) return;
    const whole = merge(cs);
    if (Math.min(S.x, S.y, S.z) > 0.08 && convexEnough(whole, B, roof || /金字塔|pyramid/i.test(name) ? 0.3 : Math.max(S.x, S.y, S.z) > 8 ? 0.02 : 0.06)) return hullShape(whole, k, name);
    const rest = [], hanging = /经幡|麻绳|彩旗|flag/i.test(name);
    for (const c of cs) { const b = bbox(c.pos), z = b.getSize(new T.Vector3()), big = Math.max(z.x, z.y, z.z);
      if (hanging && Math.min(z.x, z.y, z.z) < 0.15) continue;                                          // prayer flags and their rope: a car goes through (their posts stop it)
      if (Math.min(z.x, z.y, z.z) < 0.06 && !roof) { rest.push(c); continue; }                         // flat panels: the mesh
      if (big < 4 && (roof || big < 1 || convexEnough(c, b))) { small.push([c, k, name]); continue; }         // small parts: per node (below); a frame with an opening is not one
      if (big < 4) { rest.push(c); continue; }
      if (roof || convexEnough(c, b, /金字塔|pyramid/i.test(name) ? 0.3 : big > 8 ? 0.02 : 0.06)) hullShape(c, k, name); else rest.push(c); }   // (a big hull bridges grooves: a car stopped in mid-air beside a yardang)   // a roof sheet is open: its hull is the roof's solid wedge
    if (rest.length) meshShape(merge(rest), k, name, 0.05);
  };
  const geomCache = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    let skipNode = false; for (let n = node; n; n = n.getParentNode?.() ?? null) if (/ESTATE|Touring_wagon|Touring wagon/.test(n.getName())) skipNode = true;
    if (skipNode) continue;
    const W = new T.Matrix4().fromArray(node.getWorldMatrix()), inst = node.getExtension('EXT_mesh_gpu_instancing');
    const instM = (i) => { const ta = inst.getAttribute('TRANSLATION'), ra = inst.getAttribute('ROTATION'), sa = inst.getAttribute('SCALE');
      const t = new T.Vector3(...ta.getElement(i, [0, 0, 0])), q = ra ? new T.Quaternion(...ra.getElement(i, [0, 0, 0, 1])) : new T.Quaternion(), s = sa ? new T.Vector3(...sa.getElement(i, [0, 0, 0])) : new T.Vector3(1, 1, 1);
      return W.clone().multiply(new T.Matrix4().compose(t, q, s)); };
    const offRoad = new Set();                                   // instances not placed: their box (all primitives, leaves too) reaches a road's driving band
    if (inst && inst.getAttribute('TRANSLATION')) { const S = []; for (const prim of mesh.listPrimitives()) { if (!geomCache.has(prim)) geomCache.set(prim, readPrim(prim)); S.push(...sample(geomCache.get(prim).pos)); }
      const LS = new Float32Array(S), LB = bbox(LS);
      for (let i = 0; i < inst.getAttribute('TRANSLATION').getCount(); i++) { const M = instM(i), B = LB.clone().applyMatrix4(M);
        if (!nearRoad(B, roads)) continue;                                                  // (a cheap box test first)
        if (onRoad(xform(LS, M), roads)) offRoad.add(i); }
      stat.offRoad += offRoad.size; if (offRoad.size) console.log('  off the road:', node.getName() || '(unnamed)', offRoad.size, 'of', inst.getAttribute('TRANSLATION').getCount()); }
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial(), mn = mat?.getName() || '';
      if ((mat && mat.getAlphaMode() !== 'OPAQUE') || SKIP.test(mn)) { stat.skipped++; continue; }
      const kind = GROUND.test(mn) ? 'ground' : TRUNK.test(mn) ? 'trunk' : 'solid', name = node.getName() + ' | ' + mn;
      if (!geomCache.has(prim)) geomCache.set(prim, readPrim(prim));
      const g = geomCache.get(prim);
      if (inst) {
        const n = inst.getAttribute('TRANSLATION')?.getCount() ?? 0;
        const lb = bbox(g.pos), lsz = lb.getSize(new T.Vector3()); if (Math.max(lsz.x, lsz.y, lsz.z) < 0.3) { stat.skipped++; continue; }
        const local = kind === 'trunk' ? trunkCapsule(g.pos) : null, lex = kind === 'trunk' ? null : extremes(g.pos, Math.max(lsz.x, lsz.y, lsz.z) < 4).pts;
        let crownPts = null; if (local) { const up = []; let y0 = Infinity; for (let i = 1; i < g.pos.length; i += 3) y0 = Math.min(y0, g.pos[i]);
          for (let i = 0; i < g.pos.length; i += 3) if (g.pos[i + 1] > y0 + 2.6) up.push(g.pos[i], g.pos[i + 1], g.pos[i + 2]);       // above a car's roof on level ground
          crownPts = up.length >= 12 ? extremes(new Float32Array(up), true).pts : []; if (!crownPts.length) crownPts = null; }
        for (let i = 0; i < n; i++) {
          if (offRoad.has(i)) continue;
          const M = instM(i);
          if (local) { const a = new T.Vector3(local[0], local[1], local[2]).applyMatrix4(M), b2 = new T.Vector3(local[3], local[4], local[5]).applyMatrix4(M), sc = new T.Vector3().setFromMatrixScale(M);
            const sh = { t: 'cap', f: addF([a.x, a.y, a.z, b2.x, b2.y, b2.z, local[6] * (sc.x + sc.z) / 2]) }; const bb = new T.Box3().setFromPoints([a, b2]).expandByScalar(local[6] * sc.x); push(sh, bb, 'solid', name); stat.cap++;
            // the branches from 2.6 m up (clear of a car's roof on level ground): a car on higher ground beside the tree meets them, and so does the camera
            if (crownPts) { const cp = xform(new Float32Array(crownPts), M); push({ t: 'hull', f: addF(cp), n: cp.length / 3 }, bbox(cp), 'solid', name); stat.hull++; }
            continue; }
          const p = xform(new Float32Array(lex), M), bb = bbox(p), sz = bb.getSize(new T.Vector3());
          if (Math.max(sz.x, sz.y, sz.z) < 0.3 || (kind === 'ground' && sz.y < 0.4)) { stat.skipped++; continue; }
          push({ t: 'hull', f: addF(p), n: p.length / 3 }, bb, ROOF.test(mn) ? 'roof' : 'solid', name); stat.hull++;
        }
        continue;
      }
      const wp = xform(g.pos, W);
      if (kind === 'trunk') { const cap = trunkCapsule(wp); if (cap) { const bb = new T.Box3(new T.Vector3(cap[0], cap[1], cap[2]), new T.Vector3(cap[3], cap[4], cap[5])).expandByScalar(cap[6]); push({ t: 'cap', f: addF(cap) }, bb, 'solid', name); stat.cap++; } continue; }
      emitPrim(wp, g.idx, kind, name, mn);
    }
    // a node's small parts: each its own hull, or (railings, tile rows, a facade's pilasters and cornices) a hull per 4 m piece
    // parts that touch (boxes within 0.2 m) are joined; a joined group longer than 4.5 m (a railing, a coping) is cut into
    // 4 m pieces. Parts apart stay apart (a flock of sheep is not one hull over the grass between them)
    if (small.length) {
      const bs = small.map(([c]) => bbox(c.pos)), par = small.map((_, i) => i), find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
      const grid = new Map(); bs.forEach((b, i) => { for (let gx = Math.floor(b.min.x / 2); gx <= Math.floor(b.max.x / 2); gx++) for (let gz = Math.floor(b.min.z / 2); gz <= Math.floor(b.max.z / 2); gz++) { const k = gx + ',' + gz; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(i); } });
      for (const l of grid.values()) for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) { const A = bs[l[a]].clone().expandByScalar(0.1); if (A.intersectsBox(bs[l[b]].clone().expandByScalar(0.1))) par[find(l[a])] = find(l[b]); }
      const groups = new Map(); small.forEach((x, i) => { const r = find(i); let g = groups.get(r); if (!g) groups.set(r, g = []); g.push(i); });
      for (const g of groups.values()) {
        const [, k, nm] = small[g[0]], B2 = new T.Box3(); for (const i of g) B2.union(bs[i]); const z = B2.getSize(new T.Vector3());
        if (Math.max(z.x, z.z) <= 4.5) { hullShape(merge(g.map((i) => small[i][0])), k, nm); continue; }
        const cells = new Map(); for (const i of g) { const m = bs[i].getCenter(new T.Vector3()), key = `${Math.floor(m.x / 4)},${Math.floor(m.y / 3)},${Math.floor(m.z / 4)}`; let l = cells.get(key); if (!l) cells.set(key, l = []); l.push(small[i][0]); }
        for (const l of cells.values()) hullShape(merge(l), k, nm);
      }
    }
    small = [];
  }
  // quantized: every point as int16 centimetres from its shape's box minimum (shapes are < 655 m); capsules (7 numbers) the same
  const Q = [];
  for (const sh of shapes) { const n = sh.t === 'cap' ? 2 : sh.n, o = sh.f; sh.q = Q.length;
    const ext = Math.max(sh.bb[3] - sh.bb[0], sh.bb[4] - sh.bb[1], sh.bb[5] - sh.bb[2]), u = Math.max(1, Math.ceil(ext / 655)); if (u > 1) sh.u = u;   // (u: cm a step, for shapes over 655 m)
    for (let k = 0; k < n; k++) for (let a = 0; a < 3; a++) Q.push(Math.round((F[o + k * 3 + a] - sh.bb[a]) * 100 / u));
    if (sh.t === 'cap') sh.r = r2(F[o + 6]); delete sh.f; }
  if (Q.some((v) => v < 0 || v > 65535)) throw Error('shape too large to quantize');
  const head = new Uint32Array([Q.length, I.length]), q16 = new Uint16Array(Q), pad = Buffer.alloc((4 - (q16.byteLength % 4)) % 4);
  const bin = Buffer.concat([Buffer.from(head.buffer), Buffer.from(q16.buffer), pad, Buffer.from(new Uint32Array(I).buffer)]);
  fs.writeFileSync(path.join(dir, 'collision.bin'), bin);
  fs.writeFileSync(path.join(dir, 'collision.json'), JSON.stringify({ note: 'round 15 collision set (tools/build_colliders.mjs), station-local glTF frame', shapes }));
  console.log(sid, JSON.stringify(stat), 'shapes', shapes.length, 'bin', (bin.length / 1024).toFixed(0) + ' KiB', 'json', (fs.statSync(path.join(dir, 'collision.json')).size / 1024).toFixed(0) + ' KiB');
}
