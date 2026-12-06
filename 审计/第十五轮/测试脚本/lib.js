// page-side helpers for the driving tests (three-space metres unless noted)
window.L = (() => {
  const D = window.__drive, wait = (ms) => new Promise((r) => setTimeout(r, ms)), frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const T = D.camera.position.constructor; // Vector3
  const L = { D, wait, frame };
  /** teleport the car (three x, z), facing yaw (three: atan2(-dz, dx)); waits for streaming and colliders */
  L.place = async (x, z, yaw, { settle = 1500 } = {}) => {
    const dr = D.driver, ph = D.physics; dr.frozen = true;
    ph.car.place(x, 300, z, yaw);
    for (let i = 0; i < 200; i++) { await wait(100); const st = D.world.nearest({ x, z }).entry.r.id; if (!D.world.busy && ph.stations.has(st)) break; }
    if (ph.terrain) { for (let i = 0; i < 100 && D.world.drawnHeight(x, -z) === null; i++) await wait(100); ph.terrain.now(x, z); ph.world.step(); }
    let g = null; for (let i = 0; i < 50 && g === null; i++) { g = ph.groundAt(x, z); if (g === null) await wait(100); }
    ph.car.place(x, (g ?? 0) + 1.2, z, yaw); dr.first = true; dr.frozen = false;
    Object.assign(dr.input, { gas: 0, brake: 0, left: 0, right: 0, boost: 0, hand: 0 }); delete dr.input.steer;
    await wait(settle); return g;
  };
  /** horizontal distance: the routes' points are the surveyed line, which in places runs above the drawn ground (the ST03 core) */
  L.hd = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  L.state = () => { const c = D.physics.car, p = c.pose(1).p; return { p: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), v: +c.speed().toFixed(2), up: c.up()[1].toFixed(2), yaw: +c.yaw().toFixed(3) }; };
  return L;
})();
Object.assign(window.L, (() => {
  const L = window.L, D = L.D;
  /** physics: horizontal ray from (x, y, z) toward (dx, dz): distance to the first collider (not the car) or null */
  L.rayH = (x, y, z, dx, dz, len = 30) => { const ph = D.physics, R = ph.R, n = Math.hypot(dx, dz);
    const h = ph.world.castRay(new R.Ray({ x, y, z }, { x: dx / n, y: 0, z: dz / n }), len, true, undefined, undefined, undefined, D.physics.chassis); return h ? +h.timeOfImpact.toFixed(2) : null; };
  /** drive at full throttle toward (tx, tz) for up to `secs`; per-frame samples */
  L.ram = async (tx, tz, { secs = 6, boost = 0 } = {}) => {
    const dr = D.driver, c = D.physics.car, S = []; const t0 = performance.now();
    while (performance.now() - t0 < secs * 1000) {
      const p = c.pose(1).p, f = c.forward(), want = Math.atan2(-(tz - p.z), tx - p.x), have = Math.atan2(-f[2], f[0]);
      const d = Math.atan2(Math.sin(want - have), Math.cos(want - have));
      Object.assign(dr.input, { gas: 1, brake: 0, boost, hand: 0, steer: Math.max(-1, Math.min(1, d * 2)) });
      await L.frame();
      S.push({ t: +(performance.now() - t0).toFixed(0), p: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), v: +c.speed().toFixed(2), dT: +Math.hypot(tx - p.x, tz - p.z).toFixed(2), up: +c.up()[1].toFixed(2) });
    }
    Object.assign(dr.input, { gas: 0 }); delete dr.input.steer; return S;
  };
  return L;
})());

Object.assign(window.L, (() => {
  const L = window.L, D = L.D;
  /** what the chassis touches now: [{collider handle, shape type, centre, depth}] */
  L.contacts = () => { const ph = D.physics, out = [];
    let ch = ph.chassis; if (!ch) ph.world.forEachRigidBody((b) => { if (b.isDynamic()) ch = b; });              // (older builds do not expose the chassis)
    const handles = []; for (let i = 0; i < ch.numColliders(); i++) handles.push(ch.collider(i).handle);
    for (const h of handles) { const col = ph.world.getCollider(h);
      ph.world.contactPairsWith(col, (o) => { ph.world.contactPair(col, o, (man, flip) => { if (man.numContacts() === 0) return;
        let d = 0; for (let i = 0; i < man.numContacts(); i++) d = Math.min(d, man.contactDist(i));
        const pts = []; for (let i = 0; i < man.numSolverContacts(); i++) { const q = man.solverContactPoint(i); pts.push([q.x, q.y, q.z]); }
        const t = o.translation(), n = man.normal(); out.push({ pts, type: o.shapeType(), name: ph.names?.get(o.handle), at: [t.x, t.y, t.z].map((v) => +v.toFixed(1)), depth: +d.toFixed(3), n: [n.x, n.y, n.z].map((v) => +v.toFixed(2)), body: o.parent()?.handle }); }); }); }
    return out; };
  /** follow route `id` from arc length s0 at full throttle for `secs`; flags sudden drops in speed */
  L.sweep = async (id, s0, { secs = 40, rev = false } = {}) => {
    const dr = D.driver, c = D.physics.car; const p0 = dr.survey(id, s0, rev); dr.frozen = true;
    await L.place(p0.x, p0.z, c.yaw(), { settle: 800 });
    const r = dr.routes.find((x) => x.id === id), pts = rev ? [...r.pts].reverse() : r.pts; let i = 0; { const q = c.pose(1).p; let bd = 1e9; pts.forEach((x, k) => { const d = L.hd(x, q); if (d < bd) { bd = d; i = k + 1; } }); }
    const ev = [], hist = []; const t0 = performance.now();
    while (performance.now() - t0 < secs * 1000) {
      const p = c.pose(1).p; while (i < pts.length - 1 && L.hd(pts[i], p) < 12) i++;
      if (i >= pts.length - 1) break;
      const tg = pts[i], f = c.forward(), want = Math.atan2(-(tg.z - p.z), tg.x - p.x), have = Math.atan2(-f[2], f[0]), d = Math.atan2(Math.sin(want - have), Math.cos(want - have));
      L.braked = (L.braked || 0) > 0 ? L.braked - 1 : 0; const t2 = pts[Math.min(pts.length - 1, i + 5)], w2 = Math.atan2(-(t2.z - p.z), t2.x - p.x), bend = Math.abs(Math.atan2(Math.sin(w2 - have), Math.cos(w2 - have))), slow = bend > 0.6 && c.speed() > 11; if (slow) L.braked = 20;   // (brakes into a right-angle corner, as anyone would)
      Object.assign(dr.input, { gas: slow ? 0 : 1, brake: slow ? 1 : 0, boost: 0, steer: Math.max(-1, Math.min(1, d * 2.2)) });
      await L.frame(); const now = performance.now(), v = c.speed(); hist.push([now, v]); if (L.trace && (L.trace.n = (L.trace.n || 0) + 1) % 20 === 0) L.trace.push([+((now - t0) / 1000).toFixed(1), i, +(p.x - 700).toFixed(1), +(p.z - 755).toFixed(1), +v.toFixed(1)]);
      while (hist.length && now - hist[0][0] > 300) hist.shift();
      const vmax = Math.max(...hist.map((h) => h[1]));
      if (vmax - v > 6 && !dr.input.brake && !L.braked && (!ev.length || now - ev.at(-1).tt > 1500)) ev.push({ tt: now, t: +((now - t0) / 1000).toFixed(1), from: +vmax.toFixed(1), to: +v.toFixed(1), p: [p.x, p.y, p.z].map((x) => +x.toFixed(1)), contacts: L.contacts().map((k) => k.name || k.type), ahead: L.ahead ? L.ahead(L.solids()) : null });
      if (p.y < (L.drawnGround ? (L.drawnGround(p.x, p.z) ?? -1e9) : -1e9) - 3) { ev.push({ fell: true, p: [p.x, p.y, p.z].map((x) => +x.toFixed(1)) }); break; }
    }
    Object.assign(dr.input, { gas: 0 }); delete dr.input.steer;
    const last = pts[pts.length - 1], endP = c.pose(1).p;
    return { id, ev, end: L.state(), reached: i >= pts.length - 1 || L.hd(last, endP) < 30 };
  };
  return L;
})());
