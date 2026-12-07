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
  · Round 11: the ranges in their region's language (rangeLook, from terrain/rangemap.png: height, gullies, scree,
    convexity): Gansu's banded red sandstone, Egypt's limestone benches, Yunnan's meadow with spruce stands and granite
    tors, Beijing's autumn scrub on grey crags, Nanjing's green slopes; bare where steep, on crests and toward the
    deserts; a bump for ledges, outcrops and clumps. The ranges' long shadows (room atlas tile 3) where the intro's
    overview asks for them (sunShadeW), and the world's last 250 m fade into the far land's colour (glsl.js FAR_GLSL).
  KTX2 rows are stored top-down, so a Blender image coordinate v reads at 1 - v. */
import * as T from 'three';
import { TOY } from './toy.js';
import { withAir } from './sky.js';
import { NOISE, FAR_GLSL } from './glsl.js';
import { roomAtlas } from './rooms.js';
import { AIRU } from './sky.js';
import { decodePNG } from './util.js';
import { ROAD_GLSL } from './land.js';
import { LANES } from './veg.js';
import { U as WATERU } from './water.js';
/** round 14: the after-rain state (decision on target R05): the Bund's ground wet within r0..r1 m of c (Blender x, y) */
export const WET = { wetK: { value: 0 }, wetC: { value: new T.Vector2(700, -755) }, wetR: { value: new T.Vector2(300, 480) } };

const TER = new URL('./terrain/', import.meta.url);
let shared = null;
export async function loadTerrain(ktx) {
  if (shared) return shared;
  const load = (f) => ktx.loadAsync(new URL(f, TER).href);
  const [biome, variation, road, col, nor, orm] = await Promise.all(['biome.ktx2', 'variation.ktx2', 'road.ktx2', 'surface_color.ktx2', 'surface_normal.ktx2', 'surface_orm.ktx2'].map(load));
  // round 11: the ranges' mask (tools/ranges/bake_rangemap.mjs): height, gullies, scree, convexity; rows flipped so v = 0 is south
  const rm = await decodePNG(new URL('rangemap.png', TER)), rmData = new Uint8Array(rm.w * rm.h * 4);
  for (let r = 0; r < rm.h; r++) rmData.set(rm.data.subarray(r * rm.w * 4, (r + 1) * rm.w * 4), (rm.h - 1 - r) * rm.w * 4);
  const range = new T.DataTexture(rmData, rm.w, rm.h, T.RGBAFormat); range.colorSpace = T.NoColorSpace; range.wrapS = range.wrapT = T.ClampToEdgeWrapping;
  range.generateMipmaps = true; range.minFilter = T.LinearMipmapLinearFilter; range.magFilter = T.LinearFilter; range.needsUpdate = true;
  for (const t of [biome, variation, road]) { t.wrapS = t.wrapT = T.ClampToEdgeWrapping; t.colorSpace = T.NoColorSpace; }
  for (const t of [col, nor, orm]) { t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; }
  col.colorSpace = T.SRGBColorSpace; nor.colorSpace = orm.colorSpace = T.NoColorSpace;
  // round 9: the region (ground tint, red-rock share) is a tile of the room atlas the air already binds (rooms.js)
  AIRU.tRoom.value ??= await roomAtlas();
  for (const t of [biome, variation, road, col, nor, orm, range]) t.userData.shared = true;
  shared = { biome, variation, road, col, nor, orm, range, rangeData: { w: rm.w, h: rm.h, data: rmData } };
  return shared;
}

const WORLDPOS = (sh) => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying vec3 vTN;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying vec3 vTN;');
};

export const SPLAT_GLSL = FAR_GLSL + /* glsl */`
  uniform sampler2D tBiome, tVar, tRoad, tRange; uniform highp sampler2DArray tCol, tNor, tOrm;
  float sw[8]; vec3 sN; float sR; float gRB; float gSunVis = 1.0;
  uniform vec4 sunShadeW;                                       // round 11: weights of the noon / dusk / afternoon long-shadow maps, w strength
  float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(th(i), th(i + vec2(1, 0)), f.x), mix(th(i + vec2(0, 1)), th(i + vec2(1, 1)), f.x), f.y); }
  float tfbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += tn(p) * a; p *= 2.0; a *= 0.6; } return s / 0.92; }
  vec4 rangeAt(vec2 b){ return texture(tRange, vec2(((b.x + 1792.0) * 0.25 + 0.5) / 897.0, ((b.y + 1280.0) * 0.25 + 0.5) / 641.0)); }
  float cellD(vec2 p){ vec2 i = floor(p), f = fract(p); float d = 1.5;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), o = vec2(th(i + g), th(i + g + 17.31)); d = min(d, length(g + o - f)); }
    return d; }
  /* Gansu: banded red sandstone (Danxia beds); Egypt: pale limestone benches; Yunnan: alpine meadow with spruce stands
     and grey granite tors; Beijing: autumn scrub (smoke tree, oak) on grey limestone crags; Nanjing: green broadleaf
     slopes; the pasture: its grass with weathered outcrops. Bare where steep, on crests and toward the deserts;
     scree and fans (erosion deposits) lighter; gullies darker. gRB: a bump for ledges, outcrops and clumps */
  vec3 rangeLook(vec3 c, vec3 w, vec3 wn, vec2 b, vec4 rg, float onR){
    vec4 ra = roomAtlas(b, 0.0), rb = roomAtlas(b, 1.0);
    vec4 wa = exp(-ra * 58.0); vec3 wb = exp(-rb.rgb * 58.0);         // inside-ness of each room (2040 m units, ~35 m falloff)
    float ws = wa.x + wa.y + wa.z + wa.w + wb.x + wb.y + wb.z + 1e-4;
    float w1 = wa.x / ws, w2 = wa.y / ws, w3 = wa.z / ws, w4 = wa.w / ws, w5 = wb.x / ws, w6 = wb.y / ws, w7 = wb.z / ws;
    float z = w.y, slope = 1.0 - abs(wn.y), dist = distance(w, cameraPosition);
    float steep = smoothstep(0.22, 0.5, slope), crest = smoothstep(0.56, 0.8, rg.a), gully = smoothstep(0.35, 0.85, rg.g), scree = smoothstep(0.08, 0.6, rg.b);
    float n1 = tfbm(b * 0.028), n2 = tfbm(b * 0.09 + 5.0);
    // sedimentary beds: Gansu thin dipping beds, Egypt thick benches; fading where a bed is under ~2 px
    float dz = z + b.x * 0.035 - b.y * 0.02 + (tfbm(b * 0.012) - 0.5) * 7.0, band = dz / 3.1, bi = floor(band), bf = fract(band);
    float aaS = 1.0 - smoothstep(0.25, 0.9, fwidth(band));
    float lipS = smoothstep(0.0, 0.16, bf) * (1.0 - smoothstep(0.8, 1.0, bf));               // continuous across beds (no derivative spike)
    vec3 strata = mix(vec3(0.42, 0.10, 0.05), vec3(0.62, 0.26, 0.10), th(vec2(bi, 3.1)));
    strata = mix(strata, vec3(0.70, 0.52, 0.34), step(0.8, th(vec2(bi, 7.7))) * 0.85);
    strata = mix(strata, vec3(0.30, 0.09, 0.07), step(0.88, th(vec2(bi, 2.2))) * 0.8);
    strata = mix(vec3(0.52, 0.20, 0.09), strata * (0.7 + 0.42 * lipS), aaS);
    float bb = (z + b.x * 0.008 + b.y * 0.012) / 5.5, bbi = floor(bb), bbf = fract(bb), aaB = 1.0 - smoothstep(0.25, 0.9, fwidth(bb));
    float lipB = smoothstep(0.0, 0.25, bbf) * (1.0 - smoothstep(0.75, 1.0, bbf));
    vec3 bench = mix(vec3(0.55, 0.44, 0.30), vec3(0.70, 0.60, 0.44), th(vec2(bbi, 1.3)));
    bench = mix(vec3(0.60, 0.50, 0.36), bench * (0.66 + 0.45 * lipB), aaB);
    // round 12: the grey-rock regions' cliffs (pasture, Yunnan, Beijing, Nanjing, Shanghai) at their own scale, sampled
    // side-on (the round-11 noise ran in plan, so on a gorge wall it smeared into vertical grey streaks): beds ~2.6 m
    // thick, dipping and warped, each its own tone (some iron-stained, some dark); vertical joints 3-6 m apart, offset
    // from bed to bed; water stains down the face; the scanned rock (layer 4) at 16 m and 65 m for the grain (boulders and slabs at a cliff's scale); the top
    // of each bed a ledge catching the sky, with grass and moss where the face eases
    // the two side projections blended by the normal (a hard switch showed every 4 m facet of the wall)
    float px = pow(abs(wn.x), 4.0), pz = pow(abs(wn.z), 4.0), pw = px / max(px + pz, 1e-4);
    vec2 qa = vec2(b.y, z), qb = vec2(b.x, z), q = pw > 0.5 ? qa : qb;
    float gz = z + b.x * 0.021 - b.y * 0.017 + (tfbm(b * 0.008) - 0.5) * 9.0 + (tn(b * 0.04 + 3.0) - 0.5) * 1.6;
    float gb = gz / 2.4; gb += 0.33 * sin(gb * 1.7 + 2.0 * tn(vec2(gb * 0.1, 1.3)));                  // beds of uneven thickness (monotonic)
    float gi = floor(gb), gf = fract(gb), aaG = (1.0 - smoothstep(0.15, 0.45, fwidth(gb))) * (1.0 - smoothstep(140.0, 420.0, dist));      // beds fade before they alias into dashes
    float seam = (1.0 - smoothstep(0.0, 0.12, gf)) * aaG * (0.25 + 0.75 * th(vec2(gi, 8.8))), topG = smoothstep(0.74, 0.97, gf) * aaG;
    // joints: sparse, jagged, in some beds only, each projection its own and blended
    float sp = mix(1.6, 4.2, th(vec2(gi, 4.2))), jon = mix(0.55, 1.0, step(0.4, th(vec2(gi, 2.7))));     // round 14: blocky beds (joints 1.6-4 m)
    float ja = qa.x / sp + th(vec2(gi, 9.1)) * 7.0 + (tn(vec2(z * 0.45, gi)) - 0.5) * 0.18, jb = qb.x / sp + th(vec2(gi, 9.1)) * 7.0 + (tn(vec2(z * 0.45, gi)) - 0.5) * 0.18;
    float jda = min(fract(ja), 1.0 - fract(ja)) * sp, jdb = min(fract(jb), 1.0 - fract(jb)) * sp;
    float joint = mix((1.0 - smoothstep(0.04, 0.16, jdb)) * (1.0 - smoothstep(0.15, 0.6, fwidth(jb))), (1.0 - smoothstep(0.04, 0.16, jda)) * (1.0 - smoothstep(0.15, 0.6, fwidth(ja))), pw) * jon * aaG;
    float stain = smoothstep(0.58, 0.88, mix(tn(vec2(qb.x * 0.55, z * 0.035) + 3.0), tn(vec2(qa.x * 0.55, z * 0.035) + 3.0), pw)) * (1.0 - smoothstep(60.0, 400.0, dist));
    vec3 scanAvg = textureLod(tCol, vec3(0.5, 0.5, 4.0), 12.0).rgb + 1e-3;
    float gfine = mix(dot(texture(tCol, vec3(qb * 0.062, 4.0)).rgb, vec3(0.2126, 0.7152, 0.0722)), dot(texture(tCol, vec3(qa * 0.062, 4.0)).rgb, vec3(0.2126, 0.7152, 0.0722)), pw);
    float grain = gfine / dot(scanAvg, vec3(0.2126, 0.7152, 0.0722)) * 0.6 + dot(texture(tCol, vec3(q * 0.0155 + 0.3, 4.0)).rgb / scanAvg, vec3(0.2126, 0.7152, 0.0722)) * 0.4;
    grain = mix(grain, 1.0, 0.25) * (0.86 + 0.28 * tn(b * 0.05 + vec2(0.0, z * 0.02)));                // broad patches of lighter and darker rock
    // round 14 (targets R04, R06): warmer, paler limestone; each bed undercut (a dark band under its lip) with a lit lip on top
    vec3 bed = mix(vec3(0.40, 0.36, 0.29), vec3(0.50, 0.44, 0.34), th(vec2(gi, 1.7)));
    bed = mix(bed, vec3(0.52, 0.38, 0.24), step(0.8, th(vec2(gi, 5.3))) * 0.8);                      // iron-stained beds
    bed = mix(bed, vec3(0.26, 0.25, 0.22), step(0.9, th(vec2(gi, 6.1))) * 0.7);                      // dark beds
    bed = mix(vec3(0.42, 0.38, 0.31), bed, aaG);
    float under = (1.0 - smoothstep(0.0, 0.22, gf)) * aaG;
    vec3 cliffR = bed * clamp(mix(1.0, grain, 0.8), 0.55, 1.45) * (1.0 - 0.5 * under) * (1.0 - 0.3 * seam) * (1.0 + 0.22 * topG) * (1.0 - 0.45 * joint) * (1.0 - 0.3 * stain) * (0.85 + 0.3 * crest);
    vec3 grey = cliffR * mix(vec3(1.0), vec3(0.9, 0.96, 1.06), w3 / max(w1 + w3 + w5 + w7 + 1e-3, 1e-3));   // Yunnan's granite cooler
    vec3 lime = cliffR * vec3(1.06, 1.02, 0.96);
    vec3 rock = strata * w2 + bench * w6 + grey * (w1 + w3 + 0.6 * w7 + 0.5 * w5) + lime * (w4 + 0.4 * w7 + 0.5 * w5);
    float wGrey = w1 + w3 + w4 + w5 + w7;
    // the ledges' shrubs and moss: clumps (cells of ~2 m) along the top of each bed where the face eases, in the
    // region's vegetation colour (dark green; autumn red-brown in Beijing), fading out with distance
    float lc = cellD(q * vec2(0.45, 0.8) + vec2(gi * 3.7, 0.0)), clumpL = smoothstep(0.62, 0.3, lc);
    float ledge = smoothstep(0.6, 0.92, gf) * aaG * smoothstep(0.18, 0.42, abs(wn.y)) * clumpL * smoothstep(0.25, 0.55, tn(q * 0.12 + 7.0)) * wGrey * (1.0 - smoothstep(180.0, 380.0, dist));
    // round 14: green on the walls themselves too: bushes and creepers along the bed tops, patches hanging down the face
    float creep = smoothstep(0.52, 0.72, tn(q * vec2(0.09, 0.22) + vec2(gi * 1.3, 2.0)) + 0.25 * smoothstep(0.55, 0.95, gf)) * smoothstep(0.3, 0.6, cellD(q * vec2(0.7, 1.1)) * -1.0 + 1.0);
    ledge = max(ledge, creep * wGrey * (1.0 - w4 * 0.5) * 0.85 * (1.0 - smoothstep(220.0, 450.0, dist)));
    vec3 ledgeC = mix(mix(vec3(0.035, 0.065, 0.022), vec3(0.09, 0.12, 0.04), tn(q * 0.9)), vec3(0.3, 0.12, 0.05), w4 / max(wGrey, 1e-3) * 0.8);
    // cover
    float cl = cellD(b * 0.2), clump = smoothstep(0.66, 0.2, cl), near = smoothstep(25.0, 70.0, dist);
    float stand = smoothstep(0.44, 0.58, n1 + gully * 0.3 - crest * 0.35 + (1.0 - steep) * 0.05);
    vec3 yun = mix(vec3(0.15, 0.23, 0.08) * (0.85 + 0.3 * n2), vec3(0.03, 0.06, 0.035), stand);
    vec3 aut = mix(vec3(0.44, 0.12, 0.04), vec3(0.54, 0.33, 0.07), n2); aut = mix(aut, vec3(0.22, 0.13, 0.06), smoothstep(0.6, 0.8, n1));
    vec3 bj = mix(vec3(0.27, 0.21, 0.12), aut, clump * 0.9);
    vec3 nj = mix(vec3(0.06, 0.14, 0.04), vec3(0.13, 0.22, 0.07), n2) * (0.7 + 0.4 * smoothstep(0.65, 0.15, cl));
    vec3 sand = mix(vec3(0.62, 0.43, 0.24), vec3(0.66, 0.53, 0.35), w6 / max(w2 + w6, 1e-3));
    { float ff = 1.0 - smoothstep(35.0, 150.0, dist), gv = mix(0.5, tn(b * 1.6 + 2.0), ff) * 0.35 + tn(b * 0.4 + 9.0) * 0.35 + tn(b * 0.12 + 1.0) * 0.3;   // round 14: the same patchiness
      float gk = 0.66 + 0.68 * gv; yun *= gk; nj *= gk; bj *= mix(1.0, gk, 0.7);
      nj = mix(nj, nj * vec3(1.35, 1.15, 0.6), smoothstep(0.58, 0.82, tn(b * 0.05 + 4.0)) * 0.5); }
    vec3 cover = c * w1 + sand * (w2 + w6) + yun * w3 + bj * w4 + nj * w5 + mix(nj, vec3(0.1, 0.12, 0.1), 0.4) * w7;
    float arid = w2 + w6;
    float bare = clamp(max(steep, crest * 0.85) + arid * smoothstep(0.1, 0.3, slope), 0.0, 1.0);
    bare = clamp(bare - stand * w3 * 0.6 - scree * 0.3, 0.0, 1.0);
    rock = mix(rock, ledgeC, ledge);                          // shrubs and moss on the ledges where the face eases
    vec3 col = mix(cover, rock, bare);
    col = mix(col, rock * vec3(1.0, 0.95, 0.88) * (0.8 + 0.3 * tn(b * 1.4)), scree * (1.0 - 0.6 * arid) * 0.45 * bare + scree * 0.15);      // scree, talus
    col = mix(col, sand * 1.05, scree * arid * 0.8);                                                   // sand fans in the deserts
    col *= (1.0 - 0.4 * gully * (1.0 - 0.4 * arid)) * (0.85 + 0.3 * crest);
    float fine = 1.0 - smoothstep(250.0, 1200.0, dist);
    gRB = (w2 * lipS * aaS * 1.3 + w6 * lipB * aaB * 1.8 + wGrey * (smoothstep(0.0, 0.3, gf) * aaG * 0.9 - joint * 0.25)) * bare * fine      // (grey rock: the bed profile, smooth; thin seams alias into dotted lines)
        + (w3 * stand + w4 * clump + w5 * (1.0 - cl)) * (1.0 - bare) * 0.35 * fine * near;
    gRB *= onR;
    return mix(c, col, onR);
  }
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
      vec3 o = texture(tOrm, vec3(uv, float(i))).rgb, cc = texture(tCol, vec3(uv, float(i))${TOY ? ', 4.0' : ''}).rgb, nn = mix(vec3(0.5, 0.5, 1.0), texture(tNor, vec3(uv, float(i))).rgb, ${TOY ? '0.2' : '1.0'});
      if (top < 0.999) { cc = mix(texture(tCol, vec3(uvs, float(i))${TOY ? ', 4.0' : ''}).rgb, cc, top); nn = mix(vec3(0.5, 0.5, 1.0), nn, top); }
      c += sw[i] * cc * (0.78 + 0.22 * o.r);
      n += sw[i] * nn;
      r += sw[i] * o.g;
    }
    float tint = mix(0.45, 1.3, clamp((tfbm(b * 0.02) - 0.35) / 0.3, 0.0, 1.0));
    c *= (0.83 + 0.31 * va.a) * tint * mix(reg.rgb * 2.0, vec3(1.0, 0.86, 0.74), cliff * 0.6);
    c *= 1.0 - 0.4 * cliff * (1.0 - reg.a);       // grey cliffs are weathered rock, not the pale limestone scan (it read as snow at blue hour)
    // round 14: grass reads as grass from the car: light and dark patches at ~0.6, 2.5 and 9 m (the finest fading before it
    // aliases), straw-dry patches, so a slope is no longer one flat olive
    { float gw = clamp(sw[0] + sw[1], 0.0, 1.0), dist = distance(w, cameraPosition), ff = 1.0 - smoothstep(35.0, 150.0, dist);
      float gv = mix(0.5, tn(b * 1.6), ff) * 0.35 + tn(b * 0.4 + 7.0) * 0.35 + tn(b * 0.11 + 3.0) * 0.3;
      c *= mix(1.0, ${TOY ? '0.86 + 0.28' : '0.66 + 0.68'} * gv, gw);
      c = mix(c, c * vec3(1.3, 1.1, 0.6), smoothstep(0.55, 0.8, tn(b * 0.045 + 11.0)) * gw * 0.55); }
    sN = vec3(0.86 * (n.x - 0.5), 0.0, -0.86 * (n.y - 0.5));      // Blender adds it to the world normal (x, y)
    sR = r; gRB = 0.0;
    // round 11: the ranges' long shadows (room atlas tile 3), beyond the cascaded shadows' reach (the intro's overview)
    if (sunShadeW.w > 0.0) { vec3 sv = roomAtlas(b, 3.0).rgb; float vis = dot(sv, sunShadeW.rgb) + (1.0 - sunShadeW.r - sunShadeW.g - sunShadeW.b);
      gSunVis = mix(1.0, vis, sunShadeW.w * smoothstep(180.0, 400.0, distance(w, cameraPosition))); }
    // round 11: the ranges between the stations in their region's language (tools/ranges/bake_rangemap.mjs)
    vec4 rg = rangeAt(b); float onR = smoothstep(1.0, 7.0, rg.r * 170.0);
    if (onR > 0.003) c = rangeLook(c, w, wn, b, rg, onR);
    // round 11: toward the world's edge the ground becomes the far land's (farland.js), so from the air there is no line
    float edge = min(min(b.x + 1792.0, 1792.0 - b.x), min(b.y + 1280.0, 1280.0 - b.y));
    if (edge < 260.0) c = mix(farColor(b, w.y, dot(texture(tCol, vec3(uv, 0.0)).rgb, vec3(0.2126, 0.7152, 0.0722)) / 0.2), c, smoothstep(20.0, 260.0, edge));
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
  const key = 'ground11' + (opts.overlay ? '-ov' : '') + (opts.sand ? '-sand' : '');
  m.customProgramCacheKey = () => key;
  const U = { tBiome: { value: tex.biome }, tVar: { value: tex.variation }, tRoad: { value: tex.road }, tCol: { value: tex.col }, tNor: { value: tex.nor }, tOrm: { value: tex.orm }, tRange: { value: tex.range } };
  if (opts.overlay) Object.assign(U, { tOver: { value: opts.overlay.map }, overRect: { value: new T.Vector4(...opts.overlay.rect) }, overFade: { value: opts.overlay.fade ?? 60 }, tRoadD: { value: opts.overlay.roadDist ?? null } });
  if (opts.sand) Object.assign(U, { tSand: { value: opts.sand.col }, tSandN: { value: opts.sand.nor }, sandC: { value: new T.Vector2(...opts.sand.centre) }, sandR: { value: new T.Vector2(opts.sand.r0, opts.sand.r1) } });
  const wet = !opts.overlay && !opts.sand;          // round 14: only the world splat (ST01's ground is at the texture-unit limit)
  return withAir(m, (sh) => {
    Object.assign(sh.uniforms, U);
    if (wet) Object.assign(sh.uniforms, WET, { tRefl: WATERU.tRefl, reflMatrix: WATERU.reflMatrix, reflOn: WATERU.reflOn });
    WORLDPOS(sh);
    let pars = SPLAT_GLSL, colour = 'vec3 gc = splat(vTW, vTN);', post = '';
    if (wet) {
      pars += '\nuniform float wetK, reflOn; uniform vec2 wetC, wetR; uniform sampler2D tRefl; uniform mat4 reflMatrix; float gWet = 0.0;';
      colour += `
        if (wetK > 0.0) { vec2 b = vec2(vTW.x, -vTW.z);
          gWet = wetK * (1.0 - smoothstep(wetR.x, wetR.y, distance(b, wetC))) * smoothstep(0.85, 0.97, vTN.y);
          float pud = smoothstep(0.45, 0.62, tn(b * 0.35) * 0.7 + tn(b * 1.7) * 0.3);                  // puddles where the paving dips
          gWet *= 0.75 + 0.25 * pud; gc *= mix(1.0, 0.38, gWet); }`;
    }
    if (opts.overlay) {
      pars += '\nuniform sampler2D tOver, tRoadD; uniform vec4 overRect; uniform float overFade;\n' + ROAD_GLSL;
      colour += `
        { vec2 b = vec2(vTW.x, -vTW.z), q = (b - overRect.xy) / overRect.zw;
          vec2 e = min(b - overRect.xy, overRect.xy + overRect.zw - b);
          float wo = smoothstep(0.0, overFade, min(e.x, e.y));
          // the meadow image is 0.23 m/px but flat: borrow the grass scan's light/dark and relief
          vec3 gs = texture(tCol, vec3(vec2(b.x, 1.0 - b.y), 0.0)).rgb; float det = ${TOY ? '1.0' : 'clamp(dot(gs, vec3(0.333)) / 0.22, 0.6, 1.5)'};
          vec3 ov = texture(tOver, vec2(q.x, 1.0 - q.y)${TOY ? ', 2.5' : ''}).rgb;
          // round 14: the painted beige road becomes meadow, and the dirt track is drawn from the distance to the route
          // centreline (the drive's road ribbon draws the same track beyond the station core: land.js ROAD_GLSL)
          ov = mix(ov, vec3(0.150, 0.220, 0.061), smoothstep(-0.03, 0.04, ov.r - ov.g));
          gc = mix(gc, ov * mix(1.0, det, 0.5), wo); sN *= 1.0 - 0.5 * wo; sR = mix(sR, 0.9, wo);
          vec4 dt = dirtTrack(b, texture(tRoadD, q).r * 8.0, tCol); gc = mix(gc, dt.rgb, dt.a * wo); sN *= 1.0 - dt.a * wo * 0.6; }`;
    }
    if (opts.sand) {
      pars += '\nuniform sampler2D tSand, tSandN; uniform vec2 sandC, sandR; float wSand;\n' + NOISE + RIPPLE_GLSL;
      colour += `
        { vec2 b = vec2(vTW.x, -vTW.z); wSand = 1.0 - smoothstep(sandR.x, sandR.y, distance(b, sandC) + (tfbm(b * 0.01) - 0.5) * 120.0);
          vec2 suv = vec2(vTW.x, 1.0 + vTW.z) * 0.067;
          float sl = dot(texture(tSand, suv).rgb, vec3(0.2126, 0.7152, 0.0722));
          wSand *= 1.0 - smoothstep(1.0, 6.0, rangeAt(b).r * 170.0);          // round 11: the ranges keep their rock (no ripples up the slopes)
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
    sh.fragmentShader = sh.fragmentShader.replaceAll('RE_Direct( directLight,', 'directLight.color *= gSunVis; RE_Direct( directLight,');
    if (wet) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
      if (gWet > 0.01 && reflOn > 0.5) {         // wet paving mirrors the facades and lamps (the river's reflection), drawn out by the film of water
        vec4 rp = reflMatrix * vec4(vTW, 1.0); vec2 ruv = rp.xy / rp.w; vec3 acc = texture(tRefl, ruv).rgb, mx = acc;
        for (int i = 1; i <= 6; i++) { float o = float(i) * 0.01; vec3 a = texture(tRefl, ruv + vec2(0.0, o)).rgb, c2 = texture(tRefl, ruv - vec2(0.0, o)).rgb; acc += a + c2; mx = max(mx, max(a, c2) * (1.0 - float(i) / 8.0)); }
        radiance = mix(radiance, mix(acc / 13.0, mx, 0.6), gWet);
      }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n' + pars)
      .replace('#include <map_fragment>', colour + '\ndiffuseColor.rgb = gc;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(sR, 0.72, 1.0);   // bare ground never reads wet: no sheen toward a low sun' + (wet ? '\n roughnessFactor = mix(roughnessFactor, 0.06, gWet);' : ''))
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix) + sN); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }
        if (gRB > 0.0) {                                              // round 11: ledges, outcrops and clumps on the ranges
          vec2 dh = vec2(dFdx(gRB), dFdy(gRB));
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1); normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
        }` + post);
  });
}
export const splatMaterial = (tex) => groundMaterial(tex);

/** squared Euclidean distance (texels) from each texel to the nearest texel whose mask is != v (Felzenszwalb) */
function edt(M, n, v) {
  const INF = 1e12, f = new Float64Array(n * n), d = new Float64Array(n), z = new Float64Array(n + 1), g = new Int32Array(n), row = new Float64Array(n);
  for (let q = 0; q < n * n; q++) f[q] = M[q] === v ? INF : 0;
  const pass = (get, set) => {
    for (let a = 0; a < n; a++) {
      for (let i = 0; i < n; i++) row[i] = get(a, i);
      let kk = 0; g[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < n; q++) {
        let sv = ((row[q] + q * q) - (row[g[kk]] + g[kk] * g[kk])) / (2 * q - 2 * g[kk]);
        while (sv <= z[kk]) { kk--; sv = ((row[q] + q * q) - (row[g[kk]] + g[kk] * g[kk])) / (2 * q - 2 * g[kk]); }
        kk++; g[kk] = q; z[kk] = sv; z[kk + 1] = INF;
      }
      kk = 0; for (let q = 0; q < n; q++) { while (z[kk + 1] < q) kk++; d[q] = (q - g[kk]) * (q - g[kk]) + row[g[kk]]; }
      for (let i = 0; i < n; i++) set(a, i, d[i]);
    }
  };
  pass((a, i) => f[a * n + i], (a, i, x) => { f[a * n + i] = x; });
  pass((a, i) => f[i * n + a], (a, i, x) => { f[i * n + a] = x; });
  return f;
}

/** a station's own ground, blended into the world splat outside the area it was made for */
export async function stationGround(ktx, tex, station, base, meta, origin, land = null) {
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
    const rect = [origin[0] + L.xy_min[0], origin[1] + L.xy_min[1], L.xy_size[0], L.xy_size[1]];
    // round 14: distance to the nearest route centreline over the image (0.94 m texels, 8 m full scale), for the dirt track
    // the station's own lanes are painted into the image (beige bands ~4.2 m wide, not routes): their centreline distance is
    // 2.1 m + the signed distance to the band's edge (a distance transform of the paint mask); the routes leave from their ends
    let roadDist = null;
    if (land) {
      const img = await decodePNG(new URL(meta.terrain_color.file, base)), n = 1024, k = img.w / n, M = new Uint8Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = ((n - 1 - j) * k * img.w + i * k) * img.ch; M[j * n + i] = img.data[o] - img.data[o + 1] > 6 ? 1 : 0; }
      const px = rect[2] / n, dIn = edt(M, n, 1), dOut = edt(M, n, 0), d = new Uint8Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const q = j * n + i, sd = M[q] ? -Math.sqrt(dIn[q]) * px : Math.sqrt(dOut[q]) * px;
        let au = 2.1 + sd;
        if (au > 1.5) au = Math.min(au, land.road(rect[0] + (i + 0.5) * px, rect[1] + (j + 0.5) * px).d);
        d[q] = Math.round(255 * Math.min(1, Math.max(0, au) / 8));
      }
      Object.assign(LANES, { rect, n, d });
      roadDist = new T.DataTexture(d, n, n, T.RedFormat, T.UnsignedByteType); roadDist.magFilter = roadDist.minFilter = T.LinearFilter; roadDist.needsUpdate = true; roadDist.userData.shared = true;
    }
    return groundMaterial(tex, { name: 'Färlev · 牧草和碎石路', overlay: { map, rect, fade: 60, roadDist } });
  }
  return null;
}
