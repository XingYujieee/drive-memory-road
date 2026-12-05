"""ST07 上海 round 12: Bund facades with warm uplighting, and the skyline kept as real geometry far away.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07_r12.py
Run after build_st07_r7.py.

1. The Bund. The nine riverside blocks, the Custom House and the HSBC building were boxes in dark granite with grid
   windows: at blue hour, arriving along the river road, they read as black blocks. Each gets a river facade of its
   own (in front of its east face): a rusticated ground floor with arched doors and tall windows, a string course,
   a giant order of pilasters, framed windows with sills and lintels (pediments on the piano nobile of every other
   building), a frieze, a projecting cornice and a parapet with piers (an attic pediment on some). Pale warm stone
   (the shared granite scan), dark glass, some windows lit. The floodlighting is an emission map on a second UV set
   ('Wash', per bay and storey): a warm cone up each pilaster from a lamp at its foot, a glow along the base and the
   light caught under the cornice; the material carries `dusk_emission`, so the runtime's sun clock switches it off
   by day and raises it at dusk, blue hour and night (env/phases.json emission_by_phase).
2. The far tier. Lujiazui (the four towers, the Pearl, the riverside blocks and fill) and the Bund are marked
   `far_mesh` (the Bund by its new facades, the blocks behind them stay cards): pack_station.mjs keeps them as simplified meshes with their textured materials at LOD2 instead of
   flat-coloured clay cards (grey boxes in the haze from the Nanjing road).
"""
import math
import random
import bpy, bmesh
import numpy as np

STONE, LIT, DARK = 0, 1, 2
BLOCKS = [o for o in bpy.data.objects if o.type == 'MESH' and (o.name.startswith('外滩滨江石构立面') or o.name in ('外滩海关钟楼', '汇丰穹顶'))]
for o in [o for o in bpy.data.objects if o.name.startswith('外滩立面 · ')]:
    bpy.data.objects.remove(o, do_unlink=True)

# ---------- materials ----------
def wash_image():
    """per bay (u) and storey height (v): lamps at the pilasters (u = 0, 1), cones widening upward, a glow along the
    base, light caught under the cornice"""
    W, H = 128, 256
    u = (np.arange(W) + 0.5) / W; v = (np.arange(H) + 0.5) / H
    U, V = np.meshgrid(u, v)
    du = np.minimum(U, 1 - U)
    cone = np.exp(-(du / (0.07 + 0.30 * V)) ** 2) * (1 - V) ** 0.9 * (1.0 - 0.35 * V)
    base = (1 - V) ** 6 * 0.45
    cornice = np.exp(-((V - 0.86) / 0.035) ** 2) * 0.55
    I = np.clip(cone + base + cornice, 0, 1.4) / 1.4
    col = np.array([1.0, 0.64, 0.33])
    rgba = np.ones((H, W, 4), dtype=np.float32); rgba[..., :3] = I[..., None] * col
    img = bpy.data.images.get('SH07 外滩泛光') or bpy.data.images.new('SH07 外滩泛光', W, H, alpha=False)
    img.scale(W, H); img.pixels.foreach_set(rgba.ravel()); img.file_format = 'PNG'; img.pack()
    return img


def stone_material(wash):
    m = bpy.data.materials.get('SH07 · 外滩石材')
    if m:
        bpy.data.materials.remove(m)
    src = bpy.data.materials['PBR / granite / near / Meter']
    m = src.copy(); m.name = 'SH07 · 外滩石材'
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    # the scan's base colour, warmed and lightened toward Bund granite / Suzhou stone
    tex = next(n for n in nt.nodes if n.type == 'TEX_IMAGE' and 'color' in n.image.name)
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1.0
    mix.inputs[7].default_value = (1.25, 1.12, 0.92, 1.0)
    for l in list(b.inputs['Base Color'].links):
        nt.links.remove(l)
    nt.links.new(tex.outputs['Color'], mix.inputs[6]); nt.links.new(mix.outputs[2], b.inputs['Base Color'])
    uvw = nt.nodes.new('ShaderNodeUVMap'); uvw.uv_map = 'Wash'
    tw = nt.nodes.new('ShaderNodeTexImage'); tw.image = wash; tw.interpolation = 'Linear'
    nt.links.new(uvw.outputs['UV'], tw.inputs['Vector']); nt.links.new(tw.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 0.55
    m['dusk_emission'] = 1.0
    return m


def glass_material(name, lit):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.035, 0.04, 0.05, 1) if not lit else (0.06, 0.045, 0.03, 1)
    b.inputs['Roughness'].default_value = 0.12; b.inputs['Metallic'].default_value = 0.0
    if lit:
        b.inputs['Emission Color'].default_value = (1.0, 0.55, 0.24, 1); b.inputs['Emission Strength'].default_value = 0.32
        m['dusk_emission'] = 1.0
    return m


wash = wash_image()
MATS = [stone_material(wash), glass_material('SH07 · 外滩窗 · 亮', True), glass_material('SH07 · 外滩窗 · 暗', False)]


# ---------- facade ----------
class F:
    """a facade in its own frame: a along the front (metres from its south end), h height above ground, d out of the
    wall (east); written as Blender x = x0 + d, y = y0 + a, z = h"""
    def __init__(self, x0, y0, z0, A=(0.0, 1.0), N=(1.0, 0.0)):
        self.bm = bmesh.new(); self.x0, self.y0, self.z0, self.A, self.N = x0, y0, z0, A, N      # A x up = N (front faces outward)
    def v(self, a, h, d):
        return self.bm.verts.new((self.x0 + self.A[0] * a + self.N[0] * d, self.y0 + self.A[1] * a + self.N[1] * d, self.z0 + h))
    def quad(self, p, mat):
        f = self.bm.faces.new([self.v(*q) for q in p]); f.material_index = mat; return f
    def box(self, a0, a1, h0, h1, d0, d1, mat=STONE, back=False):
        """front (d1), top, bottom, the two ends; the back face only if asked"""
        Q = self.quad
        Q([(a0, h0, d1), (a1, h0, d1), (a1, h1, d1), (a0, h1, d1)], mat)
        Q([(a0, h1, d0), (a0, h1, d1), (a1, h1, d1), (a1, h1, d0)], mat)
        Q([(a0, h0, d0), (a1, h0, d0), (a1, h0, d1), (a0, h0, d1)], mat)
        Q([(a0, h0, d0), (a0, h0, d1), (a0, h1, d1), (a0, h1, d0)], mat)
        Q([(a1, h0, d0), (a1, h1, d0), (a1, h1, d1), (a1, h0, d1)], mat)
        if back:
            Q([(a1, h0, d0), (a0, h0, d0), (a0, h1, d0), (a1, h1, d0)], mat)
    def opening(self, a0, a1, h0, h1, depth, mat, arch=False):
        """a window or door set into the wall plane (d = 0): reveals and the pane `depth` behind"""
        Q = self.quad; top = h1
        if arch:
            r = (a1 - a0) / 2; c = (a0 + a1) / 2; n = 6
            pts = [(c + r * math.cos(math.pi * i / n), h1 - r + r * math.sin(math.pi * i / n)) for i in range(n + 1)]
            for (pa, ph), (qa, qh) in zip(pts, pts[1:]):
                Q([(pa, ph, 0), (qa, qh, 0), (qa, qh, -depth), (pa, ph, -depth)], STONE)
                Q([(qa, qh, 0), (pa, ph, 0), (pa, h1, 0), (qa, h1, 0)][::-1], STONE)          # spandrel: wall up to the opening's top
            Q([(a0, h0, -depth), (a1, h0, -depth), (a1, h1 - r, -depth), (a0, h1 - r, -depth)], mat)
            fan = [self.v(c, h1 - r, -depth)] + [self.v(a, h, -depth) for a, h in pts]
            for i in range(1, len(fan) - 1):
                self.bm.faces.new((fan[0], fan[i], fan[i + 1])).material_index = mat
            top = h1 - r
        else:
            Q([(a0, h0, -depth), (a1, h0, -depth), (a1, h1, -depth), (a0, h1, -depth)], mat)
            Q([(a0, h1, -depth), (a1, h1, -depth), (a1, h1, 0), (a0, h1, 0)], STONE)
        Q([(a0, top, -depth), (a0, top, 0), (a0, h0, 0), (a0, h0, -depth)], STONE)
        Q([(a1, top, 0), (a1, top, -depth), (a1, h0, -depth), (a1, h0, 0)], STONE)
        Q([(a0, h0, 0), (a1, h0, 0), (a1, h0, -depth), (a0, h0, -depth)], STONE)
    def wall(self, a0, a1, h0, h1, holes):
        """the wall plane between a0..a1, h0..h1 minus rectangular holes [(a0, a1, h0, h1)] (holes sorted, one row
        per band): split into horizontal bands at the holes' edges"""
        cuts = sorted({h0, h1, *[h for x in holes for h in (x[2], x[3])]})
        for lo, hi in zip(cuts, cuts[1:]):
            row = sorted([x for x in holes if x[2] <= lo and x[3] >= hi])
            a = a0
            for x in row:
                if x[0] > a:
                    self.quad([(a, lo, 0), (x[0], lo, 0), (x[0], hi, 0), (a, hi, 0)], STONE)
                a = max(a, x[1])
            if a1 > a:
                self.quad([(a, lo, 0), (a1, lo, 0), (a1, hi, 0), (a, hi, 0)], STONE)


def facade(ob, k, side='east'):
    rnd = random.Random(20261205 + k + (0 if side == 'east' else 77))
    vs = [ob.matrix_world @ v.co for v in ob.data.vertices]
    xe = max(v.x for v in vs); xw = min(v.x for v in vs); ya = min(v.y for v in vs); yb = max(v.y for v in vs)
    front = [v.z for v in vs if v.x > xe - 3.0]
    top = min(max(front), 58.0)
    z0 = 36.0
    H = top - z0
    if side == 'east':
        W = yb - ya; f = F(xe + 0.03, ya, z0)
    elif side == 'north':                     # the row's north end, toward the road from Nanjing: along runs west
        W = xe - xw; f = F(xe, yb + 0.03, z0, A=(-1.0, 0.0), N=(0.0, 1.0))
    else:
        W = xe - xw; f = F(xw, ya - 0.03, z0, A=(1.0, 0.0), N=(0.0, -1.0))
    nb = max(5, round(W / 4.1)); bay = W / nb
    GF = 5.0; SC = 0.35                                   # ground floor, string course
    PAR = 1.1; COR = 1.05                                 # parapet, cornice + frieze band
    zf = H - PAR - COR                                    # top of the wall field (frieze below the cornice)
    nf = max(2, int((zf - GF - SC - 0.6) / 3.6)); fh = (zf - GF - SC - 0.6) / nf
    style = k % 3                                         # 0: pediments on the piano nobile, 1: plain + attic pediment, 2: arched upper windows
    holes = []
    # ground floor: arched door in the middle bay(s), tall windows in the rest
    mid = nb // 2
    for i in range(nb):
        a0, a1 = i * bay, (i + 1) * bay
        if i == mid or (nb % 2 == 0 and i == mid - 1 and style == 1):
            w = min(bay * 0.62, 3.2); c = (a0 + a1) / 2; holes.append((c - w / 2, c + w / 2, 0.0, 4.2)); f.opening(c - w / 2, c + w / 2, 0.0, 4.2, 0.6, DARK, arch=True)
        else:
            w = bay * 0.42; c = (a0 + a1) / 2; holes.append((c - w / 2, c + w / 2, 0.9, 3.9)); f.opening(c - w / 2, c + w / 2, 0.9, 3.9, 0.3, LIT if rnd.random() < 0.55 else DARK, arch=(style == 2))
    # upper floors
    for j in range(nf):
        h0 = GF + SC + 0.6 + j * fh + fh * 0.18; h1 = h0 + fh * 0.6
        for i in range(nb):
            c = (i + 0.5) * bay; w = min(bay * 0.38, 1.7)
            arch = style == 2 and j == nf - 1
            holes.append((c - w / 2, c + w / 2, h0, h1)); f.opening(c - w / 2, c + w / 2, h0, h1, 0.28, LIT if rnd.random() < 0.34 else DARK, arch=arch)
            f.box(c - w / 2 - 0.12, c + w / 2 + 0.12, h0 - 0.16, h0, 0.0, 0.14)                 # sill
            if j == 0 and style == 0:                                                             # piano nobile: pediment
                f.box(c - w / 2 - 0.2, c + w / 2 + 0.2, h1 + 0.05, h1 + 0.25, 0.0, 0.16)
                pa = [f.v(c - w / 2 - 0.25, h1 + 0.25, 0.16), f.v(c + w / 2 + 0.25, h1 + 0.25, 0.16), f.v(c, h1 + 0.75, 0.16)]
                f.bm.faces.new(pa).material_index = STONE
            elif not arch and j == nf - 1:
                f.box(c - w / 2 - 0.1, c + w / 2 + 0.1, h1, h1 + 0.22, 0.0, 0.1)                  # lintel (top floor)
    f.wall(0.0, W, 0.0, zf, holes)
    # rustication: the ground floor's courses, proud bands with grooves between them (above the openings' heads, and
    # the piers' courses as one band per course across the front: the openings' reveals cut through them visually)
    for c in range(int(GF / 0.62)):
        lo, hi = c * 0.62 + 0.04, (c + 1) * 0.62 - 0.04
        if hi < 3.9 and lo > 0.9: continue
        f.box(-0.05, W + 0.05, lo, hi, 0.0, 0.06)
    f.box(-0.1, W + 0.1, GF, GF + SC, 0.0, 0.3)                                                 # string course
    f.box(-0.1, W + 0.1, -0.2, 0.5, 0.0, 0.25)                                                  # plinth
    for i in range(nb + 1):                                                                     # giant-order pilasters
        a = i * bay
        f.box(a - 0.28, a + 0.28, GF + SC, zf, 0.0, 0.18)
    f.box(-0.1, W + 0.1, zf, zf + 0.55, 0.0, 0.12)                                              # frieze
    f.box(-0.25, W + 0.25, zf + 0.55, zf + 0.72, 0.0, 0.45)                                     # bed moulding
    f.box(-0.4, W + 0.4, zf + 0.72, zf + COR, 0.0, 0.95)                                        # corona
    f.box(0.0, W, zf + COR, H, -0.2, 0.05)                                                     # parapet
    for i in range(nb + 1):
        a = i * bay; f.box(a - 0.3, a + 0.3, zf + COR, H + 0.25, -0.2, 0.15)
    if style == 1:                                                                              # attic pediment over the middle
        c = W / 2; hw = min(W * 0.22, 6.0)
        f.box(c - hw, c + hw, H, H + 0.4, -0.2, 0.2)
        pa = [f.v(c - hw - 0.2, H + 0.4, 0.2), f.v(c + hw + 0.2, H + 0.4, 0.2), f.v(c, H + 2.6, 0.2)]
        f.bm.faces.new(pa).material_index = STONE
        pb = [f.v(c - hw - 0.2, H + 0.4, -0.2), f.v(c, H + 2.6, -0.2), f.v(c + hw + 0.2, H + 0.4, -0.2)]
        f.bm.faces.new(pb).material_index = STONE
    bmesh.ops.remove_doubles(f.bm, verts=f.bm.verts, dist=1e-4)
    f.bm.normal_update()
    name = '外滩立面 · ' + ob.name + ('' if side == 'east' else ' · ' + {'north': '北端', 'south': '南端'}[side])
    me = bpy.data.meshes.new(name); f.bm.to_mesh(me); f.bm.free()
    for m in MATS:
        me.materials.append(m)
    # UVs: 'Meter' world metres (the scan's scale), 'Wash' per bay (u) and per facade height (v)
    uvm = me.uv_layers.new(name='Meter'); uvw = me.uv_layers.new(name='Wash')
    for p in me.polygons:
        n = p.normal
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            if abs(n.z) > max(abs(n.x), abs(n.y)): uvm.data[li].uv = (c.y, c.x)
            elif abs(n.x) >= abs(n.y): uvm.data[li].uv = (c.y, c.z)
            else: uvm.data[li].uv = (c.x, c.z)
            along = (c.x - f.x0) * f.A[0] + (c.y - f.y0) * f.A[1]
            uvw.data[li].uv = (along / bay, min(0.999, max(0.001, (c.z - z0) / H)))
        p.use_smooth = False
    o = bpy.data.objects.new(name, me)
    for c in ob.users_collection:
        c.objects.link(o)
    o['far_mesh'] = 1; o['far_ratio'] = 0.035
    print(o.name, 'bays', nb, 'floors', nf, 'H', round(H, 1), 'verts', len(me.vertices), 'faces', len(me.polygons))
    return o


for k, ob in enumerate(sorted(BLOCKS, key=lambda o: o.name)):
    facade(ob, k)                                         # (the block itself stays a far card behind its facade)
# the two ends of the row (the north end faces the road arriving from Nanjing)
ends = sorted(BLOCKS, key=lambda o: min((o.matrix_world @ v.co).y for v in o.data.vertices))
facade(ends[-1], 40, 'north'); facade(ends[0], 41, 'south')

# ---------- the skyline at the far tier ----------
import re
SKY = re.compile(r'^(东方明珠|上海中心|环球金融中心|金茂大厦|陆家嘴|SH07 r[456] · (陆家嘴|浦东滨江低层|上海中心与环球冠灯|金茂塔檐灯)|SH07 r5 · 国际会议中心)')
n = 0
for o in bpy.data.objects:
    if o.type == 'MESH' and SKY.match(o.name):
        o['far_mesh'] = 1; o['far_ratio'] = 0.025 if o.name.startswith(('上海中心', '东方明珠 · 观光层')) else 0.045; n += 1
print('far_mesh skyline objects', n)
bpy.ops.wm.save_mainfile(compress=True)
