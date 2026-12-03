"""Stage 2 road surface for one station file.

blender -b --factory-startup stations/ST05_南京/ST05.blend -P tools/build_road_surface.py

* Asphalt carriageway faces get 'ROAD · 乡道沥青' (Asphalt 02 scan, 3 m tile, Meter UV).
* Road verges get 'ROAD · 砂砾路肩' (Gravelly Sand scan) instead of the flat brown strip.
* Lane markings are generated as real geometry along each 'STaa_STbb · station
  centreline' guide: solid edge lines 0.15 m wide set 0.25 m in from each edge and a
  4 m / 6 m dashed centre line, ray-cast onto the road surface and lifted 2 cm.
  They live in the station's road collection as 'ROAD markings · <route>' so the
  exporter ships them with LOD0/LOD1 like any other road mesh.
Re-running replaces the previous markings.
"""
import math, re, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

WIDTH = 5.5          # carriageway width from world_manifest (rural_v1)
EDGE_IN, EDGE_W = 0.25, 0.15
DASH, GAP, CENTRE_W = 4.0, 6.0, 0.12
LIFT = 0.02


def materials():
    asphalt = P.pbr_material('ROAD · 乡道沥青', P.texture_set('asphalt_02', 'ROAD', 1024, 512, gamma=0.9),
                             tile_m=3.0, uv='Meter')
    verge = P.pbr_material('ROAD · 砂砾路肩', P.texture_set('gravelly_sand', 'ROAD', 512, 512,
                           tint=(0.70, 0.62, 0.50), tint_mix=0.3), tile_m=2.48, uv='Meter')
    paint = P.flat_material('ROAD · 白色标线', (0.80, 0.80, 0.76), rough=0.55)
    return asphalt, verge, paint


def polyline(o):
    sp = o.data.splines[0]
    return [o.matrix_world @ Vector(p.co[:3]) for p in sp.points]


def resample(pts, step):
    out, carry = [pts[0]], 0.0
    for a, b in zip(pts, pts[1:]):
        seg = (b - a); L = seg.length
        t = step - carry
        while t <= L:
            out.append(a + seg * (t / L)); t += step
        carry = L - (t - step)
    return out


def road_bvh(objs):
    bm = bmesh.new()
    for o in objs:
        tmp = bmesh.new(); tmp.from_mesh(o.data); tmp.transform(o.matrix_world)
        me = bpy.data.meshes.new('_tmp'); tmp.to_mesh(me); tmp.free()
        bm.from_mesh(me); bpy.data.meshes.remove(me)
    bvh = BVHTree.FromBMesh(bm); bm.free()
    return bvh


def drop(bvh, p):
    hit = bvh.ray_cast(p + Vector((0, 0, 30)), Vector((0, 0, -1)), 80)
    return None if hit[0] is None else hit[0] + Vector((0, 0, LIFT))


def strip(bm, bvh, pts, offset, width):
    """Quad strip parallel to pts at lateral offset; breaks wherever the road is missing."""
    prev = None
    n = len(pts)
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]); d.z = 0
        if d.length == 0:
            continue
        side = Vector((-d.y, d.x, 0)).normalized()
        a = drop(bvh, p + side * (offset - width / 2)); b = drop(bvh, p + side * (offset + width / 2))
        if a is None or b is None:
            prev = None; continue
        cur = (bm.verts.new(a), bm.verts.new(b))
        if prev:
            bm.faces.new((prev[0], prev[1], cur[1], cur[0]))
        prev = cur


def main():
    asphalt, verge, paint = materials()
    road = bpy.data.collections['road']
    surfaces = []
    for o in list(road.objects):
        if o.type != 'MESH':
            continue
        if o.name.startswith('ROAD markings'):
            bpy.data.objects.remove(o); continue
        for s in o.material_slots:
            if not s.material:
                continue
            if s.material.name.startswith(('PBR / asphalt', 'ROAD · 乡道沥青')):
                s.material = asphalt
                if o not in surfaces:
                    surfaces.append(o)
            elif s.material.name.startswith(('PBR / gravel / mid', 'ROAD · 砂砾路肩')) and o.name.startswith('Road verge'):
                s.material = verge
    made = 0
    for cl in [o for o in bpy.data.objects if o.name.endswith('station centreline') and o.type == 'CURVE']:
        a, b = re.findall(r'ST(\d\d)', cl.name)[:2]
        mine = [o for o in surfaces if o.name.startswith(f'{a}—{b}') or o.name.startswith(f'{b}—{a}')]
        if not mine:
            continue
        bvh = road_bvh(mine)
        pts = resample(polyline(cl), 0.5)
        bm = bmesh.new()
        half = WIDTH / 2 - EDGE_IN - EDGE_W / 2
        strip(bm, bvh, pts, -half, EDGE_W)
        strip(bm, bvh, pts, half, EDGE_W)
        per = int(DASH / 0.5)
        cyc = int((DASH + GAP) / 0.5)
        for k in range(0, len(pts), cyc):
            strip(bm, bvh, pts[k:k + per + 1], 0.0, CENTRE_W)
        if not bm.faces:
            bm.free(); continue
        me = bpy.data.meshes.new(f'ROAD markings · {a}—{b}')
        bm.to_mesh(me); bm.free()
        uv = me.uv_layers.new(name='Meter')
        for l in me.loops:
            co = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (co.x, co.y)
        me.materials.append(paint)
        ob = bpy.data.objects.new(me.name, me); road.objects.link(ob)
        ob['max_lod'] = 1          # markings drop out of the far (LOD2) tier
        made += 1
        print('ROAD markings', me.name, len(me.polygons), 'faces')
    print('ROAD surfaces', [o.name for o in surfaces], 'marking objects', made)
    bpy.ops.wm.save_mainfile(compress=True)


main()
