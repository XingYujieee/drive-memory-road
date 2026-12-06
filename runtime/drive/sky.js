/* The sky, the sun and the air, per phase of the sun clock (runtime/drive/env/phases.json,
   exported from shared/solar_clock.py by tools/export_drive_env.py).
   Role as in the x1ng drive mode's sky.js / light.js: one sky that everything samples (the dome,
   the fog, the image-based light, the water), and fog that is aerial perspective rather than a flat
   colour. Here the sky is Blender's: its clear-sky panoramas plus the same procedural cloud layer,
   and the fog is the same height-falloff volume. */
import * as T from 'three';
import { NOISE, SKY, AIR } from './glsl.js';
import { json, loadRGBE, floatTexture, b2t } from './util.js';
import { lookOf } from './look.js';

const ENV = new URL('./env/', import.meta.url);
export const AIRU = {
  fNear: { value: 0 }, fExt: { value: 0.0009 }, fH: { value: 95 }, fG: { value: 0.7 }, fScale: { value: 1 }, fSunK: { value: 2.75 }, fAmbK: { value: 1 }, fTint: { value: new T.Vector3(1, 1, 1) }, fAlbedo: { value: new T.Vector3(1, 0.86, 0.72) },
  fSunCol: { value: new T.Vector3() }, fAmb: { value: new T.Vector3() }, fSunDir: { value: new T.Vector3(0, 0, 1) },
  fBoxMin: { value: new T.Vector3(-1775, -1350, -10) }, fBoxMax: { value: new T.Vector3(1775, 1350, 840) },
  // round 9: room haze and pass fog banks (glsl.js)
  tRoom: { value: null }, roomWA: { value: new T.Vector4() }, roomWB: { value: new T.Vector4() }, roomWC: { value: new T.Vector4() }, roomWD: { value: new T.Vector4() },
  roomK: { value: 0 }, roomM: { value: 150 }, skyPhT: { value: new T.Vector3() },
  bankA: { value: new T.Vector4(0, 0, -1e4, 1) }, bankB: { value: new T.Vector4(0, 0, -1e4, 1) }, bankS: { value: new T.Vector3(55, 55, 22) }, bankRho: { value: new T.Vector2() },
  // round 11: per bank, the sun-scatter and ambient colour of its near (A) and far (B) half: [bank A near, bank A far, bank B near, bank B far]
  sunShadeW: { value: new T.Vector4(0, 1, 0, 0) },              // round 11: long-shadow map weights (noon, dusk, afternoon) and strength (terrain.js)
  bankSun: { value: [0, 1, 2, 3].map(() => new T.Vector3()) }, bankAmb: { value: [0, 1, 2, 3].map(() => new T.Vector3()) },
};
export const SKYU = {
  skyCam: { value: null }, skyNish: { value: null }, skyCamB: { value: null }, skyNishB: { value: null }, skyMix: { value: 0 }, cSunDir: { value: new T.Vector3(0, 0, 1) }, cSunCol: { value: new T.Vector3(1, 1, 1) },
  cFloor: { value: new T.Vector3() }, cStrength: { value: 0 }, cOn: { value: 1 }, beijing: { value: 0 },
  sunDir: { value: new T.Vector3(0, 0, 1) }, sunDiscCol: { value: new T.Vector3() }, sunDiscCos: { value: 2 },
  skyLk: { value: new T.Vector4(0, 1, 3, 0) }, skyLk2: { value: new T.Vector4(1, 0, 0, 0) }, skyZen: { value: new T.Vector3(1, 1, 1) }, skyHor: { value: new T.Vector3(1, 1, 1) }, skySunC: { value: new T.Vector3(1, 1, 1) }, skyHorAway: { value: new T.Vector3(1, 1, 1) },
};

/** Replace three's fog with the Blender volume (call before anything compiles; needs scene.fog set). */
export function patchAir() {
  const C = T.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vAirW;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vAirW = (modelMatrix * vec4(transformed, 1.0)).xyz;\n #ifdef USE_INSTANCING\n vAirW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n #endif\n#endif';
  C.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vAirW;\n' + AIR + '\n#endif';
  C.fog_fragment = `#ifdef USE_FOG
    { vec3 aT, aL; float sv = 1.0;
      #ifdef HAS_SKYOPEN
        sv = mix(clamp((skyOpen(vAirW) - occFloor) / (1.0 - occFloor), 0.0, 1.0), 1.0, smoothstep(40.0, 400.0, distance(vAirW, cameraPosition)));
      #endif
      vec3 aC = vec3(cameraPosition.x, -cameraPosition.z, cameraPosition.y), aP = vec3(vAirW.x, -vAirW.z, vAirW.y);
      airSegmentV(aC, aP, sv, aT, aL);
      gl_FragColor.rgb = gl_FragColor.rgb * aT + aL;
      float rh = roomHaze(aP);
      if (rh < 0.999) gl_FragColor.rgb = mix(skyBehind(aC, aP), gl_FragColor.rgb, rh);
      vec3 bankC; float bT = banksLit(aC, aP, bankC);
      gl_FragColor.rgb = mix(bankC, gl_FragColor.rgb, bT); }
  #endif`;
  T.Material.prototype.onBeforeCompile = function (sh, r) { if (this.fog !== false) Object.assign(sh.uniforms, AIRU); };
}
/** Cycles' diffuse rays see the clear sky, glossy rays see the cloud layer too: three's envMap
    irradiance is switched off and a LightProbe (SH of the clear lighting sky) lights diffuse;
    scene.environment (with clouds) is left for reflections. */
export function patchIBL() {
  T.ShaderChunk.lights_fragment_maps = T.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
}
/** chain a material's own onBeforeCompile with the air uniforms */
export function withAir(m, fn) { m.onBeforeCompile = (sh, r) => { Object.assign(sh.uniforms, AIRU); fn?.(sh, r); }; return m; }

export async function createSky(renderer, scene) {
  const meta = await json(new URL('phases.json', ENV));
  const dome = new T.Mesh(new T.SphereGeometry(1, 64, 32), new T.ShaderMaterial({
    uniforms: { ...SKYU, ...AIRU }, side: T.BackSide, depthWrite: false, depthTest: true, fog: false, glslVersion: T.GLSL3,
    vertexShader: `out vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `precision highp float; precision highp int;\n${NOISE}\n${SKY}\n${AIR}\n in vec3 vD; out vec4 outColor;
      void main(){
        vec3 d = normalize(vec3(vD.x, -vD.z, vD.y));
        vec3 c = skyRadiance(d);
        vec3 cam = vec3(cameraPosition.x, -cameraPosition.z, cameraPosition.y);
        vec3 aT, aL; airSegment(cam, cam + d * 30000.0, aT, aL);
        vec3 bankC; float bT = banksLit(cam, cam + d * 2000.0, bankC);
        outColor = vec4(mix(bankC, c * aT + aL, bT), 1.0);
      }`,
  }));
  dome.frustumCulled = false; dome.renderOrder = -10; dome.name = 'sky dome';
  scene.add(dome);
  scene.fog = new T.FogExp2(0x000000, 0.0001);                          // switches USE_FOG on; colour unused
  const pmrem = new T.PMREMGenerator(renderer);
  const probe = new T.LightProbe(); scene.add(probe);
  const eqRT = new T.WebGLRenderTarget(512, 256, { type: T.HalfFloatType, depthBuffer: false });
  eqRT.texture.mapping = T.EquirectangularReflectionMapping;
  const eqMat = new T.ShaderMaterial({
    uniforms: { ...SKYU, ...AIRU, ground: { value: new T.Vector3() } }, depthTest: false, depthWrite: false, glslVersion: T.GLSL3,
    vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `precision highp float; precision highp int;\n${NOISE}\n${SKY}\n${AIR}\n uniform vec3 ground; in vec2 vUv; out vec4 outColor;
      void main(){
        float az = (vUv.x - 0.5) * 6.2831853, el = (vUv.y - 0.5) * 3.1415927;
        vec3 d = vec3(cos(el) * cos(az), -cos(el) * sin(az), sin(el));
        vec3 c = mix(skyRadiance(d), ground, smoothstep(0.0, -0.05, d.z));
        // what a glossy ray from a facade or the water crosses before it reaches the sky (as in Cycles)
        vec3 eye = vec3(0.0, 0.0, 60.0), aT, aL;
        airSegment(eye, eye + d * (d.z < 0.0 ? min(60.0 / max(-d.z, 1e-3), 30000.0) : 30000.0), aT, aL);
        outColor = vec4(c * aT + aL, 1.0);
      }`,
  });
  const eqScene = new T.Scene(), eqCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const eqQuad = new T.Mesh(new T.PlaneGeometry(2, 2), eqMat); eqQuad.frustumCulled = false; eqScene.add(eqQuad);
  const sun = { dir: new T.Vector3(), col: new T.Color(), energy: 0 };
  const keyOf = (p) => (p.sun.energy >= p.moon.energy ? p.sun : p.moon);

  /* One phase, prepared once and kept: its sky panoramas on the GPU, the SH of its lighting sky, the
     fog's ambient term and its reflection environment (round 9: the drive blends two of them across a pass). */
  const cache = new Map(), ready = new Map();
  function prepare(ix) {
    if (cache.has(ix)) return cache.get(ix);
    const job = (async () => {
      const p = meta.phases[ix];
      const [cam, nish] = await Promise.all([loadRGBE(new URL(`camera_${ix}.png`, ENV)), loadRGBE(new URL(`nishita_${ix}.png`, ENV))]);
      const key = keyOf(p);
      // image-based light: what diffuse/glossy (non-camera) rays see in Cycles: Nishita * energy +
      // ambient, no cloud layer; below the horizon, sun- and sky-lit ground as a stand-in for bounce
      const L = new Float32Array(nish.data.length), a = p.ambient.colour.map((c) => c * p.ambient.strength);
      let up = [0, 0, 0], nUp = 0;
      for (let y = 0; y < nish.h; y++) {
        const el = ((y + 0.5) / nish.h - 0.5) * Math.PI;
        for (let x = 0; x < nish.w; x++) {
          const i = (y * nish.w + x) * 4;
          for (let c = 0; c < 3; c++) L[i + c] = nish.data[i + c] * p.sky_energy + a[c];
          L[i + 3] = 1;
          if (el > 0) { const wgt = Math.cos(el); for (let c = 0; c < 3; c++) up[c] += L[i + c] * wgt; nUp += wgt; }
        }
      }
      up = up.map((v) => v / nUp);
      const sunZ = Math.max(key.dir[2], 0), albedo = 0.22;
      const groundC = key.colour.map((c, k) => albedo * (key.energy * c * sunZ / Math.PI + up[k] * 0.5));
      for (let y = 0; y < nish.h; y++) {
        const el = ((y + 0.5) / nish.h - 0.5) * Math.PI; if (el >= 0) continue;
        const k = Math.min(1, -el / 0.05);
        for (let x = 0; x < nish.w; x++) { const i = (y * nish.w + x) * 4; for (let c = 0; c < 3; c++) L[i + c] = L[i + c] * (1 - k) + groundC[c] * k; }
      }
      // fog: in-scattered sky is the mean sky radiance (isotropic part of the phase function)
      const amb = [0, 1, 2].map((k) => (up[k] + groundC[k]) / 2);
      // diffuse: SH projection of the lighting sky (three LightProbe stores radiance SH)
      const sh = new T.SphericalHarmonics3(), basis = new Array(9), dir = new T.Vector3(); let wsum = 0;
      for (let y = 0; y < nish.h; y++) {
        const el = ((y + 0.5) / nish.h - 0.5) * Math.PI, wgt = Math.cos(el);
        for (let x = 0; x < nish.w; x++) {
          const az = ((x + 0.5) / nish.w - 0.5) * 2 * Math.PI, i = (y * nish.w + x) * 4;
          // Blender direction (cos el cos az', ...) with u = 0.5 + atan2(-y, x)/2pi → three (x, z, -y)
          dir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)); T.SphericalHarmonics3.getBasisAt(dir, basis);
          for (let k = 0; k < 9; k++) { const c = sh.coefficients[k]; c.x += basis[k] * L[i] * wgt; c.y += basis[k] * L[i + 1] * wgt; c.z += basis[k] * L[i + 2] * wgt; }
          wsum += wgt;
        }
      }
      for (const c of sh.coefficients) c.multiplyScalar(4 * Math.PI / wsum);
      const P = { ix, p, tCam: floatTexture(cam), tNish: floatTexture(nish), sh, amb, groundC, env: null, tab: null };
      // on the GPU now (behind the loading veil): a pass blends into this phase's sky without a 4 MB upload
      renderer.initTexture(P.tCam); renderer.initTexture(P.tNish);
      // reflections: the sky a glossy ray sees (clear + cloud layer), rendered on the GPU with this phase alone
      setUniforms(P, P, 0, { fogScale: 1 });
      eqMat.uniforms.ground.value.set(...groundC);
      renderer.setRenderTarget(eqRT); renderer.render(eqScene, eqCam); renderer.setRenderTarget(null);
      // the sky as drawn, for the room haze (glsl.js skyBehind): read back once per phase (behind the loading
      // veil), 48 azimuths x 16 elevations (0-37.5 deg), each the mean over its cell
      { const W = eqRT.width, Hh = eqRT.height, buf = new Uint16Array(W * Hh * 4); renderer.readRenderTargetPixels(eqRT, 0, 0, W, Hh, buf);
        const F = T.DataUtils.fromHalfFloat, tab = new Float32Array(48 * 16 * 3), cw = Math.round(W / 96);
        for (let r = 0; r < 16; r++) for (let k = 0; k < 48; k++) {
          const s = [0, 0, 0]; let n = 0;
          for (let de = -1.25; de <= 1.25; de += 0.625) { const row = Math.min(Hh - 1, Math.round((0.5 + (r * 2.5 + de) / 180) * Hh - 0.5));
            for (let q = -cw; q <= cw; q++) { const x = ((Math.round(k / 48 * W) + q) % W + W) % W, i = (row * W + x) * 4; for (let c = 0; c < 3; c++) s[c] += F(buf[i + c]); n++; } }
          for (let c = 0; c < 3; c++) tab[(r * 48 + k) * 3 + c] = s[c] / n;
        }
        P.tab = tab; }
      P.env = pmrem.fromEquirectangular(eqRT.texture);

      if (last) setUniforms(...last);                                 // put the current look back
      return P;
    })();
    cache.set(ix, job); job.then((P) => ready.set(ix, P));
    return job;
  }
  const lerp = (a, b, t) => a + (b - a) * t, lerp3 = (a, b, t) => a.map((v, k) => lerp(v, b[k], t));
  let last = null;
  /** sky, sun, fog and light for phases A and B mixed by t (A at t = 0). opts: beijing (0..1, dusk only),
      fogScale, fogTint (haze colour; also on the albedo), fogExt (extinction multiplier), clouds (cloud-layer multiplier) */
  function setUniforms(A, B, t, { beijing = 0, fogScale = 1, fogTint = [1, 1, 1], fogExt = 1, clouds = 1 } = {}) {
    last = [A, B, t, { beijing, fogScale, fogTint, fogExt, clouds }];
    const pa = A.p, pb = B.p, ka = keyOf(pa), kb = keyOf(pb);
    const lk = lookOf(A.ix, B.ix, t);                              // round 14: the phase look (look.js)
    SKYU.skyLk.value.set(lk.sky, lk.zl, lk.hexp, lk.sunw); SKYU.skyLk2.value.set(lk.lum, lk.cov, 0, 0); SKYU.skyZen.value.fromArray(lk.zen); SKYU.skyHor.value.fromArray(lk.hor); SKYU.skySunC.value.fromArray(lk.sun); SKYU.skyHorAway.value.fromArray(lk.away); AIRU.fNear.value = lk.near;
    SKYU.skyCam.value = A.tCam; SKYU.skyNish.value = A.tNish; SKYU.skyCamB.value = B.tCam; SKYU.skyNishB.value = B.tNish; SKYU.skyMix.value = t;
    SKYU.sunDir.value.fromArray(lerp3(pa.sun.dir, pb.sun.dir, t)).normalize();
    const disc = (pa.sun.disc ? 1 - t : 0) + (pb.sun.disc ? t : 0);
    SKYU.sunDiscCos.value = disc > 0 ? Math.cos((pa.sun.disc ? pa : pb).sun.disc_deg * Math.PI / 360) : 2;
    SKYU.sunDiscCol.value.fromArray((pa.sun.disc ? pa : pb).sun.colour).multiplyScalar((pa.sun.disc ? pa : pb).sun.energy * 60 * disc);
    SKYU.cSunDir.value.fromArray(lerp3(pa.cloud.sun_dir, pb.cloud.sun_dir, t)).normalize(); SKYU.cSunCol.value.fromArray(lerp3(pa.cloud.sun_colour, pb.cloud.sun_colour, t));
    SKYU.cStrength.value = lerp(pa.cloud.strength, pb.cloud.strength, t) * clouds * lk.clouds; SKYU.cFloor.value.fromArray(lerp3(pa.cloud.floor, pb.cloud.floor, t));
    SKYU.beijing.value = beijing;
    sun.dir.fromArray(lerp3(ka.dir, kb.dir, t)).normalize(); sun.col.setRGB(...lerp3(ka.colour, kb.colour, t)); sun.energy = lerp(ka.energy, kb.energy, t);
    AIRU.fExt.value = lerp(pa.fog.extinction, pb.fog.extinction, t) * fogExt * lk.ext; AIRU.fH.value = pa.fog.scale_height_m; AIRU.fG.value = lerp(pa.fog.anisotropy, pb.fog.anisotropy, t);
    // the region's haze: its colour on the scattered light (normalised to keep brightness), a little on the extinction
    { const m = (fogTint[0] + fogTint[1] + fogTint[2]) / 3; AIRU.fTint.value.set(fogTint[0] / m, fogTint[1] / m, fogTint[2] / m); }
    AIRU.fAlbedo.value.fromArray(lerp3(pa.fog.albedo, pb.fog.albedo, t)).multiply(new T.Vector3(...fogTint)); AIRU.fScale.value = fogScale;
    AIRU.fSunDir.value.copy(sun.dir); AIRU.fSunCol.value.set(sun.col.r, sun.col.g, sun.col.b).multiplyScalar(sun.energy);
    AIRU.fBoxMin.value.fromArray(meta.fog_box.min); AIRU.fBoxMax.value.fromArray(meta.fog_box.max);
    AIRU.fAmb.value.set(...lerp3(A.amb, B.amb, t));
    AIRU.skyPhT.value.set(A.ix, B.ix, t);
    for (let k = 0; k < 9; k++) probe.sh.coefficients[k].copy(A.sh.coefficients[k]).lerp(B.sh.coefficients[k], t);
    probe.intensity = 1;
    if (A.env) { scene.environment = (t < 0.5 ? A : B).env.texture; scene.environmentIntensity = 1; }
  }
  async function setBlend(a, b, t, opts) {
    const [A, B] = await Promise.all([prepare(a), prepare(b)]);
    setUniforms(A, B, t, opts);
    return A.p;
  }
  const setPhase = (ix, opts) => setBlend(ix, ix, 0, opts);
  /** round 11: sun colour x energy and ambient of phases a, b mixed by t (both prepared already), for the veils */
  function lightOf(a, b, t) {
    const A = ready.get(a), B = ready.get(b); if (!A || !B) return null;
    const ka = keyOf(A.p), kb = keyOf(B.p);
    return { sun: lerp3(ka.colour.map((c) => c * ka.energy), kb.colour.map((c) => c * kb.energy), t), amb: lerp3(A.amb, B.amb, t) };
  }
  return { meta, dome, sun, setPhase, setBlend, prepare, lightOf, threeSunDir: () => b2t(sun.dir.toArray()).normalize() };
}
