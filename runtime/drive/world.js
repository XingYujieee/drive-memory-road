/* The seven stations, streamed by distance (LOD0 < 270 m, LOD1 < 660 m, LOD2 < 1650 m from the
   station origin), with the production materials:
   · terrain from the exported height tiles, shaded like Blender (terrain.js)
   · glTF materials as authored, lit by the sun clock: emission scaled per phase with the lists in
     shared/solar_clock.py (env/phases.json emission_by_phase), shadows from the cascaded sun
   · 'distribution' scatters (grass, stone, weed, litter) and the render-only carpets
     (export/STxx/scatter: ST01 short grass, ST02/ST06 reeds), thinned with distance per 16 m cell
   · water: see water.js */
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { decodePNG, fetchOK, json, b2t } from './util.js';
import { loadTerrain, splatMaterial, stationGround } from './terrain.js';
import { Land, roadMaterial, roadGeometry } from './land.js';

const ROOT = new URL('../../', import.meta.url);
const EMISSION_KEYS = ['dusk_emission', 'Recessed window', '/ office /', 'Pearl ring', 'Headlamp enamel'];

function tileGeometry(t, samples, step, hole, adj) {
  const [a, b, c, d] = t.valid_samples, xy = t.xy_local, [z0, z1] = t.z_range_m, n = t.samples, unit = t.size_m / (n - 1);
  const axis = (lo, hi) => { const z = []; for (let i = lo; i < hi; i += step) z.push(i); return [...z, hi]; };
  const xs = axis(a, c), ys = axis(b, d), pos = [], idx = [];
  for (const y of ys) for (const x of xs) { const lx = xy[0] + x * unit, ly = xy[1] + y * unit; pos.push(lx, adj(y * n + x, lx, ly), -ly); }
  for (let y = 0; y < ys.length - 1; y++) for (let x = 0; x < xs.length - 1; x++) {
    const cx = xy[0] + (xs[x] + xs[x + 1]) * unit / 2, cy = xy[1] + (ys[y] + ys[y + 1]) * unit / 2;
    if (hole && cx > hole.xy_local[0] && cx < hole.xy_local[0] + (hole.shape_xy[0] - 1) * hole.step_m && cy > hole.xy_local[1] && cy < hole.xy_local[1] + (hole.shape_xy[1] - 1) * hole.step_m) continue;
    const k = y * xs.length + x, q = k + xs.length; idx.push(k, k + 1, q + 1, k, q + 1, q);
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  // round 15: the drawn grid (station-local Blender x, y of its rows and columns, heights), for the physics ground (drawnHeight)
  const hz = new Float32Array(xs.length * ys.length); for (let k = 0; k < hz.length; k++) hz[k] = pos[k * 3 + 1];
  g.userData.grid = { gx: xs.map((x) => xy[0] + x * unit), gy: ys.map((y) => xy[1] + y * unit), hz };
  return g;
}
/** index of the cell of sorted coordinates c that contains v (clamped) */
function cellOf(c, v) { let lo = 0, hi = c.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= v) lo = m; else hi = m - 1; } return lo; }
/** height on a drawn grid at local (x, y), or null outside it; triangles as tileGeometry splits each cell (k, k+1, q+1 / k, q+1, q) */
function gridHeight(G, x, y) {
  const { gx, gy, hz } = G; if (x < gx[0] || x > gx[gx.length - 1] || y < gy[0] || y > gy[gy.length - 1]) return null;
  const i = cellOf(gx, x), j = cellOf(gy, y), u = (x - gx[i]) / (gx[i + 1] - gx[i]), v = (y - gy[j]) / (gy[j + 1] - gy[j]), n = gx.length;
  const a = hz[j * n + i], b = hz[j * n + i + 1], c = hz[(j + 1) * n + i], d = hz[(j + 1) * n + i + 1];
  return u >= v ? a + (b - a) * u + (d - b) * v : a + (c - a) * v + (d - c) * u;
}
/* Round 12 · ST03's mountain backdrop seen from the roads (the ST01 → ST03 pass reveals it). It was built for the
   station's 100 mm hero camera (azimuth -5 +-7 deg from its observer): the ridge's northern half, which the pass road
   faces, has its summer rock colour, and the skirt that closes the ground under the ridge is one flat blue-grey.
   · the ridge: snow above ~520 m on slopes that hold it, only beyond 10 deg north of the hero's view (the hero frame
     is unchanged)
   · the skirt (a ridge 2.5-5 km out, in front of the main one): dark rock and conifer forest on its flanks
   · driving, about half the air in front of the ridge is cleared (BDU): at 5-12 km the dusk haze of the pass road
     turned snow and rock the same grey; the hero cameras keep the air as it was */
/** how much of the air in front of the backdrop ridge is cleared while driving (main.js sets 0 for the hero cameras) */
export const BDU = { bdClear: { value: 0.55 }, alpen: { value: 0 }, mist: { value: 0 } };
/** round 14: how lit the city is (look.js lights: blue hour and night 1, dusk partly): procedural lit floors, lamps */
export const LIGHTS = { value: 0 };
/* Round 14 (target H03): alpenglow on the upper snow (pink-gold, per phase: look.js alpen), finer rock gullies so the
   low-poly peaks are not broken into blotches, mist lying in the valleys between the ridges (look.js mist), and the
   conifer forest on the near hill for the hero camera too */
function backdropLook(m, name, bd, origin) {
  const ridge = name === 'ST03 · 中距山脊本色', skirt = name === '中脊接缝 · 岩底', peaks = name === 'ST03 · 远峰积雪与岩体'; if (!ridge && !skirt && !peaks) return;
  const obs = [origin[0] + bd.observer_local[0], origin[1] + bd.observer_local[1]], own = m.onBeforeCompile;
  m.customProgramCacheKey = () => 'backdrop12' + (ridge ? 'r' : skirt ? 's' : 'p');
  m.onBeforeCompile = function (sh, r) {
    own?.call(this, sh, r);
    { sh.uniforms.bdClear = BDU.bdClear; sh.uniforms.alpen = BDU.alpen; sh.uniforms.mist = BDU.mist; const k = skirt ? '0.7 * bdClear' : 'bdClear';           // (the skirt, nearer, keeps more of its air)
      const mistLo = skirt ? '60.0' : ridge ? '300.0' : '900.0', mistHi = skirt ? '420.0' : ridge ? '1000.0' : '2600.0';
      sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', T.ShaderChunk.fog_fragment.replace('airSegmentV(aC, aP, sv, aT, aL);', `airSegmentV(aC, aP, sv, aT, aL); aT = mix(aT, vec3(1.0), ${k}); aL *= 1.0 - ${k};`)
          + `\n{ float mz = (1.0 - smoothstep(${mistLo}, ${mistHi}, vBdW.y + (bdf(vec2(vBdW.x, vBdW.z) / 700.0) - 0.5) * ${skirt ? '160.0' : '420.0'})) * mist;      // valley mist
             mz *= 0.55 + 0.45 * bdf(vec2(vBdW.x * 0.5, vBdW.z) / 300.0 + 2.0);
             gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(dot(fAmb, vec3(0.2126, 0.7152, 0.0722))) * fAmbK * vec3(0.82, 0.95, 1.25) * 4.5, clamp(mz, 0.0, 0.85)); }`)
        .replace('#include <common>', '#include <common>\nuniform float bdClear, alpen, mist;'); }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBdW; varying vec3 vBdN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vBdW = (modelMatrix * vec4(transformed, 1.0)).xyz; vBdN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vBdW; varying vec3 vBdN;
      float bdh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float bdn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(bdh(i), bdh(i + vec2(1, 0)), f.x), mix(bdh(i + vec2(0, 1)), bdh(i + vec2(1, 1)), f.x), f.y); }
      float bdf(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += bdn(p) * a; p *= 2.07; a *= 0.5; } return s / 0.97; }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float hs = ${peaks ? 'smoothstep(4800.0, 9000.0, vBdW.y + (bdf(vec2(vBdW.z, vBdW.x) / 900.0) - 0.5) * 1200.0)' : ridge ? '0.0' : '0.0'};
          float face = clamp(dot(vBdN, normalize(vec3(-0.75, 0.75, 0.15))) * 0.8 + 0.35, 0.0, 1.0);
          float snowy = smoothstep(0.45, 0.7, dot(diffuseColor.rgb, vec3(0.333)));
          totalEmissiveRadiance += vec3(1.0, 0.4, 0.24) * alpen * hs * hs * face * mix(0.35, 1.0, snowy) * 8.0; }`)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (peaks ? `{
        vec2 b = vec2(vBdW.x, -vBdW.z);           // rock ribs and gullies down the faces, finer than the mesh
        vec2 rq = vec2(b.y / 230.0 + (bdf(vec2(b.y, vBdW.y) / 1400.0) - 0.5) * 3.0, vBdW.y / 700.0);
        float g = abs(bdf(rq + 3.0) - 0.5) * 2.0, rib = smoothstep(0.7, 0.9, 1.0 - g) * smoothstep(0.15, 0.6, 1.0 - vBdN.y) * smoothstep(0.35, 0.65, bdf(rq * 0.6 + 9.0));
        diffuseColor.rgb = mix(diffuseColor.rgb * 1.1, vec3(0.17, 0.18, 0.2), rib * 0.6 * smoothstep(1500.0, 3500.0, vBdW.y));
      }` : ridge ? `{
        vec2 b = vec2(vBdW.x, -vBdW.z); float az = atan(b.y - ${obs[1].toFixed(1)}, b.x - ${obs[0].toFixed(1)});
        float north = smoothstep(0.14, 0.28, az);
        float line = 520.0 + (bdf(b / 900.0) - 0.5) * 240.0 + (bdf(b / 160.0) - 0.5) * 70.0;
        float snow = smoothstep(line - 40.0, line + 60.0, vBdW.y) * smoothstep(0.16, 0.46, vBdN.y) * north;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.92) * (0.9 + 0.2 * bdn(b / 40.0)), snow);
      }` : `{
        vec2 b = vec2(vBdW.x, -vBdW.z); float h = clamp((vBdW.y - 60.0) / 500.0, 0.0, 1.0);
        float rk = bdf(vec2(b.x + b.y, vBdW.y * 2.5) / 120.0);
        float wood = smoothstep(0.35, 0.6, bdf(b / 260.0 + 4.0)) * (1.0 - smoothstep(0.55, 0.9, h));           // conifer forest on the lower flanks
        vec3 fl = mix(mix(vec3(0.07, 0.08, 0.065), vec3(0.14, 0.14, 0.12), h) * (0.7 + 0.6 * rk), vec3(0.025, 0.045, 0.03) * (0.8 + 0.4 * rk), wood);
        diffuseColor.rgb = mix(diffuseColor.rgb, fl, step(0.001, bdClear) * 0.0 + 1.0);                       // round 14: the hero camera too (target H03: spruce on the near hill)
      }`));
  };
  m.needsUpdate = true;
}
function colourUV(g, layer) {
  const p = g.getAttribute('position'), uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[2 * i] = (p.getX(i) - layer.xy_min[0]) / layer.xy_size[0]; uv[2 * i + 1] = (-p.getZ(i) - layer.xy_min[1]) / layer.xy_size[1]; }
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
}
function dispose(group) {
  const geo = new Set(), mats = new Set(), tex = new Set();
  group.traverse((o) => { if (!o.isMesh || o.userData.shared) return; geo.add(o.geometry); for (const m of [].concat(o.material)) { if (m.userData.shared) continue; mats.add(m); for (const v of Object.values(m)) if (v?.isTexture && !v.userData?.shared) tex.add(v); } });
  for (const t of tex) t.dispose(); for (const m of mats) m.dispose(); for (const g of geo) g.dispose();
  group.removeFromParent();
}

/* Procedural foliage (env/materials.json from tools/export_drive_materials.py): Blender colours each
   grass clump / reed with a Color Ramp on Object Info > Random, darkens toward the root (UV y →
   0.45..1), gives some reeds straw tips, and mixes in a Translucent BSDF. Here: random from a hash
   of the instance position (stable while cells refill), blade height from the prototype's own
   height, translucency as back-lit diffuse. */
function bladeHeight(g) {
  g.computeBoundingBox(); const p = g.getAttribute('position'), y0 = g.boundingBox.min.y, dy = Math.max(1e-3, g.boundingBox.max.y - y0);
  const h = new Float32Array(p.count); for (let i = 0; i < p.count; i++) h[i] = (p.getY(i) - y0) / dy;
  g.setAttribute('aH', new T.BufferAttribute(h, 1));
}
function foliage(m, d) {
  const stops = d.ramp, reed = /芦苇/.test(m.name), f = d.translucent ?? 0;
  m.color.set(1, 1, 1); m.map = null; m.side = T.DoubleSide; if (d.roughness != null) m.roughness = d.roughness;
  const own = m.onBeforeCompile;
  m.customProgramCacheKey = () => 'foliage' + m.name;
  m.onBeforeCompile = function (sh, r) {
    own.call(this, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aH; varying float vH; varying float vRnd;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vH = aH;
        #ifdef USE_INSTANCING
          vec3 ip = (modelMatrix * instanceMatrix[3]).xyz;
        #else
          vec3 ip = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        vRnd = fract(sin(dot(floor(ip * 10.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);`);
    const F = (x) => Number(x).toFixed(5);                                // GLSL ES wants float literals
    const ramp = stops.map(([p, r, g, b], i) => i === 0 ? `vec3 c = vec3(${F(r)}, ${F(g)}, ${F(b)});` :
      `c = mix(c, vec3(${F(r)}, ${F(g)}, ${F(b)}), clamp((vRnd - ${F(stops[i - 1][0])}) / ${F(Math.max(1e-4, p - stops[i - 1][0]))}, 0.0, 1.0));`).join('\n');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH; varying float vRnd;')
      .replace('#include <map_fragment>', `{ ${ramp}
          ${reed ? 'c = mix(c, vec3(0.78, 0.7, 0.55), step(0.82, vH) * step(0.4, fract(vRnd * 7.31)));' : ''}
          diffuseColor.rgb = c * mix(0.45, 1.0, vH); }`)
      .replace('#include <lights_physical_pars_fragment>', T.ShaderChunk.lights_physical_pars_fragment.replace(
        'vec3 irradiance = dotNL * directLight.color;',
        `float dNLt = dot( geometryNormal, directLight.direction );
         vec3 irradiance = ( ${(1 - f).toFixed(3)} * saturate( dNLt ) + ${f.toFixed(3)} * saturate( -dNLt ) ) * directLight.color;`));
  };
  m.needsUpdate = true;
}

/* Round 14 · per-material adjustments toward the concept targets (审计/效果图/目标), applied as the stations load:
   gold     [r, g, b, k]  leaves pushed toward a luminous autumn gold (H04's ginkgo)
   lift     brightness multiplier
   leaves   scattered fallen ginkgo leaves over a surface (density 0..1, world-space cells)
   mottle   plane-tree bark: cream, olive and grey patches where the outer bark has flaked (H05)
   weather  vertical rain streaks, darker damp foot and moss (H05's city wall, H01's barn)
   trans    light through the leaves (diffuse only), for back-lit canopies
   air      share of the haze in front of it removed (H04's corner tower card, 3 km off)
   cut      alpha-test threshold (lower: a fuller canopy) */
const TWEAKS = {
  'ST04|PBR / leaf_ginkgo / near / Cards': { gold: [1.0, 0.66, 0.1, 0.9], lift: 1.45, trans: 0.55 }, 'BJ04 · 秋銀杏': { gold: [1.0, 0.66, 0.1, 0.85], lift: 1.35, trans: 0.5 },
  'BJ04 · 地面扇叶0': { gold: [1.0, 0.62, 0.1, 0.8], lift: 1.4 }, 'BJ04 · 地面扇叶1': { gold: [1.0, 0.6, 0.1, 0.8], lift: 1.4 }, 'BJ04 · 地面扇叶2': { gold: [0.95, 0.55, 0.1, 0.8], lift: 1.3 },
  'BJ04 · 树池风积落叶': { gold: [1.0, 0.62, 0.12, 0.6], lift: 1.2, leaves: 0.7 },
  'BJ04 · 林下落葉土': { gold: [0.9, 0.58, 0.14, 0.5], lift: 1.15, leaves: 0.85 },
  'BJ04 · 細粒路面': { leaves: 0.3 }, 'BJ04 · 行道灰石': { leaves: 0.4 },
  'BJ04 · 角樓攝影遠景': { air: 0.6, lift: 1.25 },
  'VEG · 悬铃木斑驳树皮': { mottle: 1 },
  'VEG · 悬铃木叶团': { trans: 0.45, cut: 0.32, lift: 1.1 },
  'NJ05 · 中华门城砖': { weather: 1 }, 'NJ05 · 压顶旧石': { weather: 0.8 },
  'GZ06 · 金字塔叠石': { stone: [0.62, 0.48, 0.32] },
  'GZ06 · 土坯抹泥': { adobe: 1 }, 'GZ06 · 石灰刷白': { adobe: 0.001 },
  'PBR / barn / near / Meter.001 / ao_00': { weather: 0.7 },
  'SH07 · 楼群立面 grey 0': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 grey 1': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 grey 2': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 blue 0': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 blue 1': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 blue 2': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 green 0': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 green 1': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 green 2': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 stone 0': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 stone 1': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 楼群立面 stone 2': { floors: [3.8, 2.4, 0, 1.5] },
  'SH07 · 上海中心双层玻璃': { floors: [4.4, 3.0, 21, 0.6] }, 'SH07 · 环球金融中心深色玻璃': { floors: [4.2, 3.0, 22, 0.55] }, 'SH07 · 金茂银灰金属竖肋': { floors: [4.0, 2.6, 23, 0.55] },
  'LAMP|PBR / plasterPale / near / Meter': { glow: [1.0, 0.58, 0.26, 0.55], lift: 0.5 },
};
function tweak(m, o) {
  const own = m.onBeforeCompile;
  if (o.cut !== undefined && m.alphaTest > 0) m.alphaTest = o.cut;
  m.customProgramCacheKey = () => 'tweak14' + JSON.stringify(o);
  m.onBeforeCompile = function (sh, r) {
    own.call(this, sh, r);
    sh.uniforms.lightsK = LIGHTS;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTwW; varying vec3 vTwN;').replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
      { vec4 tw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          tw = instanceMatrix * tw;
        #endif
        vTwW = (modelMatrix * tw).xyz; vTwN = normalize(mat3(modelMatrix) * objectNormal); }`);
    const F = (x) => Number(x).toFixed(4);
    let col = '';
    if (o.gold) col += `{ float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)); diffuseColor.rgb = mix(diffuseColor.rgb, l * vec3(${o.gold.slice(0, 3).map(F)}) / dot(vec3(${o.gold.slice(0, 3).map(F)}), vec3(0.2126, 0.7152, 0.0722)), ${F(o.gold[3])}); }\n`;
    if (o.mottle) col += `{ vec2 q = vec2(vTwW.x + vTwW.z, vTwW.y * 0.7) * 1.6; float a = twN(q), b2 = twN(q * 2.3 + 5.0);
        vec3 bark = diffuseColor.rgb;
        bark = mix(bark, vec3(0.42, 0.40, 0.31), smoothstep(0.6, 0.66, a) * 0.6);             // cream inner bark
        bark = mix(bark, vec3(0.20, 0.22, 0.14), smoothstep(0.6, 0.66, b2) * 0.6);            // olive
        bark = mix(bark, bark * 0.7, smoothstep(0.45, 0.5, twN(q * 0.7 + 9.0)) * 0.5);
        diffuseColor.rgb = bark; }\n`;
    if (o.weather) col += `{ float st = smoothstep(0.55, 0.9, twN(vec2((vTwW.x - vTwW.z) * 0.9, vTwW.y * 0.06))) * ${F(o.weather)};      // rain streaks down the face
        float foot = (1.0 - smoothstep(0.0, 2.5, vTwW.y - twFloor(vTwW))) * ${F(o.weather)};
        float moss = smoothstep(0.5, 0.75, twN(vec2(vTwW.x + vTwW.z, vTwW.y) * 0.45 + 3.0)) * (0.35 + 0.65 * foot) * ${F(o.weather)};
        diffuseColor.rgb *= (1.0 - 0.35 * st) * (1.0 - 0.25 * foot);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.11, 0.04), moss * 0.6); }\n`;
    if (o.leaves) col += `{ vec2 q = vec2(vTwW.x, vTwW.z) * 3.2; vec2 i = floor(q), f = fract(q) - 0.5; float h = twH(i);
        vec2 c2 = vec2(twH(i + 3.1), twH(i + 7.7)) - 0.5; float ang = twH(i + 1.3) * 6.2832, ca = cos(ang), sa = sin(ang);
        vec2 d = f - c2 * 0.6; d = vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y);
        float leaf = (1.0 - smoothstep(0.13, 0.17, length(d * vec2(1.0, 1.6)))) * step(1.0 - ${F(o.leaves)}, h);
        float cl = smoothstep(0.35, 0.7, twN(vec2(vTwW.x, vTwW.z) * 0.15)) * 0.6 + 0.4;          // drifts: more in some places
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.40, 0.05) * (0.75 + 0.5 * twH(i + 5.5)), leaf * cl * (1.0 - smoothstep(25.0, 70.0, distance(vTwW, cameraPosition)))); }\n`;
    // round 15: things the car can drive up to hold at 5 m. adobe: the west-bank village (boxes): lime plaster, patched and
    // flaking to mud brick, small recessed windows per floor, rain streaks; ashlar: the Bund blocks' sides and backs (they were
    // black boxes with flat window quads at blue hour): rusticated joints, a cornice per floor, and (emission) the warm wash of
    // floodlights from below and lit windows in clusters
    if (o.adobe) col += `{ vec3 n = normalize(vTwN); float side = 1.0 - smoothstep(0.45, 0.75, abs(n.y)), u = abs(n.x) > abs(n.z) ? vTwW.z : vTwW.x, y = vTwW.y;
        float big = twN(vec2(u, y) * 0.6), fine = twN(vec2(u, y) * 4.0), flake = smoothstep(0.7, 0.76, twN(vec2(u, y) * 1.7 + 4.0) * 0.7 + twN(vec2(u, y) * 0.35) * 0.3) * side;
        vec3 base = mix(diffuseColor.rgb, vec3(0.50, 0.38, 0.26), ${F(o.adobe)} * 0.75);
        vec3 plaster = base * (0.84 + 0.28 * big) * (0.93 + 0.14 * fine);
        float cy = fract(y / 0.22), cx = fract(u / 0.42 + 0.5 * step(0.5, fract(y / 0.44))), joint = max(1.0 - smoothstep(0.0, 0.12, min(cy, 1.0 - cy)), 1.0 - smoothstep(0.0, 0.06, min(cx, 1.0 - cx)));
        vec3 brick = vec3(0.33, 0.23, 0.15) * (0.85 + 0.3 * twH(floor(vec2(u / 0.42, y / 0.22)))) * (1.0 - 0.45 * joint);
        vec3 c = mix(plaster, brick, flake);
        float wy = fract((y - 1.1) / 3.3), wu = fract(u / 3.1 + 0.37 * floor((y - 1.1) / 3.3)), wn = step(0.3, twH(vec2(floor(u / 3.1), floor((y - 1.1) / 3.3)) + 3.0));
        float win = step(0.28, wy) * step(wy, 0.62) * step(0.38, wu) * step(wu, 0.62) * wn * side;
        float frame = (step(0.25, wy) * step(wy, 0.65) * step(0.35, wu) * step(wu, 0.65) * wn * side) * (1.0 - win);
        c = mix(c, c * 1.18 + 0.03, frame); c = mix(c, vec3(0.035, 0.03, 0.025), win);
        c *= 1.0 - 0.22 * smoothstep(0.55, 0.9, twN(vec2(u * 1.3, y * 0.08))) * side;                       // rain streaks
        if (n.y > 0.6) c = diffuseColor.rgb * vec3(0.95, 0.88, 0.75) * (0.75 + 0.4 * twN(vec2(vTwW.x, vTwW.z) * 0.8));   // mud and straw roofs
        diffuseColor.rgb = c; }\n`;
    if (o.ashlar) col += `{ vec3 n = normalize(vTwN); float side = 1.0 - smoothstep(0.45, 0.75, abs(n.y)), u = abs(n.x) > abs(n.z) ? vTwW.z : vTwW.x, y = vTwW.y - ${F(o.ashlar)};
        float ry = fract(y / 0.62), rx = fract(u / 1.24 + 0.5 * step(0.5, fract(y / 1.24))), aa = 1.0 - smoothstep(0.08, 0.3, fwidth(y / 0.62));
        float joint = max(1.0 - smoothstep(0.0, 0.05, min(ry, 1.0 - ry)), 1.0 - smoothstep(0.0, 0.03, min(rx, 1.0 - rx))) * aa * side;
        float cor = smoothstep(0.0, 0.04, fract(y / 4.2)) * (1.0 - smoothstep(0.1, 0.16, fract(y / 4.2))) * side;   // a cornice band per floor
        diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.16, 0.15, 0.13)) * (1.0 - 0.35 * joint) * (1.0 + 0.35 * cor) * (0.9 + 0.2 * twN(vec2(u, y) * 0.35)); }\n`;
    if (o.stone) col += `{ vec2 q = vec2(vTwW.x + vTwW.z * 0.7, vTwW.y + vTwW.z * 0.3); float n1 = twN(q * 0.9), n2 = twN(q * 4.3 + 2.0), pit = smoothstep(0.68, 0.8, twN(q * 2.1 + 7.0));
        diffuseColor.rgb = vec3(${o.stone.map(F)}) * (0.78 + 0.32 * n1) * (0.9 + 0.2 * n2) * (1.0 - 0.3 * pit); }\n`;   // fallen sandstone blocks (they came white)
    if (o.lift) col += `diffuseColor.rgb *= ${F(o.lift)};\n`;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vTwW; varying vec3 vTwN; uniform float lightsK;
      float twH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float twN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(twH(i), twH(i + vec2(1, 0)), f.x), mix(twH(i + vec2(0, 1)), twH(i + vec2(1, 1)), f.x), f.y); }
      float twFloor(vec3 w){ return ${o.weather ? 'floor(w.y / 40.0) * 0.0 + 0.0' : '0.0'}; }`)
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + col);
    let em = '';
    if (o.ashlar) em += `if (lightsK > 0.0) { vec3 n = normalize(vTwN); float side = 1.0 - smoothstep(0.45, 0.75, abs(n.y)), u = abs(n.x) > abs(n.z) ? vTwW.z : vTwW.x, y = vTwW.y - ${F(o.ashlar)};
        float cone = exp(-max(y, 0.0) / 7.0) * (0.55 + 0.45 * smoothstep(0.2, 0.0, abs(fract(u / 4.6) - 0.5) - 0.18));   // floodlights from below, a pool per bay
        totalEmissiveRadiance += vec3(1.0, 0.68, 0.38) * diffuseColor.rgb * cone * side * lightsK * 2.2; }\n`;
    if (o.floors) em += `if (lightsK > 0.0) {                       // lit floors in clusters, window by window (they average out where a window is under ~2 px)
        vec3 n = normalize(vTwN); float side = 1.0 - smoothstep(0.4, 0.7, abs(n.y));
        float u = abs(n.x) > abs(n.z) ? vTwW.z : vTwW.x, fh = vTwW.y / ${F(o.floors[0])}, fu = u / ${F(o.floors[1])};
        float fl = floor(fh), cu = floor(fu); vec2 f = fract(vec2(fu, fh));
        float win = step(0.16, f.x) * step(f.x, 0.84) * step(0.22, f.y) * step(f.y, 0.86);
        float bld = twH(floor(vec2(vTwW.x, vTwW.z) / 45.0) + ${F(o.floors[2] ?? 0)});
        float lit = step(0.56, twN(vec2(fl * 0.3 + bld * 17.0, cu * 0.07 + bld * 5.0))) * step(0.3, twH(vec2(fl, cu) + bld)) + step(0.95, twH(vec2(cu, fl) * 1.7 + bld));
        float aa = 1.0 - smoothstep(0.18, 0.5, max(fwidth(fu), fwidth(fh)));
        float cov = mix(0.12, win * min(lit, 1.0), aa);
        vec3 wc = mix(vec3(1.0, 0.68, 0.36), vec3(0.8, 0.88, 1.0), step(0.78, twH(vec2(fl, bld * 3.0))));
        totalEmissiveRadiance += wc * cov * side * lightsK * ${F(o.floors[3] ?? 3.0)};
      }\n`;
    if (o.glow) em += `totalEmissiveRadiance += vec3(${o.glow.slice(0, 3).map(F)}) * ${F(o.glow[3])} * lightsK;\n`;
    if (em) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + em);
    if (o.trans) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_pars_fragment>', T.ShaderChunk.lights_physical_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `vec3 irradiance = dotNL * directLight.color;
       reflectedLight.directDiffuse += ${F(o.trans)} * saturate( 0.25 - dot( geometryNormal, directLight.direction ) ) * directLight.color * BRDF_Lambert( material.diffuseColor );`));
    if (o.air) sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', T.ShaderChunk.fog_fragment.replace('airSegmentV(aC, aP, sv, aT, aL);', `airSegmentV(aC, aP, sv, aT, aL); aT = mix(aT, vec3(1.0), ${F(o.air)}); aL *= ${F(1 - o.air)};`));
  };
  m.needsUpdate = true;
}
/** round 14: a material's colour pulled toward grey (sat 0..1) and tinted */
function regrade(m, sat, tint) {
  const own = m.onBeforeCompile;
  m.customProgramCacheKey = () => 'regrade' + sat + tint;
  m.onBeforeCompile = function (sh, r) {
    own.call(this, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, ${sat.toFixed(3)}) * vec3(${tint.map((v) => v.toFixed(3)).join(', ')});`);
  };
  m.needsUpdate = true;
}
function cardLight(m) {
  const own = m.onBeforeCompile;
  m.customProgramCacheKey = () => 'card';
  m.onBeforeCompile = function (sh, r) {
    own.call(this, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      #if NUM_DIR_LIGHTS > 0
        normal = normalize(normalize(directionalLights[0].direction) * 0.7 + (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz * 0.5);
      #endif`);
  };
}
function bakedAO(m) {
  m.aoMapIntensity = 0;
  const own = m.onBeforeCompile;
  m.customProgramCacheKey = () => 'bakedAO';
  m.onBeforeCompile = function (sh, r) {
    own.call(this, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n#ifdef USE_AOMAP\n diffuseColor.rgb *= texture2D( aoMap, vAoMapUv ).r;\n#endif');
  };
}

/* Round 15 · distance LOD for a station's instanced trees (poplars, spruces, ginkgos, plane trees, palms: their trunks with
   branches are 2-5k triangles a tree, the leaves another 2-3k, ~0.5 M a station at LOD0). Beyond NEAR m of the camera a tree
   is drawn with a coarser copy: trunks clustered on a grid (~1/24 of their size), leaf cards every other one. */
const TREE_NEAR = 70;
function coarse(geo, cards) {
  const idx = geo.index ? geo.index.array : Uint32Array.from({ length: geo.attributes.position.count }, (_, i) => i), out = [];
  if (cards) { for (let t = 0; t < idx.length; t += 6) if ((t / 6) % 2 === 0) for (let k = 0; k < 6 && t + k < idx.length; k++) out.push(idx[t + k]);
    const g = geo.clone(); g.setIndex(out); return g; }
  geo.computeBoundingBox(); const sz = geo.boundingBox.getSize(new T.Vector3()), cell = Math.max(sz.x, sz.y, sz.z) / 24, P = geo.attributes.position, rep = new Map(), map = new Int32Array(P.count);
  for (let i = 0; i < P.count; i++) { const k = Math.floor(P.getX(i) / cell) + ',' + Math.floor(P.getY(i) / cell) + ',' + Math.floor(P.getZ(i) / cell); let r = rep.get(k); if (r === undefined) rep.set(k, r = i); map[i] = r; }
  for (let t = 0; t < idx.length; t += 3) { const a = map[idx[t]], b = map[idx[t + 1]], c = map[idx[t + 2]]; if (a !== b && b !== c && a !== c) out.push(a, b, c); }
  const g = geo.clone(); g.setIndex(out); return g;
}
/* Road clearance (round 15; tools/build_colliders.mjs drops the same instances from the collision set): an instanced tree,
   rock or prop with geometry over a road's 5.5 m deck, 0.3–2.5 m above it (the car's height), is not placed. The ST02 oasis
   poplars stood 7 m below the dune road and their crowns filled it. Vertices, not boxes: a crown overhanging above the car
   stays. The road points and midpoints, three world coordinates, bucketed by 16 m. */
const ROAD_HALF = 2.75, ROAD_LO = 0.3, ROAD_HI = 2.5;
function roadCells(routes) {
  const cell = new Map(), add = (x, y, z) => { const k = Math.floor(x / 16) + ',' + Math.floor(z / 16); let l = cell.get(k); if (!l) cell.set(k, l = []); l.push(x, y, z); };
  for (const r of routes) { const P = r.points.map((p) => [p[0], p[2], -p[1]]);
    P.forEach((p, i) => { add(...p); if (i + 1 < P.length) add((p[0] + P[i + 1][0]) / 2, (p[1] + P[i + 1][1]) / 2, (p[2] + P[i + 1][2]) / 2); }); }
  return cell;
}
function clearRoads(group, cells) {
  group.updateMatrixWorld(true);
  const sets = new Map();                     // a node's primitives: InstancedMeshes under one parent with the same instances
  group.traverse((o) => { if (!o.isInstancedMesh || o.userData.lodFar || !o.count) return;
    const k = o.parent.uuid + '|' + o.count + '|' + Array.from(o.instanceMatrix.array.subarray(0, 16), (v) => v.toFixed(3)).join(',');
    let l = sets.get(k); if (!l) sets.set(k, l = []); l.push(o); });
  const near = (B) => { for (let gx = Math.floor((B.min.x - ROAD_HALF) / 16); gx <= Math.floor((B.max.x + ROAD_HALF) / 16); gx++) for (let gz = Math.floor((B.min.z - ROAD_HALF) / 16); gz <= Math.floor((B.max.z + ROAD_HALF) / 16); gz++) if (cells.has(gx + ',' + gz)) return true; return false; };
  const hit = (v) => { for (let gx = Math.floor((v.x - ROAD_HALF) / 16); gx <= Math.floor((v.x + ROAD_HALF) / 16); gx++) for (let gz = Math.floor((v.z - ROAD_HALF) / 16); gz <= Math.floor((v.z + ROAD_HALF) / 16); gz++) {
    const l = cells.get(gx + ',' + gz); if (!l) continue;
    for (let i = 0; i < l.length; i += 3) { const dy = v.y - l[i + 1]; if (dy < ROAD_LO || dy > ROAD_HI) continue; const dx = v.x - l[i], dz = v.z - l[i + 2]; if (dx * dx + dz * dz < ROAD_HALF * ROAD_HALF) return true; } } return false; };
  let dropped = 0;
  for (const sib of sets.values()) {
    const pts = [], LB = new T.Box3(), v = new T.Vector3(), M = new T.Matrix4(), I = new T.Matrix4(), B = new T.Box3();
    for (const o of sib) { const P = o.geometry.attributes.position, st = Math.max(1, Math.ceil(P.count / 600)); for (let i = 0; i < P.count; i += st) { const p = new T.Vector3().fromBufferAttribute(P, i); pts.push(p); LB.expandByPoint(p); } }
    const o0 = sib[0], keep = [];
    for (let i = 0; i < o0.count; i++) { o0.getMatrixAt(i, I); M.multiplyMatrices(o0.matrixWorld, I);
      if (!near(B.copy(LB).applyMatrix4(M)) || !pts.some((p) => hit(v.copy(p).applyMatrix4(M)))) keep.push(i); }
    if (keep.length === o0.count) continue;
    dropped += o0.count - keep.length;
    for (const o of sib) { keep.forEach((j, n) => { o.getMatrixAt(j, I); o.setMatrixAt(n, I); });        // (keep rises: a slot is read before it is written)
      if (o.instanceColor) { const c = new T.Color(); keep.forEach((j, n) => { o.getColorAt(j, c); o.setColorAt(n, c); }); o.instanceColor.needsUpdate = true; }
      o.count = keep.length; o.instanceMatrix.needsUpdate = true; o.boundingSphere = null; o.boundingBox = null; }
  }
  return dropped;
}
function treeLods(group) {
  const out = [];
  group.traverse((o) => {
    if (!o.isInstancedMesh || o.count < 6 || o.userData.lodFar) return;
    const per = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; if (per < 500) return;
    const cards = [].concat(o.material).some((m) => m.alphaTest > 0), far = new T.InstancedMesh(coarse(o.geometry, cards), o.material, o.count);
    far.userData.lodFar = true; far.castShadow = false;                                   // (only the near trees cast: 0.86 M shadow triangles at Giza) far.receiveShadow = o.receiveShadow; far.frustumCulled = false; far.name = o.name + ' far'; far.count = 0;
    const all = new Float32Array(o.instanceMatrix.array), n = o.count, pos = new Float32Array(n * 3), m = new T.Matrix4();
    for (let i = 0; i < n; i++) { m.fromArray(all, i * 16); m.premultiply(o.matrixWorld); pos[i * 3] = m.elements[12]; pos[i * 3 + 1] = m.elements[13]; pos[i * 3 + 2] = m.elements[14]; }
    o.parent.add(far); o.frustumCulled = false; out.push({ near: o, far, all, pos, n, at: null });
  });
  return out;
}
function updateTreeLods(lods, cam) {
  for (const L of lods) {
    if (L.at && L.at.distanceToSquared(cam) < 15 * 15) continue; L.at = cam.clone();
    let a = 0, b = 0; const na = L.near.instanceMatrix.array, fa = L.far.instanceMatrix.array;
    for (let i = 0; i < L.n; i++) { const d = Math.hypot(L.pos[i * 3] - cam.x, L.pos[i * 3 + 2] - cam.z); if (d < TREE_NEAR) na.set(L.all.subarray(i * 16, i * 16 + 16), (a++) * 16); else fa.set(L.all.subarray(i * 16, i * 16 + 16), (b++) * 16); }
    L.near.count = a; L.far.count = b; L.near.instanceMatrix.needsUpdate = true; L.far.instanceMatrix.needsUpdate = true;
  }
}

/* Render-only carpets: one InstancedMesh per prototype, refilled from the cells near the camera. */
class Carpet {
  constructor(meta, protos, bins, group, opts) {
    this.items = []; this.opts = opts;
    for (const [i, p] of meta.prototypes.entries()) {
      const src = protos.getObjectByName(T.PropertyBinding.sanitizeNodeName(p.object));
      const meshes = src ? (src.isMesh ? [src] : src.children.filter((o) => o.isMesh)) : [];
      if (!meshes.length) { console.warn('missing prototype', p.object); continue; }
      // a multi-material prototype is several meshes: they share one instance buffer
      const parts = meshes.map((mesh) => new T.InstancedMesh(mesh.geometry, mesh.material, p.count));
      const im = parts[0]; im.instanceMatrix.setUsage(T.DynamicDrawUsage);
      // tall clumps and reeds throw the long dusk streaks across the track; the short carpet does not cast
      const cast = p.tris >= 60 || /tall|reed/.test(p.mesh);
      for (const q of parts) { q.instanceMatrix = im.instanceMatrix; q.count = 0; q.frustumCulled = false; q.receiveShadow = true; q.castShadow = cast; group.add(q); }
      im.userData.parts = parts;
      const raw = bins[i], u16 = new Uint16Array(raw), u8 = new Uint8Array(raw), i8 = new Int8Array(raw);
      const [lo, hi] = p.bounds, span = hi.map((h, k) => h - lo[k]), [s0, s1] = p.scale;
      this.items.push({ p, im, u16, u8, i8, lo, span, s0, s1, cells: p.cells });
    }
    this.last = null;
  }
  update(camLocal) {                                         // camLocal: camera in station-local Blender metres
    if (this.last && this.last.distanceTo(camLocal) < 3) return;
    this.last = camLocal.clone();
    const { near, far, floor } = this.opts, m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), s = new T.Vector3(), v = new T.Vector3();
    const A = new T.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1), Ai = A.clone().invert(), mb = new T.Matrix4();
    for (const it of this.items) {
      let n = 0; const arr = it.im.instanceMatrix.array;
      for (const [cx, cy, first, count] of it.cells) {
        const dx = (cx + 0.5) * 16 - camLocal.x, dy = (cy + 0.5) * 16 - camLocal.y, d = Math.hypot(dx, dy) - 11;
        if (d > far) continue;
        const k = Math.ceil(count * (this.opts.cap ?? 1) * Math.max(floor, Math.min(1, 1 - (d - near) / (far - near))));
        for (let j = first; j < first + k; j++) {
          const o = j * 6, b = j * 12;
          v.set(it.lo[0] + it.u16[o] / 65535 * it.span[0], it.lo[1] + it.u16[o + 1] / 65535 * it.span[1], it.lo[2] + it.u16[o + 2] / 65535 * it.span[2]);
          e.set(it.i8[b + 9] / 300, it.i8[b + 10] / 300, it.u16[o + 3] / 65535 * Math.PI * 2, 'ZXY');
          const sc = it.s0 + it.u8[b + 8] / 255 * (it.s1 - it.s0);
          mb.compose(v, q.setFromEuler(e), s.set(sc, sc, sc));
          m.multiplyMatrices(A, mb).multiply(Ai);
          m.toArray(arr, n * 16); n++;
        }
      }
      for (const q of it.im.userData.parts) q.count = n;
      it.im.instanceMatrix.needsUpdate = true; it.im.instanceMatrix.clearUpdateRanges();
    }
  }
}

export class World {
  constructor(scene, renderer, { csm, mobile, onMaterial, cuts = {} }) {
    this.renderer = renderer;
    this.scene = scene; this.csm = csm; this.mobile = mobile; this.onMaterial = onMaterial; this.cuts = cuts; this.cut = {};
    this.entries = []; this.errors = []; this.emissive = new Set(); this.water = new Set(); this.routeGeometries = [];
    this.ktx = new KTX2Loader().setTranscoderPath(new URL('../vendor/three/examples/jsm/libs/basis/', import.meta.url).href).detectSupport(renderer);
    MeshoptDecoder.useWorkers(2);                                 // decode station geometry off the main thread
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx).setMeshoptDecoder(MeshoptDecoder);
    this.phase = 2; this.emissionLists = null;
  }
  async init(emissionLists) {
    this.emissionLists = emissionLists;
    this.procedural = await json(new URL('./materials.json', import.meta.url));
    this.carpets = new Set(await json(new URL('./scatter_index.json', import.meta.url)));
    const [m, routes, ground, tex] = await Promise.all([json(new URL('world_manifest.json', ROOT)), json(new URL('export/routes.json', ROOT)),
      this.gltf.loadAsync(new URL('export/ground.glb', ROOT).href), loadTerrain(this.ktx)]);
    this.manifest = m; this.routes = routes; this.ground = ground.scene; this.terrainTex = tex;
    this.splat = splatMaterial(tex); this.splat.userData.shared = true; this.prep(this.splat);
    this.entries = m.stations.map((r) => ({ r, origin: b2t(r.origin), level: -1, pending: null, generation: 0, group: null, carpet: null }));
    this.land = await new Land().init(routes, m.stations);
    // the road between stations: drawn where the stations' own road meshes are not; the physics drives on
    // the full route ribbon (at the route line, just above the drawn road bed)
    this.roadMat = roadMaterial(tex); this.roadMat.userData.shared = true; this.prep(this.roadMat);
    for (const route of routes) {
      const o = new T.Mesh(roadGeometry(this.land, route.points, b2t), this.roadMat); o.receiveShadow = true; o.userData.shared = true; o.name = 'road ' + route.id; this.scene.add(o);
      // round 15: the physics drives on the ribbon as drawn (outside the station cores; inside them the station's own road
      // meshes, in its collision set). A flat strip along the whole route used to run on into the stations, a few cm off
      // their roads, and stood proud of the ground where the two met
      this.routeGeometries.push(o.geometry);
    }
    // scrub for the roadside: ST01's tall grass clumps with their procedural colour
    const sp = await this.gltf.loadAsync(new URL('export/ST01/scatter/protos.glb', ROOT).href); this.classify(sp.scene, 0);
    this.scrubProtos = sp.scene.children.filter((o) => /tall/.test(o.name));
    this.grassProtos = sp.scene.children.filter((o) => /short/.test(o.name));                  // round 14: the meadow (veg.js)
    return this;
  }
  /** compile every station's ground shader up front (behind the loading veil), so the first LOD0 of a
      station does not stall a frame compiling it */
  async warmGrounds(camera) {
    this.grounds ??= {};
    const sc = new T.Scene(), geo = new T.PlaneGeometry(1, 1);
    for (const e of this.entries) {
      const m = await this.meta(e), base = new URL(e.r.lod_assets, ROOT);
      if (!(m.id in this.grounds)) {
        const g0 = await stationGround(this.ktx, this.terrainTex, m.id, base, m, e.r.origin, this.land);
        if (g0) { g0.userData.shared = true; for (const v of Object.values(g0)) if (v?.isTexture) v.userData.shared = true; this.prep(g0); }
        this.grounds[m.id] = g0;
      }
      if (this.grounds[m.id]) sc.add(new T.Mesh(geo, this.grounds[m.id]));
    }
    sc.add(new T.Mesh(geo, this.splat), new T.Mesh(geo, this.roadMat));
    sc.environment = this.scene.environment; sc.fog = this.scene.fog;
    for (const l of this.csm?.lights || []) sc.add(l.clone());
    try { await this.renderer.compileAsync(sc, camera, this.scene); } catch (err) { /* compiled on first use */ }
  }
  /** cascaded shadows + air + any shader hook the material already has (CSM.setupMaterial replaces onBeforeCompile) */
  prep(mat) {
    const own = mat.onBeforeCompile;
    if (this.csm) {
      this.csm.setupMaterial(mat);
      const h = mat.onBeforeCompile;
      mat.onBeforeCompile = function (sh, r) { h.call(this, sh, r); own.call(this, sh, r); };
    }
    this.onMaterial?.(mat);
  }
  async meta(e) { return e.meta ??= json(new URL(e.r.lod_assets + 'station.json', ROOT)); }
  /** emission of every loaded material for phase ix (dusk-relative multipliers) */
  setPhase(ix, ix2 = ix, t = 0) {
    if (this.phase === ix && this.phase2 === ix2 && this.phaseT === t) return;
    this.phase = ix; this.phase2 = ix2; this.phaseT = t;
    for (const m of this.emissive) this.applyEmission(m);
  }
  applyEmission(m) {
    const L = this.emissionLists[m.userData.emitKey], b = this.phase2 ?? this.phase, t = this.phaseT ?? 0;
    m.emissiveIntensity = m.userData.emitBase * ((L[this.phase] * (1 - t) + L[b] * t) / L[2]);
  }
  classify(model, lod, cut = {}, sid = '') {
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.receiveShadow = true;
      const r = o.geometry.boundingSphere?.radius ?? (o.geometry.computeBoundingSphere(), o.geometry.boundingSphere.radius);
      // only the near tier casts: far tiers and the mountain backdrop are beyond the shadow range, and in
      // the cascades they only cost triangles; per-station cuts (e.g. ST03's forest on phones) switch more off
      const leafy = [].concat(o.material).some((m) => m.alphaTest > 0 || m.transparent) || /spruce|poplar|plane|palm|ginkgo|fir|tree|树/i.test(o.name);
      o.castShadow = lod === 0 && r > (cut.shadowMinRadius ?? 0.6) && !(leafy && cut.noFoliageShadows);   // (round 15: driving on desktop, 3 m: small props cast no shadow)
      if ([].concat(o.material).some((m) => this.procedural[m.name]) && !o.geometry.getAttribute('aH')) bladeHeight(o.geometry);
      // round 14: the cast-iron lamps' panes (a material shared with plaster elsewhere): their own glowing copy
      if (/铸铁灯|路灯/.test(o.name) && !Array.isArray(o.material) && o.material.name === 'PBR / plasterPale / near / Meter') {
        o.material = this.lampPane ??= (() => { const c = o.material.clone(); c.userData = { lampPane: true }; return c; })();
      }
      for (const m of [].concat(o.material)) {
        if (m.userData.prepped) continue; m.userData.prepped = true;
        const nm = m.name || '';
        const key = m.userData.dusk_emission !== undefined ? 'dusk_emission' : EMISSION_KEYS.find((k) => nm.includes(k));
        if (key && (m.emissive?.r + m.emissive?.g + m.emissive?.b > 0 || m.emissiveMap)) {
          m.userData.emitKey = key; m.userData.emitBase = m.emissiveIntensity; this.emissive.add(m); this.applyEmission(m);
        }
        if (/水体|尼罗河水|黄浦江水|\/ water \//.test(nm)) { m.userData.water = true; this.water.add(o); }
        if (this.procedural[nm]) foliage(m, this.procedural[nm]);
        if (nm === 'ROAD · 砂砾路肩') regrade(m, 0.3, [0.9, 0.9, 0.92]);
        { const tw = m.userData.lampPane ? TWEAKS['LAMP|' + nm] : TWEAKS[sid + '|' + nm] ?? TWEAKS[nm] ?? (sid === 'ST07' && /^PBR \/ granite \/ near \/ Meter\.001 \/ ao_/.test(nm) ? { ashlar: 36.7 } : null);
          // phones: only the city's lights (each adjusted material is one more shader to compile as a station streams in;
          // a phone without parallel compilation stalls on them), the rest as round 12
          if (tw && (!this.mobile || tw.floors || tw.glow)) tweak(m, tw); }           // round 14: the station roads' shoulder grey gravel (it read as an orange stripe)
        // far silhouette cards are flat quads: light them as if they faced the sun a little, so a pyramid
        // or skyline seen edge-on to the light is not a black cut-out (the card colour carries baked shading)
        if (nm === 'Distant clay cards') cardLight(m);
        if (m.map) m.map.anisotropy = this.mobile ? 2 : 8;
        // glTF occlusion: Cycles never renders the generated materials' ORM red channel (it only feeds
        // the glTF output group), so drop it; stage-1 'ao_NN' materials multiply the baked AO into the
        // colour in Blender, so do that here too (three would only darken indirect light with it)
        if (m.aoMap) {
          if (m.userData.ao_asset) bakedAO(m); else { m.aoMap = null; m.needsUpdate = true; }
        }
        this.prep(m);
      }
    });
  }
  async build(e, lod) {
    const cut = this.cuts[e.r.id] || {};                     // per build: stations build concurrently
    const m = await this.meta(e), base = new URL(e.r.lod_assets, ROOT), g = new T.Group();
    g.position.copy(e.origin); g.rotation.y = T.MathUtils.degToRad(e.r.heading_deg); g.name = e.r.id;
    try {
      const model = await this.gltf.loadAsync(new URL(m.lods[lod], base).href);
      this.classify(model.scene, lod, cut, e.r.id); g.add(model.scene);
      // terrain
      let mat = this.splat;
      // one ground material per station for the whole session: LOD switches reuse it (no texture
      // re-upload, no shader recompile; ST01's 2048 px meadow image cost ~100 ms per switch on a phone)
      this.grounds ??= {};
      if (!(m.id in this.grounds)) {
        const g0 = await stationGround(this.ktx, this.terrainTex, m.id, base, m, e.r.origin, this.land);
        if (g0) { g0.userData.shared = true; for (const v of Object.values(g0)) if (v?.isTexture) v.userData.shared = true; this.prep(g0); }
        this.grounds[m.id] = g0;
      }
      const own = this.grounds[m.id];
      if (own) {
        mat = own;
        // station meshes in the same material (ST02's foreground dune) take the same shader as the ground
        model.scene.traverse((o) => { if (o.isMesh && [].concat(o.material)[0]?.name === own.name) o.material = own; });
      }
      const [ox, oy] = e.r.origin, adj = (lx, ly, h) => this.land.adjust(lx + ox, ly + oy, h);
      const addT = (geo) => { const o = new T.Mesh(geo, mat); o.receiveShadow = true; o.name = 'terrain'; g.add(o); };
      const detail = lod === 0 ? m.detail_height : null;
      const hf = []; g.userData.terrain = hf;                       // heightfields for the physics (station-local three)
      if (detail) {
        const { data } = await decodePNG(new URL(detail.file, base)), [w, h] = detail.shape_xy;
        const d = new Float32Array(w * h);
        { const [lo, hi] = detail.z_range_m; let t0 = performance.now();
          for (let iy = 0; iy < h; iy++) {                                         // rows north to south; the road bed outside the core (land.bed)
            const ly = detail.xy_local[1] + (h - 1 - iy) * detail.step_m + oy;
            for (let ix = 0; ix < w; ix++) { const i = iy * w + ix; d[i] = this.land.bed(detail.xy_local[0] + ix * detail.step_m + ox, ly, lo + (hi - lo) * data[i] / 65535); }
            if (performance.now() - t0 > 4) { await new Promise((r) => requestAnimationFrame(() => r())); t0 = performance.now(); } }
          hf.push({ x0: detail.xy_local[0], z0: -detail.xy_local[1] - (h - 1) * detail.step_m, step: detail.step_m, w, h, data: d }); }
        const k = cut.detailStep ?? 1, sw = Math.floor((w - 1) / k), sh = Math.floor((h - 1) / k);   // phones: coarser grid
        // round 11: built straight into typed arrays (positions, normals from the heights, index), in slices of ~4 ms;
        // the generic plane + rotate + translate + computeVertexNormals took 50-80 ms in one task (ST01's 0.25 m patch)
        const [lo, hi] = detail.z_range_m, st = k * detail.step_m, x0 = detail.xy_local[0], z0 = -detail.xy_local[1] - (h - 1) * detail.step_m;
        const nv = (sw + 1) * (sh + 1), P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), I = new Uint32Array(sw * sh * 6);
        const Hd = (ix, iy) => d[Math.min(sh, Math.max(0, iy)) * k * w + Math.min(sw, Math.max(0, ix)) * k];
        let t0 = performance.now();
        for (let iy = 0; iy <= sh; iy++) {
          for (let ix = 0; ix <= sw; ix++) {
            const v = iy * (sw + 1) + ix, gx = (Hd(ix + 1, iy) - Hd(ix - 1, iy)) / (2 * st), gz = (Hd(ix, iy + 1) - Hd(ix, iy - 1)) / (2 * st), l = Math.hypot(gx, 1, gz);
            P[v * 3] = x0 + ix * st; P[v * 3 + 1] = Hd(ix, iy); P[v * 3 + 2] = z0 + iy * st;
            N[v * 3] = -gx / l; N[v * 3 + 1] = 1 / l; N[v * 3 + 2] = -gz / l;
            if (ix < sw && iy < sh) { const a = v, b = v + sw + 1, q = (iy * sw + ix) * 6; I[q] = a; I[q + 1] = b; I[q + 2] = a + 1; I[q + 3] = b; I[q + 4] = b + 1; I[q + 5] = a + 1; }
          }
          if (performance.now() - t0 > 4) { await new Promise((r) => requestAnimationFrame(() => r())); t0 = performance.now(); }
        }
        { const hz = new Float32Array(nv); for (let v = 0; v < nv; v++) hz[v] = P[v * 3 + 1];                   // round 15: the drawn detail grid (rows run north to south)
          g.userData.detail = { x0, y0: -z0, st, n: sw + 1, m: sh + 1, hz }; }                               // row iy at local y = y0 - iy*st
        const s = new T.BufferGeometry(); s.setAttribute('position', new T.BufferAttribute(P, 3)); s.setAttribute('normal', new T.BufferAttribute(N, 3)); s.setIndex(new T.BufferAttribute(I, 1));
        s.computeBoundingSphere(); addT(s);
      }
      const bd = m.mountain_backdrop;
      if (bd && lod <= bd.max_lod && !this.noBackdrop) {   // the overview has no backdrop plate (Blender shows the open map)
        const layer = (await this.gltf.loadAsync(new URL(bd.file, base).href)).scene; this.classify(layer, 2, cut);
        layer.traverse((o) => { o.castShadow = false; if (o.isMesh) for (const m of [].concat(o.material)) backdropLook(m, m.name, bd, e.r.origin); });    // 5-12 km away: no shadow casting
        layer.position.copy(b2t(bd.observer_local)); layer.rotation.y = T.MathUtils.degToRad(bd.yaw_deg); g.add(layer);
      }
      const step = lod === 0 ? 1 : lod === 1 ? 2 : 4;
      for (const t of m.tiles) {
        const { data } = await decodePNG(new URL(t.file, base));
        // adjusted heights (land.js) once per tile, in slices of ~4 ms so streaming never stalls a frame;
        // the drawn mesh and the physics heightfield both read this grid
        const n = t.samples, [a0, b0, c0, d0] = t.valid_samples, unit = t.size_m / (n - 1), [z0, z1] = t.z_range_m, H = new Float32Array(n * n);
        let t0 = performance.now();
        for (let iy = b0; iy <= d0; iy++) {
          for (let ix = a0; ix <= c0; ix++) { const k = iy * n + ix, lx = t.xy_local[0] + ix * unit, ly = t.xy_local[1] + iy * unit; H[k] = this.land.adjust(lx + ox, ly + oy, z0 + data[k] / 65535 * (z1 - z0)); }
          if (performance.now() - t0 > 4) { await new Promise((r) => requestAnimationFrame(() => r())); t0 = performance.now(); }
        }
        // coarse tiers: each vertex takes a tent-filtered height over its footprint, so a range's crest seen
        // from afar keeps its shape instead of aliasing into spikes (tile edges stay exact for the seams)
        const Hs = step === 1 ? (k) => H[k] : (k) => {
          const ix = k % n, iy = (k - ix) / n; if (ix <= a0 || ix >= c0 || iy <= b0 || iy >= d0) return H[k];
          // near a road the lowest height under the footprint instead: a coarse vertex up on a gorge wall
          // would otherwise bury the road between it and the floor
          const wx = t.xy_local[0] + ix * unit + ox, wy = t.xy_local[1] + iy * unit + oy, rd = this.land.road(wx, wy).d;
          if (rd < 14 + 4 * step) {
            let m = H[k];
            for (let dy = 1 - step; dy < step; dy++) for (let dx = 1 - step; dx < step; dx++) {
              const x = ix + dx, y = iy + dy; if (x >= a0 && x <= c0 && y >= b0 && y <= d0) m = Math.min(m, H[y * n + x]);
            }
            return m;
          }
          let s = 0, w = 0;
          for (let dy = 1 - step; dy < step; dy++) for (let dx = 1 - step; dx < step; dx++) {
            const x = ix + dx, y = iy + dy; if (x < a0 || x > c0 || y < b0 || y > d0) continue;
            const q = (step - Math.abs(dx)) * (step - Math.abs(dy)); s += H[y * n + x] * q; w += q;
          }
          return H[k] + (s / w - H[k]) * Math.min(1, (rd - 14 - 4 * step) / 30);
        };
        { const tg = tileGeometry(t, data, step, detail, Hs); (g.userData.drawn ??= []).push(tg.userData.grid); delete tg.userData.grid; addT(tg); }
        (g.userData.tiles ??= []).push({ t, data });
        if (lod <= 1) {
          const [a, b, c, d] = t.valid_samples, n = t.samples, unit = t.size_m / (n - 1), [z0, z1] = t.z_range_m, w = c - a + 1, h = d - b + 1, out = new Float32Array(w * h);
          for (let iz = 0; iz < h; iz++) for (let ix = 0; ix < w; ix++) {
            const x = t.xy_local[0] + (a + ix) * unit, y = t.xy_local[1] + (d - iz) * unit;
            let v = H[(d - iz) * n + a + ix];
            // under the 0.25 m detail patch the coarse tile steps down so the detail surface wins
            if (detail && x > detail.xy_local[0] && x < detail.xy_local[0] + (detail.shape_xy[0] - 1) * detail.step_m && y > detail.xy_local[1] && y < detail.xy_local[1] + (detail.shape_xy[1] - 1) * detail.step_m) v -= 2;
            out[iz * w + ix] = v;
          }
          hf.push({ x0: t.xy_local[0] + a * unit, z0: -(t.xy_local[1] + d * unit), step: unit, w, h, data: out });
        }
      }
      g.updateMatrixWorld(true); g.userData.offRoad = clearRoads(model.scene, this.roadCells ??= roadCells(this.routes));
      if (!this.heroCarpet) g.userData.treeLods = treeLods(model.scene);      // round 15 (driving; a hero camera keeps the trees whole)
      if (lod === 0) {
        // 'distribution' scatters (grass/stone/weed/litter points) instance an empty point mesh in Blender,
        // so they do not render there; their clay stand-ins from export/ground.glb are not drawn here either.
        if (this.carpets.has(m.id)) {
          const sm = await json(new URL('scatter/scatter.json', base));
          const [protos, ...bins] = await Promise.all([this.gltf.loadAsync(new URL('scatter/protos.glb', base).href),
            ...sm.prototypes.map(async (p) => (await fetchOK(new URL('scatter/' + p.file, base))).arrayBuffer())]);
          this.classify(protos.scene, 0);
          const cg = new T.Group(); cg.name = 'carpet'; g.add(cg);
          g.userData.carpet = new Carpet(sm, protos.scene, bins, cg, this.heroCarpet ? { near: 300, far: 600, floor: 0, cap: 1 } : this.mobile ? { near: cut.carpetNear ?? 12, far: cut.carpetFar ?? 45, floor: 0, cap: cut.carpetCap ?? 1 } : { near: cut.carpetNear ?? 28, far: cut.carpetFar ?? 95, floor: 0, cap: cut.carpetCap ?? 1 });
          if (cut.noCarpetShadows) cg.traverse((o) => { o.castShadow = false; });      // round 14: a hero camera (static) sees its station's whole carpet (H02's reed belt)
        }
      }
      return g;
    } catch (err) { dispose(g); throw err; }
  }
  /** focus: three-space point (camera or car); returns a promise that settles when this pass is done */
  async update(focus) {
    await Promise.all(this.entries.map(async (e) => {
      const d = Math.hypot(focus.x - e.origin.x, focus.z - e.origin.z), r0 = this.cuts[e.r.id]?.lod0Radius ?? 270;
      let lod = this.forceLod ?? (d < r0 ? 0 : d < 660 ? 1 : d < 1650 ? 2 : -1);
      if (this.lodCap?.[e.r.id] !== undefined && lod > this.lodCap[e.r.id]) lod = this.lodCap[e.r.id];      // round 11: the intro's overview
      if (e.pending === lod || (e.pending === null && e.level === lod)) return;
      const epoch = ++e.generation; e.pending = lod;
      if (lod < 0) { if (e.group) this.drop(e.group); e.group = null; e.level = -1; e.pending = null; this.onStation?.(e, null, -1); return; }
      try {
        const g = await this.build(e, lod);
        if (epoch !== e.generation) { this.drop(g); return; }
        // compile its shaders before it appears (parallel where KHR_parallel_shader_compile exists),
        // so the first frame that draws it does not stall
        if (this.camera) { try { await this.renderer.compileAsync(g, this.camera, this.scene); } catch (err) { /* compiled on first draw */ } }
        if (epoch !== e.generation) { this.drop(g); return; }
        this.scene.add(g); if (e.group) this.drop(e.group); e.group = g; e.level = lod;
        this.onStation?.(e, g, lod);
      } catch (err) { if (epoch === e.generation) { this.errors.push(String(err)); console.error(err); } }
      finally { if (epoch === e.generation) e.pending = null; }
    }));
  }
  drop(g) {
    g.traverse((o) => { if (o.isMesh) { this.water.delete(o); for (const m of [].concat(o.material)) this.emissive.delete(m); } });
    dispose(g);
  }
  tick(camera) {
    const v = new T.Vector3();
    for (const e of this.entries) if (e.group?.userData.treeLods) updateTreeLods(e.group.userData.treeLods, camera.position);
    for (const e of this.entries) {
      const c = e.group?.userData.carpet; if (!c) continue;
      v.copy(camera.position); e.group.worldToLocal(v);
      c.update(new T.Vector3(v.x, -v.z, v.y));
    }
  }
  get busy() { return this.entries.some((e) => e.pending !== null); }
  /** round 15: the height of the ground as drawn at Blender world (x, y): the finest loaded station's detail patch or tile
      grid there, or null (nothing loaded). The physics ground is sampled from this, so the car drives on what is drawn. */
  drawnHeight(x, y) {
    const es = this.drawnOrder ??= [...this.entries];
    es.sort((a, b) => (a.level < 0 ? 9 : a.level) - (b.level < 0 ? 9 : b.level));
    for (const e of es) {
      const g = e.group; if (!g?.userData.drawn) continue;
      const lx = x - e.r.origin[0], ly = y - e.r.origin[1], D = g.userData.detail;
      if (D) { const fx = (lx - D.x0) / D.st, fy = (D.y0 - ly) / D.st;
        if (fx >= 0 && fy >= 0 && fx <= D.n - 1 && fy <= D.m - 1) {                                        // cells split (i+1, j)-(i, j+1), as drawn
          const i = Math.min(D.n - 2, Math.floor(fx)), j = Math.min(D.m - 2, Math.floor(fy)), u = fx - i, v = fy - j, k = j * D.n + i, H = D.hz;
          const A = H[k], B = H[k + 1], C = H[k + D.n], E = H[k + D.n + 1];
          return u + v <= 1 ? A + (B - A) * u + (C - A) * v : E + (C - E) * (1 - u) + (B - E) * (1 - v);
        } }
      for (const G of g.userData.drawn) { const h = gridHeight(G, lx, ly); if (h !== null) return h; }
    }
    return null;
  }
  /** round 15: each station's collision set (tools/build_colliders.mjs: export/STxx/collision.json + .bin), loaded within
      `near` m of the focus whatever LOD the station is drawn at, dropped beyond `far` m; the physics builds it in slices */
  async collisionSet(e) {
    return e.coll ??= (async () => {
      const base = new URL(e.r.lod_assets, ROOT);
      const [meta, bin] = await Promise.all([json(new URL('collision.json', base)), fetchOK(new URL('collision.bin', base)).then((r) => r.arrayBuffer())]);
      const h = new Uint32Array(bin, 0, 2), q = new Uint16Array(bin, 8, h[0]), off = 8 + h[0] * 2 + ((4 - (h[0] * 2) % 4) % 4), I = new Uint32Array(bin, off, h[1]);
      const m = new T.Matrix4().compose(e.origin, new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), T.MathUtils.degToRad(e.r.heading_deg)), new T.Vector3(1, 1, 1));
      return { shapes: meta.shapes, q, I, matrix: m };
    })();
  }
  updateCollision(focus, physics, { near = 700, far = 900 } = {}) {
    for (const e of this.entries) {
      const d = Math.hypot(focus.x - e.origin.x, focus.z - e.origin.z), id = e.r.id;
      if (d < near && !physics.sets.has(id) && !e.collLoading) {
        e.collLoading = true;
        this.collisionSet(e).then((c) => physics.addSet(id, c, (bb) => this.reachable(bb))).catch((err) => this.errors.push(String(err))).finally(() => { e.collLoading = false; });
      } else if (d > far && physics.sets.has(id)) physics.removeSet(id);
    }
  }
  /** can the car get to something with this world box (three)? its bottom is within reach of the ground around it */
  reachable(bb) {
    let top = -Infinity;
    for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6, rx = (bb.max.x - bb.min.x) / 2 + 8, rz = (bb.max.z - bb.min.z) / 2 + 8;
      const h = this.drawnHeight((bb.min.x + bb.max.x) / 2 + Math.cos(a) * rx, -((bb.min.z + bb.max.z) / 2 + Math.sin(a) * rz)); if (h !== null) top = Math.max(top, h); }
    const c = this.drawnHeight((bb.min.x + bb.max.x) / 2, -(bb.min.z + bb.max.z) / 2); if (c !== null) top = Math.max(top, c);
    return top === -Infinity || bb.min.y < top + 2.6;
  }
  /** drawn terrain height at Blender world (x, y) from any loaded station's tiles, or null */
  heightAt(x, y) {
    for (const e of this.entries) {
      const tiles = e.group?.userData.tiles; if (!tiles) continue;
      const [ox, oy] = e.r.origin, lx = x - ox, ly = y - oy;
      for (const { t, data } of tiles) {
        const n = t.samples, unit = t.size_m / (n - 1), fx = (lx - t.xy_local[0]) / unit, fy = (ly - t.xy_local[1]) / unit;
        const [a, b, c, d] = t.valid_samples;
        if (fx < a || fy < b || fx > c - 1 || fy > d - 1) continue;
        const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, [z0, z1] = t.z_range_m, H = (q) => z0 + data[q] / 65535 * (z1 - z0);
        const k = j * n + i, h = H(k) * (1 - u) * (1 - v) + H(k + 1) * u * (1 - v) + H(k + n) * (1 - u) * v + H(k + n + 1) * u * v;
        return this.land.adjust(x, y, h);
      }
    }
    return null;
  }
  nearest(p) {
    let best = null, bd = Infinity;
    for (const e of this.entries) { const d = Math.hypot(p.x - e.origin.x, p.z - e.origin.z); if (d < bd) { bd = d; best = e; } }
    return { entry: best, d: bd };
  }
}
