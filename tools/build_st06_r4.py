"""ST06 吉萨 round 4: weathered stepped pyramids, a gentle west bank with a village.

blender -b --factory-startup stations/ST06_吉萨/ST06.blend -P tools/build_st06_r4.py
Run after tools/build_st06_river.py (round 3: water level, east-bank fields, camera).

Pyramids. Today's Khufu and Menkaure show their stepped core, not smooth casing. Each
pyramid is rebuilt as real courses: course height 0.55-1.5 m (taller at the bottom, as
measured on Khufu, ~200 courses), each course stepped in by height / tan(slope) with
+-25 cm jitter per face, so faces seen edge-on have a ragged silhouette. Corners are
eroded by a chamfer that wanders between 0.3 and 3.5 m over a few courses. Khufu ends in
the ~10 m truncated top. Khafre keeps the top ~22 % as smoother, paler casing over its
stepped core. Rubble (four rock prototypes, instanced) and sand drifts lie against the
bases. Base sizes and heights stay as before (230.3 / 215.3 / 102.2 m).

West bank. Round 3 left a 25 m smooth escarpment between the river and the plateau that
hid the pyramid bases from camera 06. The ground west of the 39.4 m shoreline now rises
gently (39.4 m at the water, ~48 m after 160 m), the pyramids sit on levelled pads at the
new grade, and the three pyramids move 70 m west to leave room for a palm grove and a
cluster of flat-roofed mud-brick houses between the river and the plateau (shift 70 m:
further would put Khafre over the part of ST06 that has no terrain).
The edit blends back to the original DEM-derived tiles within 60 m of the region and fades
to zero 40 m before any outer ST06 tile edge (tile_0_0's north edge borders ST02), so no
edge shared with a neighbour station changes; the runtime height tiles are
rewritten from the edited meshes (16-bit, first row = minimum y).
Re-runnable: original heights live in 'z_original' and object locations in 'round4_loc'.
"""
import json, math, random, struct, sys, zlib
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

D = Path(__file__).resolve().parents[1]
ST = D / 'stations/ST06_吉萨'
GEN = 'GZ06 r4 · '
SHIFT = -70.0
PYRS = [('胡夫 / KHUFU · masonry', 230.3, 139.0, 'khufu'), ('哈夫拉 / KHAFRE · masonry', 215.3, 136.4, 'khafre'),
        ('孟卡拉 / MENKAURE · masonry', 102.2, 61.0, 'menkaure')]
BOX = (-900.0, -420.0, 180.0)      # x min, y min, y max of the regraded west bank (east limit: shoreline)
BLEND = 60.0


# ------------------------------------------------------------------ terrain
def shoreline():
    """x of the 39.4 m contour on the west side of the river, as a function of y."""
    o = bpy.data.objects['尼罗河 · 曲流']
    V = np.array([tuple(o.matrix_world @ v.co) for v in o.data.vertices])
    ys = np.arange(V[:, 1].min(), V[:, 1].max(), 6.0)
    xs = []
    for y in ys:
        m = np.abs(V[:, 1] - y) < 6
        xs.append(V[m, 0].min() + 3.0 if m.any() else np.nan)      # mesh edge is tucked 3 m inland
    xs = np.array(xs); ok = ~np.isnan(xs)
    return lambda y: np.interp(y, ys[ok], xs[ok])


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def outer_edges():
    m = json.loads((D / 'world_manifest.json').read_text())
    st = next(s for s in m['stations'] if s['id'] == 'ST06')
    ids = {t['id']: t for t in st['tiles']}; segs = []
    for t in st['tiles']:
        i, j = map(int, t['id'].split('_')[1:]); x0, y0 = t['xy_local']; L = t['size_m']
        if f'tile_{i - 1}_{j}' not in ids: segs.append(((x0, y0), (x0, y0 + L)))
        if f'tile_{i + 1}_{j}' not in ids: segs.append(((x0 + L, y0), (x0 + L, y0 + L)))
        if f'tile_{i}_{j - 1}' not in ids: segs.append(((x0, y0), (x0 + L, y0)))
        if f'tile_{i}_{j + 1}' not in ids: segs.append(((x0, y0 + L), (x0 + L, y0 + L)))
    return segs


SEGS = outer_edges()


def outer_dist(x, y):
    d = np.full(np.shape(x), np.inf)
    for (ax, ay), (bx, by) in SEGS:
        dx, dy = bx - ax, by - ay; l2 = dx * dx + dy * dy
        t = np.clip(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1)
        d = np.minimum(d, np.hypot(x - ax - t * dx, y - ay - t * dy))
    return d


def grade(x, y, z0, shore, pads):
    s = shore(y) - x                                                     # metres inland of the waterline
    T = 39.4 + 8.6 * smoothstep(0, 160, s) + 0.6 * np.sin(x * 0.031 + 1.7) * np.sin(y * 0.027) * smoothstep(20, 80, s)
    for (cx, cy, half, zpad) in pads:                                    # levelled rock pads under the pyramids
        d = np.maximum(np.abs(x - cx), np.abs(y - cy)) - half - 8
        w = 1 - smoothstep(0, 30, d)
        T = T * (1 - w) + zpad * w
    # at the waterline: the old escarpment top must never leak into the new bank, so where the
    # old ground is higher than the grade the grade wins; below it (river bed) blend in 5 m
    ws = smoothstep(-1, 4, s)
    local = np.where(z0 > T, T, z0 * (1 - ws) + T * ws)
    dx = np.maximum(BOX[0] - x, 0); dy = np.maximum(np.maximum(BOX[1] - y, y - BOX[2]), 0)
    w = (1 - smoothstep(0, BLEND, np.hypot(dx, dy))) * (s > -6)
    w *= smoothstep(4, 40, outer_dist(x, y))                             # never move an outer tile edge
    return z0 * (1 - w) + local * w


def write_png16(path, arr):
    h, w = arr.shape
    raw = b''.join(b'\x00' + arr[r].astype('>u2').tobytes() for r in range(h))
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    Path(path).write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 16, 0, 0, 0, 0))
                           + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def read_png16(path):
    b = Path(path).read_bytes(); i = 8; idat = b''
    while i < len(b):
        n = struct.unpack('>I', b[i:i + 4])[0]; t = b[i + 4:i + 8]; d = b[i + 8:i + 8 + n]; i += 12 + n
        if t == b'IHDR': w, h = struct.unpack('>II', d[:8])
        if t == b'IDAT': idat += d
    raw = zlib.decompress(idat); stride = w * 2; out = np.zeros((h, stride), np.int32); prev = np.zeros(stride, np.int32)
    for r in range(h):
        f = raw[r * (stride + 1)]; line = np.frombuffer(raw[r * (stride + 1) + 1:(r + 1) * (stride + 1)], np.uint8).astype(np.int32)
        cur = np.zeros(stride, np.int32)
        for k in range(stride):
            a = cur[k - 2] if k >= 2 else 0; c = prev[k - 2] if k >= 2 else 0; up = prev[k]
            v = line[k] + (0 if f == 0 else a if f == 1 else up if f == 2 else (a + up) // 2 if f == 3 else
                           (a if abs(up - c) <= abs(a - c) and abs(up - c) <= abs(a + up - 2 * c) else up if abs(a - c) <= abs(a + up - 2 * c) else c))
            cur[k] = v & 255
        out[r] = cur; prev = cur
    return out.astype(np.uint8).view('>u2').reshape(h, w).astype(np.float64)


def terrain(pads):
    shore = shoreline()
    m = json.loads((D / 'world_manifest.json').read_text())
    st = next(s for s in m['stations'] if s['id'] == 'ST06')
    changed = 0
    for t in st['tiles']:
        o = bpy.data.objects[t['id']]; me = o.data; n = len(me.vertices)
        co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        if 'z_original' in me.attributes:
            z0 = np.empty(n, np.float32); me.attributes['z_original'].data.foreach_get('value', z0)
        else:
            z0 = co[:, 2].copy(); me.attributes.new('z_original', 'FLOAT', 'POINT').data.foreach_set('value', z0)
        wx = co[:, 0] + o.matrix_world.translation.x; wy = co[:, 1] + o.matrix_world.translation.y
        z = grade(wx.astype(float), wy.astype(float), z0.astype(float), shore, pads)
        co[:, 2] = z; me.vertices.foreach_set('co', co.ravel()); me.update()
        # rewrite the runtime tile from the mesh (unchanged samples re-encode to the same value)
        png = ST / t['file']; g = read_png16(png); z0r, z1r = t['z_range_m']
        step = t['size_m'] / (t['samples'] - 1); x0, y0 = t['xy_local']
        i = np.rint((wx - x0) / step).astype(int); j = np.rint((wy - y0) / step).astype(int)
        new = g.copy(); new[j, i] = np.rint((z - z0r) / (z1r - z0r) * 65535)
        # edges not shared with another ST06 tile may border a neighbour station: they must not move
        ids = {tt['id'] for tt in st['tiles']}; ti, tj = map(int, t['id'].split('_')[1:])
        ext = []
        if f'tile_{ti - 1}_{tj}' not in ids: ext.append(new[:, 0] - g[:, 0])
        if f'tile_{ti + 1}_{tj}' not in ids: ext.append(new[:, -1] - g[:, -1])
        if f'tile_{ti}_{tj - 1}' not in ids: ext.append(new[0] - g[0])
        if f'tile_{ti}_{tj + 1}' not in ids: ext.append(new[-1] - g[-1])
        assert not np.any(np.concatenate(ext)), f"{t['id']}: an outer tile edge changed"
        d = int((new != g).sum())
        if d:
            write_png16(png, np.clip(new, 0, 65535).astype(np.uint16)); changed += d
    print('ST06 terrain: %d height samples regraded, outer tile edges unchanged' % changed)
    return shore


def bvh():
    bm = bmesh.new()
    for o in bpy.data.collections['terrain'].objects:
        if o.type != 'MESH': continue
        t = bmesh.new(); t.from_mesh(o.data); t.transform(o.matrix_world)
        me = bpy.data.meshes.new('_t'); t.to_mesh(me); t.free(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    tree = BVHTree.FromBMesh(bm); bm.free(); return tree


# ------------------------------------------------------------------ pyramids
def stepped(base, height, seed, cap_from=None, truncate=0.0):
    """Stepped core. Returns bmesh; local frame: base centred at origin, z up."""
    rng = random.Random(seed)
    slope = math.atan(height / (base / 2))
    zs = [0.0]
    while zs[-1] < height - truncate - 0.5:
        frac = zs[-1] / height
        zs.append(zs[-1] + rng.uniform(0.55, 0.95) * (1.5 - 0.7 * frac))
    zs[-1] = height - truncate
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter'); cuv_ = bm.loops.layers.uv.new('Course')
    cham = 1.5
    rings = []
    for k, z in enumerate(zs):
        a = (base / 2) * (1 - z / height)
        cham = min(3.5, max(0.3, cham + rng.uniform(-0.6, 0.6))) if rng.random() > 0.07 else rng.uniform(4.0, 9.0)   # occasional deep corner bite
        cham = cham if cham <= 3.5 else cham * 0.7 + 1.0
        jit = [rng.uniform(-0.25, 0.25) for _ in range(4)]
        rings.append((z, a, cham, jit))
    def ring(a, c, jit, z):
        e, nn, w, s = (a + jit[0], a + jit[1], a + jit[2], a + jit[3])   # east, north, west, south half-widths
        c = min(c, a * 0.4)
        pts = [(e, -s + c), (e, nn - c), (e - c, nn), (-w + c, nn), (-w, nn - c), (-w, -s + c), (-w + c, -s), (e - c, -s)]
        return [bm.verts.new((x, y, z)) for x, y in pts]
    def quads(r0, r1, k, riser, z0=0.0, z1=1.0):
        off = rng.uniform(0, 48)
        for i in range(8):
            j = (i + 1) % 8
            try:
                f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            except ValueError:
                continue
            for loop in f.loops:
                c = loop.vert.co
                if riser:
                    t = Vector((r0[j].co.x - r0[i].co.x, r0[j].co.y - r0[i].co.y, 0)).normalized()
                    along = c.x * t.x + c.y * t.y + off
                    loop[uv].uv = (along, c.z + off * 0.37)
                    # one texture row per course: v = course index + height fraction
                    loop[cuv_].uv = (along, (k % 16) + 0.02 + 0.96 * (c.z - z0) / max(z1 - z0, 1e-3))
                else:
                    loop[uv].uv = (c.x, c.y)
                    loop[cuv_].uv = (c.x + c.y + off, (k % 16) + 0.985)      # tread = worn top edge row
            f.smooth = False
    prev_top = None
    for k in range(len(rings) - 1):
        z, a, c, jit = rings[k]; z1 = rings[k + 1][0]
        if cap_from is not None and z >= cap_from:
            break
        bot = ring(a, c, jit, z); top = ring(a, c, jit, z1)
        quads(bot, top, k, True, z, z1)                                  # riser
        if prev_top is not None:
            quads(prev_top, bot, k, False)                               # tread from previous course
        a2 = rings[k + 1][1]; c2 = rings[k + 1][2]; j2 = rings[k + 1][3]
        prev_top = top
        nxt = ring(a2, c2, j2, z1)
        quads(top, nxt, k, False)
        prev_top = None
        rings[k + 1] = (z1, a2, c2, j2)
        last = nxt
    cap = None
    if cap_from is not None:
        # smooth casing from the last core ring up to the apex
        zc = [r for r in rings if r[0] >= cap_from][0]
        cap = bmesh.new(); cuv = cap.loops.layers.uv.new('Meter')
        a = (base / 2) * (1 - zc[0] / height)
        b = [cap.verts.new(p) for p in [(a, -a, zc[0]), (a, a, zc[0]), (-a, a, zc[0]), (-a, -a, zc[0])]]
        apex = cap.verts.new((0, 0, height))
        for i in range(4):
            f = cap.faces.new((b[i], b[(i + 1) % 4], apex))
            for loop in f.loops:
                c = loop.vert.co; loop[cuv].uv = (c.x + c.y, c.z)
        # ragged lip: the core's top ring tucks under the casing edge
    else:
        top = last
        try:
            f = bm.faces.new(list(reversed(top)) if False else top)
            for loop in f.loops: loop[uv].uv = (loop.vert.co.x, loop.vert.co.y)
        except ValueError:
            pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.01)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm, cap


def rocks():
    rng = random.Random(66)
    out = []
    for k in range(4):
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
        sx, sy, sz = rng.uniform(0.8, 1.4), rng.uniform(0.6, 1.1), rng.uniform(0.35, 0.7)
        for v in bm.verts:
            v.co.x *= sx * rng.uniform(0.8, 1.2); v.co.y *= sy * rng.uniform(0.8, 1.2); v.co.z *= sz * rng.uniform(0.8, 1.2)
        uv = bm.loops.layers.uv.new('Meter')
        for f in bm.faces:
            for loop in f.loops: loop[uv].uv = (loop.vert.co.x + loop.vert.co.z, loop.vert.co.y)
        me = bpy.data.meshes.get(f'{GEN}rubble proto {k}') or bpy.data.meshes.new(f'{GEN}rubble proto {k}')
        bm.to_mesh(me); bm.free(); out.append(me)
    return out


def block_maps(seed=6006, W=1024, H=512, span_m=48.0, rows=16):
    """Course texture: one row per course, span_m metres along. Blocks 0.9-2.8 m long with
    staggered joints, per-block tone/hue, a worn and lit top edge, chipped corners (darker,
    recessed in the normal map) and ~5 % missing blocks (deep shadowed recess)."""
    rng = np.random.default_rng(seed)
    px = W / span_m; rh = H // rows
    col = np.zeros((H, W, 3)); nz = np.zeros((H, W, 3)); nz[..., 2] = 1; rough = np.full((H, W), 0.85)
    base = np.array([0.33, 0.29, 0.235])                              # grey-beige Tura/Giza limestone
    yy = np.arange(rh)[:, None] / rh                                  # 0 bottom .. 1 top of course
    for r in range(rows):
        y0 = r * rh; x = rng.uniform(0, 2.0)
        row_tone = rng.uniform(0.9, 1.08)
        while x < span_m + 3:
            L = rng.uniform(0.9, 2.8); a, b = int(x * px), int((x + L) * px)
            xs = np.arange(a, b) % W
            tone = row_tone * (rng.uniform(0.6, 0.85) if rng.random() < 0.3 else rng.uniform(0.85, 1.22))
            hue = np.array([1.0, rng.uniform(0.96, 1.02), rng.uniform(0.92, 1.05)])
            c = base * tone * hue
            u = (np.arange(b - a) / max(b - a - 1, 1))[None, :]       # 0..1 along the block
            shade = 0.86 + 0.18 * yy                                  # lower face in its own shadow
            wear = np.clip((yy - 0.82) / 0.18, 0, 1)                  # rounded, sun-catching top edge
            edge = np.minimum(u, 1 - u) * (b - a)                     # px to the vertical joint
            joint = np.clip(edge / 2.5, 0, 1)
            blk = c * (shade + 0.22 * wear)[..., None] * (0.35 + 0.65 * joint)[..., None]
            n = np.zeros((rh, b - a, 3)); n[..., 2] = 1
            n[..., 1] += 0.55 * wear                                  # top edge rolls toward the sky
            n[..., 0] += np.where(u < 0.5, -1, 1) * 0.6 * (1 - joint)
            if rng.random() < 0.05:                                   # missing block: deep recess
                blk = np.broadcast_to(c * 0.22, blk.shape).copy(); n[..., :2] = 0
            else:
                for _ in range(rng.integers(0, 3)):                   # chipped corners
                    cx = rng.choice([0, b - a - 1]); cy = rng.choice([0, rh - 1])
                    R = rng.uniform(3, 9)
                    d = np.hypot(np.arange(b - a)[None, :] - cx, np.arange(rh)[:, None] - cy)
                    m = d < R
                    blk[m] *= 0.55; n[m, 0] += np.sign(cx - (b - a) / 2) * 0.5; n[m, 1] += np.sign(cy - rh / 2) * 0.5
            grain = 1 + 0.08 * rng.standard_normal((rh, b - a))
            col[y0:y0 + rh, xs] = blk * grain[..., None]
            nz[y0:y0 + rh, xs] = n
            rough[y0:y0 + rh, xs] = rng.uniform(0.78, 0.95)
            x += L
        col[y0:y0 + 2] *= 0.3                                         # bed joint below each course
    nz /= np.linalg.norm(nz, axis=-1, keepdims=True)
    one = np.ones((H, W, 1)); f = lambda a: np.concatenate([a, one], -1).astype(np.float32)
    orm = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1)
    return (P._new_packed('GZ06 blocks color', f(np.clip(col, 0, 1)), False, bpy.data.images.get('GZ06 blocks color')),
            P._new_packed('GZ06 blocks normal', f(nz * 0.5 + 0.5), True, bpy.data.images.get('GZ06 blocks normal')),
            P._new_packed('GZ06 blocks orm', f(orm), True, bpy.data.images.get('GZ06 blocks orm')))


def block_material():
    m = P.pbr_material('GZ06 · 金字塔块石', block_maps(), tile_m=1.0, uv='Course', normal_strength=1.0)
    mp = next((n for n in m.node_tree.nodes if n.type == 'MAPPING'), None)
    if mp is None:
        uvn = next(n for n in m.node_tree.nodes if n.type == 'UVMAP')
        mp = m.node_tree.nodes.new('ShaderNodeMapping')
        for t in [n for n in m.node_tree.nodes if n.type == 'TEX_IMAGE']:
            m.node_tree.links.new(mp.outputs['Vector'], t.inputs['Vector'])
        m.node_tree.links.new(uvn.outputs['UV'], mp.inputs['Vector'])
    mp.inputs['Scale'].default_value = (1 / 48.0, 1 / 16.0, 1)
    return m


def materials():
    stone = P.pbr_material('GZ06 · 金字塔叠石', P.texture_set('large_sandstone_blocks', 'GZ06', 1024, 512,
                           tint=(0.82, 0.71, 0.54), tint_mix=0.35, gamma=1.0), tile_m=3.0, uv='Meter', normal_strength=1.6)
    sand = P.pbr_material('GZ06 · 塔基积沙', P.texture_set('sand_01', 'GZ06', 512, 512, tint=(0.80, 0.66, 0.46),
                          tint_mix=0.5), tile_m=1.5, uv='Meter', normal_strength=0.6)
    plaster = P.texture_set('clay_plaster', 'GZ06', 512, 512, gamma=0.85)
    mud = [P.pbr_material('GZ06 · 土坯抹泥', plaster, tile_m=2.0, uv='Meter', base_mult=(0.86, 0.70, 0.52)),
           P.pbr_material('GZ06 · 石灰刷白', plaster, tile_m=2.0, uv='Meter', base_mult=(0.92, 0.88, 0.80))]
    return stone, sand, mud


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def link(name, me, coll, loc, rot=0.0, scale=1.0):
    o = bpy.data.objects.new(name, me); bpy.data.collections[coll].objects.link(o)
    o.location = loc; o.rotation_euler.z = rot; o.scale = (scale, scale, scale)
    return o


def pyramids(tree, stone, sand, casing):
    blocks = block_material()
    protos = rocks()
    for p in protos:
        p.materials.clear(); p.materials.append(stone)
    rng = random.Random(606)
    for name, base, height, key in PYRS:
        o = bpy.data.objects[name]
        bm, cap = stepped(base, height, hash(key) % 1000, cap_from=height * 0.78 if key == 'khafre' else None,
                          truncate=9.0 if key == 'khufu' else 0.0)
        me = bpy.data.meshes.new(name + ' · r4'); bm.to_mesh(me); bm.free()
        me.materials.append(blocks)
        old = o.data
        if 'round4_mesh' not in o:
            o['round4_mesh'] = old.name; old.use_fake_user = True
        o.data = me
        if cap is not None:
            cme = bpy.data.meshes.new(GEN + name + ' casing'); cap.to_mesh(cme); cap.free(); cme.materials.append(casing)
            c = link(GEN + 'Khafre casing cap', cme, 'hero', o.location.copy()); c.rotation_euler = o.rotation_euler.copy()
        tris = sum(len(f.vertices) - 2 for f in me.polygons)
        # rubble and drifts against the base
        M = o.matrix_world
        made = 0
        for side in range(4):
            for k in range(int(base / 3)):
                t = rng.uniform(-0.5, 0.5); out_ = rng.expovariate(1 / 7.0)
                corner = abs(t) > 0.42
                if rng.random() > (0.55 + (0.4 if corner else 0)): continue
                lx, ly = [(base / 2 + out_, t * base), (t * base, base / 2 + out_), (-base / 2 - out_, t * base), (t * base, -base / 2 - out_)][side]
                w = M @ Vector((lx, ly, 0))
                hit = tree.ray_cast(Vector((w.x, w.y, 500)), Vector((0, 0, -1)), 1000)
                if hit[0] is None: continue
                s = rng.uniform(0.5, 2.6) * (1.4 if out_ < 3 else 1.0)
                link(f'{GEN}rubble', protos[rng.randrange(4)], 'props', (w.x, w.y, hit[0].z - 0.15 * s), rng.uniform(0, 6.28), s)
                made += 1
        # sand drifts: one wedge strip per face, 2-5 m high against the face, 18 m out
        bm = bmesh.new(); uvl = bm.loops.layers.uv.new('Meter')
        for side in range(4):
            prev = None
            for k in range(25):
                t = -0.5 + k / 24
                hgt = 1.6 + 1.0 * (0.5 + 0.5 * math.sin(k * 0.33 + side * 2.1))
                pts = []
                for dist, hh in ((-0.6, hgt), (6.0, hgt * 0.45), (18.0, -0.3)):
                    lx, ly = [(base / 2 + dist - hh * 0.8, t * base), (t * base, base / 2 + dist - hh * 0.8),
                              (-base / 2 - dist + hh * 0.8, t * base), (t * base, -base / 2 - dist + hh * 0.8)][side]
                    w = M @ Vector((lx, ly, 0))
                    hit = tree.ray_cast(Vector((w.x, w.y, 500)), Vector((0, 0, -1)), 1000)
                    gz = hit[0].z if hit[0] is not None else w.z
                    pts.append(bm.verts.new((w.x, w.y, gz + max(hh, -0.3))))
                if prev:
                    for a in range(2):
                        try:
                            f = bm.faces.new((prev[a], prev[a + 1], pts[a + 1], pts[a]))
                            for loop in f.loops: loop[uvl].uv = (loop.vert.co.x, loop.vert.co.y)
                        except ValueError:
                            pass
                prev = pts
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        dm = bpy.data.meshes.new(GEN + key + ' drifts'); bm.to_mesh(dm); bm.free(); dm.materials.append(sand)
        for f in dm.polygons:
            if f.normal.z < 0: f.flip()
        link(GEN + key + ' 塔基积沙', dm, 'hero', (0, 0, 0))
        print('ST06 %s: %d courses-mesh tris, %d rubble pieces' % (key, tris, made))


def village(tree, shore, mud):
    rng = random.Random(6066)
    veg = bpy.data.collections['veg']
    names = [f'palm_r2__v{i}' for i in range(3)]
    with bpy.data.libraries.load(str(D / 'shared/lib_vegetation.blend'), link=True, relative=True) as (a, b):
        b.meshes = names
    pm = {m.name: m for m in b.meshes}
    houses = [bmesh.new(), bmesh.new()]
    nh = npalm = 0
    for y in np.arange(-260, 160, 9.0):
        sx = float(shore(y))
        for s in np.arange(14, 110, 9.0):
            x = sx - s + rng.uniform(-3, 3); yy = y + rng.uniform(-3, 3)
            hit = tree.ray_cast(Vector((x, yy, 500)), Vector((0, 0, -1)), 1000)
            if hit[0] is None: continue
            z = hit[0].z
            cluster = 0.5 + 0.5 * math.sin(y * 0.031 + 0.8 + 0.4 * math.sin(s * 0.07)) * math.cos(s * 0.045 - 0.3)
            grove = cluster > 0.62
            if s < 75 and grove and rng.random() < 0.8:                  # palm groves near the water
                v = rng.randrange(3)
                o = bpy.data.objects.new(f'palm / west bank {npalm:03d}', pm[f'palm_r2__v{v}']); veg.objects.link(o)
                o.location = (x, yy, z - 0.2); o.rotation_euler.z = rng.uniform(0, 6.28)
                sc = rng.uniform(0.8, 1.15); o.scale = (sc, sc, sc); o['species'] = 'palm'; o['variant'] = v
                npalm += 1
            elif s >= 30 and cluster < 0.45 and rng.random() < 0.5:     # mud-brick hamlets between the groves
                w, d = rng.uniform(5, 15), rng.uniform(5, 12)
                h = rng.choice([3.0, 3.3, 3.6, 6.2, 6.6, 9.4]) + rng.uniform(-0.3, 0.3)
                r = rng.uniform(-0.25, 0.25)
                hb = houses[0 if rng.random() < 0.7 else 1]; huv = hb.loops.layers.uv.get('Meter') or hb.loops.layers.uv.new('Meter')
                R = Matrix.Rotation(r, 4, 'Z')
                corners = [R @ Vector((cx, cy, 0)) for cx, cy in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2))]
                vb = [hb.verts.new((x + c.x, yy + c.y, z - 0.5)) for c in corners]
                vt = [hb.verts.new((x + c.x, yy + c.y, z + h)) for c in corners]
                vp = [hb.verts.new((x + c.x * 0.97, yy + c.y * 0.97, z + h - 0.5)) for c in corners]   # parapet inner edge
                for i in range(4):
                    j = (i + 1) % 4
                    f = hb.faces.new((vb[i], vb[j], vt[j], vt[i]))
                    for loop in f.loops:
                        c = loop.vert.co; loop[huv].uv = ((c.x + c.y) * 0.7, c.z)
                    f = hb.faces.new((vt[i], vt[j], vp[j], vp[i]))
                    for loop in f.loops: loop[huv].uv = (loop.vert.co.x, loop.vert.co.y)
                f = hb.faces.new(list(reversed(vp)))
                for loop in f.loops: loop[huv].uv = (loop.vert.co.x, loop.vert.co.y)
                nh += 1
    for k, hb in enumerate(houses):
        bmesh.ops.recalc_face_normals(hb, faces=hb.faces)
        me = bpy.data.meshes.new(GEN + f'西岸土坯房 {k}'); hb.to_mesh(me); hb.free(); me.materials.append(mud[k])
        link(GEN + f'西岸土坯房 {k}', me, 'props', (0, 0, 0))
    print('ST06 west bank: %d palms, %d mud-brick houses' % (npalm, nh))


def scatter(tree_old, tree_new):
    folder = ST / 'distribution'
    for f in sorted(folder.glob('*.bin')):
        src = folder / 'round3' / f.name; src.parent.mkdir(exist_ok=True)
        if not src.exists(): src.write_bytes(f.read_bytes())
        a = np.frombuffer(src.read_bytes(), '<f4').reshape(-1, 5).copy()
        keep = []
        for p in a:
            h0 = tree_old.ray_cast(Vector((p[0], p[1], 500)), Vector((0, 0, -1)), 1000)[0]
            h1 = tree_new.ray_cast(Vector((p[0], p[1], 500)), Vector((0, 0, -1)), 1000)[0]
            if h0 is None or h1 is None:
                keep.append(p); continue
            dz = h1.z - h0.z
            if abs(dz) > 0.02:
                if h1.z < 39.2: continue                                  # would sit in the river
                p = p.copy(); p[2] += dz
            keep.append(p)
        f.write_bytes(np.array(keep, '<f4').tobytes())
        print('ST06 scatter', f.name, len(a), '->', len(keep))


def camera():
    cam = bpy.data.objects['06 · 隔河望吉萨']
    cam.location = CAM_POS
    cam.rotation_euler = (Vector(CAM_TARGET) - Vector(CAM_POS)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = CAM_LENS


CAM_POS = (-112.0, 38.0, 54.0)
CAM_TARGET = (-640.0, -95.0, 80.0)
CAM_LENS = 28.0


def main():
    clear()
    tree_old = None
    # restore original terrain first so the old BVH is the true pre-round-4 ground
    for o in bpy.data.collections['terrain'].objects:
        me = o.data
        if o.type == 'MESH' and 'z_original' in me.attributes:
            n = len(me.vertices); co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
            z0 = np.empty(n, np.float32); me.attributes['z_original'].data.foreach_get('value', z0); co[:, 2] = z0
            me.vertices.foreach_set('co', co.ravel()); me.update()
    tree_old = bvh()
    pads = []
    for name, base, height, key in PYRS:
        o = bpy.data.objects[name]
        if 'round4_loc' not in o: o['round4_loc'] = list(o.location)
        o.location = Vector(o['round4_loc']) + Vector((SHIFT, 0, 0))
        pads.append((o.location.x, o.location.y, base / 2 * 1.4, None))
    shore = shoreline()
    # pad heights = the gentle grade at each pyramid centre (without pads)
    pads = [(cx, cy, half, float(grade(np.array([cx]), np.array([cy]), np.array([65.0]), shore, [])[0])) for cx, cy, half, _ in pads]
    terrain(pads)
    for (name, base, height, key), pad in zip(PYRS, pads):
        bpy.data.objects[name].location.z = pad[3] - 0.4
    bpy.context.view_layer.update()
    tree = bvh()
    stone, sand, mud = materials()
    casing = bpy.data.materials['GZ06 · 哈夫拉外包石']
    pyramids(tree, stone, sand, casing)
    village(tree, shore, mud)
    scatter(tree_old, tree)
    camera()
    # flat ground dressing from round 3 (fields, bunds, ditches, track) stays out of the far LOD2
    far_out = [o for o in bpy.data.objects if o.name.startswith('ST06 r3 · ') and o.type == 'MESH']
    for o in far_out: o['max_lod'] = 1
    print('ST06 ground dressing kept out of LOD2:', len(far_out))
    bpy.ops.wm.save_mainfile(compress=True)
    print('ST06 round 4 done; pads', [(round(p[0]), round(p[1]), round(p[3], 1)) for p in pads])


main()
