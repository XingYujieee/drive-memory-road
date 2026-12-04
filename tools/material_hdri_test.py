"""Render hero materials under three CC0 sky HDRIs (dusk, overcast, noon) for lookdev.

blender -b --factory-startup <station.blend> -P tools/material_hdri_test.py -- OUT.png "mat A|mat B|..."

For each material: a sphere (curved reflections) and a 6 m panel tilted 10 degrees (how a
facade or slope reads), on a grey ground, lit only by the HDRI. Rows = materials,
columns = dusk / overcast / noon. Nothing is saved to the .blend.
"""
import math, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector

D = Path(__file__).resolve().parents[1]
out, names = sys.argv[sys.argv.index('--') + 1:][:2]
names = names.split('|')
HDRIS = ['kloppenheim_06_puresky_4k.hdr', 'kloofendal_overcast_puresky_2k.hdr', 'kloofendal_48d_partly_cloudy_puresky_2k.hdr']
sc = bpy.data.scenes.new('hdri test'); bpy.context.window.scene = sc if bpy.context.window else None
w = bpy.data.worlds.new('hdri test'); w.use_nodes = True; sc.world = w
nt = w.node_tree; env = nt.nodes.new('ShaderNodeTexEnvironment'); bg = nt.nodes['Background']
nt.links.new(env.outputs['Color'], bg.inputs['Color'])
sc.render.engine = 'CYCLES'; sc.cycles.samples = 48; sc.cycles.use_denoising = True
sc.render.resolution_x = 420; sc.render.resolution_y = 300; sc.view_settings.view_transform = 'AgX'
try:
    p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices()
    for d in p.devices: d.use = True
    sc.cycles.device = 'GPU'
except Exception:
    pass
coll = sc.collection
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0)); gnd = bpy.context.active_object
gm = bpy.data.materials.new('grey'); gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.18, .18, .18, 1)
gnd.data.materials.append(gm)
for o in list(bpy.context.scene.collection.objects):
    if o != gnd: pass
if gnd.name not in coll.objects: coll.objects.link(gnd)
bpy.ops.mesh.primitive_uv_sphere_add(radius=1.6, location=(-2.2, 0, 1.6), segments=64, ring_count=32); sph = bpy.context.active_object
bpy.ops.object.shade_smooth()
bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=3.0)
me = bpy.data.meshes.new('panel'); bm.to_mesh(me); bm.free()
pan = bpy.data.objects.new('panel', me); coll.objects.link(pan)
pan.location = (2.2, 0.3, 3.0); pan.rotation_euler = (math.radians(90 - 10), 0, math.radians(-15))
for o in (sph, pan, gnd):
    if o.name not in coll.objects: coll.objects.link(o)
# metre UVs on both so tiled maps show at real scale
for o in (sph, pan):
    uvl = o.data.uv_layers.new(name='Meter') if 'Meter' not in o.data.uv_layers else o.data.uv_layers['Meter']
    for l in o.data.loops:
        c = o.data.vertices[l.vertex_index].co
        uvl.data[l.index].uv = (c.x * 1.0 + c.y * 0.6, c.z if o is sph else c.y)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); coll.objects.link(cam)
cam.location = (0, -11, 3.2); cam.rotation_euler = (math.radians(84), 0, 0); cam.data.lens = 40; sc.camera = cam
tiles = []
tmp = Path(out).with_suffix('')
for r, name in enumerate(names):
    m = bpy.data.materials.get(name)
    if m is None:
        print('MISSING', name); continue
    for o in (sph, pan):
        o.data.materials.clear(); o.data.materials.append(m)
    for c, h in enumerate(HDRIS):
        env.image = bpy.data.images.load(str(D / 'shared/hdri' / h), check_existing=True)
        bg.inputs['Strength'].default_value = 1.0
        f = f'{tmp}_{r}_{c}.png'; sc.render.filepath = f
        bpy.ops.render.render(write_still=True, scene=sc.name); tiles.append(f)
import numpy as np
imgs = [np.array(bpy.data.images.load(f).pixels[:], np.float32).reshape(300, 420, 4) for f in tiles]
rows = len(imgs) // 3
grid = np.zeros((rows * 300, 3 * 420, 4), np.float32)
for k, im in enumerate(imgs):
    r, c = divmod(k, 3); grid[(rows - 1 - r) * 300:(rows - r) * 300, c * 420:(c + 1) * 420] = im
o = bpy.data.images.new('grid', 3 * 420, rows * 300); o.pixels = grid.ravel(); o.filepath_raw = out; o.file_format = 'JPEG'; o.save()
for f in tiles: Path(f).unlink()
print('HDRI TEST', out, rows, 'materials')
