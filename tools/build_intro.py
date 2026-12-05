"""Intro 'The Drop' (round 10): the first-visit opening of the drive, authored here and played in-engine.

blender -b --factory-startup --disable-autoexec -P tools/build_intro.py
    builds intro/intro.blend from scratch: the cargo plane (hold, ramp, upper door), the pallet with its
    tie-down straps, the chute harness, three parachutes (morph targets: packed -> streamer -> open ->
    collapsed on the ground), the shot cameras, the cloud features, and the baked animation of all of
    them on one 32 s timeline (30 fps), with the shots and sound cues as timeline markers.
blender -b --factory-startup --disable-autoexec intro/intro.blend -P tools/export_intro.py
    writes runtime/drive/intro/intro.glb and timeline.json from the .blend (so the markers, the camera
    bindings and the keys can also be edited by hand in Blender and re-exported).

Everything is in Blender world metres, the frame of world.blend (x east, y north, z up); the plane is
built here (no outside model), as are the pallet and the parachutes. Original design: a generic high-wing
twin-jet freighter in plain grey, no markings; cream and terracotta canopies.

Rig convention (reduced motion): every moving body is NAME_PATH (world keys: the smooth path, level, no
tumble or sway) -> NAME_SWAY (local keys: tumble, pendulum sway, roll, camera shake) -> NAME. The page
drops the *_SWAY tracks under prefers-reduced-motion.
Time: the slow-motion of shot 4 is a warp of 'story time' tau(t) used by the plane, pallet and car.
"""
import math, sys, json
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix, Quaternion, Euler

D = Path(__file__).resolve().parent.parent
OUT = D / 'intro'; OUT.mkdir(exist_ok=True)
FPS, T_END = 30, 32.0
NF = int(T_END * FPS) + 1
T = [f / FPS for f in range(NF)]

# ---------------------------------------------------------------- timing (seconds) -------------
SHOTS = [  # (marker, start, camera)
    ('shot:1 title', 0.0, 'CAM_S2'),        # black; the page draws the title
    ('shot:2 above the clouds', 3.0, 'CAM_S2'),
    ('shot:3 the hold', 8.0, 'CAM_S3'),
    ('shot:4 release', 13.0, 'CAM_S4'),
    ('shot:5 through the clouds', 17.0, 'CAM_S5'),
    ('shot:6 chutes', 22.0, 'CAM_S6'),
    ('shot:7 descent', 23.0, 'CAM_S7'),
    ('shot:8 chase', 29.0, 'CAM_S7'),       # the page swings the camera into the chase view
]
CUES = [  # sound cues (named for the sound pass later) and events the page reacts to
    ('cue:title', 0.4), ('cue:wind_high', 3.0), ('cue:hold_ambience', 8.0), ('cue:light_green', 9.6),
    ('cue:ramp_motor', 9.9), ('cue:wind_ramp_open', 11.0), ('cue:release', 12.4), ('cue:slowmo', 13.3),
    ('cue:wind_fall', 15.8), ('cue:cloud_exit', 18.85), ('cue:memory_047', 20.9),
    ('cue:chute_pop_1', 22.05), ('cue:chute_pop_2', 22.25), ('cue:chute_pop_3', 22.45), ('cue:jolt', 22.32),
    ('cue:pallet_away', 22.4), ('cue:wind_canopy', 23.0), ('cue:landing', 26.9), ('cue:chute_release', 27.35),
    ('cue:chase', 29.0), ('cue:card', 29.9), ('cue:control', 32.0),
]
HOLD_T = 17.9          # if ST01 is not streamed in yet, the page holds here (inside the cloud layer)
SHORT_T = 26.2         # later visits: from here (a second before touchdown) to the end

GREEN_T, RAMP_T0, RAMP_T1, DOOR_T0, DOOR_T1 = 9.6, 9.9, 12.3, 10.0, 12.0
ROLL_T = 12.4          # the pallet starts to roll aft
CLOUD_TOP, CLOUD_BASE = 1975.0, 1830.0      # round 11: the deck's top ~100 m under the plane, so it reads as a sea with relief, not streaks
PLANE_Z, PLANE_V = 2080.0, 68.0          # over the cloud tops (their soft crowns reach ~20 m above the deck top)
PLANE_HEAD = math.radians(157.5)         # heading SSW: the ramp faces NNE, the dusk sun (N) comes in at ~30 deg
TOUCH_T, RELEASE_T, POP_T, JOLT_T, SEP_T = 26.9, 27.35, 22.05, 22.32, 22.40

# ---------------------------------------------------------------- the landing point ------------
# ST01's parked touring wagon (export/ST01/LOD0.glb 'ESTATE · Touring wagon', three (5.2, 40.99, -3.45),
# yaw -21.8 deg): the car the player drives lands exactly where it used to stand
LAND_XY = Vector((5.2, 3.45))
LAND_YAW = math.atan2(-0.371, 0.928)          # rotation about z taking the car's +y to (0.371, 0.928)

man = json.load(open(D / 'world_manifest.json'))
st01 = json.load(open(D / 'export/ST01/station.json'))
det = st01['detail_height']
img = bpy.data.images.load(str(D / 'export/ST01' / det['file']))
img.colorspace_settings.name = 'Non-Color'; img.reload()
W_, H_ = img.size
HD = np.array(img.pixels[:], np.float32).reshape(H_, W_, 4)[..., 0]      # row 0 = south (Blender flips)
z0d, z1d = det['z_range_m']


def ground(x, y):
    """ST01's 0.25 m detail height (what the page and its physics stand on) at world (x, y)"""
    fx = (x - det['xy_local'][0]) / det['step_m']; fy = (y - det['xy_local'][1]) / det['step_m']
    fx = min(W_ - 1.001, max(0, fx)); fy = min(H_ - 1.001, max(0, fy))
    i, j = int(fx), int(fy); u, v = fx - i, fy - j
    h = HD[j, i] * (1 - u) * (1 - v) + HD[j, i + 1] * u * (1 - v) + HD[j + 1, i] * (1 - u) * v + HD[j + 1, i + 1] * u * v
    return z0d + (z1d - z0d) * float(h)


LAND_Z = ground(*LAND_XY)
print('INTRO landing ground z %.2f' % LAND_Z)

# ---------------------------------------------------------------- scene --------------------------
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
sc = bpy.context.scene
sc.name = 'Intro · The Drop'
sc.render.fps = FPS; sc.frame_start = 0; sc.frame_end = NF - 1
sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
sc.unit_settings.system = 'METRIC'
col = bpy.data.collections.new('INTRO'); sc.collection.children.link(col)


def mat(name, rgb, rough=0.6, metal=0.0, emit=None, alpha=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True; p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*rgb, 1); p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal
    if emit: p.inputs['Emission Color'].default_value = (*emit, 1); p.inputs['Emission Strength'].default_value = 1.0
    m.use_backface_culling = False
    return m


M = {
    'skin': mat('INTRO · 机身 fuselage', (0.30, 0.315, 0.33), 0.5, 0.25),
    'skin2': mat('INTRO · 机腹 underside', (0.25, 0.26, 0.28), 0.55, 0.2),
    'glass': mat('INTRO · 舷窗 glass', (0.02, 0.025, 0.03), 0.08, 0.6),
    'fan': mat('INTRO · 风扇 fan', (0.04, 0.04, 0.045), 0.4, 0.7),
    'wall': mat('INTRO · 舱壁 hold wall', (0.30, 0.32, 0.28), 0.85),
    'rib': mat('INTRO · 隔框 frame', (0.24, 0.255, 0.23), 0.7, 0.2),
    'floor': mat('INTRO · 地板 floor', (0.16, 0.16, 0.16), 0.55, 0.6),
    'roller': mat('INTRO · 滚轮 rollers', (0.6, 0.6, 0.62), 0.32, 0.9),
    'lamp': mat('INTRO · 舱顶灯 hold lamp', (0.9, 0.9, 0.9), 0.4, 0, emit=(1, 0.08, 0.05)),
    'seat': mat('INTRO · 座椅织带 seat webbing', (0.32, 0.11, 0.08), 0.9),
    'pipe': mat('INTRO · 管线 ducts', (0.5, 0.5, 0.46), 0.6, 0.4),
    'pallet': mat('INTRO · 托盘 pallet', (0.56, 0.57, 0.6), 0.42, 0.85),
    'strap': mat('INTRO · 绑带 straps', (0.78, 0.36, 0.07), 0.8),
    'flutter': mat('INTRO · 绑带飘动 flutter straps', (0.78, 0.36, 0.07), 0.8),
    'harness': mat('INTRO · 吊带 harness', (0.16, 0.16, 0.14), 0.85),
    'cream': mat('INTRO · 伞衣 cream canopy', (0.80, 0.76, 0.66), 0.75),
    'terra': mat('INTRO · 伞衣 terracotta canopy', (0.60, 0.28, 0.16), 0.75),
    'line': mat('INTRO · 伞绳 lines', (0.32, 0.30, 0.26), 0.8),
    # round 11
    'seam': mat('INTRO · 接缝 seam', (0.05, 0.055, 0.06), 0.7),
    'navr': mat('INTRO · 航行灯红 nav red', (0.5, 0.05, 0.04), 0.4, 0, emit=(1.0, 0.05, 0.03)),
    'navg': mat('INTRO · 航行灯绿 nav green', (0.05, 0.5, 0.1), 0.4, 0, emit=(0.05, 1.0, 0.2)),
    'beacon': mat('INTRO · 防撞灯 beacon', (0.5, 0.05, 0.04), 0.4, 0, emit=(1.0, 0.05, 0.03)),
    'jump': mat('INTRO · 跳伞灯 jump lamp', (0.9, 0.9, 0.9), 0.4, 0, emit=(1, 0.08, 0.05)),
    'housing': mat('INTRO · 灯罩 lamp housing', (0.06, 0.06, 0.065), 0.5, 0.3),
    'net': mat('INTRO · 货网 cargo net', (0.18, 0.17, 0.13), 0.9),
    'crate': mat('INTRO · 货箱 crates', (0.28, 0.26, 0.2), 0.8),
    'bag': mat('INTRO · 帆布包 canvas bags', (0.22, 0.24, 0.17), 0.95),
    'olive': mat('INTRO · 氧气瓶 oxygen bottles', (0.12, 0.2, 0.12), 0.5, 0.3),
    'red': mat('INTRO · 灭火器 extinguisher', (0.45, 0.04, 0.03), 0.45, 0.1),
    'panel': mat('INTRO · 电气盒 panels', (0.2, 0.21, 0.2), 0.6, 0.3),
    'yellow': mat('INTRO · 警示黄 caution yellow', (0.55, 0.42, 0.04), 0.6),
    # round 12
    'blanket': mat('INTRO · 隔热毯 insulation blanket', (0.52, 0.53, 0.49), 0.88),
    'liner': mat('INTRO · 侧壁衬板 wall liner', (0.27, 0.285, 0.26), 0.8),
}


def obj(name, me=None, parent=None, coll=col):
    o = bpy.data.objects.new(name, me); coll.objects.link(o)
    if parent: o.parent = parent
    if me is None: o.empty_display_size = 1.0
    return o


def mesh_from(name, verts, faces, mats, fmat=None, smooth=False):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], faces)
    for m_ in mats: me.materials.append(m_)
    if fmat is not None:
        for p, k in zip(me.polygons, fmat): p.material_index = k
    for p in me.polygons: p.use_smooth = smooth
    me.validate(); me.update()
    return me


class Builder:
    """accumulates quads / tris with a material index"""
    def __init__(self, mats): self.v, self.f, self.m, self.mats = [], [], [], mats
    def add(self, verts, faces, k=0):
        b = len(self.v); self.v += [tuple(p) for p in verts]; self.f += [[b + i for i in f] for f in faces]; self.m += [k] * len(faces)
    def box(self, c, s, k=0, rot=None):
        cx, cy, cz = c; sx, sy, sz = (s[0] / 2, s[1] / 2, s[2] / 2)
        vs = [Vector((cx + dx * sx, cy + dy * sy, cz + dz * sz)) for dz in (-1, 1) for dy in (-1, 1) for dx in (-1, 1)]
        if rot: vs = [Vector(c) + rot @ (v - Vector(c)) for v in vs]
        self.add(vs, [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]], k)
    def cyl(self, a, b, r, n=8, k=0, r2=None, cap=True):
        a, b = Vector(a), Vector(b); ax = (b - a).normalized(); u = ax.orthogonal().normalized(); w = ax.cross(u)
        r2 = r if r2 is None else r2
        vs = [a + (u * math.cos(2 * math.pi * i / n) + w * math.sin(2 * math.pi * i / n)) * r for i in range(n)] + \
             [b + (u * math.cos(2 * math.pi * i / n) + w * math.sin(2 * math.pi * i / n)) * r2 for i in range(n)]
        fs = [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
        if cap: fs += [list(range(n))[::-1], list(range(n, 2 * n))]
        self.add(vs, fs, k)
    def loft(self, rings, k=0, closed=True, cap0=False, cap1=False):
        n = len(rings[0]); b = len(self.v)
        for r in rings: self.v += [tuple(p) for p in r]
        for j in range(len(rings) - 1):
            for i in range(n if closed else n - 1):
                i2 = (i + 1) % n; self.f.append([b + j * n + i, b + j * n + i2, b + (j + 1) * n + i2, b + (j + 1) * n + i]); self.m.append(k)
        if cap0: self.f.append([b + i for i in range(n)][::-1]); self.m.append(k)
        if cap1: self.f.append([b + (len(rings) - 1) * n + i for i in range(n)]); self.m.append(k)
    def mesh(self, name, smooth=False):
        return mesh_from(name, self.v, self.f, self.mats, self.m, smooth)


def ribbon(b, p0, p1, w, k, nseg=6, side=None):
    p0, p1 = Vector(p0), Vector(p1); d = (p1 - p0); side = side or d.cross(Vector((0, 0, 1))).normalized()
    if side.length < 1e-3: side = Vector((1, 0, 0))
    vs = []
    for i in range(nseg + 1):
        p = p0 + d * (i / nseg); vs += [p - side * w / 2, p + side * w / 2]
    b.add(vs, [[2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2] for i in range(nseg)], k)

# ================================================================= the plane =====================
# plane local frame: +y forward (nose), z up, origin on the hold floor, 6 m forward of the ramp hinge
def section(y):
    """outer fuselage cross-section at station y: (centre z, half width, half height)"""
    if y >= 9:                                   # nose
        t = min(1, (y - 9) / 8.6); top = 4.1 - 1.9 * t ** 1.8; bot = -0.6 + 1.6 * t ** 1.4
        a = 2.25 * math.sqrt(max(0.0, 1 - t ** 2.4)) + 0.02
    elif y >= -6: top, bot, a = 4.1, -0.6, 2.25
    else:                                        # upswept tail
        t = min(1, (-6 - y) / 11.5); bot = -0.6 + 4.1 * t ** 1.1; top = 4.1 + 0.4 * max(0, (t - 0.45) / 0.55)
        a = 2.25 - 1.85 * t ** 1.5
    return (top + bot) / 2, a, max(0.02, (top - bot) / 2)


def ring(y, n=40, inset=0.0, skip=None):
    zc, a, b = section(y); a -= inset; b -= inset; pts = []
    for i in range(n):
        th = 2 * math.pi * i / n - math.pi / 2       # i = 0 at the bottom
        if skip and skip(th): continue
        c, s = math.cos(th), math.sin(th); e = 2 / 2.6
        pts.append(Vector((a * math.copysign(abs(c) ** e, c), y, zc + b * math.copysign(abs(s) ** e, s))))
    return pts


PLANE = obj('PLANE')
pb = Builder([M['skin'], M['skin2'], M['glass'], M['fan']])
# forward fuselage (closed), nose to the ramp hinge
ys = [17.6, 17.3, 16.8, 16.0, 15.0, 13.8, 12.4, 11.0, 9.5] + [y / 1 for y in range(9, -7, -3)] + [-6.0]
pb.loft([ring(y) for y in ys], 0, cap0=True)
# aft fuselage: open underneath / behind (the ramp and the upper door close it)
OPEN = lambda th: -math.pi / 2 - 0.95 < th < -math.pi / 2 + 0.95
ya = [-6.0, -7.5, -9.0, -10.5, -12.0, -13.5, -14.5]
pb.loft([ring(y, 40, 0, OPEN) for y in ya], 0, closed=False)
yt = [-14.5, -15.5, -16.5, -17.3]
pb.loft([ring(y) for y in yt], 0, cap1=True)
# cockpit windows: dark band on the nose
for i, (x0, x1) in enumerate([(-1.3, -0.45), (-0.4, 0.4), (0.45, 1.3)]):
    zc, a, b = section(14.2)
    pb.add([Vector((x0, 14.9, zc + 0.55)), Vector((x1, 14.9, zc + 0.55)), Vector((x1 * 0.9, 13.6, zc + 1.25)), Vector((x0 * 0.9, 13.6, zc + 1.25))], [[0, 1, 2, 3], [3, 2, 1, 0]], 2)
# sponsons (landing-gear fairings)
for sx in (-1, 1):
    rings = []
    for y in (-3.8, -3.2, 0.0, 3.0, 4.2):
        t = 1.0 if -3.2 <= y <= 3.0 else 0.35
        rings.append([Vector((sx * (2.05 + 0.65 * t * math.cos(th)), y, 0.15 + 0.75 * math.sin(th))) for th in np.linspace(-math.pi / 2, math.pi / 2, 9)][:: sx])
    pb.loft(rings, 1, closed=False)
# wing: high-mounted, slight anhedral, tapered, gentle sweep
def airfoil(x, y_le, chord, th, z):
    pts = []
    for u in np.linspace(0, 1, 9):
        yy = y_le - u * chord; t = th * (1.4 * math.sqrt(u + 1e-3) - 1.6 * u + 0.2) * (1 - u ** 3)
        pts.append(Vector((x, yy, z + max(t, 0.0) * 0.7)))
    for u in np.linspace(1, 0, 9)[1:-1]:
        yy = y_le - u * chord; t = th * (1.4 * math.sqrt(u + 1e-3) - 1.6 * u + 0.2) * (1 - u ** 3)
        pts.append(Vector((x, yy, z - max(t, 0.0) * 0.3)))
    return pts
wing = []
for x in np.linspace(-20, 20, 17):
    f = abs(x) / 20; chord = 4.7 - 2.6 * f; le = 4.8 - 1.4 * f; z = 4.05 - 1.0 * f ** 1.2
    wing.append(airfoil(x, le, chord, 0.62 - 0.32 * f, z))
pb.loft(wing, 0, cap0=True, cap1=True)
# engines under the wing (round 12: four, a heavy lifter's; the outer pair at 12 m, under the thinner, higher wing)
ENG = [(sx * xe, dy, dz) for sx in (-1, 1) for xe, dy, dz in ((6.8, 0.0, 0.0), (12.0, -0.45, -0.25))]
for x, dy, dz in ENG:
    rings = []
    for y, r in ((6.6, 0.78), (6.4, 0.86), (5.6, 0.92), (3.6, 0.85), (2.2, 0.62), (1.6, 0.4)):
        rings.append([Vector((x + r * math.cos(t_), y + dy, 2.75 + dz + r * math.sin(t_))) for t_ in np.linspace(0, 2 * math.pi, 18, endpoint=False)])
    pb.loft(rings, 0, cap1=True)
    pb.cyl((x, 6.3 + dy, 2.75 + dz), (x, 6.25 + dy, 2.75 + dz), 0.72, 18, 3)            # fan face
    pb.cyl((x, 1.55 + dy, 2.75 + dz), (x, 1.2 + dy, 2.75 + dz), 0.3, 10, 3, 0.15)       # exhaust cone
    pb.box((x, 3.6 + dy, 3.45 + dz), (0.25, 3.0, 0.9), 0)                               # pylon
# fin and T-tail
fin = []
for z, le, chord in ((3.9, -11.2, 5.0), (7.5, -13.2, 3.9), (11.0, -14.9, 3.0)):
    fin.append([Vector((x_, le - u * chord, z)) for u, x_ in ((0, 0.0), (0.15, 0.32), (0.55, 0.28), (1.0, 0.03), (0.55, -0.28), (0.15, -0.32))])
pb.loft(fin, 0, cap1=True)
stab = []
for x in np.linspace(-7.6, 7.6, 7):
    f = abs(x) / 7.6; chord = 3.0 - 1.4 * f; le = -14.4 - 1.3 * f
    stab.append(airfoil(x, le, chord, 0.3 - 0.12 * f, 11.0 + 0.3 * f))
pb.loft(stab, 0, cap0=True, cap1=True)
# ---- round 11: detail so it reads as an aircraft, not a toy tube ----
# wing-root fairing: a smooth hump over the fuselage where the high wing sits
fr = []
for y in np.linspace(6.4, -1.8, 9):
    u = (6.4 - y) / 8.2; hgt = 0.42 * math.sin(math.pi * min(1, u * 1.15)) ** 0.7; w = 2.0 + 0.5 * math.sin(math.pi * u)
    zc, a, b = section(y); top = zc + b
    fr.append([Vector((w * math.cos(t), y, top - 0.25 + (hgt + 0.25) * math.sin(t))) for t in np.linspace(0.12, math.pi - 0.12, 11)])
pb.loft(fr, 0, closed=False)
# flap-track fairings under the wing (three each side)
for sx in (-1, 1):
    for xw in (4.0, 10.5, 15.5):
        x = sx * xw; f_ = xw / 20; le = 4.8 - 1.4 * f_; ch = 4.7 - 2.6 * f_; z = 4.05 - 1.0 * f_ ** 1.2
        rings = [[Vector((x + 0.16 * r * math.cos(t), y, z - 0.08 - 0.3 * r * (0.5 + 0.5 * math.sin(t)))) for t in np.linspace(0, 2 * math.pi, 8, endpoint=False)]
                 for y, r in ((le - ch * 0.55, 0.2), (le - ch * 0.75, 1.0), (le - ch - 0.6, 0.65), (le - ch - 1.1, 0.05))]
        pb.loft(rings, 0, cap0=True, cap1=True)
# winglets and wingtip nav lights (red left, green right) and a beacon on top
for sx in (-1, 1):
    tip = []
    for z_, ch, le in ((3.05, 2.1, 3.4), (4.0, 1.1, 2.6)):
        tip.append([Vector((sx * (20.05 + (z_ - 3.05) * 0.18), le - u * ch, z_)) for u in (0, 0.3, 1.0, 0.3)])
    pb.loft(tip, 0, cap1=True)
# engines: long pods with an intake lip, a spinner, a nozzle with a plug, a swept pylon
for x, dy, dz in ENG:
    lip = [[Vector((x + r * math.cos(t), y + dy, 2.75 + dz + r * math.sin(t))) for t in np.linspace(0, 2 * math.pi, 24, endpoint=False)]
           for y, r in ((7.35, 0.70), (7.45, 0.80), (7.35, 0.90), (7.0, 0.95), (5.6, 0.97), (3.4, 0.9), (2.2, 0.72), (1.7, 0.6))]
    pb.loft(lip, 0)
    pb.cyl((x, 6.95 + dy, 2.75 + dz), (x, 6.9 + dy, 2.75 + dz), 0.7, 24, 3)                       # fan face, set back in the intake
    pb.cyl((x, 7.2 + dy, 2.75 + dz), (x, 6.9 + dy, 2.75 + dz), 0.02, 12, 3, 0.24)                  # spinner
    pb.cyl((x, 1.7 + dy, 2.75 + dz), (x, 0.9 + dy, 2.75 + dz), 0.36, 12, 3, 0.08)                  # exhaust plug
    pyl = [[Vector((x + 0.14 * c_, y + dy, z_ + dz)) for c_, z_ in ((-1, zb), (1, zb), (1, zt), (-1, zt))] for y, zb, zt in ((6.0, 3.5, 3.75), (3.0, 3.55, 3.95), (0.6, 3.25, 3.95))]
    pb.loft(pyl, 0, cap0=True, cap1=True)
# dorsal fin fillet in front of the fin
dor = [[Vector((sx_ * w_, y, z_)) for sx_, w_, z_ in ((-1, 0.05, zb), (1, 0.05, zb), (1, 0.02, zt), (-1, 0.02, zt))] for y, zb, zt in ((-6.5, 4.05, 4.1), (-9.0, 4.1, 4.6), (-11.0, 4.15, 5.4))]
pb.loft(dor, 0, cap0=True, cap1=True)
skin = obj('PLANE · 机身 outer skin', pb.mesh('PLANE · 机身 outer skin', smooth=True), PLANE)
# seams, windows and lights (their own small mesh)
sb = Builder([M['seam'], M['glass'], M['navr'], M['navg'], M['beacon']])
# the ramp and upper-door outline on the skin: a dark band just outside the opening's edge
for y in np.linspace(-6.0, -14.4, 15):
    for side in (-1, 1):
        th = -math.pi / 2 + side * 0.97
        zc, a, b = section(y); e = 2 / 2.6; c_, s_ = math.cos(th), math.sin(th)
        p_ = Vector((a * math.copysign(abs(c_) ** e, c_) * 1.004, y, zc + b * math.copysign(abs(s_) ** e, s_) * 1.004))
        sb.box(tuple(p_), (0.05, 0.62, 0.05), 0)
zc, a, b = section(-6.0)
for t in np.linspace(-0.97, 0.97, 9):
    th = -math.pi / 2 + t; e = 2 / 2.6; c_, s_ = math.cos(th), math.sin(th)
    sb.box((a * math.copysign(abs(c_) ** e, c_) * 1.004, -6.0, zc + b * math.copysign(abs(s_) ** e, s_) * 1.004), (0.36, 0.05, 0.05), 0)
# crew door (forward left) and paratroop doors (aft, both sides): outlines; a row of small portholes
for sx, y0, y1, z0, z1 in ((-1, 10.6, 9.6, 0.2, 2.1), (-1, -4.2, -5.3, 0.4, 2.4), (1, -4.2, -5.3, 0.4, 2.4)):
    zc, a, b = section((y0 + y1) / 2); x_ = sx * (a + 0.012)
    for (ya, za), (yb, zb_) in (((y0, z0), (y1, z0)), ((y1, z0), (y1, z1)), ((y1, z1), (y0, z1)), ((y0, z1), (y0, z0))):
        sb.box((x_, (ya + yb) / 2, (za + zb_) / 2), (0.03, abs(yb - ya) + 0.04, abs(zb_ - za) + 0.04), 0)
for sx in (-1, 1):
    for y in np.arange(7.5, -3.6, -1.2):
        zc, a, b = section(y); sb.cyl((sx * (a - 0.02), y, 2.55), (sx * (a + 0.02), y, 2.55), 0.13, 10, 1)
# cockpit window frames
for x0, x1 in ((-1.3, -0.45), (-0.4, 0.4), (0.45, 1.3)):
    sb.box(((x0 + x1) / 2, 14.25, section(14.2)[0] + 0.9), (abs(x1 - x0), 0.04, 0.05), 0)
sb.box((-20.12, 3.0, 3.06), (0.12, 0.25, 0.1), 2); sb.box((20.12, 3.0, 3.06), (0.12, 0.25, 0.1), 3)
sb.box((0, 2.0, 4.62), (0.18, 0.3, 0.12), 4); sb.box((0, -12.0, -0.12), (0.18, 0.3, 0.12), 4)
obj('PLANE · 接缝与灯 seams and lights', sb.mesh('PLANE · seams and lights'), PLANE)
BEACON = obj('PLANE_BEACON', None, PLANE); BEACON.location = (0, 2.0, 4.75)

# ---- the hold (interior) ----
hb = Builder([M['wall'], M['rib'], M['floor'], M['roller'], M['lamp'], M['seat'], M['pipe']])
ABOVE_FLOOR = lambda th: math.sin(th) * 1.0 < -0.36           # skip the bottom (floor goes there)
hy = list(np.arange(8.5, -6.01, -0.5)) + [-7.5, -9.0, -10.5, -12.0, -13.4]
rings = []
for y in hy:
    r = ring(y, 40, 0.16, lambda th: OPEN(th) if y < -6 else ABOVE_FLOOR(th))
    rings.append(r)
# inner skin, normals inward: reverse each ring; rings differ in point count where the opening starts
fwd = [r for y, r in zip(hy, rings) if y >= -6]; aft = [r for y, r in zip(hy, rings) if y <= -6]
hs = Builder([M['wall']])                         # round 12: the inner skin smooth-shaded on its own (flat, its 0.5 m facets read as rings)
hs.loft([r[::-1] for r in fwd], 0, closed=False)
aft[0] = ring(-6.0, 40, 0.16, OPEN)
hs.loft([r[::-1] for r in aft], 0, closed=False)
# round 12: the frames at an uneven pitch (0.45-0.8 m); forward of the ramp only the heavy ones stand out of the quilted
# insulation blankets (below); aft, over the ramp, the bare structure (a hold is not a tunnel of identical rings)
_rf = np.random.default_rng(12); FRAMES = [8.3]
while FRAMES[-1] > -10.3: FRAMES.append(FRAMES[-1] - 0.45 - 0.35 * _rf.random())
HEAVY = [y for i, y in enumerate(FRAMES) if y > -6.0 and (i % 4 == 0 or _rf.random() < 0.12)]
UNDER_BLANKET = lambda th: ABOVE_FLOOR(th) or 0.24 < th < math.pi - 0.24        # forward: the frames show below the blankets only
FULL = set()                                                                         # (none spans the ceiling: no rings)
AFT = [y for y in FRAMES if y <= -6.0][::3]                                         # over the ramp: one frame in three (~1.8 m)
for y in FRAMES:
    if -6.0 < y and y not in HEAVY: continue
    if y <= -6.0 and y not in AFT: continue
    sk = (lambda th: OPEN(th)) if y < -6 else (ABOVE_FLOOR if y in FULL else UNDER_BLANKET)
    dep = 0.27 if y <= -6 else 0.3 + 0.12 * _rf.random()
    outer = ring(y, 40, 0.15, sk); inner = ring(y, 40, dep, sk)
    # one strip per side where the ring is cut under the blankets (a single loft would bridge the gap across the ceiling)
    parts = [(outer, inner)] if sk is not UNDER_BLANKET else [([p for p in outer if p.x * sx_ > 0], [p for p in inner if p.x * sx_ > 0]) for sx_ in (1, -1)]
    for o_, i_ in parts:
        if len(o_) < 2: continue
        fr = [[p + Vector((0, 0.05, 0)) for p in o_], [p + Vector((0, 0.05, 0)) for p in i_], [p - Vector((0, 0.05, 0)) for p in i_], [p - Vector((0, 0.05, 0)) for p in o_]]
        hb.loft(fr, 1, closed=False)
for th in (0.15, 0.55, 0.95, 1.3):
    for sx in (-1, 1):
        pts = []
        for y in (8.4, -6.0):
            zc, a, b = section(y); e = 2 / 2.6
            pts.append(Vector((sx * (a - 0.2) * abs(math.cos(th)) ** e, y, zc + (b - 0.2) * abs(math.sin(th)) ** e)))
        hb.cyl(pts[0], pts[1], 0.04, 4, 1, cap=False)
# floor, roller tracks, guide rails
hb.box((0, 1.25, -0.08), (3.7, 14.5, 0.16), 2)
for sx in (-0.62, 0.62):
    hb.box((sx, 1.25, 0.03), (0.32, 14.4, 0.06), 2)
    for y in np.arange(7.9, -5.9, -0.3):
        hb.cyl((sx - 0.13, y, 0.07), (sx + 0.13, y, 0.07), 0.045, 6, 3)
for sx in (-1.42, 1.42):
    hb.box((sx, 1.25, 0.09), (0.06, 14.4, 0.18), 3); hb.box((sx - math.copysign(0.05, sx), 1.25, 0.17), (0.12, 14.4, 0.03), 3)
# folded side seats (troop seats stowed against the walls)
for sx in (-1, 1):
    for y in np.arange(7.0, -5.0, -0.5):
        hb.box((sx * 1.93, y, 0.85), (0.05, 0.44, 0.62), 5)
    hb.cyl((sx * 1.9, 7.4, 1.2), (sx * 1.9, -5.4, 1.2), 0.03, 6, 6)
# ceiling ducts and lamp strips (round 12: few, staggered, most of them off: the hold is dark until the ramp opens)
hb.cyl((0, 8.4, 3.62), (0, -6.0, 3.62), 0.16, 10, 6)
for sx in (-1.05, 1.05):
    hb.cyl((sx, 8.4, 3.45), (sx, -6.0, 3.45), 0.06, 6, 6)
    for y in (np.arange(6.4, -5.5, -4.4) if sx < 0 else np.arange(4.2, -5.5, -4.4)):
        hb.box((sx * 0.8, y, 3.38), (0.18, 0.9, 0.04), 4)
# front bulkhead with a door
zc, a, b = section(8.6)
bulk = ring(8.6, 40, 0.16, ABOVE_FLOOR)
hb.add([p for p in bulk] + [Vector((0, 8.6, 1.8))], [[i, i + 1, len(bulk)] for i in range(len(bulk) - 1)], 0)
hb.box((0.9, 8.5, 1.0), (0.85, 0.06, 2.0), 1)
# ---- round 11: a working aircraft hold, not a tunnel ----
hx = Builder([M['net'], M['crate'], M['bag'], M['olive'], M['red'], M['panel'], M['yellow'], M['housing'], M['jump'], M['pipe'], M['rib']])
rng = np.random.default_rng(11)
# heavier frames every fourth bay, intercostals between frames at uneven heights
for i, y in enumerate(np.arange(8.3, -6.0, -0.55)):
    if False:                                   # round 12: the heavy frames are the hold's own (above), cut under the blankets
        sk = ABOVE_FLOOR; outer = ring(y, 40, 0.14, sk); inner = ring(y, 40, 0.38, sk)
        hx.loft([[p + Vector((0, 0.09, 0)) for p in outer], [p + Vector((0, 0.09, 0)) for p in inner], [p - Vector((0, 0.09, 0)) for p in inner], [p - Vector((0, 0.09, 0)) for p in outer]], 10, closed=False)
    for sx in (-1, 1):
        if rng.random() < 0.45:
            zc, a, b = section(y); z_ = 0.9 + rng.random() * 2.2; e = 2 / 2.6
            xs_ = sx * (a - 0.24) * (1 - ((z_ - zc) / b) ** 2) ** 0.4
            hx.box((xs_, y - 0.27, z_), (0.06, 0.5, 0.08), 10)
# tie-down rails at the floor edges with D-rings every 0.5 m (yellow)
for sx in (-1, 1):
    hx.box((sx * 1.7, 1.25, 0.06), (0.1, 14.2, 0.06), 9)
    for y in np.arange(7.8, -5.8, -0.5):
        hx.cyl((sx * 1.7, y - 0.06, 0.14), (sx * 1.7, y + 0.06, 0.14), 0.05, 6, 6)
# cargo: netted crates and canvas bags along both walls (forward half), and a net over each stack
for sx, y0, y1 in ((-1, 7.6, 3.2), (1, 7.6, 4.4), (1, 2.6, 0.4)):
    y = y0
    while y > y1:
        L_ = 0.7 + rng.random() * 0.6; h_ = 0.5 + rng.random() * 0.5; w_ = 0.55 + rng.random() * 0.2
        hx.box((sx * (1.45 - w_ / 2 + 0.2), y - L_ / 2, 0.06 + h_ / 2), (w_, L_ - 0.05, h_), 1 if rng.random() < 0.6 else 2)
        if rng.random() < 0.5: hx.box((sx * (1.45 - w_ / 2 + 0.2), y - L_ / 2, 0.06 + h_ + 0.22), (w_ * 0.8, L_ * 0.7, 0.44), 2)
        y -= L_
    # the net: a sagging grid of straps over the stack, hooked to the rail and to the wall
    xi, xo, zt = sx * 1.75, sx * 0.85, 1.6
    for k in np.linspace(0, 1, 7):
        yy = y0 - (y0 - y1) * k
        pts = [Vector((xi + (xo - xi) * u, yy, 0.12 + (zt - 0.12) * math.sin(u * math.pi / 2) * (1 - 0.35 * u) + 0.05 * math.sin(u * math.pi))) for u in np.linspace(0, 1, 6)]
        for a_, b_ in zip(pts[:-1], pts[1:]): ribbon(hx, a_, b_, 0.035, 0, 1, Vector((0, 1, 0)))
    for u in np.linspace(0, 1, 6):
        a_ = Vector((xi + (xo - xi) * u, y0, 0)); b_ = Vector((xi + (xo - xi) * u, y1, 0))
        z_ = 0.12 + (zt - 0.12) * math.sin(u * math.pi / 2) * (1 - 0.35 * u)
        ribbon(hx, (a_.x, y0, z_), (b_.x, y1, z_ - 0.05), 0.035, 0, 6, Vector((1, 0, 0)))
# equipment on the walls: oxygen bottles in a rack, an extinguisher, electrical boxes, cable runs, static-line cables
for k, y in enumerate((6.1, 5.75, 5.4)):
    hx.cyl((-1.95, y, 1.25), (-1.95, y, 2.15), 0.13, 10, 3)
hx.cyl((1.95, -3.2, 0.9), (1.95, -3.2, 1.45), 0.08, 10, 4); hx.box((1.95, -3.2, 1.5), (0.05, 0.12, 0.08), 7)
for sx, y, z_, w_, h_ in ((-1, 2.2, 2.3, 0.5, 0.6), (1, 6.6, 2.4, 0.4, 0.5), (-1, -2.6, 2.2, 0.35, 0.45), (1, 1.2, 2.6, 0.6, 0.35)):
    zc, a, b = section(y); hx.box((sx * (a - 0.32), y, z_), (0.14, w_, h_), 5)
for sx in (-1, 1):
    for dz in (0.0, 0.07, 0.14):
        hx.cyl((sx * 2.02, 8.3, 2.95 + dz), (sx * 2.02, -6.0, 2.95 + dz), 0.025, 5, 9, cap=False)
    hx.cyl((sx * 0.55, 8.3, 3.52), (sx * 0.55, -6.3, 3.52), 0.012, 4, 9, cap=False)          # static-line cables
# the jump lamps: small housings by the ramp, red then green (the page lights only their surroundings)
for sx in (-1, 1):
    hx.box((sx * 1.72, -5.55, 2.05), (0.12, 0.22, 0.34), 7)
    hx.box((sx * 1.65, -5.55, 2.13), (0.04, 0.14, 0.1), 8)
# ---- round 12: quilted insulation blankets between the heavy frames (upper walls and ceiling), wall liners low down,
# more gear along the walls; each pillow its own fullness, so the bays no longer read as rings ----
def hullpt(y, th, inset):
    zc, a, b = section(y); a -= inset; b -= inset; e = 2 / 2.6; c_, s_ = math.cos(th), math.sin(th)
    return Vector((a * math.copysign(abs(c_) ** e, c_), y, zc + b * math.copysign(abs(s_) ** e, s_)))
hq = Builder([M['blanket'], M['liner'], M['crate'], M['yellow'], M['red'], M['panel'], M['olive'], M['seam']])
_rq = np.random.default_rng(1205)
bays = [y for y in HEAVY] + [-6.0] + [y for y in AFT if y < -6.0]                 # (the blankets run on over the ramp, above its opening)
# the blankets: strips round the hull, each cut along its length at its own places (staggered like brickwork, so the
# seams never line up into rings), every pillow its own fullness
edges = [0.22] + list(np.linspace(0.22, math.pi - 0.22, 7)[1:-1] + _rq.uniform(-0.07, 0.07, 5)) + [math.pi - 0.22]
Y_END = bays[-1]
for t0, t1 in zip(edges, edges[1:]):
    y0 = 8.25 - 1.3 * _rq.random()
    if t0 < 0.3 or t1 > math.pi - 0.3: y0 = 8.25
    while y0 > Y_END + 0.3:
        y1 = max(Y_END, y0 - 1.1 - 1.6 * _rq.random()); puff = 0.06 + 0.1 * _rq.random(); vs = []
        for i in range(5):
            for j in range(5):
                u, v = i / 4, j / 4; y = y0 - 0.03 - (y0 - y1 - 0.06) * u; th = t0 + 0.012 + (t1 - t0 - 0.024) * v
                vs.append(hullpt(y, th, 0.17 + puff * math.sin(math.pi * u) ** 0.6 * math.sin(math.pi * v) ** 0.6))
        hq.add(vs, [[i * 5 + j, i * 5 + j + 1, (i + 1) * 5 + j + 1, (i + 1) * 5 + j] for i in range(4) for j in range(4)], 0)
        y0 = y1
for y0, y1 in zip(bays, bays[1:]):
    for t0, t1 in ((-0.36, 0.2), (math.pi - 0.2, math.pi + 0.36)):                 # liners on the lower walls
        if _rq.random() < 0.2: continue                                                # a panel off here and there: the structure behind
        vs = [hullpt(y0 - 0.04 - (y0 - y1 - 0.08) * u, t0 + (t1 - t0) * v, 0.19) for u in (0, 1) for v in (0, 0.5, 1)]
        hq.add(vs, [[0, 1, 4, 3], [1, 2, 5, 4]], 1)
# the ramp's actuators: a long jack each side from the floor edge up to the frame over the ramp, and their hoses
for sx in (-1, 1):
    hq.cyl((sx * 1.55, -6.3, 0.35), (sx * 1.25, -9.4, 2.95), 0.085, 8, 5); hq.cyl((sx * 1.53, -6.4, 0.38), (sx * 1.36, -8.2, 1.8), 0.13, 8, 5)
    for k in range(5):
        a_ = Vector((sx * (1.75 - 0.02 * k), -6.3 - 0.75 * k, 0.6 + 0.6 * k)); b_ = Vector((sx * (1.74 - 0.02 * k), -7.05 - 0.75 * k, 1.2 + 0.6 * k - 0.12 * math.sin(math.pi * 0.5)))
        hq.cyl(a_, b_, 0.022, 4, 7, cap=False)
# gear: a life-raft bundle and survival kits (yellow), a rack of boxes, a spare-wheel pallet strapped at the bulkhead
for sx, y, z_, w_, L_, h_, k in ((1, -1.3, 0.35, 0.55, 1.4, 0.55, 3), (-1, -0.2, 0.32, 0.5, 0.9, 0.5, 3), (-1, 1.4, 1.9, 0.35, 0.8, 0.9, 5),
                                  (1, 3.1, 2.1, 0.3, 0.5, 0.6, 5), (-1, -4.3, 0.3, 0.45, 0.7, 0.45, 2), (1, -4.8, 1.2, 0.18, 0.3, 0.5, 4)):
    zc, a, b = section(y); hq.box((sx * (a - 0.18 - w_ / 2 - 0.25 * (z_ > 1)), y, z_), (w_, L_, h_), k)
# cable bundles sagging between the heavy frames, strap loops hanging from the ceiling rails
for (y0, y1), sx in zip(zip(bays, bays[1:]), (1, -1, 1, -1, 1, -1, 1, -1, 1)):
    for k in range(6):
        u0, u1 = k / 6, (k + 1) / 6; sag = lambda u: 0.22 * math.sin(math.pi * u)
        a_ = Vector((sx * 0.95, y0 - (y0 - y1) * u0, 3.48 - sag(u0))); b_ = Vector((sx * 0.95, y0 - (y0 - y1) * u1, 3.48 - sag(u1)))
        hq.cyl(a_, b_, 0.045, 5, 7, cap=False)
for y in (6.9, 3.7, 1.9, -1.6, -3.9):
    sx = 1 if _rq.random() < 0.5 else -1; L_ = 0.5 + 0.6 * _rq.random()
    ribbon(hq, (sx * 0.55, y, 3.5), (sx * 0.58, y - 0.05, 3.5 - L_), 0.05, 3, 3, Vector((1, 0, 0)))
hold = obj('PLANE · 货舱 hold', hb.mesh('PLANE · 货舱 hold'), PLANE)
obj('PLANE · 货舱内蒙皮 hold skin', hs.mesh('PLANE · hold skin', smooth=True), PLANE)
obj('PLANE · 货舱隔热毯 hold blankets', hq.mesh('PLANE · hold blankets', smooth=True), PLANE)
obj('PLANE · 货舱设备 hold fittings', hx.mesh('PLANE · hold fittings'), PLANE)

# ---- ramp (hinged at the floor's aft edge) and upper door (hinged at its aft end) ----
RAMP_HINGE = Vector((0, -6.0, -0.02)); RAMP_LEN = 4.7; RAMP_CLOSED = math.radians(-26.5); RAMP_OPEN = math.radians(3.0)   # + = aft end down
rb = Builder([M['skin2'], M['floor'], M['roller']])
w_ = 1.82
rb.box((0, -RAMP_LEN / 2, -0.06), (2 * w_ + 0.6, RAMP_LEN, 0.12), 0)                  # outer plate
rb.box((0, -RAMP_LEN / 2, 0.01), (2 * w_, RAMP_LEN - 0.1, 0.05), 1)                   # walking surface
for y in np.arange(-0.3, -RAMP_LEN + 0.4, -0.35):
    rb.box((0, y, 0.05), (2 * w_ - 0.2, 0.05, 0.03), 1)                               # grip ribs
for sx in (-0.62, 0.62):
    for y in np.arange(-0.2, -RAMP_LEN + 0.3, -0.3):
        rb.cyl((sx - 0.13, y, 0.07), (sx + 0.13, y, 0.07), 0.045, 6, 2)
for sx in (-1, 1):
    rb.box((sx * (w_ + 0.2), -RAMP_LEN / 2, 0.25), (0.25, RAMP_LEN, 0.55), 0)         # side beams
RAMP = obj('PLANE · 尾舱跳板 ramp', None, PLANE); RAMP.location = RAMP_HINGE
ramp_m = obj('PLANE · 尾舱跳板 ramp mesh', rb.mesh('PLANE · ramp'), RAMP)
DOOR_HINGE = Vector((0, -14.4, 3.45))
db = Builder([M['skin2']])
door_pts = []
for y in np.linspace(-10.4, -14.4, 6):
    zc, a, b = section(y); bot = zc - b
    door_pts.append([Vector((x_, y, bot + 0.05 + 0.18 * (1 - (x_ / 1.75) ** 2))) - DOOR_HINGE for x_ in np.linspace(-1.75, 1.75, 9)])
db.loft(door_pts, 0, closed=False)
DOOR = obj('PLANE · 上舱门 upper door', None, PLANE); DOOR.location = DOOR_HINGE
obj('PLANE · 上舱门 door mesh', db.mesh('PLANE · door'), DOOR)

# hold lamps (the page lights the hold with these: red, then green)
for i, loc in enumerate(((-1.62, -5.55, 2.13), (1.62, -5.55, 2.13), (0, 3.0, 3.3))):       # round 11: the two jump lamps, one dim work light
    e = obj('HOLD_LAMP_%d' % (i + 1), None, PLANE); e.location = loc
e = obj('HOLD_DOOR', None, PLANE); e.location = (0, -9.5, 1.2)                                   # the open ramp: dusk light pours in here

# ================================================================= pallet, straps ================
WHEELS = [(sx * 0.86, wy, 0.38) for sx in (-1, 1) for wy in (1.35, -1.3)]      # car-local (x, y forward, z up)
pal = Builder([M['pallet'], M['strap'], M['flutter']])
PL, PW = 5.6, 2.74
pal.box((0, 0, -0.06), (PW, PL, 0.12), 0)
for sx in (-1, 1):
    pal.box((sx * (PW / 2 - 0.04), 0, -0.02), (0.08, PL, 0.2), 0)
for y in np.linspace(-PL / 2 + 0.25, PL / 2 - 0.25, 7):
    for sx in (-1, 1):
        pal.cyl((sx * (PW / 2 - 0.14), y - 0.06, 0.03), (sx * (PW / 2 - 0.14), y + 0.06, 0.03), 0.035, 6, 0)
for wx, wy, wz in WHEELS:                                 # wheel straps: two per wheel, ring to hub
    for dy in (0.55, -0.55):
        ring_pt = (math.copysign(PW / 2 - 0.14, wx), wy + dy, 0.04)
        ribbon(pal, ring_pt, (wx * 0.92, wy + dy * 0.35, wz + 0.02), 0.05, 1, 3)
    tail0 = (math.copysign(PW / 2 - 0.1, wx), wy + 0.55, 0.05)
    ribbon(pal, tail0, (math.copysign(PW / 2 + 0.85, wx), wy + 0.75, 0.02), 0.05, 2, 8, Vector((0, 0, 1)))   # loose tails: they flutter
PALLET_M = pal.mesh('PALLET · 托盘与绑带')
# the flutter shader needs to know how far along the tail a vertex is: UV u = 0..1 along each ribbon
me = PALLET_M; uv = me.uv_layers.new(name='UVMap')
for poly in me.polygons:
    for li in poly.loop_indices:
        vi = me.loops[li].vertex_index; v = me.vertices[vi].co
        uv.data[li].uv = (min(1.0, max(0.0, (abs(v.x) - PW / 2 + 0.1) / 0.95)), 0.0)

# ================================================================= harness and chutes ============
CONF = Vector((0, 0.1, 4.7))                      # car-local confluence of the chute risers (taut)
hb2 = Builder([M['harness']])
roof = [(sx * 0.82, sy, 1.86) for sx in (-1, 1) for sy in (1.25, -1.25)]
for p in roof:
    ribbon(hb2, p, CONF, 0.06, 0, 6, Vector((1, 0, 0)) if abs(p[0]) < 0.1 else Vector((0, 1, 0)))
HARN = hb2.mesh('CAR · 吊带 harness')
# slack shape (basis): the straps lie flat on the roof, folded toward the packs
sk_basis = [v.co.copy() for v in HARN.vertices]

NG, NR = 24, 9                                    # gores, rings from skirt to apex vent
R_SKIRT, LINE_L, DOME_H = 8.6, 17.5, 5.2
SKIRT_Z = math.sqrt(LINE_L ** 2 - R_SKIRT ** 2)


def canopy_open(i, j):
    """open canopy vertex: gore index i (sub-steps x4), ring j (0 skirt .. NR-1 vent); canopy axis +z from the confluence"""
    th = 2 * math.pi * i / (NG * 4); phi = j / (NR - 1)
    r = R_SKIRT * math.cos(phi * math.pi / 2 * 0.9) * (1 + 0.04 * math.sin(math.pi * (i % 4) / 4) ** 2 * (1 - phi))
    z = SKIRT_Z + DOME_H * math.sin(phi * math.pi / 2) - 0.6 * (1 - phi) ** 3
    return Vector((r * math.cos(th), r * math.sin(th), z))


def build_canopy(name):
    b = Builder([M['cream'], M['terra'], M['line']])
    n = NG * 4
    rings_ = [[canopy_open(i, j) for i in range(n)] for j in range(NR)]
    base = len(b.v)
    for r in rings_: b.v += [tuple(p) for p in r]
    for j in range(NR - 1):
        for i in range(n):
            g = i // 4; k = 1 if g % 8 == 0 else 0
            i2 = (i + 1) % n; b.f.append([base + j * n + i, base + j * n + i2, base + (j + 1) * n + i2, base + (j + 1) * n + i]); b.m.append(k)
    nc = len(b.v)
    for g in range(NG):                            # suspension lines: skirt point at each gore seam -> confluence
        p = canopy_open(g * 4, 0); side = Vector((-p.y, p.x, 0)).normalized()
        ribbon(b, (0, 0, 0), p, 0.06, 2, 4, side)
    me_ = b.mesh(name, smooth=True)
    return me_, nc


def packed(p, k, seed):
    """the bag on the roof: every vertex folded into a 0.6 x 0.5 x 0.3 m pack at its pack position"""
    rnd = np.random.default_rng(seed + k)
    return Vector((0.3 * math.tanh(p.x / 6), 0.25 * math.tanh(p.y / 6), -2.55 + 0.12 * math.tanh((p.z - 8) / 6))) + Vector(rnd.uniform(-0.02, 0.02, 3))


def streamer(p):
    """pulled out of the bag: a long thin column above the confluence"""
    rr = math.hypot(p.x, p.y); ang = math.atan2(p.y, p.x)
    z = 1.5 + p.z * 1.05 + (R_SKIRT - rr) * 0.9
    return Vector((0.35 * math.cos(ang) * (rr / R_SKIRT), 0.35 * math.sin(ang) * (rr / R_SKIRT), z))


SPREAD = [Euler((math.radians(-27), 0, 0)), Euler((math.radians(14), math.radians(24), 0)), Euler((math.radians(14), math.radians(-24), 0))]
PACK_AT = [Vector((0, 0.55, 0)), Vector((-0.38, -0.4, 0)), Vector((0.38, -0.4, 0))]
canopies = []; OPENP = []
for c in range(3):
    me_, nc = build_canopy('CHUTE %d · 伞衣与伞绳' % (c + 1))
    o = obj('CHUTE_%d' % (c + 1), me_)
    o.shape_key_add(name='packed')
    k_st = o.shape_key_add(name='streamer'); k_op = o.shape_key_add(name='open'); k_sg = o.shape_key_add(name='sag'); k_co = o.shape_key_add(name='collapsed')
    rot = SPREAD[c].to_matrix(); OPENP.append([v.co.copy() for v in me_.vertices])
    for i, v in enumerate(me_.vertices):
        p_open = OPENP[c][i]
        o.data.shape_keys.key_blocks['packed'].data[i].co = packed(p_open, i, c) + PACK_AT[c]
        k_st.data[i].co = rot @ streamer(p_open)
        k_op.data[i].co = rot @ p_open
        # round 11 · sag: the canopy loses its pressure; the crown sinks toward the skirt, the skirt spreads and droops
        # (a soft umbrella), so the change to the draped shape never passes through a crumpled blob
        r_ = math.hypot(p_open.x, p_open.y); ang_ = math.atan2(p_open.y, p_open.x)
        if p_open.z >= SKIRT_Z - 0.5:
            phi = max(0.0, min(1.0, (p_open.z - SKIRT_Z) / DOME_H))
            rr = r_ * (1.08 + 0.1 * (1 - phi)); zz = SKIRT_Z - 1.2 + (p_open.z - SKIRT_Z) * 0.35 - 0.9 * (1 - phi) ** 2 + 0.25 * math.sin(ang_ * 12) * (1 - phi)
            k_sg.data[i].co = rot @ Vector((rr * math.cos(ang_), rr * math.sin(ang_), zz))
        else:
            k_sg.data[i].co = rot @ (p_open * 0.97)
        k_co.data[i].co = rot @ p_open          # set after the drift path is known
    for i, v in enumerate(me_.vertices): v.co = o.data.shape_keys.key_blocks['packed'].data[i].co
    canopies.append(o)

# ================================================================= motion =========================
def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)


# story time: shot 4's slide-out is slow motion (x0.35), then the fall speeds up again (x1.5)
def tau_rate(t):
    return 1 - 0.6 * smooth(13.1, 13.45, t) * (1 - smooth(14.55, 14.95, t)) + 0.5 * smooth(15.0, 15.5, t) * (1 - smooth(16.8, 17.0, t))
TAU = [0.0]
for f in range(1, NF): TAU.append(TAU[-1] + tau_rate((f - 0.5) / FPS) / FPS)
tau = lambda f: TAU[f]


def mat_from(loc, rot):
    return Matrix.Translation(loc) @ rot.to_matrix().to_4x4() if isinstance(rot, (Quaternion, Euler)) else Matrix.Translation(loc) @ rot.to_4x4()


PLANE_X = -35.0
T_REL = 13.75                                     # the pallet leaves the ramp lip (story-time origin below)
Y_REL = 330.0                                     # plane over this y when the pallet leaves


def plane_M(f):
    t = T[f]; s_ = PLANE_V * (tau(f) - TAU[int(T_REL * FPS)])
    x, y = PLANE_X - math.sin(PLANE_HEAD) * s_, Y_REL + math.cos(PLANE_HEAD) * s_
    pitch = math.radians(3.5) * smooth(8.0, 9.5, t)          # nose up a little for the drop
    roll = math.radians(1.5) * math.sin(t * 0.35)            # (only above the clouds: the cut hides it)
    return Matrix.Translation((x, y, PLANE_Z + 0.4 * math.sin(t * 0.6))) @ Matrix.Rotation(PLANE_HEAD, 4, 'Z') @ Matrix.Rotation(pitch, 4, 'X') @ Matrix.Rotation(roll * smooth(7.5, 8, t) * 0 + roll * (1 - smooth(7.5, 8, t)), 4, 'Y')


# pallet in plane coordinates: rolls aft from y = +0.9 with a = 6.5 m/s^2 (story time), tips over the lip
PAL0 = Vector((0, -3.0, 0.0)); A_ROLL = 10.0
LIP_Y = RAMP_HINGE.y - RAMP_LEN * math.cos(RAMP_OPEN); LIP_Z = -RAMP_LEN * math.sin(RAMP_OPEN)
def pallet_in_plane(f):
    s = 0.5 * A_ROLL * max(0.0, tau(f) - TAU[int(ROLL_T * FPS)]) ** 2
    y = PAL0.y - s
    tip = 0.0
    over = (LIP_Y + PL / 2) - y                  # how far the pallet's aft end is beyond the lip
    z = 0.0 if y > RAMP_HINGE.y else (y - RAMP_HINGE.y) * math.tan(RAMP_OPEN)
    if over > 0: tip = min(math.radians(38), (over / PL) ** 1.5 * math.radians(80))
    return Vector((0, y, z)), tip


def lip_pivot(loc):
    """the ramp lip in pallet coordinates: the pallet tips over it, not about its own centre"""
    return Vector((0, LIP_Y - loc.y, LIP_Z - loc.z))


# find the story time the pallet's centre passes the lip: free flight from there (plane frame -> world)
f_lip = next(f for f in range(NF) if pallet_in_plane(f)[0].y < LIP_Y - 0.4)
M_lip = plane_M(f_lip) @ Matrix.Translation(pallet_in_plane(f_lip)[0])
TIP_LIP = pallet_in_plane(f_lip)[1]; PV_LIP = lip_pivot(pallet_in_plane(f_lip)[0])
P_lip = M_lip.to_translation(); V_lip = Vector((-math.sin(PLANE_HEAD), math.cos(PLANE_HEAD), 0)) * PLANE_V + (plane_M(f_lip).to_3x3() @ Vector((0, -A_ROLL * (tau(f_lip) - TAU[int(ROLL_T * FPS)]), 0)))
print('INTRO pallet leaves the lip at t=%.2f, world %s' % (T[f_lip], tuple(round(c) for c in P_lip)))

# free fall with drag (story time) until the chutes, integrated once
fall = {}
p, v = P_lip.copy(), V_lip.copy()
for f in range(f_lip, NF):
    fall[f] = p.copy()
    dt = (TAU[f + 1] - TAU[f]) if f + 1 < NF else 1 / FPS
    k = 0.0022                                       # drag / mass (car + pallet ~ 1.9 t, ~6 m^2)
    a = Vector((0, 0, -9.81)) - v * v.length * k
    v += a * dt; p += v * dt

# shot 5+: a falling body above ST01 (the fall continues off-screen between the shots)
S5_P0 = Vector((-25.0, 1450.0, CLOUD_TOP - 12))  # round 11: where the car is at 17.0 (just inside the cloud top), over the world's north edge:
                                                  # looking south from there the overview takes in the southern half of the world and the land beyond
def car_drop(t):
    """car path from 17 s: 70 m/s down, drifting south-east toward ST01, then the chutes"""
    if t < 22.32:
        dz = 62 * (t - 17) + 2 * (t - 17) ** 2
        return S5_P0 + Vector((6 * (t - 17), -40 * (t - 17), -dz)), 0
    # jolt: decelerates hard to ~8 m/s within 0.5 s
    z22 = S5_P0.z - (62 * 5.32 + 2 * 5.32 ** 2); u = t - 22.32
    dz = 8 * u + (72 - 8) * 0.18 * (1 - math.exp(-u / 0.18))
    return S5_P0 + Vector((6 * 5.32 + 3 * u, -40 * 5.32 - 10 * u, 0)) - Vector((0, 0, S5_P0.z - z22 + dz)), 1


# shot 7: the last 45 m onto the road (from 23 s)
def car_descent(t):
    u = (t - 23.0) / (TOUCH_T - 23.0); u = min(1.0, max(0.0, u))
    z = LAND_Z + 46.0 * (1 - u) * (0.35 + 0.65 * (1 - u)) if t < TOUCH_T else LAND_Z     # ~4 m/s at touchdown
    drift = (1 - u) ** 1.6
    xy = LAND_XY + Vector((-9.0, -6.0)) * drift
    return Vector((xy.x, xy.y, z))


def car_yaw(t):
    return LAND_YAW + math.radians(28) * (1 - smooth(23.0, 26.6, t))


CAR_UP = 0.12                                     # car wheels on the pallet surface
SEP_DROP = lambda t: 0.5 * 9.81 * max(0, t - SEP_T) ** 2 * 1.6


def pendulum(t):
    """chute sway after the jolt (rad about x, y), damped to rest before touchdown"""
    if t < JOLT_T: return 0.0, 0.0
    u = t - JOLT_T
    amp = math.radians(16) * math.exp(-u / 0.9) + math.radians(5) * (1 - smooth(25.6, 26.6, t))
    return amp * math.sin(u * 2.3), 0.6 * amp * math.sin(u * 1.7 + 1.0)


bodies = {}       # name -> (path matrices, full matrices)
def put(name, f, Mp, Mf=None):
    bodies.setdefault(name, ([None] * NF, [None] * NF))
    bodies[name][0][f] = Mp.copy(); bodies[name][1][f] = (Mf or Mp).copy()


for f in range(NF):
    t = T[f]; Pm = plane_M(f)
    put('PLANE', f, Pm)
    # ---- pallet and car ----
    if f < f_lip:
        loc, tip = pallet_in_plane(f); pv = lip_pivot(loc)
        Mp = Pm @ Matrix.Translation(loc); Mf = Mp @ Matrix.Translation(pv) @ Matrix.Rotation(tip, 4, 'X') @ Matrix.Translation(-pv)
    elif t < 17.0:
        # in the plane's frame: it falls behind faster than it falls (drag), on a shallow line, then sinks
        # into the cloud tops ~20 m below; the hold camera sees it over the ramp until it is gone
        tp = tau(f) - tau(f_lip); aft = 4.5 * tp + 17.0 * tp * tp; down = 0.24 * aft + 2.0 * tp * tp
        lp = pallet_in_plane(f_lip)[0]
        loc = (plane_M(f) @ Matrix.Translation(lp + Vector((0, -aft, -down)))).to_translation()
        yaw = Matrix.Rotation(PLANE_HEAD, 4, 'Z')
        u = t - T[f_lip]
        tip = TIP_LIP + (math.radians(62) - TIP_LIP) * (1 - math.exp(-u / 0.7))          # nose keeps dropping
        roll = math.radians(9) * math.sin(u * 1.3) * smooth(0, 0.6, u)
        Mp = Matrix.Translation(loc) @ yaw; Mf = Mp @ Matrix.Translation(PV_LIP) @ Matrix.Rotation(tip, 4, 'X') @ Matrix.Rotation(roll, 4, 'Y') @ Matrix.Translation(-PV_LIP)
    else:
        loc, opened = car_drop(t)
        yaw = Matrix.Rotation(PLANE_HEAD - 0.25 * smooth(17, 22, t), 4, 'Z')
        if t >= 23.0: loc = car_descent(t); yaw = Matrix.Rotation(car_yaw(t), 4, 'Z')
        Mp = Matrix.Translation(loc - Vector((0, 0, CAR_UP))) @ yaw
        if t < JOLT_T:
            u = t - 17; Mf = Mp @ Matrix.Rotation(math.radians(48) - math.radians(30) * smooth(17, 21, t), 4, 'X') @ Matrix.Rotation(math.radians(6) * math.sin(u * 0.9), 4, 'Y')
        else:
            sx, sy = pendulum(t); C = loc + Vector((0, 0, CONF.z + SKIRT_Z))
            R_ = Matrix.Rotation(sx, 4, 'X') @ Matrix.Rotation(sy, 4, 'Y')
            Mf = Matrix.Translation(C) @ R_ @ Matrix.Translation(-C) @ Mp
            # until the chutes bite the car is still nose-down: blend the fall attitude out over 0.35 s
            if t < JOLT_T + 0.35:
                w = smooth(JOLT_T, JOLT_T + 0.35, t)
                fallR = Matrix.Rotation(math.radians(18) * (1 - w), 4, 'X')
                Mf = Mf @ fallR
    put('PALLET', f, Mp, Mf)
    car_p = Mp @ Matrix.Translation((0, 0, CAR_UP)); car_f = Mf @ Matrix.Translation((0, 0, CAR_UP))
    # the pallet falls away when the chutes bite; the car stays with the chutes
    if t >= SEP_T:
        d = Matrix.Translation((0, 0, -SEP_DROP(t)))
        bodies['PALLET'][0][f] = d @ bodies['PALLET'][0][f]
        bodies['PALLET'][1][f] = d @ bodies['PALLET'][1][f] @ Matrix.Rotation(math.radians(25) * min(1, (t - SEP_T) / 0.8), 4, 'Y')
    put('CAR', f, car_p, car_f)

# chutes: attached to the car (at the confluence) until release, then they drift west onto the grass
DRIFT_END = [Vector((-14.0, 18.0)), Vector((-22.0, 9.0)), Vector((-7.0, 24.0))]
for c in range(3):
    name = 'CHUTE_%d' % (c + 1)
    for f in range(NF):
        t = T[f]
        Mp = bodies['CAR'][0][f] @ Matrix.Translation(CONF); Mf = bodies['CAR'][1][f] @ Matrix.Translation(CONF)
        if t > RELEASE_T:
            u2 = smooth(RELEASE_T, RELEASE_T + 2.0, t)
            at = bodies['CAR'][0][int(RELEASE_T * FPS)] @ Matrix.Translation(CONF)
            p0 = at.to_translation(); end = Vector((LAND_XY.x + DRIFT_END[c].x, LAND_XY.y + DRIFT_END[c].y, ground(LAND_XY.x + DRIFT_END[c].x, LAND_XY.y + DRIFT_END[c].y)))
            p = p0.lerp(end, u2) + Vector((0, 0, 2.0 * math.sin(math.pi * u2)))
            tilt = Matrix.Rotation(math.radians(70) * smooth(0.15, 1.0, u2), 4, 'Y' if c == 0 else 'X')
            Mp = Matrix.Translation(p) @ at.to_3x3().to_4x4() @ tilt; Mf = Mp
        put(name, f, Mp, Mf)
    # the collapsed shape: the open canopy laid down on the ground around where it ends
    o = canopies[c]; Mend = bodies[name][0][NF - 1]; inv = Mend.inverted(); rot = SPREAD[c].to_matrix()
    cen = Mend.to_translation(); rng = np.random.default_rng(40 + c)
    for i, v in enumerate(o.data.vertices):
        p_open = rot @ OPENP[c][i]
        r = math.hypot(p_open.x, p_open.y); ang = math.atan2(p_open.y, p_open.x)
        lie = Vector((-7.5, 0, 0)) + Vector((math.cos(ang) * r * 0.55 + (p_open.z - SKIRT_Z) * 0.9, math.sin(ang) * r * 0.45, 0))
        if p_open.z < SKIRT_Z - 0.5:          # a line: lie straight toward the confluence
            lie = Vector((p_open.z / SKIRT_Z * -7.5, math.sin(ang) * 0.4 * p_open.z / SKIRT_Z, 0))
        w = Mend.to_3x3() @ Vector((0, 0, 1))
        world = cen + Matrix.Rotation(math.atan2(w.y, w.x), 3, 'Z') @ lie
        # soft drape: the cloth lies on the grass in long shallow folds running downwind, the edge lifted a little
        world.z = ground(world.x, world.y) + 0.08 + 0.16 * (0.5 + 0.5 * math.sin(ang * 6 + r * 0.25)) * min(1, r / 4) + 0.12 * max(0.0, r / R_SKIRT - 0.8)
        o.data.shape_keys.key_blocks['collapsed'].data[i].co = rot.inverted() @ (inv @ world)
    # morph weights: streamer, open, collapsed
    pop = POP_T + 0.2 * c; full = pop + 0.33
    o.data.shape_keys.key_blocks['packed'].value = 0
    for f in range(NF):
        t = T[f]
        st = smooth(pop, pop + 0.12, t) * (1 - smooth(pop + 0.14, full, t))
        # open → sag (0.6 s after release) → draped (over 1.6 s): weights that always sum to one, so no blob between
        sg_in = smooth(RELEASE_T + 0.05, RELEASE_T + 0.65, t); co = smooth(RELEASE_T + 0.45, RELEASE_T + 2.05, t)
        op = smooth(pop + 0.12, full, t) ** 1.4 * (1 - sg_in)
        sg = sg_in * (1 - co)
        # breathing: the open canopy pants a little in the air
        op *= 1 + 0.03 * math.sin(t * 5.1 + c) * smooth(full, full + 0.4, t) * (1 - sg_in)
        for kname, val in (('streamer', st), ('open', op), ('sag', sg), ('collapsed', co)):
            kb = o.data.shape_keys.key_blocks[kname]; kb.value = val; kb.keyframe_insert('value', frame=f)
# harness: slack until the chutes pull it taut
hk = obj('CAR · 吊带 harness', HARN)
hk.shape_key_add(name='slack'); kt = hk.shape_key_add(name='taut')
for i, v in enumerate(HARN.vertices):
    p_ = v.co.copy(); hk.data.shape_keys.key_blocks['slack'].data[i].co = Vector((p_.x * 0.95, p_.y * 0.95, 1.92 + 0.02 * (p_.z - 1.86)))
    kt.data[i].co = p_
for i, v in enumerate(HARN.vertices): v.co = hk.data.shape_keys.key_blocks['slack'].data[i].co
for f in range(NF):
    t = T[f]; kt.value = smooth(POP_T + 0.15, JOLT_T + 0.05, t) * (1 - smooth(RELEASE_T, RELEASE_T + 0.6, t)); kt.keyframe_insert('value', frame=f)

# ================================================================= cameras =======================
def look(pos, tgt, roll=0.0):
    d = (Vector(tgt) - Vector(pos)).normalized()
    q = d.to_track_quat('-Z', 'Y'); return Matrix.Translation(pos) @ q.to_matrix().to_4x4() @ Matrix.Rotation(roll, 4, 'Z')


def W(name, f): return bodies[name][0][f].to_translation()


cams = {'CAM_S2': 200, 'CAM_S3': 18, 'CAM_S4': 20, 'CAM_S5': 20, 'CAM_S6': 18, 'CAM_S7': 20}
# round 11 · shot 2: the low sun (north, 5 deg) beside and a little behind the plane, so its upper edges, the fin and the
# engine lips catch the gold, the deck's tops are lit from the side and their hollows fall into shadow
_p55 = bodies['PLANE'][0][int(5.5 * FPS)].to_translation()
P2_CAM = _p55 + Vector((math.cos(math.radians(305)) * 480, math.sin(math.radians(305)) * 480, 26))      # 3/4 from behind (the T-tail, the ramp seams), looking toward the low sun ~30 deg off the frame's left: backlit, gold edges
LENS = {k: [v] * NF for k, v in cams.items()}
for f in range(NF):
    t = T[f]
    # shot 2: long lens, south of the plane, the plane glides out of a cloud tower toward us, the sun behind it
    # east of the path, above the cloud tops, looking west-north-west: the sun (north) rakes the plane from
    # behind its far side, so its edges catch gold; it glides out of the tower and across toward us
    # round 12: from a camera ship flying in formation off the front-left quarter, a little above: the heavy lifter fills
    # the frame, its high wing and four engines against the cloud sea, the low sun behind it ~15 deg off the frame's
    # right edge (gold rims); the ship drifts aft along the wing so the T-tail and the ramp come round by the cut
    pp = W('PLANE', f); u2 = smooth(3.0, 8.0, t)
    Rh = Matrix.Rotation(PLANE_HEAD, 4, 'Z')
    off = Rh @ Vector((-68 - 8 * u2, 92 - 44 * u2, 13 + 3 * u2))
    cpos = pp + off; tgt = pp + Rh @ Vector((0, 1.5 - 3.0 * u2, 1.2))
    sh = Matrix.Rotation(0.0012 * math.sin(t * 2.1), 4, 'X') @ Matrix.Rotation(0.0010 * math.sin(t * 1.7 + 1), 4, 'Y')
    put('CAM_S2', f, look(cpos, tgt), look(cpos, tgt) @ sh)
    LENS['CAM_S2'][f] = 58 - 6 * u2
    # shot 3: in the hold, forward, looking aft at the car; a slow push in
    Pm = bodies['PLANE'][0][f]
    lp = Vector((0.85, 7.4 - 0.9 * smooth(8, 13, t), 1.55)); lt = Vector((-0.1, -7.0, 1.0))
    Mp = Pm @ look(lp, lt); hand = Matrix.Rotation(0.004 * math.sin(t * 1.3), 4, 'X') @ Matrix.Rotation(0.005 * math.sin(t * 0.9 + 2), 4, 'Y') @ Matrix.Rotation(0.006 * math.sin(t * 0.7), 4, 'Z')
    put('CAM_S3', f, Mp, Mp @ hand)
    # shot 4: low in the hold looking aft out of the ramp; tilts down after the car
    cw = Pm @ Vector((0.35, 0.8 - 7.2 * smooth(13.0, 15.8, t), 2.45 + 0.8 * smooth(13.0, 15.8, t)))   # up to the hinge, near the ceiling: over the lip
    car_w = W('CAR', f) + Vector((0, 0, 1.0))
    aim = (Pm @ Vector((0, -14, 0.6))).lerp(car_w, 0.35 + 0.65 * smooth(13.0, 13.8, t))
    put('CAM_S4', f, look(cw, aim), look(cw, aim) @ Matrix.Rotation(0.003 * math.sin(t * 1.1), 4, 'Y'))
    LENS['CAM_S4'][f] = 22 + 9 * smooth(15.0, 16.9, t)
    # shot 5 (round 11): falling with the car through the deck, then out of its base the camera rises behind (north
    # of) the car and lifts its gaze from the car to the horizon: an oblique glimpse of the world to the south (the
    # pyramids to the right, Pudong to the left), front-lit by the low north sun, the far land and its haze beyond
    # round 12: as the deck opens the camera falls back and up (to ~50 m north-east of the car, 20 m above it) and lifts
    # its gaze to 20 deg below the horizon: the car becomes a small figure low in the right of the frame, falling into
    # the view instead of covering it
    cp = bodies['CAR'][0][f].to_translation()
    u5 = smooth(18.4, 21.2, t)
    az = math.radians(-88); fwd = Vector((math.cos(az), math.sin(az), 0))
    off = Vector((0, 4, 18)).lerp(-fwd * 46 + Vector((13, 0, 21)), u5 ** 0.8)
    pos5 = cp + off
    pitch = math.radians(-84 + 64 * u5)                      # straight down at the car → 20 deg below the horizon
    yaw5 = az + math.radians(6) * math.sin(t * 0.35)
    tgt5 = pos5 + Vector((math.cos(yaw5) * math.cos(pitch), math.sin(yaw5) * math.cos(pitch), math.sin(pitch))) * 100
    roll5 = math.radians(4) * math.sin(t * 0.6) * u5
    put('CAM_S5', f, look(pos5, tgt5), look(pos5, tgt5) @ Matrix.Rotation(roll5, 4, 'Z'))
    # shot 6: beside and below the car, looking up at the chutes blooming; the jolt shakes it
    # the camera falls with the car, then brakes more slowly than the car: the car is yanked up past it
    u6 = max(0.0, t - JOLT_T)
    cam_drop = 72 * 0.38 * (1 - math.exp(-u6 / 0.38)) + 8 * u6 - (72 * 0.18 * (1 - math.exp(-u6 / 0.18)) + 8 * u6)
    pos6 = car_drop(t)[0] + Vector((14, -9, -8)) - Vector((0, 0, cam_drop))
    tgt6 = cp + Vector((0, 0, 9 + 7 * smooth(22.1, 22.9, t)))
    j = max(0.0, t - JOLT_T); shake = 0.06 * math.exp(-j / 0.12) * (1 if t >= JOLT_T else 0)
    sh6 = Matrix.Rotation(shake * math.sin(j * 70), 4, 'X') @ Matrix.Rotation(shake * 0.7 * math.sin(j * 53 + 1), 4, 'Y')
    put('CAM_S6', f, look(pos6, tgt6), look(pos6, tgt6) @ sh6)
    # shot 7: from the grass south-west of the landing point, looking up; tilts down to the touchdown
    gx, gy = LAND_XY.x + 15, LAND_XY.y - 19          # south-east: the car comes down against the gold north-west sky
    pos7 = Vector((gx, gy, ground(gx, gy) + 1.55 + 1.2 * (1 - smooth(23, 27.5, t))))
    tgt7 = bodies['CAR'][0][f].to_translation() + Vector((0, 0, 8.0 * (1 - smooth(24.5, 27.0, t)) + 1.0))
    put('CAM_S7', f, look(pos7, tgt7), look(pos7, tgt7) @ Matrix.Rotation(0.004 * math.sin(t * 0.9), 4, 'X'))
    LENS['CAM_S7'][f] = 20 + 6 * smooth(25.5, 28.5, t)

# ================================================================= bake ==========================
def bake_tracks(o, mats, parent_mats=None):
    """per-frame location + quaternion keys (matrix_basis), relative to parent_mats if given"""
    o.rotation_mode = 'QUATERNION'
    loc = np.zeros((NF, 3)); quat = np.zeros((NF, 4)); prev = None
    for f in range(NF):
        m = mats[f] if parent_mats is None else parent_mats[f].inverted() @ mats[f]
        l, q, _ = m.decompose()
        if prev is not None and prev.dot(q) < 0: q.negate()
        prev = q; loc[f] = l; quat[f] = q
    o.keyframe_insert('location', frame=0); o.keyframe_insert('rotation_quaternion', frame=0)
    fr = np.arange(NF, dtype=np.float32)
    for fc in o.animation_data.action.fcurves:
        data = loc if fc.data_path == 'location' else quat if fc.data_path == 'rotation_quaternion' else None
        if data is None: continue
        fc.keyframe_points.clear(); fc.keyframe_points.add(NF)
        co = np.empty(NF * 2, np.float32); co[0::2] = fr; co[1::2] = data[:, fc.array_index]
        fc.keyframe_points.foreach_set('co', co)
        fc.keyframe_points.foreach_set('interpolation', [1] * NF)        # LINEAR
        fc.update()


def rig(name, child):
    """NAME_PATH (world) -> NAME_SWAY (local) -> child"""
    P_ = obj(name + '_PATH'); S_ = obj(name + '_SWAY', None, P_)
    child.parent = S_
    paths, fulls = bodies[name]
    bake_tracks(P_, paths)
    bake_tracks(S_, fulls, paths)
    return P_, S_


plane_root = obj('PLANE_PATH'); bake_tracks(plane_root, bodies['PLANE'][0]); PLANE.parent = plane_root
# ramp and door: mechanical rotations (kept with reduced motion)
for o_, a0, a1, t0, t1, ax in ((RAMP, RAMP_CLOSED, RAMP_OPEN, RAMP_T0, RAMP_T1, 'X'), (DOOR, 0.0, math.radians(80), DOOR_T0, DOOR_T1, 'X')):
    o_.rotation_mode = 'XYZ'
    for f in range(0, NF, 2):
        o_.rotation_euler = (a0 + (a1 - a0) * smooth(t0, t1, T[f]), 0, 0); o_.keyframe_insert('rotation_euler', index=0, frame=f)
pal_o = obj('PALLET', PALLET_M); rig('PALLET', pal_o)
# hide the pallet once it has fallen out of the shot (scale 0)
pal_o.keyframe_insert('scale', frame=int(23.0 * FPS) - 1); pal_o.scale = (0, 0, 0); pal_o.keyframe_insert('scale', frame=int(23.0 * FPS))
for fc in pal_o.animation_data.action.fcurves:
    for kp in fc.keyframe_points: kp.interpolation = 'CONSTANT'
car_o = obj('CAR'); car_o.empty_display_type = 'CUBE'; rig('CAR', car_o)
hk.parent = car_o
for c, o in enumerate(canopies): rig('CHUTE_%d' % (c + 1), o)
cam_objs = {}
for name, lens in cams.items():
    cd = bpy.data.cameras.new(name); cd.lens = lens; cd.sensor_width = 36; cd.sensor_fit = 'HORIZONTAL'; cd.clip_start = 0.3; cd.clip_end = 30000
    co = obj(name, cd); rig(name, co); cam_objs[name] = co
    for f in range(0, NF, 6):
        cd.lens = LENS[name][f]; cd.keyframe_insert('lens', frame=f)

# ================================================================= clouds (features) =============
# the page builds the cloud deck from these empties (custom properties as glTF extras)
def feature(name, loc, **props):
    e = obj(name); e.location = loc
    for k, v in props.items(): e[k] = v
    return e
feature('CLOUD_DECK', (PLANE_X, 300, (CLOUD_TOP + CLOUD_BASE) / 2), base=CLOUD_BASE, top=CLOUD_TOP, radius=3200.0, far=40000.0)
_p4 = plane_M(int(3.9 * FPS)).to_translation()       # the plane is inside this one at ~3.9 s
feature('CLOUD_TOWER_1', (_p4.x - 6, _p4.y + 10, CLOUD_TOP - 30), radius=70.0, height=150.0)
feature('CLOUD_TOWER_2', (_p4.x - 330, _p4.y + 260, CLOUD_TOP - 50), radius=160.0, height=190.0)
feature('CLOUD_TOWER_3', (_p4.x + 120, _p4.y - 420, CLOUD_TOP - 60), radius=130.0, height=150.0)
feature('CLOUD_HOLE', (S5_P0.x + 30, S5_P0.y - 170, CLOUD_BASE), radius=420.0)                     # thinner where the car falls through
feature('CLOUD_RING', (0, 0, 260), inner_x=1700.0, inner_y=1220.0, base=150.0, top=430.0, far=40000.0)   # the sea of low cloud round the world (phones)
feature('CLOUD_LOW', (0, 0, 800), base=720.0, top=900.0, cover=0.3, radius=14000.0)                    # round 11: a broken layer the world is glimpsed through

# ================================================================= markers =======================
for m_ in list(sc.timeline_markers): sc.timeline_markers.remove(m_)
for name, t, cam in SHOTS:
    mk = sc.timeline_markers.new(name, frame=int(round(t * FPS))); mk.camera = cam_objs[cam]
for name, t in CUES: sc.timeline_markers.new(name, frame=int(round(t * FPS)))
sc.timeline_markers.new('hold', frame=int(round(HOLD_T * FPS)))
sc.timeline_markers.new('short', frame=int(round(SHORT_T * FPS)))
sc.camera = cam_objs['CAM_S2']
sc['intro'] = json.dumps({'land': [LAND_XY.x, LAND_XY.y, LAND_Z], 'land_yaw': LAND_YAW, 'fps': FPS, 'end': T_END,
                          'lip_t': T[f_lip], 'touch': TOUCH_T})
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'intro.blend'), compress=True)
print('INTRO saved', OUT / 'intro.blend', 'frames', NF, 'objects', len(bpy.data.objects))
