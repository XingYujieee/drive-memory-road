/* Gallery stops — the photographs come back the way the x1ng island showed them.
   Each station gets a small open-air gallery beside its road: a terrazzo pad with an accent ring, a curved
   white wall turned away from the road, the place's name set on the wall like exhibition lettering, and
   its photographs hung as framed, matted prints with captions and picture lights.
   · driving into a station: its name rises over the scene for a few seconds, then fades
   · rolling onto the pad: a card at the bottom — View photos · Enter, and the chapter on x1ng.com
   · Enter: the photographs full screen over a blurred copy of the current one, with a filmstrip;
     ← → / swipe / click a thumbnail, Esc to drive on
   Ported from X1NG assets/js/drive/stops.js + drive.js (viewer) + main.css (.drive__*), so it reads as
   the same site. Data: memories/memories.json. */
import * as T from 'three';

const BASE = new URL('./memories/', import.meta.url);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const R_IN = 5.0, R_OUT = 5.24, H = 3.1, LIFT = 0.18, A0 = -1.32, A1 = 1.32, PAD = 4.9;
const PROFILE = [[0, 0.18], [6, 0.18], [6.85, 0], [6.85, -0.6], [0, -0.6]];   // the pad's section (r, y): top at LIFT, a bevel to the ground
const at = (a, r, y = 0) => new T.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r);
const url = (p) => new URL(p, BASE).href;

// the site's chapters (x1ng.com travel.html) and one accent per stop, as on the island
const SITE = 'https://x1ng.com/';
const STYLE = {
  ST01: { accent: '#2233ff', plat: '#cfc9bd', line: 'Everywhere else · 在路上', chapter: null },
  ST02: { accent: '#c0532d', plat: '#d8c3a5', line: 'Crescent Lake · Danxia · desert', chapter: 'travel.html?id=qinggan' },
  ST03: { accent: '#3d6fb4', plat: '#c9ccd0', line: 'Lijiang · Shangri-La · Meili', chapter: 'travel.html?id=yunnan' },
  ST04: { accent: '#b0302a', plat: '#cbbfae', line: 'The old city · 故宫', chapter: null },
  ST05: { accent: '#4f7a4a', plat: '#c7c4ba', line: 'Zijin Mountain · Zhonghua Gate', chapter: null },
  ST06: { accent: '#c8902c', plat: '#dccaa6', line: 'Giza across the Nile', chapter: 'travel.html?id=egypt' },
  ST07: { accent: '#2233ff', plat: '#bfc2c8', line: 'The Bund · Lujiazui', chapter: null },
};

/* a curved wall: inner and outer faces, top, and the two ends */
function arcWall(rIn, rOut, a0, a1, y0, y1, segs = 48) {
  const pos = [], nor = [], idx = [];
  const quad = (a, b, c, d, n) => { const i = pos.length / 3; [a, b, c, d].forEach((p, k) => { pos.push(p.x, p.y, p.z); nor.push(n[k].x, n[k].y, n[k].z); }); idx.push(i, i + 1, i + 2, i, i + 2, i + 3); };
  const up = new T.Vector3(0, 1, 0);
  for (let s = 0; s < segs; s++) {
    const a = a0 + (a1 - a0) * s / segs, b = a0 + (a1 - a0) * (s + 1) / segs;
    const nIa = at(a, -1), nIb = at(b, -1), nOa = at(a, 1), nOb = at(b, 1);
    quad(at(a, rIn, y0), at(a, rIn, y1), at(b, rIn, y1), at(b, rIn, y0), [nIa, nIa, nIb, nIb]);
    quad(at(b, rOut, y0), at(b, rOut, y1), at(a, rOut, y1), at(a, rOut, y0), [nOb, nOb, nOa, nOa]);
    quad(at(a, rIn, y1), at(a, rOut, y1), at(b, rOut, y1), at(b, rIn, y1), [up, up, up, up]);
  }
  const endN = (a, s) => { const v = new T.Vector3(Math.cos(a) * s, 0, Math.sin(a) * s); return [v, v, v, v]; };
  quad(at(a0, rOut, y0), at(a0, rOut, y1), at(a0, rIn, y1), at(a0, rIn, y0), endN(a0, -1));
  quad(at(a1, rIn, y0), at(a1, rIn, y1), at(a1, rOut, y1), at(a1, rOut, y0), endN(a1, 1));
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}

const FONT = 'Geist, "Helvetica Neue", Arial, sans-serif', MONO = '"Geist Mono", ui-monospace, Menlo, monospace', ZH = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
function canvasTex(c, aniso = 8) { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = aniso; return t; }

function wallText(s, idx, total, style) {
  const W = 1100, Hh = 1300, c = document.createElement('canvas'); c.width = W; c.height = Hh;
  const x = c.getContext('2d');
  x.fillStyle = '#16171c'; x.textBaseline = 'top';
  x.font = `500 40px ${MONO}`; x.fillText(`${String(idx + 1).padStart(2, '0')} — ${String(total).padStart(2, '0')}`, 40, 40);
  x.fillStyle = style.accent; x.fillRect(40, 110, 90, 10);
  x.fillStyle = '#16171c'; x.font = `600 160px ${FONT}`;
  const words = s.en.split(/\s+/), lines = []; let line = '';
  for (const w of words) { const t = line ? `${line} ${w}` : w; if (x.measureText(t).width > W - 80 && line) { lines.push(line); line = w; } else line = t; }
  lines.push(line);
  let y = 170;
  for (const l of lines.slice(0, 2)) { x.fillText(l, 34, y, W - 70); y += 160; }
  x.font = `500 110px ${ZH}`; x.fillStyle = '#2a2b31'; x.fillText(s.zh, 40, y + 20);
  y += 190;
  x.font = `500 38px ${MONO}`; x.fillStyle = '#5b5c63';
  x.fillText(s.lat && s.lat !== '—' ? `${s.lat}   ${s.lon}` : 'ON THE ROAD', 40, y);
  x.font = `400 46px ${FONT}`; x.fillStyle = '#2a2b31'; x.fillText(style.line, 40, y + 70, W - 80);
  x.font = `500 38px ${MONO}`; x.fillStyle = '#5b5c63'; x.fillText(`${s.photos.length} PHOTOGRAPHS · ENTER 看照片`, 40, y + 150, W - 80);
  return canvasTex(c);
}

function captionTex(i, ph) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 120; const x = c.getContext('2d');
  x.fillStyle = '#f6f4ef'; x.fillRect(0, 0, 512, 120);
  x.fillStyle = '#16171c'; x.font = `500 26px ${MONO}`; x.fillText(String(i + 1).padStart(2, '0'), 22, 46);
  x.font = `600 30px ${FONT}`; x.fillText(ph.title || '', 80, 46, 410);
  x.fillStyle = '#5b5c63'; x.font = `400 26px ${ZH}`; x.fillText(ph.zh || '', 80, 90, 410);
  return canvasTex(c, 4);
}

let poolTexC = null;
function poolTex() {
  if (poolTexC) return poolTexC;
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 40, 4, 64, 110, 130);
  g.addColorStop(0, 'rgba(255,236,200,1)'); g.addColorStop(0.45, 'rgba(255,225,180,.45)'); g.addColorStop(1, 'rgba(255,220,170,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 256);
  return (poolTexC = new T.CanvasTexture(c));
}

function floorTexture(idx) {
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
  // terrazzo: a pale ground with scattered chips
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, S, S);
  let r = 1 + idx * 97; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 2600; k++) { const a = rnd(); x.fillStyle = `rgba(${a > 0.7 ? '60,58,54' : a > 0.4 ? '150,140,128' : '200,196,186'},${0.25 + rnd() * 0.4})`; const s = 2 + rnd() * 7; x.beginPath(); x.ellipse(rnd() * S, rnd() * S, s, s * (0.5 + rnd() * 0.5), rnd() * 3, 0, 7); x.fill(); }
  x.strokeStyle = 'rgba(0,0,0,.14)'; x.lineWidth = 3;
  x.beginPath(); x.arc(S / 2, S / 2, S * 0.47, 0, Math.PI * 2); x.stroke();
  for (let k = 0; k < 96; k++) { const a = k / 96 * Math.PI * 2, r0 = S * 0.47, r1 = S * (k % 8 ? 0.458 : 0.44); x.beginPath(); x.moveTo(S / 2 + Math.cos(a) * r0, S / 2 + Math.sin(a) * r0); x.lineTo(S / 2 + Math.cos(a) * r1, S / 2 + Math.sin(a) * r1); x.stroke(); }
  x.fillStyle = 'rgba(0,0,0,.08)'; x.font = `600 280px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(String(idx + 1).padStart(2, '0'), S / 2, S * 0.64);
  return canvasTex(c);
}

export class Gallery {
  /** routes: world.routes ({points: [[x, y], …]} in Blender coordinates); physics: { R, world } */
  async init({ scene, routes, physics, onPause, stations = null }) {
    this.stations = stations; this.physics = physics;
    this.data = await (await fetch(url('memories.json'))).json();
    this.onPause = onPause; this.viewing = null; this.i = 0; this.region = null; this.regionT = 0; this.onPad = null;
    this.stops = [];
    const ids = Object.keys(this.data);
    const loader = new T.TextureLoader();
    const wallMat = new T.MeshStandardMaterial({ color: '#f1eee7', roughness: 0.92 });
    const skirtMat = new T.MeshStandardMaterial({ color: '#1b1d24', roughness: 0.6 });
    const frameMat = new T.MeshStandardMaterial({ color: '#141519', roughness: 0.45 });
    const matMat = new T.MeshStandardMaterial({ color: '#f7f5f0', roughness: 0.95 });
    const lampMat = new T.MeshStandardMaterial({ color: '#16171c', roughness: 0.4, metalness: 0.3 });
    ids.forEach((id, si) => {
      const s = this.data[id]; s.id = id;
      const style = STYLE[id] || STYLE.ST01;
      // place: the station's anchor (beside its road); turn the wall's back to the nearest road point
      const [bx, by, bz] = s.anchor;
      let best = null, bd = Infinity;
      for (const r of routes) for (const p of r.points) { const d = Math.hypot(p[0] - bx, p[1] - by); if (d < bd) { bd = d; best = p; } }
      const c = new T.Vector3(bx, bz, -by);
      let ax = 0, az = -1;
      if (best) { const rx = best[0], rz = -best[1]; const dx = c.x - rx, dz = c.z - rz, n = Math.hypot(dx, dz) || 1; ax = dx / n; az = dz / n; }
      const root = new T.Group(); root.position.copy(c); root.rotation.y = Math.atan2(-ax, -az); scene.add(root);
      // pad: a terrazzo disc with a stone edge and an accent ring
      // (round 15: a bevelled edge, 6 → 6.85 m, about 12 deg, so a car rolls on; it was a vertical kerb)
      const plat = new T.Mesh(new T.LatheGeometry(PROFILE.map(([r, y]) => new T.Vector2(r, y)), 64), new T.MeshStandardMaterial({ color: style.plat, roughness: 0.75, side: T.DoubleSide }));
      plat.receiveShadow = true; root.add(plat);
      const floor = new T.Mesh(new T.CircleGeometry(5.9, 64), new T.MeshStandardMaterial({ map: floorTexture(si), roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, color: style.plat }));
      floor.rotation.x = -Math.PI / 2; floor.position.y = LIFT + 0.004; floor.receiveShadow = true; root.add(floor);
      const ringMat = new T.MeshStandardMaterial({ color: style.accent, emissive: style.accent, emissiveIntensity: 0.25, roughness: 0.35, metalness: 0.3 });
      const ring = new T.Mesh(new T.TorusGeometry(4.15, 0.05, 6, 140), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = LIFT + 0.01; root.add(ring);
      const wall = new T.Mesh(arcWall(R_IN, R_OUT, A0, A1, LIFT, LIFT + H), wallMat); wall.castShadow = true; wall.receiveShadow = true; root.add(wall);
      root.add(new T.Mesh(arcWall(R_IN - 0.012, R_OUT + 0.012, A0 - 0.002, A1 + 0.002, LIFT, LIFT + 0.16), skirtMat));
      root.add(new T.Mesh(arcWall(R_IN - 0.01, R_IN - 0.002, A0, A1, LIFT + H - 0.09, LIFT + H - 0.05), new T.MeshStandardMaterial({ color: style.accent, roughness: 0.5 })));
      // the place's name on the wall
      const textA = -1.02, tt = wallText(s, si, ids.length, style);
      const textMat = new T.MeshStandardMaterial({ map: tt, transparent: true, roughness: 0.9, emissive: '#ffffff', emissiveMap: tt, emissiveIntensity: 0.15, polygonOffset: true, polygonOffsetFactor: -2 });
      const text = new T.Mesh(new T.PlaneGeometry(2.3, 2.72), textMat);
      text.position.copy(at(textA, R_IN - 0.12, LIFT + 1.62)); text.rotation.y = -textA; root.add(text);
      // the prints
      const N = Math.min(5, s.photos.length), frames = [];
      for (let k = 0; k < N; k++) {
        const ph = s.photos[k], a = N === 1 ? 0.15 : -0.42 + (1.12 + 0.42) * k / (N - 1);
        const ar = ph.w && ph.h ? ph.w / ph.h : 1.5;
        let h = ar >= 1 ? 1.05 : 1.4, w = h * ar; if (w > 1.5) { w = 1.5; h = w / ar; }
        const g = new T.Group(); g.position.copy(at(a, R_IN - 0.07, LIFT + 1.62)); g.rotation.y = -a; root.add(g);
        const inner = new T.Group(); g.add(inner);
        const frame = new T.Mesh(new T.BoxGeometry(w + 0.26, h + 0.26, 0.045), frameMat); frame.castShadow = true; inner.add(frame);
        const mat = new T.Mesh(new T.PlaneGeometry(w + 0.2, h + 0.2), matMat); mat.position.z = 0.024; inner.add(mat);
        const photoMat = new T.MeshBasicMaterial({ color: '#333', toneMapped: false });
        loader.load(url(ph.s), (t) => { t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; photoMat.map = t; photoMat.color.set('#fff'); photoMat.needsUpdate = true; });
        const photo = new T.Mesh(new T.PlaneGeometry(w, h), photoMat); photo.position.z = 0.026; inner.add(photo);
        const cap = new T.Mesh(new T.PlaneGeometry(0.86, 0.2), new T.MeshStandardMaterial({ map: captionTex(k, ph), roughness: 0.9 }));
        cap.position.set(-(w + 0.26) / 2 + 0.43, -(h + 0.26) / 2 - 0.22, 0.012); g.add(cap);
        const top = (h + 0.26) / 2;
        const arm = new T.Mesh(new T.BoxGeometry(0.03, 0.03, 0.34), lampMat); arm.position.set(0, top + 0.3, 0.14); g.add(arm);
        const lamp = new T.Mesh(new T.BoxGeometry(Math.min(0.9, w * 0.55), 0.05, 0.07), lampMat); lamp.position.set(0, top + 0.3, 0.32); g.add(lamp);
        const bulbMat = new T.MeshBasicMaterial({ color: '#fff1d8' });
        const bulb = new T.Mesh(new T.PlaneGeometry(Math.min(0.86, w * 0.53), 0.025), bulbMat); bulb.rotation.x = Math.PI / 2; bulb.position.set(0, top + 0.274, 0.32); g.add(bulb);
        const poolMat = new T.MeshBasicMaterial({ map: poolTex(), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, color: '#ffd9a6' });
        const pool = new T.Mesh(new T.PlaneGeometry(w + 1.1, h + 1.5), poolMat); pool.position.set(0, 0.05, -0.02); g.add(pool);
        frames.push({ inner, poolMat, bulbMat, delay: 0.12 + k * 0.11 });
      }
      // colliders: the pad edge is a low ramp-free disc (cylinder), the wall ten boxes along its arc
      const { R, world } = physics;
      const q = new T.Quaternion(), body = world.createRigidBody(R.RigidBodyDesc.fixed());   // (one body per stop: settle() moves it)
      { const P = []; for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; for (const [r, y] of PROFILE) if (r > 0) P.push(c.x + Math.cos(a) * r, c.y + y, c.z + Math.sin(a) * r); }
        world.createCollider(R.ColliderDesc.convexHull(new Float32Array(P)), body); }       // the pad as drawn (its bevel too)
      for (let k = 0; k < 10; k++) {
        const a = A0 + (A1 - A0) * (k + 0.5) / 10, r = (R_IN + R_OUT) / 2, p = at(a, r).applyAxisAngle(new T.Vector3(0, 1, 0), root.rotation.y);
        q.setFromAxisAngle(new T.Vector3(0, 1, 0), root.rotation.y - a);
        world.createCollider(R.ColliderDesc.cuboid(r * (A1 - A0) / 20 + 0.05, 1.6, 0.2).setTranslation(c.x + p.x, c.y + LIFT + 1.6, c.z + p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }), body);
      }
      // trigger radius for the arrival title: the boards' distance to the road plus 60 m (70-200 m)
      s.radius = Math.min(200, Math.max(70, bd + 60));
      this.stops.push({ s, style, root, c, ringMat, textMat, frames, lift: 0, body, y0: c.y, settled: null });
    });
    this.buildUI();
    return this;
  }

  buildUI() {
    const root = document.createElement('div'); root.className = 'dg';
    root.innerHTML = `
      <div class="dg-region" aria-live="polite"></div>
      <div class="dg-card" aria-live="polite"></div>
      <div class="dg-viewer" hidden>
        <div class="dg-vbg"></div>
        <figure><img alt=""><figcaption></figcaption></figure>
        <div class="dg-strip" role="listbox" aria-label="Photographs"></div>
        <button type="button" class="dg-vbtn" data-v="prev" aria-label="Previous">←</button>
        <button type="button" class="dg-vbtn" data-v="next" aria-label="Next">→</button>
        <button type="button" class="dg-vbtn" data-v="close" aria-label="Back to driving">Esc · 回到车上</button>
      </div>`;
    document.body.append(root);
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    const $ = (q) => root.querySelector(q);
    Object.assign(this, { ui: root, regionEl: $('.dg-region'), card: $('.dg-card'), viewer: $('.dg-viewer'), vImg: $('.dg-viewer figure img'), vCap: $('.dg-viewer figcaption'), vBg: $('.dg-vbg'), vStrip: $('.dg-strip') });
    this.card.addEventListener('click', (e) => { if (e.target.closest('[data-open]')) { e.preventDefault(); this.open(); } });
    this.viewer.addEventListener('click', (e) => {
      const v = e.target.closest('[data-v]')?.dataset.v;
      if (v === 'prev') this.step(-1); if (v === 'next') this.step(1);
      const t = e.target.closest('[data-i]'); if (t) { this.i = +t.dataset.i; this.show(); }
      if (v === 'close' || e.target === this.viewer || e.target === this.vBg) this.close();
    });
    let sx = null;
    this.viewer.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) sx = e.clientX; });
    this.viewer.addEventListener('pointerup', (e) => { if (sx !== null && Math.abs(e.clientX - sx) > 50) this.step(e.clientX < sx ? 1 : -1); sx = null; });
    addEventListener('keydown', (e) => {
      if (this.viewing) { if (e.code === 'ArrowRight') this.step(1); else if (e.code === 'ArrowLeft') this.step(-1); else if (['Escape', 'Backspace'].includes(e.code)) this.close(); else return; e.preventDefault(); e.stopPropagation(); return; }
      // (round 15: anywhere in a station, not only on its pad: the ST06 and ST07 pads cannot be driven onto from the open
      // side, the colonnade and the flood wall are in the way, and their photographs could not be opened at all)
      if ((e.code === 'Enter' || e.code === 'KeyE') && (this.onPad || this.region)) { this.open(this.onPad ? null : this.region.s.id); e.preventDefault(); e.stopPropagation(); }
    }, true);
  }

  /** car position in three coordinates; nightK 0..1; called every frame */
  /* round 15 (drive-memory-road): the anchors' heights are not the ground drawn now (the pads stood 0.9-2.7 m above it:
     a kerb no car could climb, so the card never came up, and at ST03 a plinth in the air). Once the station is drawn
     at LOD0, set the pad on the highest ground drawn under its footprint (the station's own paving and steps, or the
     terrain; not props such as the colonnade's capitals), and move its colliders with it. */
  settle(g) {
    const W = this.stations; if (!W) return;
    const e = W.nearest({ x: g.c.x, z: g.c.z })?.entry; if (!e || e.level !== 0 || !e.group || g.settled === e.group) return;
    g.settled = e.group;
    const meshes = [], sph = new T.Sphere(), at0 = new T.Vector3(g.c.x, 0, g.c.z);
    e.group.traverse((o) => { if (!o.isMesh || !o.visible || o.isInstancedMesh) return; const m = [].concat(o.material)[0];
      if (!m || m.transparent || m.alphaTest > 0 || m.userData?.water) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); sph.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
      if (Math.hypot(sph.center.x - at0.x, sph.center.z - at0.z) < sph.radius + 7) meshes.push(o); });
    const rc = new T.Raycaster(), down = new T.Vector3(0, -1, 0), n = new T.Vector3(); let top = -Infinity;
    for (let k = 0; k < 17; k++) {
      const a = k * Math.PI / 4, r = k === 0 ? 0 : k <= 8 ? 4 : 6.1, x = g.c.x + Math.cos(a) * r, z = g.c.z + Math.sin(a) * r;
      const t = W.drawnHeight(x, -z); let h = t ?? -Infinity;
      rc.set(new T.Vector3(x, (t ?? g.c.y) + 30, z), down);
      for (const hit of rc.intersectObjects(meshes, false)) { n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
        if (n.y > 0.8 && (t === null || hit.point.y < t + 1.2)) h = Math.max(h, hit.point.y); }   // paving, steps: near the terrain
      top = Math.max(top, h);
    }
    if (!Number.isFinite(top)) return;
    const dy = top - g.c.y; g.c.y = top; g.root.position.y = top;
    const b = g.body.translation(); g.body.setTranslation({ x: b.x, y: b.y + dy, z: b.z }, true);
  }

  update(dt, pos, nightK = 0, now = performance.now() / 1000) {
    for (const g of this.stops) if (Math.hypot(pos.x - g.c.x, pos.z - g.c.z) < 260) this.settle(g);
    // arrival title, once per entry into a station's radius
    let near = null;
    for (const g of this.stops) if (Math.hypot(pos.x - g.c.x, pos.z - g.c.z) < g.s.radius) near = g;
    if (near !== this.region) {
      this.region = near;
      if (near) {
        const s = near.s;
        this.regionEl.innerHTML = `<span class="mono">${s.lat && s.lat !== '—' ? `${esc(s.lat)} · ${esc(s.lon)}` : 'On the road'}</span><strong>${esc(s.en)}</strong><span class="zh">${esc(s.zh)}</span>`;
        this.regionEl.classList.add('is-on'); this.regionT = now;
      }
    }
    if (this.regionEl.classList.contains('is-on') && now - this.regionT > 3.4) this.regionEl.classList.remove('is-on');
    // the pad: picture lights come on, the card comes up
    let pad = null;
    for (const g of this.stops) {
      const d = Math.hypot(pos.x - g.c.x, pos.z - g.c.z), inside = d < PAD && Math.abs(pos.y - g.c.y) < 4;
      if (inside) pad = g;
      g.lift = clamp(g.lift + (inside ? dt * 0.7 : -dt * 0.9), 0, 1);
      if (d > 60 && g.lift === 0 && !g.dirty) continue;
      g.dirty = d < 60;
      g.ringMat.emissiveIntensity = 0.2 + g.lift * 1.6 + nightK * 0.6;
      g.textMat.emissiveIntensity = 0.15 + nightK * 0.5 * (0.4 + g.lift * 0.6);
      for (const f of g.frames) {
        const k = ease(clamp((g.lift - f.delay) / 0.35, 0, 1)), on = Math.max(k, nightK * 0.45);
        f.inner.position.z = k * 0.05;
        f.poolMat.opacity = on * (0.16 + nightK * 0.55);
        f.bulbMat.color.setScalar(0.45 + on * 0.55);
      }
    }
    if (pad !== this.onPad) {
      this.onPad = pad;
      if (pad) {
        const s = pad.s, ch = pad.style.chapter;
        this.card.innerHTML = `<p class="mono">${esc(pad.style.line)} · ${s.photos.length} frames</p><h3>${esc(s.en)}<span class="zh">${esc(s.zh)}</span></h3>
          <div class="dg-btns"><a class="dg-pill dg-pill--light" href="#" data-open><span class="dot"></span>View photos · Enter</a>${ch ? `<a class="dg-pill dg-pill--ghost" href="${SITE}${ch}" target="_blank" rel="noopener"><span class="dot"></span>Chapter →</a>` : ''}</div>`;
        this.card.classList.add('is-on');
      } else this.card.classList.remove('is-on');
    }
  }

  /** show a stop's arrival title now (the intro's last shot) */
  present(id) {
    const g = this.stops.find((x) => x.s.id === id); if (!g) return;
    this.region = g; const s = g.s;
    this.regionEl.innerHTML = `<span class="mono">${s.lat && s.lat !== '—' ? `${esc(s.lat)} · ${esc(s.lon)}` : 'On the road'}</span><strong>${esc(s.en)}</strong><span class="zh">${esc(s.zh)}</span>`;
    this.regionEl.classList.add('is-on'); this.regionT = performance.now() / 1000;
  }
  open(id) {
    const g = id ? this.stops.find((x) => x.s.id === id) : this.onPad; if (!g) return;
    const s = g.s;
    this.vStrip.innerHTML = s.photos.map((ph, i) => `<button type="button" data-i="${i}" aria-label="${esc(ph.title)}"><img src="${url(ph.s)}" alt="" loading="lazy"></button>`).join('');
    this.viewing = s; this.i = 0; this.viewer.hidden = false; this.ui.classList.add('is-viewing'); this.onPause?.(true); this.show();
  }
  step(d) { const n = this.viewing.photos.length; this.i = (this.i + d + n) % n; this.show(); }
  show() {
    const s = this.viewing, ph = s.photos[this.i];
    this.vImg.classList.remove('is-in');
    const img = new Image(); img.src = url(ph.m);
    img.decode().catch(() => {}).then(() => { if (this.viewing === s && s.photos[this.i] === ph) { this.vImg.src = img.src; requestAnimationFrame(() => this.vImg.classList.add('is-in')); } });
    this.vBg.style.backgroundImage = `url("${url(ph.s)}")`;
    this.vCap.innerHTML = `<div class="dg-vplace"><span class="mono">${String(this.i + 1).padStart(2, '0')} / ${String(s.photos.length).padStart(2, '0')}</span><strong>${esc(s.en)}</strong><span class="zh">${esc(s.zh)}</span></div>
      <div class="dg-vtitle"><strong>${esc(ph.title)}</strong><span class="zh">${esc(ph.zh)}</span></div>`;
    this.vStrip.querySelectorAll('button').forEach((b, i) => { b.classList.toggle('is-on', i === this.i); if (i === this.i) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); });
  }
  close() { this.viewing = null; this.viewer.hidden = true; this.ui.classList.remove('is-viewing'); this.onPause?.(false); }
}

// the x1ng site's drive styles (main.css .drive__region / .drive__card / .drive__viewer / .pill), namespaced
const CSS = `
.dg{--ink:#0d0e13;--paper:#fff;--blue:#2233ff;--on-dark:#eef0f6;--on-dark-2:#9aa0b0;--ease-out:cubic-bezier(.16,1,.3,1);
  --mono:"Geist Mono",ui-monospace,Menlo,monospace;position:fixed;inset:0;pointer-events:none;z-index:6;
  font-family:Geist,"Helvetica Neue",Arial,"PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}
.dg .mono{font-family:var(--mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase}
.dg-region{position:absolute;left:50%;top:13vh;transform:translate(-50%,12px);display:grid;justify-items:center;gap:6px;color:#fff;
  text-shadow:0 2px 24px rgba(0,0,0,.35);opacity:0;transition:opacity .8s,transform 1.2s var(--ease-out)}
.dg-region.is-on{opacity:1;transform:translate(-50%,0)}
.dg-region strong{font-weight:500;font-size:clamp(40px,6vw,88px);letter-spacing:-.05em;line-height:.95}
.dg-region .zh{font-size:clamp(16px,1.6vw,22px);letter-spacing:.3em}
.dg-region .mono{opacity:.8}
.dg-card{position:absolute;left:50%;bottom:64px;transform:translate(-50%,30px);opacity:0;min-width:min(520px,90vw);padding:20px 22px;border-radius:18px;
  background:rgba(11,12,16,.9);color:var(--on-dark);backdrop-filter:blur(10px);display:grid;gap:10px;transition:opacity .35s,transform .6s var(--ease-out)}
.dg-card.is-on{opacity:1;transform:translate(-50%,0);pointer-events:auto}
.dg-card p{margin:0;color:var(--on-dark-2)}
.dg-card h3{margin:0;font-weight:500;font-size:clamp(26px,3vw,40px);letter-spacing:-.04em;line-height:1}
.dg-card h3 .zh{font-size:.45em;color:var(--on-dark-2);margin-left:10px;letter-spacing:.06em}
.dg-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
.dg-pill{--pill-bg:var(--ink);--pill-fg:#fff;position:relative;display:inline-flex;align-items:center;gap:12px;height:46px;padding:0 22px;border-radius:999px;
  background:var(--pill-bg);color:var(--pill-fg);font:500 12px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;text-decoration:none;overflow:hidden;isolation:isolate;transition:color .4s var(--ease-out)}
.dg-pill::before{content:'';position:absolute;inset:0;z-index:-1;border-radius:inherit;background:var(--blue);transform:translateY(101%);transition:transform .55s var(--ease-out)}
.dg-pill:hover::before{transform:translateY(0)}
.dg-pill .dot{width:6px;height:6px;border-radius:50%;background:currentColor}
.dg-pill--light{--pill-bg:var(--paper);--pill-fg:var(--ink)}.dg-pill--light:hover{color:#fff}
.dg-pill--ghost{--pill-bg:transparent;--pill-fg:currentColor;box-shadow:inset 0 0 0 1px currentColor}.dg-pill--ghost:hover{color:#fff;box-shadow:none}
.dg.is-viewing .dg-card,.dg.is-viewing .dg-region{opacity:0;pointer-events:none}
@keyframes dg-viewer{from{opacity:0}}
.dg-viewer{position:absolute;inset:0;display:grid;grid-template-rows:1fr auto;place-items:center;padding:74px 96px 18px;background:#0b0c10;overflow:hidden;
  animation:dg-viewer .6s var(--ease-out);pointer-events:auto}
.dg-viewer[hidden]{display:none}
.dg-vbg{position:absolute;inset:-60px;background:center/cover no-repeat;filter:blur(48px) saturate(1.3) brightness(.42);transform:scale(1.1);transition:background-image .6s}
.dg-viewer figure{position:relative;margin:0;display:grid;gap:18px;justify-items:center;align-content:center;width:100%;height:100%;min-height:0}
.dg-viewer figure img{max-width:min(1400px,100%);max-height:calc(100vh - 260px);object-fit:contain;border-radius:3px;box-shadow:0 40px 100px rgba(0,0,0,.55);opacity:0;transform:scale(.975);transition:opacity .55s,transform 1s var(--ease-out)}
.dg-viewer figure img.is-in{opacity:1;transform:none}
.dg-viewer figcaption{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;width:min(1400px,100%);color:#fff}
.dg-vplace,.dg-vtitle{display:grid;gap:4px}
.dg-vplace .mono{opacity:.7}
.dg-vplace strong{font-weight:500;font-size:clamp(22px,2.4vw,34px);letter-spacing:-.04em;line-height:1}
.dg-vtitle{text-align:right}.dg-vtitle strong{font-weight:450;font-size:15px}
.dg-viewer .zh{color:rgba(255,255,255,.62);font-size:13px;letter-spacing:.06em}
.dg-strip{position:relative;display:flex;gap:8px;max-width:min(1400px,100%);overflow-x:auto;padding:14px 2px 4px;scrollbar-width:none}
.dg-strip::-webkit-scrollbar{display:none}
.dg-strip button{flex:0 0 auto;width:74px;height:50px;padding:0;border:0;border-radius:3px;overflow:hidden;opacity:.45;outline:1px solid transparent;cursor:pointer;transition:opacity .3s,outline-color .3s,transform .3s}
.dg-strip button img{width:100%;height:100%;object-fit:cover;display:block}
.dg-strip button:hover{opacity:.8}
.dg-strip button.is-on{opacity:1;outline-color:#fff;outline-offset:2px;transform:translateY(-3px)}
.dg-vbtn{position:absolute;top:46%;width:54px;height:54px;border:0;border-radius:50%;background:rgba(255,255,255,.12);backdrop-filter:blur(8px);color:#fff;font-size:20px;transform:translateY(-50%);cursor:pointer;transition:background .3s;z-index:1}
.dg-vbtn:hover{background:rgba(255,255,255,.25)}
.dg-vbtn[data-v="prev"]{left:22px}.dg-vbtn[data-v="next"]{right:22px}
.dg-vbtn[data-v="close"]{top:22px;right:22px;width:auto;height:auto;padding:10px 16px;border-radius:99px;font:500 12px var(--mono);letter-spacing:.08em;transform:none}
@media (max-width:720px){.dg-viewer{padding:64px 12px 12px}.dg-vbtn[data-v="prev"],.dg-vbtn[data-v="next"]{display:none}.dg-card{bottom:110px}}`;
