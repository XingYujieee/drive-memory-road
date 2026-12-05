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
   'intro-cue' events on window (detail {name, t}) for the sound pass. */
import * as T from 'three';
import { Clouds, CLOUDU, makeDust, disposeAtlas } from './clouds.js';
import { AIRU } from './sky.js';
import { b2t } from './util.js';

const BASE = new URL('./intro/', import.meta.url);
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const SEEN = 'drive.intro.seen.v1';
const ROT_Y90 = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);   // CAR node (-z forward) -> drive model (+x forward)

/* the hold's lamps reach every lit material (one uniform branch when off): red, then green */
export const HOLDU = {
  hlPos: { value: [new T.Vector4(), new T.Vector4(), new T.Vector4()] }, hlCol: { value: new T.Vector3() }, hlOn: { value: 0 }, hlAmb: { value: 0 },
  hlDoor: { value: new T.Vector4() }, hlDoorCol: { value: new T.Vector3() },                 // the open ramp's dusk light
};
export function patchIntro() {
  const C = T.ShaderChunk;
  C.lights_pars_begin += `
#ifdef USE_FOG
uniform vec4 hlPos[3], hlDoor; uniform vec3 hlCol, hlDoorCol; uniform float hlOn, hlAmb;
vec3 holdLight(vec3 w, vec3 nW){
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++) { vec3 L = hlPos[i].xyz - w; float d2 = dot(L, L); acc += (max(dot(nW, L * inversesqrt(d2 + 1e-4)), 0.0) * 0.85 + 0.15) * hlPos[i].w / (1.0 + d2); }
  vec3 Ld = hlDoor.xyz - w; float dd = dot(Ld, Ld);
  vec3 door = hlDoorCol * (max(dot(nW, Ld * inversesqrt(dd + 1e-4)), 0.0) * 0.8 + 0.2) * hlDoor.w / (1.0 + dd / 9.0);
  return hlCol * (acc + hlAmb * smoothstep(16.0, 7.0, distance(w, hlPos[1].xyz))) + door;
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
    if (this.mode === 'full') { this.clouds = new Clouds(this.scene, tl.clouds, { mobile: this.mobile }); this.water.noReflect.add(this.clouds.group); }
    await this.driver.loaded;
    this.driver.model.traverse((o) => { if (o.isMesh) this.carBody(o); });
    if (this.qs.has('intro047')) { this.photo = new Image(); this.photo.src = new URL('m047.webp', BASE).href; this.photo.className = 'intro-photo'; document.body.append(this.photo); }
    // compile everything now, behind the title
    this.root.visible = true; this.sample(this.mode === 'short' ? tl.short : 3.2);
    try { await this.renderer.compileAsync(this.scene, this.camera); } catch (e) { /* compiled on first draw */ }
    this.root.visible = false;
    return this;
  }
  material(m, o) {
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
    this.world.prep(m);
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
      const fc = batch.map((o) => o.frustumCulled);
      for (const o of batch) { o.layers.enable(5); o.frustumCulled = false; }
      r.render(this.scene, this.warmCam);
      batch.forEach((o, i) => { o.layers.disable(5); o.frustumCulled = fc[i]; });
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
      this.root.visible = false; this.clouds?.dispose(); this.clouds = null;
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
    HOLDU.hlCol.value.set(...(green ? [0.1, 1.0, 0.28] : [1.0, 0.09, 0.04])).multiplyScalar(green ? 0.5 * (1 - 0.6 * open) : 0.55);
    HOLDU.hlAmb.value = 0.02;
    this.lamps.forEach((l, i) => { const p = l.getWorldPosition(new T.Vector3()); HOLDU.hlPos.value[i].set(p.x, p.y, p.z, 3); });
    { const p = this.door.getWorldPosition(new T.Vector3()), s = AIRU.fSunCol.value;   // gold pouring in through the ramp as it opens
      HOLDU.hlDoor.value.set(p.x, p.y, p.z, 0.7 * open * open); HOLDU.hlDoorCol.value.set(s.x * 0.16, s.y * 0.15, s.z * 0.15); }
    if (this.lampMat) { this.lampMat.emissive.set(...(green ? [0.1, 1, 0.3] : [1, 0.08, 0.04])); this.lampMat.emissiveIntensity = inHold ? 6 : 0.5; }
    const probe = this.scene.children.find((o) => o.isLightProbe);
    if (probe) probe.intensity = inHold ? 0.03 + 0.12 * open : 1;
    this.scene.environmentIntensity = inHold ? 0.04 + 0.25 * open : 1;
    for (const l of this.csm.lights) l.shadow.normalBias = inHold ? 0.03 : 0.6;
    INTROU.uFlutter.value = sm(10.6, 12.0, t) * (1 - sm(22.3, 23, t));
    // exposure per shot on top of ST01's dusk grade: into the low sun the sky and the cloud tops are far
    // brighter than the ground the grade was set for; the hold is darker
    { const EV = { 2: -0.6, 3: 0.2, 4: -0.9, 5: -0.1, 6: -0.45, 7: 0, 8: 0 }, e = EV[shot.n] ?? 0;
      this.R.U.exposure.value += e * (shot.n === 8 ? 0 : 1); }
    // touchdown: the body settles on its wheels
    const u = t - tl.land.touch;
    INTROU.uSquash.value = u > 0 ? 0.09 * Math.exp(-u / 0.22) * Math.cos(u * 13) : 0;
    this.dustFx.mat.uniforms.uAge.value = u > 0 ? u : 99; if (u > 0) this.dustFx.sort(this.camera.position);
    if (t > (this.cue.chute_release ?? 27.35) && this.harness?.parent) this.harness.visible = false;
    // clouds: the deck and the low sea fade away before the player takes over
    if (this.clouds) {
      this.clouds.update(this.camera, t);
      CLOUDU.cOpacity.value = 1 - sm(22.8, 23.0, t);
      CLOUDU.cRing.value = 1 - sm(23.0, 27.0, t);
      const z = this.camera.position.y, b = CLOUDU.cBase.value, top = CLOUDU.cTop.value;
      let mist = sm(b - 15, b + 35, z) * (1 - sm(top - 45, top - 5, z)) * 0.8 * (shot.n === 5 ? 1 : 0);
      if (this.holding || (this.t > tl.hold - 0.6 && this.rate < 0.9 && shot.n === 5)) mist = Math.max(mist, 0.94 * (1 - this.rate));
      CLOUDU.mist.value = mist;
      this.clouds.group.visible = t < 28.5;
    }
    // memory 047: a breath of the photograph over the ground before the chutes (option)
    if (this.photo) { const a = sm(20.9, 21.35, t) * (1 - sm(21.55, 22.0, t)) * 0.85; this.photo.style.opacity = a; }
    // the water reflects nothing until the ground shots (its extra pass costs the overview)
    this.water.enabled = shot.n >= 7;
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
    const probe = this.scene.children.find((o) => o.isLightProbe); if (probe) probe.intensity = 1; this.scene.environmentIntensity = 1;
    INTROU.uSquash.value = 0; this.water.enabled = true;
    removeEventListener('keydown', this.onSkip, true); removeEventListener('pointerdown', this.onSkip, true);
    this.overlay?.classList.add('is-done'); this.photo?.remove();
    this.clouds?.dispose(); this.clouds = null;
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
