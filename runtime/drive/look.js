/* Round 14 · the look per phase of the sun clock, toward the concept targets (审计/效果图/目标): a clean, saturated
   sky with haze only in the distance, and a photographic grade (black level, contrast, warmth) per phase.
   Applied on top of the physically based sky and air (sky.js, glsl.js) and the AgX view transform (render.js), so
   one table moves every hero camera and every road at once.
   sky:   sky     how much of the clear sky's colour comes from the gradient below (its brightness stays as rendered)
          zl      brightness at the zenith relative to the horizon (a deeper sky overhead)
          hexp    how fast the horizon colour gives way to the zenith's (higher: a thinner horizon band)
          zen/hor/sun  colours (unit luminance) at the zenith, at the horizon toward the sun, and around the sun (weighted by sunw)
          away    the horizon's colour away from the sun
          lum     the clear sky's brightness against the land (Cycles' sky outshone the sunlit ground; AgX bleached it)
          cov     thins the cloud cover (noise threshold offset); clouds: their brightness (the dimmed layer read as overcast)
   air:   near    metres of clear air in front of the camera before the haze starts (haze only in the distance)
          ext     multiplier on the haze extinction
   grade: sat     scene-linear saturation before the view transform
          con     S-curve contrast after the view transform (display space, 0 = none)
          blk     black point (display values below it go to black; lifted AgX shadows read grey)
          sh/hi   split toning: tint of the shadows / of the highlights
          vig     vignette strength at the corners
   city:  lights  lit floors, lamps and their streaks on the river (world.js, water.js)
   peaks: alpen   alpenglow on the high snow of Yunnan's backdrop; mist: mist in its valleys (world.js backdropLook) */
export const PHASE_LOOK = [
  /* 0 dawn      */ { lights: 0.0, alpen: 1.0, mist: 0.85, sky: 0.85, lum: 0.55, cov: 0.04, zl: 0.55, hexp: 3, sunw: 0.8, zen: [0.46, 1.00, 2.58], hor: [1.50, 0.88, 0.70], away: [0.95, 0.92, 1.25], sun: [1.90, 0.85, 0.40], clouds: 1.2, near: 160, ext: 0.75, gsat: 1.12, con: 0.30, blk: 0.030, sh: [0.94, 0.99, 1.10], hi: [1.07, 1.00, 0.95], vig: 0.20 },
  /* 1 noon      */ { lights: 0.0, alpen: 0.0, mist: 0.2, sky: 0.9, lum: 0.42, cov: 0.04, zl: 0.6, hexp: 3, sunw: 0.0, zen: [0.30, 0.98, 3.20], hor: [0.55, 1.04, 1.85], away: [0.55, 1.04, 1.85], sun: [1.00, 1.00, 1.00], clouds: 1.4, near: 220, ext: 0.7, gsat: 1.14, con: 0.30, blk: 0.028, sh: [0.95, 1.00, 1.07], hi: [1.04, 1.01, 0.96], vig: 0.18 },
  /* 2 dusk      */ { lights: 0.25, alpen: 0.6, mist: 0.35, sky: 0.8, lum: 0.6, cov: 0.03, zl: 0.5, hexp: 3, sunw: 0.9, zen: [0.57, 1.01, 2.12], hor: [1.50, 0.91, 0.48], away: [0.92, 0.9, 1.35], sun: [1.97, 0.79, 0.20], clouds: 1.15, near: 160, ext: 0.75, gsat: 1.14, con: 0.30, blk: 0.030, sh: [0.93, 0.98, 1.10], hi: [1.08, 1.00, 0.90], vig: 0.22 },
  /* 3 night     */ { lights: 1.0, alpen: 0.0, mist: 0.2, sky: 0.0, lum: 1.0, cov: 0.0, zl: 1.0, hexp: 3, sunw: 0.0, zen: [1, 1, 1], hor: [1, 1, 1], away: [1, 1, 1], sun: [1, 1, 1], clouds: 1.0, near: 0, ext: 1.0, gsat: 1.05, con: 0.20, blk: 0.020, sh: [0.95, 1.00, 1.08], hi: [1.04, 1.00, 0.96], vig: 0.20 },
  /* 4 afternoon */ { lights: 0.0, alpen: 0.0, mist: 0.15, sky: 0.9, lum: 0.42, cov: 0.07, zl: 0.6, hexp: 3, sunw: 0.2, zen: [0.32, 0.99, 3.06], hor: [0.55, 1.04, 1.85], away: [0.55, 1.04, 1.85], sun: [1.30, 1.00, 0.70], clouds: 1.5, near: 220, ext: 0.65, gsat: 1.14, con: 0.30, blk: 0.028, sh: [0.95, 1.00, 1.07], hi: [1.05, 1.01, 0.95], vig: 0.18 },
  /* 5 blue hour */ { lights: 1.0, alpen: 0.25, mist: 0.3, sky: 0.75, lum: 0.85, cov: 0.02, zl: 0.6, hexp: 3, sunw: 0.9, zen: [0.32, 0.93, 3.40], hor: [1.09, 0.93, 1.43], away: [0.7, 0.85, 1.9], sun: [2.20, 0.70, 0.45], clouds: 1.0, near: 120, ext: 0.8, gsat: 1.10, con: 0.28, blk: 0.025, sh: [0.92, 0.98, 1.12], hi: [1.10, 1.00, 0.88], vig: 0.22 },
];
const lerp = (a, b, t) => a + (b - a) * t;
/** the look of phases a, b mixed by t (numbers and triples lerped) */
export function lookOf(a, b, t) {
  const A = PHASE_LOOK[a] ?? PHASE_LOOK[2], B = PHASE_LOOK[b] ?? PHASE_LOOK[2], o = {};
  for (const k of Object.keys(A)) o[k] = Array.isArray(A[k]) ? A[k].map((v, i) => lerp(v, B[k][i], t)) : lerp(A[k], B[k], t);
  return o;
}
