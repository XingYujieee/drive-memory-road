"""ST02 月牙泉 round 9: the last curled Danxia block.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_r9.py

'丹霞 · 倾斜沉积层.008', the northernmost of the nine stage-1 strata blocks, is a breaking wave: its
crest sits 50 m beyond its base and its tip curls over, and from the 02-03 road (survey frame #29) it
reads as a hook against the sky. The curl is in the stage-1 mesh's topology, so shearing it back left
the hook. Zhangye Danxia ridges are weathered hogbacks: a long gentle dip slope, a steep scarp, ledges
where the harder beds stand out, gullies down the scarp, no overhang.
The block's mesh is replaced by such a hogback over the same footprint (121 x 68 m) and base, 72 m
high, scarp toward where the old crest leaned. It is a height field over the footprint, so no face looks
down. Banded material and 'Band' UV as in build_st02_r8.py (9 deg tilt). Re-runnable: it keeps the
stage-1 mesh (fake user) and rebuilds from it.
"""
import math, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector

NAME, H, NU, NV, LAYER = '丹霞 · 倾斜沉积层.008', 72.0, 64, 36, 6.5
o = bpy.data.objects[NAME]
src = bpy.data.meshes.get('丹霞 · 倾斜沉积层.008 · stage 1') or o.data
if src.name != '丹霞 · 倾斜沉积层.008 · stage 1':
    src.name = '丹霞 · 倾斜沉积层.008 · stage 1'; src.use_fake_user = True
M = o.matrix_world; Mi = M.inverted()
ws = [M @ v.co for v in src.vertices]
z0 = min(v.z for v in ws); zt = max(v.z for v in ws); h0 = zt - z0
x0, x1 = min(v.x for v in ws), max(v.x for v in ws); y0, y1 = min(v.y for v in ws), max(v.y for v in ws)
cx, cy, ax, ay = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2
mean = lambda pts: sum(pts, Vector()) / max(1, len(pts))
lean = (mean([v for v in ws if v.z > z0 + 0.8 * h0]) - mean([v for v in ws if v.z < z0 + 0.2 * h0])).xy
long_x = ax >= ay
# scarp on the side the stage-1 crest leaned toward (across the long axis)
side = (1 if lean.y >= 0 else -1) if long_x else (1 if lean.x >= 0 else -1)

def h2(i, j):
    s = math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - math.floor(s)
def vn(x, y):
    i, j = math.floor(x), math.floor(y); u, v = x - i, y - j; u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    a, b, c, d = h2(i, j), h2(i + 1, j), h2(i, j + 1), h2(i + 1, j + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
def fbm(x, y):
    return sum(vn(x * 2 ** k + 7 * k, y * 2 ** k - 3 * k) * 0.5 ** k for k in range(4)) / 1.875

def height(u, w):
    """u along the ridge, w across it (scarp at w = +1), both -1..1; height above the base (m)"""
    r = abs(u) ** 2.2
    along = max(0.0, 1 - r) ** 0.55
    wc = 0.30 + 0.12 * (fbm(u * 2.5, 3.1) - 0.5)                       # crest line, a little sinuous
    if w <= wc: cross = ((w + 1) / (wc + 1)) ** 1.35                    # dip slope
    else: cross = max(0.0, (1 - w) / (1 - wc)) ** 0.62                  # scarp
    z = H * along * cross * (0.86 + 0.28 * fbm(u * 3 + 11, w * 2))
    # gullies down the scarp and the dip slope
    z -= 7.0 * min(1.0, z / 20) * max(0.0, 1 - abs(2 * vn(u * 7 + 5, w * 1.3) - 1) * 3.0)
    # ledges: harder beds stand out as steps
    if z > 2:
        f = z / LAYER; k = math.floor(f); t = f - k
        z = z + ((k + t ** 3.0) * LAYER - z) * 0.55
    return max(z, 0.0) - 4.0 * (1 - along * min(1.0, (1 - abs(w)) * 4))      # toe sunk into the sand

bm = bmesh.new(); grid = []
for j in range(NV + 1):
    row = []
    for i in range(NU + 1):
        u, w = -1 + 2 * i / NU, -1 + 2 * j / NV
        if long_x: x, y = cx + u * ax, cy + w * side * ay
        else: x, y = cx + w * side * ax, cy + u * ay
        row.append(bm.verts.new(Mi @ Vector((x, y, z0 + height(u, w)))))
    grid.append(row)
for j in range(NV):
    for i in range(NU):
        q = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]
        bm.faces.new(q)
bm.normal_update()
if sum((M.to_3x3() @ f.normal).z for f in bm.faces) < 0: bmesh.ops.reverse_faces(bm, faces=bm.faces)   # the surface faces up
me = bpy.data.meshes.new(NAME)
bm.to_mesh(me); bm.free()
for m in src.materials: me.materials.append(m)
for p in me.polygons: p.use_smooth = True
o.data = me
sys.path.insert(0, str(Path(__file__).resolve().parent))
r8 = Path(__file__).resolve().parent / 'build_st02_r8.py'
ns = {'__file__': str(r8)}; exec(r8.read_text().split('danxia = strata(')[0], ns)   # helpers only (band_uv)
ns['band_uv'](o, 9)
down = sum(1 for p in me.polygons if (M.to_3x3() @ p.normal).normalized().z < -0.05)   # faces looking down (overhangs)
print('ST02 r9: %s rebuilt as a hogback: %d verts, %.0f m high, down-facing faces %d, scarp side %+d' % (NAME, len(me.vertices), max((M @ v.co).z for v in me.vertices) - z0, down, side))
bpy.ops.wm.save_mainfile(compress=True)
