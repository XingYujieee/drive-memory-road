// minimal 16-bit greyscale PNG writer (filter Up), row 0 = first row given
import zlib from 'node:zlib';
export function png16(w, h, data /* Uint16Array, row-major, row 0 first */) {
  const raw = Buffer.alloc(h * (1 + w * 2));
  for (let y = 0; y < h; y++) {
    const o = y * (1 + w * 2); raw[o] = 2;
    for (let x = 0; x < w; x++) {
      const v = data[y * w + x], u = y ? data[(y - 1) * w + x] : 0;
      raw[o + 1 + 2 * x] = ((v >> 8) - (u >> 8)) & 255; raw[o + 2 + 2 * x] = ((v & 255) - (u & 255)) & 255;
    }
  }
  const chunk = (type, body) => { const len = Buffer.alloc(4); len.writeUInt32BE(body.length); const tb = Buffer.concat([Buffer.from(type), body]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(tb)); return Buffer.concat([len, tb, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 16; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
