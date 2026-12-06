/* Physics on Rapier, ported from the x1ng drive mode (assets/js/drive/physics.js) to metric scale:
   the same raycast vehicle model (centre of mass under the floor, anti-roll bars, engine and brake
   shaping, handbrake, righting) sized as the 4.5 m touring wagon, normal gravity.
   Round 15 · collision is independent of what LOD is drawn:
   · the ground: one heightfield around the car, sampled from the ground as drawn (world.drawnHeight: whichever
     station's tiles are loaded there, at their drawn resolution), rebuilt in slices as the car moves; it used to be
     each station's tiles at LOD0/1 only, so between stations the car fell through where the tile's station was at
     LOD2, and where two stations' heightfields met the chassis struck the lip between them (the 'phantom stops')
   · the road ribbons as drawn (land.js roadGeometry)
   · each station's collision set (tools/build_colliders.mjs), loaded within 700 m whatever its LOD: trunk capsules,
     hulls, meshes; what the car cannot reach (its bottom 2.6 m above all the ground around it) only stops the camera
   · the ranges' trees and the roadside rocks near the car (land.js), added and removed as it moves
   Collision groups: the car meets solids and the ground; the camera's sphere cast also meets the camera-only parts.
   Slope limit: on ground steeper than 35 deg the engine does not push uphill and the tyres lose grip: the car slides. */
import * as T from 'three';

export const CAR = {
  half: { x: 2.15, y: 0.42, z: 0.98 },                         // body box, forward = +x
  wheel: { x: 1.38, y: -0.12, z: 0.84, r: 0.37, rest: 0.32 },
  mass: 1, com: { x: 0, y: -0.55, z: 0 },
  engine: 9.5, boost: 15, reverse: 5, brake: 0.7, idleBrake: 0.03, handbrake: 1.2,
  top: 24, topBoost: 34, topReverse: 7, steer: 0.5, steerFast: 0.12,
};
const STEP = 1 / 60;
const BIT = { SOLID: 1, CAM: 2, CAR: 4, GROUND: 8, CAMQ: 16 }, grp = (m, f) => ((m << 16) | f) >>> 0;
export const GRP = { solid: grp(BIT.SOLID | BIT.CAM, BIT.CAR | BIT.CAMQ), camOnly: grp(BIT.CAM, BIT.CAMQ), ground: grp(BIT.GROUND, BIT.CAR | BIT.CAMQ),
  car: grp(BIT.CAR, BIT.SOLID | BIT.GROUND), camQ: grp(BIT.CAMQ, BIT.SOLID | BIT.CAM | BIT.GROUND) };
const SLOPE = { from: Math.cos(35 * Math.PI / 180), to: Math.cos(44 * Math.PI / 180) };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const quatY = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });

export async function createPhysics() {
  const mod = await import('../vendor/rapier/rapier.mjs'); const R = mod.default || mod; await R.init();
  const world = new R.World({ x: 0, y: -9.81, z: 0 }); world.timestep = STEP;
  const stations = new Map();

  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const names = new Map();                                                 // collider handle → what it is (debugging, the crash test)
  function trimeshDesc(v, idx) { return R.ColliderDesc.trimesh(v, idx, R.TriMeshFlags.FIX_INTERNAL_EDGES); }
  function trimesh(body, geo, matrix) {
    const p = geo.getAttribute('position'), v = new Float32Array(p.count * 3), t = new T.Vector3();
    for (let i = 0; i < p.count; i++) { t.fromBufferAttribute(p, i).applyMatrix4(matrix); v[i * 3] = t.x; v[i * 3 + 1] = t.y; v[i * 3 + 2] = t.z; }
    const idx = geo.index ? new Uint32Array(geo.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
    return world.createCollider(trimeshDesc(v, idx).setFriction(1.0).setCollisionGroups(GRP.ground), body);
  }
  /** a capsule between a and b (three), radius r */
  function capsuleDesc(a, b, r) {
    const d = new T.Vector3().subVectors(b, a), len = d.length(), q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), len > 1e-4 ? d.clone().normalize() : new T.Vector3(0, 1, 0)), m = a.clone().add(b).multiplyScalar(0.5);
    return R.ColliderDesc.capsule(Math.max(0.01, len / 2), r).setTranslation(m.x, m.y, m.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
  }
  /* ---------- the station collision sets ---------- */
  const sets = new Map(), tokens = new Map(), roofs = new Set();   // roofs: collider handles the tyres find no grip on          // names: collider handle → its shape (debugging)
  /** add a station's set (world.collisionSet): shapes in the station frame, `matrix` places them; reach(box) says whether
      the car can get to a box (else the shape only stops the camera). Built in slices of `budget` ms per frame. */
  async function addSet(id, C, reach, budget = 4) {
    const token = {}; tokens.set(id, token);
    const body = world.createRigidBody(R.RigidBodyDesc.fixed()), cols = [], v = new T.Vector3(), bb = new T.Box3(), M = C.matrix;
    let t0 = performance.now(), n = 0;
    for (const sh of C.shapes) {
      if (tokens.get(id) !== token) { world.removeRigidBody(body); return 0; }
      const k = sh.t === 'cap' ? 2 : sh.n, P = new Float32Array(k * 3);
      const u = (sh.u ?? 1) / 100; for (let i = 0; i < k; i++) { v.set(sh.bb[0] + C.q[sh.q + i * 3] * u, sh.bb[1] + C.q[sh.q + i * 3 + 1] * u, sh.bb[2] + C.q[sh.q + i * 3 + 2] * u).applyMatrix4(M); P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z; }
      bb.min.set(sh.bb[0], sh.bb[1], sh.bb[2]); bb.max.set(sh.bb[3], sh.bb[4], sh.bb[5]); bb.applyMatrix4(M);
      const g = sh.k === 'ground' ? GRP.ground : sh.k === 'cam' ? GRP.camOnly : reach(bb) ? GRP.solid : GRP.camOnly;
      let d = null;
      if (sh.t === 'cap') d = capsuleDesc(new T.Vector3(P[0], P[1], P[2]), new T.Vector3(P[3], P[4], P[5]), sh.r);
      else if (sh.t === 'hull') d = R.ColliderDesc.convexHull(P);
      else d = trimeshDesc(P, C.I.slice(sh.i, sh.i + sh.m));
      const box = () => { const c = bb.getCenter(new T.Vector3()), z = bb.getSize(new T.Vector3()); return R.ColliderDesc.cuboid(Math.max(0.03, z.x / 2), Math.max(0.03, z.y / 2), Math.max(0.03, z.z / 2)).setTranslation(c.x, c.y, c.z); };
      const fin = (x) => x.setFriction(sh.k === 'ground' ? 1.0 : sh.k === 'roof' ? 0.0 : 0.5).setCollisionGroups(g);
      let col; try { col = world.createCollider(fin(d ?? box()), body); } catch (err) { col = world.createCollider(fin(box()), body); }   // (a shape Rapier cannot build: its box, not the whole station lost)
      cols.push(col); if (sh.k === 'roof') roofs.add(col.handle); names.set(col.handle, id + ' · ' + sh.t + ' · ' + sh.nm); n++;
      if (performance.now() - t0 > budget) { await frame(); t0 = performance.now(); }
    }
    if (tokens.get(id) !== token) { world.removeRigidBody(body); return 0; }
    const old = sets.get(id); if (old) world.removeRigidBody(old.body);
    sets.set(id, { body, cols });
    return n;
  }
  function removeSet(id) { tokens.delete(id); const s = sets.get(id); if (s) { for (const c of s.cols) { roofs.delete(c.handle); names.delete(c.handle); } world.removeRigidBody(s.body); sets.delete(id); } }
  function addRoute(geo) { const body = world.createRigidBody(R.RigidBodyDesc.fixed()); names.set(trimesh(body, geo, new T.Matrix4()).handle, 'road ribbon'); }

  /* ---------- the ground: one heightfield around the car, from the ground as drawn ---------- */
  const terrain = {
    size: 200, step: 1, patch: null, job: null, dirtyFlag: false,
    /** height(x, z) (three) → drawn height or null */
    height: null,
    covers(x, z, m = 0) { const p = this.patch; return !!p && Math.abs(x - p.cx) < this.size / 2 - m && Math.abs(z - p.cz) < this.size / 2 - m; },
    dirty() { this.dirtyFlag = true; },
    start(cx, cz) {
      const n = Math.round(this.size / this.step) + 1;
      this.job = { cx: Math.round(cx / this.step) * this.step, cz: Math.round(cz / this.step) * this.step, n, data: new Float32Array(n * n), ok: new Uint8Array(n * n), ix: 0 };
      this.dirtyFlag = false;
    },
    /** work on the current job for `budget` ms; true when a new patch went in */
    tick(budget) {
      const J = this.job; if (!J || !this.height) return false; const t0 = performance.now(), h0 = this.size / 2;
      while (J.ix < J.n) {
        const x = J.cx - h0 + J.ix * this.step;
        for (let iz = 0; iz < J.n; iz++) { const h = this.height(x, J.cz - h0 + iz * this.step); const k = J.ix * J.n + iz; if (h !== null) { J.data[k] = h; J.ok[k] = 1; } }
        J.ix++; if (performance.now() - t0 > budget) return false;
      }
      // where nothing is loaded (the world's edge), the nearest known height along the column, then the row
      let any = false; for (let k = 0; k < J.ok.length; k++) if (J.ok[k]) { any = true; break; }
      if (!any) { this.job = null; return false; }
      const fill = (get, set, ok, len) => { let last = null; for (let i = 0; i < len; i++) { if (ok(i)) last = get(i); else if (last !== null) set(i, last); } last = null; for (let i = len - 1; i >= 0; i--) { if (ok(i)) last = get(i); else if (last !== null && !ok(i)) set(i, last); } };
      for (let ix = 0; ix < J.n; ix++) { const o = ix * J.n; fill((i) => J.data[o + i], (i, v) => { if (!J.ok[o + i]) { J.data[o + i] = v; J.ok[o + i] = 2; } }, (i) => J.ok[o + i] === 1, J.n); }
      for (let iz = 0; iz < J.n; iz++) fill((i) => J.data[i * J.n + iz], (i, v) => { if (!J.ok[i * J.n + iz]) { J.data[i * J.n + iz] = v; J.ok[i * J.n + iz] = 2; } }, (i) => J.ok[i * J.n + iz] > 0, J.n);
      const body = world.createRigidBody(R.RigidBodyDesc.fixed());
      names.set(world.createCollider(R.ColliderDesc.heightfield(J.n - 1, J.n - 1, J.data, { x: this.size, y: 1, z: this.size }, R.HeightFieldFlags.FIX_INTERNAL_EDGES).setTranslation(J.cx, 0, J.cz).setFriction(0.9).setCollisionGroups(GRP.ground), body).handle, 'ground (drawn)');
      const next = { body, cx: J.cx, cz: J.cz, n: J.n, data: J.data };
      // the ground drawn under the car can change between two patches (a station switched LOD, a tile streamed in): if the
      // new one is higher under the car, lift the car by the difference, or it starts inside the ground and stops dead
      // (a 'phantom' stop at 24 m/s on ST01 → ST04, round 15) or drops through it
      if (this.patch) { const t = chassis.translation(); let lift = 0, below = Infinity;
        for (const [dx, dz] of [[0, 0], [2.3, 1.1], [2.3, -1.1], [-2.3, 1.1], [-2.3, -1.1]]) { const a = this.sample(next, t.x + dx, t.z + dz), b = this.sample(this.patch, t.x + dx, t.z + dz);
          if (a !== null && b !== null) { lift = Math.max(lift, a - b); below = Math.min(below, t.y - b); } }
        if (lift > 0.02 && below < 2.5) chassis.setTranslation({ x: t.x, y: t.y + lift + 0.02, z: t.z }, true); }
      if (this.patch) world.removeRigidBody(this.patch.body);
      this.patch = next; this.job = null;
      return true;
    },
    /** a patch's height at (x, z), bilinear over its samples (as built: column ix along x, row iz along z); null outside */
    sample(P, x, z) {
      const h0 = this.size / 2, fx = (x - P.cx + h0) / this.step, fz = (z - P.cz + h0) / this.step; if (fx < 0 || fz < 0 || fx > P.n - 1 || fz > P.n - 1) return null;
      const i = Math.min(P.n - 2, Math.floor(fx)), j = Math.min(P.n - 2, Math.floor(fz)), u = fx - i, v = fz - j, d = P.data, n = P.n;
      return (d[i * n + j] * (1 - u) + d[(i + 1) * n + j] * u) * (1 - v) + (d[i * n + j + 1] * (1 - u) + d[(i + 1) * n + j + 1] * u) * v;
    },
    /** keep a patch around (x, z), moving with velocity (vx, vz): start the next one well before the car leaves this one */
    update(x, z, vx = 0, vz = 0, budget = 3) {
      if (!this.job && (this.dirtyFlag || !this.covers(x, z, this.size * 0.3))) this.start(x + vx * 1.0, z + vz * 1.0);
      return this.tick(budget);
    },
    /** a patch around (x, z) now (teleports, the intro's touchdown) */
    now(x, z) { this.start(x, z); this.tick(1e9); },
  };

  /* ---------- colliders that come and go with the car: the ranges' trees, the roadside rocks (land.js) ---------- */
  const dynBody = world.createRigidBody(R.RigidBodyDesc.fixed()), dyn = new Map();
  /** wanted: Map key → () => ColliderDesc; adds the new ones and removes the ones no longer wanted */
  function syncDynamic(prefix, wanted) {
    for (const [k, c] of dyn) if (k.startsWith(prefix) && !wanted.has(k)) { names.delete(c.handle); world.removeCollider(c, false); dyn.delete(k); }
    for (const [k, mk] of wanted) if (!dyn.has(k)) { const d = mk(); if (d) { const c = world.createCollider(d.setCollisionGroups(GRP.solid).setFriction(0.5), dynBody); dyn.set(k, c); names.set(c.handle, k); } }
  }
  /* ---------- the car ---------- */
  const chassis = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 60, 0).setCanSleep(false).setCcdEnabled(true).setAngularDamping(0.6).setLinearDamping(0.05));
  const H = CAR.half;
  const carCols = new Set([
    world.createCollider(R.ColliderDesc.cuboid(H.x, H.y, H.z).setMassProperties(CAR.mass, CAR.com, { x: 0.35, y: 1.2, z: 1.0 }, { x: 0, y: 0, z: 0, w: 1 }).setFriction(0.3).setRestitution(0.1).setCollisionGroups(GRP.car), chassis).handle,
    world.createCollider(R.ColliderDesc.cuboid(1.5, 0.38, 0.92).setTranslation(-0.3, 0.75, 0).setMass(0).setFriction(0.3).setCollisionGroups(GRP.car), chassis).handle]);
  const vehicle = world.createVehicleController(chassis);
  const W = CAR.wheel, WHEELS = [[W.x, W.y, W.z], [W.x, W.y, -W.z], [-W.x, W.y, W.z], [-W.x, W.y, -W.z]];
  WHEELS.forEach(([x, y, z], i) => {
    vehicle.addWheel({ x, y, z }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, W.rest, W.r);
    vehicle.setWheelSuspensionStiffness(i, 30); vehicle.setWheelSuspensionCompression(i, 3.0); vehicle.setWheelSuspensionRelaxation(i, 2.6);
    vehicle.setWheelMaxSuspensionTravel(i, 0.3); vehicle.setWheelMaxSuspensionForce(i, 400);
    vehicle.setWheelFrictionSlip(i, 1.6); vehicle.setWheelSideFrictionStiffness(i, 1.6);
  });
  const qRot = (q, [vx, vy, vz]) => { const v = new T.Vector3(vx, vy, vz).applyQuaternion(new T.Quaternion(q.x, q.y, q.z, q.w)); return [v.x, v.y, v.z]; };
  const hardPoint = (i) => { const p = chassis.translation(), [x, y, z] = qRot(chassis.rotation(), WHEELS[i]); return { x: p.x + x, y: p.y + y, z: p.z + z }; };
  const snap = () => ({ p: new T.Vector3(), q: new T.Quaternion() });
  let prev = snap(), curr = snap();
  const capture = (s) => { const p = chassis.translation(), q = chassis.rotation(); s.p.set(p.x, p.y, p.z); s.q.set(q.x, q.y, q.z, q.w); };
  const car = {
    steer: 0, upsideT: 0, contacts: 0,
    forward() { return qRot(chassis.rotation(), [1, 0, 0]); },
    up() { return qRot(chassis.rotation(), [0, 1, 0]); },
    speed() { const v = chassis.linvel(), f = car.forward(); return v.x * f[0] + v.y * f[1] + v.z * f[2]; },
    yaw() { const f = car.forward(); return Math.atan2(-f[2], f[0]); },
    place(x, y, z, yaw) {
      chassis.setTranslation({ x, y, z }, true); chassis.setRotation(quatY(yaw), true);
      chassis.setLinvel({ x: 0, y: 0, z: 0 }, true); chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
      car.steer = 0; capture(prev); capture(curr);
    },
    /** linear velocity (three m/s): the intro hands the car over while it is still falling onto the road */
    setVelocity(x, y, z) { chassis.setLinvel({ x, y, z }, true); },
    control(input) {
      const fs = car.speed(), sp = Math.abs(fs), top = input.boost ? CAR.topBoost : CAR.top;
      const against = (input.gas && fs < -0.8) || (input.brake && fs > 0.8);
      let engine = 0, brake = input.gas || input.brake ? 0 : CAR.idleBrake;
      if (input.gas && !against) engine = (input.boost ? CAR.boost : CAR.engine) * clamp((top - fs) / 4, 0, 1);
      if (input.brake && !against) engine = -CAR.reverse * clamp((CAR.topReverse + fs) / 2, 0, 1);
      if (against) brake = CAR.brake;
      // round 15: the slope limit. On ground steeper than 35 deg (44 deg: fully) the engine does not push uphill and the tyres lose
      // their grip, so the car slides back down instead of climbing a pyramid face or a gorge wall
      let nx = 0, ny = 0, nz = 0, nc = 0;
      for (let i = 0; i < 4; i++) if (vehicle.wheelIsInContact(i)) { const n = vehicle.wheelContactNormal(i); if (n) { nx += n.x; ny += n.y; nz += n.z; nc++; } }
      let grip = 1; car.slope = 0;
      if (nc) { const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; car.slope = Math.acos(clamp(ny, -1, 1));
        const steep = smooth(SLOPE.from, SLOPE.to, ny) * (ny < SLOPE.from ? 1 : 0), h = Math.hypot(nx, nz);
        if (steep > 0 && h > 1e-3) { const f = car.forward(), upF = -(f[0] * nx + f[2] * nz) / h;            // > 0: facing uphill
          if ((engine > 0 && upF > 0.1) || (engine < 0 && upF < -0.1)) engine *= 1 - steep;
          grip = 1 - 0.92 * steep; } }
      // roofs are not for driving on: tyres on a roof find no grip (the car slides off it)
      let onRoof = 0; for (let i = 0; i < 4; i++) if (vehicle.wheelIsInContact(i)) { const o = vehicle.wheelGroundObject(i); if (o && roofs.has(o.handle)) onRoof++; }
      if (onRoof) { grip = Math.min(grip, 0.06); engine *= 0.2; }
      car.onRoof = onRoof; car.grip = grip;
      // round 15: in water (safety.js sets car.water, metres over the wheels) the drive goes and the water drags
      const wd = clamp((car.water ?? 0) / 0.6, 0, 1); if (wd > 0) engine *= 1 - wd; chassis.setLinearDamping(0.05 + wd * 2.5);
      const steerMax = CAR.steer + (CAR.steerFast - CAR.steer) * smooth(4, 28, sp);
      const want = input.steer !== undefined ? clamp(input.steer, -1, 1) : (input.left - input.right);
      car.steer += (want * steerMax - car.steer) * Math.min(1, STEP * 10);
      const side = 1.7 - 0.3 * smooth(8, 30, sp);
      for (let i = 0; i < 4; i++) {
        const rear = i >= 2;
        vehicle.setWheelEngineForce(i, engine * (rear ? 0.6 : 0.4));
        vehicle.setWheelBrake(i, input.hand && rear ? CAR.handbrake : brake);
        vehicle.setWheelSteering(i, rear ? 0 : car.steer);
        vehicle.setWheelSideFrictionStiffness(i, (input.hand && rear ? 0.45 : side) * grip);
        vehicle.setWheelFrictionSlip(i, 1.6 * grip);
      }
      let n = 0; for (let i = 0; i < 4; i++) if (vehicle.wheelIsInContact(i)) n++;
      car.contacts = n; chassis.setAngularDamping(0.6 + n * 0.4);
      const up = car.up();
      if (up[1] > 0.3) for (const a of [0, 2]) {
        const b = a + 1; if (!vehicle.wheelIsInContact(a) || !vehicle.wheelIsInContact(b)) continue;
        const la = vehicle.wheelSuspensionLength(a), lb = vehicle.wheelSuspensionLength(b); if (la == null || lb == null) continue;
        const k = clamp((lb - la) * 0.9, -0.08, 0.08);
        chassis.applyImpulseAtPoint({ x: up[0] * k, y: up[1] * k, z: up[2] * k }, hardPoint(a), true);
        chassis.applyImpulseAtPoint({ x: -up[0] * k, y: -up[1] * k, z: -up[2] * k }, hardPoint(b), true);
      }
      const tilt = Math.acos(clamp(up[1], -1, 1));
      if (tilt > 0.6 && n < 2) { const k = (tilt - 0.6) * 0.02; chassis.applyTorqueImpulse({ x: up[2] * k, y: 0, z: -up[0] * k }, true); }
      car.upsideT = up[1] < 0.25 ? car.upsideT + STEP : 0;
      const p = chassis.translation();
      if (car.upsideT > 1.6) { car.place(p.x, p.y + 2, p.z, car.yaw()); car.upsideT = 0; }
    },
    /** lift the car back onto the surface if it ended up under it (colliders rebuilt over it), keeping its speed */
    unstick() {
      // round 15: only from under the drawn ground (terrain.height). It cast down from 2 km and lifted the car onto whatever was
      // highest overhead: beside a hall, onto its roof (how the car got onto the Crescent Lake temple roofs)
      const t = chassis.translation(), g = terrain.height?.(t.x, t.z) ?? null;
      if (g === null || g - (t.y - 0.8) < 0.3) return false;
      const v = chassis.linvel(); chassis.setTranslation({ x: t.x, y: g + 1.0, z: t.z }, true); chassis.setLinvel({ x: v.x, y: 0, z: v.z }, true);
      capture(prev); capture(curr); return true;
    },
    pose(alpha) { const a = clamp(alpha, 0, 1); return { p: prev.p.clone().lerp(curr.p, a), q: prev.q.clone().slerp(curr.q, a) }; },
  };
  let acc = 0;
  function step(dt, input) {
    acc += Math.min(dt, 0.1); let n = 0;
    while (acc >= STEP && n < 5) {
      car.control(input); vehicle.updateVehicle(STEP, R.QueryFilterFlags.EXCLUDE_SENSORS, GRP.car); world.step();
      [prev, curr] = [curr, prev]; capture(curr); acc -= STEP; n++;
    }
    if (n === 5) acc = 0;
    return acc / STEP;
  }
  /** ground height under (x, z) from the colliders, or null */
  function groundAt(x, z) {
    const hit = world.castRay(new R.Ray({ x, y: 2000, z }, { x: 0, y: -1, z: 0 }), 4000, true, undefined, GRP.car, undefined, chassis);
    return hit ? 2000 - hit.timeOfImpact : null;
  }
  /** the chase camera: a sphere of radius r swept from `from` to `to` (three); the fraction of the way it gets (1: clear) */
  const ball = new R.Ball(0.35), ID = { x: 0, y: 0, z: 0, w: 1 };
  function castCamera(from, to) {
    const v = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const hit = world.castShape(from, ID, v, ball, 0, 1, true, undefined, GRP.camQ, undefined, chassis);
    if (!hit) return 1; const t = hit.time_of_impact ?? hit.timeOfImpact ?? 1; return clamp(t, 0, 1);
  }
  capture(prev); capture(curr);
  return { R, world, car, step, addSet, removeSet, sets, stations: sets, names, addRoute, groundAt, terrain, syncDynamic, castCamera, chassis, carCols, GRP, capsuleDesc };
}
