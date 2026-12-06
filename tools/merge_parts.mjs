// node tools/merge_parts.mjs <station export dir> <parts.glb> [ratio1=0.33] [ratio2=0.12]
// Round 12: adds new objects to a sealed station's packed LOD0/1/2 GLBs without re-exporting it (ST04: the
// palace gate at the ginkgo avenue). Everything already in the files is carried over unchanged, as
// tools/patch_texture.mjs does. parts.glb is a plain Blender glTF export of the new objects (no images):
// their materials are matched by name to the station's own (textures and all); a material the station does
// not have yet is added with the part's factors. LOD1 gets the parts simplified to `ratio1` of their
// triangles, LOD2 to `ratio2` (meshes of 2500 triangles or more; real geometry with the station's textured materials, not a clay card).
// station.json lists the new objects.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const req = createRequire(import.meta.url);
const {NodeIO} = req('@gltf-transform/core');
const {ALL_EXTENSIONS} = req('@gltf-transform/extensions');
const {weldPrimitive, simplifyPrimitive, prune} = req('@gltf-transform/functions');
const MIN_TRIS = +(process.env.MIN_TRIS ?? 2500);          // round 14: MIN_TRIS=… for parts made of many small primitives (ST04's palace wall)
const {MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier} = await import(req.resolve('meshoptimizer'));
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder});
const [dir, partsFile, r1 = '0.33', r2 = '0.12'] = process.argv.slice(2);
const ratios = [1, +r1, +r2];
// as pack_station.mjs: permissive collapse (across UV / normal seams), the sloppy simplifier where that stalls
const simplifier = Object.create(MeshoptSimplifier);
simplifier.simplify = (indices, positions, stride, count, error) => {
  const target = Math.min(indices.length, Math.max(3, count));
  const best = MeshoptSimplifier.simplify(indices, positions, stride, target, error, ['Permissive', 'Prune']);
  if (best[0].length <= target * 1.12) return best;
  const coarse = MeshoptSimplifier.simplifySloppy(indices, positions, stride, null, target, error);
  return coarse[0].length && Math.abs(coarse[0].length - target) < Math.abs(best[0].length - target) ? coarse : best;
};
const tris = (doc) => doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((a, p) => a + (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3, 0), 0);
for (let lod = 0; lod < 3; lod++) {
  const file = path.join(dir, `LOD${lod}.glb`), doc = await io.read(file), root = doc.getRoot(), buffer = root.listBuffers()[0];
  const parts = await io.read(partsFile);
  // only the heavy meshes are simplified (a roof sheet, a tile coping); the low-poly ones keep their shape (arches)
  if (ratios[lod] < 1) for (const m of parts.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const n = (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; if (n < MIN_TRIS) continue;
    weldPrimitive(p); simplifyPrimitive(p, {simplifier, ratio: ratios[lod], error: 0.05});
  }
  const mats = new Map(root.listMaterials().map((m) => [m.getName(), m]));
  const scene = root.getDefaultScene() || root.listScenes()[0];
  let added = 0;
  for (const pn of parts.getRoot().listNodes()) {
    const pm = pn.getMesh(); if (!pm) continue;
    for (const n of root.listNodes()) if (n.getName() === pn.getName()) n.dispose();          // re-runs replace
    const mesh = doc.createMesh(pn.getName());
    for (const pp of pm.listPrimitives()) {
      const prim = doc.createPrimitive().setMode(pp.getMode());
      for (const sem of ['POSITION', 'NORMAL', 'TEXCOORD_0']) {
        const a = pp.getAttribute(sem); if (!a) continue;
        prim.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(a.getArray().slice()).setBuffer(buffer));
      }
      const ix = pp.getIndices(); if (ix) prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(ix.getArray().slice()).setBuffer(buffer));
      const src = pp.getMaterial(); let m = src && mats.get(src.getName());
      if (src && !m) { m = doc.createMaterial(src.getName()).setBaseColorFactor(src.getBaseColorFactor()).setRoughnessFactor(src.getRoughnessFactor()).setMetallicFactor(src.getMetallicFactor()); mats.set(src.getName(), m); }
      if (m) prim.setMaterial(m);
      mesh.addPrimitive(prim); added++;
    }
    const node = doc.createNode(pn.getName()).setMesh(mesh).setTranslation(pn.getTranslation()).setRotation(pn.getRotation()).setScale(pn.getScale()).setExtras(pn.getExtras());
    scene.addChild(node);
  }
  await doc.transform(prune({keepAttributes: true}));
  await io.write(file, doc);
  console.log(`LOD${lod}`, 'primitives added', added, 'triangles', tris(doc), 'bytes', fs.statSync(file).size);
}
const sj = path.join(dir, 'station.json'), S = JSON.parse(fs.readFileSync(sj));
const parts = await io.read(partsFile);
for (const pn of parts.getRoot().listNodes()) if (pn.getMesh() && !S.objects.some((o) => o.name === pn.getName())) {
  const t = pn.getTranslation(); S.objects.push({name: pn.getName(), collection: 'hero', pos: [t[0], -t[2], t[1]]});
}
fs.writeFileSync(sj, JSON.stringify(S, null, 2));
