/* Round 14 · vegetation toward the concept targets (审计/效果图/目标): real canopies instead of the round-11 low-poly
   crowns near the camera, and a continuous meadow along the roads and up the slopes.
   · card trees: a trunk with a few limbs and a crown of alpha-tested leaf-cluster cards (broadleaf), drooping needle
     fronds in tiers (spruce), and leafy cards in a dome (shrubs). Built here, in unit height (instances scale them to
     metres); the cards carry a spherical normal from the crown's centre (a crown lights as one soft volume, with
     holes against the sky) and a vertex shade darker inside and low in the crown. Textures are drawn at start
     (leaf clusters, needle fronds), white so the instance colour tints them.
   · Meadow: the ST01 grass clumps (40-52 triangles) instanced per 8 m cell within ~60 m of the camera, thinning with
     distance; not on the road, cliffs, sand or water, nor where a station draws its own carpet; tinted by region.
   Desktop only (main.js); the phone keeps the round-12 vegetation (no frame-time regression). */
import * as T from 'three';

const rnd = (s) => { let x = Math.sin(s * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };

/* ---------- textures ---------- */
function canvas(n) { const c = document.createElement('canvas'); c.width = c.height = n; return [c, c.getContext('2d')]; }
function tex(c) { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter; return t; }
/** a cluster of leaves on twigs, white to mid grey (the instance colour tints it); kind: 'broad' | 'ginkgo' */
export function leafTexture(kind = 'broad', seed = 1) {
  const [c, g] = canvas(256); let k = seed * 101;
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = 'rgb(90,80,70)'; g.lineWidth = 2;
  for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(128, 250); g.quadraticCurveTo(128 + (rnd(k++) - 0.5) * 120, 160, 40 + rnd(k++) * 176, 30 + rnd(k++) * 120); g.stroke(); }
  const n = kind === 'ginkgo' ? 70 : 95;
  for (let i = 0; i < n; i++) {
    const a = rnd(k++) * Math.PI * 2, r = Math.sqrt(rnd(k++)) * 112, x = 128 + Math.cos(a) * r, y = 120 + Math.sin(a) * r * 0.95;
    const s = (kind === 'ginkgo' ? 13 : 11) * (0.7 + 0.6 * rnd(k++)), v = 150 + Math.floor(rnd(k++) * 105), rot = rnd(k++) * Math.PI * 2;
    g.save(); g.translate(x, y); g.rotate(rot); g.fillStyle = `rgb(${v},${v},${v})`;
    g.beginPath();
    if (kind === 'ginkgo') { g.moveTo(0, 0); g.arc(0, 0, s, -Math.PI * 0.85, -Math.PI * 0.15); g.closePath(); }       // fan
    else g.ellipse(0, 0, s * 0.55, s, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = `rgba(0,0,0,0.12)`; g.beginPath(); g.ellipse(s * 0.12, 0, s * 0.2, s * 0.8, 0, 0, Math.PI * 2); g.fill();          // the shaded half
    g.restore();
  }
  return tex(c);
}
/** a spruce frond: a stem along x with short needles, drooping tips */
export function frondTexture(seed = 2) {
  const [c, g] = canvas(256); let k = seed * 37;
  g.clearRect(0, 0, 256, 256);
  for (let br = 0; br < 3; br++) {
    const y0 = 128 + (br - 1) * 55;
    g.strokeStyle = 'rgb(110,100,90)'; g.lineWidth = 3; g.beginPath(); g.moveTo(4, y0); g.quadraticCurveTo(128, y0 - 6, 250, y0 + 12); g.stroke();
    g.fillStyle = 'rgb(150,150,150)'; g.beginPath(); g.moveTo(4, y0 - 16); g.quadraticCurveTo(128, y0 - 30, 250, y0 + 8); g.quadraticCurveTo(128, y0 + 22, 4, y0 + 16); g.fill();   // the dense core of the frond
    for (let i = 0; i < 420; i++) {
      const t = rnd(k++), x = 4 + t * 246, y = y0 - 6 * Math.sin(t * Math.PI) + t * t * 12, len = (1 - t * 0.55) * (16 + rnd(k++) * 14), a = (rnd(k++) - 0.5) * 2.6;
      const v = 120 + Math.floor(rnd(k++) * 135); g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len * 0.4, y + Math.sin(a) * len); g.stroke();
    }
  }
  return tex(c);
}

/* ---------- geometry ---------- */
class Builder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.i = []; }
  quad(a, b, cc, d, nrm, shade, uv = [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const k = this.p.length / 3;
    for (const [j, v] of [a, b, cc, d].entries()) { this.p.push(v.x, v.y, v.z); const nn = nrm[j] ?? nrm; this.n.push(nn.x, nn.y, nn.z); this.uv.push(...uv[j]); const s = shade[j] ?? shade; this.c.push(s, s, s); }
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  tube(a, b, r0, r1, sides, shade) {                       // a limb or trunk from a to b, uv.y along it (the bark uses the leaf texture's twig-free corner: uv 0)
    const ax = new T.Vector3().subVectors(b, a), up = Math.abs(ax.y) > 0.9 * ax.length() ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0);
    const u = new T.Vector3().crossVectors(ax, up).normalize(), w = new T.Vector3().crossVectors(ax, u).normalize(), k = this.p.length / 3;
    for (let s = 0; s <= sides; s++) {
      const t = s / sides * Math.PI * 2, d = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(w, Math.sin(t));
      for (const [e, r] of [[a, r0], [b, r1]]) { const v = e.clone().addScaledVector(d, r); this.p.push(v.x, v.y, v.z); this.n.push(d.x, d.y, d.z); this.uv.push(0.01, 0.01); this.c.push(shade, shade, shade); }
    }
    for (let s = 0; s < sides; s++) { const q = k + s * 2; this.i.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
  }
  geometry() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i);
    g.computeBoundingSphere(); return g;
  }
}
/** a card facing n at centre p, size s, rolled by a; normals bent toward the crown's outward direction o */
function card(B, p, n, s, a, o, shade, bend = 0.75) {
  const up = Math.abs(n.y) > 0.95 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0);
  let u = new T.Vector3().crossVectors(up, n).normalize(), v = new T.Vector3().crossVectors(n, u);
  const cu = Math.cos(a), su = Math.sin(a); [u, v] = [u.clone().multiplyScalar(cu).addScaledVector(v, su), v.clone().multiplyScalar(cu).addScaledVector(u, -su)];
  const h = s / 2, nn = n.clone().multiplyScalar(1 - bend).addScaledVector(o, bend).normalize();
  B.quad(p.clone().addScaledVector(u, -h).addScaledVector(v, -h), p.clone().addScaledVector(u, h).addScaledVector(v, -h), p.clone().addScaledVector(u, h).addScaledVector(v, h), p.clone().addScaledVector(u, -h).addScaledVector(v, h), nn, shade);
}
/** a broadleaf tree of unit height: trunk, limbs, ~70 leaf-cluster cards in a lumpy crown */
export function cardBroadleaf(seed = 1, { cards = 70, crownY = 0.62, rx = 0.34, ry = 0.3 } = {}) {
  const B = new Builder(); let k = seed * 17;
  const base = new T.Vector3(0, -0.02, 0), fork = new T.Vector3((rnd(k++) - 0.5) * 0.04, 0.38 + rnd(k++) * 0.08, (rnd(k++) - 0.5) * 0.04);
  B.tube(base, fork, 0.032, 0.024, 6, 0.3);
  const lobes = [];
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + rnd(k++) * 0.8, r = rx * (0.45 + 0.3 * rnd(k++)), end = new T.Vector3(Math.cos(a) * r, crownY + (rnd(k++) - 0.3) * ry * 0.8, Math.sin(a) * r);
    B.tube(fork, end, 0.018, 0.008, 4, 0.32); lobes.push(end);
  }
  lobes.push(new T.Vector3(0, crownY + ry * 0.45, 0));
  const C = new T.Vector3(0, crownY, 0);
  for (let i = 0; i < cards; i++) {
    const L = lobes[i % lobes.length], d = new T.Vector3(rnd(k++) - 0.5, rnd(k++) - 0.45, rnd(k++) - 0.5).normalize();
    const p = L.clone().lerp(C, 0.35).add(new T.Vector3(d.x * rx * 0.75, d.y * ry * 0.75, d.z * rx * 0.75).multiplyScalar(0.55 + 0.45 * Math.sqrt(rnd(k++))));
    const o = new T.Vector3((p.x - C.x) / rx, (p.y - C.y) / ry, (p.z - C.z) / rx); const out = Math.min(1, o.length()); o.normalize();
    const n = o.clone().add(new T.Vector3(rnd(k++) - 0.5, rnd(k++) - 0.5, rnd(k++) - 0.5).multiplyScalar(1.6)).normalize();
    const shade = 0.45 + 0.4 * out + 0.2 * Math.max(0, (p.y - C.y) / ry);
    card(B, p, n, 0.2 + 0.08 * rnd(k++), rnd(k++) * 6.28, o, Math.min(1.05, shade));
  }
  return B.geometry();
}
/** a spruce of unit height: trunk and tiers of drooping fronds (two crossed cards each) */
export function cardSpruce(seed = 2, { tiers = 13 } = {}) {
  const B = new Builder(); let k = seed * 23;
  B.tube(new T.Vector3(0, -0.02, 0), new T.Vector3(0, 1.0, 0), 0.022, 0.004, 5, 0.3);
  for (let t = 0; t < tiers; t++) {
    const y = 0.1 + t / tiers * 0.86, len = 0.05 + 0.27 * Math.pow(1 - (y - 0.1) / 0.9, 0.85), m = 5 + (t % 2);
    for (let i = 0; i < m; i++) {
      const a = (i + rnd(k++) * 0.6 + t * 0.37) / m * Math.PI * 2, dir = new T.Vector3(Math.cos(a), -0.28 - 0.2 * rnd(k++), Math.sin(a)).normalize();
      const p0 = new T.Vector3(0, y, 0), p1 = p0.clone().addScaledVector(dir, len), side = new T.Vector3(-Math.sin(a), 0, Math.cos(a)), w = len * 0.42;
      const nUp = new T.Vector3().crossVectors(dir, side).normalize(); if (nUp.y < 0) nUp.negate();
      const o = new T.Vector3(Math.cos(a), 0.35, Math.sin(a)).normalize(), sh0 = 0.45 + 0.25 * (y), sh1 = 0.75 + 0.3 * y;
      const no = nUp.clone().lerp(o, 0.6).normalize();
      B.quad(p0.clone().addScaledVector(side, -w), p1.clone().addScaledVector(side, -w), p1.clone().addScaledVector(side, w), p0.clone().addScaledVector(side, w), no, [sh0, sh1, sh1, sh0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      B.quad(p0.clone().addScaledVector(nUp, -w * 0.6), p1.clone().addScaledVector(nUp, -w * 0.6), p1.clone().addScaledVector(nUp, w * 0.6), p0.clone().addScaledVector(nUp, w * 0.6), o, [sh0 * 0.9, sh1 * 0.9, sh1 * 0.9, sh0 * 0.9], [[0, 0.3], [1, 0.3], [1, 0.7], [0, 0.7]]);
    }
  }
  return B.geometry();
}
/** a shrub of unit height and ~1.2 width: leafy cards in a dome */
export function cardShrub(seed = 3, cards = 26) {
  const B = new Builder(); let k = seed * 31; const C = new T.Vector3(0, 0.35, 0);
  for (let i = 0; i < cards; i++) {
    const d = new T.Vector3(rnd(k++) - 0.5, rnd(k++) * 0.8 - 0.1, rnd(k++) - 0.5).normalize(), p = C.clone().add(new T.Vector3(d.x * 0.55, d.y * 0.45, d.z * 0.55).multiplyScalar(0.5 + 0.5 * rnd(k++)));
    p.y = Math.max(p.y, 0.1);
    const o = p.clone().sub(C).normalize(), n = o.clone().add(new T.Vector3(rnd(k++) - 0.5, rnd(k++) - 0.5, rnd(k++) - 0.5).multiplyScalar(1.4)).normalize();
    card(B, p, n, 0.42 + 0.12 * rnd(k++), rnd(k++) * 6.28, o, 0.5 + 0.45 * Math.max(0, o.y * 0.5 + 0.5));
  }
  return B.geometry();
}
/** a leaf-card material: alpha-tested, double-sided, vertex shade x instance colour; back-lit leaves glow a little */
export function cardMaterial(map, name, { translucent = 0.35 } = {}) {
  const m = new T.MeshStandardMaterial({ map, vertexColors: true, alphaTest: 0.45, side: T.DoubleSide, roughness: 0.85, metalness: 0 });
  m.name = 'CARD VEG · ' + name;
  m.customProgramCacheKey = () => 'cardveg' + translucent;          // (one program per value: onBeforeCompile runs only for a new program)
  m.userData.translucent = translucent;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_pars_fragment>', T.ShaderChunk.lights_physical_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `vec3 irradiance = dotNL * directLight.color;
       // light through the leaves: diffuse only (fed to the specular BRDF, a back-lit card at grazing view divided by ~0)
       reflectedLight.directDiffuse += ${translucent.toFixed(3)} * saturate( 0.3 - dot( geometryNormal, directLight.direction ) ) * directLight.color * BRDF_Lambert( material.diffuseColor );`));
  };
  return m;
}

/* ---------- the meadow along the roads and up the slopes ---------- */
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** ST01's painted lanes (terrain.js): distance to their centreline over the meadow image, for the verge grass */
export const LANES = { rect: null, n: 0, d: null };
export class Meadow {
  constructor(scene, land, world, protos, { radius = 62, cap = 36000 } = {}) {
    Object.assign(this, { scene, land, world, radius });
    this.cells = new Map(); this.last = null; this.kinds = [];
    for (const src of protos) {
      const meshes = src.isMesh ? [src] : src.children.filter((o) => o.isMesh);
      const parts = meshes.map((m) => { const im = new T.InstancedMesh(m.geometry, m.material, Math.round(cap / protos.length)); im.count = 0; im.frustumCulled = false; im.receiveShadow = true; im.castShadow = false; im.name = 'meadow grass'; scene.add(im); return im; });
      for (const q of parts.slice(1)) q.instanceMatrix = parts[0].instanceMatrix;
      parts[0].instanceColor = new T.InstancedBufferAttribute(new Float32Array(parts[0].instanceMatrix.count * 3), 3);
      for (const q of parts.slice(1)) q.instanceColor = parts[0].instanceColor;
      this.kinds.push(parts);
    }
  }
  lane(x, y) {                                           // ST01's lanes: distance to the centreline, or null outside the image
    const L = LANES; if (!L.d) return null; const [x0, y0, w, h] = L.rect, i = Math.floor((x - x0) / w * L.n), j = Math.floor((y - y0) / h * L.n);
    if (i < 0 || j < 0 || i >= L.n || j >= L.n) return null; return L.d[j * L.n + i] / 255 * 8;
  }
  cell(cx, cy) {
    const out = [], L = this.land, W = this.world, S = 8;
    for (let k = 0; k < 170; k++) {
      const x = (cx + rnd(cx * 7.1 + k * 1.37 + cy * 0.31)) * S, y = (cy + rnd(cy * 5.3 - k * 2.11 + cx * 0.17)) * S, r = rnd(x * 0.71 + y * 1.33);
      const lane = this.lane(x, y);
      if (L.outside(x, y) < 0.5) { if (lane === null || lane < 2.3 + 0.5 * rnd(k + x) || lane > 9) continue; }     // station cores keep their own ground, but ST01's lane verges grow
      const rd = L.road(x, y).d; if (rd < 3.1 + 0.6 * rnd(y + k)) continue;
      const a = L.aridity(x, y); if (a > 0.8 || rnd(x + 3.3 * k) < sm(0.5, 0.8, a)) continue;
      const z = W.heightAt(x, y); if (z === null) return null;                                         // ground not streamed yet: try again later
      const zx = W.heightAt(x + 1.5, y), zy = W.heightAt(x, y + 1.5); if (zx === null || zy === null) return null;
      const slope = Math.hypot(zx - z, zy - z) / 1.5; if (slope > 0.9) continue;                       // cliffs stay rock
      const tn = W.rooms?.tint(x, y) ?? [1, 0.82, 0.62, 0.3], tm = (tn[0] + tn[1] + tn[2]) / 3, dry = sm(0.15, 0.6, a);
      const v = 0.95 + 0.45 * rnd(y * 1.7 + k);
      // the region's own grass: Beijing's autumn straw, the pasture's golden green (targets R01, H01)
      const rid = W.rooms?.ids?.[W.rooms.cell(x, y).i], rt = rid === 'ST04' ? [1.55, 1.05, 0.4] : rid === 'ST01' ? [1.2, 1.08, 0.62] : null;
      if (rt) { out.push({ i: k % this.kinds.length, x, y, z, r, s: (1.2 + 0.9 * rnd(x * 2.9 + k)) * (slope > 0.5 ? 0.7 : 1), yaw: rnd(k * 3.1 + x) * 6.283, col: rt.map((c) => c * v) }); continue; }
      out.push({ i: k % this.kinds.length, x, y, z, r, s: (1.1 + 0.9 * rnd(x * 2.9 + k)) * (1 + 0.3 * dry) * (slope > 0.5 ? 0.7 : 1), yaw: rnd(k * 3.1 + x) * 6.283,
        col: [v * (1.0 + 0.55 * dry) * tn[0] / tm, v * (1.0 + 0.12 * dry) * tn[1] / tm, v * (1.0 - 0.3 * dry) * tn[2] / tm] });
    }
    return out;
  }
  update(focus) {
    const fx = focus.x, fy = -focus.z;
    if (this.last && Math.hypot(fx - this.last[0], fy - this.last[1]) < 4) return;
    this.last = [fx, fy];
    const m = new T.Matrix4(), q = new T.Quaternion(), s = new T.Vector3(), p = new T.Vector3(), up = new T.Vector3(0, 1, 0), n = this.kinds.map(() => 0);
    let budget = 8; const R = this.radius, S = 8;
    for (let cx = Math.floor((fx - R) / S); cx <= Math.floor((fx + R) / S); cx++) for (let cy = Math.floor((fy - R) / S); cy <= Math.floor((fy + R) / S); cy++) {
      const dc = Math.hypot((cx + 0.5) * S - fx, (cy + 0.5) * S - fy); if (dc > R + 6) continue;
      const key = cx + ',' + cy; let items = this.cells.get(key);
      if (!items) { if (budget-- <= 0) { this.last = null; continue; } items = this.cell(cx, cy); if (!items) { this.last = null; continue; } this.cells.set(key, items); }
      for (const it of items) {
        const d = Math.hypot(it.x - fx, it.y - fy); if (d > R) continue;
        if (it.r > 1.15 - 0.95 * sm(12, R, d)) continue;                                                      // thinning with distance
        const im = this.kinds[it.i][0]; if (n[it.i] >= im.instanceMatrix.count) continue;
        q.setFromAxisAngle(up, it.yaw); p.set(it.x, it.z - 0.03, -it.y); { const k = it.s * (1 + 0.4 * sm(25, R, d)); s.set(k * 1.7, k, k * 1.7); }          // wide, low tufts: the ground between them reads as grass
        m.compose(p, q, s); im.setMatrixAt(n[it.i], m); im.instanceColor.setXYZ(n[it.i], ...it.col); n[it.i]++;
      }
    }
    if (this.cells.size > 4000) this.cells.clear();
    this.kinds.forEach((parts, i) => { for (const im of parts) im.count = n[i]; parts[0].instanceMatrix.needsUpdate = true; parts[0].instanceColor.needsUpdate = true; });
  }
}
