/* Rooms (round 9). Each station is a room: ranges between the stations (land.js relief) wall it in, and
   the roads leave it through a gorge. Baked by the round-9 terrain tools into terrain/:
     rooms.png       8 m: R nearest room (index x 36), G the room across the nearest boundary, B distance
                     to that boundary (2 m units)
     roomatlas.png   16 m, three tiles: how far a point lies outside each room (8 m units; rooms 1-4,
                     rooms 5-7) and the region's ground tint (x 0.5, A red-rock share of the cliffs);
                     one texture so the ground shaders stay within 16 texture units
     region.png      the region tile alone, for the roadside scatter (CPU)
   At load 16 rows are appended to the atlas: per phase, the sky as drawn (48 azimuths x 16 elevations,
   RGBE; sky.js reads it back from its reflection sky), so what the room haze hides dissolves into the sky
   behind it (glsl.js skyBehind).
   This module
     · gives the camera's room and its neighbour, mixed over ±45 m of the boundary (the pass), for
       the light, the sky and the grade: each region keeps its own phase of the sun clock and palette
     · drives the room haze (glsl.js roomHaze): what the ranges cannot hide fades out beyond the room and
       the room the road leads to (fallback where terrain cannot block: the 400-630 m Pudong towers)
     · places a fog bank where each road crosses a boundary; the two nearest are drawn */
import * as T from 'three';
import { decodePNG, json } from './util.js';
import { AIRU } from './sky.js';

const TER = new URL('./terrain/', import.meta.url);
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* The regions. phase: the sun-clock phase driven through (0 dawn, 1 noon, 2 dusk, 3 night, 4 afternoon,
   5 blue hour); wb / sat / ev: white balance, saturation and exposure on top of the global AgX grade;
   fogTint / fogExt: the haze colour and density; clouds: cloud-layer strength. */
export const REGION = {
  ST01: { phase: 2, wb: [1.00, 1.00, 1.00], sat: 1.00, ev: 0.00, fogTint: [1.00, 1.00, 1.00], fogExt: 1.0, clouds: 1.0 },   // On the Road: golden hour
  ST02: { phase: 4, wb: [1.07, 1.00, 0.88], sat: 1.06, ev: 0.05, fogTint: [1.06, 0.98, 0.84], fogExt: 0.5, clouds: 0.2 },   // Gansu: warm gold, clear sky
  ST03: { phase: 1, wb: [0.93, 1.01, 1.08], sat: 0.96, ev: 0.00, fogTint: [0.80, 0.95, 1.20], fogExt: 1.8, clouds: 1.0 },   // Yunnan: cool green, blue haze
  ST04: { phase: 2, wb: [1.06, 1.00, 0.86], sat: 1.06, ev: 0.00, fogTint: [1.04, 0.98, 0.86], fogExt: 1.0, clouds: 1.0 },   // Beijing: autumn gold
  ST05: { phase: 4, wb: [0.95, 1.03, 0.92], sat: 1.04, ev: -0.05, fogTint: [0.92, 1.02, 0.94], fogExt: 1.6, clouds: 0.8 },  // Nanjing: dappled green shade
  ST06: { phase: 2, wb: [1.10, 0.98, 0.80], sat: 1.08, ev: 0.05, fogTint: [1.12, 0.94, 0.74], fogExt: 1.4, clouds: 0.6 },   // Egypt: hot amber
  ST07: { phase: 5, wb: [0.94, 0.98, 1.08], sat: 1.00, ev: 0.00, fogTint: [0.90, 0.96, 1.10], fogExt: 1.2, clouds: 1.0 },   // Shanghai: blue hour
};
export const BLEND_M = 45;              // half-width of the change at a pass
const HAZE = { k: 0.011, m: 120 };       // room haze: extinction per metre (growing with distance) beyond 120 m outside the room
const BANK = { rho: 0.0075, s: [48, 48, 11], lift: 2, near: 650, far: 950 };   // a ground-hugging veil: straight through ~0.4 transmittance, 20 m inside ~0.86

function dataTexture(img) {
  const t = new T.DataTexture(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length), img.w, img.h, T.RGBAFormat, T.UnsignedByteType);
  t.flipY = false; t.minFilter = t.magFilter = T.LinearFilter; t.wrapS = t.wrapT = T.ClampToEdgeWrapping; t.colorSpace = T.NoColorSpace;
  t.needsUpdate = true; t.userData.shared = true;
  return t;
}
/** PNG rows are north-first; textures here are sampled with v = 0 at the south edge */
function flipRows(img) {
  const { w, h, ch, data } = img, out = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) out[((h - 1 - r) * w + x) * 4 + c] = c < ch ? data[(r * w + x) * ch + c] : 255;
  return { w, h, ch: 4, data: out };
}

let atlas = null;
/** the shaders' room atlas (shared by the air and the ground splat) */
export function roomAtlas() {
  return atlas ??= decodePNG(new URL('roomatlas.png', TER)).then((img) => {
    const f = flipRows(img), data = new Uint8Array(f.w * (f.h + 16) * 4); data.set(f.data);     // + 16 rows: the sky tables
    return dataTexture({ w: f.w, h: f.h + 16, ch: 4, data });
  });
}
/** phase ix's sky table (sky.js prepare: 48 x 16 RGB, linear) into rows 160-175 of the atlas, RGBE */
export async function setSkyTable(ix, tab) {
  const t = await roomAtlas(), d = t.image.data, w = t.image.width;
  for (let r = 0; r < 16; r++) for (let k = 0; k < 48; k++) {
    const i = (r * 48 + k) * 3, m = Math.max(tab[i], tab[i + 1], tab[i + 2], 1e-30), e = Math.floor(Math.log2(m)) + 1, s = 256 / Math.pow(2, e), o = ((160 + r) * w + ix * 48 + k) * 4;
    d[o] = Math.min(255, Math.floor(tab[i] * s)); d[o + 1] = Math.min(255, Math.floor(tab[i + 1] * s)); d[o + 2] = Math.min(255, Math.floor(tab[i + 2] * s)); d[o + 3] = Math.max(0, Math.min(255, e + 128));
  }
  t.needsUpdate = true;
}

export class Rooms {
  async init(routes) {
    const [meta, rooms, region] = await Promise.all([json(new URL('rooms.json', TER)), ...['rooms.png', 'region.png'].map((f) => decodePNG(new URL(f, TER)))]);
    this.meta = meta; this.ids = meta.ids; this.routes = routes;
    this.map = flipRows(rooms); this.region = flipRows(region);
    AIRU.tRoom.value = await roomAtlas();
    AIRU.roomK.value = HAZE.k; AIRU.roomM.value = HAZE.m;
    AIRU.bankS.value.set(...BANK.s);
    // fog banks: where a road crosses from one room into the next
    this.banks = [];
    for (const r of routes) {
      let last = null;
      for (const p of r.points) {
        const q = this.cell(p[0], p[1]);
        if (last !== null && q.i !== last && !this.banks.some((b) => Math.hypot(b.x - p[0], b.y - p[1]) < 150)) this.banks.push({ x: p[0], y: p[1], z: p[2] + BANK.lift, route: r.id, from: this.ids[last], to: this.ids[q.i] });
        last = q.i;
      }
    }
    return this;
  }
  /** nearest-cell room indices and the bilinear boundary distance at Blender world (x, y) */
  cell(x, y) {
    const { cell_m: C, x0, y0, w, h } = this.meta.rooms, d = this.map.data;
    const fx = Math.min(w - 1.001, Math.max(0, (x - x0) / C - 0.5)), fy = Math.min(h - 1.001, Math.max(0, (y - y0) / C - 0.5));
    const ix = Math.round(fx), iy = Math.round(fy), k = (iy * w + ix) * 4;
    const i0 = Math.floor(fx), j0 = Math.floor(fy), u = fx - i0, v = fy - j0, B = (a, b) => d[((j0 + b) * w + i0 + a) * 4 + 2];
    const b = (B(0, 0) * (1 - u) * (1 - v) + B(1, 0) * u * (1 - v) + B(0, 1) * (1 - u) * v + B(1, 1) * u * v) * 2;
    return { i: Math.round(d[k] / 36), j: Math.round(d[k + 1] / 36), b };
  }
  /** the camera's room a, the neighbour b and how far the change has gone (t, 0..0.5 on a's side) */
  at(x, y) {
    const c = this.cell(x, y), t = 0.5 - 0.5 * sm(0, BLEND_M, c.b);
    return { a: c.i, b: c.j, t, A: this.ids[c.i], B: this.ids[c.j] };
  }
  /** region tint (linear multiplier) and red-rock share at (x, y) */
  tint(x, y) {
    const w = this.region.w, h = this.region.h, fx = Math.min(w - 1, Math.max(0, Math.floor((x + 1792) / 16))), fy = Math.min(h - 1, Math.max(0, Math.floor((y + 1280) / 16)));
    const k = (fy * w + fx) * 4, d = this.region.data;
    return [d[k] / 127.5, d[k + 1] / 127.5, d[k + 2] / 127.5, d[k + 3] / 255];
  }
  /** the route under (x, y) and the station it leads to, given the heading (Blender x, y) */
  destination(x, y, hx, hy) {
    let best = null, bd = 60 * 60;
    for (const r of this.routes) for (let i = 0; i < r.points.length - 1; i += 2) {
      const p = r.points[i], d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd) { bd = d; best = [r, i]; }
    }
    if (!best) return null;
    const [r, i] = best, p = r.points[i], q = r.points[Math.min(i + 2, r.points.length - 1)], [A, B] = r.id.split('_');
    return (q[0] - p[0]) * hx + (q[1] - p[1]) * hy >= 0 ? B : A;
  }
  /** per frame: room-haze weights for the camera (and for the room its road leads to), the two nearest fog banks */
  update(x, y, z, { haze = true, banks = true, dest = null } = {}) {
    const r = this.at(x, y), w = new Float32Array(8); w[r.a] += 1 - r.t; w[r.b] += r.t;
    AIRU.roomWA.value.set(w[0], w[1], w[2], w[3]); AIRU.roomWB.value.set(w[4], w[5], w[6], 0);
    const di = dest ? this.ids.indexOf(dest) : -1, v = di >= 0 ? new Float32Array(8) : w; if (di >= 0) v[di] = 1;
    AIRU.roomWC.value.set(v[0], v[1], v[2], v[3]); AIRU.roomWD.value.set(v[4], v[5], v[6], 0);
    AIRU.roomK.value = haze ? HAZE.k : 0;
    const near = this.banks.map((b) => ({ b, d: Math.hypot(b.x - x, b.y - y) })).sort((p, q) => p.d - q.d);
    const set = (u, i) => {
      const n = near[i];
      if (!n || !banks) { AIRU.bankRho.value.setComponent(i, 0); return; }
      u.value.set(n.b.x, n.b.y, n.b.z, 1); AIRU.bankRho.value.setComponent(i, BANK.rho * sm(BANK.far, BANK.near, n.d));
    };
    set(AIRU.bankA, 0); set(AIRU.bankB, 1);
    return r;
  }
}
