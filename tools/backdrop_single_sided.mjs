// node tools/backdrop_single_sided.mjs <backdrop.glb> <material name>...
// Turns off doubleSided on the named terrain materials of a mountain-backdrop GLB and
// rewrites it in place, keeping its other extensions (meshopt, basisu) as they were.
// Terrain seen only from above/front gains nothing from back faces, and at 5-12 km the
// back faces z-fight the front ones in WebGL, showing as light slivers along the crests.
import {createRequire} from 'node:module';
const req=createRequire(import.meta.url);
const {NodeIO}=req('@gltf-transform/core');
const {ALL_EXTENSIONS}=req('@gltf-transform/extensions');
const {MeshoptEncoder,MeshoptDecoder}=await import(req.resolve('meshoptimizer'));
await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready]);
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
const [file,...names]=process.argv.slice(2);
const doc=await io.read(file);
for(const m of doc.getRoot().listMaterials()){
 if(names.includes(m.getName())){m.setDoubleSided(false);console.log('single-sided:',m.getName());}
}
await io.write(file,doc);
