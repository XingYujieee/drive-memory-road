/* Drive · the production page. Stations stream along the manifest routes; the sky, sun, air and
   display transform follow the sun clock, each station at its hero phase.
   Default: drive the touring wagon (drive.js). ?auto drives the route tour by itself.
   ?cam=07 places a Blender hero camera instead (capture mode, used for browser-vs-Blender);
   ?phase=0..4 forces a phase; ?q=low|high forces the quality tier; ?stats shows timings. */
import * as T from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRenderer } from './render.js';
import { createSky, patchAir, patchIBL, AIRU } from './sky.js';
import { World } from './world.js';
import { Water } from './water.js';
import { b2t } from './util.js';
import { SkyOcclusion, patchOcclusion, OCC } from './occlusion.js';
import { createPhysics } from './physics.js';
import { Driver } from './drive.js';

const qs = new URLSearchParams(location.search);
const mobile = qs.get('q') ? qs.get('q') === 'low' : matchMedia('(pointer: coarse)').matches;
const Q = mobile
  ? { ratio: Math.min(devicePixelRatio, 1.25), cascades: 2, shadow: 1024, shadowFar: 260, reflect: 0.25 }
  : { ratio: Math.min(devicePixelRatio, 1.5), cascades: 3, shadow: 2048, shadowFar: 600, reflect: 0.5 };
const canvas = document.querySelector('canvas'), hud = document.querySelector('#hud');
patchAir(); patchIBL();
const R = await createRenderer(canvas, { mobile });
const renderer = R.renderer, scene = new T.Scene();
const camera = new T.PerspectiveCamera(50, innerWidth / innerHeight, 0.3, 30000);
const sky = await createSky(renderer, scene);
const csm = new CSM({ maxFar: Q.shadowFar, cascades: Q.cascades, shadowMapSize: Q.shadow, lightDirection: new T.Vector3(0, -1, 0),
  camera, parent: scene, lightIntensity: 1, mode: 'practical', lightMargin: 400 });
for (const l of csm.lights) { l.shadow.bias = -0.0002; l.shadow.normalBias = 0.6; }
patchOcclusion(); Object.assign(AIRU, OCC);                     // after CSM: it replaces lights_fragment_begin
const occ = new SkyOcclusion(renderer, scene, { size: mobile ? 512 : 1024, span: mobile ? 300 : 400 });
const world = await new World(scene, renderer, { csm, mobile }).init(sky.meta.emission_by_phase);
const water = new Water(scene, renderer, world, { scale: Q.reflect });
window.__drive = { ready: false, world, scene, renderer, camera, sky, csm, R, AIRU, get physics() { return physics; }, get driver() { return driver; },
  /** linear scene radiance (before exposure and LUT) at canvas pixel (x, y), top-left origin */
  probe(x, y) {
    const t = R.target, s = t.width / innerWidth, px = new Uint16Array(4);
    renderer.readRenderTargetPixels(t, Math.round(x * s), Math.round(t.height - 1 - y * s), 1, 1, px);
    return [...px.slice(0, 3)].map(T.DataUtils.fromHalfFloat);
  } };

const ST04 = b2t(sky.meta.beijing_override.centre);
let phase = -1, lut = 'global';
async function applyPhase(ix, at) {
  const p = sky.meta.phases[ix];
  // Blender's ST04 dusk: within 100-310 m of the Beijing point the sky is replaced and the fog thinned
  const dB = at.distanceTo(ST04), bj = ix === 2 ? T.MathUtils.clamp((310 - dB) / 210, 0, 1) : 0;
  await sky.setPhase(ix, { beijing: bj, fogScale: qs.has('nofog') ? 0 : 1 - 0.85 * bj });
  const sd = sky.threeSunDir();
  csm.lightDirection.copy(sd).negate();
  for (const l of csm.lights) { l.color.copy(sky.sun.col); l.intensity = sky.sun.energy; }
  if (ix !== phase) world.setPhase(ix);
  phase = ix;
  // grade: sealed stations keep their approved look
  const near = world.nearest(at).entry?.r.id ?? '';
  const sealed = sky.meta.grade.sealed[near.slice(2)];
  lut = sealed ? 'sealed_' + near.slice(2) : 'global';
  const exposure = p.grade.exposure + (sealed ? sealed.exposure_offset - sky.meta.grade.global.exposure_offset : 0);
  R.setGrade(exposure, lut);
}

function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  R.setSize(innerWidth, innerHeight, Q.ratio); csm.updateFrustums(); water.resize();
}
addEventListener('resize', resize); resize();

/* camera: a Blender hero camera, or a free orbit view */
let heroPhase = Number(qs.get('phase') ?? 2);
const controls = new OrbitControls(camera, canvas);
async function placeHero(id) {
  for (const e of world.entries) {
    const m = await world.meta(e), c = m.cameras.find((k) => k.name.startsWith(id));
    if (!c) continue;
    const toWorld = (p) => b2t(p).applyAxisAngle(new T.Vector3(0, 1, 0), T.MathUtils.degToRad(e.r.heading_deg)).add(e.origin);
    camera.position.copy(toWorld(c.pos)); controls.target.copy(toWorld(c.target));
    camera.fov = c.vertical_fov_deg ?? T.MathUtils.radToDeg(2 * Math.atan(c.sensor / (2 * c.lens * camera.aspect)));
    camera.far = Math.max(c.clip_end || 0, 30000);
    if (c.shift_y) camera.setViewOffset(innerWidth, innerHeight, 0, -c.shift_y * innerWidth, innerWidth, innerHeight);
    camera.updateProjectionMatrix(); controls.update();
    heroPhase = qs.has('phase') ? Number(qs.get('phase')) : (c.hero_phase ?? 2);
    return c;
  }
}
const driving = !qs.has('cam');
const camId = qs.get('cam') || '01';
const hero = driving ? null : await placeHero(camId);
let driver = null, physics = null, carReady = false, spawn = null;
const phaseOf = new Map();                                     // station → hero phase (its cameras' hero_phase, else dusk)
for (const e of world.entries) { const m = await world.meta(e); phaseOf.set(e.r.id, m.cameras.find((c) => c.hero_phase != null)?.hero_phase ?? 2); }
if (driving) {
  controls.enabled = false;
  physics = await createPhysics();
  for (const g of world.routeGeometries) physics.addRoute(g);
  world.onStation = (e, g, lod) => {
    if (g && lod <= 1) physics.addStation(e.r.id, g, g.userData.terrain || []); else physics.removeStation(e.r.id);
    const parked = g?.getObjectByName('ESTATE_·_Touring_wagon');            // the parked wagon is the one we drive:
    if (parked) {                                                           // start where it stands, then remove it
      if (!spawn) { parked.updateWorldMatrix(true, false); const q = parked.getWorldQuaternion(new T.Quaternion());
        const fwd = new T.Vector3(0, 0, -1).applyQuaternion(q); spawn = { p: parked.getWorldPosition(new T.Vector3()), yaw: Math.atan2(-fwd.z, fwd.x) }; }
      parked.removeFromParent();
    }
  };
  driver = new Driver({ scene, camera, physics, world, canvas, ktx: world.ktx });
  // the whole road network once: ST01 → 02 → 06 → 01 → 07 → 05 → 04 → 03 → 01 ('-' = drive a route backwards)
  const tour = (qs.get('tour') || 'ST01_ST02,ST02_ST06,-ST01_ST06,ST01_ST07,-ST05_ST07,-ST04_ST05,-ST03_ST04,-ST01_ST03').split(',');
  if (qs.has('auto')) driver.autopilot(tour); else driver.start('ST01_ST02');
  camera.position.copy(driver.physics.car.pose(1).p).add(new T.Vector3(-10, 4, 0));
  heroPhase = 2;
}
// the overview (09) is orthographic in Blender: same width, same orientation; streamed from the world origin
let view = camera, focus = () => (driving ? physics.car.pose(1).p : camera.position);
if (hero?.type === 'ORTHO') {
  const a = innerWidth / innerHeight, w = hero.ortho_width;
  view = new T.OrthographicCamera(-w / 2, w / 2, w / (2 * a), -w / (2 * a), 1, 30000);
  view.position.copy(camera.position); view.quaternion.copy(camera.quaternion); view.updateMatrixWorld();
  csm.camera = view; csm.maxFar = 30000; csm.updateFrustums(); controls.enabled = false;
  const origin = new T.Vector3(); focus = () => origin;
}
await applyPhase(heroPhase, camera.position);

/* loop */
let lastSig = '', lastStream = 0, frames = 0, tAcc = 0, cpuAcc = 0, fps = 0, settled = 0;
const clock = new T.Timer();
renderer.setAnimationLoop(async (t) => {
  clock.update(t); const dt = clock.getDelta(), c0 = performance.now();
  if (t - lastStream > 400) {
    lastStream = t;
    world.update(focus());
    const sig = world.entries.map((e) => e.level).join();
    if (sig !== lastSig) { lastSig = sig; occ.dirty = true; }
    if (!world.busy) settled++; else settled = 0;
    if (driving && carReady) physics.car.unstick();
    if (driving) {                                              // the sun clock follows the station you are at
      const at = focus(), near = world.nearest(at).entry?.r.id, ix = Number(qs.get('phase') ?? phaseOf.get(near) ?? 2);
      await applyPhase(ix, at);
      if (settled > 3) window.__drive.ready = true;
    } else if (settled > 3 && !window.__drive.ready) { await applyPhase(heroPhase, camera.position); window.__drive.ready = true; }
  }
  renderer.info.autoReset = false; renderer.info.reset();
  if (driving) {
    // hold the car until the ground under it has colliders
    const p = physics.car.pose(1).p;
    if (!carReady) {
      // hold the car until the station it stands in has its colliders (route ribbons run under station terrain)
      const near = world.nearest(p).entry?.r.id;
      if (physics.stations.has(near) && (spawn || qs.has('auto'))) {
        physics.world.step();                                               // scene queries see new colliders after a step
        const at = !qs.has('auto') && spawn ? spawn.p : p, yaw = !qs.has('auto') && spawn ? spawn.yaw : physics.car.yaw();
        const g = physics.groundAt(at.x, at.z);
        if (g !== null) { physics.car.place(at.x, g + 1.2, at.z, yaw); carReady = true; }
      }
    }
    if (carReady) driver.update(dt, { auto: qs.has('auto') });
  }
  if (controls.enabled) controls.update();
  world.tick(camera);
  csm.update();
  if (!(hero?.type === 'ORTHO')) occ.update(camera.position);
  water.update(view, scene);
  R.render(scene, qs.has('reflview') ? water.cam : view);
  frames++; tAcc += dt; cpuAcc += performance.now() - c0;
  if (tAcc > 1) {
    fps = frames / tAcc;
    window.__drive.stats = { fps, cpuMs: cpuAcc / frames, calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      stations: world.entries.filter((e) => e.level >= 0).map((e) => e.r.id + ':L' + e.level).join(' ') };
    if (qs.has('stats') || !hud.dataset.quiet) hud.textContent = `${world.entries.filter((e) => e.level >= 0).map((e) => e.r.id + '·L' + e.level).join('  ')}   ${fps.toFixed(0)} fps   ${sky.meta.phases[phase]?.name ?? ''}${world.errors.length ? '  ⚠ ' + world.errors.at(-1) : ''}`;
    frames = 0; tAcc = 0; cpuAcc = 0;
  }
});
