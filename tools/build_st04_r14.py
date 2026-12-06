"""ST04 北京 round 14: the palace wall running east and west from the round-12 gate (decision on target R01).

blender -b --factory-startup stations/ST04_北京/ST04.blend -P tools/build_st04_r14.py -- HEIGHTS.json

The concept target for the ST01 -> ST04 reveal (审计/效果图/目标/R01) shows the gate in a long vermilion wall that runs
across the whole frame; the round-12 gate stood alone in the field. Here the wall leaves both sides of the gate's body
(x = +-13.8) and runs 206 m east and west along the gate's centre line (y = -291.25, 1.3 m thick): a grey ashlar foot
(下碱, 0.9 m), the vermilion body to 4.0 m above the ground, a chestnut eave line and a yellow-glazed tile coping with
its ridge. It follows the ground (HEIGHTS.json: the drawn terrain sampled every 4 m along the line, the lower of the
two faces, from the browser); its foot is sunk 1.2 m so it never floats where the ground dips between samples.
Materials are the station's own (lib_materials BJ04 ·). Local station metres, as tools/build_st04_r12.py.
"""
import json, sys
import bpy, bmesh

NAME = '宫墙 · 宫门东西两翼'
YC, HT = -291.25, 0.65            # centre line, half thickness
H_BODY, H_FOOT, SINK = 4.0, 0.9, 1.2
X_IN, X_OUT = 13.8, 220.0
data = json.load(open(sys.argv[sys.argv.index('--') + 1]))['out']
pts = [(x, h) for x, h in data if h is not None]


def ground(x):
    for (x0, h0), (x1, h1) in zip(pts, pts[1:]):
        if x0 <= x <= x1:
            return h0 + (h1 - h0) * (x - x0) / (x1 - x0)
    return pts[0][1] if x < pts[0][0] else pts[-1][1]


for o in [o for o in bpy.data.objects if o.name.startswith(NAME)]:
    bpy.data.objects.remove(o, do_unlink=True)
SLOTS = ['BJ04 · 宮牆朱砂', 'BJ04 · 下碱灰条石', 'BJ04 · 筒瓦金釉', 'BJ04 · 檐口栗棕']
DENS = {0: (0.0556, 0.5814), 1: (0.4167, 1.0), 2: (1.0, 1.0), 3: (1.0, 1.0)}     # 'Meter' UV per metre, as the avenue's walls


def strip(bm, xs, prof, mat):
    """a ribbon along x through the cross-section points prof = [(dy, dz)], dz above the ground at each x"""
    rows = [[bm.verts.new((x, YC + dy, ground(x) + dz)) for dy, dz in prof] for x in xs]
    for a, b in zip(rows, rows[1:]):
        for k in range(len(prof) - 1):
            bm.faces.new((a[k], b[k], b[k + 1], a[k + 1])).material_index = mat
    return rows


def cap(bm, row, mat, flip):
    f = bm.faces.new(row[::-1] if flip else row); f.material_index = mat


bm = bmesh.new()
for side in (-1, 1):
    xs = [side * X_IN] + [side * x for x in range(16, int(X_OUT) + 1, 4)]
    if side < 0: xs = xs[::-1]
    # body: south face, top, north face (vermilion); the foot band proud of it (grey); eave (chestnut); coping (yellow)
    for prof, mat in (([(-HT, -SINK), (-HT, H_BODY), (HT, H_BODY), (HT, -SINK)], 0),
                      ([(-HT - 0.08, -SINK), (-HT - 0.08, H_FOOT), (-HT, H_FOOT)], 1), ([(HT, H_FOOT), (HT + 0.08, H_FOOT), (HT + 0.08, -SINK)], 1),
                      ([(-HT - 0.3, H_BODY - 0.05), (-HT - 0.3, H_BODY + 0.22), (HT + 0.3, H_BODY + 0.22), (HT + 0.3, H_BODY - 0.05)], 3),
                      ([(-HT - 0.32, H_BODY + 0.2), (0.0, H_BODY + 0.78), (HT + 0.32, H_BODY + 0.2)], 2),
                      ([(-0.14, H_BODY + 0.74), (-0.14, H_BODY + 0.98), (0.14, H_BODY + 0.98), (0.14, H_BODY + 0.74)], 2)):
        rows = strip(bm, xs, prof, mat)
        if len(prof) >= 3:
            cap(bm, rows[0], mat, side < 0); cap(bm, rows[-1], mat, side > 0)
bm.normal_update()
for f in bm.faces:                                   # outward: away from the wall's centre line, or up / down
    c = f.calc_center_median()
    if abs(f.normal.x) > 0.9: continue                 # end caps as built
    out = (c.y - YC) if abs(f.normal.y) > abs(f.normal.z) else (1 if f.normal.z > 0 else -1) * (1 if c.z > ground(c.x) else -1)
    if f.normal.y * (c.y - YC) < 0 and abs(f.normal.y) > abs(f.normal.z): f.normal_flip()
    elif abs(f.normal.z) >= abs(f.normal.y) and f.normal.z < 0 and c.z > ground(c.x) + 1: f.normal_flip()
me = bpy.data.meshes.new(NAME); bm.to_mesh(me); bm.free()
for k in SLOTS:
    me.materials.append(bpy.data.materials[k])
uv = me.uv_layers.new(name='Meter')
for p in me.polygons:
    n = p.normal; h, v = DENS[p.material_index]
    for li in p.loop_indices:
        c = me.vertices[me.loops[li].vertex_index].co
        if abs(n.z) >= max(abs(n.x), abs(n.y)): uv.data[li].uv = (c.x * h, c.y * h)
        elif abs(n.x) >= abs(n.y): uv.data[li].uv = (c.y * h, c.z * v)
        else: uv.data[li].uv = (c.x * h, c.z * v)
    p.use_smooth = False
ob = bpy.data.objects.new(NAME, me)
bpy.data.collections['hero'].objects.link(ob)
print(NAME, len(me.vertices), 'verts', len(me.polygons), 'faces')
bpy.ops.wm.save_mainfile(compress=True)
