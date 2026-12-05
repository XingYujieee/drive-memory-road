/* Clouds for the intro (round 10): the sea of cloud the plane flies over at dusk, the layer the car
   falls through, and the low cloud round the world that hides its edges in the overview.
   · puffs      instanced camera-facing sprites (4 shapes from one 256² atlas generated here: density and a
                normal from its gradient), sorted back to front every other frame. Lighting is per puff in
                the vertex shader (sun on the side that faces it, the layer darker toward its base, a
                silver edge when the sun is behind), then mixed toward the sky behind with distance
                (glsl.js skyBehind), so the far deck melts into the horizon as the sky does
   · carpets    two large planes beyond the sprites (the deck's top, the low sea) with the same lighting
                from a tiling noise, with holes where the sprites are
   · mist       inside a cloud the view is a lit whiteout: a screen quad whose strength the intro sets
   · dust       the same sprites, warm and short-lived, kicked up by the landing
   Round 11: desktop ray-marches the clouds (cloudvol.js) and keeps only the mist here; on phones the sprites stay, the
   ring round the world became a broken low layer (CLOUD_LOW, the far land shows past the world's edge), and from under
   the deck its puffs give way to its even underside (no circular bases).
   Positions are Blender world metres in the layout, three space on the GPU. */
import * as T from 'three';
import { AIR } from './glsl.js';
import { AIRU } from './sky.js';
import { b2t } from './util.js';

function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y, p) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (a, b) => hash(((a % p) + p) % p, ((b % p) + p) % p);
  const a = w(xi, yi), b = w(xi + 1, yi), c = w(xi, yi + 1), d = w(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y, p = 64, o = 5) => { let s = 0, a = 0.5, t = 0; for (let i = 0; i < o; i++) { s += vnoise(x * 2 ** i, y * 2 ** i, p * 2 ** i) * a; t += a; a *= 0.5; } return s / t; };
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 4 puff shapes, 128² each, as layers of one array texture (no bleeding between shapes in the small mips):
    RG normal (x, y; z implied), B thickness, A density; every shape fades to nothing well inside its square */
function puffAtlas() {
  const N = 128, px = new Uint8Array(N * N * 4 * 4), dens = new Float32Array(N * N);
  for (let k = 0; k < 4; k++) {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1;
      // a few overlapping lobes, flatter at the bottom (cumulus), eroded by noise at the edge
      let d = 0;                                                      // soft union of the lobes: no creases where they meet
      for (let l = 0; l < 5; l++) {
        const cx = (hash(k, l) - 0.5) * 0.8, cy = (hash(l, k + 7) - 0.5) * 0.45 + 0.02, r = 0.32 + hash(k + 3, l) * 0.26;
        d += Math.pow(Math.max(0, 1 - Math.hypot(u - cx, (v - cy) * 1.15) / r), 1.6);
      }
      d = Math.pow(d, 1 / 1.6);
      d *= sm(-0.7, -0.32, v);                                         // flat base
      const n = fbm(x / 22 + k * 9, y / 22 + k * 5, 64);
      d = Math.max(0, Math.min(1, (d + (n - 0.5) * 0.55) * 1.7)) * sm(0.97, 0.8, Math.max(Math.abs(u), Math.abs(v)));
      dens[y * N + x] = d;
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const g = (xx, yy) => dens[Math.min(N - 1, Math.max(0, yy)) * N + Math.min(N - 1, Math.max(0, xx))];
      const dx = g(x + 1, y) - g(x - 1, y), dy = g(x, y + 1) - g(x, y - 1), d = dens[y * N + x];
      const nx = -dx * 3, ny = -dy * 3, l = Math.hypot(nx, ny, 0.6), o = ((k * N + y) * N + x) * 4;
      px[o] = (nx / l * 0.5 + 0.5) * 255; px[o + 1] = (ny / l * 0.5 + 0.5) * 255; px[o + 2] = Math.min(1, d * 1.4) * 255; px[o + 3] = d * 255;
    }
  }
  const t = new T.DataArrayTexture(px, N, N, 4); t.format = T.RGBAFormat; t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter;
  t.colorSpace = T.NoColorSpace; t.needsUpdate = true; return t;
}
/** tiling cloud-sea noise for the carpets, 256²: R coverage, G height */
function seaNoise() {
  const S = 256, px = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const n = fbm(x / 32, y / 32, 8, 6), c = sm(0.38, 0.62, n), o = (y * S + x) * 4;
    px[o] = c * 255; px[o + 1] = n * 255; px[o + 2] = 0; px[o + 3] = 255;
  }
  const t = new T.DataTexture(px, S, S, T.RGBAFormat); t.wrapS = t.wrapT = T.RepeatWrapping; t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter; t.colorSpace = T.NoColorSpace; t.needsUpdate = true; return t;
}

export const CLOUDU = {
  tPuff: { value: null }, tSea: { value: null }, cBase: { value: 1520 }, cTop: { value: 1655 }, cOpacity: { value: 1 }, cRing: { value: 1 },
  cTime: { value: 0 }, mist: { value: 0 }, mistCol: { value: new T.Vector3(1, 1, 1) },
};
// per-puff lighting (vertex shader). A cloud in the low dusk sun: the side toward the sun gold (more of it
// toward the layer's top, which the sun reaches across the deck), the side away lit only by the sky, cool
// and darker toward the base; when the sun is behind the puff its thin edges glow (forward scattering)
const LIGHT = /* glsl */`
  void puffLight(vec3 pb, vec3 cam, float seed, float base, float top, out vec3 lit, out vec3 shade, out float silver){
    float h = clamp((pb.z - base) / max(1.0, top - base), 0.0, 1.0);
    vec3 v = normalize(pb - cam);
    silver = pow(max(dot(v, fSunDir), 0.0), 5.0);
    lit = fSunCol * (0.10 + 0.17 * h) + fAmb * 1.6;
    shade = fAmb * (2.2 + 1.8 * h) * vec3(0.86, 0.90, 1.06) + fSunCol * 0.03;
    lit *= 0.9 + 0.2 * seed; shade *= 0.9 + 0.2 * seed;
  }`;

class Puffs {
  /** items: [{p: [x, y, z] Blender, r: radius m, k: shape 0-3}] */
  constructor(items, { ring = 0, dust = false, base = 700, top = 980 } = {}) {
    const n = items.length; this.n = n; this.items = items;
    const g = new T.InstancedBufferGeometry(); const q = new T.PlaneGeometry(2, 2);
    g.index = q.index; g.setAttribute('position', q.getAttribute('position')); g.setAttribute('uv', q.getAttribute('uv'));
    this.aP = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4); this.aK = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.aP.setUsage(T.DynamicDrawUsage); this.aK.setUsage(T.DynamicDrawUsage);
    g.setAttribute('aP', this.aP); g.setAttribute('aK', this.aK); g.instanceCount = n;
    this.order = new Uint32Array(n); for (let i = 0; i < n; i++) this.order[i] = i;
    this.tp = items.map((it) => b2t(it.p)); this.key = new Float32Array(n);
    this.mat = new T.ShaderMaterial({
      uniforms: { ...AIRU, ...CLOUDU, uDust: { value: dust ? 1 : 0 }, uRing: { value: ring }, uAge: { value: 0 }, uLowBase: { value: base }, uLowTop: { value: top } },
      transparent: true, depthWrite: false, depthTest: true, glslVersion: T.GLSL3, fog: false,
      vertexShader: `precision highp float;\n${AIR}\n${LIGHT}
        uniform float cBase, cTop, cTime, uDust, uAge, uRing, cRing, cOpacity, uLowBase, uLowTop;
        in vec4 aP; in vec4 aK; out vec2 vUv; out vec3 vLit; out vec3 vShade; out vec3 vSil; out float vA; out vec3 vSunV; out float vBelow; flat out float vK;
        void main(){
          vec3 c = aP.xyz; float r = aP.w;
          vec3 cv = (viewMatrix * vec4(c, 1.0)).xyz;
          float ang = aK.y * 6.2831853 + cTime * 0.01 * (aK.z - 0.5);
          vec2 q = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * position.xy;
          float grow = mix(1.0, 0.35 + 1.4 * smoothstep(0.0, 2.5, uAge), uDust);
          gl_Position = projectionMatrix * vec4(cv + vec3(q * r * grow, 0.0), 1.0);
          vUv = uv; vK = aK.x;
          vec3 cb = vec3(c.x, -c.z, c.y), cam = vec3(cameraPosition.x, -cameraPosition.z, cameraPosition.y);
          float base = mix(cBase, cBase, uRing), top = cTop;
          if (uRing > 0.5) { base = uLowBase; top = uLowTop; }
          vec3 lit, shade; float sil; puffLight(cb, cam, aK.z, base, top, lit, shade, sil);
          if (uDust > 0.5) { lit = (fSunCol * 0.10 + fAmb * 2.0) * vec3(1.0, 0.86, 0.68); shade = fAmb * 2.0 * vec3(0.95, 0.85, 0.72); sil = 0.0; }
          float d = length(cv);
          // the far deck melts into the sky behind it; nothing clips through the camera
          vec3 behind = skyBehind(cam, cb);
          float far = 1.0 - exp(-d / 14000.0);
          vec3 aT, aL; airSegment(cam, cb, aT, aL);
          vLit = mix(lit * aT + aL, behind, far); vShade = mix(shade * aT + aL, behind, far);
          vSil = fSunCol * 0.28 * sil * (1.0 - far);
          vBelow = smoothstep(0.2, 1.0, (cb.z - cam.z) / max(1.0, d));        // seen from underneath: the base, evenly shaded
          vA = smoothstep(0.35 * r, 1.4 * r, d) * cOpacity * mix(1.0, cRing, uRing) * (uDust > 0.5 ? (1.0 - smoothstep(0.6, 3.2, uAge)) * 0.75 : 1.0);
          // round 11: seen from under the deck its puffs give way to the deck's even underside (no circular bases)
          if (uRing < 0.5 && uDust < 0.5) vA *= smoothstep(cBase - 60.0, cBase + 10.0, cam.z);
          // round 12: from above, the deck's puffs nearer than ~350-800 m give way to the cloud carpets under them (the
          // formation camera of shot 2 flies ~120 m over the tops: near puffs read as big soft discs, dark ones in the sky)
          if (uRing < 0.5 && uDust < 0.5 && cam.z > top) vA *= smoothstep(350.0, 800.0, d);
          // a view-space sun direction for the shape's normal
          vec3 s = (viewMatrix * vec4(fSunDir.x, fSunDir.z, -fSunDir.y, 0.0)).xyz; vSunV = normalize(s);
        }`,
      fragmentShader: `precision highp float; precision highp sampler2DArray; uniform sampler2DArray tPuff;
        in vec2 vUv; in vec3 vLit; in vec3 vShade; in vec3 vSil; in float vA; in vec3 vSunV; in float vBelow; flat in float vK; out vec4 o;
        void main(){
          vec4 t = texture(tPuff, vec3(vUv, vK));
          if (t.a < 0.01) discard;
          vec3 n = vec3(t.rg * 2.0 - 1.0, 0.0); n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
          // wrapped light on the shape's normal; the sun barely above the horizon still rakes the near side
          float k = mix(smoothstep(-0.35, 0.75, dot(n, vSunV) * 0.9 + 0.25 * (1.0 - t.b)), 0.18 + 0.12 * t.b, vBelow);
          vec3 c = mix(vShade, vLit, k) + vSil * (1.0 - t.a) * 2.0;
          o = vec4(c, t.a * vA * mix(1.0, 0.5, vBelow));               // from below they melt into the deck's even underside
        }`,
    });
    this.mesh = new T.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    this.mesh.userData.noOcclude = true; this.mesh.userData.noReflect = true; this.mesh.name = dust ? 'dust' : 'clouds';
    this.write(); this.frame = 0;
  }
  write() {
    const P = this.aP.array, K = this.aK.array;
    for (let j = 0; j < this.n; j++) {
      const i = this.order[j], p = this.tp[i], it = this.items[i];
      P[4 * j] = p.x; P[4 * j + 1] = p.y; P[4 * j + 2] = p.z; P[4 * j + 3] = it.r;
      K[4 * j] = it.k; K[4 * j + 1] = it.rot ?? hash(i, 3); K[4 * j + 2] = it.s ?? hash(i, 5); K[4 * j + 3] = 0;
    }
    this.aP.needsUpdate = true; this.aK.needsUpdate = true;
  }
  /** back to front from the camera (every other frame) */
  sort(cam) {
    if (this.frame++ % 2) return;
    for (let i = 0; i < this.n; i++) this.key[i] = this.tp[i].distanceToSquared(cam);
    const o = Array.from(this.order); o.sort((a, b) => this.key[b] - this.key[a]); this.order.set(o); this.write();
  }
}

function carpet(z, inner, { far = 40000, rectHole = null, circleHole = null, ring = 0, under = 0, solid = 0 } = {}) {
  const g = new T.PlaneGeometry(2 * far, 2 * far, 1, 1); g.rotateX(-Math.PI / 2); g.translate(0, z, 0);
  const m = new T.ShaderMaterial({
    uniforms: { ...AIRU, ...CLOUDU, uHole: { value: new T.Vector4(...(circleHole || [0, 0, 0, 0])) }, uRect: { value: new T.Vector4(...(rectHole || [0, 0, 0, 0])) }, uRing: { value: ring }, uUnder: { value: under }, uSolid: { value: solid } },
    transparent: true, depthWrite: false, glslVersion: T.GLSL3, side: T.DoubleSide, fog: false,
    vertexShader: 'out vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `precision highp float;\n${AIR}\n${LIGHT}
      uniform sampler2D tSea; uniform vec4 uHole, uRect; uniform float cOpacity, cRing, uRing, cTime, uUnder, uSolid; in vec3 vW; out vec4 o;
      void main(){
        vec3 pb = vec3(vW.x, -vW.z, vW.y), cam = vec3(cameraPosition.x, -cameraPosition.z, cameraPosition.y);
        vec2 uv = pb.xy / 900.0 + vec2(cTime * 0.0004, 0.0);
        vec4 a = texture(tSea, uv), b = texture(tSea, uv * 3.7 + 0.31);
        float cov = clamp(a.r * 0.75 + b.r * 0.45, 0.0, 1.0);
        float hole = 1.0;
        if (uHole.z > 0.0) hole *= smoothstep(uHole.z, uHole.w, distance(pb.xy, uHole.xy));
        if (uRect.z > 0.0) { vec2 e = abs(pb.xy) - uRect.xy; hole *= smoothstep(0.0, uRect.z, max(e.x, e.y) + (a.g - 0.5) * 500.0); }
        float d = distance(pb, cam);
        vec3 lit, shade; float sil; puffLight(pb + vec3(0.0, 0.0, (a.g + b.g * 0.5) * 60.0), cam, b.g, pb.z - 80.0, pb.z + 40.0, lit, shade, sil);
        // the noise's slope toward the sun stands in for the puffs' sides
        vec2 g = vec2(texture(tSea, uv + vec2(0.004, 0.0)).g - a.g, texture(tSea, uv + vec2(0.0, 0.004)).g - a.g);
        float k = smoothstep(-0.4, 0.6, dot(normalize(vec3(-g * 30.0, 0.35)), normalize(fSunDir + vec3(0.0, 0.0, 0.25))) + (a.g - 0.5));
        vec3 col = mix(shade, lit, k) + fSunCol * 0.2 * sil * (1.0 - cov);
        vec3 aT, aL; airSegment(cam, pb, aT, aL);
        col = mix(col * aT + aL, skyBehind(cam, pb), 1.0 - exp(-d / 14000.0));
        float alpha = mix(0.75, 1.0, cov) * hole * cOpacity * mix(1.0, cRing, uRing);
        if (uUnder > 0.5) {                                             // the deck's base from below: lit by the ground and the sky's horizon
          if (cam.z > pb.z) discard;
          col = mix(shade * (0.8 + 0.4 * a.g), skyBehind(cam, pb), 1.0 - exp(-d / 9000.0));
          alpha = smoothstep(0.25, 0.7, a.r * 0.7 + b.r * 0.5) * cOpacity;
        }
        if (uSolid > 0.5) { alpha = hole * cOpacity; if (alpha < 0.5) discard; alpha = 1.0; }      // round 12: a solid floor (depth-writing) with a hard-edged hole
        o = vec4(col, alpha);
      }`,
  });
  const mesh = new T.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.userData.noOcclude = true; mesh.userData.noReflect = true; mesh.name = 'cloud sea';
  return mesh;
}

export class Clouds {
  /** features: timeline.json clouds; mobile: fewer, larger puffs */
  constructor(scene, features, { mobile = false, sprites = true } = {}) {
    this.group = new T.Group(); this.group.name = 'intro clouds'; scene.add(this.group);
    CLOUDU.tPuff.value = puffAtlas(); CLOUDU.tSea.value = seaNoise();
    this.sprites = sprites;
    if (!sprites) { this.mistOnly(); return; }               // round 11: desktop draws the cloud volumes (cloudvol.js); only the hold's whiteout here
    const F = Object.fromEntries(features.map((f) => [f.name, f])), deck = F.CLOUD_DECK, ringF = F.CLOUD_RING;
    CLOUDU.cBase.value = deck.base; CLOUDU.cTop.value = deck.top;
    const k = mobile ? 0.36 : 1, items = [];
    // the deck: a field round the plane's path, its top rising into towers here and there
    const step = mobile ? 150 : 95, span = deck.radius;
    for (let x = -span; x <= span; x += step) for (let y = -span * 0.75; y <= span * 1.1; y += step) {
      const wx = deck.at[0] + x + (hash(x, y) - 0.5) * step, wy = deck.at[1] + y + (hash(y, x) - 0.5) * step;
      if (Math.hypot(x, y * 0.85) > span) continue;
      const n = fbm(wx / 700, wy / 700, 256, 4);
      let r = (mobile ? 120 : 85) * (0.75 + 0.6 * hash(wx, wy));
      const dome = Math.pow(fbm(wx / 260 + 3, wy / 260 - 7, 256, 3), 1.5);
      let z = deck.base + (deck.top - deck.base) * (0.1 + 0.55 * n + 0.45 * dome) - r * 0.55 + (hash(wy, wx) - 0.5) * 18;   // its top (centre + ~0.55 r) about the deck top
      for (const tw of features.filter((f) => f.name.startsWith('CLOUD_TOWER'))) {
        const d = Math.hypot(wx - tw.at[0], wy - tw.at[1]); if (d < tw.radius * 2.2) { const w = sm(tw.radius * 2.2, tw.radius * 0.4, d); z += tw.height * w * (0.6 + 0.4 * hash(wx, 1)); r *= 1 + 0.4 * w; }
      }
      const hole = F.CLOUD_HOLE; if (hole) { const d = Math.hypot(wx - hole.at[0], wy - hole.at[1]); if (d < hole.radius && hash(wx, 9) < 0.55 * sm(hole.radius, hole.radius * 0.3, d)) continue; }
      items.push({ p: [wx, wy, z], r, k: Math.floor(hash(wx, 2) * 4) });
      if (z > deck.base + 0.5 * (deck.top - deck.base) && hash(wx, 4) < 0.6) items.push({ p: [wx + 30, wy - 20, z - r * 0.7], r: r * 0.9, k: Math.floor(hash(wy, 2) * 4) });   // the deck's body below its top
    }
    // tower cores (the plane glides out of the first): a column of puffs at each
    for (const tw of features.filter((f) => f.name.startsWith('CLOUD_TOWER'))) {
      const m = mobile ? 7 : 18;
      for (let i = 0; i < m; i++) {
        const a = hash(i, tw.radius) * 6.283, d = tw.radius * 0.7 * Math.sqrt(hash(tw.radius, i)), h = hash(i, 11);
        items.push({ p: [tw.at[0] + Math.cos(a) * d, tw.at[1] + Math.sin(a) * d, tw.at[2] + tw.height * h], r: tw.radius * (0.55 + 0.3 * (1 - h)) * (mobile ? 1.3 : 1), k: i % 4 });
      }
    }
    this.deck = new Puffs(items); this.group.add(this.deck.mesh);
    // round 11: a broken low layer over the world and the land beyond (the far land shows the world has no edge;
    // the world is glimpsed through its gaps), clumped by a coverage noise
    const lowF = F.CLOUD_LOW ?? { base: 700, top: 980, cover: 0.42, radius: 9000 }, ring = [];
    for (let i = 0; ring.length < 900 * k && i < 20000; i++) {
      const a = hash(i, 77) * 6.283, rr = Math.sqrt(hash(i, 78)) * lowF.radius * 0.6, x = Math.cos(a) * rr, y = Math.sin(a) * rr;
      if (fbm(x / 2600 + 7, y / 2600, 256, 4) < 1 - lowF.cover - 0.08) continue;
      ring.push({ p: [x, y, lowF.base + (lowF.top - lowF.base) * hash(i, 79) * 0.7], r: (mobile ? 210 : 150) * (0.7 + 0.7 * hash(i, 80)), k: i % 4 });
    }
    this.ring = new Puffs(ring, { ring: 1, base: lowF.base, top: lowF.top }); this.group.add(this.ring.mesh);
    this.deckSea = carpet(deck.top - 15, 0, { circleHole: [deck.at[0], deck.at[1] + span * 0.15, span * 0.8, span * 1.05] });
    // the deck seen from below is one ceiling: an even underside under the puffs
    this.deckBase = carpet(deck.base + 25, 0, { circleHole: [deck.at[0], deck.at[1] + span * 0.15, 0, 1], under: 1 });
    // round 12: the deck's body under the puffs, so a gap between them shows cloud below, not the ground 1.8 km down
    // (the near ring of the sea carpet is open for the plane's path); only the drop's hole goes through it
    const hl = F.CLOUD_HOLE;
    this.deckFloor = carpet(deck.base + (deck.top - deck.base) * 0.45, 0, { circleHole: hl ? [hl.at[0], hl.at[1], hl.radius * 0.55, hl.radius * 0.95] : null, solid: 1 });
    this.deckFloor.material.depthWrite = true; this.deckFloor.material.transparent = false; this.deckFloor.renderOrder = 0;      // the low layer under it is hidden, the puffs' lower halves too
    this.floorHole = this.deckFloor.material.uniforms.uHole.value.clone(); this.deckFloor.material.uniforms.uHole.value.z = 0;     // closed until the drop (setFloorHole)
    this.group.add(this.deckSea, this.deckBase, this.deckFloor);
    this.mistOnly(true);
    this.count = items.length + ring.length;
  }
  /** whiteout inside a cloud (a screen quad the intro sets) */
  /** round 12: the deck floor's hole (where the car falls through) opens only for the fall; the plane flies near it */
  setFloorHole(open) { if (!this.deckFloor) return; const u = this.deckFloor.material.uniforms.uHole.value; if (open) u.copy(this.floorHole); else u.z = 0; }
  mistOnly(more = false) {
    // whiteout inside a cloud
    this.mist = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
      uniforms: { ...CLOUDU }, transparent: true, depthTest: false, depthWrite: false, glslVersion: T.GLSL3,
      vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; uniform sampler2D tSea; uniform float mist, cTime; uniform vec3 mistCol; in vec2 vUv; out vec4 o;
        void main(){ float n = texture(tSea, vUv * vec2(1.6, 0.9) + vec2(0.0, cTime * 0.35)).g; float m = clamp(mist * (0.75 + 0.5 * n), 0.0, 1.0);
          o = vec4(mistCol * (0.9 + 0.2 * n), m); }`,
    }));
    this.mist.frustumCulled = false; this.mist.renderOrder = 50; this.mist.userData.noOcclude = true; this.mist.userData.noReflect = true; this.mist.name = 'cloud mist';
    this.group.add(this.mist);
    if (!more) this.count = 0;
  }
  update(camera, t) {
    CLOUDU.cTime.value = t;
    if (this.sprites) { this.deck.sort(camera.position); this.ring.sort(camera.position); }
    // the mist colour: what a cloud's inside looks like in this light
    const s = AIRU.fSunCol.value, a = AIRU.fAmb.value;
    CLOUDU.mistCol.value.set(s.x * 0.09 + a.x * 2.6, s.y * 0.09 + a.y * 2.6, s.z * 0.09 + a.z * 2.6);
  }
  dispose() {
    this.group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    this.group.removeFromParent(); CLOUDU.tSea.value?.dispose();
  }
}

/** a burst of dust kicked up at (x, y, z) Blender: drive it with .mat.uniforms.uAge (s), sort() each frame */
export function makeDust(scene, at) {
  CLOUDU.tPuff.value ??= puffAtlas();
  const items = [];
  for (let i = 0; i < 26; i++) { const a = hash(i, 4) * 6.283, d = 1.2 + 3 * hash(i, 5); items.push({ p: [at[0] + Math.cos(a) * d, at[1] + Math.sin(a) * d, at[2] + 0.3 + 0.8 * hash(i, 6)], r: 1.0 + 1.3 * hash(i, 7), k: i % 4 }); }
  const p = new Puffs(items, { dust: true }); p.mesh.renderOrder = 6; scene.add(p.mesh); return p;
}
export function disposeAtlas() { CLOUDU.tPuff.value?.dispose(); CLOUDU.tPuff.value = null; }
