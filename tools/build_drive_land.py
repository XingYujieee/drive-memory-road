"""The land between the stations, for the browser drive (round 8).

node tools/drive_footprints.mjs .work/footprints.json
TOKTX=... blender -b --factory-startup --disable-autoexec shared/lib_materials.blend -P tools/build_drive_land.py -- .work/footprints.json

The stage-1 world masks have one hard grass/sand seam and a few rock ridges; leaving ST01 the
ground was a flat green plane, ST02's sand ran on for a kilometre. This bakes, on an 8 m grid over
the 3584 x 2560 m tile extent (Blender world metres):
  aridity  inverse-distance blend of each station's climate (ST01 pasture .12, ST02 dunes 1.0,
           ST03 alpine meadow .30, ST04 .20, ST05 .08, ST06 desert .95, ST07 .10) with fBm noise
           (+-0.14, ~400 m features), so between pasture and dunes the land passes through steppe
           (drygrass) and gravel desert
  keep     1 inside each station core (radius below) and within 30 m of every object footprint in
           its LOD0 (tools/drive_footprints.mjs), easing to 0 over 60 m; hero frames keep their ground
and writes
  runtime/drive/terrain/land.png             R aridity, G keep (8-bit, 448 x 320, row 0 = north)
  runtime/drive/terrain/biome.ktx2 / variation.ktx2   the world masks with the outside (keep < 1)
           re-layered by aridity: pasture grass -> steppe drygrass (.25-.5) -> gravel (.5-.75)
           -> dune sand (> .72). Rock ridges and snow are kept; the road mask is unchanged.
The browser (runtime/drive/land.js) reads land.png for relief, road beds and roadside scatter.
Blender's own world.blend keeps the stage-1 masks: no hero camera sees past its station core.
"""
import json, os, subprocess, sys, tempfile
from pathlib import Path
import bpy
import numpy as np

foot = json.load(open(sys.argv[sys.argv.index('--') + 1]))
D = Path(bpy.path.abspath('//')).parent
OUT = D / 'runtime/drive/terrain'
man = json.load(open(D / 'world_manifest.json'))
X0, Y0, X1, Y1, CELL = -1792.0, -1280.0, 1792.0, 1280.0, 8.0
NX, NY = int((X1 - X0) / CELL), int((Y1 - Y0) / CELL)
ARID = {'ST01': .12, 'ST02': 1.0, 'ST03': .30, 'ST04': .20, 'ST05': .08, 'ST06': .95, 'ST07': .10}
CORE = {'ST01': 260, 'ST02': 300, 'ST03': 420, 'ST04': 300, 'ST05': 300, 'ST06': 300, 'ST07': 380}

rng = np.random.default_rng(808)
def vnoise(x, y, seed):
    g = np.random.default_rng(seed).random((257, 257))
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int); xf, yf = x - xi, y - yi
    u, v = xf * xf * (3 - 2 * xf), yf * yf * (3 - 2 * yf); xi %= 256; yi %= 256
    a, b, c, d = g[yi, xi], g[yi, xi + 1], g[yi + 1, xi], g[yi + 1, xi + 1]
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
def fbm(x, y, seed, oct=4):
    s, amp, tot = 0, 1, 0
    for k in range(oct): s += vnoise(x * 2 ** k + 17.3 * k, y * 2 ** k - 9.1 * k, seed + k) * amp; tot += amp; amp *= .5
    return s / tot

def grid(nx, ny, x0, y0, x1, y1):
    xs = x0 + (np.arange(nx) + .5) * (x1 - x0) / nx; ys = y0 + (np.arange(ny) + .5) * (y1 - y0) / ny
    return np.meshgrid(xs, ys)                                           # row 0 = south

def aridity(X, Y):
    w, s = 0, 0
    for st in man['stations']:
        ox, oy = st['origin'][:2]; d = np.hypot(X - ox, Y - oy); k = 1 / (d + 150) ** 2.2
        w = w + k; s = s + k * ARID[st['id']]
    a = s / w + (fbm(X / 400, Y / 400, 3) - .5) * .28
    return np.clip(a, 0, 1)

def keepmask(X, Y):
    k = np.zeros_like(X)
    for st in man['stations']:
        ox, oy = st['origin'][:2]; d = np.hypot(X - ox, Y - oy)
        k = np.maximum(k, np.clip(1 - (d - CORE[st['id']]) / 120, 0, 1))
    for sid, boxes in foot.items():
        for x0, y0, x1, y1 in boxes:
            dx = np.maximum(np.maximum(x0 - X, X - x1), 0); dy = np.maximum(np.maximum(y0 - Y, Y - y1), 0)
            sel = (X > x0 - 90) & (X < x1 + 90) & (Y > y0 - 90) & (Y < y1 + 90)
            if not sel.any(): continue
            d = np.hypot(dx[sel], dy[sel]); k[sel] = np.maximum(k[sel], np.clip(1 - (d - 30) / 60, 0, 1))
    return k

# ---------- land.png -------------------------------------------------------------------------
X, Y = grid(NX, NY, X0, Y0, X1, Y1)
A, K = aridity(X, Y), keepmask(X, Y)
img = bpy.data.images.new('land', NX, NY, alpha=True)
img.colorspace_settings.name = 'Non-Color'
px = np.stack([A, K, np.zeros_like(A), np.ones_like(A)], -1).astype(np.float32)
img.pixels.foreach_set(px.ravel()); img.filepath_raw = str(OUT / 'land.png'); img.file_format = 'PNG'; img.save()
print('LAND', NX, NY, 'aridity %.2f-%.2f' % (A.min(), A.max()), 'kept %.0f%%' % (100 * (K > .5).mean()))

# ---------- world masks -----------------------------------------------------------------------
def packed(name):
    im = bpy.data.images[name]; im.colorspace_settings.name = 'Non-Color'
    return np.array(im.pixels[:], np.float32).reshape(im.size[1], im.size[0], 4)
bio, var = packed('biome-rgba.png [data]'), packed('variation-rgba.png [data]')
N = bio.shape[0]
MX, MY = grid(N, N, -1600, -1200, 1600, 1200)
a, k = aridity(MX, MY), keepmask(MX, MY)
sm = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((x - e0) / (e1 - e0), 0, 1))
rock, snow = bio[..., 2], bio[..., 3]
free = np.clip(1 - rock - snow, 0, 1)
sand = sm(.68, .88, a)
patchy = fbm(MX / 60, MY / 60, 11)                                       # gravel and dry grass come in patches
new_b = bio.copy(); new_v = var.copy()
new_b[..., 0] = free * (1 - sand); new_b[..., 1] = free * sand
new_v[..., 0] = np.clip(sm(.2, .48, a) + (patchy - .5) * .5, 0, 1)        # dry grass share of the grass
new_v[..., 2] = np.clip(sm(.46, .62, a) * (1 - sm(.8, .93, a)) * (.55 + .6 * patchy), 0, .9)   # gravel desert
k4 = k[..., None]
bio2 = bio * k4 + new_b * (1 - k4); var2 = var * k4 + new_v * (1 - k4)
bio2[..., 2:] = bio[..., 2:]; var2[..., 1] = var[..., 1]; var2[..., 3] = var[..., 3]
TOKTX = os.environ.get('TOKTX', 'toktx')
with tempfile.TemporaryDirectory(dir=D / 'runtime/drive', prefix='.land-') as tmp:
    for name, arr in (('biome', bio2), ('variation', var2)):
        im = bpy.data.images.new(name, N, N, alpha=True); im.colorspace_settings.name = 'Non-Color'
        im.pixels.foreach_set(np.clip(arr, 0, 1).astype(np.float32).ravel())
        f = Path(tmp) / (name + '.png'); im.filepath_raw = str(f); im.file_format = 'PNG'; im.save()
        subprocess.run([TOKTX, '--t2', '--assign_oetf', 'linear', '--assign_primaries', 'bt709', '--encode', 'uastc', '--uastc_quality', '2',
                        '--uastc_rdo_l', '2.0', '--zcmp', '18', '--genmipmap', str(OUT / (name + '.ktx2')), str(f)], check=True)
        print('MASK', name, (OUT / (name + '.ktx2')).stat().st_size // 1024, 'KiB')
