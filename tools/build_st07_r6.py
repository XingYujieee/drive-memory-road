"""ST07 上海 round 6: cool reflective glass, a continuous skyline, washes, crown lights, LED.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07_r6.py
Run after build_st07_r4.py and build_st07_r5.py (it reuses their facade and tower builders).

* Glass: the round-4 facade maps had dark glass (albedo ~0.1) with low metalness, so at dusk
  the towers showed mostly the warm haze in front of them and read as brown silhouettes.
  Glass is rebuilt as coated low-iron glass: blue-green albedo 0.3-0.5 with metalness 0.75,
  so reflections take the cool tint and the sky gradient dominates the face.
* Skyline: ~45 more mid-rises (50-180 m) on a 12 m minimum spacing fill the gaps between the
  landmarks and along the riverside band, so the skyline reads as one wall as in R4_a/b.
* Night and dusk: uplight washes on 8 towers (warm or cool, fading up over 40-70 m);
  two generic LED media facades (abstract colour waves, no text or logos); crown lights on
  the landmarks: Jin Mao's 13 tier ledges and spire, Shanghai Tower's crown ring and notch
  line, SWFC's aperture rim. All emissive materials carry 'dusk_emission', so
  shared/solar_clock.py scales them (dawn 0.4, noon 0, dusk 1, night 3.2).
* Jin Mao: lighter silver fins and the lit tier ledges make the pagoda setbacks read.
Re-runnable: everything it creates is replaced.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

T = Path(__file__).resolve().parent
ns4 = {'__file__': str(T / 'build_st07_r4.py'), '__name__': 'r4'}
exec(compile((T / 'build_st07_r4.py').read_text().rsplit('\nmain()', 1)[0], 'r4', 'exec'), ns4)
ns5 = {'__file__': str(T / 'build_st07_r5.py'), '__name__': 'r5'}
exec(compile((T / 'build_st07_r5.py').read_text().split('\nclear()\nfp')[0], 'r5', 'exec'), ns5)
facade_maps, facade_material = ns4['facade_maps'], ns4['facade_material']
tower_mesh, footprints = ns5['tower_mesh'], ns5['footprints']
GEN = 'SH07 r6 · '
S = 512


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def emissive(name, rgb, strength):
    m = P.flat_material(name, tuple(c * 0.2 for c in rgb), rough=0.5, emission=(rgb, strength))
    m['dusk_emission'] = strength
    return m


def glass_materials():
    """Landmark and filler facades rebuilt with cool, reflective glass."""
    M = {}
    M['shc'] = facade_material('SH07 · 上海中心双层玻璃', facade_maps('shc6', 601, 120.0, 4.5, 1.6, (0.40, 0.52, 0.56),
                               (0.48, 0.53, 0.56), 0.06, (0.34, 0.42, 0.46), 0.75, lights=0.025, temps=(0.5, 0.4, 0.1),
                               bands=(60.0, 3.0)), 120.0, 0.9)
    M['jm'] = facade_material('SH07 · 金茂银灰金属竖肋', facade_maps('jm6', 602, 64.0, 4.0, 1.5, (0.22, 0.27, 0.29),
                              (0.80, 0.80, 0.82), 0.05, (0.50, 0.50, 0.52), 0.7, lights=0.07, temps=(0.8, 0.2, 0.0),
                              fins=0.34), 64.0, 1.0)
    M['swfc'] = facade_material('SH07 · 环球金融中心深色玻璃', facade_maps('sw6', 603, 96.0, 4.2, 1.5, (0.26, 0.36, 0.44),
                                (0.50, 0.53, 0.57), 0.07, (0.30, 0.36, 0.42), 0.75, lights=0.04, temps=(0.6, 0.3, 0.1)), 96.0, 0.9)
    fam = {
        'blue': facade_maps('fA6', 611, 80.0, 3.8, 1.5, (0.28, 0.40, 0.48), (0.42, 0.45, 0.48), 0.06, (0.26, 0.32, 0.38), 0.7, lights=0.06, temps=(0.6, 0.3, 0.1)),
        'green': facade_maps('fB6', 612, 80.0, 3.6, 1.8, (0.26, 0.42, 0.40), (0.50, 0.52, 0.52), 0.08, (0.30, 0.36, 0.36), 0.7, lights=0.06, temps=(0.6, 0.3, 0.1)),
        'stone': facade_maps('fC6', 613, 64.0, 3.6, 2.4, (0.16, 0.20, 0.22), (0.62, 0.58, 0.52), 0.10, (0.58, 0.54, 0.48), 0.4,
                             lights=0.08, temps=(0.8, 0.2, 0.0), stone=True),
        'grey': facade_maps('fD6', 614, 80.0, 3.8, 1.35, (0.20, 0.26, 0.30), (0.34, 0.36, 0.38), 0.07, (0.24, 0.27, 0.30), 0.7, lights=0.06, temps=(0.6, 0.3, 0.1)),
    }
    tints = [(1.0, 1.0, 1.0), (0.86, 0.92, 0.96), (0.94, 0.94, 0.90)]
    for k, maps in fam.items():
        for j, t in enumerate(tints):
            facade_material(f'SH07 · 楼群立面 {k} {j}', maps, 64.0 if k == 'stone' else 80.0, 0.9, tint=t)
    for m in bpy.data.materials:
        if m.name.startswith('SH07 · ') and m.use_nodes:
            b = m.node_tree.nodes.get('Principled BSDF')
            if b and b.inputs['Emission Color'].is_linked:
                m['dusk_emission'] = b.inputs['Emission Strength'].default_value
    return M


def gradient_image(name, rgb, length_px=256):
    """Uplight: bright at the base, fading to nothing; v = 0 at the base."""
    v = np.linspace(0, 1, length_px)
    f = np.clip(1 - v, 0, 1) ** 1.8
    arr = np.zeros((length_px, 4, 4), np.float32)
    arr[..., :3] = (f[:, None, None] * np.array(rgb)); arr[..., 3] = 1
    return P._new_packed(name, arr, False, bpy.data.images.get(name))


def wash_material(base, name, rgb, height_m):
    m = base.copy(); m.name = name
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    em = next(l.from_node for l in b.inputs['Emission Color'].links)
    uv = next(n for n in nt.nodes if n.type == 'UVMAP')
    mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1.0, 1.0 / height_m, 1)
    em.image = gradient_image('SH07 wash ' + name[-6:], rgb); em.extension = 'EXTEND'
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], em.inputs['Vector'])
    b.inputs['Emission Strength'].default_value = 1.6; m['dusk_emission'] = 1.6
    return m


def led_material(name, seed):
    """Generic media facade: soft abstract colour waves on a coarse LED pitch. No text."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:S, 0:S // 2] / S
    hue = (np.sin(x * 9 + y * 4 + rng.uniform(0, 6)) * 0.5 + 0.5 + np.sin(y * 13 - x * 3) * 0.25) % 1.0
    pal = np.array([[0.95, 0.10, 0.20], [1.0, 0.45, 0.05], [0.10, 0.55, 1.0], [0.85, 0.15, 0.85]])
    k = hue * (len(pal) - 1); i0 = np.floor(k).astype(int); t = (k - i0)[..., None]
    col = pal[i0] * (1 - t) + pal[np.minimum(i0 + 1, len(pal) - 1)] * t
    pitch = ((np.mgrid[0:S, 0:S // 2][0] % 4) < 3) & ((np.mgrid[0:S, 0:S // 2][1] % 4) < 3)
    col = col * (0.35 + 0.65 * pitch[..., None])
    arr = np.concatenate([col, np.ones(col.shape[:2] + (1,))], -1).astype(np.float32)
    img = P._new_packed(f'SH07 led {seed}', arr, False, bpy.data.images.get(f'SH07 led {seed}'))
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'Meter'
    mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / 60.0, 1 / 120.0, 1)
    tx = nt.nodes.new('ShaderNodeTexImage'); tx.image = img
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], tx.inputs['Vector'])
    nt.links.new(tx.outputs['Color'], b.inputs['Base Color']); nt.links.new(tx.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 2.5; b.inputs['Roughness'].default_value = 0.3
    nt.links.new(b.outputs['BSDF'], out.inputs['Surface'])
    m['dusk_emission'] = 2.5
    return m


def ring(bm, cx, cy, z, half, thick, h, n=4, rot=0.0):
    """Square (n=4) or round (n>4) band of width `thick` at height z, outset 0.4 m."""
    pts = []
    for k in range(n):
        a = rot + 2 * math.pi * k / n + (math.pi / 4 if n == 4 else 0)
        r = half * (math.sqrt(2) if n == 4 else 1) + 0.4
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    for k in range(n):
        (ax, ay), (bx, by) = pts[k], pts[(k + 1) % n]
        v = [bm.verts.new(p) for p in [(ax, ay, z), (bx, by, z), (bx, by, z + h), (ax, ay, z + h)]]
        bm.faces.new(v)


def crowns(warm, cool):
    bm_w = bmesh.new(); bm_c = bmesh.new()
    jm = bpy.data.objects['金茂大厦 · 层叠塔身 420.5 m']; c = jm.matrix_world.translation
    zs = sorted({round(v.co.z, 1) for v in jm.data.vertices})
    ledges = [z for z in zs if 20 < z < 400]
    seen = []
    for z in ledges:
        if seen and z - seen[-1] < 6: continue
        verts = [v.co for v in jm.data.vertices if abs(v.co.z - z) < 0.05]
        half = max(max(abs(v.x), abs(v.y)) for v in verts)
        ring(bm_w, c.x, c.y, c.z + z - 1.2, half * 0.92, 1.2, 1.2)
        seen.append(z)
    bm_w.verts.ensure_lookup_table()
    bmesh.ops.create_cone(bm_w, segments=8, radius1=1.2, radius2=0.2, depth=40,
                          matrix=Matrix.Translation((c.x, c.y, c.z + 400)))       # spire
    sh = bpy.data.objects['上海中心 · 扭转塔冠 632 m']; c2 = sh.matrix_world.translation
    for z in (520, 560):                      # bands hugging the twisted skin: its own vertex ring, pushed out 0.5 m
        zs2 = sorted({round(v.co.z, 2) for v in sh.data.vertices}, key=lambda q: abs(q - z))
        rv = [v.co for v in sh.data.vertices if abs(v.co.z - zs2[0]) < 0.01]
        rv.sort(key=lambda p: math.atan2(p.y, p.x))
        for k in range(len(rv)):
            a, b = rv[k], rv[(k + 1) % len(rv)]
            oa = Vector((a.x, a.y, 0)).normalized() * 0.5; ob = Vector((b.x, b.y, 0)).normalized() * 0.5
            pa = c2 + Vector((a.x, a.y, zs2[0])) + oa; pb = c2 + Vector((b.x, b.y, zs2[0])) + ob
            bm_c.faces.new([bm_c.verts.new(p) for p in (pa, pb, pb + Vector((0, 0, 1.6)), pa + Vector((0, 0, 1.6)))])
    sw = bpy.data.objects['环球金融中心 · 梯形风洞 492 m']; c3 = sw.matrix_world.translation
    tdir = Vector((c3.x - 2.0, c3.y + 184.0, 0)).normalized(); side = Vector((-tdir.y, tdir.x, 0))
    for u0, z0, u1, z1 in ((-15, 452, 15, 452), (-15, 452, -23, 484), (15, 452, 23, 484), (-23, 484, 23, 484)):
        a = c3 + side * u0 + Vector((0, 0, z0)) - tdir * 6; b = c3 + side * u1 + Vector((0, 0, z1)) - tdir * 6
        d = (b - a).normalized(); n = d.cross(tdir).normalized() * 0.6
        bm_c.faces.new([bm_c.verts.new(p) for p in (a - n, b - n, b + n, a + n)])
    out = []
    for bm, m, nm in ((bm_w, warm, '金茂塔檐灯'), (bm_c, cool, '上海中心与环球冠灯')):
        me = bpy.data.meshes.new(GEN + nm); bm.to_mesh(me); bm.free(); me.materials.append(m)
        o = bpy.data.objects.new(GEN + nm, me); bpy.data.collections['hero'].objects.link(o); o['max_lod'] = 1
        out.append(o)
    print('ST07 crown lights: Jin Mao %d ledges + spire, Shanghai Tower 2 rings, SWFC aperture rim' % len(seen))


def infill(fp, mats):
    rng = random.Random(6707); made = 0; tries = 0
    coll = bpy.data.collections['hero']
    while made < 45 and tries < 8000:
        tries += 1
        x, y = rng.uniform(540, 1100), rng.uniform(-340, 290)
        w, d = rng.uniform(22, 38), rng.uniform(20, 36); r = max(w, d) / 2
        if any(math.hypot(x - fx, y - fy) < r + fr + 12 for fx, fy, fr in fp): continue
        h = rng.uniform(50, 120) if x < 700 else rng.uniform(80, 180)
        me = tower_mesh(f'{GEN}mid {made:02d}', w, d, h, rng.choice([0, 0, 1]), rng)
        me.materials.append(rng.choice(mats))
        o = bpy.data.objects.new(f'{GEN}陆家嘴中层楼 {made:02d}', me); coll.objects.link(o)
        o.location = (x, y, 38.0); o.rotation_euler.z = math.radians(rng.choice([0, 0, rng.uniform(-15, 15)]))
        fp.append((x, y, r)); made += 1
    print('ST07 mid-rise infill', made)


def washes_and_led(mats):
    rng = random.Random(6708)
    towers = sorted([o for o in bpy.data.objects if not o.library and o.type == 'MESH'
                     and (o.name.startswith('陆家嘴 · 滨水楼群') or o.name.startswith('SH07 r5 · 陆家嘴填充楼'))], key=lambda o: o.name)
    rng.shuffle(towers)
    for k, o in enumerate(towers[:8]):
        rgb = (1.0, 0.72, 0.42) if k % 2 == 0 else (0.55, 0.75, 1.0)
        base = o.material_slots[0].material
        wm = wash_material(base, f'SH07 · 泛光 {k:02d}', rgb, rng.uniform(40, 70))
        for s in o.material_slots: s.link = 'OBJECT'; s.material = wm
    riverside = [o for o in towers[8:] if o.matrix_world.translation.x < 720]
    for k, o in enumerate(riverside[:2]):
        lm = led_material(f'SH07 · 媒体立面 {k}', 700 + k)
        for s in o.material_slots: s.link = 'OBJECT'; s.material = lm
    print('ST07 washes 8, LED facades', min(2, len(riverside)))


def main():
    clear()
    M = glass_materials()
    for name, key in (('上海中心 · 扭转塔冠 632 m', 'shc'), ('金茂大厦 · 层叠塔身 420.5 m', 'jm'), ('环球金融中心 · 梯形风洞 492 m', 'swfc')):
        for s in bpy.data.objects[name].material_slots: s.link = 'OBJECT'; s.material = M[key]
    filler = sorted([m for m in bpy.data.materials if m.name.startswith('SH07 · 楼群立面')], key=lambda m: m.name)
    fp = footprints() + [(o.matrix_world.translation.x, o.matrix_world.translation.y, max(o.dimensions.x, o.dimensions.y) / 2)
                         for o in bpy.data.objects if o.name.startswith(('SH07 r5 · ', 'SH07 r4 · 浦东滨江低层'))]
    infill(fp, filler)
    washes_and_led(filler)
    crowns(emissive('SH07 · 金茂塔檐暖光', (1.0, 0.78, 0.45), 7.0), emissive('SH07 · 冠灯冷白', (0.75, 0.88, 1.0), 4.0))
    bpy.ops.wm.save_mainfile(compress=True)


main()
