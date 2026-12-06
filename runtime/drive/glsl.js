/* Shared GLSL: Blender's noise, the sky with its cloud layer, and the height-fog volume.
   Everything is in Blender world axes (x east, y north, z up); three.js world (x, y, z)
   maps to Blender (x, -z, y). */

// Cycles' Perlin noise (intern/cycles/kernel/svm/noise.h, Blender 4.5): Jenkins lookup3 hash,
// gradient table of 12 edges, quintic fade, 0.9820 output scale, and the fBm of the Noise
// Texture node (normalised, lacunarity 2, distortion 0). Same input → same value as Blender.
export const NOISE = /* glsl */`
uint bRot(uint x, uint k){ return (x << k) | (x >> (32u - k)); }
uint bHash3(uint kx, uint ky, uint kz){
  uint a = 0xdeadbeefu + (3u << 2u) + 13u, b = a, c = a;
  c += kz; b += ky; a += kx;
  c ^= b; c -= bRot(b, 14u); a ^= c; a -= bRot(c, 11u); b ^= a; b -= bRot(a, 25u);
  c ^= b; c -= bRot(b, 16u); a ^= c; a -= bRot(c, 4u);  b ^= a; b -= bRot(a, 14u);
  c ^= b; c -= bRot(b, 24u);
  return c;
}
float bGrad3(uint h, float x, float y, float z){
  uint hh = h & 15u; float u = hh < 8u ? x : y; float vt = (hh == 12u || hh == 14u) ? x : z; float v = hh < 4u ? y : vt;
  return ((hh & 1u) != 0u ? -u : u) + ((hh & 2u) != 0u ? -v : v);
}
float bFade(float t){ return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float bPerlin3(vec3 p){
  vec3 fl = floor(p); vec3 f = p - fl; ivec3 I = ivec3(fl);
  uint X = uint(I.x), Y = uint(I.y), Z = uint(I.z);
  float u = bFade(f.x), v = bFade(f.y), w = bFade(f.z);
  float n000 = bGrad3(bHash3(X, Y, Z), f.x, f.y, f.z),            n100 = bGrad3(bHash3(X + 1u, Y, Z), f.x - 1.0, f.y, f.z);
  float n010 = bGrad3(bHash3(X, Y + 1u, Z), f.x, f.y - 1.0, f.z),  n110 = bGrad3(bHash3(X + 1u, Y + 1u, Z), f.x - 1.0, f.y - 1.0, f.z);
  float n001 = bGrad3(bHash3(X, Y, Z + 1u), f.x, f.y, f.z - 1.0),  n101 = bGrad3(bHash3(X + 1u, Y, Z + 1u), f.x - 1.0, f.y, f.z - 1.0);
  float n011 = bGrad3(bHash3(X, Y + 1u, Z + 1u), f.x, f.y - 1.0, f.z - 1.0), n111 = bGrad3(bHash3(X + 1u, Y + 1u, Z + 1u), f.x - 1.0, f.y - 1.0, f.z - 1.0);
  return 0.9820 * mix(mix(mix(n000, n100, u), mix(n010, n110, u), v), mix(mix(n001, n101, u), mix(n011, n111, u), v), w);
}
// Noise Texture node, 3D, integer detail, normalised: Fac in [0, 1]
float bNoise3(vec3 p, float scale, int detail, float rough){
  p *= scale; float fs = 1.0, amp = 1.0, maxamp = 0.0, sum = 0.0;
  for (int i = 0; i <= 8; i++) { if (i > detail) break; sum += bPerlin3(fs * p) * amp; maxamp += amp; amp *= rough; fs *= 2.0; }
  return 0.5 * sum / maxamp + 0.5;
}
`;

// Equirect lookup in the convention of tools/export_drive_env.py
export const EQ = /* glsl */`
vec2 eqUV(vec3 d){ return vec2(0.5 + atan(-d.y, d.x) * 0.15915494, 0.5 + asin(clamp(d.z, -1.0, 1.0)) * 0.31830989); }
`;

// The sky a camera or glossy ray sees: clear sky (camera pano) + the procedural cloud layer of
// tools/build_cloud_layer.py, + the Beijing dusk override, + the sun disc. d: Blender direction.
export const SKY = /* glsl */`
uniform sampler2D skyCam, skyNish, skyCamB, skyNishB; uniform float skyMix;   // camera sky without the cloud layer; raw Nishita colour; a second phase mixed in by skyMix (round 9)
uniform vec3 cSunDir, cSunCol, cFloor, sunDir, sunDiscCol; uniform float cStrength, cOn, beijing, sunDiscCos;
uniform vec4 skyLk, skyLk2; uniform vec3 skyZen, skyHor, skySunC, skyHorAway;        // round 14 (look.js): (blend, zenith luminance, horizon exponent, sun warmth); chroma at the zenith, horizon, toward the sun
${EQ}
vec3 cloudLayer(vec3 d, vec3 clear, out float density){
  float zc = d.z + 0.15;                                      // round 7: no streaks at the horizon
  vec3 cu = vec3(d.x / zc, d.y / zc, 0.0) * 1.5;
  float cuD = clamp((bNoise3(cu, 0.6, 5, 0.55) - 0.50 - skyLk2.y) / 0.10, 0.0, 1.0);        // round 14: skyLk2.y thins the cover (look.js)
  float shD = clamp((bNoise3(cu + cSunDir * 0.35, 0.6, 5, 0.55) - 0.46) / 0.16, 0.0, 1.0);
  vec3 ci = vec3(d.x / zc, d.y / zc, 0.0) * 8.0 * vec3(0.55, 1.5, 1.0);
  float cr = cos(2.0943951), sr = sin(2.0943951);
  ci = vec3(cr * ci.x - sr * ci.y, sr * ci.x + cr * ci.y, ci.z);
  float ciD = clamp((bNoise3(ci, 0.35, 3, 0.6) - 0.55 - skyLk2.y * 0.5) / 0.2, 0.0, 1.0) * 0.30;
  float cov = 1.0 - (1.0 - cuD) * (1.0 - ciD);
  density = cov * smoothstep(0.02, 0.12, d.z) * cOn;
  vec3 nish = mix(texture(skyNish, eqUV(d)).rgb, texture(skyNishB, eqUV(d)).rgb, skyMix);
  float luma = dot(nish, vec3(0.2126, 0.7152, 0.0722));
  vec3 base = mix(nish, luma * cSunCol, 0.65);
  float shadow = mix(1.5, 0.4, shD);
  float dp = max(dot(d, cSunDir), 0.0);
  float lit = shadow * (pow(dp, 8.0) * 0.8 + 1.0) * (pow(dp, 3.0) * cuD * -0.6 + 1.0) * (1.0 - 0.35 * cuD * cuD);
  return (base * lit + nish * 0.45 + cFloor) * cStrength;           // round 7: skylight fill under the cloud
}
vec3 skyRadiance(vec3 d){
  vec3 clear = mix(texture(skyCam, eqUV(d)).rgb, texture(skyCamB, eqUV(d)).rgb, skyMix);
  if (skyLk.x > 0.0) {   // round 14: the clear sky's brightness as rendered, its colour from the phase's gradient (a clean, saturated sky)
    float l = dot(clear, vec3(0.2126, 0.7152, 0.0722)), f = pow(1.0 - clamp(d.z, 0.0, 1.0), skyLk.z);
    float az = clamp(dot(normalize(d.xy + 1e-5), normalize(sunDir.xy + 1e-5)) * 0.5 + 0.5, 0.0, 1.0);       // the horizon warm toward the sun only
    vec3 ch = mix(skyZen, mix(skyHorAway, skyHor, az * az), f); ch = mix(ch, skySunC, pow(max(dot(d, sunDir), 0.0), 5.0) * skyLk.w * (0.4 + 0.6 * f));
    clear = mix(clear, ch * l * mix(skyLk.y, 1.0, f) * skyLk2.x, skyLk.x);               // skyLk2.x: the sky's brightness against the land
  }
  float dens; vec3 cl = cloudLayer(d, clear, dens);
  vec3 c = mix(clear, cl, dens);
  if (beijing > 0.0) {
    vec3 nish = mix(texture(skyNish, eqUV(d)).rgb, texture(skyNishB, eqUV(d)).rgb, skyMix);
    c = mix(c, nish * vec3(0.46, 0.63, 0.88) * 0.075 + vec3(0.3, 0.43, 0.59) * 0.44, beijing);
  }
  if (sunDiscCos < 1.0 && d.z > -0.01) c += sunDiscCol * smoothstep(sunDiscCos, mix(sunDiscCos, 1.0, 0.25), dot(d, sunDir)) * (1.0 - dens * 0.9);
  return c;
}
`;

// Blender's 'Atmosphere · height falloff' box: Volume Scatter, density ext * exp(-z / H) (x colour,
// so warm light scatters more), anisotropy g, single scattering of sun + sky. Returns
// (transmittance, in-scattered radiance) for the segment from the camera to world point p.
export const AIR = /* glsl */`
uniform float fExt, fH, fG, fScale, fSunK, fAmbK, fNear; uniform vec3 fTint, fAlbedo, fSunCol, fAmb, fBoxMin, fBoxMax, fSunDir;
float fDepth(float z0, float dz, float len){                      // integral of exp(-z/H) ds along the segment
  float k = dz / max(len, 1e-3);
  if (abs(k) < 1e-4) return len * exp(-z0 / fH);
  return fH / k * (exp(-z0 / fH) - exp(-(z0 + dz) / fH));
}
vec3 gAirSat;                                                   // in-scattered radiance of a fully hazed ray (set by airSegmentV)
void airSegmentV(vec3 cam, vec3 p, float sunVis, out vec3 T, out vec3 L);
void airSegment(vec3 cam, vec3 p, out vec3 T, out vec3 L){ airSegmentV(cam, p, 1.0, T, L); }
// sunVis: fraction of the segment that sees the sun (shade under a canopy scatters no sunlight in Cycles)
void airSegmentV(vec3 cam, vec3 p, float sunVis, out vec3 T, out vec3 L){
  vec3 dv = p - cam; float len = length(dv); vec3 d = dv / max(len, 1e-4);
  vec3 inv = 1.0 / (abs(d) + 1e-6) * sign(d + 1e-7);
  vec3 t0 = (fBoxMin - cam) * inv, t1 = (fBoxMax - cam) * inv;
  float tin = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), max(min(t0.z, t1.z), 0.0));
  float tout = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), min(max(t0.z, t1.z), len));
  T = vec3(1.0); L = vec3(0.0); gAirSat = fAmb * fAmbK * fTint;
  tin = max(tin, min(fNear, tout));                              // round 14: clear air for the first fNear metres (haze only in the distance)
  if (tout <= tin) return;
  vec3 a = cam + d * tin; float seg = tout - tin;
  float tau = fExt * fScale * fDepth(a.z, d.z * seg, seg);
  T = exp(-tau * fAlbedo);
  float zm = max(a.z + d.z * seg * 0.5, -10.0);
  vec3 sunT = exp(-fExt * fScale * fAlbedo * fH * exp(-zm / fH) / max(fSunDir.z, 0.035));
  float g = fG, ct = dot(d, fSunDir);
  float hg = (1.0 - g * g) / (12.5663706 * pow(max(1.0 + g * g - 2.0 * g * ct, 1e-4), 1.5));
  // fSunK / fAmbK: calibration against Cycles (which adds volume bounces and light reflected from the
  // ground into the haze); fitted on the hero frames, see 审计/第七轮
  // fTint: the region's haze colour (round 9: Yunnan blue, Egypt amber); 1 on the hero cameras
  gAirSat = (fSunCol * sunT * hg * fSunK * sunVis + fAmb * fAmbK) * fTint;
  L = (1.0 - T) * gAirSat;
}
// Round 9 · rooms. Each station is a room walled by ranges (land.js relief). Two additions to the air:
//  roomHaze(p)  what the ranges cannot hide (the 400-630 m Pudong towers above a 170 m range) fades in
//               haze: extinction roomK per metre (growing with distance) beyond roomM of how far p lies outside the camera's
//               room (terrain/roomatlas.png: [rooms 1-4 | rooms 5-7 | region], 8 m units; weights per room
//               set each frame by the camera)
//  banks        two fog banks (ellipsoidal Gaussians) at the passes nearest the camera, where the sky,
//               light and grade change from one station to the next
uniform sampler2D tRoom; uniform vec4 roomWA, roomWB, roomWC, roomWD; uniform float roomK, roomM;
// the sky as drawn (clear sky, cloud layer and the air in front of it), per phase: 48 azimuths x 16 elevations
// (0-37.5 deg, RGBE) in rows 160-175 of the room atlas (sky.js reads it back from the reflection sky, rooms.js
// writes it); skyPhT = (phase A, phase B, blend). What the room haze hides dissolves into the sky behind it,
// not into a flat haze colour (a fully hazed tower or crest against the sky still read as a silhouette)
uniform vec3 skyPhT;
vec3 skyTexel(float ph, int c, int r){ vec4 t = texelFetch(tRoom, ivec2(int(ph) * 48 + c, 160 + r), 0); return t.rgb * (255.0 / 256.0) * exp2(t.a * 255.0 - 128.0); }
vec3 skyTab(float ph, float f, float g){
  int c0 = int(floor(f)) % 48, c1 = (c0 + 1) % 48, r0 = int(floor(g)), r1 = min(r0 + 1, 15); float w = fract(f), v = g - floor(g);
  return mix(mix(skyTexel(ph, c0, r0), skyTexel(ph, c1, r0), w), mix(skyTexel(ph, c0, r1), skyTexel(ph, c1, r1), w), v);
}
vec3 skyBehind(vec3 cam, vec3 p){
  vec3 d = normalize(p - cam);
  float f = (0.5 + atan(-d.y, d.x) * 0.15915494) * 48.0, g = clamp(degrees(asin(clamp(d.z, -1.0, 1.0))) / 2.5, 0.0, 15.0);
  return mix(skyTab(skyPhT.x, f, g), skyTab(skyPhT.y, f, g), skyPhT.z);
}
vec4 roomAtlas(vec2 b, float tile){                                  // b: Blender x, y
  vec2 uv = vec2((b.x + 1792.0) / 3584.0, (b.y + 1280.0) / 2560.0);
  uv = clamp(uv, vec2(0.75 / 224.0, 0.5 / 160.0), vec2(1.0 - 0.75 / 224.0, 1.0 - 0.5 / 160.0));
  return texture(tRoom, vec2((uv.x + tile) / 4.0, uv.y * (160.0 / 176.0)));     // rows 160-175: the sky tables; tile 3 (round 11): the ranges' long shadows
}
uniform vec4 bankA, bankB; uniform vec3 bankS; uniform vec2 bankRho; uniform vec3 bankSun[4], bankAmb[4];
float roomHaze(vec3 p){
  if (abs(p.x) > 1900.0 || abs(p.y) > 1400.0) return 1.0;          // beyond the world (ST03's far peaks, ST04's corner-tower card)
  vec4 a = roomAtlas(p.xy, 0.0), b = roomAtlas(p.xy, 1.0);
  // outside the camera's room (A, B: its weights) and outside the room the road leads to (C, D)
  float D = min(dot(a, roomWA) + dot(b, roomWB), dot(a, roomWC) + dot(b, roomWD)) * 2040.0;
  float e = max(0.0, D - roomM);
  return exp(-roomK * e * (1.0 + e / 300.0));                     // thickens with distance: the far room fades, its edge barely
}
float erfA(float x){ float x2 = x * x; return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + 0.147 * x2) / (1.0 + 0.147 * x2))); }
// optical depth of a bank (centre c.xyz, heading c.w: its x axis along the road; density rho; radii bankS (along,
// across, vertical)) along cam → p; side: where the ray passes closest to the centre, -1 (before the crest) .. 1 (after)
float bankTau(vec3 cam, vec3 p, vec4 c, float rho, out float side){
  side = 0.0; if (rho <= 0.0) return 0.0;
  float ch = cos(c.w), sh = sin(c.w);
  vec3 ca = cam - c.xyz, cp = p - c.xyz;
  ca = vec3(ch * ca.x + sh * ca.y, -sh * ca.x + ch * ca.y, ca.z); cp = vec3(ch * cp.x + sh * cp.y, -sh * cp.x + ch * cp.y, cp.z);
  vec3 a = ca / bankS, b = cp / bankS, d = b - a; float ls = length(d);
  if (ls < 1e-4) return 0.0;
  vec3 u = d / ls; float tc = -dot(a, u); float q2 = max(dot(a, a) - tc * tc, 0.0);
  float s = 0.70710678;
  float I = 1.2533141 * exp(-0.5 * q2) * (erfA((ls - tc) * s) - erfA(-tc * s));      // ∫ exp(-|q|²/2) in scaled units
  side = clamp((a + u * clamp(tc, 0.0, ls)).x, -1.5, 1.5) / 1.5;
  return rho * I * length(p - cam) / ls;
}
// the veils' transmittance along cam → p and what they scatter in: each half in the light on its side of the pass
// (forward scattering toward the sun, so a veil against the low sun glows)
float banksLit(vec3 cam, vec3 p, out vec3 col){
  float sa, sb, ta = bankTau(cam, p, bankA, bankRho.x, sa), tb = bankTau(cam, p, bankB, bankRho.y, sb);
  vec3 d = normalize(p - cam); float ct = dot(d, fSunDir), g = 0.55;
  float hg = (1.0 - g * g) / (12.5663706 * pow(max(1.0 + g * g - 2.0 * g * ct, 1e-4), 1.5));
  float ka = smoothstep(-0.8, 0.8, sa), kb = smoothstep(-0.8, 0.8, sb);
  vec3 ca = mix(bankSun[0], bankSun[1], ka) * hg * fSunK * 0.8 + mix(bankAmb[0], bankAmb[1], ka) * fAmbK * 1.15;
  vec3 cb = mix(bankSun[2], bankSun[3], kb) * hg * fSunK * 0.8 + mix(bankAmb[2], bankAmb[3], kb) * fAmbK * 1.15;
  float w = ta + tb; col = w > 1e-5 ? (ca * ta + cb * tb) / w * fTint : gAirSat;
  return exp(-w);
}
float banks(vec3 cam, vec3 p){ float s0, s1; return exp(-bankTau(cam, p, bankA, bankRho.x, s0) - bankTau(cam, p, bankB, bankRho.y, s1)); }
`;

// Round 11 · the land beyond the world (farland.js) and the world's last 250 m before its edge share one colour, so
// from the air the world runs on into the far land with no line. b: Blender x, y; z: height; scan: a scanned surface's
// luminance there (detail at the same texel scale as the ground). Needs roomAtlas (the region tint at the edge).
export const FAR_GLSL = /* glsl */`
float fh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(fh(i), fh(i + vec2(1, 0)), f.x), mix(fh(i + vec2(0, 1)), fh(i + vec2(1, 1)), f.x), f.y); }
float ffbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += fn(p) * a; p = p * 2.03 + 1.7; a *= 0.5; } return s / 0.9375; }
vec3 farPal(float a){                                        // azimuth (rad, 0 east, ccw) → the land's colour that way
  vec3 c[8]; c[0] = vec3(0.15, 0.22, 0.08); c[1] = vec3(0.34, 0.22, 0.09); c[2] = vec3(0.13, 0.21, 0.09); c[3] = vec3(0.46, 0.33, 0.17);
  c[4] = vec3(0.55, 0.41, 0.24); c[5] = vec3(0.27, 0.24, 0.11); c[6] = vec3(0.16, 0.20, 0.12); c[7] = c[0];
  float f = fract(a / 6.2831853 + 1.0) * 7.0; int i = int(floor(f)); float t = smoothstep(0.0, 1.0, fract(f));
  vec3 A = c[0], B = c[1];
  for (int k = 0; k < 7; k++) if (k == i) { A = c[k]; B = c[k + 1]; }
  return mix(A, B, t);
}
vec3 farColor(vec2 b, float z, float scan){
  vec2 e = clamp(b, vec2(-1792.0, -1280.0), vec2(1792.0, 1280.0)); float d = length(b - e);
  vec3 near = roomAtlas(e, 2.0).rgb * 2.0 * vec3(0.27, 0.27, 0.13);        // the region's ground at the edge (as bright as the splat's)
  vec3 c = mix(near, farPal(atan(b.y, b.x)), smoothstep(200.0, 3500.0, d));
  // patchwork: fields in cells of ~90-180 m (crisp edges, each its own shade), clumps of wood, all softening with distance
  vec2 q = b / mix(110.0, 260.0, fn(b / 1500.0)) + vec2(ffbm(b / 600.0), ffbm(b / 600.0 + 3.0)) * 1.6 + vec2(ffbm(b / 180.0), ffbm(b / 180.0 + 5.0)) * 0.5;   // round 14: warped, not a grid of tiles
  float field = fh(floor(q)), edgeF = smoothstep(0.0, 0.06, min(min(fract(q.x), 1.0 - fract(q.x)), min(fract(q.y), 1.0 - fract(q.y))));
  float woods = smoothstep(0.46, 0.62, ffbm(b / 700.0 + 7.0)) + smoothstep(0.6, 0.75, ffbm(b / 60.0 + 1.0)) * 0.5;
  float arid = smoothstep(0.25, 0.4, c.r - c.g);
  c *= mix(0.86 + 0.28 * field, 1.0, arid * 0.7) * mix(0.93, 1.0, edgeF) * (0.8 + 0.4 * ffbm(b / 90.0 + 2.0));
  c = mix(c, vec3(0.04, 0.07, 0.035), clamp(woods, 0.0, 1.0) * 0.65 * (1.0 - arid));
  c *= mix(1.0, clamp(scan, 0.7, 1.35), 0.6);
  c = mix(c, vec3(0.7, 0.7, 0.72), smoothstep(850.0, 1150.0, z + (ffbm(b / 220.0) - 0.5) * 220.0) * smoothstep(1.2, 1.9, atan(b.y, b.x)) * (1.0 - smoothstep(1.9, 2.4, atan(b.y, b.x))));   // snow on the far northern ranges
  return c;
}`;
