"""ST02 月牙泉 rounds 5-6: the 鸣月阁 temple compound as simplified massing.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_r5.py
Run after build_st02_crescent.py (levels the COMPOUND terrace), build_st02_oasis.py and
build_st02_r4.py.

Reference: References/ST02_月牙泉/R4_b.jpg. Round 6 re-plan: not a row of halls but a
compact, irregular cluster of three courtyards around a dominant three-tier tower.
* 鸣月阁 tower (replaces the old two-tier pavilion mesh on the same object): stone
  platform, three diminishing red timber tiers (11 / 8.4 / 6.2 m wide), each under a skirt
  roof with upturned corners, a pyramidal top roof and finial; about 23 m overall, roughly
  twice the hall ridges, so it dominates the cluster as in the reference.
* 9 halls on both axes (white plastered walls, red eave band, grey tiled hip or gable
  roofs with upturned corners), covered walkways along the courtyard sides, a compound wall
  stepping around the three courtyards with a gate south of the tower, courtyard paving.
* The lake loses its baked sky emissive (round-4 stand-in). Checked in the browser with an
  environment map (round 6), the lake reflects the page sky without it.
Only silhouette, colour and scale are modelled; no doors, brackets or ridge ornaments.
Re-runnable: every generated object is replaced.
"""
import math, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
import build_st02_crescent as C

GEN = 'YQ02 r5 · '
TX, TY = C.PAV_XY
# dx, dy from the tower, width (along the ridge), depth, eave, ridge, roof, ridge along y
HALLS = [(0, 22, 24, 10, 5.0, 10.0, 'hip', False), (-20, 7, 16, 8, 4.2, 7.6, 'gable', True),
         (20, 5, 18, 8, 4.2, 7.6, 'gable', True),
         (-46, 16, 20, 9, 4.6, 8.6, 'hip', False), (-60, -1, 12, 8, 4.0, 7.2, 'gable', True),
         (-38, -4, 14, 7, 3.8, 6.8, 'gable', False),
         (44, 1, 22, 10, 6.0, 11.0, 'hip', False), (57, 14, 14, 8, 4.0, 7.2, 'gable', True),
         (36, 18, 12, 7, 3.8, 6.8, 'gable', False)]
WALKS = [((-11, 4), (-11, 15)), ((11, 4), (11, 15)), ((-28, 9), (-36, 15)), ((29, 6), (34, 14))]
WALL = [(-70, -10), (-11, -12), (11, -12), (66, -8), (66, 24), (40, 26), (14, 32), (-14, 32), (-34, 26), (-70, 25)]
OVERHANG, UPTURN = 1.6, 0.7


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def ground():
    d = bpy.data.objects[C.DETAIL]
    bm = bmesh.new(); bm.from_mesh(d.data); bm.transform(d.matrix_world)
    t = BVHTree.FromBMesh(bm); bm.free()
    return lambda x, y: t.ray_cast(Vector((x, y, 500)), Vector((0, 0, -1)), 1000)[0].z


def materials():
    roof = P.pbr_material('YQ02 · 灰筒瓦', P.texture_set('grey_roof_tiles', 'YQ02', 512, 512, gamma=1.1),
                          tile_m=3.0, uv='Meter', double_sided=True)
    wall = P.pbr_material('YQ02 · 白灰墙', P.texture_set('white_plaster_02', 'YQ02', 512, 512, tint=(0.93, 0.90, 0.84),
                          tint_mix=0.3), tile_m=1.0, uv='Meter', normal_strength=0.5)
    timber = P.flat_material('YQ02 · 朱红檐枋', (0.24, 0.06, 0.04), rough=0.55)
    pave = P.flat_material('YQ02 · 青石铺地', (0.30, 0.29, 0.27), rough=0.8)
    return roof, wall, timber, pave


class Mesh:
    def __init__(self):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('Meter'); self.M = Matrix.Identity(4)

    def face(self, pts, mat):
        vs = [self.bm.verts.new(self.M @ Vector(p)) for p in pts]
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None
        f.material_index = mat
        n = f.normal
        for loop in f.loops:
            c = loop.vert.co
            if abs(n.z) > 0.6: loop[self.uv].uv = (c.x, c.y)
            elif abs(n.x) > abs(n.y): loop[self.uv].uv = (c.y, c.z)
            else: loop[self.uv].uv = (c.x, c.z)
        return f

    def box(self, x0, y0, z0, x1, y1, z1, mat):
        self.face([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], mat)
        self.face([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], mat)
        self.face([(x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)], mat)
        self.face([(x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1)], mat)
        self.face([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], mat)


def hall(M, cx, cy, w, d, eave, ridge, kind, along_y, z0):
    """Built in a local frame (ridge along x), rotated 90 deg when the ridge runs along y."""
    M.M = Matrix.Translation((cx, cy, 0)) @ Matrix.Rotation(math.pi / 2 if along_y else 0, 4, 'Z')
    x0, x1, y0, y1 = -w / 2, w / 2, -d / 2, d / 2
    M.box(x0, y0, z0 - 0.6, x1, y1, z0 + eave - 0.7, 1)
    M.box(x0 - 0.05, y0 - 0.05, z0 + eave - 0.7, x1 + 0.05, y1 + 0.05, z0 + eave, 2)
    ze = z0 + eave; zr = z0 + ridge; o = OVERHANG
    ex0, ex1, ey0, ey1 = x0 - o, x1 + o, y0 - o, y1 + o
    c00, c10, c11, c01 = (ex0, ey0, ze + UPTURN), (ex1, ey0, ze + UPTURN), (ex1, ey1, ze + UPTURN), (ex0, ey1, ze + UPTURN)
    m00, m10, m11, m01 = (-w * 0.25, ey0, ze), (w * 0.25, ey0, ze), (w * 0.25, ey1, ze), (-w * 0.25, ey1, ze)
    if kind == 'hip':
        rl = max(w - d, 1.0) / 2; r0, r1 = (-rl, 0, zr), (rl, 0, zr)
        M.face([c00, m00, r0], 0); M.face([m00, m10, r1, r0], 0); M.face([m10, c10, r1], 0)
        M.face([c11, m11, r1], 0); M.face([m11, m01, r0, r1], 0); M.face([m01, c01, r0], 0)
        M.face([c10, c11, r1], 0); M.face([c01, c00, r0], 0)
    else:
        r0, r1 = (ex0, 0, zr), (ex1, 0, zr)
        M.face([c00, m00, m10, c10, r1, r0], 0); M.face([c11, m11, m01, c01, r0, r1], 0)
        M.face([(x0, y0, ze), (x0, y1, ze), (x0, 0, zr - 0.3)], 1)
        M.face([(x1, y1, ze), (x1, y0, ze), (x1, 0, zr - 0.3)], 1)
    M.face([(ex0, ey0, ze - 0.05), (ex0, ey1, ze - 0.05), (ex1, ey1, ze - 0.05), (ex1, ey0, ze - 0.05)], 2)
    M.box(r0[0] - 0.3, -0.35, zr - 0.2, r1[0] + 0.3, 0.35, zr + 0.45, 0)
    M.M = Matrix.Identity(4)


def walkway(M, a, b, z):
    """Covered walkway 3 m wide: red posts and beam, low gable roof."""
    ax, ay = a; bx, by = b; L = math.hypot(bx - ax, by - ay)
    M.M = Matrix.Translation(((ax + bx) / 2, (ay + by) / 2, 0)) @ Matrix.Rotation(math.atan2(by - ay, bx - ax), 4, 'Z')
    M.box(-L / 2, -1.5, z + 2.4, L / 2, 1.5, z + 2.9, 2)
    for s in (-1, 1):
        M.face([(-L / 2 - 0.5, s * 2.2, z + 2.9), (L / 2 + 0.5, s * 2.2, z + 2.9), (L / 2 + 0.5, 0, z + 4.0), (-L / 2 - 0.5, 0, z + 4.0)], 0)
    n = max(1, int(L // 3))
    for t in range(n + 1):
        x = -L / 2 + t * L / n
        for s in (-1, 1):
            M.box(x - 0.15, s * 1.4 - 0.15, z, x + 0.15, s * 1.4 + 0.15, z + 2.4, 2)
    M.M = Matrix.Identity(4)


def tower():
    """Three-tier 鸣月阁 in its own mesh, origin at the platform base (tower centre)."""
    M = Mesh()
    M.box(-7.5, -7.5, -1.0, 7.5, 7.5, 1.2, 1)                                   # stone platform
    z = 1.2
    tiers = [(5.5, 5.0, 2.2), (4.2, 3.6, 1.9), (3.1, 3.0, 1.7)]                # half-width, body height, eave overhang
    for i, (a, h, o) in enumerate(tiers):
        M.box(-a, -a, z, a, a, z + h, 2)                                       # red timber body
        M.box(-a - 0.02, -a - 0.02, z + 0.15, a + 0.02, a + 0.02, z + h * 0.55, 1)   # pale lattice band
        ze = z + h; e = a + o
        last = i + 1 == len(tiers)
        top = ze + (4.7 if last else 1.6)
        c = [(e, -e), (e, e), (-e, e), (-e, -e)]
        lo = [(x, y, ze + UPTURN * 1.4) for x, y in c]                         # upturned eave corners
        mid = [((c[k][0] + c[(k + 1) % 4][0]) / 2, (c[k][1] + c[(k + 1) % 4][1]) / 2, ze) for k in range(4)]
        if not last:
            nxt = tiers[i + 1][0]
            hi = [(x * nxt / e, y * nxt / e, top) for x, y in c]
            for k in range(4):
                j = (k + 1) % 4
                hm = ((hi[k][0] + hi[j][0]) / 2, (hi[k][1] + hi[j][1]) / 2, top)
                M.face([lo[k], mid[k], hm, hi[k]], 0); M.face([mid[k], lo[j], hi[j], hm], 0)
        else:
            apex = (0, 0, top)
            for k in range(4):
                j = (k + 1) % 4
                M.face([lo[k], mid[k], apex], 0); M.face([mid[k], lo[j], apex], 0)
            M.box(-0.25, -0.25, top - 0.3, 0.25, 0.25, top + 1.6, 2)          # finial
        M.face([(-e, -e, ze - 0.05), (-e, e, ze - 0.05), (e, e, ze - 0.05), (e, -e, ze - 0.05)], 2)   # soffit
        z = top
    bmesh.ops.remove_doubles(M.bm, verts=M.bm.verts, dist=0.005)
    me = bpy.data.meshes.new(GEN + '鸣月阁三层楼阁'); M.bm.to_mesh(me); M.bm.free()
    print('ST02 tower: %.1f m to the finial' % (z + 1.6))
    return me


def wall(M, z_at):
    """Compound wall stepping around the three courtyards; gate gap south of the tower."""
    pts = [(TX + x, TY + y) for x, y in WALL]
    segs = [(pts[k], pts[(k + 1) % len(pts)]) for k in range(len(pts)) if k != 1]
    for (ax, ay), (bx, by) in segs:
        L = math.hypot(bx - ax, by - ay); n = max(1, int(L / 4)); dx, dy = (bx - ax) / L, (by - ay) / L; nx, ny = -dy, dx
        prev = None
        for k in range(n + 1):
            px, py = ax + dx * L * k / n, ay + dy * L * k / n; z = z_at(px, py)
            ring = [(px + nx * s * 0.3, py + ny * s * 0.3, z + h) for s, h in ((-1, -0.5), (1, -0.5), (1, 2.6), (-1, 2.6))]
            cop = [(px + nx * s * 0.55, py + ny * s * 0.55, z + h) for s, h in ((-1, 2.6), (1, 2.6), (1, 2.95), (-1, 2.95))]
            if prev:
                pr, pc = prev
                M.face([pr[0], ring[0], ring[3], pr[3]], 1); M.face([ring[1], pr[1], pr[2], ring[2]], 1)
                M.face([pc[0], cop[0], cop[3], pc[3]], 0); M.face([cop[1], pc[1], pc[2], cop[2]], 0)
                M.face([pc[3], cop[3], cop[2], pc[2]], 0)
            prev = (ring, cop)
    return pts


def inside(poly, x, y):
    c = False; j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]; xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi: c = not c
        j = i
    return c


def paving(poly, z_at, pave):
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter')
    xs = [p[0] for p in poly]; ys = [p[1] for p in poly]; g = {}
    for i in range(int((max(xs) - min(xs)) / 4) + 1):
        for j in range(int((max(ys) - min(ys)) / 4) + 1):
            x, y = min(xs) + 4 * i, min(ys) + 4 * j
            if inside(poly, x, y): g[i, j] = bm.verts.new((x, y, z_at(x, y) + 0.05))
    for (i, j) in list(g):
        q = [g.get(k) for k in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
        if all(q):
            f = bm.faces.new(q)
            for l in f.loops: l[uv].uv = (l.vert.co.x, l.vert.co.y)
    pm = bpy.data.meshes.new(GEN + '庭院铺地'); bm.to_mesh(pm); bm.free(); pm.materials.append(pave)
    po = bpy.data.objects.new(GEN + '庭院铺地', pm); bpy.data.collections['hero'].objects.link(po); po['max_lod'] = 1


def main():
    clear()
    roof, wallm, timber, pave = materials()
    z_at = ground()
    M = Mesh()
    for dx, dy, w, d, eave, ridge, kind, ay in HALLS:
        hall(M, TX + dx, TY + dy, w, d, eave, ridge, kind, ay, z_at(TX + dx, TY + dy))
    for a, b in WALKS:
        walkway(M, (TX + a[0], TY + a[1]), (TX + b[0], TY + b[1]), z_at(TX + (a[0] + b[0]) / 2, TY + (a[1] + b[1]) / 2))
    poly = wall(M, z_at)
    bmesh.ops.recalc_face_normals(M.bm, faces=M.bm.faces)
    me = bpy.data.meshes.new(GEN + '鸣月阁殿宇'); M.bm.to_mesh(me); M.bm.free()
    for m in (roof, wallm, timber): me.materials.append(m)
    o = bpy.data.objects.new(GEN + '鸣月阁殿宇', me); bpy.data.collections['hero'].objects.link(o)
    # the tower replaces the old pavilion mesh on the same object (lantern and props keep working)
    pav = bpy.data.objects['泉畔木楼 · 两层攒檐']
    if 'round6_mesh' not in pav:
        pav['round6_mesh'] = pav.data.name; pav.data.use_fake_user = True
    tm = tower()
    for m in (roof, wallm, timber): tm.materials.append(m)
    pav.data = tm; pav.scale = (1, 1, 1); pav.rotation_euler = (0, 0, 0)
    pav.location = (TX, TY, z_at(TX, TY))
    for l in [x for x in bpy.data.objects if x.name.startswith('Pavilion lantern')]:
        l.location = (TX, TY - 9.0, z_at(TX, TY) + 4.0)
    paving(poly, z_at, pave)
    m = bpy.data.materials['ST02 · 月牙泉水体']
    for k in ('gltf_emissive_image', 'gltf_emissive_strength'):
        if k in m: del m[k]
    print('ST02 compound: %d halls, %d walkways, %d tris' % (len(HALLS), len(WALKS), sum(len(p.vertices) - 2 for p in me.polygons)))
    bpy.ops.wm.save_mainfile(compress=True)


main()
