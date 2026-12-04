"""Export what the browser drive page needs to light the world like Blender, per sun-clock phase.

blender -b --factory-startup --disable-autoexec world.blend -P tools/export_drive_env.py

Writes runtime/drive/env/:
  phases.json         the values shared/solar_clock.py sets for each phase, read back from the
                      scene after set_phase(ix): key light, moon, sky energy, ambient, fog, grade,
                      cloud-layer inputs, emission and lamp multipliers
  nishita_K.png       raw 'Physical sky' colour (before 'Sky energy'), equirect 256 x 128, RGBE.
                      The cloud layer takes its colour from it; sky lighting = it * sky energy + ambient
  camera_K.png        what a camera ray sees with the procedural cloud layer switched off
                      (Nishita * energy + ambient + the photo-HDRI layer), equirect 1024 x 512, RGBE.
                      The browser draws the cloud layer on top with the same maths
                      (tools/build_cloud_layer.py), so the clouds stay sharp at any zoom.
Equirect convention (checked against the dusk sun): u = 0.5 + atan2(-y, x) / 2pi, v = 0.5 + asin(z) / pi,
Blender axes, v up (row 0 of the PNG is the top).
RGBE: rgb = mantissa / 256 * 2^(e - 128) (Radiance), stored in an 8-bit RGBA PNG.
"""
import json, math
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

D = Path(bpy.path.abspath('//'))
OUT = D / 'runtime/drive/env'; OUT.mkdir(parents=True, exist_ok=True)
src = (D / 'shared/solar_clock.py').read_text()
main = bpy.context.scene
world = main.world
# the world is made local below; solar_clock finds its HDRIs next to the library it came from
look = 'lib = world.library.filepath if world.library else bpy.data.filepath'
assert look in src
ns = {'LIBPATH': world.library.filepath if world.library else bpy.data.filepath}
# ...and must not re-point the HDRI relative to world.blend (it would render as a missing image)
keep = "    if not world.library:\n        img.filepath = '//hdri/' + name"
assert keep in src
exec(src.replace(look, 'lib = LIBPATH').replace(keep, '    pass'), ns)
world = world.make_local() if world.library else world
main.world = world
nt = world.node_tree; N = nt.nodes

# --- a world-only scene with an equirect camera at the origin --------------------------------
sc = bpy.data.scenes.new('sky bake'); sc.world = world
cam = bpy.data.cameras.new('pano'); cam.type = 'PANO'
cam.panorama_type = 'EQUIRECTANGULAR'
ob = bpy.data.objects.new('pano', cam); sc.collection.objects.link(ob); sc.camera = ob
ob.rotation_euler = (math.pi / 2, 0, -math.pi / 2)        # look along +x, z up
ob.location = (0, 0, 40)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 8; sc.cycles.use_denoising = False
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '32'
sc.view_settings.view_transform = 'Standard'
p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices()
for d in p.devices: d.use = True
sc.cycles.device = 'GPU'


def render(w, h, name):
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    f = OUT / (name + '.exr'); sc.render.filepath = str(f)
    bpy.ops.render.render(write_still=True, scene=sc.name)
    im = bpy.data.images.load(str(f)); a = np.array(im.pixels[:], np.float32).reshape(h, w, 4)[..., :3]
    bpy.data.images.remove(im); f.unlink()
    return a                                                    # row 0 = bottom


def save_rgbe(a, name):
    h, w, _ = a.shape
    m = np.maximum(a.max(-1), 1e-32)
    e = np.floor(np.log2(m)) + 1
    scale = 256.0 / np.exp2(e)
    rgbe = np.zeros((h, w, 4), np.float32)
    rgbe[..., :3] = np.clip(np.floor(a * scale[..., None]), 0, 255)
    rgbe[..., 3] = np.clip(e + 128, 0, 255)
    rgbe[m < 1e-30] = 0
    im = bpy.data.images.new(name, w, h, alpha=True, float_buffer=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set((rgbe / 255.0).ravel())
    im.filepath_raw = str(OUT / (name + '.png')); im.file_format = 'PNG'; im.save()
    bpy.data.images.remove(im)


out_node = N['World Output']
surface = out_node.inputs['Surface'].links[0].from_socket
raw = N.new('ShaderNodeBackground'); raw.inputs['Strength'].default_value = 1.0
nt.links.new(N['Physical sky'].outputs['Color'], raw.inputs['Color'])
key, moon = bpy.data.objects['Solar key'], bpy.data.objects['Moon key']
fwd = lambda o: -(o.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()     # toward the light
atm = bpy.data.materials['Atmosphere · height falloff'].node_tree.nodes
lists = {}
for line in src.splitlines():
    for tag in ('Recessed window', '/ office /', 'dusk_emission', 'Pearl ring', 'Headlamp enamel'):
        if tag in line and 'Emission Strength' in line:
            lists[tag] = line
phases = []
for ix, (nm, hour) in enumerate(ns['phases']):
    ns['set_phase'](ix)
    N['Beijing dusk override'].outputs[0].default_value = 0.0
    sun_on = N['Physical sky'].sun_disc
    # raw Nishita, without the sun disc (the page draws the disc itself)
    N['Physical sky'].sun_disc = False
    nt.links.new(raw.outputs['Background'], out_node.inputs['Surface'])
    save_rgbe(render(256, 128, f'nishita_{ix}'), f'nishita_{ix}')
    nt.links.new(surface, out_node.inputs['Surface'])
    N['Cloud layer on'].outputs[0].default_value = 0.0
    save_rgbe(render(1024, 512, f'camera_{ix}'), f'camera_{ix}')
    N['Cloud layer on'].outputs[0].default_value = 1.0
    N['Physical sky'].sun_disc = sun_on
    v = main.view_settings
    ns['set_phase'](ix)
    k = key.data; mo = moon.data
    amb = N['Ambient night'].inputs
    cl = lambda n: list(N['Cloud layer ' + n].outputs[0].default_value)[:3]
    phases.append({
        'name': nm, 'hour': hour,
        'sun': {'dir': list(fwd(key)), 'colour': list(k.color), 'energy': k.energy, 'angle_deg': math.degrees(k.angle),
                'disc': bool(N['Physical sky'].sun_disc), 'disc_deg': math.degrees(N['Physical sky'].sun_size)},
        'moon': {'dir': list(fwd(moon)), 'colour': list(mo.color), 'energy': mo.energy},
        'sky_energy': N['Sky energy'].inputs[1].default_value,
        'ambient': {'colour': list(amb['Color'].default_value)[:3], 'strength': amb[1].default_value},
        'fog': {'extinction': atm['Sea level extinction'].inputs[1].default_value,
                'scale_height_m': -1 / atm['Math'].inputs[1].default_value,
                'albedo': list(atm['Volume Scatter'].inputs['Color'].default_value)[:3],
                'anisotropy': atm['Volume Scatter'].inputs['Anisotropy'].default_value},
        'grade': {'look': v.look, 'exposure': v.exposure},
        'cloud': {'sun_dir': [N['Cloud layer sun dir'].inputs[a].default_value for a in 'XYZ'],
                  'sun_colour': cl('sun colour'), 'strength': N['Cloud layer shader'].inputs['Strength'].default_value,
                  'floor': cl('floor')},
        'hdri_level': N['Cloud sky level'].outputs[0].default_value,
    })
    print('PHASE', ix, nm, 'sun', [round(x, 3) for x in phases[-1]['sun']['dir']], 'exposure', v.exposure)

# emission and lamp multipliers per phase, parsed from the lists in solar_clock (the multiplier for
# 'dusk_emission' materials is relative to their dusk strength; the others are absolute strengths)
def arr(line):
    import re
    s = re.findall(r'\[([-\d., ]+)\]\[ix\]', line)[-1]          # the per-phase list indexed by [ix]
    return [float(x) for x in s.split(',')]
emission = {k: arr(v) for k, v in lists.items()}
lamps = arr([l for l in src.splitlines() if "o.get('watts'" in l][0])
sealed = eval(src.split('SEALED_GRADE = ', 1)[1].split('\n', 1)[0])
grade = eval(src.split('GRADE = ', 1)[1].split('\n', 1)[0])
fog_box = [o for o in bpy.data.objects if any(s.material and s.material.name == 'Atmosphere · height falloff' for s in o.material_slots)][0]
bb = np.array([list(fog_box.matrix_world @ Vector(q)) for q in fog_box.bound_box]); bmin, bmax = bb.min(0), bb.max(0)
json.dump({
    'note': 'Generated by tools/export_drive_env.py from shared/solar_clock.py. Blender axes (x east, y north, z up).',
    'phases': phases,
    'emission_by_phase': emission, 'lamp_watts_by_phase': lamps,
    'grade': {'global': {'look': grade[0], 'exposure_offset': grade[1]},
              'sealed': {k: {'look': v[0], 'exposure_offset': v[1]} for k, v in sealed.items()}},
    'fog_box': {'min': bmin.tolist(), 'max': bmax.tolist()},
    'beijing_override': {'centre': [750.0, 573.0, 42.25], 'from_m': 100.0, 'to_m': 310.0, 'fog_reduction': 0.85,
                         'sky_tint': [0.46, 0.63, 0.88], 'sky_strength': 0.075, 'add': [0.3, 0.43, 0.59], 'add_strength': 0.44,
                         'phases': [2]},
    'cloud_layer': {'projection': 'dir.xy / (dir.z + 0.15) * altitude (round 7)',
                    'cumulus': {'altitude_km': 1.5, 'scale': 0.6, 'detail': 5, 'roughness': 0.55, 'cover': [0.50, 0.60],
                                'shadow_offset_km': 0.35, 'shadow_cover': [0.46, 0.62], 'shadow_light': [1.5, 0.4], 'thickness_shade': 0.35},
                    'sky_fill': 0.45,
                    'cirrus': {'altitude_km': 8.0, 'stretch': [120, 0.55, 1.5], 'scale': 0.35, 'detail': 3, 'roughness': 0.6,
                               'cover': [0.55, 0.75], 'opacity': 0.3},
                    'horizon_fade_z': [0.02, 0.12], 'grey_mix': 0.65, 'glow': [8, 0.8], 'backlit': [3, -0.6]},
    'equirect': 'u = 0.5 + atan2(-y, x) / 2pi, v = 0.5 + asin(z) / pi (Blender axes), row 0 = top; RGBE in RGBA8 PNG',
}, open(OUT / 'phases.json', 'w'), indent=1)
# convention check: the dusk sun disc must land where the documented mapping puts it
ns['set_phase'](2); N['Beijing dusk override'].outputs[0].default_value = 0.0; N['Cloud layer on'].outputs[0].default_value = 0.0
a = render(512, 256, 'check')                                   # row 0 = bottom
y, x = np.unravel_index(np.argmax(a.sum(-1)), a.shape[:2])
d = ns['DUSK_DIRECTION']
u_exp = 0.5 + math.atan2(-d.y, d.x) / (2 * math.pi); v_exp = 0.5 + math.asin(d.z) / math.pi
print('CHECK sun pixel u %.3f v %.3f, documented mapping u %.3f v %.3f' % ((x + 0.5) / 512, (y + 0.5) / 256, u_exp, v_exp))
print('ENV written to', OUT)
