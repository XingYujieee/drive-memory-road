"""ST06 吉萨 round 8: a causeway across the Nile instead of the clay bridge; no balloon.

blender -b --factory-startup stations/ST06_吉萨/ST06.blend -P tools/build_st06_r8.py

* '绿洲低水桥 · 梁板、桥墩与扶栏' (stage-1 low bridge: an untextured granite/wood deck with two thin
  rails, 121 m) carried the 02-06 road over the Nile 1.9 m above the water. It is replaced by a
  causeway along the same route line: a rock-armoured embankment (1:1.5 riprap slopes from the
  crest down to 2.5 m below the water, large sandstone blocks), a dark wet band 0.9 m deep at the
  waterline, a 5.5 m asphalt carriageway with 0.3 m concrete kerbs, gravel verges and a steel
  W-beam guardrail on posts every 4 m on both sides.
* '尼罗河热气球' (a Luxor-style hot-air balloon hanging 70 m over the west bank, 66 m from the road)
  is removed: balloons fly at Luxor, not over Giza, and in a still frame it read as a stray object.
Both old meshes are kept with fake users. Re-runnable.
"""
import json, math, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

D = Path(__file__).resolve().parents[1]
GEN = 'GZ06 r8 · '
ORG = Vector((-642.0, -799.0, 0.0))
WATER, BED = 39.0, 36.5
X_RANGE = (-250.0, -70.0)            # station-local x span of the crossing (river -270 .. -44, banks rise past it)

for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
    me = o.data; bpy.data.objects.remove(o)
    if me and me.users == 0: bpy.data.meshes.remove(me)
for nm in ('绿洲低水桥 · 梁板、桥墩与扶栏', '尼罗河热气球'):
    o = bpy.data.objects.get(nm)
    if o: o.data.use_fake_user = True; bpy.data.objects.remove(o); print('ST06 r8: removed', nm)

route = [r for r in json.load(open(D / 'export/routes.json')) if r['id'] == 'ST02_ST06'][0]
pts = [Vector(p) - ORG for p in route['points']]
pts = [p for p in pts if X_RANGE[0] <= p.x <= X_RANGE[1]]
pts.sort(key=lambda p: p.x)

asphalt = bpy.data.materials.get('ROAD · 乡道沥青')
verge = bpy.data.materials.get('ROAD · 砂砾路肩')
riprap = P.pbr_material('GZ06 · 护岸块石', P.texture_set('large_sandstone_blocks', 'GZ06', 512, 512, tint=(0.78, 0.72, 0.62), tint_mix=0.35),
                        tile_m=2.5, uv='Meter', normal_strength=1.4)
wet = P.pbr_material('GZ06 · 护岸水位线', P.texture_set('large_sandstone_blocks', 'GZ06w', 512, 512, tint=(0.30, 0.28, 0.24), tint_mix=0.7, gamma=1.4),
                     tile_m=2.5, uv='Meter', normal_strength=1.4)
kerb = P.flat_material('GZ06 · 路缘混凝土', (0.52, 0.50, 0.46), rough=0.8)
steel = P.flat_material('GZ06 · 波形护栏', (0.62, 0.63, 0.64), rough=0.35, metal=0.9)
MATS = [asphalt, verge, kerb, riprap, wet, steel]

bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter')
def quad(a, b, c, d, mat, along0, along1, w0=0.0, w1=1.0):
    """UV in metres: u along the route, v across the section (slope length on the embankment)"""
    f = bm.faces.new([bm.verts.new(v) for v in (a, b, c, d)]); f.material_index = mat
    for loop, st in zip(f.loops, ((along0, w0), (along1, w0), (along1, w1), (along0, w1))): loop[uv].uv = st
    return f
# cross-section, one side (offset m, height relative to the road line, material of the strip outward)
z0 = pts[0].z
reach = 3.9 + 1.5 * (z0 - 0.05 - BED)
wet_hi, wet_lo = WATER + 0.5, WATER - 0.4
def off_at(z): return 3.9 + 1.5 * (z0 - 0.05 - z)
PROFILE = [(0.0, 0.0, 0), (2.75, 0.0, 2), (2.75, 0.15, 2), (3.05, 0.15, 1), (3.05, 0.05, 1), (3.9, -0.05, 3),
           (off_at(wet_hi), wet_hi - z0, 4), (off_at(wet_lo), wet_lo - z0, 3), (reach, BED - z0, None)]
along = 0
for i in range(len(pts) - 1):
    p, q = pts[i], pts[i + 1]
    seg = (q - p); L = seg.length; d = seg.normalized(); n = Vector((-d.y, d.x, 0))
    for side in (1, -1):
        for j in range(len(PROFILE) - 1):
            (o0, h0, m), (o1, h1, _) = PROFILE[j], PROFILE[j + 1]
            a = p + n * side * o0 + Vector((0, 0, h0)); b = q + n * side * o0 + Vector((0, 0, h0))
            c = q + n * side * o1 + Vector((0, 0, h1)); e = p + n * side * o1 + Vector((0, 0, h1))
            w0 = sum(math.hypot(PROFILE[k + 1][0] - PROFILE[k][0], PROFILE[k + 1][1] - PROFILE[k][1]) for k in range(j))
            f = quad(a, b, c, e, m, along, along + L, w0, w0 + math.hypot(o1 - o0, h1 - h0))
            if side < 0: f.normal_flip()
        # W-beam guardrail: a 0.31 m strip on posts, 0.75 m high, 3.45 m out
        for t in range(int(L // 4) + 1):
            c = p + d * min(t * 4, L) + n * side * 3.45
            bmesh.ops.create_cube(bm, size=1, matrix=__import__('mathutils').Matrix.LocRotScale(c + Vector((0, 0, 0.45)), None, Vector((0.12, 0.12, 0.9))))
            for f in bm.faces[-6:]: f.material_index = 5
        a = p + n * side * 3.4 + Vector((0, 0, 0.6)); b = q + n * side * 3.4 + Vector((0, 0, 0.6))
        f = quad(a, b, b + Vector((0, 0, 0.31)), a + Vector((0, 0, 0.31)), 5, along, along + L, 0, 0.31)
        if side < 0: f.normal_flip()
    along += L
bm.normal_update()
me = bpy.data.meshes.new(GEN + '尼罗河过河堤道'); bm.to_mesh(me); bm.free()
for m in MATS: me.materials.append(m)
ob = bpy.data.objects.new(GEN + '尼罗河过河堤道', me); bpy.data.collections['props'].objects.link(ob)
print('ST06 r8: causeway %.0f m over %d route points, embankment reach %.1f m each side' % (along, len(pts), reach))
bpy.ops.wm.save_mainfile(compress=True)
