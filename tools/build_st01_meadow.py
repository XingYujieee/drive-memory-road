"""ST01 牧场: branching wheel-rut trails and a dense short-grass carpet (stage 5 items).

blender -b --factory-startup stations/ST01_牧场/ST01.blend -P tools/build_st01_meadow.py

Trails: curved, branching tracks leave the gravel road and the barn and fade into the
pasture. Paired ruts 1.6 m apart are pressed 7 cm into the 0.25 m micro-terrain and
written to a 'bare' point attribute (0 grass .. 1 bare earth) that the ground material
mixes toward trodden soil. The gravel road corridor is also marked bare.
Grass: 'Scatter · 短草毯' instances short clumps (0.10-0.25 m) at ~28 /m2 and tall clumps
(0.4-0.8 m) in noise patches within 45 m of cameras 01/08, skipping bare ground.
It carries render_only=True so tools/export_station.py leaves it out of the GLBs
(the runtime keeps its own distribution .bin scatter).
Re-running rebuilds everything from the stored original heights.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector
sys.path.insert(0, str(Path(__file__).resolve().parent))

TERRAIN = 'Färlev · 微地形与牧径 0.25m'
GROUND_MAT = 'Färlev · 牧草和碎石路'
RUT_HALF, RUT_W, RUT_D = 0.8, 0.30, 0.08
TRAILS = [  # (control points in station metres, parent trail index or None)
    ([(-2, 6), (-14, 10), (-30, 21), (-44, 34), (-55, 47)], None),
    ([(-30, 21), (-31, 34), (-26, 47), (-23, 62)], 0),
    ([(14, 26), (24, 34), (35, 44), (46, 58), (54, 72)], None),
    ([(35, 44), (44, 42), (55, 34)], 2),
    ([(2, -2), (14, -6), (28, -4), (42, 3), (58, 6)], None),
    ([(28, -4), (34, -16), (38, -30), (40, -42)], 4),
]
CAMS = [(-12.9, -18.5), (2.2, -4.1)]


def catmull(ctrl, step=0.5):
    P = [np.array(ctrl[0]) * 2 - np.array(ctrl[1])] + [np.array(c, float) for c in ctrl] + [np.array(ctrl[-1]) * 2 - np.array(ctrl[-2])]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        n = max(2, int(np.linalg.norm(p2 - p1) / step))
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(np.array(ctrl[-1], float))
    return np.array(out)


def seg_distance(xy, poly):
    """Signed lateral distance and normalised arc position of each point to a polyline."""
    best = np.full(len(xy), np.inf); side = np.zeros(len(xy)); along = np.zeros(len(xy))
    L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(poly, axis=0), axis=1))]
    for i in range(len(poly) - 1):
        a, b = poly[i], poly[i + 1]; ab = b - a; l2 = float(ab[0] ** 2 + ab[1] ** 2)
        if l2 < 1e-9:
            continue
        t = np.clip(((xy[:, 0] - a[0]) * ab[0] + (xy[:, 1] - a[1]) * ab[1]) / l2, 0, 1)
        proj = a + t[:, None] * ab; d = np.linalg.norm(xy - proj, axis=1)
        m = d < best
        best[m] = d[m]
        cross = ab[0] * (xy[m, 1] - a[1]) - ab[1] * (xy[m, 0] - a[0])
        side[m] = np.sign(cross); along[m] = (L[i] + t[m] * np.sqrt(l2)) / L[-1]
    return best * side, along


def trails(o):
    me = o.data
    n = len(me.vertices)
    co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    if 'z_original' in me.attributes:
        z0 = np.empty(n, np.float32); me.attributes['z_original'].data.foreach_get('value', z0)
    else:
        z0 = co[:, 2].copy()
        me.attributes.new('z_original', 'FLOAT', 'POINT').data.foreach_set('value', z0)
    xy = co[:, :2].astype(np.float64)
    depth = np.zeros(n); bare = np.zeros(n)
    for ctrl, parent in TRAILS:
        poly = catmull(ctrl)
        box = (xy[:, 0] > poly[:, 0].min() - 4) & (xy[:, 0] < poly[:, 0].max() + 4) & \
              (xy[:, 1] > poly[:, 1].min() - 4) & (xy[:, 1] < poly[:, 1].max() + 4)
        idx = np.nonzero(box)[0]
        d, s = seg_distance(xy[idx], poly)
        fade_in = np.clip(s / 0.08, 0, 1) if parent is not None else np.ones_like(s)
        fade = np.clip((1 - s) / 0.35, 0, 1) ** 1.3 * (0.55 + 0.45 * fade_in)
        rut = np.exp(-((np.abs(d) - RUT_HALF) / RUT_W) ** 2)
        crown = np.exp(-(d / 1.4) ** 2) * 0.45   # trodden band between and beside the ruts
        depth[idx] = np.maximum(depth[idx], RUT_D * rut * fade)
        bare[idx] = np.maximum(bare[idx], np.clip(np.maximum(rut * 1.4, crown), 0, 1) * fade)
    # gravel road corridor from the station centrelines
    for cl in [x for x in bpy.data.objects if x.name.endswith('station centreline') and x.type == 'CURVE']:
        poly = np.array([(cl.matrix_world @ Vector(p.co[:3]))[:2] for p in cl.data.splines[0].points])
        d, _ = seg_distance(xy, poly)
        bare = np.maximum(bare, np.clip((3.6 - np.abs(d)) / 0.8, 0, 1))
    co[:, 2] = z0 - depth
    me.vertices.foreach_set('co', co.ravel()); me.update()
    a = me.attributes.get('bare') or me.attributes.new('bare', 'FLOAT', 'POINT')
    a.data.foreach_set('value', bare.astype(np.float32))
    print('ST01 trails: rut vertices', int((depth > 0.01).sum()), 'bare vertices', int((bare > 0.4).sum()))


def ground_material():
    m = bpy.data.materials[GROUND_MAT]; nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    old = nt.nodes.get('Trail mix')
    # On a re-run the original colour source feeds the old mix's A input.
    src = (old.inputs['A'] if old else bsdf.inputs['Base Color']).links[0].from_socket
    for n in [n for n in nt.nodes if n.name.startswith('Trail ')]:
        nt.nodes.remove(n)
    at = nt.nodes.new('ShaderNodeAttribute'); at.name = 'Trail bare'; at.attribute_name = 'bare'; at.location = (-500, 700)
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.name = 'Trail soil noise'; nz.inputs['Scale'].default_value = 1.6; nz.location = (-500, 900)
    soil = nt.nodes.new('ShaderNodeMix'); soil.name = 'Trail soil'; soil.data_type = 'RGBA'; soil.location = (-250, 900)
    soil.inputs['A'].default_value = (0.20, 0.15, 0.10, 1); soil.inputs['B'].default_value = (0.33, 0.27, 0.19, 1)
    nt.links.new(nz.outputs['Fac'], soil.inputs['Factor'])
    mix = nt.nodes.new('ShaderNodeMix'); mix.name = 'Trail mix'; mix.data_type = 'RGBA'; mix.location = (0, 700)
    nt.links.new(at.outputs['Fac'], mix.inputs['Factor']); nt.links.new(src, mix.inputs['A'])
    nt.links.new(soil.outputs['Result'], mix.inputs['B']); nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])


def blade_clump(name, rng, n_blades, hmin, hmax, spread):
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap')
    for _ in range(n_blades):
        a = rng.uniform(0, 2 * math.pi); r = rng.uniform(0, spread)
        base = Vector((r * math.cos(a), r * math.sin(a), 0))
        h = rng.uniform(hmin, hmax); w = rng.uniform(0.006, 0.012) * (1 + h)
        lean = Vector((math.cos(a), math.sin(a), 0)) * rng.uniform(0.15, 0.55) * h
        side = Vector((-math.sin(a + 1.2), math.cos(a + 1.2), 0))
        pts = [base + lean * (t * t) + Vector((0, 0, h * t)) for t in (0, 0.5, 1)]
        ws = [w, w * 0.7, 0.0005]
        verts = [(bm.verts.new(p - side * ww), bm.verts.new(p + side * ww)) for p, ww in zip(pts, ws)]
        for k, (va, vb) in enumerate(zip(verts, verts[1:])):
            f = bm.faces.new((va[0], va[1], vb[1], vb[0]))
            for loop, c in zip(f.loops, [(0, k / 2), (1, k / 2), (1, (k + 1) / 2), (0, (k + 1) / 2)]):
                loop[uv].uv = c
    me = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    return me


def grass_material():
    m = bpy.data.materials.get('ST01 · 短草叶片') or bpy.data.materials.new('ST01 · 短草叶片')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled'); b.inputs['Roughness'].default_value = 0.6
    tr = nt.nodes.new('ShaderNodeBsdfTranslucent')
    mixs = nt.nodes.new('ShaderNodeMixShader'); mixs.inputs['Fac'].default_value = 0.3
    info = nt.nodes.new('ShaderNodeObjectInfo')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    els = ramp.color_ramp.elements
    els[0].position = 0.0; els[0].color = (0.10, 0.20, 0.04, 1)
    els[1].position = 0.75; els[1].color = (0.22, 0.30, 0.07, 1)
    e = els.new(1.0); e.color = (0.45, 0.38, 0.16, 1)               # a few straw tips
    uvn = nt.nodes.new('ShaderNodeUVMap'); sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    tip = nt.nodes.new('ShaderNodeMix'); tip.data_type = 'RGBA'; tip.blend_type = 'MULTIPLY'
    nt.links.new(info.outputs['Random'], ramp.inputs['Fac'])
    nt.links.new(uvn.outputs['UV'], sep.inputs['Vector'])
    root = nt.nodes.new('ShaderNodeMapRange'); root.inputs['To Min'].default_value = 0.45
    nt.links.new(sep.outputs['Y'], root.inputs['Value'])
    nt.links.new(root.outputs['Result'], tip.inputs['Factor'])
    nt.links.new(ramp.outputs['Color'], tip.inputs['A']); tip.inputs['B'].default_value = (1, 1, 1, 1)
    gain = nt.nodes.new('ShaderNodeMix'); gain.data_type = 'RGBA'; gain.inputs['Factor'].default_value = 1 - 0.45
    nt.links.new(ramp.outputs['Color'], gain.inputs['B']); gain.inputs['A'].default_value = (0, 0, 0, 1)
    nt.links.new(root.outputs['Result'], gain.inputs['Factor'])
    nt.links.new(gain.outputs['Result'], b.inputs['Base Color']); nt.links.new(gain.outputs['Result'], tr.inputs['Color'])
    nt.links.new(b.outputs['BSDF'], mixs.inputs[1]); nt.links.new(tr.outputs['BSDF'], mixs.inputs[2])
    nt.links.new(mixs.outputs['Shader'], out.inputs['Surface'])
    return m


def scatter_group(terrain, short_objs, tall_objs):
    g = bpy.data.node_groups.get('ST01 · 短草毯') or bpy.data.node_groups.new('ST01 · 短草毯', 'GeometryNodeTree')
    g.nodes.clear()
    if not g.interface.items_tree:
        g.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N = g.nodes.new; L = g.links.new
    out = N('NodeGroupOutput')
    oi = N('GeometryNodeObjectInfo'); oi.inputs['Object'].default_value = terrain; oi.transform_space = 'RELATIVE'

    def falloff():
        pos = N('GeometryNodeInputPosition'); dmin = None
        for cx, cy in CAMS:
            sub = N('ShaderNodeVectorMath'); sub.operation = 'DISTANCE'; sub.inputs[1].default_value = (cx, cy, 0)
            sep = N('ShaderNodeSeparateXYZ'); L(pos.outputs[0], sep.inputs[0])
            comb = N('ShaderNodeCombineXYZ'); L(sep.outputs[0], comb.inputs[0]); L(sep.outputs[1], comb.inputs[1])
            L(comb.outputs[0], sub.inputs[0])
            if dmin is None:
                dmin = sub.outputs['Value']
            else:
                mn = N('ShaderNodeMath'); mn.operation = 'MINIMUM'; L(dmin, mn.inputs[0]); L(sub.outputs['Value'], mn.inputs[1]); dmin = mn.outputs[0]
        mr = N('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = 32; mr.inputs['From Max'].default_value = 45
        mr.inputs['To Min'].default_value = 1; mr.inputs['To Max'].default_value = 0
        L(dmin, mr.inputs['Value'])
        bare = N('GeometryNodeInputNamedAttribute'); bare.data_type = 'FLOAT'; bare.inputs['Name'].default_value = 'bare'
        inv = N('ShaderNodeMapRange'); inv.inputs['From Min'].default_value = 0.15; inv.inputs['From Max'].default_value = 0.55
        inv.inputs['To Min'].default_value = 1; inv.inputs['To Max'].default_value = 0
        L(bare.outputs['Attribute'], inv.inputs['Value'])
        mul = N('ShaderNodeMath'); mul.operation = 'MULTIPLY'; L(mr.outputs['Result'], mul.inputs[0]); L(inv.outputs['Result'], mul.inputs[1])
        return mul.outputs[0]

    def layer(objs, density, seed, patch, scale_rng):
        dist = N('GeometryNodeDistributePointsOnFaces'); dist.distribute_method = 'RANDOM'
        dist.inputs['Density'].default_value = density; dist.inputs['Seed'].default_value = seed
        L(oi.outputs['Geometry'], dist.inputs['Mesh'])
        f = falloff()
        if patch:
            nz = N('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 0.09; nz.inputs['Detail'].default_value = 1
            th = N('ShaderNodeMapRange'); th.inputs['From Min'].default_value = 0.52; th.inputs['From Max'].default_value = 0.62
            L(nz.outputs['Fac'], th.inputs['Value'])
            m2 = N('ShaderNodeMath'); m2.operation = 'MULTIPLY'; L(f, m2.inputs[0]); L(th.outputs['Result'], m2.inputs[1]); f = m2.outputs[0]
        dm = N('ShaderNodeMath'); dm.operation = 'MULTIPLY'; dm.inputs[1].default_value = density
        L(f, dm.inputs[0]); L(dm.outputs[0], dist.inputs['Density'])
        coll = N('GeometryNodeCollectionInfo'); coll.inputs['Separate Children'].default_value = True
        coll.inputs['Reset Children'].default_value = True
        coll.inputs['Collection'].default_value = objs
        inst = N('GeometryNodeInstanceOnPoints'); inst.inputs['Pick Instance'].default_value = True
        L(dist.outputs['Points'], inst.inputs['Points']); L(coll.outputs[0], inst.inputs['Instance'])
        rot = N('FunctionNodeRandomValue'); rot.data_type = 'FLOAT_VECTOR'; rot.inputs['Max'].default_value = (0.12, 0.12, 6.283)
        rot.inputs['Min'].default_value = (-0.12, -0.12, 0); rot.inputs['Seed'].default_value = seed + 1
        L(rot.outputs['Value'], inst.inputs['Rotation'])
        sc = N('FunctionNodeRandomValue'); sc.data_type = 'FLOAT'; sc.inputs['Min'].default_value = scale_rng[0]; sc.inputs['Max'].default_value = scale_rng[1]
        sc.inputs['Seed'].default_value = seed + 2
        L(sc.outputs['Value'], inst.inputs['Scale'])
        idx = N('FunctionNodeRandomValue'); idx.data_type = 'INT'; idx.inputs['Max'].default_value = 9; idx.inputs['Seed'].default_value = seed + 3
        L(idx.outputs['Value'], inst.inputs['Instance Index'])
        return inst.outputs['Instances']

    join = N('GeometryNodeJoinGeometry')
    L(layer(short_objs, 28.0, 11, False, (0.7, 1.3)), join.inputs[0])
    L(layer(tall_objs, 0.9, 23, True, (0.75, 1.25)), join.inputs[0])
    L(join.outputs[0], out.inputs[0])
    return g


def main():
    terrain = bpy.data.objects[TERRAIN]
    trails(terrain)
    ground_material()
    gm = grass_material()
    rng = random.Random(51)
    lib = bpy.data.collections.get('ST01 grass prototypes') or bpy.data.collections.new('ST01 grass prototypes')
    for o in list(lib.objects):
        bpy.data.objects.remove(o)
    short, tall = bpy.data.collections.get('ST01 short clumps') or bpy.data.collections.new('ST01 short clumps'), \
        bpy.data.collections.get('ST01 tall clumps') or bpy.data.collections.new('ST01 tall clumps')
    for c in (short, tall):
        for o in list(c.objects):
            bpy.data.objects.remove(o)
        if c.name not in lib.children:
            lib.children.link(c)
    for i in range(5):
        me = blade_clump(f'ST01 short clump {i}', rng, rng.randint(9, 14), 0.10, 0.25, 0.07); me.materials.clear(); me.materials.append(gm)
        short.objects.link(bpy.data.objects.new(me.name, me))
        me = blade_clump(f'ST01 tall clump {i}', rng, rng.randint(18, 26), 0.40, 0.80, 0.12); me.materials.clear(); me.materials.append(gm)
        tall.objects.link(bpy.data.objects.new(me.name, me))
    # prototype collection stays out of the scene graph
    for parent in bpy.data.collections:
        if lib.name in parent.children and parent.name != lib.name:
            parent.children.unlink(lib)
    veg = bpy.data.collections['veg']
    o = bpy.data.objects.get('Scatter · 短草毯')
    if o is None:
        o = bpy.data.objects.new('Scatter · 短草毯', bpy.data.meshes.new('Scatter · 短草毯')); veg.objects.link(o)
    o['render_only'] = True
    for mod in list(o.modifiers):
        o.modifiers.remove(mod)
    o.modifiers.new('短草毯', 'NODES').node_group = scatter_group(terrain, short, tall)
    lib.use_fake_user = True
    bpy.ops.wm.save_mainfile(compress=True)
    print('ST01 meadow done')


main()
