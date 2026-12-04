import bpy, math
from math import sin,cos,pi,atan2
from mathutils import Vector
sc=bpy.context.scene
phases=[('dawn',5.75),('noon',12.),('dusk',17+40/60),('night',22+20/60),('afternoon',15.5),('bluehour',18+25/60)]   # afternoon added round 6 as index 4; blue hour (ST07 Shanghai) round 9 as index 5
def nishita_rotation(v):
 # Nishita draws its disc at azimuth 90 deg - sun_rotation (measured on an equirect render),
 # so the plain atan2 azimuth put the disc ~108 deg away from the key light.
 return (pi/2-atan2(v.y,v.x))%(2*pi)
def sunvector(hour):
 t=(hour/24-.25)*2*pi;v=Vector((-cos(t),-.62,sin(t)*.55+.03));return v.normalized()
def _base_phase(ix):
 nm,hour=phases[ix];v=sunvector(hour) if ix!=5 else BLUEHOUR_DIRECTION;elt=math.asin(v.z);world=sc.world;nt=world.node_tree.nodes;sky=nt['Physical sky'];sky.sun_elevation=elt;sky.sun_rotation=nishita_rotation(v);nt['Sky energy'].inputs[1].default_value=[.31,.22,.27,.024,.24,SKY_BLUEHOUR][ix];nt['Ambient night'].inputs[1].default_value=[.31,.18,.18,.38,.16,.30][ix]
 sun=bpy.data.objects['Solar key'];sun.rotation_euler=(-v).to_track_quat('-Z','Y').to_euler();sun.data.energy=[0,3.15,1.85,0,4.0,0][ix];sun.data.color=[(1,.61,.42),(1,.94,.82),(1,.58,.30),(1,1,1),(1,.74,.46),(1,.55,.45)][ix]
 bpy.data.objects['Moon key'].data.energy=[.075,0,0,.42,0,.10][ix]
 for o in bpy.data.objects:
  if o.type=='LIGHT' and o.data.type!='SUN':o.data.energy=o.get('watts',0)*[.70,0,.23,1,0,.85][ix]
 for m in bpy.data.materials:
  if not m.use_nodes:continue
  p=m.node_tree.nodes.get('Principled BSDF')
  if not p:continue
  if 'Recessed window' in m.name:p.inputs['Emission Color'].default_value=(1,.54,.24,1);p.inputs['Emission Strength'].default_value=[.29,0,.11,1.6,0,.95][ix]
  elif '/ office /' in m.name:p.inputs['Emission Strength'].default_value=[.14,0,.19,1.55,0,1.1][ix]
  elif m.get('dusk_emission') is not None:p.inputs['Emission Strength'].default_value=m['dusk_emission']*[.4,0,1,3.2,0,2.4][ix]   # ST07 tenant-block lights
  elif 'Pearl ring' in m.name:p.inputs['Emission Strength'].default_value=[.15,0,.46,2.1,0,1.5][ix]
  elif 'Headlamp enamel' in m.name:p.inputs['Emission Color'].default_value=(1,.84,.59,1);p.inputs['Emission Strength'].default_value=[3,.03,.5,4,.03,3][ix]
 bpy.data.materials['Atmosphere · height falloff'].node_tree.nodes['Sea level extinction'].inputs[1].default_value=[.0013,.00035,.00069,.00064,.00022,.0010][ix]   # afternoon: clearer (round 7)
 sc.view_settings.view_transform='AgX';sc.view_settings.exposure=[.28,0,.20,.44,-.7,EXPOSURE_BLUEHOUR][ix]

# Dusk sun: azimuth 98.6 deg (ccw from +X), elevation 5 deg. Until round 4 the Nishita disc was
# drawn here while the key lamp used the vector turned 90 deg, (0.985, -0.149, 0.087). Every
# approved render (including sealed ST04) takes its shadows and glow from this direction, so
# the lamp and the cloud-sky sun now follow the disc.
DUSK_DIRECTION = Vector((-0.14877008911148445, 0.9850235210855957, 0.08715574274765817))
# Global grade (round 7): AgX with the Punchy look, +0.5 EV on every phase's exposure. Base AgX
# lifted the blacks (1st percentile 0.11 over the nine hero frames) and capped the highlights,
# which read as grey gauze; Punchy gives clean blacks and fuller colour with ~0.1 % clipping.
# The browser uses the same transform as a 3D LUT baked from this config (tools/bake_view_lut.py).
GRADE = ('AgX - Punchy', 0.5)
# Blue hour (round 9, ST07 Shanghai on the drive): the sun 4 deg below the dusk horizon point, so the
# afterglow sits where the dusk sun set; city lights on, the sky a deep blue.
BLUEHOUR_DIRECTION = Vector((-0.14877008911148445, 0.9850235210855957, 0.0)).normalized()
BLUEHOUR_DIRECTION = Vector((BLUEHOUR_DIRECTION.x * math.cos(math.radians(4)), BLUEHOUR_DIRECTION.y * math.cos(math.radians(4)), -math.sin(math.radians(4))))
SKY_BLUEHOUR = 1.6
EXPOSURE_BLUEHOUR = 0.9
# Sealed stations keep the grade they were approved with until the change is signed off.
SEALED_GRADE = {}          # round 8: ST04 takes the global grade too (sealing covers content, not the look)
def apply_grade(station=None):
    look, de = SEALED_GRADE.get(station, GRADE)
    sc.view_settings.look = look
    sc.view_settings.exposure += de

def set_phase(ix, station=None):
    _base_phase(ix)
    nodes = sc.world.node_tree.nodes
    if 'Beijing dusk override' in nodes:
        nodes['Beijing dusk override'].outputs[0].default_value = float(ix == 2)
    sky = nodes['Physical sky']
    key = bpy.data.objects['Solar key']
    volume = bpy.data.materials['Atmosphere · height falloff'].node_tree.nodes
    apply_cloud_sky(ix)
    sky.sun_disc = ix == 2
    sky.sun_size = math.radians(1.2 if ix == 2 else .545)
    key.data.angle = math.radians(1.2) if ix == 2 else 0.011
    scatter = volume['Volume Scatter'].inputs
    scatter['Anisotropy'].default_value = 0.7 if ix == 2 else 0.28
    scatter['Color'].default_value = (1, .86, .72, 1) if ix == 2 else (.78, .85, .95, 1)
    if ix == 2:
        v = DUSK_DIRECTION
        sky.sun_elevation = math.radians(5)
        sky.sun_rotation = nishita_rotation(v)
        nodes['Sky energy'].inputs[1].default_value = .16
        nodes['Ambient night'].inputs[1].default_value = .03
        key.rotation_euler = (-v).to_track_quat('-Z', 'Y').to_euler()
        key.data.energy = 5.0
        key.data.color = (1, .62, .36)
        volume['Sea level extinction'].inputs[1].default_value = .0009
        sc.view_settings.exposure = 0.0
    apply_cloud_layer(ix)
    apply_grade(station)


# Procedural cumulus/cirrus (tools/build_cloud_layer.py): follows the key light of each phase.
CLOUD_LAYER_GAIN = [4.0, 3.5, 4.0, 2.0, 1.5, 3.0]         # cloud radiance vs the clear-sky gradient, per phase
def apply_cloud_layer(ix):
    nodes = sc.world.node_tree.nodes
    if 'Cloud layer sun dir' not in nodes:
        return
    key = bpy.data.objects['Solar key' if ix != 3 else 'Moon key']
    v = -(key.matrix_world.to_3x3() @ Vector((0, 0, -1)))
    for k, c in zip(('X', 'Y', 'Z'), v):
        nodes['Cloud layer sun dir'].inputs[k].default_value = c
    col = key.data.color
    nodes['Cloud layer sun colour'].outputs[0].default_value = (col[0], col[1], col[2], 1)
    nodes['Cloud layer shader'].inputs['Strength'].default_value = nodes['Sky energy'].inputs[1].default_value * CLOUD_LAYER_GAIN[ix]
    if 'Cloud layer floor' in nodes:   # night clouds lifted by moonlight and city glow instead of black
        if ix == 3:
            amb = nodes['Ambient night'].inputs; cs = max(nodes['Cloud layer shader'].inputs['Strength'].default_value, 1e-4)
            k = amb[1].default_value * 1.3 / cs                       # ~30 % brighter than the night sky behind
            c = amb['Color'].default_value
            nodes['Cloud layer floor'].outputs[0].default_value = (c[0] * k, c[1] * k, c[2] * k, 1)
        else:
            nodes['Cloud layer floor'].outputs[0].default_value = (0, 0, 0, 1)

# Cloud sky seen by camera and glossy rays (tools/build_cloud_sky.py builds the nodes).
# Poly Haven CC0 pure-sky HDRIs in shared/hdri; u_sun is the u coordinate of the HDRI's
# brightest pixel (sun, or moon at night). Rotation puts it on the phase's key direction.
# (image, u_sun, cloud level, gradient cut): the cut dims the clear-sky gradient on camera and
# reflection rays so the clouds stay visible through the haze (round 6).
CLOUD_SKY = {
    0: ('quarry_04_puresky_2k.hdr', 0.6003, 0.08, 0.0),
    1: ('kloofendal_48d_partly_cloudy_puresky_2k.hdr', 0.5950, 0.08, 0.0),
    2: ('kloppenheim_06_puresky_4k.hdr', 0.6119, 0.08, 0.0),
    3: ('qwantani_night_puresky_2k.hdr', 0.7830, 0.010, 0.0),
    4: ('kloofendal_48d_partly_cloudy_puresky_2k.hdr', 0.5950, 0.03, 0.0),     # afternoon: thinner photo veil (round 7)
    5: ('kloppenheim_06_puresky_4k.hdr', 0.6119, 0.02, 0.0),                     # blue hour: the dusk sky, faint (round 9)
}
def apply_cloud_sky(ix):
    import bpy, os
    world = bpy.data.worlds['Nishita · project solar clock']
    nodes = world.node_tree.nodes
    if 'Cloud sky HDRI' not in nodes:
        return
    name, u_sun, strength, cut = CLOUD_SKY[ix]
    lib = world.library.filepath if world.library else bpy.data.filepath
    folder = os.path.join(os.path.dirname(bpy.path.abspath(lib)), 'hdri')
    img = bpy.data.images.load(os.path.join(folder, name), check_existing=True)
    if not world.library:
        img.filepath = '//hdri/' + name             # relative inside shared/world_environment.blend
    nodes['Cloud sky HDRI'].image = img
    if ix == 2:
        v = DUSK_DIRECTION
    elif ix == 5:
        v = BLUEHOUR_DIRECTION
    elif ix == 3:
        v = -(bpy.data.objects['Moon key'].matrix_world.to_3x3() @ Vector((0, 0, -1)))
    else:
        v = sunvector(phases[ix][1])
    hdri_az = -2 * pi * (u_sun - 0.5)          # Blender equirect: azimuth = -2pi(u - 0.5), measured
    nodes['Cloud sky rotation'].inputs['Rotation'].default_value[2] = hdri_az - atan2(v.y, v.x)
    nodes['Cloud sky level'].outputs[0].default_value = strength
    if 'Cloud sky gradient cut' in nodes:
        nodes['Cloud sky gradient cut'].outputs[0].default_value = cut
