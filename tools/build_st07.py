"""ST07 上海 round-2 lookdev.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07.py

* Lujiazui towers (ref A): procedurally drawn curtain wall in metre UVs - 4 m floors,
  1.5 m mullion bays, spandrel bands, ~10 % of panes lit warm for the dusk camera.
* Huangpu river: dark silt-grey water with a generated ripple normal map.
* Oriental Pearl: rose-pink spheres, pale columns.
* Plane trees switch to the plane_r2 prototypes (same as ST05).
All maps are generated here (no outside textures) and packed into ST07.blend.
"""
import math, sys
from pathlib import Path
import bpy
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

D = Path(__file__).resolve().parents[1]
rng = np.random.default_rng(707)


def facade_maps(size=512, tile_m=24.0, floor_m=4.0, bay_m=1.5):
    px_m = size / tile_m
    y, x = np.mgrid[0:size, 0:size] / px_m          # metres
    fy, fx = y % floor_m, x % bay_m
    floor_i, bay_i = (y // floor_m).astype(int), (x // bay_m).astype(int)
    spandrel = fy < 0.9                              # opaque band at each slab
    mullion = (fx < 0.09) | (fx > bay_m - 0.09)
    nf, nb = int(tile_m // floor_m) + 1, int(tile_m // bay_m) + 1
    pane_tone = rng.uniform(0.75, 1.15, (nf, nb))
    lit = rng.random((nf, nb)) < 0.10
    lit_warm = rng.uniform(0.6, 1.0, (nf, nb))
    tone = pane_tone[floor_i, bay_i]
    glass = np.stack([0.12 * tone, 0.18 * tone, 0.25 * tone], -1)
    col = glass.copy()
    col[spandrel] = (0.20, 0.22, 0.24)
    col[mullion] = (0.42, 0.44, 0.46)
    rough = np.where(spandrel | mullion, 0.45, 0.06)
    em = np.zeros_like(col)
    win = ~(spandrel | mullion)
    lm = win & lit[floor_i, bay_i]
    em[lm] = np.stack([1.0 * lit_warm[floor_i, bay_i], 0.72 * lit_warm[floor_i, bay_i], 0.42 * lit_warm[floor_i, bay_i]], -1)[lm]
    a = np.ones(col.shape[:2] + (1,))
    nrm = np.zeros_like(col); nrm[..., 2] = 1.0
    nrm[mullion, 0] = np.where(fx[mullion] < bay_m / 2, -0.35, 0.35)
    nrm[spandrel & (fy > 0.75), 1] = 0.35
    nrm = nrm / np.linalg.norm(nrm, axis=-1, keepdims=True) * 0.5 + 0.5
    orm = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1)
    pack = lambda name, arr, nc: P._new_packed(name, np.concatenate([arr, a], -1).astype(np.float32), nc)
    return (pack('SH07 facade color', col ** (1 / 1.0), False), pack('SH07 facade normal', nrm, True),
            pack('SH07 facade orm', orm, True), pack('SH07 facade emission', em, False))


def ripple_normal(size=512):
    y, x = np.mgrid[0:size, 0:size] / size * 2 * np.pi
    h = np.zeros((size, size))
    for _ in range(24):
        kx, ky = rng.integers(-9, 10, 2)
        if kx == 0 and ky == 0:
            continue
        amp = 1.0 / math.hypot(kx, ky) ** 1.3
        h += amp * np.sin(kx * x + ky * y * 0.35 + rng.uniform(0, 2 * np.pi))
    gy, gx = np.gradient(h)
    n = np.stack([-gx * 18, -gy * 18, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return P._new_packed('SH07 river ripple normal', np.concatenate([n * 0.5 + 0.5, np.ones((size, size, 1))], -1).astype(np.float32), True)


def facade_material():
    color, normal, orm, emission = facade_maps()
    m = P.pbr_material('SH07 · 陆家嘴玻璃幕墙', (color, normal, orm), tile_m=24.0, uv='Meter', normal_strength=1.0)
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = emission; tex.location = (-400, -650)
    vec = next(n for n in nt.nodes if n.type == 'MAPPING').outputs['Vector']
    nt.links.new(vec, tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 1.4
    bsdf.inputs['Specular IOR Level'].default_value = 0.7
    return m


def water_material():
    m = bpy.data.materials.get('SH07 · 黄浦江水') or bpy.data.materials.new('SH07 · 黄浦江水')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'Meter'
    mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / 18, 1 / 18, 1)
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = ripple_normal()
    nm = nt.nodes.new('ShaderNodeNormalMap'); nm.uv_map = 'Meter'; nm.inputs['Strength'].default_value = 0.6
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], t.inputs['Vector'])
    nt.links.new(t.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Base Color'].default_value = (0.045, 0.050, 0.045, 1)   # silty Huangpu
    b.inputs['Roughness'].default_value = 0.07
    nt.links.new(b.outputs['BSDF'], out.inputs['Surface'])
    return m


def pearl():
    o = bpy.data.objects['东方明珠 · 468 m']; me = o.data
    spread = {}
    for i in range(len(o.material_slots)):
        zs = [abs(p.normal.z) for p in me.polygons if p.material_index == i]
        spread[i] = float(np.std(zs)) if zs else 0.0
    sphere = max(spread, key=spread.get)
    rose = P.flat_material('SH07 · 明珠玫红球体', (0.62, 0.18, 0.30), rough=0.28, metal=0.6)
    pale = P.flat_material('SH07 · 明珠立柱', (0.72, 0.72, 0.70), rough=0.4, metal=0.2)
    for i, s in enumerate(o.material_slots):
        s.material = rose if i == sphere else pale
    print('ST07 pearl slot spreads', spread, 'sphere slot', sphere)


def relink_planes():
    names = [f'plane_r2__v{i}' for i in range(3)]
    with bpy.data.libraries.load(str(D / 'shared/lib_vegetation.blend'), link=True, relative=True) as (a, b):
        b.meshes = names
    meshes = {m.name: m for m in b.meshes}
    n = 0
    for o in bpy.data.objects:
        if o.get('species') == 'plane' and o.type == 'MESH' and not o.library:
            o.data = meshes[f"plane_r2__v{int(o.get('variant', 0)) % 3}"]; n += 1
    print('ST07 relinked plane trees', n)


fac = facade_material()
n = 0
for o in bpy.data.objects:
    if o.type == 'MESH' and not o.library:
        for s in o.material_slots:
            if s.material and s.material.name.startswith('PBR / office'):
                s.material = fac; n += 1
print('ST07 facade slots', n)
water = water_material()
bpy.data.objects['黄浦江 · 两岸水面'].material_slots[0].material = water
pearl()
relink_planes()
bpy.ops.wm.save_mainfile(compress=True)
