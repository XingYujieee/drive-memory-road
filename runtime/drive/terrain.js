/* Terrain surfaces.
   · The world splat ('Terrain · eight scanned surfaces', ST03-07 in Blender): eight scanned sets mixed
     by the world biome / variation / road masks (weights as in tools/export_drive_terrain.py). Outside
     the station cores the masks are re-layered by aridity (tools/build_drive_land.py), so the land
     between stations runs pasture → steppe → gravel desert → dunes. Steep faces sample the scans
     side-on (triplanar), so cliffs no longer smear into vertical stripes.
   · ST01 'Färlev': its meadow colour image inside the 480 m square it covers, fading into the splat
     over 60 m (outside it the image used to clamp into one flat green).
   · ST02 '鸣沙山 · 米色风成沙': flat sand x aerial scan with Blender's Wave-texture ripples, within
     420 m of the crescent fading into the splat by 650 m (it used to cover all eight tiles, 2 km).
     The ripple bump fades out where its 1.08 m period falls below ~2 px (it aliased into moiré).
   · Round 9: faces steeper than ~70 deg (the ranges, gorge walls, cuttings) are bare rock: red sandstone toward
    the deserts, grey limestone elsewhere (share from the room atlas), and the ground tint is the region's
    (rooms.js), not one constant: cool green in Yunnan and Nanjing, gold toward Gansu and Egypt.
  KTX2 rows are stored top-down, so a Blender image coordinate v reads at 1 - v. */
import * as T from 'three';
import { withAir } from './sky.js';
import { NOISE } from './glsl.js';
import { roomAtlas } from './rooms.js';
import { AIRU } from './sky.js';

const TER = new URL('./terrain/', import.meta.url);
let shared = null;
export async function loadTerrain(ktx) {
  if (shared) return shared;
  const load = (f) => ktx.loadAsync(new URL(f, TER).href);
  const [biome, variation, road, col, nor, orm] = await Promise.all(['biome.ktx2', 'variation.ktx2', 'road.ktx2', 'surface_color.ktx2', 'surface_normal.ktx2', 'surface_orm.ktx2'].map(load));
  for (const t of [biome, variation, road]) { t.wrapS = t.wrapT = T.ClampToEdgeWrapping; t.colorSpace = T.NoColorSpace; }
  for (const t of [col, nor, orm]) { t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; }
  col.colorSpace = T.SRGBColorSpace; nor.colorSpace = orm.colorSpace = T.NoColorSpace;
  // round 9: the region (ground tint, red-rock share) is a tile of the room atlas the air already binds (rooms.js)
  AIRU.tRoom.value ??= await roomAtlas();
  for (const t of [biome, variation, road, col, nor, orm]) t.userData.shared = true;
  shared = { biome, variation, road, col, nor, orm };
  return shared;
}

const WORLDPOS = (sh) => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying vec3 vTN;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying vec3 vTN;');
};

export const SPLAT_GLSL = /* glsl */`
  uniform sampler2D tBiome, tVar, tRoad; uniform highp sampler2DArray tCol, tNor, tOrm;
  float sw[8]; vec3 sN; float sR;
  float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(th(i), th(i + vec2(1, 0)), f.x), mix(th(i + vec2(0, 1)), th(i + vec2(1, 1)), f.x), f.y); }
  float tfbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += tn(p) * a; p *= 2.0; a *= 0.6; } return s / 0.92; }
  vec3 splat(vec3 w, vec3 wn){
    vec2 b = vec2(w.x, -w.z);                                    // Blender world x, y
    vec2 mu = vec2(b.x / 3200.0 + 0.5, 1.0 - (b.y / 2400.0 + 0.5));
    vec4 bio = texture(tBiome, mu), va = texture(tVar, mu); float rd = texture(tRoad, mu).r;
    float nr = 1.0 - rd, nv = 1.0 - va.b;
    sw[0] = bio.r * (1.0 - va.r) * nv * nr; sw[1] = bio.r * va.r * nv * nr; sw[2] = bio.g * nv * nr;
    sw[3] = bio.b * va.g * nv * nr;       sw[4] = bio.b * (1.0 - va.g) * nv * nr; sw[5] = bio.a * nv * nr;
    sw[6] = va.b * nr;                    sw[7] = rd;
    // round 9: the region (tint, red-rock share) and bare rock on cliffs: the ranges between the stations
    // and their gorge walls are red sandstone toward the deserts, grey limestone elsewhere
    vec4 reg = roomAtlas(b, 2.0);
    // snow: the stage-1 world mask has it on every old rock ridge; only Yunnan's room keeps it (no snowcaps
    // behind Shanghai). roomAtlas tile 0 .b = how far outside ST03's room (x 2040 m)
    sw[5] *= 1.0 - smoothstep(40.0, 160.0, roomAtlas(b, 0.0).b * 2040.0);
    float cliff = smoothstep(0.2, 0.38, 1.0 - abs(wn.y)) * nr;
    for (int i = 0; i < 8; i++) sw[i] *= 1.0 - cliff;
    sw[3] += cliff * reg.a; sw[4] += cliff * (1.0 - reg.a);
    vec2 uv = vec2(b.x, 1.0 - b.y);
    // triplanar on steep ground: the side projection along the dominant horizontal axis
    float top = smoothstep(0.5, 0.82, abs(wn.y));
    vec2 uvs = abs(wn.x) > abs(wn.z) ? vec2(b.y, -w.y) : vec2(b.x, -w.y);
    vec3 c = vec3(0.0), n = vec3(0.0); float r = 0.0;
    for (int i = 0; i < 8; i++) {
      if (sw[i] < 0.004) continue;
      vec3 o = texture(tOrm, vec3(uv, float(i))).rgb, cc = texture(tCol, vec3(uv, float(i))).rgb, nn = texture(tNor, vec3(uv, float(i))).rgb;
      if (top < 0.999) { cc = mix(texture(tCol, vec3(uvs, float(i))).rgb, cc, top); nn = mix(vec3(0.5, 0.5, 1.0), nn, top); }
      c += sw[i] * cc * (0.78 + 0.22 * o.r);
      n += sw[i] * nn;
      r += sw[i] * o.g;
    }
    float tint = mix(0.45, 1.3, clamp((tfbm(b * 0.02) - 0.35) / 0.3, 0.0, 1.0));
    c *= (0.83 + 0.31 * va.a) * tint * mix(reg.rgb * 2.0, vec3(1.0, 0.86, 0.74), cliff * 0.6);
    c *= 1.0 - 0.4 * cliff * (1.0 - reg.a);       // grey cliffs are weathered rock, not the pale limestone scan (it read as snow at blue hour)
    sN = vec3(0.86 * (n.x - 0.5), 0.0, -0.86 * (n.y - 0.5));      // Blender adds it to the world normal (x, y)
    sR = r;
    return c;
  }`;

/* Blender's Wave texture (Cycles svm_wave: bands along x, sine profile, fBm distortion), the ripple
   bump on ST02's sand (tools/build_st02_r7.py: wind azimuth, 1.08 m wavelength). */
const RIPPLE = { scale: 0.29, distortion: 2.2, detail: 3, detailScale: 1.2, strength: 0.07, distance: 0.08, windDeg: Math.atan2(-0.579, 0.741) * 180 / Math.PI };
const RIPPLE_GLSL = /* glsl */`
  float ripple(vec3 w, out float phase){
    vec3 b = vec3(w.x, -w.z, w.y);
    float a = ${(-RIPPLE.windDeg * Math.PI / 180).toFixed(6)}, c = cos(a), s = sin(a);
    vec3 p = vec3(c * b.x - s * b.y, s * b.x + c * b.y, b.z) * ${RIPPLE.scale.toFixed(4)};
    p = (p + 0.000001) * 0.999999;
    phase = p.x * 20.0 + ${RIPPLE.distortion.toFixed(3)} * (bNoise3(p, ${RIPPLE.detailScale.toFixed(3)}, ${RIPPLE.detail}, 0.5) * 2.0 - 1.0);
    return 0.5 + 0.5 * sin(phase - 1.5707963);
  }`;

/** The ground material. opts.overlay = {map, rect:[x0, y0, w, h] (Blender world m), fade} (ST01 meadow image);
    opts.sand = {col, nor, centre:[x, y], r0, r1} (ST02 sand within r0, splat beyond r1). */
export function groundMaterial(tex, opts = {}) {
  const m = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.name = opts.name || 'Terrain · eight scanned surfaces';
  const key = 'ground' + (opts.overlay ? '-ov' : '') + (opts.sand ? '-sand' : '');
  m.customProgramCacheKey = () => key;
  const U = { tBiome: { value: tex.biome }, tVar: { value: tex.variation }, tRoad: { value: tex.road }, tCol: { value: tex.col }, tNor: { value: tex.nor }, tOrm: { value: tex.orm } };
  if (opts.overlay) Object.assign(U, { tOver: { value: opts.overlay.map }, overRect: { value: new T.Vector4(...opts.overlay.rect) }, overFade: { value: opts.overlay.fade ?? 60 } });
  if (opts.sand) Object.assign(U, { tSand: { value: opts.sand.col }, tSandN: { value: opts.sand.nor }, sandC: { value: new T.Vector2(...opts.sand.centre) }, sandR: { value: new T.Vector2(opts.sand.r0, opts.sand.r1) } });
  return withAir(m, (sh) => {
    Object.assign(sh.uniforms, U);
    WORLDPOS(sh);
    let pars = SPLAT_GLSL, colour = 'vec3 gc = splat(vTW, vTN);', post = '';
    if (opts.overlay) {
      pars += '\nuniform sampler2D tOver; uniform vec4 overRect; uniform float overFade;';
      colour += `
        { vec2 b = vec2(vTW.x, -vTW.z), q = (b - overRect.xy) / overRect.zw;
          vec2 e = min(b - overRect.xy, overRect.xy + overRect.zw - b);
          float wo = smoothstep(0.0, overFade, min(e.x, e.y));
          // the meadow image is 0.23 m/px but flat: borrow the grass scan's light/dark and relief
          vec3 gs = texture(tCol, vec3(vec2(b.x, 1.0 - b.y), 0.0)).rgb; float det = clamp(dot(gs, vec3(0.333)) / 0.22, 0.6, 1.5);
          gc = mix(gc, texture(tOver, vec2(q.x, 1.0 - q.y)).rgb * mix(1.0, det, 0.5), wo); sN *= 1.0 - 0.5 * wo; sR = mix(sR, 0.9, wo); }`;
    }
    if (opts.sand) {
      pars += '\nuniform sampler2D tSand, tSandN; uniform vec2 sandC, sandR; float wSand;\n' + NOISE + RIPPLE_GLSL;
      colour += `
        { vec2 b = vec2(vTW.x, -vTW.z); wSand = 1.0 - smoothstep(sandR.x, sandR.y, distance(b, sandC) + (tfbm(b * 0.01) - 0.5) * 120.0);
          vec2 suv = vec2(vTW.x, 1.0 + vTW.z) * 0.067;
          float sl = dot(texture(tSand, suv).rgb, vec3(0.2126, 0.7152, 0.0722));
          gc = mix(gc, vec3(0.48, 0.341, 0.203) * mix(0.82, 1.18, clamp((sl - 0.25) / 0.5, 0.0, 1.0)), wSand);
          sN *= 1.0 - wSand; sR = mix(sR, 0.9, wSand); }`;
      post = `
        if (wSand > 0.01) {
          vec2 suv = vec2(vTW.x, 1.0 + vTW.z) * 0.067;
          vec3 tn = texture(tSandN, suv).rgb * 2.0 - 1.0; vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix) + 0.25 * wSand * vec3(tn.x, 0.0, tn.y));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          // ripples: bump from the screen-space gradient of the wave height; gone where the period aliases
          float ph; float rh = ripple(vTW, ph) * ${(RIPPLE.distance * 10).toFixed(3)};
          float alias = 1.0 - smoothstep(0.8, 2.0, fwidth(ph));
          vec2 dh = vec2(dFdx(rh), dFdy(rh)) * ${RIPPLE.strength.toFixed(3)} * wSand * alias;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1); normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
        }`;
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n' + pars)
      .replace('#include <map_fragment>', colour + '\ndiffuseColor.rgb = gc;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(sR, 0.72, 1.0);   // bare ground never reads wet: no sheen toward a low sun')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix) + sN); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }` + post);
  });
}
export const splatMaterial = (tex) => groundMaterial(tex);

/** a station's own ground, blended into the world splat outside the area it was made for */
export async function stationGround(ktx, tex, station, base, meta, origin) {
  if (station === 'ST02') {
    const g = await (await fetch(new URL('ground/ground.json', base))).json();
    const load = (k) => ktx.loadAsync(new URL('ground/' + g.maps[k].file, base).href);
    const [col, nor] = await Promise.all([load('Image Texture'), load('Image Texture.001')]);
    for (const t of [col, nor]) { t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; t.userData.shared = true; }
    col.colorSpace = T.SRGBColorSpace; nor.colorSpace = T.NoColorSpace;
    return groundMaterial(tex, { name: '鸣沙山 · 米色风成沙', sand: { col, nor, centre: [origin[0] - 30, origin[1] + 150], r0: 420, r1: 650 } });
  }
  if (meta.terrain_color) {
    const map = await new T.TextureLoader().loadAsync(new URL(meta.terrain_color.file, base).href);
    map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8; map.userData.shared = true;
    const L = meta.terrain_color;
    return groundMaterial(tex, { name: 'Färlev · 牧草和碎石路', overlay: { map, rect: [origin[0] + L.xy_min[0], origin[1] + L.xy_min[1], L.xy_size[0], L.xy_size[1]], fade: 60 } });
  }
  return null;
}
