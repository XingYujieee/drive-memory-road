/* Terrain surfaces, as in Blender:
   · 'Terrain · eight scanned surfaces' (ST03-07): eight scanned sets splatted by the world-space
     biome / variation / road masks (tools/export_drive_terrain.py documents the weights).
   · ST01 'Färlev': the exported meadow colour image.
   · ST02 '鸣沙山 · 米色风成沙': flat sand colour modulated by an aerial sand scan every 15 m.
   KTX2 rows are stored top-down, so a Blender image coordinate v reads at 1 - v. */
import * as T from 'three';
import { withAir } from './sky.js';

const TER = new URL('./terrain/', import.meta.url);
let shared = null;
export async function loadTerrain(ktx) {
  if (shared) return shared;
  const load = (f) => ktx.loadAsync(new URL(f, TER).href);
  const [biome, variation, road, col, nor, orm] = await Promise.all(['biome.ktx2', 'variation.ktx2', 'road.ktx2', 'surface_color.ktx2', 'surface_normal.ktx2', 'surface_orm.ktx2'].map(load));
  for (const t of [biome, variation, road]) { t.wrapS = t.wrapT = T.ClampToEdgeWrapping; t.colorSpace = T.NoColorSpace; }
  for (const t of [col, nor, orm]) { t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; }
  col.colorSpace = T.SRGBColorSpace; nor.colorSpace = orm.colorSpace = T.NoColorSpace;
  shared = { biome, variation, road, col, nor, orm };
  return shared;
}

const WORLDPOS = (sh) => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vTW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW;');
};

export function splatMaterial(tex) {
  const m = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.name = 'Terrain · eight scanned surfaces';
  m.customProgramCacheKey = () => 'splat';
  return withAir(m, (sh) => {
    Object.assign(sh.uniforms, { tBiome: { value: tex.biome }, tVar: { value: tex.variation }, tRoad: { value: tex.road },
      tCol: { value: tex.col }, tNor: { value: tex.nor }, tOrm: { value: tex.orm } });
    WORLDPOS(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D tBiome, tVar, tRoad; uniform highp sampler2DArray tCol, tNor, tOrm;
      float sw[8]; vec3 sN; float sR;
      float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(th(i), th(i + vec2(1, 0)), f.x), mix(th(i + vec2(0, 1)), th(i + vec2(1, 1)), f.x), f.y); }
      float tfbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += tn(p) * a; p *= 2.0; a *= 0.6; } return s / 0.92; }
      vec3 splat(vec3 w){
        vec2 b = vec2(w.x, -w.z);                                    // Blender world x, y
        vec2 mu = vec2(b.x / 3200.0 + 0.5, 1.0 - (b.y / 2400.0 + 0.5));
        vec4 bio = texture(tBiome, mu), va = texture(tVar, mu); float rd = texture(tRoad, mu).r;
        float nr = 1.0 - rd, nv = 1.0 - va.b;
        sw[0] = bio.r * (1.0 - va.r) * nv * nr; sw[1] = bio.r * va.r * nv * nr; sw[2] = bio.g * nv * nr;
        sw[3] = bio.b * va.g * nv * nr;       sw[4] = bio.b * (1.0 - va.g) * nv * nr; sw[5] = bio.a * nv * nr;
        sw[6] = va.b * nr;                    sw[7] = rd;
        vec2 uv = vec2(b.x, 1.0 - b.y);
        vec3 c = vec3(0.0), n = vec3(0.0); float r = 0.0;
        for (int i = 0; i < 8; i++) {
          if (sw[i] < 0.004) continue;
          vec3 o = texture(tOrm, vec3(uv, float(i))).rgb;
          c += sw[i] * texture(tCol, vec3(uv, float(i))).rgb * (0.78 + 0.22 * o.r);
          n += sw[i] * texture(tNor, vec3(uv, float(i))).rgb;
          r += sw[i] * o.g;
        }
        float tint = mix(0.45, 1.3, clamp((tfbm(b * 0.02) - 0.35) / 0.3, 0.0, 1.0));
        c *= (0.83 + 0.31 * va.a) * tint * vec3(1.0, 0.82, 0.62);
        sN = vec3(0.86 * (n.x - 0.5), 0.0, -0.86 * (n.y - 0.5));      // Blender adds it to the world normal (x, y)
        sR = r;
        return c;
      }`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb = splat(vTW);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(sR, 0.05, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix) + sN); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`);
  });
}

/* Blender's Wave texture (Cycles svm_wave: bands along x, sine profile, fBm distortion), as the
   ripple bump on ST02's sand (tools/build_st02_r7.py: wind azimuth, 1.08 m wavelength). */
import { NOISE } from './glsl.js';
const RIPPLE = { scale: 0.29, distortion: 2.2, detail: 3, detailScale: 1.2, strength: 0.22, distance: 0.08, windDeg: Math.atan2(-0.579, 0.741) * 180 / Math.PI };
const RIPPLE_GLSL = /* glsl */`
  float ripple(vec3 w){                                   // w: three world position → Blender object-ish coords
    vec3 b = vec3(w.x, -w.z, w.y);
    float a = ${(-RIPPLE.windDeg * Math.PI / 180).toFixed(6)}, c = cos(a), s = sin(a);
    vec3 p = vec3(c * b.x - s * b.y, s * b.x + c * b.y, b.z) * ${RIPPLE.scale.toFixed(4)};
    p = (p + 0.000001) * 0.999999;
    float n = p.x * 20.0 + ${RIPPLE.distortion.toFixed(3)} * (bNoise3(p, ${RIPPLE.detailScale.toFixed(3)}, ${RIPPLE.detail}, 0.5) * 2.0 - 1.0);
    return 0.5 + 0.5 * sin(n - 1.5707963);
  }`;
/** sand: flat colour x aerial-scan luminance, scan normal, wind ripples (ST02 terrain and the dune) */
export function sandMaterial(m, col, nor) {
  m.customProgramCacheKey = () => 'sand02';
  const own = m.onBeforeCompile;
  m.onBeforeCompile = function (sh, r) {
    own?.call(this, sh, r);
    Object.assign(sh.uniforms, { tSand: { value: col }, tSandN: { value: nor } });
    WORLDPOS(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tSand, tSandN;\n' + NOISE + RIPPLE_GLSL)
      .replace('#include <map_fragment>', `vec2 suv = vec2(vTW.x, 1.0 + vTW.z) * 0.067;
        float sl = dot(texture(tSand, suv).rgb, vec3(0.2126, 0.7152, 0.0722));
        diffuseColor.rgb = vec3(0.48, 0.341, 0.203) * mix(0.82, 1.18, clamp((sl - 0.25) / 0.5, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 tn = texture(tSandN, suv).rgb * 2.0 - 1.0; vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix) + 0.25 * vec3(tn.x, 0.0, tn.y));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          // ripples: bump from the screen-space gradient of the wave height (as three's bump map)
          float rh = ripple(vTW) * ${(RIPPLE.distance * 10).toFixed(3)};
          vec2 dh = vec2(dFdx(rh), dFdy(rh)) * ${RIPPLE.strength.toFixed(3)} * smoothstep(150.0, 40.0, length(vViewPosition));   // Blender's bump is subtle and sub-pixel far away
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1); normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2)); }`);
  };
  return m;
}

export async function stationGround(ktx, station, base) {
  if (station === 'ST02') {
    const g = await (await fetch(new URL('ground/ground.json', base))).json();
    const load = (k) => ktx.loadAsync(new URL('ground/' + g.maps[k].file, base).href);
    const [col, nor] = await Promise.all([load('Image Texture'), load('Image Texture.001')]);
    for (const t of [col, nor]) { t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; }
    col.colorSpace = T.SRGBColorSpace; nor.colorSpace = T.NoColorSpace;
    const m = new T.MeshStandardMaterial({ roughness: 0.9, metalness: 0 }); m.name = '鸣沙山 · 米色风成沙';
    withAir(m);
    m.userData.sandTex = [col, nor];
    return sandMaterial(m, col, nor);
  }
  return null;
}
