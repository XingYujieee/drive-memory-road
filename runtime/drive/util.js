/* Small helpers: fetch, PNG decoding without a canvas (canvas premultiplies alpha, which breaks
   RGBE and 16-bit data), half floats, axis conversion. */
import * as T from 'three';

export async function fetchOK(url) { const r = await fetch(url); if (!r.ok) throw Error(r.status + ' ' + url); return r; }
export const json = async (url) => (await fetchOK(url)).json();

/** Decode a non-interlaced PNG (8-bit RGB/RGBA/grey, or 16-bit grey). Returns {w, h, ch, bits, data}. */
export async function decodePNG(url) {
  const a = new Uint8Array(await (await fetchOK(url)).arrayBuffer()), v = new DataView(a.buffer);
  const w = v.getUint32(16), h = v.getUint32(20), bits = a[24], type = a[25];
  if (a[28] !== 0) throw Error('interlaced PNG ' + url);
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type], bpp = ch * bits / 8, stride = w * bpp;
  const chunks = [];
  for (let p = 8; p < a.length;) { const n = v.getUint32(p); if (v.getUint32(p + 4) === 0x49444154) chunks.push(a.subarray(p + 8, p + 8 + n)); p += 12 + n; }
  const raw = new Uint8Array(await new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const out = new Uint8Array(stride * h); let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), row = out.subarray(y * stride, (y + 1) * stride);
    for (let k = 0; k < stride; k++) {
      const l = k >= bpp ? row[k - bpp] : 0, u = prev[k], d = k >= bpp ? prev[k - bpp] : 0;
      let p = 0;
      if (f === 1) p = l; else if (f === 2) p = u; else if (f === 3) p = (l + u) >> 1;
      else if (f === 4) { const q = l + u - d, pa = Math.abs(q - l), pb = Math.abs(q - u), pc = Math.abs(q - d); p = pa <= pb && pa <= pc ? l : pb <= pc ? u : d; }
      row[k] = (src[k] + p) & 255;
    }
    prev = row;
    if ((y & 63) === 63) await new Promise((r) => setTimeout(r, 0));   // let frames through: a 513^2 tile is ~1 M bytes to un-filter
  }
  if (bits === 16) { const o = new Uint16Array(w * h * ch); for (let i = 0; i < o.length; i++) o[i] = (out[2 * i] << 8) | out[2 * i + 1]; return { w, h, ch, bits, data: o }; }
  return { w, h, ch, bits, data: out };
}

/** RGBE PNG (tools/export_drive_env.py) → Float32 RGBA, rows flipped so row 0 = bottom (three's v = 0). */
export async function loadRGBE(url) {
  const { w, h, data } = await decodePNG(url), f = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((h - 1 - y) * w + x) * 4, o = (y * w + x) * 4, e = data[s + 3];
    const k = e ? Math.pow(2, e - 128) / 256 : 0;
    f[o] = data[s] * k; f[o + 1] = data[s + 1] * k; f[o + 2] = data[s + 2] * k; f[o + 3] = 1;
  }
  return { w, h, data: f };
}

export function floatTexture({ w, h, data }, { linear = true, repeat = false } = {}) {
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = T.DataUtils.toHalfFloat(Math.min(data[i], 65000));
  const t = new T.DataTexture(half, w, h, T.RGBAFormat, T.HalfFloatType);
  t.minFilter = t.magFilter = linear ? T.LinearFilter : T.NearestFilter;
  t.wrapS = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping; t.wrapT = T.ClampToEdgeWrapping;
  t.colorSpace = T.NoColorSpace; t.needsUpdate = true;
  return t;
}

// Blender (x east, y north, z up) ↔ three (x, y up, z south)
export const b2t = ([x, y, z]) => new T.Vector3(x, z, -y);
export const t2b = (v) => [v.x, -v.z, v.y];
