"""ST07 上海 round 5: a denser Lujiazui, the convention-centre globes, lights by time of day.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07_r5.py
Run after tools/build_st07_r4.py (facade materials, supertall positions).

* Infill: 30 towers (90-260 m) in the band behind the riverside cluster and around the
  three supertalls, so the skyline is a continuous mass as in References/ST07_上海/R4_a/b.
  Each is a box with a 0-2 step setback crown, using the 12 filler facade materials.
  Placed by rejection: at least 22 m clear of every existing tower footprint.
* 上海国际会议中心: the two glass globes (50 m and 38 m) on a 24 m podium by the river,
  north of the Oriental Pearl.
* Lit windows by phase: every SH07 facade gets 'dusk_emission' (its tuned dusk strength);
  shared/solar_clock.py scales it 0.4 / 0 / 1 / 3.2 for dawn / noon / dusk / night.
Re-runnable: generated objects are replaced.
"""
import math, random
import bpy, bmesh
from mathutils import Vector

GEN = 'SH07 r5 · '


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def footprints():
    fp = []
    for o in bpy.data.objects:
        if o.library or o.type != 'MESH' or o.name.startswith(GEN): continue
        if any(k in o.name for k in ('陆家嘴', '上海中心', '金茂', '环球', '东方明珠 · 468', '浦东滨江低层')):
            c = o.matrix_world.translation; d = o.dimensions
            fp.append((c.x, c.y, max(d.x, d.y) / 2))
    return fp


def tower_mesh(name, w, d, h, steps, rng):
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter')
    z = 0.0; segs = [(w, d, h * (0.78 if steps else 1.0))]
    for k in range(steps):
        f = rng.uniform(0.7, 0.85); segs.append((segs[-1][0] * f, segs[-1][1] * f, h * (0.12 if k == 0 else 0.10)))
    for (sw, sd, sh) in segs:
        x0, x1, y0, y1 = -sw / 2, sw / 2, -sd / 2, sd / 2
        v = [bm.verts.new(p) for p in [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z),
                                         (x0, y0, z + sh), (x1, y0, z + sh), (x1, y1, z + sh), (x0, y1, z + sh)]]
        for idx in [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]:
            f = bm.faces.new([v[i] for i in idx])
            for l in f.loops:
                c = l.vert.co
                l[uv].uv = (c.x + c.y if idx != (4, 5, 6, 7) else c.x, c.z if idx != (4, 5, 6, 7) else c.y)
        z += sh
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    return me


def infill(fp):
    rng = random.Random(5707)
    mats = sorted([m for m in bpy.data.materials if m.name.startswith('SH07 · 楼群立面')], key=lambda m: m.name)
    coll = bpy.data.collections['hero']
    made = 0; tries = 0
    while made < 30 and tries < 4000:
        tries += 1
        x, y = rng.uniform(860, 1110), rng.uniform(-330, 260)
        if rng.random() < 0.35: x = rng.uniform(640, 860)              # some in the gaps of the front band
        w, d = rng.uniform(28, 46), rng.uniform(26, 44)
        r = max(w, d) / 2
        if any(math.hypot(x - fx, y - fy) < r + fr + 22 for fx, fy, fr in fp): continue
        h = rng.choice([rng.uniform(90, 160), rng.uniform(160, 260)])
        me = tower_mesh(f'{GEN}tower {made:02d}', w, d, h, rng.choice([0, 1, 1, 2]), rng)
        me.materials.append(rng.choice(mats))
        o = bpy.data.objects.new(f'{GEN}陆家嘴填充楼 {made:02d}', me); coll.objects.link(o)
        o.location = (x, y, 38.0); o.rotation_euler.z = rng.choice([0, 0, math.radians(rng.uniform(-20, 20))])
        fp.append((x, y, r)); made += 1
    print('ST07 infill towers', made)


def convention(fp):
    glass = bpy.data.materials['SH07 · 上海中心双层玻璃']
    stone = bpy.data.materials['SH07 · 楼群立面 stone 0']
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter')
    x, y = 532.0, 112.0
    v = [bm.verts.new(p) for p in [(x - 25, y - 40, 38), (x + 25, y - 40, 38), (x + 25, y + 40, 38), (x - 25, y + 40, 38),
                                     (x - 25, y - 40, 62), (x + 25, y - 40, 62), (x + 25, y + 40, 62), (x - 25, y + 40, 62)]]
    for idx in [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]:
        f = bm.faces.new([v[i] for i in idx]); f.material_index = 1
        for l in f.loops: l[uv].uv = (l.vert.co.y + l.vert.co.x, l.vert.co.z)
    for (gy, rad) in ((y + 18, 25.0), (y - 22, 19.0)):
        res = bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=rad)
        for vv in res['verts']: vv.co += Vector((x, gy, 62 + rad * 0.82))
        for f in {f for vv in res['verts'] for f in vv.link_faces}:
            f.material_index = 0; f.smooth = True
            for l in f.loops: l[uv].uv = (math.atan2(l.vert.co.y - gy, l.vert.co.x - x) * rad, l.vert.co.z)
    me = bpy.data.meshes.new(GEN + '国际会议中心'); bm.to_mesh(me); bm.free()
    me.materials.append(glass); me.materials.append(stone)
    o = bpy.data.objects.new(GEN + '国际会议中心双球', me); bpy.data.collections['hero'].objects.link(o)
    fp.append((x, y, 45))


def phases():
    n = 0
    for m in bpy.data.materials:
        if not m.name.startswith('SH07 · ') or not m.use_nodes: continue
        b = m.node_tree.nodes.get('Principled BSDF')
        if b and b.inputs['Emission Color'].is_linked:
            if 'dusk_emission' not in m: m['dusk_emission'] = b.inputs['Emission Strength'].default_value
            n += 1
    print('ST07 facades with phase-scaled lights', n)


clear()
fp = footprints()
convention(fp)
infill(fp)
phases()
bpy.ops.wm.save_mainfile(compress=True)
