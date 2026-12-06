/* Water: Blender's lake / Nile / Huangpu are opaque dielectric mirrors (roughness 0.05-0.08) over a
   dark body colour, so the pyramids, towers and sky (with its clouds) reflect in them. Here the
   glTF material keeps its body colour and BRDF; its specular radiance is replaced by a planar
   reflection of the scene, rendered at reduced resolution for the water plane nearest the camera.
   With no reflection (quality off, or no water in view) the image-based light stands in. */
import * as T from 'three';

export const U = { tRefl: { value: null }, reflMatrix: { value: new T.Matrix4() }, reflOn: { value: 0 }, streak: { value: 0 } };

export function patchWater(m) {
  if (m.userData.waterPatched) return; m.userData.waterPatched = true;
  const own = m.onBeforeCompile;
  m.customProgramCacheKey = () => 'water';
  m.onBeforeCompile = function (sh, r) {
    own.call(this, sh, r);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWW; uniform sampler2D tRefl; uniform mat4 reflMatrix; uniform float reflOn, streak;')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        if (reflOn > 0.5) {
          vec4 rp = reflMatrix * vec4(vWW, 1.0);
          vec3 wn = inverseTransformDirection(normal, viewMatrix);
          vec2 ruv = rp.xy / rp.w + wn.xz * 0.04;
          radiance = texture2D(tRefl, ruv).rgb;
          // round 14 (target H07): lit windows and lamps drawn out into vertical streaks by the ripples
          if (streak > 0.0) { vec3 mx = radiance; float wob = sin(vWW.x * 1.7 + sin(vWW.z * 0.9) * 2.0) * 0.004;
            for (int i = 1; i <= 7; i++) { float o = float(i) * 0.012 * streak; vec3 a = texture2D(tRefl, ruv + vec2(wob * float(i), o)).rgb, b = texture2D(tRefl, ruv - vec2(wob * float(i), o)).rgb;
              mx = max(mx, max(a, b) * (1.0 - float(i) / 9.0)); }
            radiance = mix(radiance, max(radiance, mx), 0.85 * step(0.5, fract(vWW.x * 0.37 + sin(vWW.z * 0.21)) + 0.6)); }
        }`);
  };
  m.needsUpdate = true;
}

export class Water {
  constructor(scene, renderer, world, { scale = 0.5 } = {}) {
    this.renderer = renderer; this.world = world; this.scale = scale; this.scene = scene; this.noReflect = new Set();
    this.rt = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: 0 });
    U.tRefl.value = this.rt.texture;
    this.blank = new T.DataTexture(new Uint8Array(4), 1, 1); this.blank.needsUpdate = true;
    this.cam = new T.PerspectiveCamera();
    const prev = world.onMaterial;
    world.onMaterial = (m) => { prev?.(m); if (m.userData.water) patchWater(m); };
  }
  stationOf(o) { while (o && !/^ST\d\d$/.test(o.name)) o = o.parent; return o?.name; }
  resize() {
    const s = this.renderer.getDrawingBufferSize(new T.Vector2());
    this.rt.setSize(Math.max(1, Math.round(s.x * this.scale)), Math.max(1, Math.round(s.y * this.scale)));
  }
  pick(camera) {
    let best = null, bd = Infinity; const box = new T.Box3(), c = new T.Vector3();
    const fr = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const o of this.world.water) {
      box.setFromObject(o);
      if (!fr.intersectsBox(box) || box.max.y > camera.position.y) continue;
      const d = box.distanceToPoint(camera.position) + (box.max.x - box.min.x < 2 ? 1e6 : 0);
      if (d < bd) { bd = d; best = { o, y: box.max.y }; }
    }
    return best;
  }
  update(camera, scene) {
    if (!this.scale || !this.world.water.size || this.enabled === false) { U.reflOn.value = 0; return; }
    const w = this.pick(camera); if (!w) { U.reflOn.value = 0; return; }
    // mirror the camera in the plane y = w.y (as three's Reflector, with an oblique near plane)
    const n = new T.Vector3(0, 1, 0), p = new T.Vector3(0, w.y, 0), cam = this.cam;
    const view = camera.getWorldPosition(new T.Vector3()), tgt = new T.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new T.Quaternion())).add(view);
    const rv = new T.Vector3(view.x, 2 * w.y - view.y, view.z), rt = new T.Vector3(tgt.x, 2 * w.y - tgt.y, tgt.z);
    cam.position.copy(rv); cam.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(n); cam.lookAt(rt);
    cam.far = camera.far; cam.near = camera.near; cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    U.reflMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const plane = new T.Plane().setFromNormalAndCoplanarPoint(n, p).applyMatrix4(cam.matrixWorldInverse);
    const clip = new T.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), pm = cam.projectionMatrix, q = new T.Vector4();
    q.x = (Math.sign(clip.x) + pm.elements[8]) / pm.elements[0]; q.y = (Math.sign(clip.y) + pm.elements[9]) / pm.elements[5]; q.z = -1; q.w = (1 + pm.elements[10]) / pm.elements[14];
    clip.multiplyScalar(2 / clip.dot(q));
    pm.elements[2] = clip.x; pm.elements[6] = clip.y; pm.elements[10] = clip.z + 1 - 0.003; pm.elements[14] = clip.w;
    const hidden = []; for (const o of this.world.water) if (o.visible) { o.visible = false; hidden.push(o); }
    for (const o of this.noReflect) if (o.visible) { o.visible = false; hidden.push(o); }        // the intro's clouds and props
    // per-station cut (phones): the mirror shows only large silhouettes (pyramids, towers, houses, sky)
    const minR = this.world.cuts[this.stationOf(w.o)]?.reflectMinRadius;
    const sph = new T.Sphere(), far2 = 450 * 450;
    if (minR) this.scene.traverse((o) => {
      if (!o.visible || !(o.isMesh || o.isGroup)) return;
      if (o.name === 'carpet' || (o.isMesh && o.name !== 'sky dome' && o.name !== 'terrain' && (o.geometry.boundingSphere?.radius ?? 0) < minR)) { o.visible = false; hidden.push(o); return; }
      // round 15 (driving, desktop): nor things over 450 m off unless they are big (ranges, towers): ~half the mirror's draw calls
      if (o.isMesh && !o.isInstancedMesh && o.name !== 'sky dome' && o.geometry.boundingSphere) { sph.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
        if (sph.radius < 150 && sph.center.distanceToSquared(view) > far2) { o.visible = false; hidden.push(o); } }
    });
    const prev = this.renderer.getRenderTarget(), sh = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false; U.reflOn.value = 0; U.tRefl.value = this.blank;   // no feedback loop
    this.renderer.setRenderTarget(this.rt); this.renderer.render(scene, cam); U.tRefl.value = this.rt.texture;
    this.renderer.setRenderTarget(prev); this.renderer.shadowMap.autoUpdate = sh;
    for (const o of hidden) o.visible = true;
    U.reflOn.value = 1;
  }
}
