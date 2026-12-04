#!/usr/bin/env python3
"""Single-station white-model export. Run python3 tools/export_station.py ST01."""
import json,math,os,shutil,sys,subprocess,tempfile
from pathlib import Path
D=Path(__file__).resolve().parents[1]
manifest=Path(os.environ.get('DRIVE_MANIFEST',D/'world_manifest.json'))
stations=json.loads(manifest.read_text())['stations']
def getstation(key):return next(s for s in stations if s['id']==key)
def dump(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=2))
def gltf_safe_materials(objs):
 """Session-only rewiring before glTF export (the .blend is never saved here).
 Stage-1 '... / ao_NN' materials multiply a baked RGB AO atlas into the colour through
 Math/Mix nodes, which glTF cannot express; the exporter then ships the atlas as base
 colour. Feed the colour map straight to Base Color and the atlas red channel to the
 glTF Occlusion output instead."""
 import bpy
 mats={s.material for o in objs for s in o.material_slots if s.material and '/ ao_' in s.material.name}
 for m in mats:
  if m.library:m=m.make_local()
  nt=m.node_tree;bsdf=nt.nodes.get('Principled BSDF')
  if not bsdf or not bsdf.inputs['Base Color'].is_linked:continue
  imgs=[n for n in nt.nodes if n.type=='TEX_IMAGE' and n.image]
  ao=next((n for n in imgs if n.image.name.startswith('ao_')),None)
  col=next((n for n in imgs if n is not ao and 'color' in n.image.name.lower()),None)
  if not(ao and col):continue
  for l in list(bsdf.inputs['Base Color'].links):nt.links.remove(l)
  nt.links.new(col.outputs['Color'],bsdf.inputs['Base Color'])
  grp=next((n for n in nt.nodes if n.type=='GROUP' and n.node_tree and n.node_tree.name=='glTF Material Output'),None)
  if grp is None:
   g=bpy.data.node_groups.get('glTF Material Output')
   if g is None:
    g=bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree');g.interface.new_socket('Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
   grp=nt.nodes.new('ShaderNodeGroup');grp.node_tree=g
  sep=nt.nodes.new('ShaderNodeSeparateColor');nt.links.new(ao.outputs['Color'],sep.inputs['Color'])
  nt.links.new(sep.outputs['Red'],grp.inputs['Occlusion'])
def gltf_principled_output(objs):
 """Session-only: where a material's output is fed through mix shaders (translucency,
 alpha cut), wire its 'Principled BSDF' straight to the output so the glTF exporter reads
 the textures; pack_station.mjs adds diffuse transmission where it applies."""
 mats={s.material for o in objs for s in o.material_slots if s.material}
 for m in mats:
  if not m.use_nodes:continue
  nt=m.node_tree;out=next((n for n in nt.nodes if n.type=='OUTPUT_MATERIAL' and n.is_active_output),None);p=nt.nodes.get('Principled BSDF')
  if not(out and p) or not out.inputs['Surface'].is_linked:continue
  if out.inputs['Surface'].links[0].from_node.type=='MIX_SHADER':
   if m.library:m=m.make_local();nt=m.node_tree;out=next(n for n in nt.nodes if n.type=='OUTPUT_MATERIAL' and n.is_active_output);p=nt.nodes['Principled BSDF']
   for l in list(out.inputs['Surface'].links):nt.links.remove(l)
   nt.links.new(p.outputs['BSDF'],out.inputs['Surface'])
def gltf_object_materials(objs):
 """Session-only: the glTF exporter writes a mesh's data materials and ignores object-linked
 slots, so objects that override their material per object (round 6: ST07's cool glass, washes,
 LED facades and landmark facades) were exported with the old mesh material. Give each such object
 its own copy of the mesh carrying the materials it renders with."""
 n=0
 for o in objs:
  if o.type!='MESH' or not any(s.link=='OBJECT' and s.material for s in o.material_slots):continue
  mats=[s.material for s in o.material_slots]
  o.data=o.data.copy()
  for i,s in enumerate(o.material_slots):
   if s.link=='OBJECT':s.link='DATA'
   if mats[i] is not None:o.data.materials[i]=mats[i]
  n+=1
 if n:print('export: object-linked materials baked into',n,'mesh copies')
def gltf_runtime_emissive(objs):
 """Session-only: a material may carry 'gltf_emissive_image' (an image name) and
 'gltf_emissive_strength'. That image is wired to Emission with the same UV transform as the
 base colour, so the web build shows a baked effect (e.g. a lake's sky reflection) that the
 Blender render gets physically."""
 import bpy
 mats={s.material for o in objs for s in o.material_slots if s.material and s.material.get('gltf_emissive_image')}
 for m in mats:
  if m.library:m=m.make_local()
  nt=m.node_tree;b=nt.nodes.get('Principled BSDF');img=bpy.data.images.get(m['gltf_emissive_image'])
  base=b.inputs['Base Color'].links[0].from_node if b and b.inputs['Base Color'].is_linked else None
  if not(img and base and base.type=='TEX_IMAGE'):continue
  t=nt.nodes.new('ShaderNodeTexImage');t.image=img;t.extension=base.extension
  if base.inputs['Vector'].is_linked:nt.links.new(base.inputs['Vector'].links[0].from_socket,t.inputs['Vector'])
  nt.links.new(t.outputs['Color'],b.inputs['Emission Color']);b.inputs['Emission Strength'].default_value=float(m.get('gltf_emissive_strength',1.0))
def export(key,out):
 import bpy
 from mathutils import Vector
 r=getstation(key);s=bpy.context.scene
 root=bpy.data.collections[r['collection']];obs=list(root.all_objects);items=[];lights=[];interact=[];audio=[];cameras=[]
 gltf_object_materials(obs)
 tiers={};dist=[]
 for o in obs:
  p=list(o.matrix_world.translation)
  if o.type=='LIGHT':lights.append(dict(name=o.name,type=o.data.type,pos=p,watts=o.data.energy,color=list(o.data.color)))
  elif o.type=='SPEAKER':audio.append(dict(name=o.name,pos=p))
  elif o.type=='CAMERA':
   target=o.matrix_world@Vector((0,0,-35));cameras.append(dict(name=o.name,pos=p,target=list(target),lens=o.data.lens,sensor=o.data.sensor_width,type=o.data.type,ortho_width=o.data.ortho_scale,shift_y=o.data.shift_y))
  if o.type=='CAMERA' and o.data.get('hero_phase') is not None:cameras[-1]['hero_phase']=int(o.data['hero_phase'])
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
 gltf_safe_materials(tiers)
 gltf_principled_output(tiers)
 gltf_runtime_emissive(tiers)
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
