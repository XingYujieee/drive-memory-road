"""ST02 月牙泉 oasis dressing. Run after tools/build_st02_crescent.py.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_oasis.py

* Reed belt (芦苇): clumps 1.4-2.4 m tall in a band 1-10 m from the water, denser on the
  far (pavilion) bank and in patches, about 40 % carrying the cream plumes seen in
  References/ST02_月牙泉/B.jpg. 'Scatter · 芦苇带' is render_only: the exporter skips it.
* Trees: nine poplar prototypes (shared/lib_vegetation, species 'poplar') round the
  pavilion, as in reference A/B; they export with the station like other trees.
* Sand: '鸣沙山 · 米色风成沙' gets the Aerial Sand scan (Poly Haven, CC0), 15 m tile,
  tinted to the pale ochre of 鸣沙山, for large-scale variation on the dune faces.
Re-runnable: everything it creates is replaced.
"""
import math, random, sys
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
from drive_veg import blade_clump
import build_st02_crescent as C

D = Path(__file__).resolve().parents[1]
terrain = bpy.data.objects[C.DETAIL]


def reed_density():
    me = terrain.data; n = len(me.vertices)
    co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    x, y = co[:, 0].astype(float), co[:, 1].astype(float)
    s = C.lake_sdf(x, y)
    far = np.hypot(x - C.CC[0], y - C.CC[1]) > C.RC                  # convex, pavilion side
    patch = 0.5 + 0.5 * np.sin(x * 0.21 + np.sin(y * 0.13) * 2.0) * np.cos(y * 0.17 - x * 0.05)
    patch2 = 0.5 + 0.5 * np.sin(x * 0.067 + 1.3) * np.sin(y * 0.09 + x * 0.03)
    width = np.where(far, 5 + 7 * patch2, 2 + 5 * patch2)            # belt width varies 2-12 m
    band = np.clip((s - 0.8) / 1.0, 0, 1) * np.clip((width - s) / 2.5, 0, 1)
    clumps = np.clip((patch - np.where(far, 0.25, 0.55)) / 0.2, 0, 1)  # real gaps, more on the near shore
    dens = band * clumps * np.where(far, 1.0, 0.7)
    a = me.attributes.get('reed') or me.attributes.new('reed', 'FLOAT', 'POINT')
    a.data.foreach_set('value', dens.astype(np.float32))
    print('ST02 reed band vertices', int((dens > 0.2).sum()))


def reed_material():
    m = bpy.data.materials.get('ST02 · 芦苇') or bpy.data.materials.new('ST02 · 芦苇')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); N = nt.nodes.new; L = nt.links.new
    out = N('ShaderNodeOutputMaterial'); b = N('ShaderNodeBsdfPrincipled'); b.inputs['Roughness'].default_value = 0.55
    tr = N('ShaderNodeBsdfTranslucent'); mix = N('ShaderNodeMixShader'); mix.inputs['Fac'].default_value = 0.25
    info = N('ShaderNodeObjectInfo'); uv = N('ShaderNodeUVMap'); sep = N('ShaderNodeSeparateXYZ')
    ramp = N('ShaderNodeValToRGB'); e = ramp.color_ramp.elements
    e[0].position = 0; e[0].color = (0.09, 0.17, 0.04, 1); e[1].position = 0.7; e[1].color = (0.20, 0.26, 0.07, 1)
    e2 = e.new(1.0); e2.color = (0.42, 0.36, 0.17, 1)                        # dry straw blades
    L(info.outputs['Random'], ramp.inputs['Fac']); L(uv.outputs['UV'], sep.inputs['Vector'])
    # cream plume on the top 18 % of blades of ~40 % of clumps
    tip = N('ShaderNodeMath'); tip.operation = 'GREATER_THAN'; tip.inputs[1].default_value = 0.82
    L(sep.outputs['Y'], tip.inputs[0])
    plumed = N('ShaderNodeMath'); plumed.operation = 'LESS_THAN'; plumed.inputs[1].default_value = 0.4
    r2 = N('ShaderNodeMath'); r2.operation = 'FRACT'; mul = N('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = 7.31
    L(info.outputs['Random'], mul.inputs[0]); L(mul.outputs[0], r2.inputs[0]); L(r2.outputs[0], plumed.inputs[0])
    both = N('ShaderNodeMath'); both.operation = 'MULTIPLY'; L(tip.outputs[0], both.inputs[0]); L(plumed.outputs[0], both.inputs[1])
    col = N('ShaderNodeMix'); col.data_type = 'RGBA'; col.inputs['B'].default_value = (0.78, 0.70, 0.55, 1)
    L(both.outputs[0], col.inputs['Factor']); L(ramp.outputs['Color'], col.inputs['A'])
    root = N('ShaderNodeMapRange'); root.inputs['To Min'].default_value = 0.45; L(sep.outputs['Y'], root.inputs['Value'])
    shade = N('ShaderNodeMix'); shade.data_type = 'RGBA'; shade.inputs['A'].default_value = (0, 0, 0, 1)
    L(root.outputs['Result'], shade.inputs['Factor']); L(col.outputs['Result'], shade.inputs['B'])
    L(shade.outputs['Result'], b.inputs['Base Color']); L(shade.outputs['Result'], tr.inputs['Color'])
    L(b.outputs['BSDF'], mix.inputs[1]); L(tr.outputs['BSDF'], mix.inputs[2]); L(mix.outputs['Shader'], out.inputs['Surface'])
    return m


def reeds():
    mat = reed_material(); rng = random.Random(202)
    coll = bpy.data.collections.get('ST02 reed clumps') or bpy.data.collections.new('ST02 reed clumps')
    for o in list(coll.objects):
        bpy.data.objects.remove(o)
    for i in range(6):
        me = blade_clump(f'ST02 reed clump {i}', rng, rng.randint(22, 34), 1.4, 2.4, 0.18,
                         lean=(0.05, 0.22), width=(0.006, 0.010))
        me.materials.clear(); me.materials.append(mat)
        coll.objects.link(bpy.data.objects.new(me.name, me))
    for p in bpy.data.collections:
        if coll.name in p.children:
            p.children.unlink(coll)
    coll.use_fake_user = True
    g = bpy.data.node_groups.get('ST02 · 芦苇带') or bpy.data.node_groups.new('ST02 · 芦苇带', 'GeometryNodeTree')
    g.nodes.clear()
    if not g.interface.items_tree:
        g.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N = g.nodes.new; L = g.links.new
    oi = N('GeometryNodeObjectInfo'); oi.inputs['Object'].default_value = terrain; oi.transform_space = 'RELATIVE'
    attr = N('GeometryNodeInputNamedAttribute'); attr.data_type = 'FLOAT'; attr.inputs['Name'].default_value = 'reed'
    dm = N('ShaderNodeMath'); dm.operation = 'MULTIPLY'; dm.inputs[1].default_value = 6.0
    L(attr.outputs['Attribute'], dm.inputs[0])
    dist = N('GeometryNodeDistributePointsOnFaces'); dist.inputs['Seed'].default_value = 7
    L(oi.outputs['Geometry'], dist.inputs['Mesh']); L(dm.outputs[0], dist.inputs['Density'])
    ci = N('GeometryNodeCollectionInfo'); ci.inputs['Collection'].default_value = coll
    ci.inputs['Separate Children'].default_value = True; ci.inputs['Reset Children'].default_value = True
    inst = N('GeometryNodeInstanceOnPoints'); inst.inputs['Pick Instance'].default_value = True
    L(dist.outputs['Points'], inst.inputs['Points']); L(ci.outputs[0], inst.inputs['Instance'])
    rot = N('FunctionNodeRandomValue'); rot.data_type = 'FLOAT_VECTOR'
    rot.inputs['Min'].default_value = (-0.08, -0.08, 0); rot.inputs['Max'].default_value = (0.08, 0.08, 6.283)
    L(rot.outputs['Value'], inst.inputs['Rotation'])
    sc = N('FunctionNodeRandomValue'); sc.data_type = 'FLOAT'; sc.inputs['Min'].default_value = 0.75; sc.inputs['Max'].default_value = 1.2
    sc.inputs['Seed'].default_value = 3; L(sc.outputs['Value'], inst.inputs['Scale'])
    idx = N('FunctionNodeRandomValue'); idx.data_type = 'INT'; idx.inputs['Max'].default_value = 5; idx.inputs['Seed'].default_value = 5
    L(idx.outputs['Value'], inst.inputs['Instance Index'])
    out = N('NodeGroupOutput'); L(inst.outputs['Instances'], out.inputs[0])
    o = bpy.data.objects.get('Scatter · 芦苇带')
    if o is None:
        o = bpy.data.objects.new('Scatter · 芦苇带', bpy.data.meshes.new('Scatter · 芦苇带'))
        bpy.data.collections['veg'].objects.link(o)
    o['render_only'] = True
    for mod in list(o.modifiers):
        o.modifiers.remove(mod)
    o.modifiers.new('芦苇带', 'NODES').node_group = g


def tree_spots(rng):
    """Organic groves: 7 clusters of 3-7 poplars along the shore, spaced 2-9 m within a cluster,
    kept off wet ground and 13 m clear of the pavilion; a few strays on the near shore."""
    pts = []
    for t in (0.06, 0.18, 0.33, 0.48, 0.60, 0.78, 0.93):
        th = C.TW + t * (C.TE - C.TW); half = C.width(t) / 2
        out = rng.uniform(9, 22)
        c = C.CC + (C.RC + half + out) * np.array([math.cos(th), math.sin(th)])
        for _ in range(rng.randint(3, 7)):
            a = rng.uniform(0, 2 * math.pi); r = rng.uniform(2, 9)
            pts.append((c[0] + r * math.cos(a), c[1] + r * math.sin(a)))
    for _ in range(5):
        t = rng.uniform(0.15, 0.85); th = C.TW + t * (C.TE - C.TW); half = C.width(t) / 2
        c = C.CC + (C.RC - half - rng.uniform(6, 14)) * np.array([math.cos(th), math.sin(th)])
        pts.append(tuple(c))
    keep = []
    for x, y in pts:
        if C.lake_sdf(np.array([x]), np.array([y]))[0] < 3: continue
        if C.COMPOUND[0] - 4 < x < C.COMPOUND[2] + 4 and C.COMPOUND[1] - 4 < y < C.COMPOUND[3] + 4: continue
        if any(math.hypot(x - u, y - v) < 2.5 for u, v in keep): continue
        keep.append((x, y))
    return keep


def trees():
    for o in [o for o in bpy.data.objects if o.name.startswith('poplar / oasis')]:
        bpy.data.objects.remove(o)
    names = [f'poplar__v{i}' for i in range(3)]
    with bpy.data.libraries.load(str(D / 'shared/lib_vegetation.blend'), link=True, relative=True) as (a, b):
        b.meshes = names
    meshes = {m.name: m for m in b.meshes}
    bm = __import__('bmesh').new(); bm.from_mesh(terrain.data); bm.transform(terrain.matrix_world)
    bvh = BVHTree.FromBMesh(bm); bm.free()
    rng = random.Random(77); veg = bpy.data.collections['veg']
    spots = tree_spots(rng)
    for k, (x, y) in enumerate(spots):
        hit = bvh.ray_cast(Vector((x, y, 500)), Vector((0, 0, -1)), 1000)
        v = rng.randrange(3)
        o = bpy.data.objects.new(f'poplar / oasis {k:02d}', meshes[f'poplar__v{v}'])
        o.location = (x, y, hit[0].z - 0.2); o.rotation_euler.z = rng.uniform(0, 6.283)
        s = rng.uniform(0.7, 1.15); o.scale = (s, s, s * rng.uniform(0.9, 1.1))
        o['species'] = 'poplar'; o['variant'] = v
        veg.objects.link(o)
    print('ST02 oasis trees', len(spots))


SAND = (0.48, 0.341, 0.203, 1.0)          # stage-1 鸣沙山 colour, kept as the base


def sand():
    m = bpy.data.materials['鸣沙山 · 米色风成沙']
    imgs = P.texture_set('aerial_sand', 'MS02', 1024, 512)
    nt = m.node_tree; nt.nodes.clear(); N = nt.nodes.new; L = nt.links.new
    out = N('ShaderNodeOutputMaterial'); b = N('ShaderNodeBsdfPrincipled')
    tc = N('ShaderNodeTexCoord'); mp = N('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / 15, 1 / 15, 1 / 15)
    L(tc.outputs['Object'], mp.inputs['Vector'])
    def tex(img):
        t = N('ShaderNodeTexImage'); t.image = img; t.projection = 'BOX'; t.projection_blend = 0.3
        L(mp.outputs['Vector'], t.inputs['Vector']); return t
    c, n_, o_ = tex(imgs[0]), tex(imgs[1]), tex(imgs[2])
    # Scan luminance modulates the stage-1 sand colour by +-18 %: variation, not a new hue.
    bw = N('ShaderNodeRGBToBW'); L(c.outputs['Color'], bw.inputs['Color'])
    mr = N('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = 0.25; mr.inputs['From Max'].default_value = 0.75
    mr.inputs['To Min'].default_value = 0.82; mr.inputs['To Max'].default_value = 1.18; L(bw.outputs['Val'], mr.inputs['Value'])
    tint = N('ShaderNodeMix'); tint.data_type = 'RGBA'; tint.blend_type = 'MULTIPLY'; tint.inputs['Factor'].default_value = 1
    tint.inputs['A'].default_value = SAND; L(mr.outputs['Result'], tint.inputs['B'])
    tra = N('ShaderNodeAttribute'); tra.attribute_name = 'trail'
    dark = N('ShaderNodeMix'); dark.data_type = 'RGBA'; dark.blend_type = 'MULTIPLY'
    dark.inputs['B'].default_value = (0.74, 0.72, 0.70, 1)
    L(tra.outputs['Fac'], dark.inputs['Factor']); L(tint.outputs['Result'], dark.inputs['A'])
    L(dark.outputs['Result'], b.inputs['Base Color'])
    nm = N('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = 0.25
    L(n_.outputs['Color'], nm.inputs['Color']); L(nm.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Roughness'].default_value = 0.94
    L(b.outputs['BSDF'], out.inputs['Surface'])
    print('ST02 sand material: Aerial Sand scan')


reed_density()
reeds()
trees()
sand()
bpy.ops.wm.save_mainfile(compress=True)
print('ST02 oasis done')
