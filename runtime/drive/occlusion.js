/* Sky occlusion from above. Cycles' sky light is blocked by canopies, roofs and arcades; three's
   light probe and environment light reach everything, so shaded streets (ST05 under the plane
   trees, ST04 under the ginkgos) came out 2-3x too bright. A top-down height map of the scene
   around the focus (orthographic, rendered when the focus moves or a station changes LOD) gives,
   per shaded point, how much of the area above it is covered; the sky terms (diffuse probe and
   reflections) are scaled by the open fraction. Ground and water cast nothing here. */
import * as T from 'three';

export const OCC = { occTex: { value: null }, occMat: { value: new T.Matrix4() }, occOn: { value: 0 }, occFloor: { value: 0.3 } };

export function patchOcclusion() {
  const C = T.ShaderChunk;
  const pars = `
    uniform sampler2D occTex; uniform mat4 occMat; uniform float occOn, occFloor;
    float skyOpen(vec3 w){
      if (occOn < 0.5) return 1.0;
      vec4 q = occMat * vec4(w, 1.0); vec2 uv = q.xy * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
      float c = 0.0; vec2 px = vec2(1.0) / vec2(textureSize(occTex, 0));
      for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
        float h = texture(occTex, uv + vec2(float(i), float(j)) * px * 2.0).r;
        c += smoothstep(0.6, 2.5, h - w.y);
      }
      return mix(1.0, occFloor, c / 25.0);
    }
    // a top-down height map says nothing about walls: every facade point is 'under' its own roof.
    // Occlusion applies to surfaces that face up (ground, roofs under a canopy), little to walls.
    float skyOpenN(vec3 w, vec3 nView){
      float up = inverseTransformDirection(nView, viewMatrix).y;
      return mix(1.0, skyOpen(w), mix(0.25, 1.0, smoothstep(0.25, 0.75, up)));
    }`;
  C.lights_pars_begin = C.lights_pars_begin + '\n#ifdef USE_FOG\n#define HAS_SKYOPEN\n' + pars + '\n#endif\n';
  C.lights_fragment_begin = C.lights_fragment_begin.replace(
    'irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );',
    `#ifdef USE_FOG
      irradiance += getLightProbeIrradiance( lightProbe, geometryNormal ) * skyOpenN( vAirW, geometryNormal );
    #else
      irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );
    #endif`);
  if (!C.lights_fragment_maps.includes('radiance += iblRadiance;')) throw Error('three chunk changed: radiance += iblRadiance');
  C.lights_fragment_maps = C.lights_fragment_maps.replace('radiance += iblRadiance;', `#ifdef USE_FOG
      radiance += iblRadiance * skyOpenN( vAirW, geometryNormal );
    #else
      radiance += iblRadiance;
    #endif`);
  if (!C.lights_fragment_begin.includes('getLightProbeIrradiance( lightProbe, geometryNormal )')) throw Error('three chunk changed: light probe');
}

export class SkyOcclusion {
  constructor(renderer, scene, { size = 1024, span = 400 } = {}) {
    this.renderer = renderer; this.scene = scene; this.span = span;
    this.rt = new T.WebGLRenderTarget(size, size, { type: T.FloatType, format: T.RedFormat, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: true });
    this.cam = new T.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 1, 2000);
    this.cam.up.set(0, 0, -1);
    this.mat = new T.ShaderMaterial({ glslVersion: T.GLSL3, side: T.DoubleSide,
      vertexShader: `out float vY; void main(){ vec4 w = modelMatrix * vec4(position, 1.0);
        #ifdef USE_INSTANCING
          w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #endif
        vY = w.y; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: 'in float vY; out vec4 o; void main(){ o = vec4(vY, 0.0, 0.0, 1.0); }' });
    this.at = null; this.dirty = true;
    OCC.occTex.value = this.rt.texture;
  }
  update(focus) {
    if (!this.dirty && this.at && this.at.distanceTo(focus) < this.span * 0.2) return;
    this.at = focus.clone(); this.dirty = false;
    this.cam.position.set(Math.round(focus.x), 1500, Math.round(focus.z)); this.cam.lookAt(this.cam.position.x, 0, this.cam.position.z);
    this.cam.updateMatrixWorld();
    // only things that can stand over a point: not the terrain, water, sky or grass carpets
    const hide = [];
    this.scene.traverse((o) => {
      if (!o.visible) return;
      if (o.name === 'terrain' || o.name === 'sky dome' || o.userData.noOcclude || o.parent?.name === 'carpet' || [].concat(o.material || []).some((m) => m.userData?.water || m.name?.startsWith('Terrain'))) { o.visible = false; hide.push(o); }
    });
    const prev = this.renderer.getRenderTarget(), ov = this.scene.overrideMaterial, bg = this.scene.background, fog = this.scene.fog;
    this.scene.overrideMaterial = this.mat; this.scene.background = null; this.scene.fog = null;
    this.renderer.setRenderTarget(this.rt); this.renderer.setClearColor(0x000000, 1);
    this.rt.texture.needsUpdate = false;
    this.renderer.clear(); this.renderer.render(this.scene, this.cam);
    this.renderer.setRenderTarget(prev); this.scene.overrideMaterial = ov; this.scene.background = bg; this.scene.fog = fog;
    for (const o of hide) o.visible = true;
    // world point → occlusion map coordinates (clip space of the top-down camera)
    OCC.occMat.value.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse);
    OCC.occOn.value = 1;
  }
}
