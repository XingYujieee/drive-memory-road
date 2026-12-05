/* Physics on Rapier, ported from the x1ng drive mode (assets/js/drive/physics.js) to metric scale:
   the same raycast vehicle model (centre of mass under the floor, anti-roll bars, engine and brake
   shaping, handbrake, righting) sized as the 4.5 m touring wagon, normal gravity.
   Colliders follow the streamed stations: the terrain as heightfields from the same height tiles,
   everything solid in the station (roads, buildings, walls, props) and the route ribbons as triangle
   meshes, tall instanced things (trees, poles) as cylinders. */
import * as T from 'three';

export const CAR = {
  half: { x: 2.15, y: 0.42, z: 0.98 },                         // body box, forward = +x
  wheel: { x: 1.38, y: -0.12, z: 0.84, r: 0.37, rest: 0.32 },
  mass: 1, com: { x: 0, y: -0.55, z: 0 },
  engine: 9.5, boost: 15, reverse: 5, brake: 0.7, idleBrake: 0.03, handbrake: 1.2,
  top: 24, topBoost: 34, topReverse: 7, steer: 0.5, steerFast: 0.12,
};
const STEP = 1 / 60;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const quatY = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });

export async function createPhysics() {
  const mod = await import('../vendor/rapier/rapier.mjs'); const R = mod.default || mod; await R.init();
  const world = new R.World({ x: 0, y: -9.81, z: 0 }); world.timestep = STEP;
  const stations = new Map();

  function heightfield(body, cols, rows, sx, sz, cx, cz, h) {
    const d = R.ColliderDesc.heightfield(rows, cols, h, { x: sx, y: 1, z: sz }).setTranslation(cx, 0, cz).setFriction(0.9);
    return world.createCollider(d, body);
  }
  function trimesh(body, geo, matrix) {
    const p = geo.getAttribute('position'), v = new Float32Array(p.count * 3), t = new T.Vector3();
    for (let i = 0; i < p.count; i++) { t.fromBufferAttribute(p, i).applyMatrix4(matrix); v[i * 3] = t.x; v[i * 3 + 1] = t.y; v[i * 3 + 2] = t.z; }
    const idx = geo.index ? new Uint32Array(geo.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
    return world.createCollider(R.ColliderDesc.trimesh(v, idx).setFriction(1.0), body);
  }

  /** colliders for a station group (called when it is built at LOD0 / LOD1). Built in slices of at
      most `budget` ms per frame so streaming a station in does not stall the frame (round 7: up to
      0.8 s on a CPU-throttled phone profile at ST07); the previous colliders stay until the new set is
      complete, then the two swap. */
  const tokens = new Map();
  async function addStation(id, group, terrain, budget = 4) {
    const token = {}; tokens.set(id, token);
    const body = world.createRigidBody(R.RigidBodyDesc.fixed()); const cols = [];
    group.updateMatrixWorld(true);
    const o = group.position, jobs = [];
    for (const t of terrain) jobs.push(() => {
      const hf = new Float32Array(t.w * t.h);
      for (let ix = 0; ix < t.w; ix++) for (let iz = 0; iz < t.h; iz++) hf[ix * t.h + iz] = t.data[iz * t.w + ix];
      cols.push(heightfield(body, t.w - 1, t.h - 1, (t.w - 1) * t.step, (t.h - 1) * t.step, o.x + t.x0 + (t.w - 1) * t.step / 2, o.z + t.z0 + (t.h - 1) * t.step / 2, hf));
    });
    const size = new T.Vector3(), c = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(), m = new T.Matrix4(), box = new T.Box3();
    const groundAt = (x, z) => { for (const t of terrain) { const ix = Math.round((x - o.x - t.x0) / t.step), iz = Math.round((z - o.z - t.z0) / t.step);
      if (ix >= 0 && iz >= 0 && ix < t.w && iz < t.h) return t.data[iz * t.w + ix]; } return null; };
    group.traverse((ob) => {
      if (!ob.isMesh || ob.name === 'terrain' || ob.parent?.name === 'carpet') return;
      const mat = [].concat(ob.material)[0], nm = mat?.name || '';
      if (mat?.userData.water || /Cards|叶|leaf|芦苇|草|sky/i.test(nm) || mat?.alphaTest > 0) return;
      const g = ob.geometry; if (!g.boundingBox) g.computeBoundingBox();
      g.boundingBox.getSize(size);
      if (ob.isInstancedMesh) {
        if (size.y < 2.5 || Math.max(size.x, size.z) > 6) return;
        const sz = size.clone();
        jobs.push(() => {
          for (let i = 0; i < ob.count; i++) {
            ob.getMatrixAt(i, m); m.premultiply(ob.matrixWorld); m.decompose(c, q, s);
            const r = Math.min(0.5, 0.15 * Math.max(sz.x, sz.z) * s.x);
            cols.push(world.createCollider(R.ColliderDesc.cylinder(sz.y * s.y / 2, r).setTranslation(c.x, c.y + sz.y * s.y / 2, c.z).setFriction(0.5), body));
          }
        });
        return;
      }
      // everything else solid is a triangle mesh (flat dressing as boxes would swallow the wheel rays)
      if (Math.max(size.x, size.y, size.z) < 0.8 || g.getAttribute('position').count > 200000) return;
      // round 12: nothing the car can reach: a mesh wholly 3 m or more above the ground under it (wall copings, roofs,
      // tower crowns) gets no collider (each was one long single job: 50-100 ms on a phone when a station came in)
      box.copy(g.boundingBox).applyMatrix4(ob.matrixWorld); box.getCenter(c);
      const gz = groundAt(c.x, c.z); if (gz !== null && box.min.y > gz + 3) return;
      jobs.push(() => cols.push(trimesh(body, g, ob.matrixWorld)));
    });
    let t0 = performance.now();
    for (const job of jobs) {
      if (tokens.get(id) !== token) { world.removeRigidBody(body); return 0; }        // superseded or removed
      job();
      if (performance.now() - t0 > budget) { await new Promise((r) => requestAnimationFrame(() => r())); t0 = performance.now(); }
    }
    if (tokens.get(id) !== token) { world.removeRigidBody(body); return 0; }
    const old = stations.get(id); if (old) world.removeRigidBody(old.body);
    stations.set(id, { body, cols });
    return cols.length;
  }
  function removeStation(id) { tokens.delete(id); const s = stations.get(id); if (s) { world.removeRigidBody(s.body); stations.delete(id); } }
  function addRoute(geo) { const body = world.createRigidBody(R.RigidBodyDesc.fixed()); trimesh(body, geo, new T.Matrix4()); }

  /* ---------- the car ---------- */
  const chassis = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 60, 0).setCanSleep(false).setCcdEnabled(true).setAngularDamping(0.6).setLinearDamping(0.05));
  const H = CAR.half;
  const carCols = new Set([
    world.createCollider(R.ColliderDesc.cuboid(H.x, H.y, H.z).setMassProperties(CAR.mass, CAR.com, { x: 0.35, y: 1.2, z: 1.0 }, { x: 0, y: 0, z: 0, w: 1 }).setFriction(0.3).setRestitution(0.1), chassis).handle,
    world.createCollider(R.ColliderDesc.cuboid(1.5, 0.38, 0.92).setTranslation(-0.3, 0.75, 0).setMass(0).setFriction(0.3), chassis).handle]);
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
      const steerMax = CAR.steer + (CAR.steerFast - CAR.steer) * smooth(4, 28, sp);
      const want = input.steer !== undefined ? clamp(input.steer, -1, 1) : (input.left - input.right);
      car.steer += (want * steerMax - car.steer) * Math.min(1, STEP * 10);
      const side = 1.7 - 0.3 * smooth(8, 30, sp);
      for (let i = 0; i < 4; i++) {
        const rear = i >= 2;
        vehicle.setWheelEngineForce(i, engine * (rear ? 0.6 : 0.4));
        vehicle.setWheelBrake(i, input.hand && rear ? CAR.handbrake : brake);
        vehicle.setWheelSteering(i, rear ? 0 : car.steer);
        vehicle.setWheelSideFrictionStiffness(i, input.hand && rear ? 0.45 : side);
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
      const t = chassis.translation(), g = groundAt(t.x, t.z);
      if (g === null || g - t.y < 0.05) return false;
      const v = chassis.linvel(); chassis.setTranslation({ x: t.x, y: g + 1.0, z: t.z }, true); chassis.setLinvel({ x: v.x, y: 0, z: v.z }, true);
      capture(prev); capture(curr); return true;
    },
    pose(alpha) { const a = clamp(alpha, 0, 1); return { p: prev.p.clone().lerp(curr.p, a), q: prev.q.clone().slerp(curr.q, a) }; },
  };
  let acc = 0;
  function step(dt, input) {
    acc += Math.min(dt, 0.1); let n = 0;
    while (acc >= STEP && n < 5) {
      car.control(input); vehicle.updateVehicle(STEP, R.QueryFilterFlags.EXCLUDE_SENSORS); world.step();
      [prev, curr] = [curr, prev]; capture(curr); acc -= STEP; n++;
    }
    if (n === 5) acc = 0;
    return acc / STEP;
  }
  /** ground height under (x, z) from the colliders, or null */
  function groundAt(x, z) {
    const hit = world.castRay(new R.Ray({ x, y: 2000, z }, { x: 0, y: -1, z: 0 }), 4000, true, undefined, undefined, undefined, undefined,
      (col) => !carCols.has(col.handle));
    return hit ? 2000 - hit.timeOfImpact : null;
  }
  capture(prev); capture(curr);
  return { R, world, car, step, addStation, removeStation, addRoute, groundAt, stations };
}
