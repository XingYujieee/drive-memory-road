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
${EQ}
vec3 cloudLayer(vec3 d, vec3 clear, out float density){
  float zc = d.z + 0.15;                                      // round 7: no streaks at the horizon
  vec3 cu = vec3(d.x / zc, d.y / zc, 0.0) * 1.5;
  float cuD = clamp((bNoise3(cu, 0.6, 5, 0.55) - 0.50) / 0.10, 0.0, 1.0);
  float shD = clamp((bNoise3(cu + cSunDir * 0.35, 0.6, 5, 0.55) - 0.46) / 0.16, 0.0, 1.0);
  vec3 ci = vec3(d.x / zc, d.y / zc, 0.0) * 8.0 * vec3(0.55, 1.5, 1.0);
  float cr = cos(2.0943951), sr = sin(2.0943951);
  ci = vec3(cr * ci.x - sr * ci.y, sr * ci.x + cr * ci.y, ci.z);
  float ciD = clamp((bNoise3(ci, 0.35, 3, 0.6) - 0.55) / 0.2, 0.0, 1.0) * 0.30;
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
uniform float fExt, fH, fG, fScale, fSunK, fAmbK; uniform vec3 fTint, fAlbedo, fSunCol, fAmb, fBoxMin, fBoxMax, fSunDir;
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
  uv = clamp(uv, vec2(0.5 / 224.0, 0.5 / 160.0), vec2(1.0 - 0.5 / 224.0, 1.0 - 0.5 / 160.0));
  return texture(tRoom, vec2((uv.x + tile) / 3.0, uv.y * (160.0 / 176.0)));     // rows 160-175: the sky tables
}
uniform vec4 bankA, bankB; uniform vec3 bankS; uniform vec2 bankRho;
float roomHaze(vec3 p){
  if (abs(p.x) > 1900.0 || abs(p.y) > 1400.0) return 1.0;          // beyond the world (ST03's far peaks, ST04's corner-tower card)
  vec4 a = roomAtlas(p.xy, 0.0), b = roomAtlas(p.xy, 1.0);
  // outside the camera's room (A, B: its weights) and outside the room the road leads to (C, D)
  float D = min(dot(a, roomWA) + dot(b, roomWB), dot(a, roomWC) + dot(b, roomWD)) * 2040.0;
  float e = max(0.0, D - roomM);
  return exp(-roomK * e * (1.0 + e / 300.0));                     // thickens with distance: the far room fades, its edge barely
}
float erfA(float x){ float x2 = x * x; return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + 0.147 * x2) / (1.0 + 0.147 * x2))); }
// optical depth of a bank (centre c.xyz, density rho; radii bankS (horizontal, horizontal, vertical)) along cam → p
float bankTau(vec3 cam, vec3 p, vec4 c, float rho){
  if (rho <= 0.0) return 0.0;
  vec3 a = (cam - c.xyz) / bankS, b = (p - c.xyz) / bankS, d = b - a; float ls = length(d);
  if (ls < 1e-4) return 0.0;
  vec3 u = d / ls; float tc = -dot(a, u); float q2 = max(dot(a, a) - tc * tc, 0.0);
  float s = 0.70710678;
  float I = 1.2533141 * exp(-0.5 * q2) * (erfA((ls - tc) * s) - erfA(-tc * s));      // ∫ exp(-|q|²/2) in scaled units
  return rho * I * length(p - cam) / ls;
}
float banks(vec3 cam, vec3 p){ return exp(-bankTau(cam, p, bankA, bankRho.x) - bankTau(cam, p, bankB, bankRho.y)); }
`;
