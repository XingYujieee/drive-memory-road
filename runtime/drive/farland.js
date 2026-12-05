/* Round 11 · the land beyond the world, for the intro's overview (shots 5-6: from ~1.8 km up the world must never
   show an edge). One tensor grid from the world rectangle out to 40 km:
   · inside the rectangle: terrain/farbase.png (tools/ranges/bake_far.mjs), the lowest ground under each 64 m cell
     minus 3 m, so it hides below the stations' tiles and fills any gap between them
   · outside: the edge's height easing into rolling country, then ranges rising toward the horizon (to ~1.3 km at
     20 km), each direction in the palette of the region on that side: Gansu and Egypt sand to the west and
     south-west, Yunnan's green mountains (snow on the high crests) to the north, Beijing's autumn hills to the
     north-east, Nanjing's green to the east, the Yangtze delta's plain toward Shanghai in the south-east
   Lit like the ground (sun, sky, cascaded shadows near) and seen through the same air (extended over it while the
   intro shows it). Vertex colours, no textures: it is only ever seen from far and high. */
import * as T from 'three';
import { decodePNG, json } from './util.js';
import { withAir } from './sky.js';
import { FAR_GLSL } from './glsl.js';

const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vn(x, y) { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; }
const fbm = (x, y, o = 5) => { let s = 0, a = 1, t = 0; for (let i = 0; i < o; i++) { s += vn(x * 2 ** i + i * 7.3, y * 2 ** i - i * 3.1) * a; t += a; a *= 0.5; } return s / t; };
const ridged = (x, y, o = 5) => { let s = 0, a = 1, t = 0; for (let i = 0; i < o; i++) { s += (1 - Math.abs(2 * vn(x * 2 ** i + i * 5.7, y * 2 ** i + i * 9.1) - 1)) ** 2 * a; t += a; a *= 0.5; } return s / t; };
const RX = 1792, RY = 1280;
// directions (deg, Blender: 0 = east, 90 = north) → palette and relief of the land beyond
const DIRS = [
  { a: 0, col: [0.09, 0.16, 0.05], mtn: 0.6, name: 'Nanjing green' },
  { a: 45, col: [0.30, 0.17, 0.06], mtn: 0.8, name: 'Beijing autumn' },
  { a: 95, col: [0.10, 0.17, 0.06], mtn: 1.3, snow: true, name: 'Yunnan' },
  { a: 160, col: [0.50, 0.34, 0.17], mtn: 0.7, name: 'Gansu' },
  { a: 215, col: [0.55, 0.40, 0.22], mtn: 0.35, name: 'Egypt' },
  { a: 270, col: [0.27, 0.23, 0.11], mtn: 0.5, name: 'pasture south' },
  { a: 320, col: [0.12, 0.15, 0.09], mtn: 0.15, name: 'delta' },
];
function dirMix(x, y) {
  let a = Math.atan2(y, x) * 180 / Math.PI; if (a < 0) a += 360;
  for (let i = 0; i < DIRS.length; i++) { const A = DIRS[i], B = DIRS[(i + 1) % DIRS.length], a0 = A.a, a1 = B.a + (i === DIRS.length - 1 ? 360 : 0);
    const aa = a < a0 ? a + 360 : a; if (aa >= a0 && aa <= a1) { const t = sm(0, 1, (aa - a0) / (a1 - a0)); return { col: A.col.map((v, k) => v + (B.col[k] - v) * t), mtn: A.mtn + (B.mtn - A.mtn) * t, snow: (A.snow ? 1 - t : 0) + (B.snow ? t : 0) }; } }
  return { col: DIRS[0].col, mtn: DIRS[0].mtn, snow: 0 };
}
export async function buildFarLand(scene, world, { mobile = false } = {}) {
  const [base, EDGE] = await Promise.all([decodePNG(new URL('./terrain/farbase.png', import.meta.url)), json(new URL('./terrain/faredge.json', import.meta.url))]);     // 57 x 41, 16-bit, row 0 = north
  // the exact ground along the edge (outside the rectangle the land starts from it, so a range running off the edge goes on)
  const along = (a, v) => { const f = Math.min(a.length - 1.001, Math.max(0, v / 16)), i = Math.floor(f); return a[i] + (a[i + 1] - a[i]) * (f - i); };
  const edgeZ = (x, y) => {
    const cx = Math.max(-RX, Math.min(RX, x)), cy = Math.max(-RY, Math.min(RY, y)), out = [];
    if (y < -RY) out.push(along(EDGE.south, cx + RX)); if (y > RY) out.push(along(EDGE.north, cx + RX));
    if (x < -RX) out.push(along(EDGE.west, cy + RY)); if (x > RX) out.push(along(EDGE.east, cy + RY));
    return out.length ? out.reduce((a, b) => a + b, 0) / out.length : null;
  };
  const FB = (x, y) => {                                                               // bilinear, clamped to the rectangle
    const fx = Math.min(55.999, Math.max(0, (x + RX) / 64)), fy = Math.min(39.999, Math.max(0, (RY - y) / 64)), i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const g = (a, b) => base.data[(j + b) * 57 + i + a] / 100 - 100;
    return g(0, 0) * (1 - u) * (1 - v) + g(1, 0) * u * (1 - v) + g(0, 1) * (1 - u) * v + g(1, 1) * u * v;
  };
  const axis = (R, n) => { const a = []; for (let x = -R; x <= R + 1e-3; x += 64 * (mobile ? 2 : 1)) a.push(x); let d = 64; const out = []; let o = 0;
    while (o < 38000) { o += d; d *= mobile ? 1.5 : 1.32; out.push(o); } return [...out.reverse().map((v) => -R - v), ...a, ...out.reverse().map((v) => R + v)]; };
  const xs = axis(RX), ys = axis(RY), W = xs.length, H = ys.length;
  const pos = new Float32Array(W * H * 3), col = new Float32Array(W * H * 3), lay = new Float32Array(W * H * 4), idx = [];
  const region = world.rooms?.tint ? (x, y) => world.rooms.tint(Math.max(-RX, Math.min(RX, x)), Math.max(-RY, Math.min(RY, y))) : () => [1, 1, 1, 0];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = xs[i], y = ys[j], k = j * W + i;
    const dx = Math.max(0, Math.abs(x) - RX), dy = Math.max(0, Math.abs(y) - RY), d = Math.hypot(dx, dy);
    const D = dirMix(x, y), ez = edgeZ(x, y), edge = ez ?? FB(x, y);
    const roll = (fbm(x / 1400, y / 1400) - 0.5) * 90 + (fbm(x / 300 + 4, y / 300) - 0.5) * 24;
    const hills = ridged(x / 700 + 1, y / 700 - 2) * 160 * sm(200, 1800, d);
    const mtn = ridged(x / 2600 + 3, y / 2600 - 7) * 1500 * D.mtn * sm(2500, 16000, d) + ridged(x / 900, y / 900) * 260 * D.mtn * sm(800, 5000, d);
    // from the edge's own ground (its ranges carry on and come down over ~600 m) into the country beyond
    let z = d > 0 ? edge + (40 + roll + hills + mtn - edge) * sm(0, 900, d) : edge;
    pos[k * 3] = x; pos[k * 3 + 1] = z; pos[k * 3 + 2] = -y;
    // colour: the region's ground near the edge, the direction's land further out; patches of field and wood
    const tn = region(x, y), near = [0.30 * tn[0], 0.24 * tn[1], 0.14 * tn[2]];
    let c = near.map((v, q) => v + (D.col[q] - v) * sm(300, 3000, d));
    const patch = fbm(x / 420 + 9, y / 420 - 2), wood = sm(0.55, 0.7, fbm(x / 900 - 5, y / 900 + 8));
    c = c.map((v, q) => v * (0.8 + 0.4 * patch) * (1 - 0.45 * wood * sm(500, 2000, d)));
    if (D.snow > 0) { const s = sm(800, 1100, z + (fbm(x / 200, y / 200) - 0.5) * 200) * D.snow; c = c.map((v) => v + (0.75 - v) * s); }
    col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2];
    // scan layers (world splat order): grass, dry grass, sand / gravel, rock: by the colour's dryness and the slope
    const dry = Math.min(1, Math.max(0, (c[0] - c[1] * 1.15) * 6)), rock = sm(250, 700, z - 40) * 0.6;
    lay.set([(1 - dry) * (1 - rock), dry * 0.5 * (1 - rock), dry * 0.5 * (1 - rock), rock], k * 4);
  }
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) { const k = j * W + i; idx.push(k, k + 1, k + W, k + 1, k + W + 1, k + W); }     // facing up
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('color', new T.BufferAttribute(col, 3)); g.setAttribute('aLay', new T.BufferAttribute(lay, 4)); g.setIndex(idx); g.computeVertexNormals();
  const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }); m.name = 'FAR LAND · 世界之外'; m.customProgramCacheKey = () => 'farland';
  // the same scanned surfaces as the world's ground, at the same texel scale, so its texture runs on past the edge
  const tex = world.terrainTex;
  withAir(m, (sh) => {
    sh.uniforms.tCol = { value: tex.col };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aLay; varying vec4 vLay; varying vec3 vFW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vLay = aLay; vFW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\nuniform highp sampler2DArray tCol; varying vec4 vLay; varying vec3 vFW;\n' + FAR_GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec2 uv = vec2(vFW.x, 1.0 + vFW.z), b = vec2(vFW.x, -vFW.z);
          vec3 s = texture(tCol, vec3(uv, 0.0)).rgb * vLay.x + texture(tCol, vec3(uv, 1.0)).rgb * vLay.y + texture(tCol, vec3(uv, 6.0)).rgb * vLay.z + texture(tCol, vec3(uv * 0.5, 4.0)).rgb * vLay.w;
          diffuseColor.rgb = farColor(b, vFW.y, dot(s, vec3(0.2126, 0.7152, 0.0722)) / 0.2); }`);
  });
  world.prep(m);
  const mesh = new T.Mesh(g, m); mesh.name = 'far land'; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.userData.noOcclude = true; mesh.userData.noReflect = true;
  mesh.renderOrder = -2; mesh.visible = false; scene.add(mesh);
  return mesh;
}
