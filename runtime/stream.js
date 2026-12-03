import * as T from 'three';
import {GLTFLoader} from './vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {KTX2Loader} from './vendor/three/examples/jsm/loaders/KTX2Loader.js';
import {MeshoptDecoder} from './vendor/three/examples/jsm/libs/meshopt_decoder.module.js';
const vec=([x,y,z])=>new T.Vector3(x,z,-y);
async function fetchOK(url){const res=await fetch(url);if(!res.ok)throw Error(res.status+' '+url);return res;}
async function heights(url){
 const a=new Uint8Array(await (await fetchOK(url)).arrayBuffer()),v=new DataView(a.buffer);
 const w=v.getUint32(16),h=v.getUint32(20),chunks=[];
 if(a[24]!==16||a[25]!==0||a[28]!==0)throw Error('Expected a 16-bit grayscale height PNG');
 for(let p=8;p<a.length;){const n=v.getUint32(p);if(v.getUint32(p+4)===0x49444154)chunks.push(a.subarray(p+8,p+8+n));p+=12+n;}
 const bytes=new Uint8Array(await new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
 const out=new Uint16Array(w*h),row=new Uint8Array(w*2);let prev=row.slice();
 for(let y=0;y<h;y++){
  const pos=y*(w*2+1),filter=bytes[pos];
  for(let k=0;k<w*2;k++){
   const l=k>=2?row[k-2]:0,u=prev[k],d=k>=2?prev[k-2]:0,p=l+u-d;
   const ds=[Math.abs(p-l),Math.abs(p-u),Math.abs(p-d)];
   const predictor=[0,l,u,(l+u)>>1,[l,u,d][ds.indexOf(Math.min(...ds))]][filter];
   row[k]=(bytes[pos+1+k]+predictor)&255;
  }
  for(let x=0;x<w;x++)out[y*w+x]=(row[2*x]<<8)|row[x*2+1];prev.set(row);
 }
 return out;
}
function terrain(t,samples,step,detail){
 const [a,b,c,d]=t.valid_samples,xy=t.xy_local,range=t.z_range_m,n=t.samples,unit=t.size_m/(n-1),vertices=[],indices=[];
 const axis=(lo,hi)=>{const z=[];for(let i=lo;i<hi;i+=step)z.push(i);return [...z,hi];};
 const xs=axis(a,c),ys=axis(b,d);
 for(const y of ys)for(const x of xs)vertices.push(xy[0]+x*unit,range[0]+samples[y*n+x]/65535*(range[1]-range[0]),-xy[1]-y*unit);
 for(let y=0;y<ys.length-1;y++)for(let x=0;x<xs.length-1;x++){const cx=xy[0]+(xs[x]+xs[x+1])*unit/2,cy=xy[1]+(ys[y]+ys[y+1])*unit/2;
  if(detail&&cx>detail.xy_local[0]&&cx<detail.xy_local[0]+(detail.shape_xy[0]-1)*detail.step_m&&cy>detail.xy_local[1]&&cy<detail.xy_local[1]+(detail.shape_xy[1]-1)*detail.step_m)continue;
  const k=y*xs.length+x,q=k+xs.length;indices.push(k,k+1,q+1,k,q+1,q);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));g.setIndex(indices);g.computeVertexNormals();return g;
}
function terrainUV(geometry, layer) {
 const pos=geometry.getAttribute('position'), uv=new Float32Array(pos.count*2);
 for(let i=0;i<pos.count;i++){
  uv[2*i]=(pos.getX(i)-layer.xy_min[0])/layer.xy_size[0];
  uv[2*i+1]=(-pos.getZ(i)-layer.xy_min[1])/layer.xy_size[1];
 }
 geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
}
function dispose(group){
 const meshes=new Set(),mats=new Set(),tex=new Set();
 group.traverse(o=>{if(!o.isMesh||o.userData.shared)return;meshes.add(o.geometry);for(const m of [].concat(o.material)){mats.add(m);for(const t of Object.values(m))if(t?.isTexture)tex.add(t);}});
 for(const t of tex)t.dispose();for(const m of mats)m.dispose();for(const g of meshes)g.dispose();
 group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});group.removeFromParent();
}
// The distant plate sits beyond the bounded height-fog volume in world.blend.
function applyPlateFog(mesh){
 if(!mesh.isMesh || !mesh.userData.distant_card)return;
 mesh.material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <fog_pars_vertex>', `#include <fog_pars_vertex>
   varying float plateFog;`).replace('#include <fog_vertex>', `#include <fog_vertex>
   vec3 plateRay=(modelMatrix*vec4(transformed,1.0)).xyz-cameraPosition;
   float plateDistance=max(length(plateRay),0.0001);
   vec3 direction=plateRay/plateDistance;
   vec3 reciprocal=mix(vec3(-1.0),vec3(1.0),step(vec3(0.0),direction))/max(abs(direction),vec3(0.000001));
   vec3 nearFace=(vec3(-1775.0,-10.0,-1350.0)-cameraPosition)*reciprocal;
   vec3 farFace=(vec3(1775.0,840.0,1350.0)-cameraPosition)*reciprocal;
   vec3 entry=min(nearFace,farFace), leave=max(nearFace,farFace);
   float start=max(0.0,max(entry.x,max(entry.y,entry.z)));
   float stop=min(plateDistance,min(leave.x,min(leave.y,leave.z)));
   float span=max(0.0,stop-start);
   float change=direction.y*span/95.0;
   float meanDensity=abs(change)<0.001?1.0:(1.0-exp(-change))/change;
   float height=cameraPosition.y+direction.y*start;
   plateFog=span>0.0?1.0-exp(-0.0009*span*exp(-height/95.0)*meanDensity):0.0;`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
   varying float plateFog;`).replace('#include <fog_fragment>', `#ifdef USE_FOG
   gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,plateFog);
   #endif`);
 };
}
export class StationStream{
 constructor(scene,renderer,base=new URL('../',import.meta.url)){
  this.scene=scene;this.base=base;this.entries=[];this.errors=[];
  this.ktx=new KTX2Loader().setTranscoderPath(new URL('./vendor/three/examples/jsm/libs/basis/',import.meta.url).href).detectSupport(renderer);
  this.gltf=new GLTFLoader().setKTX2Loader(this.ktx).setMeshoptDecoder(MeshoptDecoder);
 }
 async init(){
  const get=async p=>(await fetchOK(new URL(p,this.base))).json();
  const [m,routes,ground]=await Promise.all([get('world_manifest.json'),get('export/routes.json'),this.gltf.loadAsync(new URL('export/ground.glb',this.base).href)]);
  this.ground=ground.scene;
  this.entries=m.stations.map(r=>({r,origin:vec(r.origin),level:-1,pending:null,generation:0,group:null}));
  const material=new T.MeshStandardMaterial({color:0xcccccc,roughness:.84,side:T.DoubleSide});
  for(const route of routes){
   if(route.transition?.faces.length){const tg=new T.BufferGeometry();tg.setAttribute('position',new T.Float32BufferAttribute(route.transition.vertices.flatMap(p=>vec(p).toArray()),3));tg.setIndex(route.transition.faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]));tg.computeVertexNormals();this.scene.add(new T.Mesh(tg,material));}
   const v=[],ind=[];const p=route.points.map(vec);
   for(let i=0;i<p.length;i++){const dir=p[Math.min(i+1,p.length-1)].clone().sub(p[Math.max(0,i-1)]),n=new T.Vector3(-dir.z,0,dir.x).normalize().multiplyScalar(route.width_m/2);
    v.push(...p[i].clone().add(n).toArray(),...p[i].clone().sub(n).toArray());if(i){const k=i*2;ind.push(k-2,k,k-1,k-1,k,k+1);}}
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setIndex(ind);g.computeVertexNormals();this.scene.add(new T.Mesh(g,material));}
  return this;
 }
 async meta(e){return e.meta??=(await fetchOK(new URL(e.r.lod_assets+'station.json',this.base))).json();}
 async build(e,lod){
  const m=await this.meta(e),base=new URL(e.r.lod_assets,this.base),g=new T.Group();g.position.copy(e.origin);g.rotation.y=T.MathUtils.degToRad(e.r.heading_deg);
  try{
   const model=await this.gltf.loadAsync(new URL(m.lods[lod],base).href);model.scene.traverse(applyPlateFog);g.add(model.scene);
   const mat=new T.MeshStandardMaterial({color:m.id==='ST02'?new T.Color(.48,.341,.203):0xd1d1d1,roughness:.85});
   const surfaceColor=m.terrain_color;
   if(surfaceColor){
    mat.map=await new T.TextureLoader().loadAsync(new URL(surfaceColor.file,base).href);
    mat.map.colorSpace=T.SRGBColorSpace;mat.color.setHex(0xffffff);
   }
   const addTerrain=mesh=>{
    if(surfaceColor)terrainUV(mesh,surfaceColor);
    g.add(new T.Mesh(mesh,mat));
   };
   const detail=lod===0 ? m.detail_height : null;
   if(detail){
    const samples=await heights(new URL(detail.file,base)),[w,h]=detail.shape_xy;
    const surface=new T.PlaneGeometry((w-1)*detail.step_m,(h-1)*detail.step_m,w-1,h-1);
    surface.rotateX(-Math.PI/2);
    const pos=surface.getAttribute('position'),[lo,hi]=detail.z_range_m;
    for(let i=0;i<pos.count;i++)pos.setY(i,lo+(hi-lo)*samples[i]/65535);
    surface.translate(detail.xy_local[0]+(w-1)*detail.step_m/2,0,-detail.xy_local[1]-(h-1)*detail.step_m/2);
    surface.computeVertexNormals();addTerrain(surface);
   }
   const backdrop=m.mountain_backdrop;
   if(backdrop&&lod<=backdrop.max_lod){
    const layer=(await this.gltf.loadAsync(new URL(backdrop.file,base).href)).scene;
    layer.position.copy(vec(backdrop.observer_local));layer.rotation.y=T.MathUtils.degToRad(backdrop.yaw_deg);g.add(layer);
   }
   for(const t of m.tiles){const samples=await heights(new URL(t.file,base));addTerrain(terrain(t,samples,1,detail));}
   if(lod===0)for(const d of m.distribution){
    const ar=new Float32Array(await (await fetchOK(new URL(d.file,base))).arrayBuffer());
    const prototype=this.ground.getObjectByName('scatter_'+d.species);if(!prototype)throw Error('Missing scatter prototype '+d.species);
    const mesh=prototype.isMesh?prototype:prototype.children.find(o=>o.isMesh);
    const o=new T.InstancedMesh(mesh.geometry,mesh.material,d.count);o.userData.shared=true;const tr=new T.Object3D();
    for(let k=0;k<d.count;k++){const j=k*5;tr.position.set(ar[j],ar[j+2],-ar[j+1]);tr.rotation.y=ar[j+3];tr.scale.setScalar(ar[j+4]);tr.updateMatrix();o.setMatrixAt(k,tr.matrix);}o.computeBoundingSphere();g.add(o);}
   return g;
  }catch(err){dispose(g);throw err;}
 }
 async update(position){
  await Promise.all(this.entries.map(async e=>{
   const d=Math.hypot(position.x-e.origin.x,position.z-e.origin.z),lod=d<270?0:d<660?1:d<1650?2:-1;
   if(e.pending===lod||(e.pending===null&&e.level===lod))return;
   const epoch=++e.generation;e.pending=lod;
   if(lod<0){if(e.group)dispose(e.group);e.group=null;e.level=-1;e.pending=null;return;}
   try{const g=await this.build(e,lod);if(epoch!==e.generation){dispose(g);return;}this.scene.add(g);if(e.group)dispose(e.group);e.group=g;e.level=lod;}
   catch(err){if(epoch===e.generation){this.errors.push(String(err));console.error(err);}}
   finally{if(epoch===e.generation)e.pending=null;}
  }));
 }
}
