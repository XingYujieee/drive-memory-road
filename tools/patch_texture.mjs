// node tools/patch_texture.mjs <file.glb> <texture name> <replacement.ktx2>
// Replaces the image of one named texture in a packed station GLB and rewrites the file.
// Every other texture, mesh, material and extension is carried over unchanged (meshopt
// geometry is decoded and re-encoded by the same library that packed it). Used for
// sealed stations where only one asset may change (ST04 corner-tower card, round 6).
import fs from 'node:fs';
import {createRequire} from 'node:module';
const req = createRequire(import.meta.url);
const {NodeIO} = req('@gltf-transform/core');
const {ALL_EXTENSIONS} = req('@gltf-transform/extensions');
const {MeshoptEncoder, MeshoptDecoder} = await import(req.resolve('meshoptimizer'));
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder});
const [file, name, ktx] = process.argv.slice(2);
const doc = await io.read(file);
const hits = doc.getRoot().listTextures().filter(t => t.getName() === name);
if (!hits.length) throw Error(`${file}: no texture named ${name}`);
const bytes = fs.readFileSync(ktx);
for (const t of hits) t.setImage(new Uint8Array(bytes)).setMimeType('image/ktx2');
await io.write(file, doc);
console.log(`${file}: replaced ${hits.length} x ${name} (${bytes.length} bytes)`);
