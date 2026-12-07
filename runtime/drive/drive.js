/* Driving: input, the car model, the chase camera and an autopilot.
   Controls (as the x1ng drive mode): W/↑ gas, S/↓ brake and reverse, A D/← → steer, Shift boost,
   Space handbrake, drag to look around, R back onto the road. Touch: left half steers (drag),
   right half is the pedal (hold; lower third brakes).
   Autopilot (?auto): follows the manifest routes from station to station at road speed; used to
   measure frame time while stations stream in and out. */
import * as T from 'three';
import { TOY } from './toy.js';
import { b2t } from './util.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

export class Driver {
  constructor({ scene, camera, physics, world, canvas, ktx }) {
    Object.assign(this, { scene, camera, physics, world, canvas });
    this.input = { gas: 0, brake: 0, left: 0, right: 0, boost: 0, hand: 0 };
    this.orbit = TOY ? { yaw: 0, pitch: 0.34, dist: 11.5, drag: false, idle: 0 } : { yaw: 0, pitch: 0.16, dist: 10, drag: false, idle: 0 };   // round 16: the toy look rides higher
    this.camPos = new T.Vector3(); this.camLook = new T.Vector3(); this.first = true;
    this.model = new T.Group(); scene.add(this.model);
    this.loaded = world.gltf.loadAsync(new URL('./car.glb', import.meta.url).href).then((g) => {
      g.scene.rotation.y = -Math.PI / 2;                               // mesh length runs along -z; physics forward is +x
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; for (const m of [].concat(o.material)) world.prep(m); } });
      this.model.add(g.scene);
    });
    this.bindInput();
    this.routes = world.routes.map((r) => ({ id: r.id, pts: r.points.map(b2t) }));
  }
  bindInput() {
    const k = { KeyW: 'gas', ArrowUp: 'gas', KeyS: 'brake', ArrowDown: 'brake', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'hand' };
    addEventListener('keydown', (e) => { if (k[e.code]) { this.input[k[e.code]] = 1; e.preventDefault(); } if (e.code === 'KeyR') this.rescue(); });
    addEventListener('keyup', (e) => { if (k[e.code]) this.input[k[e.code]] = 0; });
    const touches = new Map();
    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        const side = e.clientX < innerWidth / 2 ? 'steer' : 'pedal'; touches.set(e.pointerId, { side, x0: e.clientX });
        if (side === 'pedal') { const brake = e.clientY > innerHeight * 0.66; this.input.gas = brake ? 0 : 1; this.input.brake = brake ? 1 : 0; }
      } else { this.orbit.drag = true; this.orbit.idle = 0; }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const t = touches.get(e.pointerId);
      if (t?.side === 'steer') this.input.steer = clamp((e.clientX - t.x0) / 70, -1, 1) * -1;
      else if (this.orbit.drag) { this.orbit.yaw -= e.movementX * 0.006; this.orbit.pitch = clamp(this.orbit.pitch + e.movementY * 0.004, -0.05, 0.9); this.orbit.idle = 0; }
    });
    const up = (e) => {
      const t = touches.get(e.pointerId);
      if (t?.side === 'steer') delete this.input.steer;
      if (t?.side === 'pedal') { this.input.gas = 0; this.input.brake = 0; }
      touches.delete(e.pointerId); this.orbit.drag = false;
    };
    this.canvas.addEventListener('pointerup', up); this.canvas.addEventListener('pointercancel', up);
    this.canvas.addEventListener('wheel', (e) => { this.orbit.dist = clamp(this.orbit.dist * (1 + e.deltaY * 0.001), 6, 30); }, { passive: true });
  }
  /** start at the beginning of a route (three-space), facing along it */
  start(routeId = 'ST01_ST02', reverse = false) {
    const r = this.routes.find((x) => x.id === routeId) ?? this.routes[0];
    const pts = reverse ? [...r.pts].reverse() : r.pts, a = pts[2], b = pts[6];
    this.physics.car.place(a.x, a.y + 1.2, a.z, Math.atan2(-(b.z - a.z), b.x - a.x));
    this.path = { pts, i: 2, id: r.id };
  }
  rescue() {
    const p = this.physics.car.pose(1).p;
    let best = null, bd = Infinity;
    for (const r of this.routes) for (let i = 1; i < r.pts.length - 1; i++) { const d = r.pts[i].distanceToSquared(p); if (d < bd) { bd = d; best = [r, i]; } }
    if (!best) return;
    const [r, i] = best, a = r.pts[i], b = r.pts[i + 1];
    this.physics.car.place(a.x, a.y + 1.5, a.z, Math.atan2(-(b.z - a.z), b.x - a.x));
  }
  /** survey: put the car on route `id` at arc length s (m), facing along it (or back), and hold it there */
  survey(id, s, reverse = false) {
    const r = this.routes.find((x) => x.id === id), pts = r.pts;
    let acc = 0, i = 0;
    while (i < pts.length - 2 && acc + pts[i].distanceTo(pts[i + 1]) < s) { acc += pts[i].distanceTo(pts[i + 1]); i++; }
    const t = Math.min(1, (s - acc) / Math.max(1e-3, pts[i].distanceTo(pts[i + 1])));
    const p = pts[i].clone().lerp(pts[i + 1], t), d = pts[i + 1].clone().sub(pts[i]); if (reverse) d.negate();
    this.frozen = true; this.physics.car.place(p.x, p.y + 1.0, p.z, Math.atan2(-d.z, d.x));
    this.orbit.yaw = 0; this.orbit.pitch = 0.16; this.first = true;
    return p;
  }
  /** survey: drop the held car onto the rendered surface under it (colliders may not exist there yet) */
  settle() {
    const c = this.physics.car, p = c.pose(1).p, ray = new T.Raycaster(new T.Vector3(p.x, p.y + 300, p.z), new T.Vector3(0, -1, 0));
    const hits = ray.intersectObjects(this.scene.children, true).filter((h) => h.object.isMesh && !h.object.isInstancedMesh && h.object.name !== 'sky dome'
      && !this.model.getObjectById(h.object.id) && !([].concat(h.object.material)[0]?.alphaTest > 0) && h.object.parent?.name !== 'carpet');
    if (!hits.length) return null;
    c.place(p.x, hits[0].point.y + 0.81, p.z, c.yaw()); this.first = true;
    return hits[0].point.y;
  }
  /** route lengths in metres */
  routeLengths() { return Object.fromEntries(this.routes.map((r) => [r.id, r.pts.reduce((a, p, k) => a + (k ? p.distanceTo(r.pts[k - 1]) : 0), 0)])); }
  /* autopilot: a tour over the route graph, one station after another */
  autopilot(tour) { this.tour = tour.map((s) => ({ id: s.replace(/^-/, ''), rev: s.startsWith('-') })); this.leg = 0; this.start(this.tour[0].id, this.tour[0].rev); }
  autoInput() {
    const car = this.physics.car, pose = car.pose(1), p = pose.p, P = this.path;
    // no progress for 3 s (blocked by a wall where routes meet a station): take the next leg
    const now = performance.now();
    if (!this.lastMove || p.distanceTo(this.lastMove.p) > 3) this.lastMove = { p: p.clone(), t: now };
    else if (now - this.lastMove.t > 3000) { P.i = P.pts.length; this.lastMove = null; }
    // (horizontal: in a station's core the surveyed line can run metres above the ground drawn there, ST03 → ST04)
    const hd = (a) => Math.hypot(a.x - p.x, a.z - p.z);
    while (P.i < P.pts.length - 1 && hd(P.pts[P.i]) < 14) P.i++;
    if (P.i >= P.pts.length - 1 || hd(P.pts[P.pts.length - 1]) < 12) {
      this.leg = (this.leg + 1) % this.tour.length; const l = this.tour[this.leg];
      const r = this.routes.find((x) => x.id === l.id); this.path = { pts: l.rev ? [...r.pts].reverse() : r.pts, i: 1, id: r.id };
      if (hd(this.path.pts[0]) > 40 || !this.lastMove) this.start(l.id, l.rev);
      this.lastMove = null;
      return;
    }
    const tgt = P.pts[P.i], f = car.forward(), want = Math.atan2(-(tgt.z - p.z), tgt.x - p.x), have = Math.atan2(-f[2], f[0]);
    const d = Math.atan2(Math.sin(want - have), Math.cos(want - have));
    const sp = car.speed(), target = Math.abs(d) > 0.5 ? 9 : 19;
    Object.assign(this.input, { steer: clamp(d * 2.2, -1, 1), gas: sp < target ? 1 : 0, brake: sp > target + 4 ? 1 : 0, boost: 0, hand: 0 });
  }
  update(dt, { auto }) {
    if (auto && !this.frozen) this.autoInput();          // a held car (survey, screenshots) is not 'stuck'
    const alpha = this.frozen ? 1 : this.physics.step(dt, this.input);   // survey: the car is held where it was put
    const { p, q } = this.physics.car.pose(alpha);
    this.model.position.copy(p).add(new T.Vector3(0, -(0.12 + 0.32 + 0.37), 0).applyQuaternion(q));   // chassis centre → wheel contact
    this.model.quaternion.copy(q);
    // chase camera: behind the car, drifting back to centre when the player is not looking around
    const car = this.physics.car, f = car.forward(), yaw = Math.atan2(-f[2], f[0]);
    this.orbit.idle += dt; if (!this.orbit.drag && this.orbit.idle > 2) this.orbit.yaw = damp(this.orbit.yaw, 0, 1.5, dt);
    const sp = Math.abs(car.speed()), dist = this.orbit.dist * (1 + sp * 0.008), a = yaw + Math.PI + this.orbit.yaw;
    const at = (d, pitch) => { const w = new T.Vector3(p.x + Math.cos(a) * d * Math.cos(pitch), p.y + 1.6 + Math.sin(pitch) * d, p.z - Math.sin(a) * d * Math.cos(pitch));
      const g = this.physics.groundAt(w.x, w.z); if (g !== null) w.y = Math.max(w.y, g + 1.2); return w; };
    let want = at(dist, this.orbit.pitch);
    const look = new T.Vector3(p.x + f[0] * 4, p.y + 1.3, p.z + f[2] * 4);
    // round 15: camera collision. A sphere (0.35 m) swept from just above the car body toward where the camera wants to be:
    // it stops short of walls, houses, trunks, tree crowns and the ground (and the parts of buildings the car cannot reach).
    // If the way is shut (under a tree's crown, beside a wall) it tries lower and closer before settling for the hit: the
    // first of [as wanted, half the pitch, level, level and closer] the sweep reaches. It moves in at once, eases back out; the
    // eased position is swept again, so it is never inside anything.
    const origin = new T.Vector3(p.x, p.y + 0.55, p.z), cast = this.physics.castCamera;
    if (cast) {
      let best = null;
      for (const [d, pt] of [[dist, this.orbit.pitch], [dist, this.orbit.pitch * 0.5], [dist, 0.02], [dist * 0.6, 0.02]]) {
        const w = pt === this.orbit.pitch && d === dist ? want : at(d, pt), t = cast(origin, w);
        if (t > 0.97) { best = { w, t: 1 }; break; } if (!best || t * d > best.t * best.d) best = { w, t, d };
      }
      want = best.t >= 1 ? best.w : origin.clone().lerp(best.w, Math.max(0, best.t - 0.03));
    }
    if (this.first) { this.camPos.copy(want); this.camLook.copy(look); this.first = false; }
    const dIn = want.distanceTo(origin) < this.camPos.distanceTo(origin);
    const k = dIn ? 30 : 6;
    this.camPos.x = damp(this.camPos.x, want.x, k, dt); this.camPos.y = damp(this.camPos.y, want.y, k, dt); this.camPos.z = damp(this.camPos.z, want.z, k, dt);
    if (cast) { const t = cast(origin, this.camPos); if (t < 1) this.camPos.copy(origin).lerp(this.camPos.clone(), Math.max(0, t - 0.03)); }
    this.model.visible = this.camPos.distanceTo(origin) > 1.6;                    // pulled right in: no car filling the view
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook);
    return p;
  }
}
