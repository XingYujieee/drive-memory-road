"""ST02 月牙泉 round 8: Danxia and yardangs in layered sandstone; the stage-1 canyon walls go.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_r8.py

* '丹霞 · 倾斜沉积层' (9 tilted strata blocks) and '雅丹 · 层蚀船脊' (yardang hulls) alternated two
  stock materials face by face ('PBR / earth' and 'PBR / redrock'), which read as red/white candy
  stripes. Real Zhangye Danxia is banded sandstone of rust red, brick, ochre, pale cream and a little
  grey-green, in layers of uneven thickness, tilted with the beds and low in contrast; the yardangs
  of the Dunhuang basin are pale ochre / grey mudstone with fine horizontal layering.
  Each gets a generated banded material (colour, layer-ledge normal, roughness). Bands follow world
  height (UV 'Band': u along the ground, v = height / 48 m), tilted 9 deg on the Danxia blocks.
* '青甘—埃及 · 沙尘峡谷两壁' (stage-1 'dust canyon' walls, 104 x 271 x 28 m of brick-textured boxes
  beside the 02-06 road) is removed: the browser's land (tools/build_drive_land.py) carries the
  passage from the crescent to the gravel desert. The mesh is kept with a fake user.
Re-runnable.
"""
import math, sys
from pathlib import Path
import bpy, bmesh
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

W, H = 256, 1024                 # u: 32 m along, v: 48 m of strata

DANXIA = [(0.42, 0.13, 0.07), (0.55, 0.22, 0.11), (0.62, 0.36, 0.18), (0.70, 0.52, 0.32), (0.74, 0.62, 0.46),
          (0.50, 0.17, 0.10), (0.60, 0.42, 0.26), (0.45, 0.40, 0.30), (0.66, 0.30, 0.16)]
YARDANG = [(0.56, 0.47, 0.34), (0.62, 0.53, 0.39), (0.50, 0.44, 0.35), (0.66, 0.58, 0.44), (0.47, 0.42, 0.36)]


def strata(name, palette, seed, contrast):
    rng = np.random.default_rng(seed)
    bounds, v = [0], 0
    while v < H:
        v += int(rng.uniform(10, 70)); bounds.append(min(v, H))
    col = np.zeros((H, W, 3)); hgt = np.zeros((H, W))
    x = np.arange(W) / W
    for i in range(len(bounds) - 1):
        a, b = bounds[i], bounds[i + 1]
        base = np.array(palette[rng.integers(len(palette))])
        base = 0.5 + (base - 0.5) * contrast + (base - base.mean()) * 0.0
        wav = (np.sin(x * 2 * np.pi * rng.integers(1, 3) + rng.uniform(0, 6)) * rng.uniform(1, 4)).astype(int)   # wavy contacts
        for r in range(a, b):
            t = (r - a) / max(b - a - 1, 1)
            shade = 1 + rng.normal(0, 0.025) - 0.08 * (t < 0.12)                     # darker bed base
            col[r] = base * shade
            hgt[r] = 1 - 0.6 * t                                                        # each bed weathers back under the next
        for xi in range(W):
            if wav[xi] > 0: col[a:a + wav[xi], xi] = col[max(a - 1, 0), xi]
    grain = rng.normal(0, 0.035, (H, W)); col *= (1 + grain)[..., None]
    for k in range(6):                                                                 # dark desert-varnish streaks
        xs = int(rng.uniform(0, W)); col[:, xs:xs + int(rng.uniform(2, 8))] *= rng.uniform(0.82, 0.93)
    col = np.clip(col, 0, 1)
    dv = np.gradient(hgt, axis=0) * 3.0
    nrm = np.stack([np.zeros_like(dv), -dv, np.ones_like(dv)], -1); nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    rough = 0.82 + 0.1 * rng.random((H, W))
    one = np.ones((H, W, 1)); f = lambda a: np.concatenate([a, one], -1).astype(np.float32)
    orm = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1)
    imgs = (P._new_packed(name + ' color', f(col), False, bpy.data.images.get(name + ' color')),
            P._new_packed(name + ' normal', f(nrm * 0.5 + 0.5), True, bpy.data.images.get(name + ' normal')),
            P._new_packed(name + ' orm', f(orm), True, bpy.data.images.get(name + ' orm')))
    return P.pbr_material(name, imgs, tile_m=1.0, uv='Band', normal_strength=1.0)


def band_uv(o, tilt_deg):
    me = o.data
    for uv in list(me.uv_layers): me.uv_layers.remove(uv)
    uvl = me.uv_layers.new(name='Band')
    M = o.matrix_world; tn = math.tan(math.radians(tilt_deg))
    for poly in me.polygons:
        for li in poly.loop_indices:
            w = M @ me.vertices[me.loops[li].vertex_index].co
            uvl.data[li].uv = ((w.x + w.y) / 32.0, (w.z + tn * w.x) / 48.0)


danxia = strata('YQ02 · 丹霞层理砂岩', DANXIA, 88, 0.75)
yardang = strata('YQ02 · 雅丹层状泥岩', YARDANG, 89, 0.6)
n = {'丹霞': 0, '雅丹': 0}
for o in bpy.data.objects:
    if o.type != 'MESH' or o.library: continue
    kind = '丹霞' if o.name.startswith('丹霞 · 倾斜沉积层') else '雅丹' if o.name.startswith('雅丹 · 层蚀船脊') else None
    if not kind: continue
    if o.data.users > 1: o.data = o.data.copy()
    band_uv(o, 9 if kind == '丹霞' else 0)
    o.data.materials.clear(); o.data.materials.append(danxia if kind == '丹霞' else yardang)
    for p in o.data.polygons: p.material_index = 0
    n[kind] += 1
# yardangs taller than 40 m sat on dune flanks and read as curled horns from the road (real ones are 5-30 m)
for o in [o for o in bpy.data.objects if o.name.startswith('雅丹 · 层蚀船脊') and o.dimensions.z > 40]:
    print('ST02 r8: removed oversized yardang', o.name); o.data.use_fake_user = True; bpy.data.objects.remove(o)
for o in [o for o in bpy.data.objects if o.name.startswith('青甘—埃及 · 沙尘峡谷两壁')]:
    o.data.use_fake_user = True; bpy.data.objects.remove(o)
    print('ST02 r8: canyon walls removed')
print('ST02 r8: Danxia %d, yardangs %d re-materialled' % (n['丹霞'], n['雅丹']))
bpy.ops.wm.save_mainfile(compress=True)
