/* The sky, the sun and the air, per phase of the sun clock (runtime/drive/env/phases.json,
   exported from shared/solar_clock.py by tools/export_drive_env.py).
   Role as in the x1ng drive mode's sky.js / light.js: one sky that everything samples (the dome,
   the fog, the image-based light, the water), and fog that is aerial perspective rather than a flat
   colour. Here the sky is Blender's: its clear-sky panoramas plus the same procedural cloud layer,
   and the fog is the same height-falloff volume. */
import * as T from 'three';
import { NOISE, SKY, AIR } from './glsl.js';
import { json, loadRGBE, floatTexture, b2t } from './util.js';

const ENV = new URL('./env/', import.meta.url);
export const AIRU = {
  fExt: { value: 0.0009 }, fH: { value: 95 }, fG: { value: 0.7 }, fScale: { value: 1 }, fSunK: { value: 2.75 }, fAmbK: { value: 1 }, fAlbedo: { value: new T.Vector3(1, 0.86, 0.72) },
  fSunCol: { value: new T.Vector3() }, fAmb: { value: new T.Vector3() }, fSunDir: { value: new T.Vector3(0, 0, 1) },
  fBoxMin: { value: new T.Vector3(-1775, -1350, -10) }, fBoxMax: { value: new T.Vector3(1775, 1350, 840) },
};
export const SKYU = {
  skyCam: { value: null }, skyNish: { value: null }, cSunDir: { value: new T.Vector3(0, 0, 1) }, cSunCol: { value: new T.Vector3(1, 1, 1) },
  cFloor: { value: new T.Vector3() }, cStrength: { value: 0 }, cOn: { value: 1 }, beijing: { value: 0 },
  sunDir: { value: new T.Vector3(0, 0, 1) }, sunDiscCol: { value: new T.Vector3() }, sunDiscCos: { value: 2 },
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
      airSegmentV(vec3(cameraPosition.x, -cameraPosition.z, cameraPosition.y), vec3(vAirW.x, -vAirW.z, vAirW.y), sv, aT, aL);
      gl_FragColor.rgb = gl_FragColor.rgb * aT + aL; }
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
  const cache = new Map();
  async function panos(ix) {
    if (!cache.has(ix)) cache.set(ix, Promise.all([loadRGBE(new URL(`camera_${ix}.png`, ENV)), loadRGBE(new URL(`nishita_${ix}.png`, ENV))]));
    return cache.get(ix);
  }
  const dome = new T.Mesh(new T.SphereGeometry(1, 64, 32), new T.ShaderMaterial({
    uniforms: { ...SKYU, ...AIRU }, side: T.BackSide, depthWrite: false, depthTest: true, fog: false, glslVersion: T.GLSL3,
    vertexShader: `out vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `precision highp float; precision highp int;\n${NOISE}\n${SKY}\n${AIR}\n in vec3 vD; out vec4 outColor;
      void main(){
        vec3 d = normalize(vec3(vD.x, -vD.z, vD.y));
        vec3 c = skyRadiance(d);
        vec3 cam = vec3(cameraPosition.x, -cameraPosition.z, cameraPosition.y);
        vec3 aT, aL; airSegment(cam, cam + d * 30000.0, aT, aL);
        outColor = vec4(c * aT + aL, 1.0);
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
  let envRT = null, current = -1;
  const sun = { dir: new T.Vector3(), col: new T.Color(), energy: 0 };

  async function setPhase(ix, { beijing = 0, fogScale = 1 } = {}) {
    const p = meta.phases[ix];
    const [cam, nish] = await panos(ix);
    SKYU.sunDir.value.fromArray(p.sun.dir).normalize();
    SKYU.sunDiscCos.value = p.sun.disc ? Math.cos(p.sun.disc_deg * Math.PI / 360) : 2;
    SKYU.sunDiscCol.value.fromArray(p.sun.colour).multiplyScalar(p.sun.energy * 60);
    SKYU.cSunDir.value.fromArray(p.cloud.sun_dir); SKYU.cSunCol.value.fromArray(p.cloud.sun_colour);
    SKYU.cStrength.value = p.cloud.strength; SKYU.cFloor.value.fromArray(p.cloud.floor);
    SKYU.beijing.value = beijing;
    { const key = p.sun.energy >= p.moon.energy ? p.sun : p.moon;
      sun.dir.fromArray(key.dir).normalize(); sun.col.setRGB(...key.colour); sun.energy = key.energy; }
    AIRU.fExt.value = p.fog.extinction; AIRU.fH.value = p.fog.scale_height_m; AIRU.fG.value = p.fog.anisotropy;
    AIRU.fAlbedo.value.fromArray(p.fog.albedo); AIRU.fScale.value = fogScale;
    AIRU.fSunDir.value.copy(sun.dir); AIRU.fSunCol.value.set(sun.col.r, sun.col.g, sun.col.b).multiplyScalar(sun.energy);
    AIRU.fBoxMin.value.fromArray(meta.fog_box.min); AIRU.fBoxMax.value.fromArray(meta.fog_box.max);
    if (ix !== current) {
      SKYU.skyCam.value?.dispose(); SKYU.skyNish.value?.dispose();
      SKYU.skyCam.value = floatTexture(cam); SKYU.skyNish.value = floatTexture(nish);
      // image-based light: what diffuse/glossy (non-camera) rays see in Cycles: Nishita * energy +
      // ambient, no cloud layer; below the horizon, sun- and sky-lit ground as a stand-in for bounce
      const key = p.sun.energy >= p.moon.energy ? p.sun : p.moon;
      const L = new Float32Array(nish.data.length);
      const a = p.ambient.colour.map((c) => c * p.ambient.strength);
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
      up = up.map((s) => s / nUp);
      const sunZ = Math.max(key.dir[2], 0), albedo = 0.22;
      const groundC = key.colour.map((c, k) => albedo * (key.energy * c * sunZ / Math.PI + up[k] * 0.5));
      for (let y = 0; y < nish.h; y++) {
        const el = ((y + 0.5) / nish.h - 0.5) * Math.PI;
        if (el >= 0) continue;
        const k = Math.min(1, -el / 0.05);
        for (let x = 0; x < nish.w; x++) { const i = (y * nish.w + x) * 4; for (let c = 0; c < 3; c++) L[i + c] = L[i + c] * (1 - k) + groundC[c] * k; }
      }
      // fog: in-scattered sky is the mean sky radiance (isotropic part of the phase function)
      AIRU.fAmb.value.set((up[0] + groundC[0]) / 2, (up[1] + groundC[1]) / 2, (up[2] + groundC[2]) / 2);
      // diffuse: SH projection of the lighting sky (three LightProbe stores radiance SH)
      const sh = new T.SphericalHarmonics3(), basis = new Array(9), dir = new T.Vector3(), col = new T.Color(); let wsum = 0;
      for (let y = 0; y < nish.h; y++) {
        const el = ((y + 0.5) / nish.h - 0.5) * Math.PI, wgt = Math.cos(el);
        for (let x = 0; x < nish.w; x++) {
          const az = ((x + 0.5) / nish.w - 0.5) * 2 * Math.PI, i = (y * nish.w + x) * 4;
          // Blender direction (cos el cos az', ...) with u = 0.5 + atan2(-y, x)/2pi → three (x, z, -y)
          const bx = Math.cos(el) * Math.cos(az), by = -Math.cos(el) * Math.sin(az), bz = Math.sin(el);
          dir.set(bx, bz, -by); T.SphericalHarmonics3.getBasisAt(dir, basis);
          col.setRGB(L[i], L[i + 1], L[i + 2]);
          for (let k = 0; k < 9; k++) sh.coefficients[k].x += basis[k] * col.r * wgt, sh.coefficients[k].y += basis[k] * col.g * wgt, sh.coefficients[k].z += basis[k] * col.b * wgt;
          wsum += wgt;
        }
      }
      for (const c of sh.coefficients) c.multiplyScalar(4 * Math.PI / wsum);
      probe.sh.copy(sh); probe.intensity = 1;
      // reflections: the sky a glossy ray sees (clear + cloud layer), rendered on the GPU
      eqMat.uniforms.ground.value.set(...groundC);
      renderer.setRenderTarget(eqRT); renderer.render(eqScene, eqCam); renderer.setRenderTarget(null);
      envRT?.dispose(); envRT = pmrem.fromEquirectangular(eqRT.texture);
      scene.environment = envRT.texture; scene.environmentIntensity = 1;
      current = ix;
    }
    return p;
  }
  return { meta, dome, sun, setPhase, threeSunDir: () => b2t(sun.dir.toArray()).normalize() };
}
