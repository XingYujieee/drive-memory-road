import bpy
def macro(mat, scale, lo, hi, tint=(1,1,1)):
    nt=mat.node_tree; b=next((n for n in nt.nodes if n.type=='BSDF_PRINCIPLED'),None)
    if not b: return
    inp=b.inputs['Base Color']
    if not inp.is_linked: return
    src=inp.links[0].from_socket
    tc=nt.nodes.new('ShaderNodeTexCoord'); nz=nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=scale; nz.inputs['Detail'].default_value=6; nz.inputs['Roughness'].default_value=.6
    nt.links.new(tc.outputs['Object'],nz.inputs['Vector'])
    mr=nt.nodes.new('ShaderNodeMapRange'); mr.inputs[1].default_value=.35; mr.inputs[2].default_value=.65; mr.inputs[3].default_value=lo; mr.inputs[4].default_value=hi
    nt.links.new(nz.outputs['Fac'],mr.inputs[0])
    mx=nt.nodes.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=1
    nt.links.new(src,mx.inputs[6]); 
    cm=nt.nodes.new('ShaderNodeCombineColor'); 
    for i in range(3): nt.links.new(mr.outputs[0],cm.inputs[i])
    t=nt.nodes.new('ShaderNodeMix'); t.data_type='RGBA'; t.blend_type='MULTIPLY'; t.inputs[0].default_value=1; t.inputs[7].default_value=(*tint,1)
    nt.links.new(cm.outputs[0],t.inputs[6]); nt.links.new(t.outputs[2],mx.inputs[7])
    nt.links.new(mx.outputs[2],inp)
    r=b.inputs['Roughness']
    if not r.is_linked:
        mr2=nt.nodes.new('ShaderNodeMapRange'); mr2.inputs[3].default_value=r.default_value*0.75; mr2.inputs[4].default_value=min(1,r.default_value*1.1)
        nt.links.new(nz.outputs['Fac'],mr2.inputs[0]); nt.links.new(mr2.outputs[0],r)
for name,args in {'PBR / asphalt / near / Meter':(.08,.35,.75,(1,.96,.9)),
                  'PBR / gravel / near / Meter':(.06,.5,1.25,(1,.86,.68)),'PBR / gravel / mid / Meter':(.04,.6,1.2,(1,.95,.88)),
                  'PBR / drygrass / mid / Meter':(.03,.55,1.25,(1,.92,.75)),'PBR / grass / mid / Meter':(.03,.6,1.2,(.95,1,.8)),
                  'PBR / wood / near / Meter':(.4,.6,1.1,(1,1,1)),'PBR / scree / far / Meter':(.01,.6,1.2,(1,.95,.9)),
                  'PBR / granite / near / Meter':(.05,.6,1.2,(1,1,1))}.items():
    if name in bpy.data.materials: macro(bpy.data.materials[name],*args)
# terrain: multiply base color by broad noise
macro(bpy.data.materials['Terrain · eight scanned surfaces'],.02,.45,1.3,(1,.82,.62))
import os
if os.getenv('GN'):
  g=bpy.data.objects['GN · grass']
  for md in g.modifiers: print('GNMOD',md.type,md.name, getattr(md,'node_group',None))
  for o in ['scatter_grass','scatter_weed']:
    ob=bpy.data.objects[o]; print('SC',o,len(ob.data.vertices),ob.dimensions[:], ob.hide_render, [p.name for p in ob.particle_systems] if hasattr(ob,'particle_systems') else '')
  md=[m for m in g.modifiers if m.type=='NODES'][0]
  for it in md.node_group.interface.items_tree:
    if getattr(it,'in_out','')=='INPUT':
      try: print('GNIN',it.name,it.identifier, md[it.identifier])
      except Exception as e: print('GNIN',it.name,it.identifier,'?')
  print('GNnodes',[ (n.type,n.name) for n in md.node_group.nodes])
g=bpy.data.objects['GN · grass']; ng=[m for m in g.modifiers if m.type=='NODES'][0].node_group
d=ng.nodes['Distribute Points on Faces']
k=float(os.getenv('DENS','5'))
for nm in ('Density','Density Max'):
  if nm in d.inputs and not d.inputs[nm].is_linked: print('DENS',nm,d.inputs[nm].default_value); d.inputs[nm].default_value*=k
for n in ng.nodes:
  if n.type=='RANDOM_VALUE': print('RV',n.data_type,[ (i.name,getattr(i,'default_value',None)) for i in n.inputs if i.enabled][:4])
print('IOP',[(l.from_node.name,l.to_node.name,l.to_socket.name) for l in ng.links])

rv=ng.nodes['Random Value.001']; ei=[i for i in rv.inputs if i.enabled]; ei[0].default_value=float(os.getenv('GMIN','1.1')); ei[1].default_value=float(os.getenv('GMAX','2.2'))

# keep grass off road surfaces
rc=bpy.data.collections.new('road_mask'); bpy.context.scene.collection.children.link(rc); rc.hide_render=False
for o in bpy.data.objects:
  if o.type=='MESH' and any(m and ('asphalt' in m.name) for m in o.data.materials):
    rc.objects.link(o)
print('MASK',len(rc.objects))
N=ng.nodes; L=ng.links
ci=N.new('GeometryNodeCollectionInfo'); ci.inputs['Collection'].default_value=rc; ci.transform_space='RELATIVE'
rl=N.new('GeometryNodeRealizeInstances'); L.new(ci.outputs[0],rl.inputs[0])
gp=N.new('GeometryNodeProximity'); gp.target_element='FACES'; L.new(rl.outputs[0],gp.inputs[0])
cmp=N.new('FunctionNodeCompare'); cmp.data_type='FLOAT'; cmp.operation='LESS_THAN'; cmp.inputs[1].default_value=float(os.getenv('MASKD','0.5'))
L.new(gp.outputs['Distance'],cmp.inputs[0])
dl=N.new('GeometryNodeDeleteGeometry'); dl.domain='POINT'
dist=N['Distribute Points on Faces']; st=N['Store Named Attribute']
L.new(dist.outputs['Points'],dl.inputs['Geometry']); L.new(cmp.outputs[0],dl.inputs['Selection']); L.new(dl.outputs[0],st.inputs['Geometry'])
