/* The land between the stations (round 8). Everything here is in Blender world metres (x east,
   y north, z up) unless named otherwise.
   · land.png (tools/build_drive_land.py): aridity and 'keep' (station cores and object footprints) on
     an 8 m grid. Where keep is 0 the exported height tiles get
       relief   rolling ground 1-3 m in pasture and steppe, low hummocks in gravel desert, and wind-
                aligned dune ridges up to 11 m where the land is sand; nothing within 12 m of a road
       a road bed the terrain is cut / filled to 0.15 m below the route line within 4 m of it,
                blending back over 14 m, so the road is never buried or floating
     The same adjust() feeds the drawn tiles, the physics heightfields and the scatter, so the car,
     the ground and the rocks agree.
   · the ranges between the stations (round 9, terrain/relief.png from tools/ranges): each station is a
     room walled by sculpted ranges up to ~170 m, the roads pass through gorges; added on top of the above
     (range()), so the drawn tiles, physics and scatter all carry them
   · the road between stations: a ribbon along routes.json (5.5 m asphalt, gravel shoulders, white
     edge lines, dashed centre line) drawn where the stations' own road meshes are not (keep < 0.6)
   · roadside scatter: rocks (three weathered shapes, triplanar scan texture, tinted by aridity) and
     scrub (ST01's tall grass clumps, greener in pasture, straw in steppe) within 160 m of the road,
     outside the station cores, generated per 64 m cell around the car
   · round 11: relief.png carries a 30 m bias (the stage-1 hills are carved by the erosion too); the ranges' own
     vegetation (RangeVeg): spruce in Yunnan, autumn trees and scrub in Beijing, green broadleaf toward Nanjing and
     Shanghai, a few lone trees on the pasture's hills */
import * as T from 'three';
import { decodePNG } from './util.js';
import { withAir } from './sky.js';
import { cardBroadleaf, cardSpruce, cardShrub, cardMaterial, leafTexture, frondTexture } from './veg.js';

const X0 = -1792, Y0 = -1280, CELL = 8, NX = 448, NY = 320;
// round 9: the ranges between the stations (terrain/relief.png, .work tools design.mjs), 4 m grid in cm
const RS = 4, RNX = 897, RNY = 641;
// inside these radii of a station the station's own road meshes are trusted and its hero ground is
// left as exported; beyond them the drawn road and its bed take over (ST04 keeps its paved axis)
const ROAD_CORE = { ST01: 110, ST02: 150, ST03: 180, ST04: 260, ST05: 160, ST06: 200, ST07: 260 };
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => vnoise(x, y) * 0.5 + vnoise(x * 2.03 + 5.1, y * 2.03 - 3.7) * 0.25 + vnoise(x * 4.1 - 1.3, y * 4.1 + 8.2) * 0.15 + vnoise(x * 8.3, y * 8.3) * 0.1;

export class Land {
  async init(routes, stations) {
    this.cores = stations.map((s) => [s.origin[0], s.origin[1], ROAD_CORE[s.id] ?? 150]);
    const [img, rel] = await Promise.all([decodePNG(new URL('./terrain/land.png', import.meta.url)), decodePNG(new URL('./terrain/relief.png', import.meta.url))]);
    this.rel = new Float32Array(RNX * RNY);
    for (let r = 0; r < RNY; r++) for (let x = 0; x < RNX; x++) this.rel[(RNY - 1 - r) * RNX + x] = rel.data[r * RNX + x] / 100 - 30;   // round 11: +30 m bias (carved hills)
    this.ar = new Float32Array(NX * NY); this.keep = new Float32Array(NX * NY);
    for (let r = 0; r < NY; r++) for (let x = 0; x < NX; x++) {                // PNG row 0 = north
      const s = (r * NX + x) * img.ch, o = (NY - 1 - r) * NX + x;
      this.ar[o] = img.data[s] / 255; this.keep[o] = img.data[s + 1] / 255;
    }
    // distance to the nearest route centreline and the route height there
    this.rd = new Float32Array(NX * NY).fill(999); this.rz = new Float32Array(NX * NY);
    this.routes = routes.map((r) => r.points);
    // segments bucketed on a 48 m grid (each into every cell its 60 m-padded box touches): road() reads
    // only its own cell instead of all ~3,300 segments, per terrain vertex
    this.seg = new Map();
    for (const pts of this.routes) for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      for (let gx = Math.floor((Math.min(ax, bx) - 60) / 48); gx <= Math.floor((Math.max(ax, bx) + 60) / 48); gx++)
        for (let gy = Math.floor((Math.min(ay, by) - 60) / 48); gy <= Math.floor((Math.max(ay, by) + 60) / 48); gy++) {
          const k = gx * 100003 + gy; let l = this.seg.get(k); if (!l) this.seg.set(k, l = []); l.push(pts[i], pts[i + 1]);
        }
    }
    for (const pts of this.routes) for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay, az] = pts[i], [bx, by, bz] = pts[i + 1], R = 90;
      const gx0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - X0) / CELL)), gx1 = Math.min(NX - 1, Math.ceil((Math.max(ax, bx) + R - X0) / CELL));
      const gy0 = Math.max(0, Math.floor((Math.min(ay, by) - R - Y0) / CELL)), gy1 = Math.min(NY - 1, Math.ceil((Math.max(ay, by) + R - Y0) / CELL));
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
        const px = X0 + gx * CELL, py = Y0 + gy * CELL, t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / L2));
        const d = Math.hypot(px - ax - dx * t, py - ay - dy * t), k = gy * NX + gx;
        if (d < this.rd[k]) { this.rd[k] = d; this.rz[k] = az + (bz - az) * t; }
      }
    }
    return this;
  }
  /** bilinear sample of a grid at Blender world (x, y); grid nodes sit at X0 + i * CELL */
  sample(g, x, y) {
    const fx = Math.min(NX - 1.001, Math.max(0, (x - X0) / CELL)), fy = Math.min(NY - 1.001, Math.max(0, (y - Y0) / CELL));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * NX + i;
    return g[k] * (1 - u) * (1 - v) + g[k + 1] * u * (1 - v) + g[k + NX] * (1 - u) * v + g[k + NX + 1] * u * v;
  }
  /** exact distance to the nearest route centreline (near roads the grid is too coarse) and its height */
  road(x, y) {
    if (this.sample(this.rd, x, y) > 40) return { d: this.sample(this.rd, x, y), z: this.sample(this.rz, x, y) };
    let bd = Infinity, bz = 0;
    const l = this.seg.get(Math.floor(x / 48) * 100003 + Math.floor(y / 48)) || [];
    for (let i = 0; i < l.length; i += 2) {
      const [ax, ay, az] = l[i], [bx, by, bz2] = l[i + 1];
      const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - ax - dx * t, y - ay - dy * t); if (d < bd) { bd = d; bz = az + (bz2 - az) * t; }
    }
    return { d: bd, z: bz };
  }
  aridity(x, y) { return this.sample(this.ar, x, y); }
  /** 0 inside a station's road core, 1 beyond it (40 m ramp) */
  outside(x, y) { let o = 1; for (const [cx, cy, r] of this.cores) o = Math.min(o, sm(r - 40, r, Math.hypot(x - cx, y - cy))); return o; }
  free(x, y) { return 1 - this.sample(this.keep, x, y); }
  /** relief (m) at a point, before the road bed */
  relief(x, y, a) {
    const roll = (fbm(x / 110, y / 110) - 0.5) * 2 * (1.0 + 2.2 * Math.min(a, 0.7));
    // dune ridges: transverse to a wind from the north-west, wandering, steeper on the lee
    const u = (x * 0.8 - y * 0.6) / 95 + (fbm(x / 300, y / 300) - 0.5) * 2.2, w = (x * 0.6 + y * 0.8) / 260;
    const t = u + (fbm(w, u * 0.15) - 0.5) * 0.8, f = t - Math.floor(t);
    const ridge = f < 0.7 ? Math.pow(f / 0.7, 1.6) : Math.pow((1 - f) / 0.3, 0.8);
    const dunes = ridge * (6 + 5 * fbm(x / 200 + 3, y / 200)) * sm(0.72, 0.9, a);
    return roll * (1 - 0.7 * sm(0.72, 0.9, a)) + dunes;
  }
  /** the ranges between the stations (m above the adjusted ground; 0 in the gorges, cores and hero views) */
  range(x, y) {
    const fx = (x - X0) / RS, fy = (y - Y0) / RS; if (fx < 0 || fy < 0 || fx >= RNX - 1 || fy >= RNY - 1) return 0;
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * RNX + i, g = this.rel;
    return g[k] * (1 - u) * (1 - v) + g[k + 1] * u * (1 - v) + g[k + RNX] * (1 - u) * v + g[k + RNX + 1] * u * v;
  }
  /** the drawn / simulated terrain height at Blender world (x, y), given the exported height h */
  adjust(x, y, h) { return this.ground(x, y, h) + this.range(x, y); }
  /** round 15: the road bed in a station's detail patch (the fine grid around its core, drawn from the exported heights,
      which adjust() never sees): outside the road core only, the ~1:1 bank of kept ground. A dune in ST02's patch stood
      27 m over the road to ST03 and the car met a wall of sand (it used to drive on an invisible ribbon through it) */
  bed(x, y, z) {
    const out = this.outside(x, y); if (out < 0.002) return z;
    const r = this.road(x, y), dz = Math.abs(r.z - 0.15 - z), steep = 1 - sm(10, 10 + Math.max(8, dz), r.d);
    return z + (r.z - 0.15 - z) * Math.min(1, out * 2) * steep;
  }
  ground(x, y, h) {
    const free = this.free(x, y), out = this.outside(x, y); if (free < 0.002 && out < 0.002) return h;
    const r = this.road(x, y); if (free < 0.002 && r.d > 10 && r.d > 10 + Math.abs(r.z - h) + 8) return h;
    // the stage-1 tiles rise into 40-50 m 'curtain' walls along the world's south and west edges; outside
    // the station cores they are pressed down to rounded ridges (excess over the road level x 0.35)
    const edge = Math.min(x - X0, y - Y0, -X0 - x, -Y0 - y), ex = h - (r.z + 10);
    if (ex > 0 && free > 0.002) h -= ex * 0.65 * free * (1 - sm(150, 320, edge));
    let z = h + (free > 0.002 ? this.relief(x, y, this.aridity(x, y)) * free * sm(12, 60, r.d) : 0);
    // the road bed: also under kept trees beside the road, not in cores. Its width grows with the cut or fill
    // depth so the bank is at most ~1:2.5 (a fixed 14 m blend left 40 deg faceted walls where the route
    // runs through a hill)
    // in the kept ground around a station's objects the bank is ~1:1 (a cut-off there stood as a 50 m vertical
    // slab where the stage-1 mountain road into ST03 runs above its valley floor, survey #34, rounds 8-9)
    const dz = Math.abs(r.z - 0.15 - z), wide = 1 - sm(4, 4 + Math.max(14, 2.5 * dz), r.d), steep = 1 - sm(10, 10 + Math.max(8, dz), r.d);
    // (round 15: the whole bed from half-way up the core's ramp, where the ribbon starts (roadGeometry: outside >= 0.5);
    // with out alone the ground came up to the road only at the core's edge and the ribbon's first metres hung in the air)
    const bed = Math.min(1, out * 2) * (steep + (wide - steep) * sm(0, 1, free));      // kept ground: a ~1:1 bank, never a wall
    return z + (r.z - 0.15 - z) * bed;
  }
}

/* ---------- the road between stations ---------- */
/* Round 14 (toward 审计/效果图/目标): worn asphalt (polished wheel paths, darker patches, sealed cracks, broad tone
   changes), a grey gravel shoulder whose outer edge frays into the verge (the ribbon is cut away there and the
   ground shows through), and around the pasture (ST01) a two-track dirt road: two compacted ruts with grass up the
   middle, its edge ragged, giving way to the asphalt 170-215 m out. ROAD_GLSL is shared with ST01's ground, which
   draws the same dirt track inside the station from a distance-to-centreline map (terrain.js). */
export const ROAD_GLSL = /* glsl */`
  float rdH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float rdN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rdH(i), rdH(i + vec2(1, 0)), f.x), mix(rdH(i + vec2(0, 1)), rdH(i + vec2(1, 1)), f.x), f.y); }
  // the pasture's dirt track at |u| m from the centreline (b: Blender x, y); alpha 0 beyond its ragged edge
  vec4 dirtTrack(vec2 b, float au, highp sampler2DArray tc){
    float edge = 2.05 + (rdN(b * 0.35) - 0.5) * 0.55 + (rdN(b * 2.1) - 0.5) * 0.2;
    float gl = dot(texture(tc, vec3(b * 0.45, 6.0)).rgb, vec3(0.2126, 0.7152, 0.0722)) / 0.25;
    vec3 soil = vec3(0.30, 0.19, 0.105) * mix(1.0, clamp(gl, 0.6, 1.5), 0.35) * (0.82 + 0.36 * rdN(b * 0.35)) * (0.92 + 0.16 * rdN(b * 2.3));
    float rut = smoothstep(0.36, 0.12, abs(au - 0.86 - (rdN(b * 0.08) - 0.5) * 0.16));
    vec3 c = mix(soil, soil * vec3(0.82, 0.8, 0.8) * mix(1.0, clamp(gl, 0.8, 1.2), 0.3), rut);           // ruts: compacted, darker, smoother
    float med = smoothstep(0.32, 0.12, au) * smoothstep(0.3, 0.6, rdN(b * 5.0 + 3.0));
    vec3 grass = vec3(0.12, 0.15, 0.045) * (0.8 + 0.4 * rdN(b * 6.0));
    c = mix(c, grass, med * 0.75);                                                                     // a thin grassy strip up the middle
    c = mix(c, grass * 0.95, smoothstep(edge - 0.3, edge, au) * smoothstep(0.4, 0.7, rdN(b * 5.5)) * 0.8);   // grass creeping in at the edge
    return vec4(c, 1.0 - smoothstep(edge - 0.04, edge + 0.04, au));
  }`;
export function roadMaterial(tex) {
  const m = new T.MeshStandardMaterial({ roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  m.name = 'ROAD · 站间公路';
  m.customProgramCacheKey = () => 'road14';
  withAir(m, (sh) => {
    Object.assign(sh.uniforms, { tCol: { value: tex.col }, tNor: { value: tex.nor } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aRoad; varying vec2 vRoad; varying vec3 vRW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vRoad = aRoad; vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform highp sampler2DArray tCol, tNor; varying vec2 vRoad; varying vec3 vRW;\n' + ROAD_GLSL)
      .replace('#include <map_fragment>', `
        { vec2 uv = vec2(vRW.x, vRW.z), b = vec2(vRW.x, -vRW.z); float u = vRoad.x, au = abs(u), along = vRoad.y;
          vec3 asph = texture(tCol, vec3(uv, 7.0)).rgb * (0.86 + 0.28 * rdN(b * 0.12)) * (0.93 + 0.14 * rdN(b * 0.9));
          // wheel paths (lane centres at +-1.375 m, wheels +-0.78 from there): darker from rubber, a lighter oil-free strip between
          float lane = abs(au - 1.375), track = smoothstep(0.32, 0.12, abs(lane - 0.78));
          asph *= (1.0 - 0.12 * track) * (1.0 + 0.06 * smoothstep(0.25, 0.0, lane));
          // patches: a later, darker asphalt in rectangles here and there
          float ci = floor(along / 11.0), la = along - ci * 11.0, a0 = rdH(vec2(ci, 1.7)) * 5.0, len = 1.6 + rdH(vec2(ci, 2.9)) * 4.5;
          float u0 = -2.5 + rdH(vec2(ci, 5.3)) * 2.8, pw = 0.8 + rdH(vec2(ci, 6.1)) * 1.8;
          float pch = step(0.68, rdH(vec2(ci, 3.1))) * step(a0, la) * step(la, a0 + len) * step(u0, u) * step(u, u0 + pw);
          asph = mix(asph, asph * 0.6 + vec3(0.004), pch);
          // sealed cracks: some transverse, a wandering one along the edge
          float tc = rdH(vec2(floor(along / 7.0), 8.8)), tp = fract(along / 7.0) * 7.0 - 1.5 - tc * 4.0 + (rdN(vec2(u * 1.6, along * 0.2)) - 0.5) * 0.4;
          float crack = smoothstep(0.04, 0.015, abs(tp)) * step(0.5, tc) * smoothstep(2.7, 2.3, au);
          crack = max(crack, smoothstep(0.035, 0.012, abs(au - 2.18 - (rdN(vec2(along * 0.09, u > 0.0 ? 2.0 : 9.0)) - 0.5) * 0.45)) * step(0.45, rdN(vec2(along * 0.04, 7.0))));
          asph *= 1.0 - 0.5 * crack * (1.0 - pch);
          // shoulder: grey gravel (the scan, mostly desaturated), the asphalt edge broken a little
          vec3 grav = texture(tCol, vec3(uv * 0.8, 6.0)).rgb; grav = mix(vec3(dot(grav, vec3(0.2126, 0.7152, 0.0722))), grav, 0.3) * 1.05;
          grav *= 0.82 + 0.3 * rdN(b * 1.3);
          float sEdge = 2.8 + (rdN(vec2(along * 0.7, u > 0.0 ? 1.0 : 4.0)) - 0.5) * 0.14, shoulder = smoothstep(sEdge - 0.03, sEdge + 0.03, au);
          vec3 c = mix(asph, grav, shoulder);
          float edgeL = smoothstep(0.07, 0.03, abs(au - 2.45)) * (1.0 - shoulder);
          float dash = smoothstep(0.06, 0.03, abs(u)) * step(fract(along / 9.0), 0.33);
          float wear = (0.55 + 0.45 * rdH(vec2(floor(along / 3.0), 1.0))) * (0.75 + 0.25 * rdN(b * 2.0));
          c = mix(c, vec3(0.78, 0.77, 0.72), max(edgeL, dash) * wear * (1.0 - 0.6 * pch));
          // the verge: gravel thins out into the ground, which shows through where the ribbon is cut away
          float gEdge = 3.2 + (rdN(vec2(along * 0.45, u > 0.0 ? 3.0 : 5.0)) - 0.5) * 0.6 + (rdN(b * 3.3) - 0.5) * 0.22;
          float a = 1.0 - smoothstep(gEdge - 0.02, gEdge + 0.02, au);
          // the pasture: a dirt track
          float dk = 1.0 - smoothstep(170.0, 215.0, length(b));
          if (dk > 0.0) { vec4 d = dirtTrack(b, au, tCol); c = mix(c, d.rgb, dk); a = mix(a, d.a, dk); }
          if (a < 0.5) discard;
          diffuseColor.rgb = c; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 0.85;');
  });
  return m;
}
/** ribbon geometry along a route, outside the stations' road cores (inside them the station roads are drawn) */
export function roadGeometry(land, pts, b2t) {
  const pos = [], road = [], idx = []; let along = 0, prevKeep = true, base = -1;
  const offs = [-3.6, -2.75, 0, 2.75, 3.6], drop = [0.1, 0.0, 0.0, 0.0, 0.1];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(0, i - 1)];
    if (i) along += Math.hypot(p[0] - o[0], p[1] - o[1]);
    const keep = land.outside(p[0], p[1]) < 0.5;
    if (keep) { prevKeep = true; continue; }
    let dx = q[0] - o[0], dy = q[1] - o[1]; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const start = prevKeep; prevKeep = false;
    const k = pos.length / 3;
    for (let j = 0; j < 5; j++) {
      const x = p[0] - dy * offs[j], y = p[1] + dx * offs[j];
      pos.push(...b2t([x, y, p[2] - 0.02 - drop[j]]).toArray()); road.push(offs[j], along);
    }
    if (!start) for (let j = 0; j < 4; j++) idx.push(k - 5 + j, k + j, k - 5 + j + 1, k - 5 + j + 1, k + j, k + j + 1);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('aRoad', new T.Float32BufferAttribute(road, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/* ---------- roadside rocks and scrub ---------- */
function rockGeometry(seed) {
  const g = new T.IcosahedronGeometry(1, 3), p = g.getAttribute('position'), v = new T.Vector3();
  const sx = 0.9 + hash2(seed, 1) * 0.6, sz = 0.7 + hash2(seed, 2) * 0.5, sy = 0.45 + hash2(seed, 3) * 0.35;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.3 + seed * 7, v.y * 1.3 + v.z * 1.1 + seed) - 0.5, strata = Math.sin(v.y * 9 + seed) * 0.03;
    v.multiplyScalar(1 + n * 0.55 + strata); v.x *= sx; v.z *= sz; v.y = v.y * sy + 0.35 * sy;   // flat-bottomed, sunk a little
    if (v.y < 0) v.y *= 0.3;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); return g;
}
function rockMaterial(tex) {
  const m = new T.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  m.name = 'ROCK · 路边碎石'; m.customProgramCacheKey = () => 'rock8';
  withAir(m, (sh) => {
    Object.assign(sh.uniforms, { tCol: { value: tex.col } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOW; varying vec3 vON;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vOW = transformed * 1.7; vON = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform highp sampler2DArray tCol; varying vec3 vOW; varying vec3 vON;')
      .replace('#include <map_fragment>', `{ vec3 a = abs(normalize(vON)); a /= a.x + a.y + a.z;
          vec3 c = texture(tCol, vec3(vOW.zy, 4.0)).rgb * a.x + texture(tCol, vec3(vOW.xz, 4.0)).rgb * a.y + texture(tCol, vec3(vOW.xy, 4.0)).rgb * a.z;
          diffuseColor.rgb = c * 1.15; }`);
  });
  return m;
}

export class Roadside {
  constructor(scene, land, world, protos, { mobile }) {
    Object.assign(this, { scene, land, world, mobile });
    this.cells = new Map(); this.R = mobile ? 220 : 240;
    this.rocks = [0, 1, 2].map((k) => { const im = new T.InstancedMesh(rockGeometry(k + 1), rockMaterial(world.terrainTex), 1500);
      im.count = 0; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; im.name = 'roadside rocks'; world.prep(im.material); scene.add(im); return im; });
    this.scrub = [];
    for (const src of protos) {
      const meshes = src.isMesh ? [src] : src.children.filter((o) => o.isMesh);
      const parts = meshes.map((m) => { const im = new T.InstancedMesh(m.geometry, m.material, mobile ? 2500 : 3000); im.count = 0; im.frustumCulled = false; im.receiveShadow = true; im.name = 'roadside scrub'; scene.add(im); return im; });
      for (const q of parts.slice(1)) q.instanceMatrix = parts[0].instanceMatrix;
      this.scrub.push(parts);
    }
    this.last = null; this.lastCol = null;
    // round 15: rocks are solid: a hull per rock near the car (the points of each shape extreme in 26 directions)
    this.rockPts = this.rocks.map((im) => { const p = im.geometry.getAttribute('position'), v = new T.Vector3(), out = [];
      for (const d of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[1,1,0],[1,-1,0],[-1,1,0],[-1,-1,0],[1,0,1],[1,0,-1],[-1,0,1],[-1,0,-1],[0,1,1],[0,1,-1],[0,-1,1],[0,-1,-1],[1,1,1],[1,1,-1],[1,-1,1],[1,-1,-1],[-1,1,1],[-1,1,-1],[-1,-1,1],[-1,-1,-1]]) {
        let best = -Infinity, bi = 0; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const s = v.x * d[0] + v.y * d[1] + v.z * d[2]; if (s > best) { best = s; bi = i; } }
        v.fromBufferAttribute(p, bi); out.push(v.clone()); }
      return out; });
  }
  /** round 15: hulls for the rocks within 90 m of the focus (three-space), kept in step as the car moves */
  colliders(focus) {
    const ph = this.physics; if (!ph) return;
    const fx = focus.x, fy = -focus.z; if (this.lastCol && Math.hypot(fx - this.lastCol[0], fy - this.lastCol[1]) < 8) return; this.lastCol = [fx, fy];
    const want = new Map(), R = ph.R;
    for (const items of this.cells.values()) for (const it of items) {
      if (it.kind !== 'rock' || it.z === null || it.s < 0.45 || Math.hypot(it.x - fx, it.y - fy) > 90) continue;
      const key = 'rock:' + it.x.toFixed(1) + ',' + it.y.toFixed(1);
      want.set(key, () => { const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), it.yaw), P = new Float32Array(26 * 3);
        this.rockPts[it.i].forEach((v, k) => { const w = v.clone().multiplyScalar(it.s).applyQuaternion(q); P[k * 3] = w.x + it.x; P[k * 3 + 1] = w.y + it.z - 0.1 * it.s; P[k * 3 + 2] = w.z - it.y; });
        return R.ColliderDesc.convexHull(P); });
    }
    ph.syncDynamic('rock:', want);
  }
  /** instances of one 64 m cell: [{kind, i (prototype), x, y, z, s, yaw, col}] */
  cell(cx, cy) {
    const out = [], L = this.land;
    for (let k = 0; k < 90; k++) {
      const x = (cx + hash2(cx * 7 + k, cy * 3)) * 64, y = (cy + hash2(cx * 5, cy * 11 + k * 3)) * 64, r = hash2(x, y);
      const free = L.free(x, y); if (free < 0.6) continue;
      if (L.range(x, y) > 1.5) continue;                     // not on the ranges (their faces are rock; coarse tiers would float them)
      const rd = L.sample(L.rd, x, y); if (rd < 7 || rd > 160) continue;
      const a = L.aridity(x, y), near = 1 - sm(40, 160, rd) * 0.6;
      const pRock = (0.05 + 0.18 * sm(0.4, 0.65, a) * (1 - sm(0.82, 0.95, a)) + 0.04 * sm(0.85, 0.95, a)) * near;
      const pScrub = (0.32 * sm(0.12, 0.35, a) * (1 - sm(0.6, 0.85, a)) + 0.12 * (1 - sm(0.2, 0.35, a)) + 0.05 * sm(0.8, 0.9, a)) * near;
      const yaw = hash2(k, x) * 6.283;
      // round 9: the region's palette (rooms.js): greener and cooler in Yunnan and Nanjing, gold toward the deserts
      const tn = this.world.rooms?.tint(x, y) ?? [1, 0.82, 0.62, 0.3], tm = (tn[0] + tn[1] + tn[2]) / 3, rt = [tn[0] / tm, tn[1] / tm, tn[2] / tm];
      if (r < pRock) out.push({ kind: 'rock', i: k % 3, x, y, s: 0.35 + Math.pow(hash2(y, k), 3) * 2.2, yaw,
        col: new T.Color().setRGB(1.0, (0.92 - 0.18 * a) * (1 - 0.12 * tn[3]), (0.86 - 0.32 * a) * (1 - 0.2 * tn[3])) });
      else if (r < pRock + pScrub) {
        const dry = sm(0.15, 0.55, a);
        out.push({ kind: 'scrub', i: k % this.scrub.length, x, y, s: 0.9 + hash2(x, k) * 0.9 + dry * 0.4, yaw,
          col: new T.Color().setRGB((1.0 + 0.5 * dry) * rt[0], (1.0 + 0.15 * dry) * rt[1], (1.0 - 0.25 * dry) * rt[2]) });
      }
    }
    return out;
  }
  update(focus) {                                            // focus: three-space point
    const fx = focus.x, fy = -focus.z;
    if (this.last && Math.hypot(fx - this.last[0], fy - this.last[1]) < 24) return;
    this.last = [fx, fy];
    const m = new T.Matrix4(), q = new T.Quaternion(), s = new T.Vector3(), p = new T.Vector3(), up = new T.Vector3(0, 1, 0);
    const n = { rock: [0, 0, 0], scrub: this.scrub.map(() => 0) }, cap = { rock: 1500, scrub: this.mobile ? 2500 : 3000 };
    let budget = 4;
    const R = this.R, c0x = Math.floor((fx - R) / 64), c1x = Math.floor((fx + R) / 64), c0y = Math.floor((fy - R) / 64), c1y = Math.floor((fy + R) / 64);
    for (let cx = c0x; cx <= c1x; cx++) for (let cy = c0y; cy <= c1y; cy++) {
      const key = cx + ',' + cy; let items = this.cells.get(key);
      if (!items) {
        if (budget-- <= 0) { this.last = null; continue; }        // at most a few new cells per frame; the rest next frame
        items = this.cell(cx, cy); for (const it of items) it.z = this.world.heightAt(it.x, it.y); if (items.every((it) => it.z !== null)) this.cells.set(key, items);
      }
      for (const it of items) {
        if (it.z === null || Math.hypot(it.x - fx, it.y - fy) > R) continue;
        const arr = it.kind === 'rock' ? this.rocks[it.i] : this.scrub[it.i][0], list = n[it.kind];
        if (list[it.i] >= cap[it.kind]) continue;
        q.setFromAxisAngle(up, it.yaw); p.set(it.x, it.z - (it.kind === 'rock' ? 0.1 * it.s : 0.03), -it.y); s.setScalar(it.s);
        m.compose(p, q, s); arr.setMatrixAt(list[it.i], m); arr.setColorAt(list[it.i], it.col); list[it.i]++;
      }
    }
    if (this.cells.size > 600) this.cells.clear();
    this.rocks.forEach((im, i) => { im.count = n.rock[i]; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; });
    this.scrub.forEach((parts, i) => { for (const im of parts) { im.count = n.scrub[i]; im.instanceColor = parts[0].instanceColor; } parts[0].instanceMatrix.needsUpdate = true; if (parts[0].instanceColor) parts[0].instanceColor.needsUpdate = true; });
  }
}

/* ---------- round 11: the ranges' own vegetation ---------- */
// Regional cover on the range slopes (not near the road, not on bare crests or cliffs): spruce stands in Yunnan
// (where the ground shader darkens its stands), autumn trees and scrub in Beijing (smoke tree red, oak orange,
// birch gold), green broadleaf in Nanjing and around Shanghai, a few lone trees on the pasture's hills, almost
// nothing toward the deserts. Low-poly instanced shapes built here, streamed per 64 m cell around the focus.
function th(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }      // = the ground shader's th()
function tn(x, y) { const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = th(ix, iy), b = th(ix + 1, iy), c = th(ix, iy + 1), d = th(ix + 1, iy + 1); return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy; }
function tfbm(x, y) { let s = 0, a = 0.5; for (let i = 0; i < 5; i++) { s += tn(x, y) * a; x *= 2; y *= 2; a *= 0.6; } return s / 0.92; }
function spruceGeometry() {
  const parts = [];
  const trunk = new T.CylinderGeometry(0.05, 0.08, 0.3, 5, 1, true); trunk.translate(0, 0.15, 0); parts.push([trunk, 0.25]);
  for (const [y, r, h] of [[0.12, 0.36, 0.42], [0.36, 0.28, 0.38], [0.58, 0.2, 0.3], [0.78, 0.11, 0.24]]) { const c = new T.ConeGeometry(r, h, 7, 1, true); c.translate(0, y + h / 2, 0); parts.push([c, 0.55 + y * 0.5]); }
  return mergeShade(parts);
}
function broadleafGeometry(seed) {
  const parts = []; const trunk = new T.CylinderGeometry(0.03, 0.05, 0.45, 5, 1, true); trunk.translate(0, 0.22, 0); parts.push([trunk, 0.25]);
  for (let i = 0; i < 4; i++) { const g = new T.IcosahedronGeometry(0.22 + 0.1 * hash2(seed, i), 0); const a = i * 2.1 + seed;
    g.scale(1, 0.8, 1); g.translate(Math.cos(a) * 0.16 * (i > 0), 0.55 + 0.12 * hash2(i, seed) + (i === 0) * 0.12, Math.sin(a) * 0.16 * (i > 0)); parts.push([g, 0.7 + 0.15 * i]); }
  return mergeShade(parts);
}
function scrubGeometry() { const g = new T.IcosahedronGeometry(0.5, 1); g.scale(1, 0.6, 1); g.translate(0, 0.22, 0); return mergeShade([[g, 0.8]]); }
/** merge parts; a per-vertex shade (darker low in the crown) in the colour attribute */
function mergeShade(parts) {
  const pos = [], nor = [], col = [], idx = []; let base = 0;
  for (const [g0, k] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0; g.computeVertexNormals();
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); const s = k * (0.75 + 0.35 * Math.min(1, p.getY(i))); col.push(s, s, s); idx.push(base + i); }
    base += p.count;
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.setIndex(idx); return g;
}
const VEG = {   // per region: [kind, density per candidate, colours (linear), height range m]
  ST01: [['broad', 0.03, [[0.10, 0.15, 0.05], [0.16, 0.17, 0.06]], [6, 10]], ['scrub', 0.05, [[0.20, 0.18, 0.08]], [1.5, 2.5]]],
  ST02: [['scrub', 0.02, [[0.22, 0.20, 0.10]], [1, 1.8]]],
  ST03: [['spruce', 0.62, [[0.025, 0.05, 0.03], [0.035, 0.065, 0.035], [0.045, 0.07, 0.04]], [11, 24]], ['scrub', 0.08, [[0.10, 0.15, 0.06]], [1.2, 2.2]]],
  ST04: [['broad', 0.34, [[0.42, 0.07, 0.03], [0.55, 0.22, 0.04], [0.60, 0.42, 0.06], [0.25, 0.14, 0.05], [0.18, 0.16, 0.06]], [4, 9]], ['scrub', 0.3, [[0.38, 0.10, 0.04], [0.45, 0.25, 0.06], [0.24, 0.16, 0.07]], [1.5, 3]]],
  ST05: [['broad', 0.5, [[0.05, 0.12, 0.03], [0.08, 0.16, 0.04], [0.11, 0.18, 0.05]], [8, 15]], ['scrub', 0.15, [[0.08, 0.14, 0.04]], [1.5, 2.5]]],
  ST06: [['scrub', 0.015, [[0.20, 0.17, 0.08]], [1, 1.8]]],
  ST07: [['broad', 0.3, [[0.05, 0.11, 0.04], [0.08, 0.14, 0.05]], [7, 13]]],
};
export class RangeVeg {
  constructor(scene, land, world, { mobile }) {
    Object.assign(this, { scene, land, world, mobile });
    this.R = mobile ? 420 : 520; this.cells = new Map(); this.last = null;            // round 15: 760 → 520 m on desktop
    const cap = mobile ? 0.4 : 1, mk = (geo, n, name) => {
      const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }); m.name = 'RANGE VEG · ' + name; m.customProgramCacheKey = () => 'rangeveg';
      withAir(m); world.prep(m);
      const im = new T.InstancedMesh(geo, m, Math.round(n * cap)); im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;                                   // (round 15: far, low-poly: no shadows)
      im.name = 'range ' + name; im.instanceColor = new T.InstancedBufferAttribute(new Float32Array(im.count * 3 || Math.round(n * cap) * 3), 3); scene.add(im); return im;
    };
    this.kinds = { spruce: mk(spruceGeometry(), 9000, 'spruce'), broad: mk(broadleafGeometry(3), 9000, 'broadleaf'), scrub: mk(scrubGeometry(), 7000, 'scrub') };
    // round 14: within NEAR m the card trees (veg.js) take over: real canopies with holes, needle tiers, leafy shrubs
    this.NEAR = mobile ? 0 : 150; this.near = {};                                        // round 15: 230 → 150 m
    if (this.NEAR) {
      const leaf = leafTexture('broad', 1), frond = frondTexture(2), mkc = (geo, map, n, name, tr) => {
        const m = cardMaterial(map, name, { translucent: tr }); const own = m.onBeforeCompile; withAir(m, own); world.prep(m);
        const im = new T.InstancedMesh(geo, m, n); im.count = 0; im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; im.name = 'range card ' + name;
        im.instanceColor = new T.InstancedBufferAttribute(new Float32Array(n * 3), 3); scene.add(im); return im;
      };
      this.near = { spruce: mkc(cardSpruce(2, { tiers: 9 }), frond, 1800, 'spruce', 0.2), broad: mkc(cardBroadleaf(3, { cards: 52 }), leaf, 1500, 'broadleaf', 0.35), scrub: mkc(cardShrub(5, 18), leaf, 1500, 'shrub', 0.3) };
    }
  }
  /** round 15: trunk capsules for the trees within 90 m of the focus (the near card trees' trunks; far, low-poly spruces
      are their lowest tier's width, which reaches to the ground). Shrubs stay passable. */
  colliders(focus) {
    const ph = this.physics; if (!ph) return;
    const fx = focus.x, fy = -focus.z; if (this.lastCol && Math.hypot(fx - this.lastCol[0], fy - this.lastCol[1]) < 8) return; this.lastCol = [fx, fy];
    const want = new Map();
    for (const items of this.cells.values()) for (const it of items) {
      if (it.kind === 'scrub' || it.z === null) continue; const d = Math.hypot(it.x - fx, it.y - fy); if (d > 90) continue;
      const card = this.NEAR && d < this.NEAR - 20;
      const r = card ? (it.kind === 'spruce' ? 0.022 : 0.032) * it.s * 0.95 : it.kind === 'spruce' ? 0.3 * it.s * 0.62 : 0.05 * it.s * 0.62;
      const key = 'tree:' + it.x.toFixed(1) + ',' + it.y.toFixed(1);
      want.set(key, () => ph.capsuleDesc(new T.Vector3(it.x, it.z + 0.2, -it.y), new T.Vector3(it.x, it.z + 3.2, -it.y), Math.max(0.14, Math.min(2.4, r))));
    }
    ph.syncDynamic('tree:', want);
  }
  cell(cx, cy) {
    const out = [], L = this.land, rooms = this.world.rooms, rd = this.world.terrainTex?.rangeData; if (!rooms || !rd) return out;
    for (let k = 0; k < 70; k++) {
      const x = (cx + th(cx * 13 + k, cy * 7 - k)) * 64, y = (cy + th(cx * 3 - k * 5, cy * 17 + k)) * 64;
      const rh = L.range(x, y); if (rh < 3) continue;                      // on the ranges only
      if (L.sample(L.rd, x, y) < 16) continue;
      const gx = Math.round((x + 1792) / 4), gy = Math.round((y + 1280) / 4); if (gx < 1 || gy < 1 || gx >= rd.w - 1 || gy >= rd.h - 1) continue;
      const o = (gy * rd.w + gx) * 4, gully = rd.data[o + 1] / 255, crest = rd.data[o + 3] / 255;
      const id = rooms.ids[rooms.cell(x, y).i], list = VEG[id]; if (!list) continue;
      const stand = tfbm(x * 0.028, y * 0.028) + gully * 0.3 - Math.max(0, crest - 0.56) * 1.4;
      const r = th(x * 0.37, y * 0.71);
      let acc = 0;
      for (const [kind, dens, cols, [h0, h1]] of list) {
        let d = dens; if (kind === 'spruce') d *= Math.min(1, Math.max(0, (stand - 0.42) / 0.12)) * 1.0 + 0.08;
        if (kind !== 'scrub' && crest > 0.75) d *= 0.3;
        if (r >= acc && r < acc + d) { const c = cols[Math.floor(th(y, x) * cols.length)]; out.push({ kind, x, y, s: h0 + (h1 - h0) * Math.pow(th(x, y * 1.3), 1.5), yaw: th(k, x) * 6.283, col: new T.Color().setRGB(c[0] * (0.85 + 0.3 * th(x, 9)), c[1] * (0.85 + 0.3 * th(y, 9)), c[2]) }); break; }
        acc += d;
      }
    }
    return out;
  }
  update(focus) {
    if (!this.world.rooms || !this.world.terrainTex?.rangeData) return;
    const fx = focus.x, fy = -focus.z;
    if (this.last && Math.hypot(fx - this.last[0], fy - this.last[1]) < 30) return;
    this.last = [fx, fy];
    const m = new T.Matrix4(), q = new T.Quaternion(), s = new T.Vector3(), p = new T.Vector3(), up = new T.Vector3(0, 1, 0), n = { spruce: 0, broad: 0, scrub: 0 }, nn = { spruce: 0, broad: 0, scrub: 0 };
    let budget = 6; const R = this.R;
    for (let cx = Math.floor((fx - R) / 64); cx <= Math.floor((fx + R) / 64); cx++) for (let cy = Math.floor((fy - R) / 64); cy <= Math.floor((fy + R) / 64); cy++) {
      if (Math.hypot((cx + 0.5) * 64 - fx, (cy + 0.5) * 64 - fy) > R + 46) continue;
      const key = cx + ',' + cy; let items = this.cells.get(key);
      if (!items) {
        if (budget-- <= 0) { this.last = null; continue; }
        items = this.cell(cx, cy); for (const it of items) it.z = this.world.heightAt(it.x, it.y);
        this.cells.set(key, items);          // round 12: cached even with heights still missing (an uncached cell was rebuilt every
      } else if (items.pending) for (const it of items) if (it.z === null) it.z = this.world.heightAt(it.x, it.y);   // frame and starved the rest of the budget)
      items.pending = items.some((it) => it.z === null);
      for (const it of items) {
        if (it.z === null) continue;
        const nearIm = this.near[it.kind], isNear = nearIm && Math.hypot(it.x - fx, it.y - fy) < this.NEAR && nn[it.kind] < nearIm.instanceMatrix.count;
        const im = isNear ? nearIm : this.kinds[it.kind], cnt = isNear ? nn : n; if (cnt[it.kind] >= im.instanceMatrix.count) continue;
        const wide = isNear ? (it.kind === 'scrub' ? 1.2 : 0.95) : it.kind === 'scrub' ? 1.3 : 0.62;
        q.setFromAxisAngle(up, it.yaw); p.set(it.x, it.z - (isNear ? 0.15 : 0.3), -it.y); s.set(it.s * wide, it.s, it.s * wide);
        m.compose(p, q, s); im.setMatrixAt(cnt[it.kind], m); im.setColorAt(cnt[it.kind], isNear ? it.col.clone().multiplyScalar(1.25) : it.col); cnt[it.kind]++;
      }
    }
    if (this.cells.size > 900) this.cells.clear();
    for (const [k, im] of Object.entries(this.kinds)) { im.count = n[k]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
    for (const [k, im] of Object.entries(this.near)) { im.count = nn[k]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
  }
}
