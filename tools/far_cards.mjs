// Bake two orthographic silhouettes per source mesh, coloured by its materials, into RGBA atlases.
export async function farCards(doc,sharp){
 const root=doc.getRoot(),buffer=root.listBuffers()[0],tile=128,span=120,side=16;
 const plan=[],albedos=new Map();
 // Card colour = the material's mean albedo (base colour texture x factor, sRGB). Until round 8 only
 // ST04's materials were coloured and everything else stayed clay white, so far skylines, pyramids
 // and the Pearl Tower read as white models from the road.
 async function cardColor(material){
  if(!material)return [1,1,1];
  if(albedos.has(material))return albedos.get(material);
  const texture=material.getBaseColorTexture();
  let mean=[255,255,255];
  if(texture){try{mean=await sharp(texture.getImage()).removeAlpha().resize(1,1).raw().toBuffer();}catch(e){/* KTX2 or unreadable: factor only */}}
  const rgb=material.getBaseColorFactor().slice(0,3).map((v,i)=>Math.pow(v,1/2.2)*mean[i]/255);
  albedos.set(material,rgb);
  return rgb;
 }
 for(const mesh of root.listMeshes()){
  const users=root.listNodes().filter(n=>n.getMesh()===mesh);
  if(!users.length||users.some(n=>n.getExtras().species||n.getExtras().distant_card||n.getExtras().background_silhouette||n.getExtras().far_mesh||n.getExtras().drive_role==='road'))continue; // round 12: far_mesh keeps its own (simplified, textured) mesh
  const parts=mesh.listPrimitives().filter(p=>p.getMode()===4&&p.getAttribute('POSITION'));if(!parts.length)continue;
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const p of parts){const a=p.getAttribute('POSITION'),lo=a.getMin([]),hi=a.getMax([]);for(let k=0;k<3;k++){min[k]=Math.min(min[k],lo[k]);max[k]=Math.max(max[k],hi[k]);}}
  const size=max.map((v,k)=>v-min[k]);if(size[1]<.5 && Math.max(size[0],size[2])>20)continue; // water, ground and paths
  if(Math.max(...size)<2){for(const n of users)n.setMesh(null);continue;}
  if(size[1]<.3||size[0]<.03||size[2]<.03)continue;
  plan.push({mesh,parts,min,max,size});
 }
 for(let page=0;page<plan.length;page+=side*side/2){
  const items=plan.slice(page,page+side*side/2),columns=Math.min(side,Math.ceil(Math.sqrt(items.length*2))),rows=Math.ceil(items.length*2/columns),w=columns*tile,h=rows*tile,rgba=Buffer.alloc(w*h*4);
  const tex=doc.createTexture('Drive far silhouettes '+page);const mat=doc.createMaterial('Distant clay cards').setAlphaMode('MASK').setAlphaCutoff(.45).setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(.86).setBaseColorTexture(tex);
  for(const [i,item] of items.entries()){
   const {parts,min,max,size,mesh}=item;const pos=[],uv=[],indices=[];
   for(let view=0;view<2;view++){
    const u=view===0?0:2,depth=view===0?2:0,cell=2*i+view,px=cell%columns*tile,py=Math.floor(cell/columns)*tile;
    const sx=span/size[u],sy=span/size[1],zbuf=new Float32Array(tile*tile).fill(-Infinity);
    for(const prim of parts){
     const color=await cardColor(prim.getMaterial());
     const acc=prim.getAttribute('POSITION'),ar=acc.getArray(),idx=prim.getIndices()?.getArray(),count=idx?.length??acc.getCount();
     for(let j=0;j<count;j+=3){
      const ai=(idx?idx[j]:j)*3,bi=(idx?idx[j+1]:j+1)*3,ci=(idx?idx[j+2]:j+2)*3;
      const ax=4+(ar[ai+u]-min[u])*sx,ay=4+(max[1]-ar[ai+1])*sy,bx=4+(ar[bi+u]-min[u])*sx,by=4+(max[1]-ar[bi+1])*sy,cx=4+(ar[ci+u]-min[u])*sx,cy=4+(max[1]-ar[ci+1])*sy;
      const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(den)<1e-6)continue;
      const ux=ar[bi]-ar[ai],uy=ar[bi+1]-ar[ai+1],uz=ar[bi+2]-ar[ai+2],vx=ar[ci]-ar[ai],vy=ar[ci+1]-ar[ai+1],vz=ar[ci+2]-ar[ai+2];
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
      const shade=Math.round(174+65*Math.max(0,(nx*.64+ny*.73+nz*.23)/(Math.hypot(nx,ny,nz)||1)));
      const lowX=Math.max(0,Math.floor(Math.min(ax,bx,cx))),hiX=Math.min(tile-1,Math.ceil(Math.max(ax,bx,cx))),lowY=Math.max(0,Math.floor(Math.min(ay,by,cy))),hiY=Math.min(tile-1,Math.ceil(Math.max(ay,by,cy)));
      for(let y=lowY;y<=hiY;y++)for(let x=lowX;x<=hiX;x++){
       const a=((by-cy)*(x+.5-cx)+(cx-bx)*(y+.5-cy))/den,b=((cy-ay)*(x+.5-cx)+(ax-cx)*(y+.5-cy))/den,c=1-a-b;if(Math.min(a,b,c)<0)continue;
       const z=a*ar[ai+depth]+b*ar[bi+depth]+c*ar[ci+depth],index=y*tile+x;
       if(z<=zbuf[index])continue;zbuf[index]=z;const k=((py+y)*w+px+x)*4;for(let ch=0;ch<3;ch++)rgba[k+ch]=Math.round(shade*color[ch]);rgba[k+3]=255;
      }
     }
    }
    const mid=(min[depth]+max[depth])/2;
    for(const [x,y] of [[0,0],[1,0],[1,1],[0,1]]){
     const v=[0,0,0];v[u]=min[u]+x*size[u];v[1]=min[1]+y*size[1];v[depth]=mid;pos.push(...v);
     uv.push((px+4+x*span)/w,(py+4+(1-y)*span)/h);
    }
    const k=view*4;indices.push(k,k+1,k+2,k,k+2,k+3);
   }
   for(const p of parts)mesh.removePrimitive(p);
   const accessor=(name,type,array)=>doc.createAccessor(name).setType(type).setArray(array).setBuffer(buffer);
   const p=doc.createPrimitive().setAttribute('POSITION',accessor('card positions','VEC3',new Float32Array(pos))).setAttribute('TEXCOORD_0',accessor('card atlas UV','VEC2',new Float32Array(uv))).setIndices(accessor('card indices','SCALAR',new Uint16Array(indices))).setMaterial(mat);mesh.addPrimitive(p);
  }
  tex.setImage(await sharp(rgba,{raw:{width:w,height:h,channels:4}}).png().toBuffer()).setMimeType('image/png');
 }
}
