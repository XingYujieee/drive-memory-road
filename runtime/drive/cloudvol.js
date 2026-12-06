/* Round 11 · volumetric clouds for the intro (desktop). The sprite clouds (clouds.js) read as round puffs, with
   circular bases from below; here the cloud layers are ray-marched per pixel at half resolution, against the scene's
   depth, between the scene and the grade (render.js post pass):
   · the deck the plane flies over (features CLOUD_DECK base / top, CLOUD_TOWER_n raising it into towers, thinner over
     CLOUD_HOLE where the car falls through), endless to the horizon, melting into the sky behind it with distance
   · a broken low layer (CLOUD_LOW) the world is glimpsed through from under the deck
   Shape: a coverage field (2D noise) cut out of a tiling 3D Perlin-Worley texture made here, eroded at the edges by a
   finer Worley; flat bases, rounded tops. Light: the low sun marched toward through the cloud (so tops facing it are
   gold and the hollows away from it fall into shadow), a forward-scattering lobe (silver edges against the sun), the
   sky's ambient darker toward the base; the air between the camera and the cloud on top. Output: in-scattered light
   and transmittance, composited as scene x T + L before the exposure and the view transform. */
import * as T from 'three';
import { AIR } from './glsl.js';
import { AIRU } from './sky.js';

function hash3(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
/** 64^3 tiling noise: R Perlin-Worley (the cloud shapes), G Worley fBm (erosion detail) */
function noiseVolume(N = 64) {
  const px = new Uint8Array(N * N * N * 2);
  const worley = (x, y, z, cells) => {      // F1, tiling with `cells` per side; 1 at feature points
    const fx = x * cells, fy = y * cells, fz = z * cells, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz); let d = 9;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const cx = ix + a, cy = iy + b, cz = iz + c, wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells, wz = ((cz % cells) + cells) % cells;
      const px_ = cx + hash3(wx, wy, wz), py = cy + hash3(wy + 7, wz, wx), pz = cz + hash3(wz, wx + 3, wy);
      d = Math.min(d, (px_ - fx) ** 2 + (py - fy) ** 2 + (pz - fz) ** 2);
    }
    return 1 - Math.min(1, Math.sqrt(d));
  };
  const vnoise = (x, y, z, P) => {          // tiling value noise, period P cells
    const fx = x * P, fy = y * P, fz = z * P, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const u = fx - ix, v = fy - iy, w = fz - iz, s = (t) => t * t * (3 - 2 * t), U = s(u), V = s(v), W = s(w);
    const h = (a, b, c) => hash3(((ix + a) % P + P) % P, ((iy + b) % P + P) % P, ((iz + c) % P + P) % P);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(0, 0, 0), h(1, 0, 0), U), l(h(0, 1, 0), h(1, 1, 0), U), V), l(l(h(0, 0, 1), h(1, 0, 1), U), l(h(0, 1, 1), h(1, 1, 1), U), V), W);
  };
  for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i / N, y = j / N, z = k / N;
    const perlin = vnoise(x, y, z, 4) * 0.55 + vnoise(x, y, z, 8) * 0.28 + vnoise(x, y, z, 16) * 0.17;
    const wf = worley(x, y, z, 4) * 0.62 + worley(x, y, z, 8) * 0.25 + worley(x, y, z, 16) * 0.13;
    const pw = Math.min(1, Math.max(0, (perlin - (1 - wf)) / (1 - (1 - wf) + 1e-3) * 0.5 + perlin * 0.5));
    const det = worley(x, y, z, 8) * 0.5 + worley(x, y, z, 16) * 0.3 + worley(x, y, z, 32) * 0.2;
    const o = ((k * N + j) * N + i) * 2; px[o] = Math.round(pw * 255); px[o + 1] = Math.round(det * 255);
  }
  const t = new T.Data3DTexture(px, N, N, N); t.format = T.RGFormat; t.type = T.UnsignedByteType;
  t.wrapS = t.wrapT = t.wrapR = T.RepeatWrapping; t.minFilter = T.LinearFilter; t.magFilter = T.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

const FRAG = /* glsl */`
precision highp float; precision highp sampler3D;
${AIR}
uniform sampler2D tDepth; uniform sampler3D tNoise; uniform mat4 projInv, camWorld; uniform vec2 res;
uniform vec4 deck;            // base, top, tower extra max, opacity
uniform vec4 low;             // base, top, cover, opacity
uniform vec4 hole;            // x, y, radius, 0
uniform vec4 towers[3];       // x, y, radius, height
uniform float cTime, steps, uQuality, deckCov, lowCov; uniform vec3 camPos;     // deckCov (round 12): extra cover (shots 2-4: no gaps onto the land)
in vec2 vUv; out vec4 o;
float h12(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y); }
float fbm2(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += vn2(p) * a; p *= 2.03; a *= 0.5; } return s / 0.9375; }
float remap(float v, float a, float b, float c, float d){ return c + (v - a) / max(b - a, 1e-4) * (d - c); }
float towerH(vec2 p){ float h = 0.0; for (int i = 0; i < 3; i++) { float d = distance(p, towers[i].xy); h = max(h, towers[i].w * smoothstep(towers[i].z * 2.2, towers[i].z * 0.35, d)); } return h; }
// density (extinction, 1/m) at Blender point b; lod 0: full detail, 1: shape only (light march, far)
float dens(vec3 b, float lod){
  vec2 wind = vec2(cTime * 1.6, cTime * 0.4);
  float d = 0.0;
  if (b.z > deck.x - 5.0 && b.z < deck.y + deck.z) {
    float th = towerH(b.xy), top = deck.y + th;
    float h = clamp((b.z - deck.x) / (top - deck.x), 0.0, 1.0);
    float cov = 0.8 + 0.42 * (fbm2((b.xy + wind) / 2600.0) - 0.5) + 0.3 * smoothstep(0.0, 40.0, th) + deckCov * (1.0 - smoothstep(0.0, 30.0, th)); cov = min(cov, max(0.97, cov - deckCov));   // (above 1 the slab fills right up to its top)
    float hl = distance(b.xy, hole.xy); cov = mix(cov, cov * 0.5, smoothstep(hole.z, hole.z * 0.25, hl));
    float prof = smoothstep(0.0, 0.08, h) * smoothstep(1.0, 0.45, h) * (0.75 + 0.25 * smoothstep(0.0, 0.3, h));
    float n = texture(tNoise, vec3(b.xy + wind * 3.0, b.z * 2.4) / 900.0).r;
    float base = clamp(remap(n * prof, 1.0 - cov, 1.0, 0.0, 1.0), 0.0, 1.0);
    if (lod < 0.5 && base > 0.0) { float e = texture(tNoise, vec3(b.xy + wind * 6.0, b.z * 1.5) / 150.0).g; base = clamp(remap(base, (1.0 - e) * 0.5 * mix(1.0, 0.45, h), 1.0, 0.0, 1.0), 0.0, 1.0); }
    d += base * 0.06 * deck.w;
  }
  if (b.z > low.x - 5.0 && b.z < low.y + 5.0) {
    float h = clamp((b.z - low.x) / (low.y - low.x), 0.0, 1.0);
    // thin over the world, thickest over a band along its edge (the boundary always lies under cloud), broken beyond
    float de = max(abs(b.x) - 1792.0, abs(b.y) - 1280.0) + (fbm2(b.xy / 900.0 + 3.0) - 0.5) * 500.0;
    float cov = low.z + 0.7 * (fbm2((b.xy + wind) / 3200.0 + 7.0) - 0.5) + 0.75 * smoothstep(-520.0, 80.0, de) - 0.3 * smoothstep(400.0, 3200.0, de) + lowCov - 0.6 * smoothstep(3500.0, 7000.0, de);    // round 12 (lowCov: shots 2-4, a lower layer seen through the deck's gaps, not the ground): gone by ~6 km out (the far land under its own haze)
    float prof = smoothstep(0.0, 0.1, h) * smoothstep(1.0, 0.45, h);
    // round 12: two lookups at unrelated scales and a warp: one 1.1 km tile repeated toward the horizon read as rows
    vec2 wp = b.xy + (vec2(fbm2(b.xy / 2600.0), fbm2(b.xy / 2600.0 + 5.2)) - 0.5) * 900.0;
    float n = 0.62 * texture(tNoise, vec3(wp + wind * 2.0 + 731.0, b.z * 2.0) / 1100.0).r + 0.38 * texture(tNoise, vec3(mat2(0.8, 0.6, -0.6, 0.8) * wp + 211.0, b.z * 1.3) / 2900.0).r;
    n = clamp((n - 0.5) * 1.25 + 0.5, 0.0, 1.0);
    float base = clamp(remap(n * prof, 1.0 - cov, 1.0, 0.0, 1.0), 0.0, 1.0);
    if (lod < 0.5 && base > 0.0) { float e = texture(tNoise, vec3(b.xy, b.z) / 190.0 + 0.37).g; base = clamp(remap(base, (1.0 - e) * 0.45, 1.0, 0.0, 1.0), 0.0, 1.0); }
    d += base * 0.025 * low.w;
  }
  return d;
}
float hg(float c, float g){ return (1.0 - g * g) / (12.5663706 * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }
// march one slab [z0, z1] along the ray from t0 to tmax; accumulates into L, Tr
void slab(vec3 ro, vec3 rd, float z0, float z1, float tmax, float n, inout vec3 L, inout float Tr, inout float tw, inout float wsum, float j){
  if (abs(rd.z) < 1e-5 && (ro.z < z0 || ro.z > z1)) return;
  float ta = (z0 - ro.z) / rd.z, tb = (z1 - ro.z) / rd.z; float t0 = max(min(ta, tb), 0.0), t1 = min(max(ta, tb), tmax);
  if (abs(rd.z) < 1e-5) { t0 = 0.0; t1 = tmax; }
  t1 = min(t1, t0 + 26000.0);
  if (t1 <= t0 || Tr < 0.01) return;
  // the light the clouds are lit by: the low sun lifted a little (art direction: at 5 deg every top shades the next)
  vec3 sd = normalize(fSunDir + vec3(0.0, 0.0, 0.07)); float mu = dot(rd, normalize(fSunDir));      // round 14: lifted less: the hollows fall into shade, the faces toward the sun catch it
  float ph = mix(hg(mu, 0.62), hg(mu, -0.2), 0.3);
  vec3 sun = fSunCol, amb = vec3(dot(fAmb, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.8, 0.85, 1.2) * 1.3;    // round 14: the sky's light blue-violet in the shade
  // steps that grow with distance: fine near the camera, coarse toward the horizon
  float len = t1 - t0, g = 1.0 + 4.5 / n, s0 = max(4.0, len * (g - 1.0) / (pow(g, n) - 1.0)), t = t0 + s0 * j, st = s0;
  for (int i = 0; i < 96; i++) {
    if (float(i) >= n || t > t1 || Tr < 0.01) break;
    vec3 p = ro + rd * t;
    float lod = step(2500.0, t);
    float d = dens(p, lod);
    if (d > 1e-4) {
      // toward the sun through the cloud: four steps, longer and longer
      float ts = 0.0, ls = 8.0, lp = 0.0;
      for (int k = 0; k < 5; k++) { ts += dens(p + sd * (lp + ls * 0.5), 1.0) * ls; lp += ls; ls *= 2.2; }
      float beer = exp(-ts * 1.5), powder = 1.0 - exp(-ts * 2.2 - d * 30.0);          // round 14: crisper light and shade on the billows
      float hgt = clamp((p.z - low.x) / max(1.0, deck.y - low.x), 0.0, 1.0);
      float hd = p.z > deck.x - 50.0 ? clamp((p.z - deck.x) / (deck.y - deck.x), 0.0, 1.0) : clamp((p.z - low.x) / (low.y - low.x), 0.0, 1.0);
      // round 14 (targets I02, I05, I06): gold where the sun reaches, blue-violet in the hollows and under the bases
      vec3 S = sun * vec3(1.06, 0.98, 0.86) * (beer * ph * 6.0 * mix(0.45, 1.0, powder) + exp(-ts * 0.3) * 0.03) + amb * vec3(0.6, 0.66, 1.35) * (0.08 + 0.7 * hd) * 0.8;
      float a = (1.0 - exp(-d * st)) * (ro.z < z0 ? 1.0 - smoothstep(2500.0, 8000.0, t) : 1.0);    // round 12: a layer seen from below fades out toward the horizon (edge-on it streaked)
      L += Tr * a * S; tw += Tr * a * t; wsum += Tr * a; Tr *= 1.0 - a;
    }
    t += st; st *= g;
  }
}
void main(){
  vec2 uv = vUv; float z = texture(tDepth, uv).r;
  vec4 v = projInv * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); vec3 vp = v.xyz / v.w;
  vec3 wp = (camWorld * vec4(vp, 1.0)).xyz, cw = camPos;
  vec3 dw = normalize(wp - cw); float tmax = z >= 0.99999 ? 1e6 : length(wp - cw);
  vec3 ro = vec3(cw.x, -cw.z, cw.y), rd = vec3(dw.x, -dw.z, dw.y);
  float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);                 // per-pixel jitter of the first step
  vec3 L = vec3(0.0); float Tr = 1.0, tw = 0.0, ws = 0.0;
  if (deck.w > 0.001) slab(ro, rd, deck.x - 5.0, deck.y + deck.z, tmax, steps, L, Tr, tw, ws, j);
  if (low.w > 0.001) slab(ro, rd, low.x - 5.0, low.y + 5.0, tmax, steps * 0.6, L, Tr, tw, ws, j);
  if (ws > 1e-5) {
    // the air between the camera and the cloud, and the far deck melting into the sky behind it
    float tm = tw / ws; vec3 pm = ro + rd * tm, aT, aL; airSegment(ro, pm, aT, aL);
    vec3 behind = skyBehind(ro, ro + rd * 1000.0); behind = mix(behind, vec3(dot(behind, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.6, 0.7, 1.15), 0.55 * (1.0 - pow(max(dot(rd, normalize(fSunDir)), 0.0), 4.0)));
    float far = 1.0 - exp(-tm / 28000.0);
    L = mix(L * aT + (1.0 - Tr) * aL, (1.0 - Tr) * behind, far);
  }
  o = vec4(L, Tr);
}`;

export class VolumeClouds {
  /** features: timeline.json clouds (CLOUD_DECK, CLOUD_TOWER_n, CLOUD_HOLE, CLOUD_LOW) */
  constructor(R, features, { scale = 0.5, steps = 56 } = {}) {
    this.R = R; this.scale = scale;
    const F = Object.fromEntries(features.map((f) => [f.name, f])), deck = F.CLOUD_DECK, low = F.CLOUD_LOW, hole = F.CLOUD_HOLE;
    const towers = features.filter((f) => f.name.startsWith('CLOUD_TOWER')).slice(0, 3);
    this.U = {
      ...AIRU, tDepth: { value: null }, tNoise: { value: noiseVolume() }, projInv: { value: new T.Matrix4() }, camWorld: { value: new T.Matrix4() }, res: { value: new T.Vector2() },
      deck: { value: new T.Vector4(deck.base, deck.top, Math.max(...towers.map((t) => t.height), 0), 1) },
      low: { value: new T.Vector4(low?.base ?? 700, low?.top ?? 980, low?.cover ?? 0.42, low ? 1 : 0) },
      hole: { value: new T.Vector4(hole?.at[0] ?? 0, hole?.at[1] ?? 0, hole?.radius ?? 1, 0) },
      towers: { value: [0, 1, 2].map((i) => towers[i] ? new T.Vector4(towers[i].at[0], towers[i].at[1], towers[i].radius, towers[i].height) : new T.Vector4(0, 0, 1, 0)) },
      cTime: { value: 0 }, deckCov: { value: 0 }, lowCov: { value: 0 }, steps: { value: steps }, uQuality: { value: 1 }, camPos: { value: new T.Vector3() },
    };
    this.mat = new T.ShaderMaterial({ uniforms: this.U, glslVersion: T.GLSL3, depthTest: false, depthWrite: false,
      vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: FRAG });
    this.quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.mat); this.quad.frustumCulled = false;
    this.scene = new T.Scene(); this.scene.add(this.quad); this.cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.rt = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false }); this.rt.texture.minFilter = this.rt.texture.magFilter = T.LinearFilter;
    this.on = false;
  }
  enable(on) {
    if (on === this.on) return; this.on = on;
    if (on) { this.R.setDepthTexture(true); this.R.post = (r, target, camera) => this.render(r, target, camera); this.R.U.tPost.value = this.rt.texture; }
    else { this.R.post = null; this.R.setDepthTexture(false); }
  }
  render(r, target, camera) {
    const w = Math.max(1, Math.round(target.width * this.scale)), h = Math.max(1, Math.round(target.height * this.scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    this.U.tDepth.value = target.depthTexture; this.U.projInv.value.copy(camera.projectionMatrixInverse); this.U.camWorld.value.copy(camera.matrixWorld); this.U.camPos.value.setFromMatrixPosition(camera.matrixWorld); this.U.res.value.set(w, h);
    const prev = r.getRenderTarget(); r.setRenderTarget(this.rt); r.render(this.scene, this.cam); r.setRenderTarget(prev);
  }
  /** opacity of the deck and of the low layer (the intro fades them before the player takes over) */
  set(t, deckA, lowA, cov = 0, lowCov = 0) { this.U.cTime.value = t; this.U.deck.value.w = deckA; this.U.low.value.w = lowA; this.U.deckCov.value = cov; this.U.lowCov.value = lowCov; }
  dispose() { this.enable(false); this.rt.dispose(); this.U.tNoise.value.dispose(); this.mat.dispose(); this.quad.geometry.dispose(); }
}
