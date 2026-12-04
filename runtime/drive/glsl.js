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
uniform sampler2D skyCam, skyNish;          // camera sky without the cloud layer; raw Nishita colour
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
  vec3 nish = texture(skyNish, eqUV(d)).rgb;
  float luma = dot(nish, vec3(0.2126, 0.7152, 0.0722));
  vec3 base = mix(nish, luma * cSunCol, 0.65);
  float shadow = mix(1.5, 0.4, shD);
  float dp = max(dot(d, cSunDir), 0.0);
  float lit = shadow * (pow(dp, 8.0) * 0.8 + 1.0) * (pow(dp, 3.0) * cuD * -0.6 + 1.0) * (1.0 - 0.35 * cuD * cuD);
  return (base * lit + nish * 0.45 + cFloor) * cStrength;           // round 7: skylight fill under the cloud
}
vec3 skyRadiance(vec3 d){
  vec3 clear = texture(skyCam, eqUV(d)).rgb;
  float dens; vec3 cl = cloudLayer(d, clear, dens);
  vec3 c = mix(clear, cl, dens);
  if (beijing > 0.0) {
    vec3 nish = texture(skyNish, eqUV(d)).rgb;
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
uniform float fExt, fH, fG, fScale, fSunK, fAmbK; uniform vec3 fAlbedo, fSunCol, fAmb, fBoxMin, fBoxMax, fSunDir;
float fDepth(float z0, float dz, float len){                      // integral of exp(-z/H) ds along the segment
  float k = dz / max(len, 1e-3);
  if (abs(k) < 1e-4) return len * exp(-z0 / fH);
  return fH / k * (exp(-z0 / fH) - exp(-(z0 + dz) / fH));
}
void airSegmentV(vec3 cam, vec3 p, float sunVis, out vec3 T, out vec3 L);
void airSegment(vec3 cam, vec3 p, out vec3 T, out vec3 L){ airSegmentV(cam, p, 1.0, T, L); }
// sunVis: fraction of the segment that sees the sun (shade under a canopy scatters no sunlight in Cycles)
void airSegmentV(vec3 cam, vec3 p, float sunVis, out vec3 T, out vec3 L){
  vec3 dv = p - cam; float len = length(dv); vec3 d = dv / max(len, 1e-4);
  vec3 inv = 1.0 / (abs(d) + 1e-6) * sign(d + 1e-7);
  vec3 t0 = (fBoxMin - cam) * inv, t1 = (fBoxMax - cam) * inv;
  float tin = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), max(min(t0.z, t1.z), 0.0));
  float tout = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), min(max(t0.z, t1.z), len));
  T = vec3(1.0); L = vec3(0.0);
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
  L = (1.0 - T) * (fSunCol * sunT * hg * fSunK * sunVis + fAmb * fAmbK);
}
`;
