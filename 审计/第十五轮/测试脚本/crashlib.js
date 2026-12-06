// page-side: the free-roam crash test. Render geometry (not colliders) decides what is solid.
Object.assign(window.L, (() => {
  const L = window.L, D = L.D; let T = null;
  const SKIP = /terrain|sky dome|carpet|meadow|scrub|grass|roadside scrub|road ST|hold sun|cloud|beam|dust/i;
  L.init = async () => { T = await import('three'); L.T = T; };
  /** solid render meshes: visible, opaque, not ground / water / foliage cards / grass / the car */
  L.solids = () => {
    const out = [], carM = D.driver.model;
    D.scene.traverse((o) => {
      if (!o.isMesh || !o.visible || SKIP.test(o.name) || SKIP.test(o.parent?.name || '')) return;
      for (let p = o; p; p = p.parent) { if (!p.visible || p === carM) return; }
      const ms = [].concat(o.material), m = ms[0]; if (/甘蔗|芦苇|reed|crop|短草|长草|草丛|草叶|干草堆积|grass/i.test(o.name)) return;   // (not 草甸: the meadow stupa is solid)
      if (!m || m.userData?.water || m.transparent || m.alphaTest > 0 || /水|water|Cards|叶|leaf|芦苇|甘蔗|crop|短草|长草|草叶|草地|sky|road|ROAD|路面|沥青|标线|路肩|田块|田埂|水渠|Decal|crack|patch|地面|落葉|落叶|扇叶|Terrain|沙/i.test(ms.map((x) => x.name).join('|'))) return;
      if (/RANGE VEG|CARD VEG/.test(m.name) && !/spruce|broadleaf/.test(m.name)) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (o.isInstancedMesh) { o.computeBoundingBox(); o.computeBoundingSphere(); }       // (instances move with the car: refresh)
      out.push(o);
    });
    return out;
  };
  const dirs = () => [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].map((d) => new T.Vector3(...d));
  /** nearest hit along a ray among `meshes`, with its world normal facing; null if none */
  function hit(rc, meshes) {
    const hs = rc.intersectObjects(meshes, false); if (!hs.length) return null;
    const h = hs[0], n = h.face.normal.clone();
    if (h.instanceId !== undefined) { const m = new T.Matrix4(); h.object.getMatrixAt(h.instanceId, m); n.applyMatrix3(new T.Matrix3().getNormalMatrix(m)); }
    n.applyMatrix3(new T.Matrix3().getNormalMatrix(h.object.matrixWorld)).normalize();
    return { d: h.distance, back: n.dot(rc.ray.direction) > 0, obj: h.object, name: h.object.name };
  }
  /** meshes whose world box (grown by g) contains p; instanced: those with an instance near p */
  function near(p, solids, g) {
    const b = new T.Box3(), out = [];
    for (const o of solids) {
      if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); b.copy(o.boundingBox).applyMatrix4(o.matrixWorld); }
      else b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      b.expandByScalar(g); if (b.containsPoint(p)) out.push(o);
    }
    return out;
  }
  /** is p inside solid geometry: >= 4 of 6 axis rays first hit a back face */
  L.inside = (p, solids) => {
    const c = near(p, solids, 0.05); if (!c.length) return null; const rc = new T.Raycaster(); rc.far = 80; let hb = 0, up = false, name = null;
    for (const d of dirs()) { rc.set(p, d); const h = hit(rc, c); if (h?.back) { if (d.y > 0.5) up = true; else if (d.y === 0) hb++; name = h.name; } }
    return up && hb >= 3 ? name : null;                // enclosed: above and on three sides (not merely under an eave)
  };
  /** clearance: shortest axis-ray distance from p to solid geometry (within r) */
  L.clear = (p, solids, r = 0.6) => { const c = near(p, solids, r); if (!c.length) return null; const rc = new T.Raycaster(); rc.far = r; let best = null;
    for (const d of dirs()) { rc.set(p, d); const h = hit(rc, c); if (h && (!best || h.d < best.d)) best = h; } return best; };
  /** does solid geometry block the segment a → b (camera to car)? */
  L.blocked = (a, b, solids) => { const d = b.clone().sub(a), len = d.length(); const rc = new T.Raycaster(a, d.normalize(), 0.05, len - 0.6);
    const box = new T.Box3().setFromPoints([a, b]).expandByScalar(1); const c = solids.filter((o) => { const bb = new T.Box3(); if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); bb.copy(o.boundingBox).applyMatrix4(o.matrixWorld); } else bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); return bb.intersectsBox(box); });
    if (!c.length) return null; const h = hit(rc, c); return h ? h.name : null; };
  /** drawn ground height under three (x, z) from the rendered terrain (and road ribbons) */
  L.drawnGround = (x, z) => { const rc = new T.Raycaster(new T.Vector3(x, 3000, z), new T.Vector3(0, -1, 0)); const ts = []; D.scene.traverse((o) => { if (o.isMesh && o.visible && (o.name === 'terrain' || /^road ST/.test(o.name))) ts.push(o); });
    const h = rc.intersectObjects(ts, false)[0]; return h ? h.point.y : null; };
  /** car body test points (shrunk 0.15 m inside the chassis boxes), world space */
  L.carPoints = () => { const c = D.physics.car, { p, q } = c.pose(1), out = [];
    for (const [hx, hy, hz, oy, ox] of [[2.0, 0.27, 0.83, 0, 0], [1.35, 0.23, 0.77, 0.75, -0.3]])
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(new T.Vector3(ox + sx * hx, oy + sy * hy, sz * hz).applyQuaternion(q).add(p));
    out.push(p.clone()); return out; };
  /** one check of the car and the camera */
  L.check = (solids) => {
    const r = {}; for (const pt of L.carPoints()) { const n = L.inside(pt, solids); if (n) { r.carIn = n; break; } }
    const cam = D.camera.position.clone(), n2 = L.inside(cam, solids); if (n2) r.camIn = n2;
    const cl = L.clear(cam, solids, 0.32); if (cl) r.camNear = cl.name + ' ' + cl.d.toFixed(2);
    const p = D.physics.car.pose(1).p, look = p.clone().add(new T.Vector3(0, 1.0, 0)), bl = L.blocked(cam, look, solids); if (bl) r.camBlocked = bl;
    const g = L.drawnGround(cam.x, cam.z); if (g !== null && cam.y < g + 0.2) r.camUnder = +(g - cam.y).toFixed(2);
    return r;
  };
  /** what is right in front of the car (solid geometry within `r` m of the front face), for telling real stops from phantom ones */
  /** solid geometry within `m` m of the car body, in any horizontal direction (16) at three heights: something the car touches */
  L.touching = (solids0, m = 0.7) => { const c = D.physics.car, { p, q } = c.pose(1); const solids = [...solids0];
    D.scene.traverse((o) => { if (o.isMesh && o.visible && /CARD VEG · (spruce|broadleaf)/.test([].concat(o.material)[0]?.name || '')) { o.computeBoundingBox(); o.computeBoundingSphere(); solids.push(o); } });
    const near = solids.filter((o) => { const bb = new T.Box3(); if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); bb.copy(o.boundingBox).applyMatrix4(o.matrixWorld); } else bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); return bb.expandByScalar(4).containsPoint(p); });
    if (!near.length) return null; const rc = new T.Raycaster();
    for (const y of [-0.55, 0.0, 0.6]) for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, dl = new T.Vector3(Math.cos(a), 0, Math.sin(a));
      const ext = Math.min(2.15 / Math.max(Math.abs(dl.x), 1e-3), 0.98 / Math.max(Math.abs(dl.z), 1e-3)), d = dl.clone().applyQuaternion(q); d.y = 0; d.normalize();
      rc.set(new T.Vector3(0, y, 0).applyQuaternion(q).add(p), d); rc.far = ext + m; const h = rc.intersectObjects(near, false)[0]; if (h) return h.object.name; }
    return null; };
  /** the phantom test, at the contacts themselves: for each point where the car's colliders touch something, is anything drawn
      (solid geometry, the ground, a road) within 0.6 m of it? null: every contact has drawn geometry there; else the contact that has none */
  L.phantom = (solids0) => { const cs = L.contacts(); if (!cs.length) return null;
    const drawn = [...solids0]; D.scene.traverse((o) => { if (o.isMesh && o.visible && (o.name === 'terrain' || /leaf|叶|Cards/i.test([].concat(o.material)[0]?.name || '') || /^road ST/.test(o.name) || /CARD VEG · (spruce|broadleaf)/.test([].concat(o.material)[0]?.name || '') || ((o.isMesh && !o.isInstancedMesh) && /路|road|ROAD|铺|地面|桥|堤/.test([].concat(o.material).map((m) => m.name).join('|') + o.name)))) { if (o.isInstancedMesh) { o.computeBoundingBox(); o.computeBoundingSphere(); } drawn.push(o); } });
    const rc = new T.Raycaster(), dirs = []; for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) dirs.push(new T.Vector3(x, y, z).normalize());
    for (const c of cs) for (const q of c.pts) { const P = new T.Vector3(...q);
      const near = drawn.filter((o) => { const b = new T.Box3(); if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); b.copy(o.boundingBox).applyMatrix4(o.matrixWorld); } else { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); } return b.expandByScalar(0.7).containsPoint(P); });
      let ok = false; for (const d of dirs) { rc.set(P.clone().addScaledVector(d, -0.05), d); rc.far = 0.65; if (near.length && rc.intersectObjects(near, false).length) { ok = true; break; } }
      if (!ok) return (c.name || c.type) + ' @ ' + q.map((v) => v.toFixed(1)).join(','); }
    return null; };
  L.ahead = (solids0, r = 2.5) => { const tch = L.touching(solids0); if (tch) return tch; const c = D.physics.car, { p, q } = c.pose(1), f = new T.Vector3(1, 0, 0).applyQuaternion(q); let best = null;
    const solids = [...solids0]; D.scene.traverse((o) => { if (o.isMesh && o.visible && /CARD VEG · (spruce|broadleaf)/.test([].concat(o.material)[0]?.name || '')) { o.computeBoundingBox(); o.computeBoundingSphere(); solids.push(o); } });
    for (const s of [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1]) for (const y of [-0.62, -0.3, 0.2, 0.7]) { const o = new T.Vector3(2.1, y, s).applyQuaternion(q).add(p); const rc = new T.Raycaster(o.clone().addScaledVector(f, -0.4), f, 0, r + 0.4);
      const cand = solids.filter((m) => { const bb = new T.Box3(); if (m.isInstancedMesh) { if (!m.boundingBox) m.computeBoundingBox(); bb.copy(m.boundingBox).applyMatrix4(m.matrixWorld); } else bb.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld); return bb.expandByScalar(r + 1).containsPoint(p); });
      const h = cand.length ? hit(rc, cand) : null; if (h && (!best || h.d < best.d)) best = h; }
    // steep ground ahead counts as an obstacle too
    const gs = [0, 1.5, 3, 4.5].map((d) => L.drawnGround(p.x + f.x * d, p.z + f.z * d));
    let steep = (c.slope ?? 0) > 0.52;                                                                 // the car on a slope over 30 deg (the slope limit), or ground rising over 29 deg ahead
    for (let k = 1; k < gs.length; k++) if (gs[k] !== null && gs[k - 1] !== null && (gs[k] - gs[k - 1]) / 1.5 > 0.55) steep = true;
    return best ? best.name : steep ? 'steep ground' : null; };
  return L;
})());
Object.assign(window.L, (() => {
  const L = window.L, D = L.D;
  const rng = (s) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  /** random solid targets around a station (three-space): {kind, name, c:[x,z], r, h} */
  L.targets = (sid, n, seed, filter = null) => { const F = filter ? new RegExp(filter) : null;
    const T = L.T, e = D.world.entries.find((x) => x.r.id === sid), o = e.origin, R = 400, solids = L.solids(), meshes = [], inst = [];
    const b = new T.Box3(), m = new T.Matrix4(), c = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(), sz = new T.Vector3();
    for (const ob of solids) {
      if (F && !F.test(ob.name + ' ' + [].concat(ob.material)[0].name)) continue;
      if (ob.isInstancedMesh) { ob.geometry.boundingBox.getSize(sz); if (sz.y < 0.5) continue;
        for (let i = 0; i < ob.count; i++) { ob.getMatrixAt(i, m); m.premultiply(ob.matrixWorld); m.decompose(c, q, s); if (Math.hypot(c.x - o.x, c.z - o.z) > R) continue;
          inst.push({ kind: 'inst', name: ob.name, c: [c.x, c.z], y: c.y, r: Math.max(0.6, Math.min(3, 0.2 * Math.max(sz.x, sz.z) * s.x)), h: sz.y * s.y }); } continue; }
      b.copy(ob.geometry.boundingBox).applyMatrix4(ob.matrixWorld); b.getCenter(c); b.getSize(sz);
      if (Math.hypot(c.x - o.x, c.z - o.z) > R || sz.y < 0.6 || Math.max(sz.x, sz.z) > 300 || Math.max(sz.x, sz.z) < 0.5) continue;
      const g = L.drawnGround(c.x, c.z); if (g === null || b.min.y > g + 1.5 || b.max.y < g + 0.6) continue;
      meshes.push({ kind: 'mesh', name: ob.name, c: [c.x, c.z], y: b.min.y, r: Math.hypot(sz.x, sz.z) / 2, h: sz.y });
    }
    const R2 = rng(seed), pick = (arr, k) => { const a = [...arr], out = []; while (a.length && out.length < k) out.push(a.splice(Math.floor(R2() * a.length), 1)[0]); return out; };
    const nm = Math.min(meshes.length, F ? n : Math.ceil(n / 2)); const res = [...pick(meshes, nm), ...pick(inst, n - nm)];
    for (const t of res) t.a = R2() * Math.PI * 2;
    return { n: res.length, meshes: meshes.length, inst: inst.length, list: res };
  };
  /** one ram: start 18 m out from the target (trying other angles if the start is bad), full throttle, then reverse */
  L.ramTest = async (t, { secs = 5.5 } = {}) => {
    const T = L.T, c = D.physics.car, inc = [], solids0 = L.solids();
    let start = null;
    for (let k = 0; k < 10 && !start; k++) {
      const a = t.a + k * 0.63, d = Math.min(t.r, 40) + 18, x = t.c[0] + Math.cos(a) * d, z = t.c[1] + Math.sin(a) * d, g = L.drawnGround(x, z);
      if (g === null) continue; const pt = new T.Vector3(x, g + 1.0, z);
      if (L.inside(pt, solids0) || L.clear(pt, solids0, 3.2)) continue;
      { const rc = new T.Raycaster(); let hitW = false; for (const y of [0.3, 1.2]) for (let k = 0; k < 16 && !hitW; k++) { const a2 = k / 8 * Math.PI; rc.set(new T.Vector3(x, g + y, z), new T.Vector3(Math.cos(a2), 0, Math.sin(a2))); rc.far = 3.2; if (rc.intersectObjects(solids0, false).length) hitW = true; } if (hitW) continue; }   // (16 directions: a diagonal wall too)                                // (the car is 4.3 m long: clear of everything by its half length)
      const g2 = L.drawnGround(x + (t.c[0] - x) * 0.3, z + (t.c[1] - z) * 0.3); if (g2 === null || Math.abs(g2 - g) > 5) continue;
      start = [x, z];
    }
    if (!start) return { skip: 'no start' };
    await L.place(start[0], start[1], Math.atan2(-(t.c[1] - start[1]), t.c[0] - start[0]), { settle: 900 });
    const solids = L.solids(); let vmax = 0, low = 0, k = 0, stop = null, maxY = -1e9; const t0 = performance.now(), hist = [];
    const flag = (type, extra) => { if (!inc.some((i) => i.type === type)) inc.push({ type, at: L.state().p, contactsNow: (L.contacts?.() ?? []).map((k) => k.name || k.type), ...extra }); if (L.holdOnFail) holdNow = true; };
    let holdNow = false;
    while (performance.now() - t0 < secs * 1000) {
      const p = c.pose(1).p, f = c.forward(), want = Math.atan2(-(t.c[1] - p.z), t.c[0] - p.x), have = Math.atan2(-f[2], f[0]), dd = Math.atan2(Math.sin(want - have), Math.cos(want - have));
      Object.assign(D.driver.input, { gas: 1, brake: 0, boost: 0, steer: Math.max(-1, Math.min(1, dd * 2)) });
      await L.frame(); const v = c.speed(), now = performance.now(); vmax = Math.max(vmax, v); hist.push([now, v]); while (now - hist[0][0] > 300) hist.shift();
      if (++k % 3 === 0) { const r = L.check(solids); for (const [ty, nmv] of Object.entries(r)) flag(ty, { what: nmv }); }
      const drop = Math.max(...hist.map((h) => h[1])) - v > 6;
      if (drop && !stop) { const ph = L.phantom(solids); stop = { v, ahead: L.ahead(solids), dT: Math.hypot(t.c[0] - p.x, t.c[1] - p.z) }; if (ph) flag('phantomStop', { dT: +stop.dT.toFixed(1), what: ph }); }
      maxY = Math.max(maxY, p.y);
      if (holdNow) { D.driver.frozen = true; return { start: start.map((v) => +v.toFixed(1)), vmax: +vmax.toFixed(1), held: true, inc }; }
      if (vmax > 4 && v < 0.5) { if (++low > 70) break; } else low = 0;
    }
    const p = c.pose(1).p, dEnd = Math.hypot(t.c[0] - p.x, t.c[1] - p.z), up = c.up()[1];
    if (!stop && vmax > 4 && c.speed() < 0.5) { const ph = L.phantom(solids); stop = { ahead: L.ahead(solids), dT: dEnd }; if (ph) flag('phantomStop', { dT: +dEnd.toFixed(1), what: ph }); }
    if (D.physics.terrain && inc.some((i) => i.type === 'phantomStop')) inc.find((i) => i.type === 'phantomStop').contacts = L.contacts?.().map((k) => [k.type, k.name, k.depth]);
    // the player backs off
    Object.assign(D.driver.input, { gas: 0, brake: 1, steer: 0.4 });
    for (let j = 0; j < 80; j++) { await L.frame(); if (j % 4 === 0) { const r = L.check(solids); for (const [ty, nmv] of Object.entries(r)) flag(ty + '(rev)', { what: nmv }); } }
    Object.assign(D.driver.input, { brake: 0 }); delete D.driver.input.steer;
    const g0 = L.drawnGround(start[0], start[1]) ?? 0, climb = +(maxY - g0 - 0.8).toFixed(1);
    if (climb > 6 && /金字塔|pyramid|Khufu|胡夫/i.test(t.name + JSON.stringify(inc))) flag('climbed', { m: climb });
    return { start: start.map((v) => +v.toFixed(1)), vmax: +vmax.toFixed(1), dEnd: +dEnd.toFixed(1), stop, up: +up.toFixed(2), climb, inc };
  };
  return L;
})());
