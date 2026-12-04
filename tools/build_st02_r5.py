"""ST02 月牙泉 round 5: the 鸣月阁 temple compound as simplified massing.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_r5.py
Run after build_st02_crescent.py (which levels the COMPOUND terrace), build_st02_oasis.py
and build_st02_r4.py (which scales the tower).

Reference: References/ST02_月牙泉/R4_b.jpg. The real complex is a slender three-tier tower
among low single-storey halls (white plastered walls, dark red timber eave band, grey tiled
hip and gable roofs with upturned corners), inside a white compound wall, with paved
courtyards. Here: 7 halls, a compound wall with a grey tile coping, and courtyard paving.
Only silhouette, colour and scale are modelled; no doors, brackets or ridge ornaments.
Re-runnable: every generated object is replaced.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
import build_st02_crescent as C

GEN = 'YQ02 r5 · '
# cx, cy, width (x), depth (y), eave height, ridge height, roof type
HALLS = [(-62, 188, 22, 10, 5.0, 9.0, 'hip'), (-88, 195, 14, 9, 4.4, 7.8, 'gable'),
         (4, 188, 24, 10, 5.4, 9.6, 'hip'), (29, 196, 16, 9, 4.4, 7.8, 'gable'),
         (-30, 216, 28, 11, 6.0, 11.5, 'hip'), (-52, 205, 10, 8, 4.0, 7.0, 'gable'),
         (-8, 205, 10, 8, 4.0, 7.0, 'gable')]
OVERHANG, UPTURN = 1.6, 0.7


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def ground():
    me = bpy.data.objects[C.DETAIL].data
    bm = bmesh.new(); bm.from_mesh(me); bm.transform(bpy.data.objects[C.DETAIL].matrix_world)
    t = BVHTree.FromBMesh(bm); bm.free()
    return lambda x, y: t.ray_cast(Vector((x, y, 500)), Vector((0, 0, -1)), 1000)[0].z


def materials():
    roof = P.pbr_material('YQ02 · 灰筒瓦', P.texture_set('grey_roof_tiles', 'YQ02', 512, 512, gamma=1.1), tile_m=3.0, uv='Meter', double_sided=True)
    wall = P.pbr_material('YQ02 · 白灰墙', P.texture_set('white_plaster_02', 'YQ02', 512, 512, tint=(0.93, 0.90, 0.84), tint_mix=0.3),
                          tile_m=1.0, uv='Meter', normal_strength=0.5)
    timber = P.flat_material('YQ02 · 朱红檐枋', (0.24, 0.06, 0.04), rough=0.55)
    pave = P.flat_material('YQ02 · 青石铺地', (0.30, 0.29, 0.27), rough=0.8)
    return roof, wall, timber, pave


class Mesh:
    def __init__(self):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('Meter')

    def face(self, pts, mat):
        vs = [self.bm.verts.new(p) for p in pts]
        f = self.bm.faces.new(vs); f.material_index = mat
        n = f.normal
        for loop in f.loops:
            c = loop.vert.co
            if abs(n.z) > 0.6:
                loop[self.uv].uv = (c.x, c.y)
            elif abs(n.x) > abs(n.y):
                loop[self.uv].uv = (c.y, c.z)
            else:
                loop[self.uv].uv = (c.x, c.z)
        return f

    def box(self, x0, y0, z0, x1, y1, z1, mat):
        P_ = lambda x, y, z: (x, y, z)
        self.face([P_(x0, y0, z0), P_(x1, y0, z0), P_(x1, y0, z1), P_(x0, y0, z1)], mat)
        self.face([P_(x1, y0, z0), P_(x1, y1, z0), P_(x1, y1, z1), P_(x1, y0, z1)], mat)
        self.face([P_(x1, y1, z0), P_(x0, y1, z0), P_(x0, y1, z1), P_(x1, y1, z1)], mat)
        self.face([P_(x0, y1, z0), P_(x0, y0, z0), P_(x0, y0, z1), P_(x0, y1, z1)], mat)
        self.face([P_(x0, y0, z1), P_(x1, y0, z1), P_(x1, y1, z1), P_(x0, y1, z1)], mat)


def hall(M, cx, cy, w, d, eave, ridge, kind, z0):
    x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
    M.box(x0, y0, z0 - 0.6, x1, y1, z0 + eave - 0.7, 1)                        # plastered walls
    M.box(x0 - 0.05, y0 - 0.05, z0 + eave - 0.7, x1 + 0.05, y1 + 0.05, z0 + eave, 2)   # red timber eave band
    ze = z0 + eave; zr = z0 + ridge; o = OVERHANG
    ex0, ex1, ey0, ey1 = x0 - o, x1 + o, y0 - o, y1 + o
    up = lambda x, y, z: (x, y, z + UPTURN)                                     # upturned eave corners
    c00, c10, c11, c01 = up(ex0, ey0, ze), up(ex1, ey0, ze), up(ex1, ey1, ze), up(ex0, ey1, ze)
    m00, m10, m11, m01 = (cx - w * 0.25, ey0, ze), (cx + w * 0.25, ey0, ze), (cx + w * 0.25, ey1, ze), (cx - w * 0.25, ey1, ze)
    if kind == 'hip':
        rl = max(w - d, 1.0) / 2
        r0, r1 = (cx - rl, cy, zr), (cx + rl, cy, zr)
        M.face([c00, m00, r0], 0)
        M.face([m00, m10, r1, r0], 0); M.face([m10, c10, r1], 0)
        M.face([c11, m11, r1], 0); M.face([m11, m01, r0, r1], 0); M.face([m01, c01, r0], 0)
        M.face([c10, c11, r1], 0); M.face([c01, c00, r0], 0)
    else:
        r0, r1 = (ex0, cy, zr), (ex1, cy, zr)
        M.face([c00, m00, m10, c10, r1, r0], 0)
        M.face([c11, m11, m01, c01, r0, r1], 0)
        M.face([(x0, y0, ze), (x0, y1, ze), (x0, cy, zr - 0.3)], 1)            # gable ends
        M.face([(x1, y1, ze), (x1, y0, ze), (x1, cy, zr - 0.3)], 1)
    M.face([(ex0, ey0, ze - 0.05), (ex0, ey1, ze - 0.05), (ex1, ey1, ze - 0.05), (ex1, ey0, ze - 0.05)], 2)   # soffit
    M.box(r0[0] - 0.3, cy - 0.35, zr - 0.2, r1[0] + 0.3, cy + 0.35, zr + 0.45, 0)   # ridge roll


def wall(M, z_at):
    """Continuous compound wall following the terrace: 0.6 m thick, 2.6 m high, tile coping."""
    x0, y0, x1, y1 = C.COMPOUND
    segs = [((x0, y0), (C.PAV_XY[0] - 12, y0)), ((C.PAV_XY[0] + 12, y0), (x1, y0)),
            ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]
    for (ax, ay), (bx, by) in segs:
        L = math.hypot(bx - ax, by - ay); n = max(1, int(L / 4))
        dx, dy = (bx - ax) / L, (by - ay) / L; nx, ny = -dy, dx
        prev = None
        for k in range(n + 1):
            px, py = ax + dx * L * k / n, ay + dy * L * k / n
            z = z_at(px, py)
            ring = [(px + nx * s * 0.3, py + ny * s * 0.3, z + h) for s, h in ((-1, -0.5), (1, -0.5), (1, 2.6), (-1, 2.6))]
            cop = [(px + nx * s * 0.55, py + ny * s * 0.55, z + h) for s, h in ((-1, 2.6), (1, 2.6), (1, 2.95), (-1, 2.95))]
            if prev:
                pr, pc = prev
                M.face([pr[0], ring[0], ring[3], pr[3]], 1); M.face([ring[1], pr[1], pr[2], ring[2]], 1)
                M.face([pc[0], cop[0], cop[3], pc[3]], 0); M.face([cop[1], pc[1], pc[2], cop[2]], 0)
                M.face([pc[3], cop[3], cop[2], pc[2]], 0)
            prev = (ring, cop)


def main():
    clear()
    roof, wallm, timber, pave = materials()
    z_at = ground()
    M = Mesh()
    for cx, cy, w, d, eave, ridge, kind in HALLS:
        hall(M, cx, cy, w, d, eave, ridge, kind, z_at(cx, cy))
    wall(M, z_at)
    bmesh.ops.recalc_face_normals(M.bm, faces=M.bm.faces)
    me = bpy.data.meshes.new(GEN + '鸣月阁殿宇'); M.bm.to_mesh(me); M.bm.free()
    for m in (roof, wallm, timber): me.materials.append(m)
    o = bpy.data.objects.new(GEN + '鸣月阁殿宇', me); bpy.data.collections['hero'].objects.link(o)
    # courtyard paving, draped 5 cm over the terrace
    x0, y0, x1, y1 = C.COMPOUND
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter'); g = {}
    nx, ny = int((x1 - x0) / 4), int((y1 - y0) / 4)
    for i in range(nx + 1):
        for j in range(ny + 1):
            x, y = x0 + (x1 - x0) * i / nx, y0 + (y1 - y0) * j / ny
            g[i, j] = bm.verts.new((x, y, z_at(x, y) + 0.05))
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new((g[i, j], g[i + 1, j], g[i + 1, j + 1], g[i, j + 1]))
            for l in f.loops: l[uv].uv = (l.vert.co.x, l.vert.co.y)
    pm = bpy.data.meshes.new(GEN + '庭院铺地'); bm.to_mesh(pm); bm.free(); pm.materials.append(pave)
    po = bpy.data.objects.new(GEN + '庭院铺地', pm); bpy.data.collections['hero'].objects.link(po); po['max_lod'] = 1
    print('ST02 compound: %d halls, %d tris' % (len(HALLS), sum(len(p.vertices) - 2 for p in me.polygons)))
    bpy.ops.wm.save_mainfile(compress=True)


main()
