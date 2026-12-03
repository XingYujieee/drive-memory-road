"""Generate the round-2 London plane (悬铃木) prototypes in shared/lib_vegetation.blend.

blender -b --factory-startup shared/lib_vegetation.blend -P tools/build_plane_trees.py

Reference: References/ST05_南京/C.jpg (clear bole, V-forked limbs sweeping up and
out, crown closing over the road) and A.jpg for local avenue scale. Heights land in
the 15-20 m band of scale_reference.md; each variant stays under the 30k near cap.
Meshes are named plane_r2__v0..v2 so the stage-1 plane__v* meshes remain for
stations that have not been migrated.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector, Matrix, Quaternion
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

LEAF_IMG = Path(__file__).resolve().parents[1].parent / '.work' / 'leaf_plane_Image_Texture.png'


def materials():
    # Plane bark reads cream/olive/grey in ref C: lighten and cool the scan.
    bark = P.pbr_material('VEG · 悬铃木斑驳树皮', P.texture_set('bark_platanus', 'VEG', 1024, 512, rough_scale=1.05,
                          gamma=0.72, tint=(0.95, 0.93, 0.82), tint_mix=0.25),
                          tile_m=1.5, normal_strength=1.4)
    leaf_src = bpy.data.images.get('VEG leaf_plane card')
    if leaf_src is None:
        leaf_src = bpy.data.images.load(str(LEAF_IMG)); leaf_src.name = 'VEG leaf_plane card'
        leaf_src.alpha_mode = 'STRAIGHT'; leaf_src.pack()
    m = bpy.data.materials.get('VEG · 悬铃木叶团') or bpy.data.materials.new('VEG · 悬铃木叶团')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = leaf_src
    hsv = nt.nodes.new('ShaderNodeHueSaturation')
    hsv.inputs['Hue'].default_value = 0.47; hsv.inputs['Saturation'].default_value = 0.9; hsv.inputs['Value'].default_value = 1.12
    nt.links.new(t.outputs['Color'], hsv.inputs['Color']); nt.links.new(hsv.outputs['Color'], b.inputs['Base Color'])
    nt.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Roughness'].default_value = 0.62
    # Thin-leaf translucency for the backlit dusk camera.
    b.inputs['Subsurface Weight'].default_value = 0.0
    if 'Transmission Weight' in b.inputs:
        b.inputs['Transmission Weight'].default_value = 0.0
    nt.links.new(b.outputs['BSDF'], out.inputs['Surface'])
    m.blend_method = 'CLIP'; m.use_backface_culling = False
    return bark, m


class Builder:
    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def tube(self, pts, radii, sides, mat):
        rings = []
        vlen = 0.0
        prev_side = None
        for i, (p, r) in enumerate(zip(pts, radii)):
            if i:
                vlen += (p - pts[i - 1]).length
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            side = prev_side if prev_side is not None else d.orthogonal().normalized()
            side = (side - d * side.dot(d)).normalized()
            prev_side = side
            up = d.cross(side)
            ring = []
            for k in range(sides):
                a = 2 * math.pi * k / sides
                ring.append(self.bm.verts.new(p + (side * math.cos(a) + up * math.sin(a)) * r))
            rings.append((ring, vlen, r))
        for (ra, va, rr0), (rb, vb, rr1) in zip(rings, rings[1:]):
            circ = 2 * math.pi * max(rr0, rr1)
            for k in range(sides):
                k2 = (k + 1) % sides
                f = self.bm.faces.new((ra[k], ra[k2], rb[k2], rb[k]))
                f.material_index = mat; f.smooth = True
                u0, u1 = circ * k / sides, circ * (k + 1) / sides
                for loop, uv in zip(f.loops, [(u0, va), (u1, va), (u1, vb), (u0, vb)]):
                    loop[self.uv].uv = uv
        tip = self.bm.verts.new(pts[-1] + (pts[-1] - pts[-2]).normalized() * radii[-1] * 0.8)
        ring = rings[-1][0]
        for k in range(sides):
            f = self.bm.faces.new((ring[k], ring[(k + 1) % sides], tip)); f.material_index = mat; f.smooth = True

    def card(self, base, direction, size, roll, mat):
        d = direction.normalized()
        side = d.orthogonal().normalized()
        side = Quaternion(d, roll) @ side
        corners = [base - side * size / 2, base + side * size / 2,
                   base + side * size / 2 + d * size, base - side * size / 2 + d * size]
        vs = [self.bm.verts.new(c) for c in corners]
        f = self.bm.faces.new(vs); f.material_index = mat; f.smooth = False
        for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop[self.uv].uv = uv


def curve(start, direction, length, droop, rng, steps):
    pts = [start.copy()]
    d = direction.normalized()
    p = start.copy()
    for i in range(steps):
        p = p + d * (length / steps)
        bend = Vector((rng.uniform(-.08, .08), rng.uniform(-.08, .08), droop))
        d = (d + bend).normalized()
        pts.append(p.copy())
    return pts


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
        for c in range(rng.randint(7, 10)):
            out = (p - centre); out.z *= 0.4
            dirv = (d * 0.5 + out.normalized() * 0.6 + Vector((rng.uniform(-.6, .6), rng.uniform(-.6, .6), rng.uniform(-.9, .6)))).normalized()
            size = rng.uniform(3.0, 4.2)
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
