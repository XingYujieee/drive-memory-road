/* Intro 'The Drop' (round 10). The car is air-dropped from a cargo plane onto ST01's road, played
   in-engine from intro/intro.blend (tools/build_intro.py, tools/export_intro.py):
   runtime/drive/intro/intro.glb   one 32 s clip: plane (ramp, upper door), pallet and straps, harness,
                                   three parachutes (morph targets), shot cameras, hold lamps, cloud features
   runtime/drive/intro/timeline.json  shots (marker -> camera), sound cues, the cloud-hold point, the short start
   Shots: 1 title (black) · 2 above the clouds · 3 the hold · 4 release (slow motion) · 5 through the clouds,
   the world below · 6 chutes (the one sharp beat) · 7 descent onto the road · 8 into the chase view.
   The intro is the loader: the world streams in behind it (ST01 at full detail, the rest at the far tier for
   the overview); if it is not there by the cloud layer, the drop holds inside the cloud until it is.
   ?intro=full|short|off forces a version (default: full on the first visit, short after; off with ?auto/?cam/
   ?tour). Any key or a tap skips. prefers-reduced-motion: the *_SWAY tracks (tumble, sway, roll, shake) are
   dropped. ?intro047 crossfades the ground into memory photo 047 just before the chutes. Cues are emitted as
   'intro-cue' events on window (detail {name, t}) for the sound pass.
   Round 11: volumetric clouds on desktop (cloudvol.js), the land beyond the world and the air over it for the overview
   (farland.js), the ranges' long dusk shadows from the air, Shanghai at its medium tier from the air; the hold dark,
   lit by two small jump lamps by the ramp, then the sunset pouring in with dust in it; panel lines and grime on the
   airframe; a blinking beacon. */
import * as T from 'three';
import { Clouds, CLOUDU, makeDust, disposeAtlas } from './clouds.js';
import { AIRU, SKYU } from './sky.js';
import { buildFarLand } from './farland.js';
import { VolumeClouds } from './cloudvol.js';
import { b2t } from './util.js';

const BASE = new URL('./intro/', import.meta.url);
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const SEEN = 'drive.intro.seen.v1';
const ROT_Y90 = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);   // CAR node (-z forward) -> drive model (+x forward)

/* the hold's lamps reach every lit material (one uniform branch when off): red, then green */
export const HOLDU = {
  hlPos: { value: [new T.Vector4(), new T.Vector4(), new T.Vector4()] }, hlCol: { value: new T.Vector3() }, hlOn: { value: 0 }, hlAmb: { value: 0 },
  hlCols: { value: [new T.Vector3(), new T.Vector3(), new T.Vector3()] }, hlReach: { value: new T.Vector3(1, 1, 1) },   // round 11: per lamp colour and reach (m)
  hlDoor: { value: new T.Vector4() }, hlDoorCol: { value: new T.Vector3() },                 // the open ramp's dusk light
};
export function patchIntro() {
  const C = T.ShaderChunk;
  C.lights_pars_begin += `
#ifdef USE_FOG
uniform vec4 hlPos[3], hlDoor; uniform vec3 hlCol, hlDoorCol, hlCols[3], hlReach; uniform float hlOn, hlAmb;
vec3 holdLight(vec3 w, vec3 nW){
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++) { vec3 L = hlPos[i].xyz - w; float d2 = dot(L, L), r = hlReach[i];
    acc += hlCols[i] * (max(dot(nW, L * inversesqrt(d2 + 1e-4)), 0.0) * 0.85 + 0.15) * hlPos[i].w / (1.0 + d2 / (r * r * 0.15)) * smoothstep(r, r * 0.4, sqrt(d2)); }
  vec3 Ld = hlDoor.xyz - w; float dd = dot(Ld, Ld);
  vec3 door = hlDoorCol * (max(dot(nW, Ld * inversesqrt(dd + 1e-4)), 0.0) * 0.8 + 0.2) * hlDoor.w / (1.0 + dd / 30.0);
  return acc + hlCol * hlAmb + door;
}
#endif
`;
  C.lights_fragment_end += `
#ifdef USE_FOG
  if (hlOn > 0.0) reflectedLight.directDiffuse += material.diffuseColor * holdLight(vAirW, inverseTransformDirection(geometryNormal, viewMatrix)) * hlOn;
#endif
`;
  Object.assign(AIRU, HOLDU);
}

/** which version to play: ?intro=..., else first visit full, later visits short; tools get none */
export function introMode(qs) {
  const q = qs.get('intro');
  if (['full', 'short', 'off'].includes(q)) return q;
  if (qs.has('auto') || qs.has('cam') || qs.has('tour')) return 'off';
  try { return localStorage.getItem(SEEN) ? 'short' : 'full'; } catch (e) { return 'full'; }
}
function markSeen() { try { localStorage.setItem(SEEN, '1'); } catch (e) { /* private mode: the next visit plays it again */ } }

/* material touches: rim light on the airframe (the low sun behind it), flutter on the loose strap tails,
   translucent canopies (the sun glows through the nylon), the car body settling on its wheels */
function chain(m, key, fn) {
  const own = m.onBeforeCompile;
  m.onBeforeCompile = function (sh, r) { own.call(this, sh, r); fn(sh); };
  const k0 = m.customProgramCacheKey?.bind(m);
  m.customProgramCacheKey = () => (k0 ? k0() : '') + key; m.needsUpdate = true;
}
const INTROU = { uTime: { value: 0 }, uFlutter: { value: 0 }, uSquash: { value: 0 } };

export class Intro {
  constructor(ctx) {
    Object.assign(this, ctx);           // scene, camera, renderer, world, driver, physics, sky, csm, water, memories, mobile, qs, mode
    this.t = 0; this.rate = 1; this.active = false; this.done = false; this.log = []; this.fired = new Set();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || this.qs.has('reducedmotion');
    this.manual = false; this.handed = false; this.skip = null; this.blend = null;
    this.overlay = document.querySelector('#intro');
  }
  async load() {
    const [gltf, tl] = await Promise.all([this.world.gltf.loadAsync(new URL('intro.glb', BASE).href), fetch(new URL('timeline.json', BASE)).then((r) => r.json())]);
    this.tl = tl; this.root = gltf.scene; this.root.name = 'intro';
    // the exporter writes one clip per animated object (scene mode): they share the timeline, play them as one
    const clip = new T.AnimationClip('intro', tl.end, gltf.animations.flatMap((c) => c.tracks));
    if (this.reduced) clip.tracks = clip.tracks.filter((k) => !/_SWAY\./.test(k.name));
    this.mixer = new T.AnimationMixer(this.root); this.action = this.mixer.clipAction(clip); this.action.play(); this.action.paused = true;
    this.cams = Object.fromEntries(tl.shots.map((s) => [s.camera, this.root.getObjectByName(s.camera)]));
    this.carNode = this.root.getObjectByName('CAR'); this.harness = this.root.getObjectByName('CAR_·_吊带_harness');
    this.pallet = this.root.getObjectByName('PALLET');
    this.lamps = [1, 2, 3].map((i) => this.root.getObjectByName('HOLD_LAMP_' + i)); this.door = this.root.getObjectByName('HOLD_DOOR');
    this.chutes = [1, 2, 3].map((i) => this.root.getObjectByName('CHUTE_' + i));
    this.land = tl.land; this.cue = Object.fromEntries(tl.cues.map((c) => [c.name, c.t]));
    this.root.traverse((o) => {
      o.userData.noOcclude = true; o.userData.noReflect = true;
      if (!o.isMesh) return;
      o.frustumCulled = !o.morphTargetInfluences;            // morphing canopies leave their bounds
      o.castShadow = true; o.receiveShadow = true;
      for (const m of [].concat(o.material)) this.material(m, o);
    });
    this.root.getObjectByName('CLOUD_DECK')?.removeFromParent();
    this.buildBeam();
    // stations that stream in while the intro plays are drawn a few meshes a frame into a 4 px target (same
    // lights, so the same shader programs): their geometry and textures reach the GPU during the sky and hold
    // shots instead of all in the first frame of the overview (154 buffers, 120 textures: 100-530 ms on the
    // phone profile)
    this.warmQ = []; const own = this.world.onStation;
    this.world.onStation = (e, g, lod) => { own?.(e, g, lod); if (g && !this.done) g.traverse((o) => { if (o.isMesh) this.warmQ.push(o); }); };
    for (const e of this.world.entries) if (e.group) this.world.onStation(e, e.group, e.level);   // streamed in before the physics existed
    this.warmCam = new T.PerspectiveCamera(); this.warmCam.layers.set(5); this.warmRT = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType });
    for (const l of this.csm.lights) l.layers.enable(5);
    this.scene.traverse((o) => { if (o.isLight || o.isLightProbe) o.layers.enable(5); });
    // the landing's dust, made (and compiled) now; it waits invisible until touchdown
    this.dustFx = makeDust(this.scene, this.land.at); this.dustFx.mat.uniforms.uAge.value = 99; this.water.noReflect.add(this.dustFx.mesh);
    this.scene.add(this.root); this.root.visible = false; this.water.noReflect.add(this.root);
    if (this.mode === 'full') {
      // round 11: desktop ray-marches the cloud layers (cloudvol.js); phones keep the sprites
      this.clouds = new Clouds(this.scene, tl.clouds, { mobile: this.mobile, sprites: this.mobile }); this.water.noReflect.add(this.clouds.group);
      if (!this.mobile) this.vol = new VolumeClouds(this.R, tl.clouds, { scale: 0.5, steps: this.qs.get('csteps') ? +this.qs.get('csteps') : 56 });
      // the overview sees Shanghai at its medium tier (its far tier is cards, made to be seen from the ground)
      if (!this.mobile) this.world.lodCap = { ST07: 1 };
      // round 11: the land beyond the world for the overview (never an edge from the air)
      this.far = await buildFarLand(this.scene, this.world, { mobile: this.mobile }); this.water.noReflect.add(this.far); }
    await this.driver.loaded;
    this.driver.model.traverse((o) => { if (o.isMesh) this.carBody(o); });
    if (this.qs.has('intro047')) { this.photo = new Image(); this.photo.src = new URL('m047.webp', BASE).href; this.photo.className = 'intro-photo'; document.body.append(this.photo); }
    // compile everything now, behind the title
    this.root.visible = true; this.sample(this.mode === 'short' ? tl.short : 3.2);
    if (this.far) { this.far.visible = true; this.warmQ.push(this.far); }        // the far land's program and buffers too (its first frame stalled a phone ~50 ms)
    try { await this.renderer.compileAsync(this.scene, this.camera); } catch (e) { /* compiled on first draw */ }
    this.root.visible = false; if (this.far) this.far.visible = false;
    return this;
  }
  material(m, o) {
    if (m.userData.introPrepped) return; m.userData.introPrepped = true;          // shared by several meshes: patch once
    m.side = T.DoubleSide; m.shadowSide = T.DoubleSide;
    const n = m.name;
    if (/fuselage|underside/.test(n)) chain(m, 'rim', (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 vS = normalize((viewMatrix * vec4(fSunDir.x, fSunDir.z, -fSunDir.y, 0.0)).xyz); vec3 Vv = normalize(vViewPosition);
          float fres = pow(1.0 - saturate(dot(normal, Vv)), 4.0), back = pow(saturate(dot(-Vv, vS)), 3.0);
          reflectedLight.directSpecular += fSunCol * fres * back * 0.8; }`);
    });
    if (/flutter/.test(n)) chain(m, 'flutter', (sh) => {
      Object.assign(sh.uniforms, INTROU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uFlutter;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          { float a = uv.x * uv.x * uFlutter; transformed.z += a * 0.16 * sin(uTime * 34.0 + uv.x * 11.0 + position.y * 3.0);
            transformed.x += a * 0.05 * sin(uTime * 27.0 + uv.x * 7.0); }`);
    });
    if (/canopy/.test(n)) { m.roughness = 0.95; m.metalness = 0; m.envMapIntensity = 0.25; m.specularIntensity = 0.3; }   // matte nylon
    if (/canopy/.test(n)) chain(m, 'canopy', (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_pars_fragment>', T.ShaderChunk.lights_physical_pars_fragment.replace(
        'vec3 irradiance = dotNL * directLight.color;',
        `float dNLt = dot( geometryNormal, directLight.direction );
         vec3 irradiance = ( 0.62 * saturate( dNLt ) + 0.42 * saturate( -dNLt ) ) * directLight.color;`));
    });
    if (/hold lamp/.test(n)) { m.emissive.set(0, 0, 0); this.lampMat = m; }
    if (/jump lamp/.test(n)) this.jumpMat = m;
    if (/beacon/.test(n)) this.beaconMat = m;
    // round 11: panel lines and a little grime on the airframe (object space; the skin mesh is the fuselage, wing, tail and pods)
    if (/fuselage|underside/.test(n)) chain(m, 'panels', (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjP; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vObjP = position; vObjN = normal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjP; varying vec3 vObjN;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          { vec3 p = vObjP, an = abs(normalize(vObjN));
            float ring = abs(fract(p.z / 1.3) - 0.5), lon = abs(fract((p.y + 0.35) / 0.95) - 0.5), span = abs(fract(p.x / 1.7) - 0.5);
            float wr = fwidth(p.z / 1.3) * 1.2 + 0.006, wl = fwidth(p.y / 0.95) * 1.2 + 0.008, ws = fwidth(p.x / 1.7) * 1.2 + 0.006;
            float fus = 1.0 - smoothstep(0.55, 0.8, an.y);                     // fuselage sides: rings and longitudinal seams; wings: span and chord lines
            float line = max(fus * max(smoothstep(wr, 0.0, 0.5 - ring), smoothstep(wl, 0.0, 0.5 - lon) * 0.7), (1.0 - fus) * max(smoothstep(ws, 0.0, 0.5 - span), smoothstep(wr, 0.0, 0.5 - ring) * 0.8));
            vec2 cell = floor(vec2(p.z / 1.3, (p.y + 0.35) / 0.95 + p.x / 1.7));
            float tone = 0.94 + 0.12 * fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
            float streak = fract(sin(floor(p.x * 3.0 + p.y * 2.0) * 91.7) * 4375.85);
            float grime = (1.0 - smoothstep(-0.2, 1.6, p.y)) * 0.25 + smoothstep(0.75, 1.0, streak) * 0.12 * smoothstep(0.0, 6.0, p.z);
            float near = 1.0 - smoothstep(0.03, 0.12, max(fwidth(p.z / 1.3), fwidth(p.x / 1.7)));      // lines only where a panel is several px wide
            diffuseColor.rgb *= mix(1.0, tone, near) * (1.0 - 0.32 * line * near) * (1.0 - grime); }`);
    });
    // round 14 (target I03): quilted insulation on the walls and ceiling, olive-drab crates under lashing straps, a tread-plate
    // floor that catches the sunset from the ramp, bare metal on the rollers and ducts (object space: z along the fuselage)
    const OBJ = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vQP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vQP = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vQP;\nfloat qh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }'); };
    const BUMP = `{ vec2 dh = vec2(dFdx(qH), dFdy(qH)); vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1); normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2)); }`;
    if (/insulation blanket|wall liner|hold wall/.test(n)) chain(m, 'quilt', (sh) => { OBJ(sh);
      const big = /hold wall/.test(n) ? '1.4' : '1.0';
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nfloat qH = 0.0;').replace('#include <map_fragment>', `#include <map_fragment>
        { vec2 q = vec2(vQP.z / (0.4 * ${big}), (vQP.y + abs(vQP.x) * 0.85) / (0.34 * ${big})); vec2 c = floor(q), f = fract(q) - 0.5;
          float pil = (1.0 - pow(abs(2.0 * f.x), 4.0)) * (1.0 - pow(abs(2.0 * f.y), 4.0)), w = fwidth(q.x) + fwidth(q.y);
          float st = (1.0 - smoothstep(0.0, 0.06 + w, 0.5 - max(abs(f.x), abs(f.y)))) * (1.0 - smoothstep(0.15, 0.4, w));
          qH = pil * 0.04 * (1.0 - smoothstep(0.1, 0.35, w));
          diffuseColor.rgb *= (0.8 + 0.2 * pil) * (1.0 - 0.4 * st) * (0.9 + 0.2 * qh(c)); }`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BUMP);
    });
    if (/crates/.test(n)) chain(m, 'crates', (sh) => { OBJ(sh);
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.095, 0.05), 0.75);                       // olive drab
          float s1 = abs(fract(vQP.z / 1.15 + 0.25) - 0.5), s2 = abs(fract(vQP.y / 0.9 + 0.1) - 0.5), w = fwidth(vQP.z / 1.15) + 0.004;
          float strap = max(1.0 - smoothstep(0.035, 0.035 + w, s1), (1.0 - smoothstep(0.03, 0.03 + w, s2)) * 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.85 + 0.3 * qh(floor(vQP.xz * 1.3))), vec3(0.16, 0.15, 0.08), strap); }`);
    });
    if (/floor/.test(n)) { m.metalness = 0.65; m.roughness = 0.38; chain(m, 'tread', (sh) => { OBJ(sh);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nfloat qH = 0.0;').replace('#include <map_fragment>', `#include <map_fragment>
        { vec2 q = vec2(vQP.x + vQP.z, vQP.x - vQP.z) * 9.0, f = fract(q) - 0.5, w = vec2(fwidth(q.x), fwidth(q.y));
          float d = 1.0 - smoothstep(0.08, 0.16, abs(f.x) * 0.35 + abs(f.y) * 0.08); qH = d * 0.004 * (1.0 - smoothstep(0.2, 0.5, w.x));
          diffuseColor.rgb *= 0.9 + 0.2 * qh(floor(vQP.xz * 0.8)); }`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BUMP); }); }
    if (/rollers|ducts/.test(n)) { m.metalness = 0.8; m.roughness = 0.3; }
    this.world.prep(m);
  }
  /** round 11: the sunset pouring in through the open ramp, with dust turning in it: a soft shaft along the hold (an
      additive volume, brightest low and aft, broken by slow noise) and motes that glint only inside it */
  buildBeam() {
    const plane = this.root.getObjectByName('PLANE'); if (!plane) return;
    this.beamU = { uOpen: { value: 0 }, uSun: { value: new T.Vector3() }, uTime: { value: 0 } };
    const g = new T.BoxGeometry(3.3, 3.1, 17, 1, 1, 1); g.translate(0, 1.6, 3.5);                     // plane-local (three): aft is +z
    const m = new T.ShaderMaterial({ uniforms: this.beamU, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.BackSide, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uOpen, uTime; uniform vec3 uSun; varying vec3 vP;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        void main(){
          float aft = smoothstep(-5.0, 12.0, vP.z), low = 1.0 - smoothstep(0.2, 3.1, vP.y), side = 1.0 - smoothstep(1.1, 1.65, abs(vP.x));
          float rays = 0.7 + 0.3 * sin(vP.x * 5.0 + vP.y * 3.0 + uTime * 0.3);
          float dust = step(0.997, h(floor(vec3(vP.x * 40.0, vP.y * 40.0 + uTime * 0.6, vP.z * 12.0))));
          float a = uOpen * aft * low * side * rays;
          gl_FragColor = vec4(uSun * (a * 0.012 + dust * a * 0.6), 1.0);
        }` });
    this.beam = new T.Mesh(g, m); this.beam.name = 'hold sun shaft'; this.beam.renderOrder = 40; this.beam.visible = false; this.beam.frustumCulled = false;
    this.beam.userData.noOcclude = true; this.beam.userData.noReflect = true;
    plane.add(this.beam);
  }
  /** the car body settles on its wheels at touchdown: everything but the tyres moves with uSquash */
  carBody(o) {
    const g = o.geometry, p = g.getAttribute('position'), body = new Float32Array(p.count), tyre = /rubber/.test([].concat(o.material)[0]?.name || '');
    for (let i = 0; i < p.count; i++) body[i] = tyre && p.getY(i) < 0.8 ? 0 : 1;
    g.setAttribute('aBody', new T.BufferAttribute(body, 1));
    for (const m of [].concat(o.material)) chain(m, 'squash', (sh) => {
      Object.assign(sh.uniforms, INTROU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aBody; uniform float uSquash;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.y -= uSquash * aBody;');
    });
  }
  // ---------------------------------------------------------------- playback ------------------
  start() {
    this.active = true; this.root.visible = true;
    this.t = this.mode === 'short' ? this.tl.short : Math.min(performance.now() / 1000, 2.4); this.t0 = this.t;   // the title has been up since the page loaded
    this.say('start', this.mode + (this.reduced ? ' reduced-motion' : ''));
    this.advance(0, this.mode === 'short' ? this.t - 1e-3 : -1);   // cues already due (the title) fire now; a short visit starts at its own
    const skip = (e) => { if (!this.active || this.skip) return; if (e.type === 'keydown' && ['Shift', 'Meta', 'Alt', 'Control'].includes(e.key)) return; this.requestSkip(); };
    this.onSkip = skip; addEventListener('keydown', skip, true); addEventListener('pointerdown', skip, true);
    if (this.mode === 'full') { markSeen(); this.overlay?.classList.add('is-title'); }
  }
  say(ev, detail = '') { this.log.push({ t: +this.t.toFixed(2), ev, detail, at: Math.round(performance.now()) }); }
  shotAt(t) { let s = this.tl.shots[0]; for (const x of this.tl.shots) if (x.t <= t) s = x; return s; }
  lens(name, t) {
    const L = this.tl.lens[name]; if (!L || L.length < 2) return L?.[0]?.[1] ?? 30;
    const f = Math.min(L.length - 1.001, Math.max(0, t / (L[1][0] - L[0][0]))), i = Math.floor(f), u = f - i;
    return L[i][1] * (1 - u) + L[i + 1][1] * u;
  }
  sample(t) { this.action.time = Math.min(t, this.tl.end - 1e-3); this.mixer.update(0); this.root.updateMatrixWorld(true); }
  /** world ready for the overview: ST01 in full detail with colliders, every other station at least far */
  worldReady() {
    const W = this.world;
    return W.entries.every((e) => (e.r.id === 'ST01' ? e.level === 0 : e.level >= 0)) && !W.busy && this.physics.stations.has('ST01');
  }
  st01Ready() { return this.world.entries.find((e) => e.r.id === 'ST01')?.level === 0 && this.physics.stations.has('ST01'); }
  requestSkip() {
    if (!this.active || this.skip) return;
    this.say('skip');
    // near the ground: blend straight into the chase view; in the air: through black, landed
    this.skip = this.t >= this.tl.land.touch ? { kind: 'blend', at: this.t } : { kind: 'dip', u: 0 };
    if (this.skip.kind === 'blend') this.rate = 3;
    this.overlay?.classList.remove('is-title');
  }
  /** the landing point in three space: the streaming focus while the intro plays */
  focus() { return b2t(this.land.at); }
  /** a few new station meshes a frame into the warm target (see load) */
  warm(budget = 3) {
    if (!this.warmQ.length) return;
    const t0 = performance.now(), r = this.renderer, prev = r.getRenderTarget(), auto = r.shadowMap.autoUpdate;
    this.warmCam.copy(this.camera, false); this.warmCam.layers.set(5);
    r.shadowMap.autoUpdate = false; r.setRenderTarget(this.warmRT);
    while (this.warmQ.length && performance.now() - t0 < budget) {
      const batch = this.warmQ.splice(0, 24).filter((o) => o.parent);
      const fc = batch.map((o) => o.frustumCulled), vis = batch.map((o) => o.visible);
      for (const o of batch) { o.layers.enable(5); o.frustumCulled = false; o.visible = true; }
      r.render(this.scene, this.warmCam);
      batch.forEach((o, i) => { o.layers.disable(5); o.frustumCulled = fc[i]; o.visible = vis[i]; });
    }
    r.setRenderTarget(prev); r.shadowMap.autoUpdate = auto;
  }
  /** dt: real seconds; called every frame before the scene is drawn. Returns false once the player drives. */
  update(dt, readyToStart) {
    if (this.done) return false;
    INTROU.uTime.value += dt;
    if (this.active && this.shotAt(this.t).n !== 5) this.warm(this.waiting ? 12 : 3);
    // the physics world steps now and then while the car is ours, so it has taken in the colliders the stations
    // brought before the car lands on them (its first step after the whole intro took ~80 ms)
    if (!this.handed && (this.physSteps = (this.physSteps || 0) + dt) > 0.5) { this.physSteps = 0; this.physics.world.step(); }
    if (!this.active) { if (readyToStart) this.start(); else return true; }
    const tl = this.tl;
    // the title holds until the scene behind it is ready to be seen; a short visit waits for ST01 on black
    // a short visit waits on black until ST01 is in and on the GPU (its first frames must not upload it)
    this.waiting = this.mode === 'short' && !this.started;
    if (this.waiting) { if (!this.st01Ready() || this.warmQ.length || this.world.busy) return this.draw(), true; this.started = true; this.waiting = false; this.overlay?.classList.add('is-clear'); }
    // the title stays (up to 3 s longer) until what streamed in behind it is idle and on the GPU, so the first
    // sky shot does not catch a late station's hitch
    if (this.mode === 'full' && this.t >= 2.4 && !this.titleOut) {
      const idle = !this.world.busy && !this.warmQ.length;
      if (!idle && !this.skip && (this.titleWait = (this.titleWait || 0) + dt) < 3) { this.warm(10); return this.draw(), true; }
      if (this.titleWait) this.say('title held', this.titleWait.toFixed(2) + ' s');
      this.titleOut = true; this.overlay?.classList.remove('is-title'); this.overlay?.classList.add('is-clear');
    }
    // waiting in the cloud: the drop slows to a stop at the hold point until the world is there
    // a short visit (later visits): the last second of the descent, then the touchdown and the swing at double speed, ~3.4 s in all
    let want = this.skip?.kind === 'blend' ? 3 : this.mode === 'short' && this.t > 27.5 ? 2.2 : 1;
    if (this.mode === 'full' && !this.skip && this.t >= tl.hold - 0.6 && this.t < tl.hold + 0.5 && !this.worldReady()) {
      want = Math.max(0, (tl.hold - this.t) / 0.6) * 0.6;
      if (!this.holding) { this.holding = true; this.say('hold', 'world not ready'); }
    } else if (this.holding && this.worldReady()) { this.holding = false; this.say('resume'); }
    this.rate += (want - this.rate) * Math.min(1, dt * (want > this.rate ? 2.5 : 6));
    this.advance(dt * this.rate);
    if (this.skip?.kind === 'dip') return this.dip(dt);
    return this.draw();
  }
  /* frame-exact captures: in manual mode the page's frame time is whatever step() queued (main.js takeStep),
     so the timeline, the physics and the clouds advance together, one capture frame at a time */
  step(dt) { this.pending = (this.pending || 0) + dt; }
  takeStep() { const d = this.pending || 0; this.pending = 0; return d; }
  seek(t) { this.t = t; for (const c of this.tl.cues) if (c.t <= t) this.fired.add(c.name); this.titleOut = t > 2.4; if (t > 2.4) { this.overlay?.classList.remove('is-title'); this.overlay?.classList.add('is-clear'); } }
  advance(dt, from) {
    const t0 = from ?? this.t; this.t = Math.min(this.tl.end, this.t + dt);
    for (const c of this.tl.cues) if (c.t > t0 && c.t <= this.t && !this.fired.has(c.name)) {
      this.fired.add(c.name); this.say('cue', c.name); dispatchEvent(new CustomEvent('intro-cue', { detail: { name: c.name, t: c.t } }));
    }
  }
  dip(dt) {
    const s = this.skip; s.u += dt;
    this.overlay?.classList.add('is-black'); this.overlay?.classList.remove('is-clear');
    if (s.u > 0.4 && !s.placed) {
      if (!this.st01Ready()) return this.draw(), true;              // landed only where there is ground
      this.t = this.tl.end - 0.01; this.sample(this.t); this.handOver(true); s.placed = true; this.finishAt = performance.now();
      this.root.visible = false; this.clouds?.dispose(); this.clouds = null; this.vol?.dispose(); this.vol = null;
      this.overlay?.classList.remove('is-black'); this.overlay?.classList.add('is-clear');
      return this.end();
    }
    return this.draw(), true;
  }
  draw() {
    const t = this.t, tl = this.tl;
    this.sample(t);
    // the car model follows the CAR node until physics takes it over just before touchdown
    if (!this.handed) {
      const m = this.carNode.matrixWorld, p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); m.decompose(p, q, s);
      this.driver.model.position.copy(p); this.driver.model.quaternion.copy(q).multiply(ROT_Y90); this.driver.model.updateMatrixWorld(true);
      if (t >= tl.land.touch - 0.12 && this.st01Ready()) this.handOver(false);
    }
    // camera
    const shot = this.shotAt(t);
    if (shot.n === 1 && this.mode === 'full') { /* black under the title */ }
    const cam = this.cams[shot.camera];
    if (cam) {
      cam.matrixWorld.decompose(this.camera.position, this.camera.quaternion, new T.Vector3());
      this.setLens(this.lens(shot.camera, t));
    }
    if (shot.n >= 8 || this.skip?.kind === 'blend') this.chase();
    // hold lighting: dark red, then green; the probe and reflections dimmed until the ramp opens
    const inHold = shot.n === 3 || shot.n === 4, open = sm(9.9, 12.3, t);
    const green = t >= (this.cue.light_green ?? 9.6);
    HOLDU.hlOn.value = inHold ? 1 : 0;
    // dim: pools of red under the lamps, a little spill; green is a cue light, it does not light the hold much
    // round 11: the hold stays dark and readable: two small jump lamps by the ramp light their own corners (red, then
    // green), one dim cool work light up front; when the ramp opens the key light is the sunset pouring in
    const jc = green ? [0.08, 1.0, 0.25] : [1.0, 0.07, 0.03];
    HOLDU.hlCols.value[0].set(...jc); HOLDU.hlCols.value[1].set(...jc); HOLDU.hlCols.value[2].set(0.55, 0.62, 0.75);
    HOLDU.hlReach.value.set(1.5, 1.5, 7.5);                     // round 12: the jump lamps light their own corner, not a ring of frames
    HOLDU.hlCol.value.set(0.5, 0.56, 0.7); HOLDU.hlAmb.value = 0.012 * (1 - open);
    this.lamps.forEach((l, i) => { const p = l.getWorldPosition(new T.Vector3()); HOLDU.hlPos.value[i].set(p.x, p.y, p.z, i < 2 ? 1.6 * (green ? 0.8 : 1) : 0.35); });
    { const p = this.door.getWorldPosition(new T.Vector3()), s = AIRU.fSunCol.value;   // gold pouring in through the ramp as it opens
      HOLDU.hlDoor.value.set(p.x, p.y, p.z, 2.6 * open * open); HOLDU.hlDoorCol.value.set(s.x * 0.28, s.y * 0.19, s.z * 0.1); }      // round 14: the sunset fills the hold (target I03)
    if (this.lampMat) { this.lampMat.emissive.set(0.6, 0.68, 0.8); this.lampMat.emissiveIntensity = inHold ? 0.22 : 0.15; }
    if (this.jumpMat) { this.jumpMat.emissive.set(...jc); this.jumpMat.emissiveIntensity = inHold ? 9 : 1; }
    if (this.beaconMat) this.beaconMat.emissiveIntensity = (INTROU.uTime.value % 1.3) < 0.1 ? 40 : 0;
    if (this.beam) { this.beam.visible = inHold && open > 0.01; this.beamU.uOpen.value = open; this.beamU.uSun.value.copy(AIRU.fSunCol.value); this.beamU.uTime.value = INTROU.uTime.value; }
    const probe = this.scene.children.find((o) => o.isLightProbe);
    if (probe) probe.intensity = inHold ? 0.03 + 0.12 * open : 1;
    this.scene.environmentIntensity = inHold ? 0.04 + 0.25 * open : 1;
    for (const l of this.csm.lights) l.shadow.normalBias = inHold ? 0.03 : 0.6;
    INTROU.uFlutter.value = sm(10.6, 12.0, t) * (1 - sm(22.3, 23, t));
    // exposure per shot on top of ST01's dusk grade: into the low sun the sky and the cloud tops are far
    // brighter than the ground the grade was set for; the hold is darker
    { const EV = { 2: -0.85, 3: 0.35, 4: -0.85, 5: 0.15, 6: -0.45, 7: 0, 8: 0 }, e = EV[shot.n] ?? 0;
      this.R.U.exposure.value += e * (shot.n === 8 ? 0 : 1); }
    // touchdown: the body settles on its wheels
    const u = t - tl.land.touch;
    INTROU.uSquash.value = u > 0 ? 0.09 * Math.exp(-u / 0.22) * Math.cos(u * 13) : 0;
    this.dustFx.mat.uniforms.uAge.value = u > 0 ? u : 99; if (u > 0) this.dustFx.sort(this.camera.position);
    if (t > (this.cue.chute_release ?? 27.35) && this.harness?.parent) this.harness.visible = false;
    // clouds: the deck and the low layer fade away before the player takes over
    this.clouds?.setFloorHole?.(t > 15.5);
    if (this.vol) { this.vol.enable(t < 23.2 && !this.done); this.vol.set(INTROU.uTime.value, 1 - sm(22.8, 23.0, t), 1 - sm(22.8, 23.0, t), 0.2 * (1 - sm(15.0, 16.6, t)), 0.85 * (1 - sm(15.0, 16.6, t))); }      // round 14: 0.5 → 0.2: billows, not a slab      // round 12: a closed deck under the plane (its gaps showed flat ground)
    // phones: the far tiers' clay cards (made to face the ground cameras) read as planks from the air
    if (this.mobile) { const air = shot.n === 5 || shot.n === 6; if (air !== this.cardsHidden) { this.cardsHidden = air; this.world.entries.forEach((e) => e.group?.traverse((o) => { if (o.isMesh && [].concat(o.material)[0]?.name === 'Distant clay cards') o.visible = !air; })); } }
    if (this.clouds) {
      this.clouds.update(this.camera, t);
      CLOUDU.cOpacity.value = 1 - sm(22.8, 23.0, t);
      CLOUDU.cRing.value = 1 - sm(23.0, 27.0, t);
      const z = this.camera.position.y, b = CLOUDU.cBase.value, top = CLOUDU.cTop.value;
      let mist = this.vol ? 0 : sm(b - 15, b + 35, z) * (1 - sm(top - 45, top - 5, z)) * 0.8 * (shot.n === 5 ? 1 : 0);
      if (this.holding || (this.t > tl.hold - 0.6 && this.rate < 0.9 && shot.n === 5)) mist = Math.max(mist, 0.94 * (1 - this.rate));
      CLOUDU.mist.value = mist;
      this.clouds.group.visible = t < 28.5;
    }
    // memory 047: a breath of the photograph over the ground before the chutes (option)
    if (this.photo) { const a = sm(20.9, 21.35, t) * (1 - sm(21.55, 22.0, t)) * 0.85; this.photo.style.opacity = a; }
    // the water reflects nothing until the ground shots (its extra pass costs the overview)
    this.water.enabled = shot.n >= 7;
    // round 11 · from the air: the land beyond the world, the air over all of it (the fog box otherwise ends at the
    // world's edge and 840 m up), the ranges' long dusk shadows; above the deck the sky is clear (no cloud layer)
    const air = shot.n === 5 || shot.n === 6 || (shot.n === 4 && t > 15.6);
    if (this.far) this.far.visible = air && !this.skip;
    if (air) { AIRU.fBoxMin.value.set(-60000, -60000, -10); AIRU.fBoxMax.value.set(60000, 60000, 4000); }
    AIRU.sunShadeW.value.set(0, 1, 0, air ? 0.92 : 0);
    SKYU.cOn.value = shot.n <= 4 ? 0 : shot.n === 5 ? sm(19.0, 21.5, t) * 0.6 : 1;
    if (t >= tl.end - 1e-3 && !this.blend?.running) return this.end();
    return true;
  }
  setLens(mm) {
    const hf = 2 * Math.atan(18 / mm), a = this.camera.aspect, A = this.tl.design_aspect || 16 / 9;
    let vf = 2 * Math.atan(Math.tan(hf / 2) / A);
    if (a < A) vf = Math.min(2 * Math.atan(Math.tan(hf / 2) / a) * 0.72 + vf * 0.28, T.MathUtils.degToRad(100));   // portrait: keep most of the width
    const deg = T.MathUtils.radToDeg(vf);
    if (Math.abs(this.camera.fov - deg) > 1e-3) { this.camera.fov = deg; this.camera.updateProjectionMatrix(); this.csm.updateFrustums(); }
  }
  /** physics takes the car: at the CAR node's pose, falling as it falls */
  handOver(atRest) {
    if (this.handed) return; this.handed = true;
    const car = this.physics.car, m = this.carNode.matrixWorld, p = new T.Vector3(), q = new T.Quaternion(); m.decompose(p, q, new T.Vector3());
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(q), yaw = Math.atan2(-fwd.z, fwd.x);
    const g = this.physics.groundAt(p.x, p.z);
    const y = atRest && g !== null ? g + 1.0 : Math.max(p.y, g ?? p.y) + 0.81;
    car.place(p.x, y, p.z, yaw); if (!atRest) car.setVelocity(0, -4.0, 0);
    this.driver.frozen = false; this.driver.first = true;
    for (const k of Object.keys(this.driver.input)) this.driver.input[k] = 0; delete this.driver.input.steer;
    if (this.harness && !atRest) { this.driver.model.attach(this.harness); } else if (this.harness) this.harness.visible = false;
    this.say('handover', atRest ? 'placed' : 'falling');
  }
  /** shot 8: from the intro camera into the chase view (driver.update has just placed the chase camera) */
  chase() {
    const chaseP = this.driver.camPos, chaseL = this.driver.camLook;
    const t0 = this.skip?.kind === 'blend' ? this.skip.at : (this.tl.shots.find((s) => s.n === 8)?.t ?? 29);
    const span = this.skip?.kind === 'blend' ? 1.2 * this.rate : 2.4;
    const u = sm(0, 1, (this.t - t0) / span);
    // swing: around the car rather than through it
    const car = this.driver.model.position, from = this.camera.position.clone().sub(car), to = chaseP.clone().sub(car);
    const r = from.length() * (1 - u) + to.length() * u, a0 = Math.atan2(from.z, from.x), a1 = Math.atan2(to.z, to.x);
    let da = a1 - a0; da = Math.atan2(Math.sin(da), Math.cos(da));
    const a = a0 + da * u, h = from.y * (1 - u) + to.y * u, flat = Math.max(1e-3, Math.sqrt(Math.max(r * r - h * h, 1e-3)));
    const pos = car.clone().add(new T.Vector3(Math.cos(a) * flat, h, Math.sin(a) * flat));
    const fromLook = this.camera.position.clone().add(new T.Vector3(0, 0, -10).applyQuaternion(this.camera.quaternion));
    const look = fromLook.lerp(chaseL, u);
    this.camera.position.copy(pos); this.camera.lookAt(look);
    this.camera.fov = this.camera.fov * (1 - u) + 50 * u; this.camera.updateProjectionMatrix(); this.csm.updateFrustums();
    if (u >= 1 && this.t >= (this.cue.control ?? 32) - 0.01) this.end();
    if (this.t >= (this.cue.card ?? 29.9) && !this.carded) { this.carded = true; this.memories.present?.('ST01'); this.say('card'); }
  }
  end() {
    if (this.done) return false;
    if (!this.handed) this.handOver(true);
    this.done = true; this.active = false; this.say('end');
    this.camera.fov = 50; this.camera.updateProjectionMatrix(); this.csm.updateFrustums();
    HOLDU.hlOn.value = 0; for (const l of this.csm.lights) l.shadow.normalBias = 0.6;
    AIRU.sunShadeW.value.w = 0; SKYU.cOn.value = 1; if (this.far) { this.far.geometry.dispose(); this.far.material.dispose(); this.far.removeFromParent(); this.far = null; }
    const probe = this.scene.children.find((o) => o.isLightProbe); if (probe) probe.intensity = 1; this.scene.environmentIntensity = 1;
    INTROU.uSquash.value = 0; this.water.enabled = true;
    removeEventListener('keydown', this.onSkip, true); removeEventListener('pointerdown', this.onSkip, true);
    this.overlay?.classList.add('is-done'); this.photo?.remove();
    this.clouds?.dispose(); this.clouds = null; this.vol?.dispose(); this.vol = null; this.world.lodCap = null;
    if (this.cardsHidden) { this.cardsHidden = false; this.world.entries.forEach((e) => e.group?.traverse((o) => { if (o.isMesh && [].concat(o.material)[0]?.name === 'Distant clay cards') o.visible = true; })); }
    if (this.dustFx) { this.dustFx.mesh.geometry.dispose(); this.dustFx.mat.dispose(); this.dustFx.mesh.removeFromParent(); }
    disposeAtlas(); this.warmRT.dispose(); this.warmQ.length = 0; this.world.onStation = this.world.onStation;
    // the drop's props go; the chutes stay on the grass where they fell (until ST01 streams out)
    const keep = this.chutes.filter(Boolean);
    this.root.traverse((o) => { if (o.isMesh && !keep.some((c) => c === o)) o.visible = false; });
    if (!this.carded) this.memories.present?.('ST01');
    dispatchEvent(new CustomEvent('intro-cue', { detail: { name: 'control', t: this.t } }));
    return false;
  }
}
