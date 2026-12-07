/* Round 16 pilot · the "toy" look (?style=toy): a cozy, hand-made storybook world instead of the photographic one.
   Everything here is a render-side switch; physics, roads, collisions, galleries and the clock are untouched.

   · textures read as painted colour: base colour sampled from a coarse mip (the photo grain goes, the patchwork stays),
     normal maps nearly flat, everything matte (no wet-plastic speculars)
   · the world bends away from the camera ("rolling log" horizon): near things sit up, the far distance drops behind the
     curve, so the eye stays on the road and the station ahead
   · the grade (render.js) lifts the shadows, softens the contrast and warms the colour; the chase camera rides higher

   All shader edits are made to three's shared chunks before anything compiles, so every lit material, the instanced
   vegetation and the ground take them without a per-material hook. Shadow and directional-light passes use an
   orthographic camera and are not bent (the shadows are looked up in unbent world space, which matches). */
import * as T from 'three';

export const TOY = new URLSearchParams(location.search).get('style') === 'toy';

/** knobs (window.__drive.toy for tuning live) */
export const TOYK = {
  bend: { value: 1 / 1800 },        // metres of drop per metre² of distance (1/1800: 10 m at 135 m, 50 m at 300 m)
  bendMax: { value: 420 },          // beyond this the drop stops growing (the far ranges stay on the horizon line)
  mip: 4.5,                         // base-colour mip bias (≈ 1/22 of the texture's detail)
  flat: 0.15,                       // normal-map strength kept
  matte: 0.75,                      // roughness pulled toward 0.92 by this much
};

function patch(name, from, to) {
  const s = T.ShaderChunk[name];
  if (!s.includes(from)) { console.warn('[toy] chunk changed:', name); return; }
  T.ShaderChunk[name] = s.replace(from, to);
}

if (TOY) {
  const F = (x) => x.toFixed(3);
  // painted colour: rgb from a coarse mip, alpha (leaf cut-outs) from the full one
  patch('map_fragment', 'vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
    `vec4 sampledDiffuseColor = texture2D( map, vMapUv ); sampledDiffuseColor.rgb = texture2D( map, vMapUv, ${F(TOYK.mip)} ).rgb;`);
  patch('normal_fragment_maps', 'mapN.xy *= normalScale;', `mapN.xy *= normalScale * ${F(TOYK.flat)};`);
  patch('roughnessmap_fragment', 'roughnessFactor *= texelRoughness.g;',
    `roughnessFactor *= texelRoughness.g;\n#endif\nroughnessFactor = mix( roughnessFactor, 0.92, ${F(TOYK.matte)} );\n#ifdef USE_ROUGHNESSMAP`);
  patch('metalnessmap_fragment', 'metalnessFactor *= texelMetalness.b;', 'metalnessFactor *= texelMetalness.b * 0.3;');
  // the curved world, in view space (x right, z toward the viewer): perspective views only
  patch('project_vertex', 'gl_Position = projectionMatrix * mvPosition;', `if ( projectionMatrix[2][3] != 0.0 ) {   // perspective only (depth materials have no isOrthographic)
  float toyD = min( length( mvPosition.xz ), ${F(TOYK.bendMax.value)} );
  mvPosition.y -= toyD * toyD * ${(TOYK.bend.value).toExponential(4)};
}
gl_Position = projectionMatrix * mvPosition;`);
}
