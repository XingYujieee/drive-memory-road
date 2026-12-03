"""Generate round-2 date palm (海枣) prototypes in shared/lib_vegetation.blend.

blender -b --factory-startup shared/lib_vegetation.blend -P tools/build_palms.py

Reference: References/ST06_吉萨/A.jpg - slender, slightly leaning trunks of 9-16 m,
crowns of long arching fronds, lower fronds drooping, a few dead hanging fronds.
Meshes are named palm_r2__v0..v2; the stage-1 palm__v* meshes stay for other users.
"""
import math, random, sys
from pathlib import Path
import bpy
from mathutils import Vector, Quaternion
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
from drive_veg import Builder, curve, frond

FROND_IMG = Path(__file__).resolve().parents[1].parent / '.work' / 'leaf_palm.png'


def materials():
    trunk = P.pbr_material('VEG · 海枣树干', P.texture_set('palm_tree_bark', 'VEG', 512, 512,
                           tint=(0.62, 0.52, 0.40), tint_mix=0.45, gamma=1.1), tile_m=1.3, normal_strength=1.6)
    img = bpy.data.images.get('VEG leaf_palm card')
    if img is None:
        img = bpy.data.images.load(str(FROND_IMG)); img.name = 'VEG leaf_palm card'
        img.alpha_mode = 'STRAIGHT'; img.pack()

    def leaf(name, hue, sat, val):
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
        hsv = nt.nodes.new('ShaderNodeHueSaturation')
        hsv.inputs['Hue'].default_value = hue; hsv.inputs['Saturation'].default_value = sat; hsv.inputs['Value'].default_value = val
        nt.links.new(t.outputs['Color'], hsv.inputs['Color']); nt.links.new(hsv.outputs['Color'], b.inputs['Base Color'])
        nt.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
        b.inputs['Roughness'].default_value = 0.55
        nt.links.new(b.outputs['BSDF'], out.inputs['Surface'])
        m.blend_method = 'CLIP'; m.use_backface_culling = False
        return m
    # Date palm fronds are grey-green; dead fronds straw brown.
    return trunk, leaf('VEG · 海枣羽叶', 0.48, 0.75, 1.0), leaf('VEG · 海枣枯叶', 0.38, 0.45, 1.25)


def build(seed):
    rng = random.Random(seed)
    B = Builder()
    H = rng.uniform(9.0, 15.5)
    lean = Vector((rng.uniform(-.12, .12), rng.uniform(-.12, .12), 1)).normalized()
    pts = curve(Vector((0, 0, -0.3)), lean, H + 0.3, 0.012, rng, 10)
    r0 = rng.uniform(0.22, 0.28)
    radii = [r0 * (1.35 if i == 0 else 1.0 - 0.12 * i / 10) for i in range(len(pts))]
    B.tube(pts, radii, 10, 0)
    top = pts[-1]
    axis = (pts[-1] - pts[-2]).normalized()
    # Boot of old frond bases under the crown.
    B.tube([top - axis * 1.1, top - axis * 0.4, top + axis * 0.3], [r0 * 1.05, r0 * 1.45, r0 * 0.9], 10, 0)
    n = rng.randint(22, 30)
    golden = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        az = i * golden + rng.uniform(-.2, .2)
        k = i / n                       # 0 = youngest (upright), 1 = oldest (drooping)
        elev = math.radians(72 - 95 * k + rng.uniform(-8, 8))
        L = rng.uniform(4.2, 5.6) * (0.8 + 0.3 * min(k * 2, 1))
        d = Vector((math.cos(elev) * math.cos(az), math.cos(elev) * math.sin(az), math.sin(elev)))
        base = top + axis * (0.2 - 0.6 * k)
        steps = 6
        fp = [base.copy()]; p = base.copy(); dd = d.copy()
        sag = 0.10 + 0.16 * k
        for s in range(steps):
            p = p + dd * (L / steps)
            dd = (dd + Vector((0, 0, -sag))).normalized()
            fp.append(p.copy())
        side = Vector((-math.sin(az), math.cos(az), 0))
        side = Quaternion(d, rng.uniform(-.25, .25)) @ side
        widths = [0.35 + 1.2 * math.sin(math.pi * min(1, (j / steps) * 0.9 + 0.08)) for j in range(steps + 1)]
        frond(B, fp, widths, side, 0.18, 1)
    for i in range(rng.randint(2, 5)):   # dead fronds hanging against the trunk
        az = rng.uniform(0, 2 * math.pi)
        d = Vector((0.35 * math.cos(az), 0.35 * math.sin(az), -1)).normalized()
        base = top - axis * 0.5
        fp = [base + d * (3.2 * j / 4) + Vector((math.cos(az), math.sin(az), 0)) * 0.25 for j in range(5)]
        frond(B, fp, [0.3, 0.7, 0.8, 0.6, 0.3], Vector((-math.sin(az), math.cos(az), 0)), 0.3, 2)
    return B.bm


def main():
    trunk, leaf, dead = materials()
    for v, seed in enumerate((311, 977, 1559)):
        name = f'palm_r2__v{v}'
        me = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
        me.materials.clear()
        for m in (trunk, leaf, dead):
            me.materials.append(m)
        bm = build(seed); bm.to_mesh(me); bm.free()
        me.use_fake_user = True
        print('PALM_R2', name, sum(len(p.vertices) - 2 for p in me.polygons), round(max(x.co.z for x in me.vertices), 1))
    bpy.ops.wm.save_mainfile(compress=True)


main()
