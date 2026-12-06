/* Round 15 · natural barriers while driving.
   · Water (the Nile, the Huangpu, the lakes): a car that drives in loses its drive and drags to a halt as the water
     deepens (deeper than ~0.3 m over the wheels); a second in, it is put back where it last stood on dry ground, turned
     away from the water. The far banks (Lujiazui, the west bank seen from the hero cameras) stay out of reach.
   · The world's edge, or the car ending up under the drawn ground: put back the same way.
   The last safe pose is taken every 0.4 s while the car stands on dry, drawn ground with its wheels down. */
import * as T from 'three';

export class Safety {
  constructor({ world, physics, driver }) {
    Object.assign(this, { world, physics, driver });
    this.safe = null; this.tSafe = 0; this.wet = 0; this.off = 0; this.rc = new T.Raycaster(); this.boxes = new Map(); this.events = [];
  }
  /** water surface height over three (x, z), or null. Only the water of stations drawn at LOD0/1: a far station's LOD2
      water is coarse and lay over the ST01 → ST04 road (a 'water' rescue at 24 m/s on dry asphalt) */
  waterAt(x, z) {
    let best = null; const o = new T.Vector3(x, 400, z);
    for (const m of this.world.water) {
      let b = this.boxes.get(m); if (!b) { b = new T.Box3().setFromObject(m); this.boxes.set(m, b); }
      if (b.lvl === undefined) for (let q = m; q; q = q.parent) { const e = this.world.entries.find((e) => e.group === q); if (e) { b.lvl = e.level; break; } }
      if (!(b.lvl <= 1)) continue;                       // (unknown while its station is still being built: not yet)
      if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z) continue;
      this.rc.set(o, new T.Vector3(0, -1, 0)); this.rc.far = 800;
      const h = this.rc.intersectObject(m, false)[0]; if (h && (best === null || h.point.y > best)) best = h.point.y;
    }
    return best;
  }
  update(dt) {
    const c = this.physics.car, p = c.pose(1).p, ground = this.world.drawnHeight(p.x, -p.z), w = this.waterAt(p.x, p.z);
    for (const m of this.boxes.keys()) if (!this.world.water.has(m)) this.boxes.delete(m);
    const depth = w === null ? 0 : w - (p.y - 0.8);
    c.water = Math.max(0, depth);
    this.wet = depth > 0.3 ? this.wet + dt : 0;
    this.off = ground === null || p.y < ground - 3 ? this.off + dt : 0;
    if (this.wet > 1.0 || depth > 1.1 || this.off > 0.5) return this.rescue(this.wet > 0 || depth > 1.1 ? 'water' : 'off');
    this.tSafe += dt;
    if (this.tSafe > 0.4 && depth <= 0.05 && ground !== null && Math.abs(p.y - 0.8 - ground) < 1.5 && c.contacts >= 3 && (c.slope ?? 0) < 0.5) {
      this.tSafe = 0; this.safe = { x: p.x, z: p.z, yaw: c.yaw() };
    }
  }
  rescue(why) {
    this.wet = 0; this.off = 0; this.events.push(why);
    if (!this.safe) { this.driver.rescue(); return; }
    const { x, z } = this.safe, ph = this.physics; let yaw = this.safe.yaw;
    if (why === 'water') yaw += Math.PI;                                       // turned away from the water
    if (!ph.terrain.covers(x, z, 10)) ph.terrain.now(x, z);
    const g = ph.groundAt(x, z) ?? this.world.drawnHeight(x, -z) ?? 0;
    ph.car.place(x, g + 1.2, z, yaw); this.driver.first = true;
  }
}
