// page-side: a 'manual-style' drive over every station (L.human). Steering with a human's wobble, boost on straights, braking
// into bends; on arriving at each station a detour into something solid there (full throttle), backing off, and on along the
// road; the photos opened once. The car and camera checks of the crash test run along the way (every 6th frame).
Object.assign(window.L, (() => {
  const L = window.L, D = L.D;
  L.human = async ({ secs = 600, tour, seed = 3 } = {}) => {
    let s = seed; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const dr = D.driver, c = D.physics.car, inc = [], log = [], legs = tour.map((x) => ({ id: x.replace(/^-/, ''), rev: x.startsWith('-') }));
    const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
    let solids = L.solids(), solidsAt = 0, frame = 0, hist = [], stuck = 0, opened = false, stopsLegit = 0, stopsPhantom = 0;
    const flag = (type, what) => { const p = L.state().p; if (inc.length < 200) inc.push({ t: +el().toFixed(1), type, what, p }); };
    const press = (o) => Object.assign(dr.input, { gas: 0, brake: 0, boost: 0, hand: 0, ...o });
    const tick = async (o) => {
      press(o); await L.frame(); frame++;
      if (el() - solidsAt > 3) { solids = L.solids(); solidsAt = el(); }
      const v = c.speed(), now = performance.now(); hist.push([now, v]); while (now - hist[0][0] > 300) hist.shift();
      if (Math.max(...hist.map((h) => h[1])) - v > 6 && !tick.cool) { tick.cool = 60; const ph = L.phantom(solids); if (L.contacts().length) { if (ph) { stopsPhantom++; flag('phantomStop', ph); } else stopsLegit++; } }
      if (tick.cool) tick.cool--;
      if (frame % 6 === 0) { const r = L.check(solids); for (const [ty, w] of Object.entries(r)) flag(ty, w); }
    };
    const steerTo = (x, z) => { const p = c.pose(1).p, f = c.forward(), want = Math.atan2(-(z - p.z), x - p.x), have = Math.atan2(-f[2], f[0]); return Math.atan2(Math.sin(want - have), Math.cos(want - have)); };
    let leg = 0, first = true;
    while (el() < secs) {
      const L0 = legs[leg % legs.length], r = dr.routes.find((x) => x.id === L0.id), pts = L0.rev ? [...r.pts].reverse() : r.pts;
      if (first) { await L.place(pts[3].x, pts[3].z, Math.atan2(-(pts[6].z - pts[3].z), pts[6].x - pts[3].x), { settle: 1500 }); first = false; }
      let i = 0; { const q = c.pose(1).p; let bd = 1e9; pts.forEach((x, k) => { const d = L.hd(x, q); if (d < bd) { bd = d; i = k; } }); }
      log.push([+el().toFixed(0), 'leg', L0.id, L0.rev ? 'rev' : 'fwd']);
      let wob = rnd() * 6, rescues = 0; tick.at = null; tick.off = 0;
      // along the road
      while (el() < secs) {
        const p = c.pose(1).p; while (i < pts.length - 1 && L.hd(pts[i], p) < 16) i++;
        const left = L.hd(pts[pts.length - 1], p); if (i >= pts.length - 1 || left < 25) break;
        const P = (q) => pts[Math.min(pts.length - 1, q)], k = Math.min(pts.length - 1, i + 3), d = steerTo(pts[k].x, pts[k].z);
        const bend = Math.max(...[8, 12, 16].map((q) => Math.abs(steerTo(P(i + q).x, P(i + q).z))));          // looking 25-50 m ahead
        // over a crest (the grade ahead falls away) slow down as for a bend: at 27 m/s the car leaves the road there
        const g1 = (P(i + 5).y - P(i).y) / Math.max(1, L.hd(P(i + 5), P(i))), g2 = (P(i + 10).y - P(i + 5).y) / Math.max(1, L.hd(P(i + 10), P(i + 5))), crest = g1 - g2;
        wob += 0.016; const noise = Math.sin(wob * 0.9) * 0.07 + Math.sin(wob * 2.3) * 0.04;
        const v = c.speed(), want = bend > 0.5 || crest > 0.08 ? 12 : bend > 0.25 || crest > 0.04 ? 18 : 27;
        // stuck: no headway for 4 s, or off the road (more than 12 m from it) for 3 s: a person would press R
        if (!tick.at || L.hd(tick.at, p) > 3) { tick.at = p.clone(); tick.atT = el(); }
        let near = 1e9; for (let q = Math.max(0, i - 8); q <= i; q++) near = Math.min(near, L.hd(pts[q], p)); const off = near > 12;   // (pts[i] is the first point 16 m ahead) tick.off = off ? (tick.off || 0) + 1 / 60 : 0;
        if (el() - tick.atT > 4 || tick.off > 3) { if (++rescues > 3) { log.push([+el().toFixed(0), 'gave up on this road (stuck 4 times)']); flag('stuckLeg', L0.id); break; }
          log.push([+el().toFixed(0), 'R (back on the road)']);
          { let bd = 1e9; pts.forEach((x, q) => { const dd = L.hd(x, p); if (dd < bd) { bd = dd; i = q; } }); i = Math.min(pts.length - 4, i);   // (back onto this road, at its nearest point, facing along it)
            await L.place(pts[i].x, pts[i].z, Math.atan2(-(pts[i + 3].z - pts[i].z), pts[i + 3].x - pts[i].x), { settle: 500 }); }
          tick.at = null; tick.off = 0; continue; }
        await tick({ steer: Math.max(-1, Math.min(1, d * 2 + noise)), gas: v < want ? 1 : 0, brake: v > want + 4 ? 1 : 0, boost: want > 25 && v > 18 && bend < 0.15 && Math.abs(crest) < 0.02 ? 1 : 0 });
      }
      // arrived: a detour into something solid at this station, then back off
      const end = pts[pts.length - 1], st = D.world.nearest(end).entry.r.id;
      const tg = L.targets(st, 6, (seed * 31 + leg) >>> 0).list.filter((t) => Math.hypot(t.c[0] - end.x, t.c[1] - end.z) < 160);
      if (tg.length && el() < secs - 5) { const t = tg[Math.floor(rnd() * tg.length)]; log.push([+el().toFixed(0), 'detour', st, t.name.slice(0, 30)]);
        const ts = performance.now(); let low = 0;
        while (performance.now() - ts < 9000 && el() < secs) { const v = c.speed(); await tick({ gas: 1, steer: Math.max(-1, Math.min(1, steerTo(t.c[0], t.c[1]) * 2)) }); if (v < 0.6 && performance.now() - ts > 1500) { if (++low > 60) break; } else low = 0; }
        for (let j = 0; j < 90; j++) await tick({ brake: 1, steer: 0.5 });
        if (!opened && st === 'ST04') { opened = true; log.push([+el().toFixed(0), 'photos (Enter)']); D.memories.open(st); await L.wait(2500); D.memories.step(1); await L.wait(2000); D.memories.close(); }
      }
      leg++;
      // the next leg starts from this station; drive to its start if it is near, else take the road back (R)
      const N = legs[leg % legs.length], rn = dr.routes.find((x) => x.id === N.id), np = N.rev ? [...rn.pts].reverse() : rn.pts;
      if (L.hd(np[0], c.pose(1).p) > 140) { log.push([+el().toFixed(0), 'R (to the next road)']); await L.place(np[3].x, np[3].z, Math.atan2(-(np[6].z - np[3].z), np[6].x - np[3].x), { settle: 600 }); }
      else { const ts = performance.now(); while (performance.now() - ts < 12000 && L.hd(np[2], c.pose(1).p) > 10) await tick({ gas: c.speed() < 10 ? 1 : 0, steer: Math.max(-1, Math.min(1, steerTo(np[2].x, np[2].z) * 2)) }); }
    }
    press({}); delete dr.input.steer;
    const counts = {}; for (const x of inc) counts[x.type] = (counts[x.type] || 0) + 1;
    return { secs: +el().toFixed(0), counts, stopsLegit, stopsPhantom, safety: D.safety?.events ?? [], inc: inc.slice(0, 60), log };
  };
  return L;
})());
