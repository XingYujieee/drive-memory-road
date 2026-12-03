"""Generate the round-2 London plane (悬铃木) prototypes in shared/lib_vegetation.blend.

blender -b --factory-startup shared/lib_vegetation.blend -P tools/build_plane_trees.py

Reference: References/ST05_南京/C.jpg (clear bole, V-forked limbs sweeping up and
out, crown closing over the road) and A.jpg for local avenue scale. Heights land in
the 15-20 m band of scale_reference.md; each variant stays under the 30k near cap.
Meshes are named plane_r2__v0..v2 so the stage-1 plane__v* meshes remain for
stations that have not been migrated.
Round 3: Blue Gum bark scan for the flaking camouflage, smaller and more numerous leaf
cards, per-card brightness/hue variation and leaf translucency.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector, Matrix, Quaternion
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
from drive_veg import Builder, curve

LEAF_IMG = Path(__file__).resolve().parents[1].parent / '.work' / 'leaf_plane_Image_Texture.png'


def materials():
    # Round 3: the London plane's flaking camouflage bark (cream, olive, grey patches) is closer
    # to the Blue Gum scan than to the dark rough Bark Platanus base-of-trunk scan; tint toward
    # the pale olive-grey of the Nanjing avenue trunks.
    bark = P.pbr_material('VEG · 悬铃木斑驳树皮', P.texture_set('bark_bluegum', 'VEG', 1024, 512, rough_scale=0.95,
                          gamma=0.8, tint=(0.86, 0.84, 0.70), tint_mix=0.35),
                          tile_m=1.82, normal_strength=1.2)
    leaf_src = bpy.data.images.get('VEG leaf_plane card')
    if leaf_src is None:
        leaf_src = bpy.data.images.load(str(LEAF_IMG)); leaf_src.name = 'VEG leaf_plane card'
        leaf_src.alpha_mode = 'STRAIGHT'; leaf_src.pack()
    m = bpy.data.materials.get('VEG · 悬铃木叶团') or bpy.data.materials.new('VEG · 悬铃木叶团')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); N = nt.nodes.new; L = nt.links.new
    out = N('ShaderNodeOutputMaterial'); b = N('ShaderNodeBsdfPrincipled')
    t = N('ShaderNodeTexImage'); t.image = leaf_src
    hsv = N('ShaderNodeHueSaturation')
    hsv.inputs['Hue'].default_value = 0.47; hsv.inputs['Saturation'].default_value = 0.9
    # Each card (mesh island) gets its own brightness and a slight hue shift, so the crown
    # breaks into lit and shaded clumps instead of one flat mass.
    geo = N('ShaderNodeNewGeometry'); val = N('ShaderNodeMapRange')
    val.inputs['To Min'].default_value = 0.85; val.inputs['To Max'].default_value = 1.45
    L(geo.outputs['Random Per Island'], val.inputs['Value']); L(val.outputs['Result'], hsv.inputs['Value'])
    hue = N('ShaderNodeMapRange'); hue.inputs['To Min'].default_value = 0.45; hue.inputs['To Max'].default_value = 0.50
    L(geo.outputs['Random Per Island'], hue.inputs['Value']); L(hue.outputs['Result'], hsv.inputs['Hue'])
    L(t.outputs['Color'], hsv.inputs['Color']); L(hsv.outputs['Color'], b.inputs['Base Color'])
    L(t.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Roughness'].default_value = 0.6
    # Thin leaves glow when the low sun is behind them.
    tr = N('ShaderNodeBsdfTranslucent'); tc = N('ShaderNodeMix'); tc.data_type = 'RGBA'; tc.blend_type = 'MULTIPLY'
    tc.inputs['Factor'].default_value = 1; tc.inputs['B'].default_value = (1.0, 1.15, 0.55, 1)
    L(hsv.outputs['Color'], tc.inputs['A']); L(tc.outputs['Result'], tr.inputs['Color'])
    mix = N('ShaderNodeMixShader'); mix.inputs['Fac'].default_value = 0.35
    L(b.outputs['BSDF'], mix.inputs[1]); L(tr.outputs['BSDF'], mix.inputs[2])
    tp = N('ShaderNodeBsdfTransparent'); cut = N('ShaderNodeMixShader')
    L(t.outputs['Alpha'], cut.inputs['Fac']); L(tp.outputs['BSDF'], cut.inputs[1]); L(mix.outputs['Shader'], cut.inputs[2])
    L(cut.outputs['Shader'], out.inputs['Surface'])
    m.blend_method = 'CLIP'; m.use_backface_culling = False
    return bark, m


def build_tree(seed):
    rng = random.Random(seed)
    B = Builder()
    bole_h = rng.uniform(3.8, 5.0)
    r0 = rng.uniform(0.25, 0.31)
    lean = Vector((rng.uniform(-.06, .06), rng.uniform(-.06, .06), 1)).normalized()
    trunk = curve(Vector((0, 0, -0.4)), lean, bole_h + 0.4, 0.0, rng, 7)
    radii = [r0 * (1.35 if i == 0 else 1.12 if i == 1 else 1.0 - 0.18 * i / 7) for i in range(len(trunk))]
    B.tube(trunk, radii, 12, 0)
    top = trunk[-1]
    n_primary = rng.choice([2, 2, 3])
    az0 = rng.uniform(0, 2 * math.pi)
    tips = []
    for i in range(n_primary):
        az = az0 + 2 * math.pi * i / n_primary + rng.uniform(-.35, .35)
        tilt = math.radians(rng.uniform(30, 46))
        d = Vector((math.sin(tilt) * math.cos(az), math.sin(tilt) * math.sin(az), math.cos(tilt)))
        L = rng.uniform(8.0, 10.0)
        pts = curve(top - lean * 0.6, d, L, -0.01, rng, 6)
        rr = [r0 * 0.78 * (1 - 0.6 * k / 6) for k in range(len(pts))]
        B.tube(pts, rr, 9, 0)
        for j, frac in enumerate((0.45, 0.7, 1.0)):
            k = min(int(frac * 6), 6)
            base = pts[k]; pd = (pts[min(k, 5) + 1] - pts[min(k, 5)]).normalized()
            for s in range(2):
                az2 = az + (1 if s else -1) * rng.uniform(.5, 1.1)
                tilt2 = math.radians(rng.uniform(35, 62))
                d2 = Vector((math.sin(tilt2) * math.cos(az2), math.sin(tilt2) * math.sin(az2), math.cos(tilt2)))
                d2 = (d2 + pd * 0.6).normalized()
                L2 = rng.uniform(3.2, 5.2) * (1.15 - frac * 0.4)
                p2 = curve(base, d2, L2, -0.03, rng, 4)
                B.tube(p2, [rr[k] * 0.55 * (1 - 0.65 * q / 4) for q in range(len(p2))], 6, 0)
                tips.append((p2[-1], (p2[-1] - p2[-2]).normalized()))
                tips.append((p2[2], (p2[3] - p2[2]).normalized()))
                # tertiary twigs
                for t in range(2):
                    d3 = (p2[-1] - p2[-2]).normalized() + Vector((rng.uniform(-.7, .7), rng.uniform(-.7, .7), rng.uniform(-.1, .5)))
                    p3 = curve(p2[-1], d3, rng.uniform(1.5, 2.6), -0.05, rng, 2)
                    B.tube(p3, [rr[k] * 0.2, rr[k] * 0.12, rr[k] * 0.06], 4, 0)
                    tips.append((p3[-1], (p3[-1] - p3[-2]).normalized()))
        tips.append((pts[-1], d))
        for k in (3, 4, 5):
            tips.append((pts[k], (pts[k + 1] - pts[k]).normalized()))
    # Leaf cards: clusters around every tip, biased outward and upward.
    centre = Vector((0, 0, bole_h + 4.5))
    for p, d in tips:
        for c in range(rng.randint(10, 14)):
            out = (p - centre); out.z *= 0.4
            dirv = (d * 0.5 + out.normalized() * 0.6 + Vector((rng.uniform(-.6, .6), rng.uniform(-.6, .6), rng.uniform(-.9, .6)))).normalized()
            size = rng.uniform(2.0, 3.0)
            B.card(p + Vector((rng.uniform(-.5, .5), rng.uniform(-.5, .5), rng.uniform(-.6, .3))) - dirv * size * 0.25,
                   dirv, size, rng.uniform(0, math.pi), 1)
    return B.bm


def main():
    bark, leaf = materials()
    made = []
    for v, seed in enumerate((1701, 2903, 4127)):
        name = f'plane_r2__v{v}'
        me = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
        # Slots first: clearing materials afterwards would reset every face to slot 0.
        me.materials.clear(); me.materials.append(bark); me.materials.append(leaf)
        bm = build_tree(seed)
        bm.to_mesh(me); bm.free()
        me.use_fake_user = True
        made.append((name, len(me.polygons), sum(len(p.vertices) - 2 for p in me.polygons),
                     [round(x, 1) for x in (max(v.co.z for v in me.vertices),)]))
    for m in made:
        print('PLANE_R2', m)
    bpy.ops.wm.save_mainfile(compress=True)


main()
