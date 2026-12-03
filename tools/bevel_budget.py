"""Bring Bevel modifiers inside the triangle budget of scale_reference.md.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/bevel_budget.py [-- --dry]

Stage-1 props and heroes carry 2-segment Bevel modifiers that the exporter applies,
multiplying triangles 8-17x (Shanghai Tower: 9.5k faces -> 163k triangles at 3 km).
* Objects whose nearest bounding-box point is > FAR_M from every camera of the
  station lose the Bevel (sub-pixel there); Weighted Normal stays.
* Objects MID_M-FAR_M away, and closer ones above NEAR_CAP triangles, drop to 1 segment.
* Long structures (> LONG_M diagonal: embankments, pole lines) lose the Bevel:
  nearly all of their length is far from the camera.
* Objects > MID_M away that no station camera frames lose the Bevel.
* Skyline meshes > DISTANT_M away with > DISTANT_TRIS triangles get a Decimate
  (collapse, DISTANT_RATIO) named 'Distant budget'.
Prints before/after evaluated triangle counts; --dry reports without saving.
"""
import sys
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

FAR_M = 150.0
NEAR_CAP = 30000
MID_M = 15.0
DISTANT_M, DISTANT_TRIS, DISTANT_RATIO = 500.0, 10000, 0.35
LONG_M = 100.0
dry = '--dry' in sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else False


def tris(o):
    dg = bpy.context.evaluated_depsgraph_get()
    e = o.evaluated_get(dg)
    me = e.to_mesh()
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    e.to_mesh_clear()
    return n


def nearest(o, cams):
    corners = [o.matrix_world @ Vector(c) for c in o.bound_box]
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    best = float('inf')
    for c in cams:
        q = Vector((min(max(c.x, lo.x), hi.x), min(max(c.y, lo.y), hi.y), min(max(c.z, lo.z), hi.z)))
        best = min(best, (q - c).length)
    return best


cam_objs = [o for o in bpy.data.objects
            if o.type == 'CAMERA' and not o.library and o.matrix_world.translation.length < 5000]
cams = [o.matrix_world.translation.copy() for o in cam_objs]


def framed(o):
    sc = bpy.context.scene
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    for c in cam_objs:
        v = [world_to_camera_view(sc, c, p) for p in pts]
        if all(q.z > 0 for q in v) or any(q.z > 0 for q in v):
            xs = [q.x for q in v if q.z > 0]; ys = [q.y for q in v if q.z > 0]
            if xs and max(xs) >= 0 and min(xs) <= 1 and max(ys) >= 0 and min(ys) <= 1:
                return True
    return False
total0 = total1 = 0
for o in bpy.data.objects:
    if o.type != 'MESH' or o.library:
        continue
    if o.name.startswith('tile_') or o.get('grid_m') or o.get('terrain_phase') or o.get('distribution'):
        # terrain and scatter stay exact (heightmaps, tile seams); undo any earlier decimation
        if 'Distant budget' in o.modifiers:
            o.modifiers.remove(o.modifiers['Distant budget']); print(f'BEVEL {o.name}: terrain, decimation removed')
        continue
    bev = [m for m in o.modifiers if m.type == 'BEVEL']
    if not bev:
        if nearest(o, cams) > DISTANT_M and 'Distant budget' not in o.modifiers and tris(o) > DISTANT_TRIS:
            b0 = tris(o)
            dm = o.modifiers.new('Distant budget', 'DECIMATE'); dm.ratio = DISTANT_RATIO
            print(f'BEVEL {o.name}: distant, {b0} -> {tris(o)} tris (decimated)')
        continue
    before = tris(o)
    d = nearest(o, cams)
    action = None
    if d > FAR_M or o.dimensions.length > LONG_M or (d > MID_M and not framed(o)):
        for m in bev:
            o.modifiers.remove(m)
        action = 'removed'
        if d > DISTANT_M and tris(o) > DISTANT_TRIS:
            dm = o.modifiers.new('Distant budget', 'DECIMATE'); dm.ratio = DISTANT_RATIO
            action = 'removed + decimated'
    elif (d > MID_M or before > NEAR_CAP) and any(m.segments > 1 for m in bev):
        for m in bev:
            m.segments = 1
        action = 'segments=1'
    after = tris(o) if action else before
    total0 += before; total1 += after
    if action:
        print(f'BEVEL {o.name}: {d:.0f} m, {before} -> {after} tris ({action})')
print(f'BEVEL total evaluated tris on bevelled objects: {total0} -> {total1}')
if not dry:
    bpy.ops.wm.save_mainfile(compress=True)
