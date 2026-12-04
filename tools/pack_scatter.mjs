// node tools/pack_scatter.mjs IN.raw.glb OUT.glb
// Scatter prototypes (grass clumps, reeds): textures to KTX2 with the same rules as station LOD0
// (pack_station.mjs: power-of-two, 512 px cap, ETC1S colour/ORM, UASTC normals, coverage-preserving
// mips for cutouts), alpha cutout at 0.34, meshopt. No LOD tiers: the page thins by count instead.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const req = createRequire(import.meta.url);
const {NodeIO} = req('@gltf-transform/core');
const {ALL_EXTENSIONS, EXTMeshoptCompression, KHRTextureBasisu} = req('@gltf-transform/extensions');
const {dedup, prune, weld} = req('@gltf-transform/functions');
const {MeshoptEncoder, MeshoptDecoder} = await import(req.resolve('meshoptimizer'));
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const sharp = req('sharp'); sharp.cache(false);
const [src, dst] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder});
const doc = await io.read(src), root = doc.getRoot();
const work = fs.mkdtempSync(path.join(path.dirname(dst), '.pack-'));

async function coverageMips(file, cutoff) {
  const {data: d0, info} = await sharp(file).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const cover = a => { let n = 0; for (let i = 3; i < a.length; i += 4) if (a[i] > cutoff * 255) n++; return n / (a.length / 4); };
  const target = cover(d0), files = [];
  for (let w = info.width, h = info.height, k = 0; ; k++) {
    const {data} = k === 0 ? {data: d0} : await sharp(file).ensureAlpha().resize(w, h, {fit: 'fill', kernel: 'lanczos3'}).raw().toBuffer({resolveWithObject: true});
    if (k > 0 && target > 0) {
      const al = []; for (let i = 3; i < data.length; i += 4) al.push(data[i]); al.sort((x, y) => y - x);
      const q = al[Math.min(al.length - 1, Math.max(0, Math.round(Math.min(1, target * 1.6) * al.length) - 1))] || 1;
      const f = Math.min(8, (cutoff * 255 + 1) / q);
      for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, Math.round(data[i] * f));
    }
    const out = file.replace(/\.png$/, `_mip${k}.png`);
    await sharp(data, {raw: {width: w, height: h, channels: 4}}).png().toFile(out); files.push(out);
    if (w === 1 && h === 1) break;
    w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
  }
  return files;
}
try {
  const normals = new Set(root.listMaterials().map(m => m.getNormalTexture()).filter(Boolean));
  const data = new Set(root.listMaterials().flatMap(m => [m.getNormalTexture(), m.getMetallicRoughnessTexture(), m.getOcclusionTexture()]).filter(Boolean));
  const cut = new Set(root.listMaterials().filter(m => m.getAlphaMode() !== 'OPAQUE').map(m => m.getBaseColorTexture()).filter(Boolean));
  for (const t of root.listTextures()) {
    const p = path.join(work, createHash('sha256').update(t.getImage()).digest('hex') + '.png'), k = p.replace(/\.png$/, '.ktx2');
    fs.writeFileSync(p, t.getImage());
    const meta = await sharp(p).metadata(), pot = d => Math.min(normals.has(t) ? 256 : 512, Math.max(4, 2 ** Math.round(Math.log2(d))));
    if (pot(meta.width) !== meta.width || pot(meta.height) !== meta.height)
      fs.writeFileSync(p, await sharp(p).resize(pot(meta.width), pot(meta.height), {fit: 'fill', kernel: 'lanczos3'}).png().toBuffer());
    const enc = normals.has(t) ? ['--encode', 'uastc', '--uastc_quality', '1', '--uastc_rdo_l', '1.5', '--zcmp', '12'] : ['--encode', 'etc1s', '--clevel', '2', '--qlevel', '160'];
    const mips = cut.has(t) ? await coverageMips(p, .34) : null;
    execFileSync(process.env.TOKTX || 'toktx', ['--t2', '--assign_oetf', data.has(t) ? 'linear' : 'srgb', '--assign_primaries', 'bt709', ...enc,
      ...(mips ? ['--mipmap', k, ...mips] : ['--genmipmap', k, p])]);
    t.setImage(fs.readFileSync(k)).setMimeType('image/ktx2').setURI('');
  }
  if (root.listTextures().length) doc.createExtension(KHRTextureBasisu).setRequired(true);
  for (const m of root.listMaterials()) if (m.getAlphaMode() !== 'OPAQUE') m.setAlphaMode('MASK').setAlphaCutoff(.34).setDoubleSided(true);
  await doc.transform(dedup(), weld(), prune({keepAttributes: false}));
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  await io.write(dst, doc);
} finally { fs.rmSync(work, {recursive: true, force: true}); }
