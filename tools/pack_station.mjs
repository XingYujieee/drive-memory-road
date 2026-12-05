import fs from 'node:fs';
import {farCards} from './far_cards.mjs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const req=createRequire(process.env.DRIVE_NODE_PACKAGE || import.meta.url);
const {NodeIO}=req('@gltf-transform/core');
const {ALL_EXTENSIONS,EXTMeshoptCompression,KHRTextureBasisu,KHRMaterialsDiffuseTransmission}=req('@gltf-transform/extensions');
const {dedup,instance,prune,simplify,weld,weldPrimitive,simplifyPrimitive}=req('@gltf-transform/functions');
const {MeshoptEncoder,MeshoptDecoder,MeshoptSimplifier}=await import(req.resolve('meshoptimizer'));
await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready,MeshoptSimplifier.ready]);
const dir=process.argv[2],io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
// Collapse the near mesh for the medium tier, keeping each station's instance mix.
const mediumSimplifier = Object.create(MeshoptSimplifier);
mediumSimplifier.simplify = (indices, positions, stride, count, error) => {
  const target = Math.min(indices.length, Math.max(3, count));
  const best = MeshoptSimplifier.simplify(indices, positions, stride, target, error, ['Permissive', 'Prune']);
  if (best[0].length <= target * 1.12) return best;
  const coarse = MeshoptSimplifier.simplifySloppy(indices, positions, stride, null, target, error);
  return coarse[0].length && Math.abs(coarse[0].length-target) < Math.abs(best[0].length-target) ? coarse : best;
};
function triangleCounts(root) {
 const count = m => m?.listPrimitives().reduce((n,p) => n+(p.getMode()===4 ? (p.getIndices()||p.getAttribute('POSITION')).getCount()/3 : 0),0)||0;
 const unique = root.listMeshes().reduce((n,m)=>n+count(m),0);
 const placed = root.listNodes().reduce((n,o)=>{
  const instances=o.getExtension('EXT_mesh_gpu_instancing')?.listAttributes()[0]?.getCount()??1;
  return n+instances*count(o.getMesh());
 },0);
 return {unique,placed};
}
req('sharp').cache(false); // the packer rewrites the same temp PNG paths
// Coverage-preserving mip chain: each level is a Lanczos downscale whose alpha is scaled by
// the factor that keeps the fraction of texels above the cutoff equal to level 0's (x1.6).
async function coverageMips(sharp,file,cutoff){
 const {data:d0,info}=await sharp(file).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const cover=a=>{let n=0;for(let i=3;i<a.length;i+=4)if(a[i]>cutoff*255)n++;return n/(a.length/4);};
 const target=cover(d0),files=[];
 for(let w=info.width,h=info.height,k=0;;k++){
  const {data}=k===0?{data:d0}:await sharp(file).ensureAlpha().resize(w,h,{fit:'fill',kernel:'lanczos3'}).raw().toBuffer({resolveWithObject:true});
  if(k>0&&target>0){
   const al=[];for(let i=3;i<data.length;i+=4)al.push(data[i]);al.sort((x,y)=>y-x);
   const tk=Math.min(1,target*1.6);   // distant leaves keep 1.6x coverage: one alpha test per pixel thins sub-pixel foliage
   const q=al[Math.min(al.length-1,Math.max(0,Math.round(tk*al.length)-1))]||1;   // alpha of the target-th texel
   const f=Math.min(8,(cutoff*255+1)/q);
   for(let i=3;i<data.length;i+=4)data[i]=Math.min(255,Math.round(data[i]*f));
  }
  const out=file.replace(/\.png$/,`_mip${k}.png`);
  await sharp(data,{raw:{width:w,height:h,channels:4}}).png().toFile(out);files.push(out);
  if(w===1&&h===1)break;
  w=Math.max(1,w>>1);h=Math.max(1,h>>1);
 }
 return files;
}
const budgets=[];
const cache=fs.mkdtempSync(path.join(os.tmpdir(),'drive-clay-'));
try{
 for (const [lod,base,ratio] of [[0,'near',1],[1,'near',.33],[2,'far',0]]){
  const doc=await io.read(path.join(dir,base+'.raw.glb'));const root=doc.getRoot();
  if(!root.listMeshes().length){fs.copyFileSync(path.join(dir,base+'.raw.glb'),path.join(dir,'LOD'+lod+'.glb'));continue;}
  if(lod===2){
   // Round 12: objects marked far_mesh (ST07's skyline and Bund) keep real geometry with their textured materials at
   // the far tier (a flat-coloured card read as a grey box in the haze), collapsed to far_ratio (default 0.12)
   const fm=[];
   for(const n of root.listNodes()){const m=n.getMesh(),x=n.getExtras();if(!m||!x.far_mesh)continue;let a=0,b=0;
    for(const p of m.listPrimitives()){if(p.getMode()!==4)continue;a+=p.getIndices()?.getCount()??0;weldPrimitive(p);simplifyPrimitive(p,{simplifier:mediumSimplifier,ratio:+(x.far_ratio??.12),error:.3});const c=p.getIndices()?.getCount()??0;if(c<3){m.removePrimitive(p);p.dispose();}else b+=c;}
    if(!m.listPrimitives().length)n.setMesh(null);
    fm.push([n.getName(),a/3,b/3]);}
   if(fm.length){fm.sort((p,q)=>q[2]-p[2]);console.log('far_mesh',fm.length,'nodes, triangles',fm.reduce((s,f)=>s+f[1],0),'->',fm.reduce((s,f)=>s+f[2],0),'; largest',fm.slice(0,6).map(f=>f[0].slice(0,14)+' '+f[1]+'->'+f[2]).join(', '));}
   await farCards(doc,req('sharp'));await doc.transform(prune({keepAttributes:false}));}
  const bj04=new Set(root.listMaterials().filter(m=>m.getName().startsWith('BJ04 ·')).flatMap(m=>
   [m.getBaseColorTexture(),m.getNormalTexture(),m.getMetallicRoughnessTexture(),m.getOcclusionTexture()]).filter(Boolean));
  // Cutout colour maps (leaf cards, masked materials): their mips are built so alpha
  // coverage at the 0.34 cutoff matches the full-size image (round 6). Plain box-filtered
  // mips average a leaf card's alpha toward its coverage (~0.1), so distant trees lost
  // every leaf in the browser.
  const cutouts=new Set(root.listMaterials().filter(m=>m.getAlphaMode()!=='OPAQUE'||m.getName().includes('Cards')).map(m=>m.getBaseColorTexture()).filter(Boolean));
  const dataMaps=new Set(root.listMaterials().flatMap(m=>
   [m.getNormalTexture(),m.getMetallicRoughnessTexture(),m.getOcclusionTexture()]).filter(Boolean));
  for(const t of root.listTextures()){
   const bytes=t.getImage(),hash=createHash('sha256').update(bytes).digest('hex'),dst=path.join(cache,hash+'-'+lod+(dataMaps.has(t)?'-linear':'-srgb')+(cutouts.has(t)?'-cov':'')+'.ktx2');
   if(!fs.existsSync(dst)){
    const p=path.join(cache,hash+'.png');
    // Clay whitening is retired: every map (colour, data, emissive, far silhouettes) ships as authored.
    const sharp=req('sharp');fs.writeFileSync(p,bytes);
    // Runtime texture cap: approved ST04 maps keep their size; all others max 512 px (LOD0) / 256 px (LOD1-2).
    const normals=new Set(root.listMaterials().map(m=>m.getNormalTexture()).filter(Boolean));
    const compact=!bj04.has(t)&&!t.getName().startsWith('Drive far silhouettes');
    const cap=lod===0&&!normals.has(t)?512:256;
    // Every texture goes to power-of-two sides (hence multiples of 4, which ETC1S/UASTC
    // need; odd sizes fail to transcode on some GPUs). Each side snaps to the nearest power
    // of two in log2 space, clamped to [4, cap] for compact maps and [4, 2048] otherwise.
    // UVs are normalised, so non-uniform resampling keeps the mapping.
    {
     const meta=await sharp(p).metadata();
     const pot=(d,max)=>Math.min(max,Math.max(4,2**Math.round(Math.log2(d))));
     const lim=compact?cap:2048,w=pot(meta.width,lim),h=pot(meta.height,lim);
     if(w!==meta.width||h!==meta.height){const buf=await sharp(p).resize(w,h,{fit:'fill',kernel:'lanczos3'}).png().toBuffer();fs.writeFileSync(p,buf);}
    }
    // Compact maps: ETC1S for colour/ORM, UASTC for normals (ETC1S bands normals badly).
    const enc=compact&&!normals.has(t)?['--encode','etc1s','--clevel','2','--qlevel','160']:(compact?['--encode','uastc','--uastc_quality','1','--uastc_rdo_l','1.5','--zcmp','12']:['--encode','uastc','--uastc_quality','1','--zcmp','6']);
    const mips=compact&&cutouts.has(t)?await coverageMips(sharp,p,.34):null;
    execFileSync(process.env.TOKTX || 'toktx',['--t2','--assign_oetf',dataMaps.has(t)?'linear':'srgb','--assign_primaries','bt709',...enc,
     ...(mips?['--mipmap','--threads','2',dst,...mips]:['--genmipmap','--threads','2',dst,p])]);
   }
   t.setImage(fs.readFileSync(dst)).setMimeType('image/ktx2').setURI('');
  }
  if(root.listTextures().length)doc.createExtension(KHRTextureBasisu).setRequired(true);
  for(const m of root.listMaterials())if(m.getBaseColorTexture()&&(m.getAlphaMode()!=='OPAQUE'||m.getName().includes('Cards'))){m.setAlphaMode('MASK').setAlphaCutoff(.34).setDoubleSided(true);}
  // Thin-leaf translucency: approved BJ04 ginkgo, and the round-3 plane-tree leaf cards.
  for(const [name,factor,colour] of [['BJ04 · 秋銀杏',.39,[1,.89,.27]],['VEG · 悬铃木叶团',.35,[1,1,.55]]]){
   const leaves=root.listMaterials().find(m=>m.getName()===name);
   if(!leaves)continue;
   const transmission=doc.createExtension(KHRMaterialsDiffuseTransmission).createDiffuseTransmission()
    .setDiffuseTransmissionFactor(factor).setDiffuseTransmissionColorFactor(colour);
   leaves.setExtension('KHR_materials_diffuse_transmission',transmission);
  }
  await doc.transform(dedup(),...(lod===1?[weld(),simplify({simplifier:mediumSimplifier,ratio,error:.12})]:[]),instance({min:2}),prune({keepAttributes:false}));
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  await io.write(path.join(dir,'LOD'+lod+'.glb'),doc);
 }
 for(const lod of [0,1,2]){
  const file=path.join(dir,'LOD'+lod+'.glb');
  const counts=triangleCounts((await io.read(file)).getRoot());
  budgets.push({...counts,bytes:fs.statSync(file).size});
 }
 for(const kind of ['unique','placed']){
  const near=budgets[0][kind];
  if(!near)continue;
  const medium=budgets[1][kind]/near,far=budgets[2][kind]/near;
  if(medium<.25||medium>.40||far>=.05)throw Error('Station LOD budget exceeded ('+kind+'): '+JSON.stringify(budgets));
 }
 if(process.argv.includes('--stage3') && budgets[0].bytes>6*1024*1024)throw Error('Stage 3 LOD0 exceeds 6 MiB: '+budgets[0].bytes+' bytes');
}finally{fs.rmSync(cache,{recursive:true,force:true});}
