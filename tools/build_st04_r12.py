"""ST04 北京 round 12: a palace gate at the mouth of the ginkgo avenue.

blender -b --factory-startup stations/ST04_北京/ST04.blend -P tools/build_st04_r12.py

The ST01 → ST04 pass reveals the station 30 m past its crest, ~85 m short of the avenue. The avenue's
vermilion walls are 3.4 m tall and their copings sit at the chase camera's eye height, so on the flat
ground they read as a thin line under the trees and the reveal showed only trees in the dusk haze.
Here the avenue gets the gate a Beijing ginkgo avenue along palace walls would have (east/west 华门
type, small): an ashlar plinth, a vermilion body with three arched passages (the road through the
middle one, 6 m), a painted beam band (green-blue) and bracket band, and a yellow-glazed hip roof
(庑殿顶) with a concave profile, upturned corners, tile ribs, ridges and ridge-end ornaments. ~15 m tall:
from the reveal it stands 6-8 deg above the road, red and gold, with the ginkgo crowns behind it.
The two walls are carried 19 m south to meet it (copies of their own next 19 m, coping included).
Materials are the station's own (lib_materials BJ04 ·) plus one painted-beam colour.
Local station metres; the gate's centre line is the avenue's (x = 0), its south face 1 m north of
the ST01_ST04 road's end (y = -295).
"""
import math
import bpy, bmesh
from mathutils import Vector

NAME = '宫门 · 三券门与黄琉璃瓦庑殿顶'
ROOF = '宫门 · 黄琉璃瓦顶'                   # the tiled roof sheet alone (the only part simplified for LOD1 / LOD2)
Y0, Y1 = -294.0, -288.5                     # body faces (south, north)
YC = (Y0 + Y1) / 2
HW = 13.5                                    # body half width (the avenue's walls stand at +-12..14)
Z0, ZP, ZB, ZBEAM, ZBR = 38.9, 40.0, 46.2, 46.8, 47.4     # plinth bottom / top, body top, beam band top, bracket band top (eave)
OVER = 1.5                                   # eave overhang beyond the body
RISE = 3.0                                   # ridge 50.4, ornaments to ~52: the ginkgo crowns (55-56) rise behind it
ARCH = [(0.0, 2.9, 42.6), (-8.3, 1.5, 41.8), (8.3, 1.5, 41.8)]   # x, radius, springline

for o in [o for o in bpy.data.objects if o.name.startswith((NAME, '银杏大道 · 南延', '墙帽 · 南延'))]:
    bpy.data.objects.remove(o, do_unlink=True)

M = {k: bpy.data.materials[k] for k in ('BJ04 · 宮牆朱砂', 'BJ04 · 下碱灰条石', 'BJ04 · 筒瓦金釉', 'BJ04 · 檐口栗棕', 'BJ04 · 青磚基座')}
beam = bpy.data.materials.get('BJ04 · 额枋青绿彩画') or bpy.data.materials.new('BJ04 · 额枋青绿彩画')
beam.use_nodes = True
b = beam.node_tree.nodes.get('Principled BSDF')
b.inputs['Base Color'].default_value = (0.020, 0.105, 0.095, 1.0)
b.inputs['Roughness'].default_value = 0.62
M['beam'] = beam
# the roof's glaze: the copings' yellow is a matte ochre that reads brown against the low sun; a gate roof is
# glazed tile, so it is brighter and glossy (it catches the bright dusk sky behind it)
glaze = bpy.data.materials.get('BJ04 · 宫门黄琉璃') or bpy.data.materials.new('BJ04 · 宫门黄琉璃')
glaze.use_nodes = True
g = glaze.node_tree.nodes.get('Principled BSDF')
g.inputs['Base Color'].default_value = (0.80, 0.50, 0.055, 1.0)
g.inputs['Roughness'].default_value = 0.30
M['glaze'] = glaze
SLOTS = ['BJ04 · 宮牆朱砂', 'BJ04 · 下碱灰条石', 'glaze', 'BJ04 · 檐口栗棕', 'beam']
# 'Meter' UV per metre along (horizontal) and up (vertical), as the avenue's walls map them
DENS = {0: (0.0556, 0.5814), 1: (0.4167, 1.0), 2: (1.0, 1.0), 3: (1.0, 1.0), 4: (1.0, 1.0)}


def box(bm, x0, x1, y0, y1, z0, z1, mat):
    vs = [bm.verts.new((x, y, z)) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
    for f in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)):      # outward
        bm.faces.new([vs[i] for i in f]).material_index = mat


def prism(outline, y0, y1):
    """a straight prism along y from a closed x-z outline (counter-clockwise seen from -y)"""
    bm = bmesh.new()
    a = [bm.verts.new((x, y0, z)) for x, z in outline]
    c = [bm.verts.new((x, y1, z)) for x, z in outline]
    n = len(outline)
    bm.faces.new(a); bm.faces.new(c[::-1])
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], c[i], c[j], a[j]))
    return bm


def mesh_object(name, bm):
    me = bpy.data.meshes.new(name); bm.normal_update(); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.data.collections['hero'].objects.link(ob)
    return ob


# ---- body: a vermilion block with three arched passages (boolean) ----
bm = bmesh.new(); box(bm, -HW, HW, Y0, Y1, ZP - 0.05, ZB, 0)
body = mesh_object(NAME + ' · body', bm)
for k, (ax, r, zs) in enumerate(ARCH):
    out = [(ax - r, Z0 - 1.0), (ax + r, Z0 - 1.0)] + [(ax + r * math.cos(t), zs + r * math.sin(t)) for t in [math.pi * i / 20 for i in range(21)]] + [(ax - r, Z0 - 1.0)]
    out = out[:-1]
    cut = mesh_object('cut%d' % k, prism(out, Y0 - 1.0, Y1 + 1.0))
    mod = body.modifiers.new('arch%d' % k, 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cut
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cut, do_unlink=True)

# ---- plinth (ashlar) with the same passages ----
bm = bmesh.new(); box(bm, -HW - 0.3, HW + 0.3, Y0 - 0.3, Y1 + 0.3, Z0, ZP, 1)
plinth = mesh_object(NAME + ' · plinth', bm)
for k, (ax, r, zs) in enumerate(ARCH):
    bm = bmesh.new(); box(bm, ax - r, ax + r, Y0 - 1.0, Y1 + 1.0, Z0 - 1.0, ZP + 1.0, 1)
    cut = mesh_object('pcut%d' % k, bm)
    mod = plinth.modifiers.new('p%d' % k, 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cut
    bpy.context.view_layer.objects.active = plinth
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cut, do_unlink=True)

# ---- beam band, bracket band, roof, ridges, ornaments ----
bm = bmesh.new()
box(bm, -HW - 0.08, HW + 0.08, Y0 - 0.08, Y1 + 0.08, ZB - 0.02, ZBEAM, 4)                        # 额枋: painted beams
box(bm, -HW - 0.30, HW + 0.30, Y0 - 0.30, Y1 + 0.30, ZBEAM - 0.02, ZBEAM + 0.35, 3)               # 斗拱: bracket band, stepping out
box(bm, -HW - 0.75, HW + 0.75, Y0 - 0.75, Y1 + 0.75, ZBEAM + 0.33, ZBR - 0.28, 3)
RX, RY = HW + OVER, (Y1 - Y0) / 2 + OVER                                                         # roof half extents
bm_body = bm
bm = bmesh.new()                                                                                 # the roof sheet: its own object
for i in range(0):
    x = -RX + 0.3 + i * 0.6
    if abs(x) < RX - 0.4:
        box(bm, x - 0.09, x + 0.09, YC - RY + 0.05, YC - RY + 0.9, ZBR - 0.36, ZBR - 0.18, 3)
        box(bm, x - 0.09, x + 0.09, YC + RY - 0.9, YC + RY - 0.05, ZBR - 0.36, ZBR - 0.18, 3)


def roof_h(x, y):
    """hip roof: concave (flat at the eaves, steep at the ridge), corners turned up; tile ribs down each slope"""
    dx, dy = max(0.0, RX - abs(x)), max(0.0, RY - abs(y - YC))
    u = min(dx, dy) / RY                         # 0 at the eave line .. 1 at the ridge
    h = ZBR + RISE * min(1.0, u) ** 1.55
    cx, cy = max(0.0, 1 - dx / 3.2), max(0.0, 1 - dy / 3.2)
    h += 0.55 * (cx * cy) ** 1.2 * (1 - min(1.0, u * 2.5))
    side = dx < dy                                # on a hip end (facing +-x): ribs spaced along y
    t = (y - YC) if side else x
    h += 0.07 * abs(math.sin(math.pi * t / 0.6)) ** 0.6
    return h


NXr, NYr = int(2 * RX / 0.15) + 1, int(2 * RY / 0.3) + 1
grid = [[bm.verts.new((-RX + 2 * RX * i / (NXr - 1), YC - RY + 2 * RY * j / (NYr - 1), 0)) for i in range(NXr)] for j in range(NYr)]
for row in grid:
    for v in row:
        v.co.z = roof_h(v.co.x, v.co.y)
for j in range(NYr - 1):
    for i in range(NXr - 1):
        bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i])).material_index = 2
# soffit and fascia (the underside seen from the road)
sv = [bm.verts.new((x, y, ZBR - 0.3)) for x, y in ((-RX, YC - RY), (RX, YC - RY), (RX, YC + RY), (-RX, YC + RY))]
bm.faces.new(sv[::-1]).material_index = 3
edge = [grid[0][i] for i in range(NXr)] + [grid[j][NXr - 1] for j in range(1, NYr)] + [grid[NYr - 1][i] for i in range(NXr - 2, -1, -1)] + [grid[j][0] for j in range(NYr - 2, 0, -1)]
low = [bm.verts.new((v.co.x, v.co.y, ZBR - 0.3)) for v in edge]
for k in range(len(edge)):
    a, b2 = edge[k], edge[(k + 1) % len(edge)]; c, d = low[(k + 1) % len(edge)], low[k]
    bm.faces.new((d, c, b2, a)).material_index = 3
bm.normal_update()
for f in bm.faces:                             # every face outward: the sheet up, the soffit down, the fascia out
    c = f.calc_center_median()
    if f.material_index == 2: out = Vector((0, 0, 1))
    elif abs(f.normal.z) > 0.5: out = Vector((0, 0, -1))
    else: out = Vector((c.x / RX, (c.y - YC) / RY, 0))
    if f.normal.dot(out) < 0: f.normal_flip()
roof = mesh_object(ROOF, bm)
bm = bm_body
for i in range(int(2 * RX / 0.6)):                                                               # rafter ends under the eave
    x = -RX + 0.3 + i * 0.6
    if abs(x) < RX - 0.4:
        box(bm, x - 0.09, x + 0.09, YC - RY + 0.05, YC - RY + 0.9, ZBR - 0.36, ZBR - 0.18, 3)
        box(bm, x - 0.09, x + 0.09, YC + RY - 0.9, YC + RY - 0.05, ZBR - 0.36, ZBR - 0.18, 3)
# ridges: main ridge and the four hips, following the roof surface
L = RX - RY
box(bm, -L - 0.3, L + 0.3, YC - 0.3, YC + 0.3, ZBR + RISE - 0.15, ZBR + RISE + 0.75, 2)
for sx in (-1, 1):
    for sy in (-1, 1):
        for k in range(8):
            t0, t1 = k / 8, (k + 1) / 8
            p0 = Vector((sx * (L + (RX - L) * t0), YC + sy * RY * t0, 0)); p1 = Vector((sx * (L + (RX - L) * t1), YC + sy * RY * t1, 0))
            for p in (p0, p1):
                p.z = ZBR + RISE * (1 - (t0 if p is p0 else t1)) ** 1.55 + 0.55 * ((t0 if p is p0 else t1) ** 6)
            mid, d = (p0 + p1) / 2, (p1 - p0)
            ln = d.length; ang = math.atan2(d.y, d.x)
            hb = bmesh.ops.create_cube(bm, size=1.0)['verts']
            for v in hb:
                v.co = Vector((v.co.x * ln * 1.05, v.co.y * 0.45, v.co.z * 0.5 + 0.3))
                v.co.rotate(__import__('mathutils').Euler((0, -math.atan2(d.z, math.hypot(d.x, d.y)), ang)))
                v.co += mid
            for f in {f for v in hb for f in v.link_faces}:
                f.material_index = 2
for sx in (-1, 1):                                # 正吻: ridge-end ornaments
    box(bm, sx * (L + 0.3) - 0.3, sx * (L + 0.3) + 0.3, YC - 0.28, YC + 0.28, ZBR + RISE + 0.6, ZBR + RISE + 2.0, 2)
    box(bm, sx * (L + 0.05) - 0.25, sx * (L + 0.05) + 0.25, YC - 0.22, YC + 0.22, ZBR + RISE + 1.65, ZBR + RISE + 2.25, 2)
top = mesh_object(NAME + ' · roof', bm)

# ---- the gate (one object) and its roof sheet, the station's materials, metre UVs (box projection) ----
for ob, mi in ((body, 0), (plinth, 1)):
    for p in ob.data.polygons:
        p.material_index = mi
for ob in (body, plinth, top, roof):
    ob.data.materials.clear()
    for k in SLOTS:
        ob.data.materials.append(M[k])
bpy.ops.object.select_all(action='DESELECT')
for ob in (body, plinth, top):
    ob.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
gate = bpy.context.view_layer.objects.active; gate.name = NAME; gate.data.name = NAME
for ob in (gate, roof):
    me = ob.data
    for l in list(me.uv_layers):
        me.uv_layers.remove(l)
    uv = me.uv_layers.new(name='Meter')
    for p in me.polygons:
        n = p.normal; h, v = DENS[p.material_index]
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            if abs(n.z) >= max(abs(n.x), abs(n.y)):
                uv.data[li].uv = (c.x * h, c.y * h)
            elif abs(n.x) >= abs(n.y):
                uv.data[li].uv = (c.y * h, c.z * v)
            else:
                uv.data[li].uv = (c.x * h, c.z * v)
        p.use_smooth = ob is roof and p.material_index == 2      # the tiled sheet smooth (it welds and simplifies), the rest flat
    print(ob.name, len(me.vertices), 'verts', len(me.polygons), 'faces')

# ---- the two walls carried 19 m south (copies of their own next 19 m), coping and eave line too ----
for src, dst in (('银杏大道 · 绛红围墙和琉璃墙脊', '银杏大道 · 南延红墙'), ('墙帽 · 金黄釉筒瓦与滴水', '墙帽 · 南延筒瓦'), ('墙帽 · 栗棕檐口线', '墙帽 · 南延檐口线')):
    so = bpy.data.objects[src]
    bm = bmesh.new(); bm.from_mesh(so.data)
    keep = {f for f in bm.faces if all(-269.01 <= v.co.y <= -249.99 for v in f.verts)}
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f not in keep], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    for v in bm.verts:
        v.co.y -= 19.0
    me2 = bpy.data.meshes.new(dst); bm.to_mesh(me2); bm.free()
    for m in so.data.materials:
        me2.materials.append(m)
    ob = bpy.data.objects.new(dst, me2); ob.matrix_world = so.matrix_world.copy()
    for c in so.users_collection:
        c.objects.link(ob)
    for k, v in so.items():
        if k not in ('_RNA_UI',):
            try: ob[k] = v
            except Exception: pass
    print(dst, len(me2.vertices), 'verts')

bpy.ops.wm.save_mainfile(compress=True)
