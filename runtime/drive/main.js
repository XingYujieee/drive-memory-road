/* Drive · the production page. Stations stream along the manifest routes; the sky, sun, air and
   display transform follow the sun clock, each station at its hero phase.
   Default: drive the touring wagon (drive.js). ?auto drives the route tour by itself.
   ?cam=07 places a Blender hero camera instead (capture mode, used for browser-vs-Blender);
   ?phase=0..5 forces a phase; ?q=low|high forces the quality tier; ?stats shows timings.
   Round 9: driving, the look follows the room the car is in (rooms.js: phase, palette, haze); ?nohaze
   and ?nobanks switch off the room haze and the pass fog banks.
   Round 10: the drive opens with the intro (intro.js, 'The Drop'), which is also the loading screen:
   ?intro=full|short|off.
   Round 11: on a road the light changes along the whole road between two stations (rooms.js), through dusk where the
   step is large; ?view=x,y,z,tx,ty,tz[,fov] holds a free camera (Blender metres) for range and aerial checks. */
import * as T from 'three';
import { TOY, TOYK } from './toy.js';     // round 16: ?style=toy (patches three's shader chunks before anything compiles)
import { CSM } from 'three/addons/csm/CSM.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRenderer } from './render.js';
import { createSky, patchAir, patchIBL, AIRU } from './sky.js';
import { World, BDU, LIGHTS } from './world.js';
import { Water, U as WATERU } from './water.js';
import { b2t, json } from './util.js';
import { SkyOcclusion, patchOcclusion, OCC } from './occlusion.js';
import { createPhysics } from './physics.js';
import { Driver } from './drive.js';
import { Roadside, RangeVeg } from './land.js';
import { Gallery } from './gallery.js';
import { Rooms, REGION, setSkyTable } from './rooms.js';
import { Intro, patchIntro, introMode } from './intro.js';
import { lookOf } from './look.js';
import { Meadow } from './veg.js';
import { Safety } from './safety.js';
import { WET } from './terrain.js';

const qs = new URLSearchParams(location.search);
const mobile = qs.get('q') ? qs.get('q') === 'low' : matchMedia('(pointer: coarse)').matches;
const Q = mobile
  ? { ratio: Math.min(devicePixelRatio, 1.25), cascades: 2, shadow: 1024, shadowFar: 260, reflect: 0.25 }
  : { ratio: Math.min(Math.max(devicePixelRatio, 1), 1.25), cascades: 2, shadow: 2048, shadowFar: 320, reflect: 0.4 };   // round 15: DPR 1.0-1.25 (was 1.5), two cascades to 320 m (were three to 600 m)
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
patchIntro();                                                   // the hold's lamps (before anything compiles)
const occ = new SkyOcclusion(renderer, scene, { size: mobile ? 512 : 1024, span: mobile ? 300 : 400 });
// Phone tier: quality is cut where it costs most, not everywhere (审计/第七轮/性能.md):
//   ST01 the 138k-clump grass carpet (5.9 M triangles at full density) → 30 m reach, 30 % density;
//        the 0.25 m detail terrain (524k triangles) → 0.5 m; the poplar rows cast no shadows
//   ST03 the spruce forest drawn again into every shadow cascade (4.9 M triangles) → foliage casts no shadows;
//        driving up the valley the forest at full detail is 1.5 M triangles → full detail only within 120 m
//   ST06 the Nile mirror re-renders palms, reeds and village (≈1.2 M triangles) → large silhouettes only
// round 15 · the desktop budget while driving (~1 M triangles, < 400 draw calls a frame): ST01's carpet within 32 m, thinned
// (it drew 5.2 M triangles at the station), its 0.25 m detail patch at 0.5 m (590k), small things kept out of the water mirror;
// a hero camera (static) still draws everything
const CUTS = mobile ? { ST01: { carpetNear: 8, carpetFar: 30, carpetCap: 0.3, detailStep: 2, noFoliageShadows: true }, ST03: { noFoliageShadows: true, lod0Radius: 120 },
  ST06: { reflectMinRadius: 12 } } : qs.has('cam') ? {} : Object.fromEntries(['ST01', 'ST02', 'ST03', 'ST04', 'ST05', 'ST06', 'ST07'].map((id) => [id, {
    carpetNear: 8, carpetFar: 32, carpetCap: 0.22, noCarpetShadows: true, reflectMinRadius: id === 'ST07' ? 15 : id === 'ST06' ? 10 : 6, shadowMinRadius: 3, ...(id === 'ST01' ? { detailStep: 2 } : {}) }]));   // (the mirror: Lujiazui's towers, the pyramids)
const world = await new World(scene, renderer, { csm, mobile, cuts: CUTS }).init(sky.meta.emission_by_phase);
const water = new Water(scene, renderer, world, { scale: Q.reflect });   // (Q.reflect: 0.4 of the drawing buffer on desktop)
world.camera = camera;
await world.warmGrounds(camera);
// the intro is the loader: the landing and the overview start streaming now, under the title, while the
// rest of the page starts (their first hitches land on the black screen, not in the sky shot)
if (!qs.has('cam') && introMode(qs) !== 'off') world.update(b2t((await json(new URL('./intro/timeline.json', import.meta.url))).land.at));
const roadside = new Roadside(scene, world.land, world, world.scrubProtos, { mobile });
const rangeVeg = new RangeVeg(scene, world.land, world, { mobile });                // round 11: the ranges' regional cover
const meadow = mobile || qs.has('nomeadow') ? null : new Meadow(scene, world.land, world, world.grassProtos, { radius: 44, cap: 5000 });   // round 14: grass along the roads and slopes (desktop)
// their shaders now (with the scene's lights), not on the frame a first tree or rock appears (a phone stalled ~60-180 ms)
try { await renderer.compileAsync(scene, camera); } catch (e) { /* compiled on first draw */ }
let paused = false;
let memories = { present() {}, update() {} };   // the gallery stops, built once physics exists (they have colliders)
window.__drive = { toy: TOY ? TOYK : null, get safety() { return safety; }, get look() { return look; }, rangeVeg, meadow, get rooms() { return world.rooms; }, get memories() { return memories; }, ready: false, world, scene, renderer, camera, sky, csm, R, AIRU, get physics() { return physics; }, get driver() { return driver; },
  /** approximate GPU memory in MiB: textures, geometry buffers, render targets and shadow maps */
  gpuMem() {
    const tex = new Set(), geo = new Set(); let t = 0, g = 0;
    scene.traverse((o) => {
      if (o.geometry && !geo.has(o.geometry)) { geo.add(o.geometry); for (const a of Object.values(o.geometry.attributes)) g += a.array.byteLength; if (o.geometry.index) g += o.geometry.index.array.byteLength; }
      if (o.isInstancedMesh) g += o.instanceMatrix.array.byteLength;
      for (const m of [].concat(o.material || [])) for (const v of Object.values(m)) if (v?.isTexture && !tex.has(v)) {
        tex.add(v);
        if (v.isCompressedTexture || v.isCompressedArrayTexture) t += (v.mipmaps || []).reduce((n, mm) => n + (mm.data?.byteLength || 0), 0) || 0;
        else if (v.image?.data) t += v.image.data.byteLength;
        else if (v.image?.width) t += v.image.width * v.image.height * 4 * 1.33;
      }
    });
    const rt = (r) => r ? r.width * r.height * (r.texture.type === T.FloatType ? 4 : r.texture.type === T.HalfFloatType ? 8 : 4) * Math.max(1, r.samples || 1) : 0;
    const shadows = csm.lights.reduce((n, l) => n + l.shadow.mapSize.x * l.shadow.mapSize.y * 4, 0);
    const targets = rt(R.target) + rt(water.rt) + rt(occ.rt) + shadows + (scene.environment ? 6 * 256 * 256 * 8 * 1.5 : 0);
    const MiB = (x) => +(x / 1048576).toFixed(1);
    return { textures: MiB(t), geometry: MiB(g), targets: MiB(targets), total: MiB(t + g + targets) };
  },
  /** linear scene radiance (before exposure and LUT) at canvas pixel (x, y), top-left origin */
  probe(x, y) {
    const t = R.target, s = t.width / innerWidth, px = new Uint16Array(4);
    renderer.readRenderTargetPixels(t, Math.round(x * s), Math.round(t.height - 1 - y * s), 1, 1, px);
    return [...px.slice(0, 3)].map(T.DataUtils.fromHalfFloat);
  } };

// round 14: weather. 'afterrain': the Bund's ground wet and mirroring the lights (target R05); dry otherwise (default)
const setWeather = (w) => { WET.wetK.value = w === 'afterrain' ? 1 : 0; };
setWeather(qs.get('weather') ?? 'dry'); window.__drive.setWeather = setWeather;
const ST04 = b2t(sky.meta.beijing_override.centre);
const rooms = await new Rooms().init(world.routes);
world.rooms = rooms;
let phase = -1, look = null;
const lerp = (a, b, t) => a + (b - a) * t, lerp3 = (a, b, t) => a.map((v, k) => lerp(v, b[k], t));
/* The light, sky, haze and grade. Hero cameras (?cam): the camera's hero phase, no regional palette.
   Driving (round 9): the region of the room the car is in, blended with the next room over ±45 m at the
   pass (inside the fog bank), so each place keeps its own time of day and palette. */
let destAt = null, dest = null, rampKey = null, rampT = 0, frameDt = 0;
const PROF = qs.has('prof');                                        // ?prof: per-part times of frames over 30 ms of CPU (window.__prof)
const PHASE_VIA = { '4>5': 2, '5>4': 2 };                         // afternoon ↔ blue hour through dusk
/** the light (sun colour x energy, ambient) of the region blend A → B at t, for the veils (rooms.js) */
function regionLight(a, b, t) {
  const A = REGION[a], B = REGION[b]; let pa = A.phase, pb = B.phase, tp = t; const mid = PHASE_VIA[pa + '>' + pb];
  if (mid !== undefined) { if (t < 0.5) { pb = mid; tp = t * 2; } else { pa = mid; tp = (t - 0.5) * 2; } }
  const L = sky.lightOf(pa, pb, tp), f = lerp3(A.fogTint, B.fogTint, t);
  return L ? { sun: L.sun.map((v, k) => v * f[k]), amb: L.amb.map((v, k) => v * f[k]) } : { sun: [0, 0, 0], amb: [0, 0, 0] };
}
async function applyPhase(ix, at, { region = false, air = true } = {}) {
  const b = [at.x, -at.z];
  if (region && physics && (!destAt || Math.hypot(destAt[0] - b[0], destAt[1] - b[1]) > 5)) {      // the station the road ahead leads to
    const f = physics.car.forward(); dest = rooms.destination(b[0], b[1], f[0], -f[2]); destAt = b;
  }
  // the intro's overview sees every station from above: no room haze, no pass banks (air = false)
  const r = rooms.update(b[0], b[1], at.y, { haze: air && region && !qs.has('nohaze'), banks: air && region && !qs.has('nobanks'), dest: region ? dest : null, light: regionLight });
  let A = { phase: ix, wb: [1, 1, 1], sat: 1, ev: 0, fogTint: [1, 1, 1], fogExt: 1, clouds: 1 }, B = A, t = 0;
  // round 14: a hero camera takes its station's palette too (white balance, saturation, haze colour), at its own phase
  if (!region && heroStation && REGION[heroStation] && !qs.has('noregion')) { const g = REGION[heroStation], h = (v, k = 0.5) => 1 + (v - 1) * k;     // at half strength: the hero frames were balanced without it
    A = B = { ...g, phase: ix, ev: 0, wb: g.wb.map((v) => h(v)), sat: h(g.sat), fogTint: g.fogTint.map((v) => h(v, 0.7)), fogExt: Math.min(g.fogExt, 1.2) }; }
  if (region) {
    // round 11: on a road, the change runs along the whole road between the two stations (eased over ~1.5 s
    // when the road or direction changes); off the roads, across the boundary as in round 9
    let ra = r.A, rb = r.B, rt = r.t;
    if (r.road) { ra = r.road.A; rb = r.road.B; rt = r.road.t; }
    if (ra > rb) { [ra, rb] = [rb, ra]; rt = 1 - rt; }               // a fixed order, so the easing never jumps when the sides swap
    if (rampKey !== ra + rb) { rampKey = ra + rb; rampT = rt; } else rampT += (rt - rampT) * Math.min(1, frameDt * 2.5);
    A = REGION[ra]; B = REGION[rb]; t = rampT;
    if (qs.has('phase')) A = B = { ...A, phase: ix };
    look = { A: ra, B: rb, t };
  }
  let pa = A.phase, pb = B.phase, tp = t; const P = sky.meta.phases;
  // a large step in the day goes through the phase between (afternoon → dusk → blue hour: the sun sets on the way)
  const mid = PHASE_VIA[pa + '>' + pb];
  if (mid !== undefined) { if (t < 0.5) { pb = mid; tp = t * 2; } else { pa = mid; tp = (t - 0.5) * 2; } }
  // Blender's ST04 dusk: within 100-310 m of the Beijing point the sky is replaced and the fog thinned
  const dB = at.distanceTo(ST04), dusk = (pa === 2 ? 1 - tp : 0) + (pb === 2 ? tp : 0), bj = T.MathUtils.clamp((310 - dB) / 210, 0, 1) * dusk;
  await sky.setBlend(pa, pb, tp, { beijing: bj, fogScale: qs.has('nofog') ? 0 : 1 - 0.85 * bj,
    fogTint: lerp3(A.fogTint, B.fogTint, t), fogExt: lerp(A.fogExt, B.fogExt, t), clouds: lerp(A.clouds, B.clouds, t) });
  const sd = sky.threeSunDir();
  csm.lightDirection.copy(sd).negate();
  for (const l of csm.lights) { l.color.copy(sky.sun.col); l.intensity = sky.sun.energy; }
  // round 15: driving, no shadow maps when the key light is too weak to cast a visible shadow (the moon at blue hour: ~200 draw calls at the Bund)
  renderer.shadowMap.autoUpdate = !(driving && sky.sun.energy < 0.3);   // (no recompiles: the maps are just not redrawn while the light is too weak to show them)
  world.setPhase(pa, pb, tp);
  phase = tp < 0.5 ? pa : pb;
  look = { A: region ? look.A : r.A, B: region ? look.B : r.B, t: +t.toFixed(2), phases: [pa, pb, +tp.toFixed(2)], dest, road: r.road?.route ?? null };
  // phases.json exposures already include the global grade offset
  const LK = lookOf(pa, pb, tp); BDU.alpen.value = LK.alpen; BDU.mist.value = LK.mist; LIGHTS.value = LK.lights; WATERU.streak.value = LK.lights;
  R.setGrade(lerp(P[pa].grade.exposure, P[pb].grade.exposure, tp) + lerp(A.ev, B.ev, t), 'global', lerp3(A.wb, B.wb, t), lerp(A.sat, B.sat, t), LK);
}

function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  R.setSize(innerWidth, innerHeight, Q.ratio); csm.updateFrustums(); water.resize();
}
addEventListener('resize', resize); resize();

/* camera: a Blender hero camera, or a free orbit view */
let heroPhase = Number(qs.get('phase') ?? 2), heroStation = null;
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
    heroStation = e.r.id;
    return c;
  }
}
const driving = !qs.has('cam');
const camId = qs.get('cam') || '01';
if (!driving && !mobile) world.heroCarpet = true;               // round 14: a static hero view draws its station's whole carpet
const hero = driving ? null : await placeHero(camId);
if (hero) BDU.bdClear.value = 0;                                     // round 12: the hero cameras keep the backdrop's air as rendered before
let driver = null, physics = null, carReady = false, spawn = null, safety = null;
if (driving) {
  controls.enabled = false;
  physics = await createPhysics();
  for (const g of world.routeGeometries) physics.addRoute(g);
  // round 15: the ground under the car is sampled from the ground as drawn; a station changing LOD changes it
  physics.terrain.height = (x, z) => world.drawnHeight(x, -z); physics.terrain.step = mobile ? 2 : 1;
  rangeVeg.physics = physics; roadside.physics = physics;
  world.onStation = (e, g, lod) => {
    const parked = g?.getObjectByName('ESTATE_·_Touring_wagon');            // the parked wagon is the one we drive:
    if (parked) {                                                           // start where it stands, then remove it
      if (!spawn) { parked.updateWorldMatrix(true, false); const q = parked.getWorldQuaternion(new T.Quaternion());
        const fwd = new T.Vector3(0, 0, -1).applyQuaternion(q); spawn = { p: parked.getWorldPosition(new T.Vector3()), yaw: Math.atan2(-fwd.z, fwd.x) }; }
      parked.removeFromParent();                                            // before its colliders are made (round 10: a ghost
    }                                                                       // trimesh of it stood where the car starts)
    physics.terrain.dirty();                                                 // (collision sets: world.updateCollision, by distance)
  };
  driver = new Driver({ scene, camera, physics, world, canvas, ktx: world.ktx });
  safety = new Safety({ world, physics, driver });
  memories = await new Gallery().init({ scene, routes: world.routes, physics, stations: world, onPause: (p) => { paused = p; } });
  if (introMode(qs) !== 'off') driver.frozen = true;                      // the intro places the car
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
  // parallel rays all see the same sky: Cycles' value for this camera (read from its render), no dome
  sky.dome.visible = false; scene.background = new T.Color(0.0406, 0.0473, 0.059);
  world.forceLod = 1; world.noBackdrop = true;                                          // the whole world at the medium tier, not far cards
}
if (driving) for (const ix of new Set([...Object.values(REGION).map((g) => g.phase), ...(qs.has('phase') ? [Number(qs.get('phase'))] : [])]))   // every region's sky, behind the title
  await setSkyTable(ix, (await sky.prepare(ix)).tab);
// ?view=x,y,z,tx,ty,tz[,fov] (Blender world m): a free still camera over the drive (range and aerial checks); the
// world streams and the region's look follow the camera
const view11 = driving && qs.get('view') ? (() => { const v = qs.get('view').split(',').map(Number); return { at: b2t(v.slice(0, 3)), look: b2t(v.slice(3, 6)), fov: v[6] || 50 }; })() : null;
if (view11) { focus = () => view11.at; driver.frozen = true; if (qs.has('viewlod')) world.forceLod = Number(qs.get('viewlod')); }
const mode = driving && !view11 ? introMode(qs) : 'off';
const intro = mode === 'off' ? null : new Intro({ R, scene, camera, renderer, world, driver, physics, sky, csm, water, memories, mobile, qs, mode });
window.__drive.intro = intro;
if (intro) { await intro.load(); focus = () => (intro.done ? physics.car.pose(1).p : intro.focus()); hud.style.visibility = qs.has('stats') ? '' : 'hidden'; }
await applyPhase(heroPhase, driving ? (intro ? intro.focus() : physics.car.pose(1).p) : camera.position, { region: driving, air: !intro });
const overlay = document.querySelector('#intro');
if (!intro) overlay?.classList.add('is-plain');

/* loop */
let lastSig = '', lastStream = 0, frames = 0, tAcc = 0, cpuAcc = 0, fps = 0, settled = 0;
const clock = new T.Timer();
/* Round 15 · the power budget. The page rendered on every animation frame: 120 times a second on a ProMotion panel,
   saturating the GPU. Now
   · a frame cap: 60 fps, or 30 in battery saver (automatic on battery where the Battery API says so; ?saver forces it,
     ?fps=N sets the cap; key P toggles)
   · no rendering while the tab is hidden or the window is not focused (?nopause keeps it running)
   · dynamic resolution: the scene's render scale (0.6-1.0 of the 1.0-1.25 pixel ratio) follows the GPU time, aiming at
     ~9 ms a frame (60 fps) or ~14 ms (30 fps), so a slower GPU drops pixels, not frames */
const POWER = { cap: +(qs.get('fps') || 60), saver: qs.has('saver'), last: -1e9, next: 0, scale: 1, tune: 0, paused: false };
const capNow = () => (POWER.saver ? Math.min(30, POWER.cap) : POWER.cap);
navigator.getBattery?.().then((b) => { const f = () => { if (!qs.has('saver') && !qs.has('fps')) POWER.saver = !b.charging; }; f(); b.addEventListener('chargingchange', f); }).catch(() => {});
addEventListener('keydown', (e) => { if (e.code === 'KeyP' && !e.repeat) POWER.saver = !POWER.saver; });
const pauseCheck = () => { const p = !qs.has('nopause') && (document.hidden || POWER.blurred); if (p === POWER.paused) return; POWER.paused = p; if (!p) { clock.reset?.(); POWER.resume = true; } };
document.addEventListener('visibilitychange', pauseCheck);
addEventListener('blur', () => { POWER.blurred = true; pauseCheck(); }); addEventListener('focus', () => { POWER.blurred = false; pauseCheck(); });
function tuneResolution(dt) {
  if ((POWER.tune += dt) < 1) return; POWER.tune = 0;
  const g = R.gpuMs(), want = POWER.saver ? 14 : 9; if (g == null) return;
  const s = g > want * 1.15 ? POWER.scale - 0.07 : g < want * 0.7 ? POWER.scale + 0.04 : POWER.scale;
  const n = Math.min(1, Math.max(0.6, +s.toFixed(2))); if (n !== POWER.scale && !qs.has('fixres')) { POWER.scale = n; R.setScale(n); }
}
window.__drive.power = POWER;
renderer.setAnimationLoop(async (t) => {
  if (POWER.paused) return;
  // the frame cap: a deadline that advances by the frame interval, so the average is the cap whatever the display's rhythm
  // (comparing with the last frame's time rendered every other frame of a 100 Hz rhythm: 50 fps)
  const iv = 1000 / capNow(); if (t < POWER.next - 1) return; POWER.next = t > POWER.next + iv ? t + iv : POWER.next + iv; POWER.last = t;
  clock.update(t); let dt = clock.getDelta(); const c0 = performance.now(); frameDt = dt;
  if (POWER.resume) { dt = Math.min(dt, 1 / 30); POWER.resume = false; }   // back from a pause: no jump
  tuneResolution(dt);
  const PT = PROF ? { t0: c0 } : null, mark = PROF ? (k) => { const n = performance.now(); PT[k] = +(n - (PT.last ?? c0)).toFixed(1); PT.last = n; } : () => {};
  if (intro?.manual && !intro.done) dt = intro.takeStep();            // frame-exact capture
  if (t - lastStream > 400) {
    lastStream = t;
    world.update(focus());
    const sig = world.entries.map((e) => e.level).join();
    if (sig !== lastSig) { lastSig = sig; occ.dirty = true; }
    if (!world.busy) settled++; else settled = 0;
    if (driving) world.updateCollision(focus(), physics);
    if (driving && carReady) physics.car.unstick();
    if (driving) {
      // ready: the player drives (after the intro, or once the world around the car has streamed in)
      if (!window.__drive.ready && (intro ? intro.done : settled > 3)) { window.__drive.ready = true; if (!intro) overlay?.classList.add('is-clear', 'is-done'); hud.style.visibility = ''; }
    } else if (settled > 3 && !window.__drive.ready) { await applyPhase(heroPhase, camera.position); window.__drive.ready = true; }
  }
  renderer.info.autoReset = false; renderer.info.reset();
  if (driving) {
    // hold the car until the ground under it has colliders
    const p = physics.car.pose(1).p;
    if (intro && !intro.done) { if (intro.handed) carReady = true; }
    else if (!carReady && !driver.frozen) {
      // hold the car until the station it stands in has its colliders (route ribbons run under station terrain)
      const near = world.nearest(p).entry?.r.id;
      const at = !qs.has('auto') && spawn ? spawn.p : p, yaw = !qs.has('auto') && spawn ? spawn.yaw : physics.car.yaw();
      if (physics.stations.has(near) && (spawn || qs.has('auto')) && world.drawnHeight(at.x, -at.z) !== null) {
        if (!physics.terrain.covers(at.x, at.z, 20)) physics.terrain.now(at.x, at.z);   // round 15: the ground where it starts
        physics.world.step();                                               // scene queries see new colliders after a step
        const g = physics.groundAt(at.x, at.z);
        if (g !== null) { physics.car.place(at.x, g + 1.2, at.z, yaw); carReady = true; }
      }
    }
    { const f = focus(), v = physics.chassis.linvel(); physics.terrain.update(f.x, f.z, v.x, v.z, mobile ? 2 : 3); }   // round 15: the ground patch follows the car
    const introHolds = intro && !intro.done && !intro.handed;          // the intro moves the car until touchdown
    if (!introHolds && (carReady || driver.frozen) && !paused && (window.__drive.ready || driver.frozen || intro?.handed)) driver.update(dt, { auto: qs.has('auto') });
    if (carReady && !driver.frozen && !paused && (!intro || intro.done) && !view11) safety.update(dt);      // round 15: water, the map's edge
    if ((!intro || intro.done) && !view11) memories.update(dt, physics.car.pose(1).p);
  }
  mark('stream+drive');
  if (driving) await applyPhase(Number(qs.get('phase') ?? 2), view11 ? view11.at : intro && !intro.done ? intro.focus() : physics.car.pose(1).p, { region: true, air: !intro || intro.done });   // the room the car is in
  if (view11) { camera.position.copy(view11.at); camera.lookAt(view11.look); camera.fov = view11.fov; camera.updateProjectionMatrix(); }
  if (intro && !intro.done) intro.update(dt, true);
  mark('phase+intro');
  if (controls.enabled) controls.update();
  world.tick(camera); mark('carpets');
  if (!(hero?.type === 'ORTHO')) roadside.update(driving ? focus() : camera.position);
  mark('roadside');
  if (!(hero?.type === 'ORTHO')) rangeVeg.update(driving ? focus() : camera.position); mark('rangeveg');
  if (driving) { const f = focus(); rangeVeg.colliders(f); roadside.colliders(f); }
  if (meadow && !(hero?.type === 'ORTHO') && !(intro && !intro.done && intro.focus().y > 200)) meadow.update(driving && !view11 ? camera.position : camera.position); mark('meadow');
  csm.update();
  if (!(hero?.type === 'ORTHO') && !qs.has('noocc')) occ.update(camera.position);
  water.update(view, scene);
  mark('csm+occ+water');
  R.render(scene, qs.has('reflview') ? water.cam : view); mark('render');
  if (PROF && performance.now() - c0 > 30) (window.__prof ??= []).push({ at: Math.round(c0), total: +(performance.now() - c0).toFixed(1), ...PT, t0: undefined, last: undefined, progs: renderer.info.programs?.length, tex: renderer.info.memory.textures, geo: renderer.info.memory.geometries });
  frames++; tAcc += dt; cpuAcc += performance.now() - c0;
  if (tAcc > 1) {
    fps = frames / tAcc;
    window.__drive.stats = { fps, cpuMs: cpuAcc / frames, gpuMs: R.gpuMs(), calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      stations: world.entries.filter((e) => e.level >= 0).map((e) => e.r.id + ':L' + e.level).join(' ') };
    if (qs.has('stats') || !hud.dataset.quiet) hud.textContent = `${world.entries.filter((e) => e.level >= 0).map((e) => e.r.id + '·L' + e.level).join('  ')}   ${fps.toFixed(0)} fps${POWER.saver ? ' (saver)' : ''} ×${POWER.scale.toFixed(2)}   ${look ? `${look.A.slice(2)}${look.t > 0.01 ? '→' + look.B.slice(2) + ' ' + look.t : ''} ` : ''}${sky.meta.phases[phase]?.name ?? ''}${world.errors.length ? '  ⚠ ' + world.errors.at(-1) : ''}`;
    frames = 0; tAcc = 0; cpuAcc = 0;
  }
});
