"""ST02 月牙泉 round 4: 鸣月阁 at real size, and a lake that reads in three.js.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_r4.py
Run after tools/build_st02_crescent.py and tools/build_st02_oasis.py.

* 泉畔木楼 (the 鸣月阁 stand-in) was 8.3 m; the real pavilion is about 20 m. Scaled x2.4 in
  place on its pad, lantern included.
* Lake colour by depth: a texture over the lake's metre UVs goes from pale turquoise over
  sand in the first metres from the shore to deep jade in the middle, so the shoreline has
  a colour transition instead of a hard edge. The Blender material stays a glossy water
  surface (roughness 0.05) over that colour.
* Sky reflection for the web: three.js has no environment in the test viewer, so a calm lake
  renders as its base colour. A second texture holds the dusk sky the lake reflects at the
  grazing angles a road-level viewer sees (Fresnel ~0.3-0.6): pale peach toward the sun
  side, blue-grey elsewhere, fading out over the shallows. It is stored on the material as
  'gltf_emissive_image' / 'gltf_emissive_strength' and wired in only during glTF export by
  tools/export_station.py, so Blender renders keep the physical reflection. The production
  drive page should replace it with its own sky as scene.environment.
"""
import math, sys
from pathlib import Path
import bpy
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
import build_st02_crescent as C

S = 512
PAV_SCALE = 20.0 / 8.35


def pavilion():
    moved = []
    objs = sorted(bpy.data.objects, key=lambda o: not o.name.startswith('泉畔木楼'))   # pavilion before its lantern
    for o in objs:
        if o.library or not (o.name.startswith('泉畔木楼') or o.name.startswith('Pavilion lantern')): continue
        if 'round4_scale' not in o:
            o['round4_scale'] = list(o.scale); o['round4_z'] = o.location.z
        # a slender tower: full height, original 14.5 m footprint kept (real 鸣月阁 is slender)
        o.scale = [o['round4_scale'][0] * 1.0, o['round4_scale'][1] * 1.0, o['round4_scale'][2] * PAV_SCALE]
        if o.type == 'LIGHT':
            pav = bpy.data.objects['泉畔木楼 · 两层攒檐']
            o.location.z = pav.location.z + (o['round4_z'] - pav['round4_z']) * PAV_SCALE
        moved.append(o.name)
    pav = bpy.data.objects['泉畔木楼 · 两层攒檐']; bpy.context.view_layer.update()
    print('ST02 pavilion now %.1f m tall' % pav.dimensions.z, moved)


def lake_maps():
    xs = np.linspace(C.LAKE_CX - 112, C.LAKE_CX + 112, S); ys = np.linspace(C.CC[1] + C.RC - 40, C.CC[1] + C.RC + 40, S)
    X, Y = np.meshgrid(xs, ys)
    d = np.clip(-C.lake_sdf(X, Y), 0, None)                      # metres inside the shore
    k = np.clip(d / 9.0, 0, 1) ** 0.7
    shallow = np.array([0.30, 0.46, 0.40]); deep = np.array([0.012, 0.075, 0.062]); sand = np.array([0.42, 0.36, 0.26])
    col = deep * k[..., None] + shallow * (1 - k[..., None])
    col = np.where((d < 1.2)[..., None], sand * (1 - d[..., None] / 1.2) + col * (d[..., None] / 1.2), col)
    # sky the lake shows at grazing angles: warm toward the sun (north here), cool elsewhere
    t = (Y - Y.min()) / (Y.max() - Y.min())
    sky = np.array([0.55, 0.62, 0.70]) * (1 - t[..., None]) + np.array([0.86, 0.72, 0.58]) * t[..., None]
    sky = sky * np.clip((d - 1.0) / 6.0, 0, 1)[..., None]
    one = np.ones((S, S, 1))
    c = P._new_packed('YQ02 lake colour', np.concatenate([col, one], -1).astype(np.float32), False, bpy.data.images.get('YQ02 lake colour'))
    e = P._new_packed('YQ02 lake sky', np.concatenate([sky, one], -1).astype(np.float32), False, bpy.data.images.get('YQ02 lake sky'))
    return c, e, (xs[0], ys[0], xs[-1] - xs[0], ys[-1] - ys[0])


def lake():
    col, sky, (x0, y0, w, h) = lake_maps()
    m = bpy.data.materials['ST02 · 月牙泉水体']; nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in [n for n in N if n.name.startswith('Lake ')]: N.remove(n)
    b = N['Principled BSDF']
    uv = N.new('ShaderNodeUVMap'); uv.name = 'Lake uv'; uv.uv_map = 'Meter'
    mp = N.new('ShaderNodeMapping'); mp.name = 'Lake map'
    mp.inputs['Location'].default_value = (-x0 / w, -y0 / h, 0); mp.inputs['Scale'].default_value = (1 / w, 1 / h, 1)
    mp.vector_type = 'POINT'
    t = N.new('ShaderNodeTexImage'); t.name = 'Lake colour'; t.image = col; t.extension = 'EXTEND'
    L.new(uv.outputs['UV'], mp.inputs['Vector']); L.new(mp.outputs['Vector'], t.inputs['Vector'])
    L.new(t.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.05
    sky.use_fake_user = True                    # no node uses it in Blender; keep it in the file
    m['gltf_emissive_image'] = sky.name
    m['gltf_emissive_strength'] = 1.0
    print('ST02 lake: depth colour + runtime sky texture', sky.name)


pavilion()
lake()
bpy.ops.wm.save_mainfile(compress=True)
