"""ST02 月牙泉 round 3: crescent lake, lake-facing slip face, pavilion on the concave bank.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_crescent.py

Re-runnable: the dune patch keeps its pre-round-3 heights in the 'z_original' point
attribute, and moved props keep their original location in 'round3_origin'.

Lake (月牙泉): a band along a circular arc, sized to the published 218 m x 54 m
(敦煌市志 / 鸣沙山月牙泉景区资料). On the Sentinel-2 cloudless 2016 mosaic (EOX, CC BY 4.0;
tools/trace_crescent.py) the main water body measures 204 m long, ~9,800 m2 with its reed
margin, both shores curving together with a 15 m sagitta, widest near the middle; the
eastern horn shows as a separate strip curling further. At 10 m resolution the reeds
fill the concave shore, so the traced sagitta is a lower bound: with a 54 m wide band any
sagitta under ~27 m would leave the inner shore straight (a half-moon). The band here has
a 40 m sagitta, so the inner shore is ~13 m concave, a symmetric sin^0.75 width profile
and two pointed horns.
Station layout: ST02's road and camera sit south of the lake. The convex shore faces
north with the pavilion on it, so camera 02 looks across the widest water to the pavilion
and its reflection, and both horns point back toward the camera, which is what makes the
outline read as a crescent from a raised viewpoint.
Banks: a 6 m wet-sand margin barely above the water (room for the reed belt), then 1:8.

Dune (鸣沙山): the patch keeps its DEM-derived mass; a crest polyline 50-60 m above the
lake (the dunes around the lake rise 50-100 m above it) adds a slip face at 32 degrees
facing the lake and a 12.5 degree windward face behind, matching the stage-1 profile.
With the one global dusk sun low in the east, the ridge runs roughly away from the
camera: its east-facing slip face takes the light and the west windward face falls into
shadow, so the crest reads as a knife edge and is the skyline above the pavilion.
The detail heightmap PNG for the runtime is rewritten from the new mesh.
"""
import math, struct, sys, zlib
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector

D = Path(__file__).resolve().parents[1]
Z_RANGE = next(s for s in __import__('json').loads((D / 'world_manifest.json').read_text())['stations'] if s['id'] == 'ST02')['detail_height']['z_range_m']
DETAIL = '鸣沙山 · 蜿蜒沙脊与月牙湖盆'
LAKE = '月牙泉 · 真实湖盆水面'
PAVILION = '泉畔木楼 · 两层攒檐'
W0 = 42.26                                # water level (station metres)
LAKE_CX, LAKE_YN = -30.0, 163.0           # lake centre x, northernmost (far) shore y
LEN, WID, SAG = 218.0, 54.0, 40.0
PAV_XY = (-30.0, 184.0)
COMPOUND = (-104.0, 170.0, 40.0, 220.0)    # x0, y0, x1, y1 of the walled temple compound
# Hero ridge (round 4): a sinuous crest across the whole patch, 296 +- 40 m north. Its profile
# has sharp peaks about every 170 m and concave saddles between (101-137 m, 60-95 m above the
# water, the relief of the dunes that ring the real lake). The west end tapers into the old
# dunes; the east end stays high, which keeps ST03's slopes behind it from camera 02. The
# 32 deg slip face falls south toward the lake and reaches the pavilion's bank; the
# 12.5 deg windward face is behind. The crest line is the skyline of camera 02.
CREST = [(-262, 296.4, 48.0), (-247, 284.2, 51.4), (-232, 275.3, 62.0), (-216, 270.7, 80.0), (-201, 270.2, 94.8), (-186, 272.6, 103.7), (-171, 275.5, 108.4), (-156, 277.1, 108.7), (-140, 276.2, 105.9), (-125, 273.1, 103.8), (-110, 269.2, 102.4), (-95, 266.7, 102.6), (-80, 267.7, 105.7), (-64, 273.2, 112.3), (-49, 283.1, 122.5), (-34, 295.8, 126.5), (-19, 308.6, 119.2), (-4, 319.1, 114.5), (12, 325.3, 112.1), (27, 326.8, 111.3), (42, 324.5, 110.8), (57, 320.3, 109.9), (72, 316.4, 109.1), (88, 314.6, 109.5), (103, 315.2, 112.4), (118, 317.6, 118.5), (133, 319.9, 127.1), (148, 319.9, 116.4), (164, 316.0, 109.1), (179, 307.7, 105.6), (194, 296.0, 105.0)]
SLIP, WIND = math.tan(math.radians(32.0)), math.tan(math.radians(12.5))
FEATHER = 30.0


# Centre line: circular arc, chord LEN, sagitta SAG, apex at y = LAKE_YN - WID/2; the
# convex shore is the far (north) one and both horns point back toward the road/camera.
RC = ((LEN / 2) ** 2 + SAG ** 2) / (2 * SAG)
ALPHA = math.asin((LEN / 2) / RC)
CC = np.array([LAKE_CX, LAKE_YN - WID / 2 - RC])
TW, TE = math.pi / 2 + ALPHA, math.pi / 2 - ALPHA
_t = np.linspace(0, 1, 2001)
_w = np.sin(np.pi * _t) ** 0.75
WSCALE = WID / _w.max()


def width(t):
    t = np.clip(t, 0, 1)
    return WSCALE * np.sin(np.pi * t) ** 0.75


def lake_sdf(x, y):
    dx, dy = x - CC[0], y - CC[1]
    r = np.hypot(dx, dy); th = np.arctan2(dy, dx)
    t = (th - TW) / (TE - TW)
    band = np.abs(r - RC) - width(t) / 2
    tips = np.minimum(np.hypot(x - (CC[0] + RC * math.cos(TW)), y - (CC[1] + RC * math.sin(TW))),
                      np.hypot(x - (CC[0] + RC * math.cos(TE)), y - (CC[1] + RC * math.sin(TE))))
    return np.where((t >= 0) & (t <= 1), band, tips)


def smax(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return a * (1 - h) + b * h + k * h * (1 - h)


def smin(a, b, k):
    return -smax(-a, -b, k)


def dune(x, y):
    P = np.array(CREST, float)
    best = np.full(x.shape, np.inf); zc = np.zeros(x.shape); side = np.zeros(x.shape)
    for (ax, ay, az), (bx, by, bz) in zip(P, P[1:]):
        dx, dy = bx - ax, by - ay; l2 = dx * dx + dy * dy
        t = np.clip(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1)
        px, py = ax + t * dx, ay + t * dy
        d = np.hypot(x - px, y - py)
        m = d < best
        best[m] = d[m]; zc[m] = (az + t * (bz - az))[m]
        side[m] = np.sign(dx * (y - ay) - dy * (x - ax))[m]      # +1 north (left of eastward crest)
    slope = np.where(side > 0, WIND, SLIP)
    d = np.sqrt(best ** 2 + 0.6 ** 2) - 0.6                       # ~1 m rounding on the knife edge
    return zc - d * slope, best


def blur(G, sigma):
    r = int(3 * sigma); k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    P = np.pad(G, r, mode='edge')
    P = np.apply_along_axis(lambda v: np.convolve(v, k, 'valid'), 0, P)
    return np.apply_along_axis(lambda v: np.convolve(v, k, 'valid'), 1, P)


def write_png16(path, arr):
    h, w = arr.shape
    raw = b''.join(b'\x00' + arr[r].astype('>u2').tobytes() for r in range(h))
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    Path(path).write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 16, 0, 0, 0, 0))
                           + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def terrain():
    o = bpy.data.objects[DETAIL]; me = o.data
    n = len(me.vertices)
    co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    if 'z_original' in me.attributes:
        z0 = np.empty(n, np.float32); me.attributes['z_original'].data.foreach_get('value', z0)
    else:
        z0 = co[:, 2].copy(); me.attributes.new('z_original', 'FLOAT', 'POINT').data.foreach_set('value', z0)
    x, y = co[:, 0].astype(float), co[:, 1].astype(float)
    ix = np.rint(x - x.min()).astype(int); iy = np.rint(y - y.min()).astype(int)
    def grid(v):
        G = np.zeros((iy.max() + 1, ix.max() + 1)); G[iy, ix] = v; return G
    # Fill and smooth the stage-1 oval basin and its rim in the foreground.
    base = np.where(y < 150, np.maximum(z0, 42.9), z0)
    wb = np.clip((165 - y) / 30, 0, 1)
    base = base * (1 - wb) + blur(grid(base), 8.0)[iy, ix] * wb
    # Dune: slope planes keep their angles near the crest; farther out they are blurred so the
    # faces curve like sand instead of meeting in straight creases.
    Dn, dc = dune(x, y)
    w = np.clip(dc / 12, 0, 1)
    Dn = Dn * (1 - w) + blur(grid(Dn), 6.0)[iy, ix] * w
    T = smax(base, Dn, 4.0)
    s = lake_sdf(x, y)
    bed = W0 - np.minimum(2.6, 0.35 * np.maximum(-s, 0))
    bank = W0 + 0.04 * np.clip(s, 0, 6) + 0.125 * np.maximum(s - 6, 0)
    field = np.where(s < 0, bed, bank)
    wf = np.clip((70 - s) / 30, 0, 1) ** 2                     # banks fade into the dune mass
    H = T * (1 - wf) + smin(T, field, 1.2) * wf
    # temple-compound terrace at the dune foot (round 5: the whole 鸣月阁 complex, not one tower)
    r = np.hypot(x - PAV_XY[0], y - PAV_XY[1])
    pad = float(np.median(H[r < 10]))
    (cx0, cy0, cx1, cy1) = COMPOUND
    dx = np.maximum(np.maximum(cx0 - x, x - cx1), 0); dy = np.maximum(np.maximum(cy0 - y, y - cy1), 0)
    w = np.clip((22 - np.hypot(dx, dy)) / 22, 0, 1) ** 2
    H = H * (1 - w) + pad * w
    xs, ys = np.unique(x), np.unique(y)
    edge = np.minimum.reduce([x - xs.min(), xs.max() - x, y - ys.min(), ys.max() - y])
    we = np.clip(edge / FEATHER, 0, 1) ** 1.5
    we = we * np.clip((y - 20) / 12, 0, 1)                         # keep the through-road ground
    H = z0 * (1 - we) + H * we
    H = np.clip(H, Z_RANGE[0] + 0.1, Z_RANGE[1] - 0.1)             # runtime heightmap z_range
    # Trodden tracks: the camel trail to the west horn and the climbers' path along the
    # crest (one metre to the windward side). 'trail' (0..1) darkens the sand material.
    tr = np.zeros_like(H)
    for path, depth, half in ((CAMEL_TRAIL, 0.06, 0.7), ([(px - 1.0, py, 0) for px, py, _ in CREST[:6]], 0.12, 0.5)):
        P = np.array([p[:2] for p in path], float)
        best = np.full(len(x), np.inf)
        for a, b in zip(P, P[1:]):
            ab = b - a; l2 = ab @ ab
            t = np.clip(((x - a[0]) * ab[0] + (y - a[1]) * ab[1]) / l2, 0, 1)
            best = np.minimum(best, np.hypot(x - a[0] - t * ab[0], y - a[1] - t * ab[1]))
        k = np.clip(1 - best / half, 0, 1)
        H = H - depth * k; tr = np.maximum(tr, k)
    a = me.attributes.get('trail') or me.attributes.new('trail', 'FLOAT', 'POINT')
    a.data.foreach_set('value', tr.astype(np.float32))
    co[:, 2] = H
    me.vertices.foreach_set('co', co.ravel()); me.update()
    print('ST02 terrain: arc R=%.0f m, lake cells %d, z %.1f..%.1f' % (RC, int((s < 0).sum()), H.min(), H.max()))
    return x, y, z0, H, xs, ys


def heightmap(x, y, H, xs, ys):
    import json
    m = json.loads((D / 'world_manifest.json').read_text())
    r = next(s for s in m['stations'] if s['id'] == 'ST02')['detail_height']
    zmin, zmax = r['z_range_m']
    assert len(xs) == r['shape_xy'][0] and len(ys) == r['shape_xy'][1], (len(xs), len(ys), r['shape_xy'])
    grid = np.zeros((len(ys), len(xs)))
    ix = np.rint(x - xs.min()).astype(int); iy = np.rint(y - ys.min()).astype(int)
    grid[iy, ix] = H
    if r.get('north_first'):
        grid = grid[::-1]
    if grid.min() < zmin or grid.max() > zmax:
        raise SystemExit(f'heights {grid.min():.2f}..{grid.max():.2f} outside z_range {zmin}..{zmax}')
    q = np.rint((grid - zmin) / (zmax - zmin) * 65535).astype(np.uint16)
    out = D / 'stations/ST02_月牙泉' / r['file']
    write_png16(out, q)
    print('ST02 heightmap', out.name, grid.shape, 'max quantisation error %.3f m' % ((zmax - zmin) / 65535 / 2))


def lake_mesh():
    # Polygon along the analytic shoreline, pushed 0.6 m under the bank, then filled.
    t = np.linspace(0, 1, 241)
    th = TW + t * (TE - TW); w = width(t) / 2 + 0.6 * np.sin(np.pi * t) ** 0.3
    outer = [CC + (RC + wi) * np.array([math.cos(a), math.sin(a)]) for a, wi in zip(th, w)]
    inner = [CC + (RC - wi) * np.array([math.cos(a), math.sin(a)]) for a, wi in zip(th, w)]
    pts = outer + inner[-2:0:-1]
    bm = bmesh.new()
    vs = [bm.verts.new((p[0], p[1], W0)) for p in pts]
    es = [bm.edges.new((vs[k], vs[(k + 1) % len(vs)])) for k in range(len(vs))]
    bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=es)
    for f in bm.faces:
        if f.normal.z < 0: f.normal_flip()
    me = bpy.data.meshes.new(LAKE)
    bm.to_mesh(me); bm.free()
    uv = me.uv_layers.new(name='Meter')
    for l in me.loops:
        c = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (c.x, c.y)
    o = bpy.data.objects[LAKE]
    old = o.data; me.materials.append(old.materials[0]); o.data = me
    o.matrix_world.identity()
    if old.users == 0:
        bpy.data.meshes.remove(old)
    xy = np.array([v.co[:2] for v in me.vertices])
    print('ST02 lake: %d tris, extent %.0f x %.0f m, area %.0f m2' % (len(me.polygons), *(xy.max(0) - xy.min(0)),
          sum(p.area for p in me.polygons)))


def water():
    m = bpy.data.materials['ST02 · 月牙泉水体']
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.020, 0.105, 0.085, 1)   # clear green spring water
    b.inputs['Roughness'].default_value = 0.05


def ground_props(z_of):
    # pavilion and its lantern move onto the concave bank; easels and camels follow the
    # new south shore. Original locations are stored on first run.
    pav = bpy.data.objects[PAVILION]
    if 'round3_origin' not in pav:
        for o in bpy.data.objects:
            if not o.library and o.type in ('MESH', 'LIGHT', 'EMPTY'):
                o['round3_origin'] = list(o.location)
    p0 = Vector(pav['round3_origin'])
    shift = Vector((PAV_XY[0] - p0.x, PAV_XY[1] - p0.y, 0))
    moved = []
    for o in bpy.data.objects:
        if o.library or 'round3_origin' not in o:
            continue
        o0 = Vector(o['round3_origin'])
        if o == pav or o.name.startswith('Pavilion lantern'):
            o.location = o0 + shift
        elif o.name.startswith(('泉边画架', 'PHOTO_02')):
            o.location = Vector((o0.x, o0.y + 13.0, o0.z))
        elif o.name.startswith('骆驼'):
            o.location = Vector((o0.x + 20.0, o0.y + 4.0, o0.z))
        else:
            continue
        ground = z_of(o.location.x, o.location.y)
        if o.type == 'LIGHT':
            o.location.z = ground + (o0.z - 43.0)
        else:
            o.location.z = ground + (o0.z - z_of(o0.x, o0.y, original=True))
        moved.append(o.name)
    print('ST02 moved', len(moved), sorted({n.rstrip('0123456789. ') for n in moved}))


def scatter(x, y, z0, H, xs, ys):
    grid0 = np.zeros((len(ys), len(xs))); grid1 = np.zeros_like(grid0)
    ix = np.rint(x - xs.min()).astype(int); iy = np.rint(y - ys.min()).astype(int)
    grid0[iy, ix] = z0; grid1[iy, ix] = H
    def sample(g, px, py):
        fx = np.clip(px - xs.min(), 0, len(xs) - 1.001); fy = np.clip(py - ys.min(), 0, len(ys) - 1.001)
        i0, j0 = fy.astype(int), fx.astype(int); ty, tx = fy - i0, fx - j0
        return (g[i0, j0] * (1 - tx) * (1 - ty) + g[i0, j0 + 1] * tx * (1 - ty)
                + g[i0 + 1, j0] * (1 - tx) * ty + g[i0 + 1, j0 + 1] * tx * ty)
    folder = D / 'stations/ST02_月牙泉/distribution'
    for f in sorted(folder.glob('*.bin')):
        a = np.frombuffer(f.read_bytes(), '<f4').reshape(-1, 5).copy()
        src = folder / 'round2' / f.name          # pre-round-3 points, kept for re-runs
        src.parent.mkdir(exist_ok=True)
        if src.exists():
            a = np.frombuffer(src.read_bytes(), '<f4').reshape(-1, 5).copy()
        else:
            src.write_bytes(a.tobytes())
        inpatch = (a[:, 0] > xs.min()) & (a[:, 0] < xs.max()) & (a[:, 1] > ys.min()) & (a[:, 1] < ys.max())
        h0 = sample(grid0, a[:, 0], a[:, 1]); h1 = sample(grid1, a[:, 0], a[:, 1])
        wet = lake_sdf(a[:, 0], a[:, 1]) < 1.0
        drop = inpatch & ((np.abs(h1 - h0) > 2.5) | wet)
        keep = a[~drop]
        k = (keep[:, 0] > xs.min()) & (keep[:, 0] < xs.max()) & (keep[:, 1] > ys.min()) & (keep[:, 1] < ys.max())
        keep[k, 2] += (sample(grid1, keep[k, 0], keep[k, 1]) - sample(grid0, keep[k, 0], keep[k, 1])).astype(np.float32)
        f.write_bytes(keep.astype('<f4').tobytes())
        print('ST02 scatter', f.name, len(a), '->', len(keep))
    return lambda px, py, original=False: float(sample(grid0 if original else grid1, np.array([px]), np.array([py]))[0])


def camera():
    cam = bpy.data.objects['02 · 月牙泉木楼']
    if 'round3_origin' not in cam:
        cam['round3_origin'] = list(cam.location); cam['round3_rot'] = list(cam.rotation_euler); cam['round3_lens'] = cam.data.lens
    pos = Vector(CAM_POS); tgt = Vector(CAM_TARGET)
    cam.location = pos
    cam.rotation_euler = (tgt - pos).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = CAM_LENS
    cam.data['hero_phase'] = HERO_PHASE        # solar_clock phase this camera is judged in (4 = afternoon)
    print('ST02 camera', tuple(round(c, 1) for c in pos), 'lens', CAM_LENS)


CAMEL_TRAIL = [(-58, 18), (-66, 28), (-80, 46), (-98, 68), (-118, 90)]
# Round 4: 36 m above the water (round 3: 42 m), over the through-road so the road lies
# below the frame, looking north 5 deg down with a 16 mm lens: both horns (96 m away) fit,
# the inner shore reads concave, and the sinuous crest (+9 deg) is the skyline with the low
# sun just behind it. The Danxia props fall behind the camera; the ST03 slopes fall just
# outside the right edge.
# Round 6: framed like References/ST02_月牙泉/R4_b - high over the south-east shore (70 m above
# the ground, 71 m above the water), looking north-west down over the crescent to the temple
# cluster and its three-tier tower, with the long ridge behind and sky above; afternoon sun
# (phase 4). The two candidates standing on the ridge itself only saw their own slope, and
# there is no dune this high on the south-east shore.
CAM_POS = (90.0, 40.0, 113.0)
CAM_TARGET = (-50.0, 210.0, 60.0)
CAM_LENS = 30.0
HERO_PHASE = 4

if __name__ == '__main__':
    x, y, z0, H, xs, ys = terrain()
    heightmap(x, y, H, xs, ys)
    z_of = scatter(x, y, z0, H, xs, ys)
    lake_mesh()
    water()
    ground_props(z_of)
    camera()
    bpy.ops.wm.save_mainfile(compress=True)
    print('ST02 crescent done')
