import bpy, math
from math import sin,cos,pi,atan2
from mathutils import Vector
sc=bpy.context.scene
phases=[('dawn',5.75),('noon',12.),('dusk',17+40/60),('night',22+20/60)]
def sunvector(hour):
 t=(hour/24-.25)*2*pi;v=Vector((-cos(t),-.62,sin(t)*.55+.03));return v.normalized()
def _base_phase(ix):
 nm,hour=phases[ix];v=sunvector(hour);elt=math.asin(v.z);world=sc.world;nt=world.node_tree.nodes;sky=nt['Physical sky'];sky.sun_elevation=elt;sky.sun_rotation=atan2(v.y,v.x)%(2*pi);nt['Sky energy'].inputs[1].default_value=[.31,.22,.27,.024][ix];nt['Ambient night'].inputs[1].default_value=[.31,.18,.18,.38][ix]
 sun=bpy.data.objects['Solar key'];sun.rotation_euler=(-v).to_track_quat('-Z','Y').to_euler();sun.data.energy=[0,3.15,1.85,0][ix];sun.data.color=[(1,.61,.42),(1,.94,.82),(1,.58,.30),(1,1,1)][ix]
 bpy.data.objects['Moon key'].data.energy=[.075,0,0,.42][ix]
 for o in bpy.data.objects:
  if o.type=='LIGHT' and o.data.type!='SUN':o.data.energy=o.get('watts',0)*[.70,0,.23,1][ix]
 for m in bpy.data.materials:
  if not m.use_nodes:continue
  p=m.node_tree.nodes.get('Principled BSDF')
  if not p:continue
  if 'Recessed window' in m.name:p.inputs['Emission Color'].default_value=(1,.54,.24,1);p.inputs['Emission Strength'].default_value=[.29,0,.11,1.6][ix]
  elif '/ office /' in m.name:p.inputs['Emission Strength'].default_value=[.14,0,.19,1.55][ix]
  elif 'Pearl ring' in m.name:p.inputs['Emission Strength'].default_value=[.15,0,.46,2.1][ix]
  elif 'Headlamp enamel' in m.name:p.inputs['Emission Color'].default_value=(1,.84,.59,1);p.inputs['Emission Strength'].default_value=[3,.03,.5,4][ix]
 bpy.data.materials['Atmosphere · height falloff'].node_tree.nodes['Sea level extinction'].inputs[1].default_value=[.0013,.00035,.00069,.00064][ix]
 sc.view_settings.view_transform='AgX';sc.view_settings.exposure=[.28,0,.20,.44][ix]

# ST01 horizontal camera heading, rotated −70° once in world space.
DUSK_DIRECTION = Vector((0.9850235210855957, -0.14877008911148445, 0.08715574274765817))
def set_phase(ix):
    _base_phase(ix)
    nodes = sc.world.node_tree.nodes
    if 'Beijing dusk override' in nodes:
        nodes['Beijing dusk override'].outputs[0].default_value = float(ix == 2)
    sky = nodes['Physical sky']
    key = bpy.data.objects['Solar key']
    volume = bpy.data.materials['Atmosphere · height falloff'].node_tree.nodes
    sky.sun_disc = ix == 2
    sky.sun_size = math.radians(1.2 if ix == 2 else .545)
    key.data.angle = math.radians(1.2) if ix == 2 else 0.011
    scatter = volume['Volume Scatter'].inputs
    scatter['Anisotropy'].default_value = 0.7 if ix == 2 else 0.28
    scatter['Color'].default_value = (1, .86, .72, 1) if ix == 2 else (.78, .85, .95, 1)
    if ix == 2:
        v = DUSK_DIRECTION
        sky.sun_elevation = math.radians(5)
        sky.sun_rotation = math.atan2(v.y, v.x) % (2 * math.pi)
        nodes['Sky energy'].inputs[1].default_value = .16
        nodes['Ambient night'].inputs[1].default_value = .03
        key.rotation_euler = (-v).to_track_quat('-Z', 'Y').to_euler()
        key.data.energy = 5.0
        key.data.color = (1, .62, .36)
        volume['Sea level extinction'].inputs[1].default_value = .0009
        sc.view_settings.exposure = 0.0
