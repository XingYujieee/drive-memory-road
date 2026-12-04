// node tools/drive_footprints.mjs OUT.json
// Ground footprints (Blender world x/y AABBs) of everything placed in each station's LOD0, so the
// browser's terrain relief and roadside scatter (runtime/drive/land.js) leave it alone.
// Roads and terrain are skipped (relief is shaped around roads separately); water bodies count.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const req = createRequire(import.meta.url);
const {NodeIO} = req('@gltf-transform/core');
const {ALL_EXTENSIONS} = req('@gltf-transform/extensions');
const {MeshoptDecoder} = await import(req.resolve('meshoptimizer')); await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder': MeshoptDecoder});
const D = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const man = JSON.parse(fs.readFileSync(path.join(D, 'world_manifest.json')));
const out = {};
const mul = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
for (const s of man.stations) {
  const doc = await io.read(path.join(D, s.lod_assets, 'LOD0.glb')), boxes = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const name = node.getName(), ex = node.getExtras();
    if (ex.drive_role === 'road' || /—|Road verge|ROAD|terrain|tile_|Atmosphere/i.test(name)) continue;   // water stays: no relief over rivers
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION'); if (!a) continue; const l = a.getMin([]), h = a.getMax([]); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], l[k]); hi[k] = Math.max(hi[k], h[k]); } }
    if (!isFinite(lo[0])) continue;
    const m = node.getWorldMatrix(), inst = node.getExtension('EXT_mesh_gpu_instancing')?.getAttribute('TRANSLATION');
    const corners = []; for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) corners.push([x, y, z]);
    const offs = inst ? Array.from({length: inst.getCount()}, (_, i) => inst.getElement(i, [])) : [[0, 0, 0]];
    for (const o of offs) {
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
      for (const c of corners) { const w = mul(m, [c[0] + o[0], c[1] + o[1], c[2] + o[2]]);   // glTF Y-up → Blender: x, -z, y
        const X = w[0] + s.origin[0], Y = -w[2] + s.origin[1]; bx0 = Math.min(bx0, X); bx1 = Math.max(bx1, X); by0 = Math.min(by0, Y); by1 = Math.max(by1, Y); bz1 = Math.max(bz1, w[1]); }
      if (bx1 - bx0 > 1200 || by1 - by0 > 1200) continue;           // backdrops and ground plates
      boxes.push([bx0, by0, bx1, by1].map((v) => Math.round(v * 10) / 10));
    }
  }
  out[s.id] = boxes; console.log(s.id, boxes.length, 'footprints');
}
fs.writeFileSync(process.argv[2], JSON.stringify(out));
