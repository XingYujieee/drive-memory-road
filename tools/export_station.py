#!/usr/bin/env python3
"""Single-station white-model export. Run python3 tools/export_station.py ST01."""
import json,math,os,shutil,sys,subprocess,tempfile
from pathlib import Path
D=Path(__file__).resolve().parents[1]
manifest=Path(os.environ.get('DRIVE_MANIFEST',D/'world_manifest.json'))
stations=json.loads(manifest.read_text())['stations']
def getstation(key):return next(s for s in stations if s['id']==key)
def dump(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=2))
def export(key,out):
 import bpy
 from mathutils import Vector
 r=getstation(key);s=bpy.context.scene
 root=bpy.data.collections[r['collection']];obs=list(root.all_objects);items=[];lights=[];interact=[];audio=[];cameras=[]
 tiers={};dist=[]
 for o in obs:
  p=list(o.matrix_world.translation)
  if o.type=='LIGHT':lights.append(dict(name=o.name,type=o.data.type,pos=p,watts=o.data.energy,color=list(o.data.color)))
  elif o.type=='SPEAKER':audio.append(dict(name=o.name,pos=p))
  elif o.type=='CAMERA':
   target=o.matrix_world@Vector((0,0,-35));cameras.append(dict(name=o.name,pos=p,target=list(target),lens=o.data.lens,sensor=o.data.sensor_width,type=o.data.type,ortho_width=o.data.ortho_scale,shift_y=o.data.shift_y))
  if o.type=='CAMERA' and o.get('representative_phase'):
   cameras[-1].update(vertical_fov_deg=math.degrees(2*math.atan(o.data.sensor_height/(2*o.data.lens))),clip_end=o.data.clip_end)
  if o.name.startswith(('PHOTO_','停车点')) or o.get('interact'):interact.append(dict(name=o.name,pos=p))
  if o.get('distribution'):
   k=o['distribution'];src=(D/r['file']).parent/'distribution'/f'{k}.bin';dst=out/(k+'.bin');shutil.copy2(src,dst);dist.append(dict(species=k,file=dst.name,count=dst.stat().st_size//20))
  if o.type not in ('MESH','CURVE','FONT') or o.get('distribution') or o.get('render_only') or o.get('terrain_phase') or o.get('grid_m') or o.name.startswith('tile_') or o.hide_render:continue
  if o.type=='MESH' and not o.data.polygons:continue
  o['drive_role']=o.users_collection[0].name;tiers[o]=o.data;items.append(dict(name=o.name,collection=o.users_collection[0].name,pos=p))
 def gl(name):
  bpy.ops.object.select_all(action='DESELECT')
  for o in tiers:o.select_set(name!='far.raw.glb' or o.get('max_lod',2)>=2)
  if tiers:
   bpy.ops.export_scene.gltf(filepath=str(out/name),export_format='GLB',use_selection=True,export_apply=True,export_normals=True,export_texcoords=True,export_animations=False,export_extras=True,export_vertex_color='NONE')
  else:
   # A valid glTF scene for a newly registered station with only interface empties and cameras.
   import struct
   js=json.dumps({'asset':{'version':'2.0'},'scene':0,'scenes':[{'name':key}]}).encode();js+=b' '*(-len(js)%4);(out/name).write_bytes(struct.pack('<4sIIII',b'glTF',2,20+len(js),len(js),0x4e4f534a)+js)
 gl('near.raw.glb')
 prototypes=json.loads((D/'shared/prototypes.json').read_text());trees=[o for o in tiers if o.get('species')]
 if trees:
  names=sorted({prototypes[f"{o.get('lod_family',o['species'])}:{o['variant']}"] for o in trees})
  with bpy.data.libraries.load(str(D/'shared/lib_vegetation.blend'),link=True) as (a,b):b.meshes=names
  cards={mesh.name:mesh for mesh in b.meshes}
  for o in trees:o.data=cards[prototypes[f"{o.get('lod_family',o['species'])}:{o['variant']}"]]
 gl('far.raw.glb')
 terrain_layers={k:r[k] for k in ('detail_height','mountain_backdrop','terrain_color') if k in r}
 for layer in terrain_layers.values():
  path=Path(layer['file']);(out/path).parent.mkdir(parents=True,exist_ok=True);shutil.copy2((D/r['file']).parent/path,out/path)
 dump(out/'station.json',dict(**terrain_layers,id=key,coordinate_system='Blender local meters, Z up; GLB is Y up',lods=['LOD0.glb','LOD1.glb','LOD2.glb'],objects=items,lights=lights,interact=interact,audio=audio,cameras=cameras,distribution=dist,tiles=r.get('tiles',[])))
 for tile in r.get('tiles',[]):
  dst=out/tile['file'];dst.parent.mkdir(parents=True,exist_ok=True);shutil.copy2((D/r['file']).parent/tile['file'],dst)
 if r.get('tiles'):
  sys.path.insert(0,str(D/'tools'));from tile_edges import align
  align(D,stations,r,out)
if '--' in sys.argv and sys.argv[sys.argv.index('--')+1:][:1]==['inside']:
 _,key,work=sys.argv[sys.argv.index('--')+1:];export(key,Path(work))
elif __name__=='__main__':
 import argparse
 arg=argparse.ArgumentParser();arg.add_argument('station');arg.add_argument('--stage3',action='store_true',help='enforce the 6 MiB LOD0 budget');args=arg.parse_args();r=getstation(args.station)
 blender=os.environ.get('BLENDER_BIN') or shutil.which('blender') or '/Applications/Blender.app/Contents/MacOS/Blender'
 dest=D/r['lod_assets'];dest.parent.mkdir(parents=True,exist_ok=True)
 with tempfile.TemporaryDirectory(dir=dest.parent,prefix='.'+args.station+'-') as temp:
  out=Path(temp);subprocess.run([blender,'-b',str(D/r['file']),'--python-exit-code','1','-P',__file__,'--','inside',args.station,temp],check=True)
  subprocess.run(['node',str(D/'tools/pack_station.mjs'),temp,*(['--stage3'] if args.stage3 else [])],check=True)
  for f in out.glob('*.raw.glb'):f.unlink()
  dest.mkdir(exist_ok=True)
  for f in sorted(out.rglob('*'),key=lambda f:f.name=='station.json'):
   if f.is_file():
    t=dest/f.relative_to(out);t.parent.mkdir(parents=True,exist_ok=True);os.replace(f,t)
