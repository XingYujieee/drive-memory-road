"""ST07 上海 round 3: real silhouettes for the three Lujiazui supertalls, varied facades.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07_r3.py

Generated from published dimensions (metres), base at the existing object origins:
* 上海中心 Shanghai Tower, 632 m: rounded-triangle plan with a vertical notch (the
  'spine'), the outer skin twisting 120 degrees from base to top and tapering to ~55 %;
  the crown slopes up toward the notch.
* 金茂大厦 Jin Mao Tower, 420.5 m: square plan with chamfered corners, 13 tiers whose
  heights shrink by 1/8 each (the pagoda rhythm of 16, 14, 12... storeys), each tier a
  little narrower with a projecting ledge at every setback, then a stepped crown and spire.
* 环球金融中心 SWFC, 492 m: a 58 m square prism cut by two curved faces that meet in a
  line at the top; the trapezoidal aperture (about 46 m across at the top, 30 m at the
  bottom) pierces the top along the narrow direction, which points at camera 07 so the
  opening reads from the Bund.
Facades: each supertall gets its own curtain-wall pattern and lit-window distribution
(scattered offices, whole lit floors, lit crown band); the 36 cluster towers alternate
between two further variants. All maps are generated here (no outside textures).
"""
import math, sys
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

CAM = Vector((2.0, -184.0))


# ---------------------------------------------------------------- facades
def facade_maps(tag, seed, floor_m, bay_m, glass, spandrel, mullion, lit_mode, lit_frac, size=512, tile_m=24.0):
    rng = np.random.default_rng(seed)
    px_m = size / tile_m
    y, x = np.mgrid[0:size, 0:size] / px_m
    fy, fx = y % floor_m, x % bay_m
    fi, bi = (y // floor_m).astype(int), (x // bay_m).astype(int)
    nf, nb = int(tile_m // floor_m) + 2, int(tile_m // bay_m) + 2
    span = fy < 0.85
    mull = (fx < 0.08) | (fx > bay_m - 0.08)
    tone = rng.uniform(0.8, 1.15, (nf, nb))[fi, bi]
    col = np.stack([glass[0] * tone, glass[1] * tone, glass[2] * tone], -1)
    col[span] = spandrel; col[mull] = mullion
    if lit_mode == 'scatter':
        lit = rng.random((nf, nb)) < lit_frac
    elif lit_mode == 'floors':
        lit = (rng.random((nf, 1)) < lit_frac * 2.2) & (rng.random((nf, nb)) < 0.75)
    else:  # 'sparse'
        lit = rng.random((nf, nb)) < lit_frac
    warm = rng.uniform(0.55, 1.0, (nf, nb))
    win = ~(span | mull); lm = win & lit[fi, bi]
    em = np.zeros_like(col)
    w = warm[fi, bi]
    em[lm] = np.stack([1.0 * w, 0.74 * w, 0.46 * w], -1)[lm]
    rough = np.where(span | mull, 0.45, 0.06)
    nrm = np.zeros_like(col); nrm[..., 2] = 1
    nrm[mull, 0] = np.where(fx[mull] < bay_m / 2, -0.35, 0.35); nrm[span & (fy > 0.7), 1] = 0.35
    nrm = nrm / np.linalg.norm(nrm, axis=-1, keepdims=True) * 0.5 + 0.5
    orm = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1)
    one = np.ones(col.shape[:2] + (1,))
    pk = lambda n, a, nc: P._new_packed(f'SH07 {tag} {n}', np.concatenate([a, one], -1).astype(np.float32), nc,
                                        bpy.data.images.get(f'SH07 {tag} {n}'))
    return pk('color', col, False), pk('normal', nrm, True), pk('orm', orm, True), pk('emission', em, False)


def facade_material(name, maps, emission=1.4, tile_m=24.0):
    color, normal, orm, emis = maps
    m = P.pbr_material(name, (color, normal, orm), tile_m=tile_m, uv='Meter')
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = emis
    vec = next(n for n in nt.nodes if n.type == 'MAPPING').outputs['Vector']
    nt.links.new(vec, t.inputs['Vector']); nt.links.new(t.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = emission
    b.inputs['Specular IOR Level'].default_value = 0.7
    return m


def materials():
    return {
        'shc': facade_material('SH07 · 上海中心幕墙', facade_maps('shc', 7071, 4.5, 1.2, (0.15, 0.20, 0.25),
                               (0.30, 0.33, 0.36), (0.62, 0.65, 0.68), 'sparse', 0.05)),
        'jm': facade_material('SH07 · 金茂幕墙', facade_maps('jm', 7072, 4.0, 1.8, (0.07, 0.08, 0.09),
                              (0.48, 0.48, 0.47), (0.55, 0.55, 0.54), 'floors', 0.10), emission=1.6),
        'swfc': facade_material('SH07 · 环球金融中心幕墙', facade_maps('swfc', 7073, 4.2, 1.5, (0.12, 0.17, 0.22),
                                (0.20, 0.23, 0.26), (0.40, 0.44, 0.48), 'scatter', 0.07)),
        'cA': facade_material('SH07 · 楼群幕墙 A', facade_maps('cA', 7074, 3.8, 2.0, (0.10, 0.13, 0.15),
                              (0.36, 0.34, 0.30), (0.40, 0.40, 0.40), 'floors', 0.12), emission=1.5),
        'cB': facade_material('SH07 · 楼群幕墙 B', facade_maps('cB', 7075, 3.6, 1.4, (0.16, 0.19, 0.20),
                              (0.24, 0.25, 0.26), (0.55, 0.56, 0.58), 'scatter', 0.15)),
    }


# ---------------------------------------------------------------- skinning
def skin(name, rings, cap_top=True):
    """rings: list of (N,3) arrays with the same N, bottom to top. UV 'Meter' = (perimeter m, z)."""
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter')
    V = [[bm.verts.new(tuple(p)) for p in r] for r in rings]
    n = len(rings[0])
    for k, (ra, rb) in enumerate(zip(rings, rings[1:])):
        sa = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.vstack([ra, ra[:1]])[:, :2], axis=0), axis=1))]
        for i in range(n):
            j = (i + 1) % n
            if np.linalg.norm(rb[i] - rb[j]) < 1e-4 and np.linalg.norm(ra[i] - ra[j]) < 1e-4:
                continue
            try:
                f = bm.faces.new((V[k][i], V[k][j], V[k + 1][j], V[k + 1][i]))
            except ValueError:
                continue
            for loop, (u, v) in zip(f.loops, [(sa[i], ra[i][2]), (sa[i + 1], ra[j][2]), (sa[i + 1], rb[j][2]), (sa[i], rb[i][2])]):
                loop[uv].uv = (u, v)
    for r, rr in ((V[0], rings[0]), (V[-1], rings[-1])) if cap_top else ((V[0], rings[0]),):
        try:
            f = bm.faces.new(r)
            for loop, p in zip(f.loops, rr): loop[uv].uv = (p[0], p[1])
        except ValueError:
            pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    return me


def shanghai_tower():
    H, N = 632.0, 72
    th = np.linspace(0, 2 * math.pi, N, endpoint=False)
    rings = []
    face = math.atan2(CAM.y - (-155), CAM.x - 775)                  # notch starts facing the river
    for t in np.linspace(0, 1, 70):
        rot = face + math.radians(120) * t
        a = (th - rot) % (2 * math.pi / 3) - math.pi / 3
        r_tri = 0.5 / np.cos(a)                                    # equilateral triangle, inradius 0.5
        r = (r_tri ** -8 + 0.64 ** -8) ** (-1 / 8)                 # rounded corners: flats 0.5, corners 0.64
        notch = 0.06 * np.exp(-(((th - rot + math.pi) % (2 * math.pi)) - math.pi) ** 2 / 0.012)
        s = (46.0 / 0.64) * (1 - 0.45 * t ** 1.1) * (r - notch)  # base: corners 46 m, flats 36 m from the axis
        # crown: the skin's top edge slopes up toward the notch from 575 m to 632 m
        ztop = 575 + 57 * (0.5 + 0.5 * np.cos(th - rot))
        z = np.minimum(t * H, ztop) if t > 0.85 else np.full(N, t * H)
        rings.append(np.c_[s * np.cos(th), s * np.sin(th), z])
    me = skin('上海中心 · 扭转塔冠 632 m · r3', rings)
    return me


def jin_mao():
    pts = []
    def octo(w, ch):
        h = w / 2; c = h * ch
        P8 = [(h - c, -h), (h, -h + c), (h, h - c), (h - c, h), (-h + c, h), (-h, h - c), (-h, -h + c), (-h + c, -h)]
        return np.array(P8)
    rings = []; z = 0.0; w = 54.0
    tier_h = [16 * 4.0 * (7 / 8) ** i for i in range(13)]
    scale = (355.0 - 0) / sum(tier_h)
    for i, th_ in enumerate(tier_h):
        hgt = th_ * scale; wt = 54.0 * (1 - 0.03 * i)
        o = octo(wt, 0.22)
        rings.append(np.c_[o, np.full(8, z)])
        rings.append(np.c_[o, np.full(8, z + hgt - 2.6)])
        ol = octo(wt + 2.6, 0.22)                                  # pagoda ledge
        rings.append(np.c_[ol, np.full(8, z + hgt - 2.6)])
        rings.append(np.c_[ol, np.full(8, z + hgt)])
        z += hgt
    for k, (wc, hc) in enumerate([(30, 7), (24, 7), (18, 6), (12, 6), (7, 5)]):       # stepped crown
        o = octo(wc, 0.3); rings.append(np.c_[o, np.full(8, z)]); rings.append(np.c_[o, np.full(8, z + hc)]); z += hc
    o = octo(3.0, 0.3); rings.append(np.c_[o, np.full(8, z)])
    rings.append(np.c_[octo(0.4, 0.3), np.full(8, 420.5)])          # spire tip
    return skin('金茂大厦 · 层叠塔身 420.5 m · r3', rings)


def swfc():
    H, a = 492.0, 29.0
    to_cam = Vector((CAM.x - 733, CAM.y - (-26))).normalized()
    n = np.array([to_cam.x, to_cam.y])                              # narrow direction, through the aperture
    tdir = np.array([-n[1], n[0]])
    # square perimeter (rotated 45 deg to n so the top edge is the square's diagonal)
    sq = []
    for (x0, y0), (x1, y1) in zip([(-1, -1), (1, -1), (1, 1), (-1, 1)], [(1, -1), (1, 1), (-1, 1), (-1, -1)]):
        for t in np.linspace(0, 1, 10, endpoint=False):
            sq.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t))
    sq = np.array(sq) * a
    R = np.array([[n[0], tdir[0]], [n[1], tdir[1]]]) @ (np.array([[1, -1], [1, 1]]) / math.sqrt(2))
    sq = sq @ R.T
    rings = []
    for t in np.linspace(0, 1, 50):
        w = a * math.sqrt(2) * math.cos(math.pi / 2 * t) ** 0.85 + 1.5
        d = sq @ n
        p = sq - np.outer(np.sign(d) * np.maximum(np.abs(d) - w, 0), n)
        rings.append(np.c_[p, np.full(len(p), t * H)])
    me = skin('环球金融中心 · 梯形风洞 492 m · r3', rings)
    # aperture: trapezoid in the (t, z) plane, pushed through along n
    bm = bmesh.new()
    top, bot, z0, z1 = 23.0, 15.0, 452.0, 484.0
    quad = [(-bot, z0), (bot, z0), (top, z1), (-top, z1)]
    vs = []
    for s_ in (-60, 60):
        for u, z in quad:
            p = tdir * u + n * s_
            vs.append(bm.verts.new((p[0], p[1], z)))
    f = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    for idx in f: bm.faces.new([vs[i] for i in idx])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cut = bpy.data.meshes.new('_swfc_cut'); bm.to_mesh(cut); bm.free()
    return me, cut


def install(obj_name, me, mat, cutter=None):
    o = bpy.data.objects[obj_name]
    if 'round3_mesh' not in o:
        o['round3_mesh'] = o.data.name; o.data.use_fake_user = True
        o['round3_rot'] = list(o.rotation_euler)
    for mod in list(o.modifiers):
        if mod.type in ('DECIMATE', 'BOOLEAN'): o.modifiers.remove(mod)
    old = o.data; o.data = me; o.rotation_euler = (0, 0, 0)
    me.materials.clear(); me.materials.append(mat)
    if old.users == 0 and not old.use_fake_user: bpy.data.meshes.remove(old)
    if cutter is not None:
        co = bpy.data.objects.new('_cutter', cutter); bpy.context.scene.collection.objects.link(co)
        co.matrix_world = o.matrix_world
        bm_mod = o.modifiers.new('aperture', 'BOOLEAN'); bm_mod.operation = 'DIFFERENCE'; bm_mod.object = co; bm_mod.solver = 'EXACT'
        bpy.context.view_layer.objects.active = o
        with bpy.context.temp_override(object=o, active_object=o):
            bpy.ops.object.modifier_apply(modifier='aperture')
        bpy.data.objects.remove(co); bpy.data.meshes.remove(cutter)
    for mod in o.modifiers:
        if mod.type == 'WEIGHTED_NORMAL': pass
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    z = max(v.co.z for v in o.data.vertices)
    print(f'ST07 {obj_name}: {tris} tris, top {z:.1f} m')


def main():
    M = materials()
    install('上海中心 · 扭转塔冠 632 m', shanghai_tower(), M['shc'])
    install('金茂大厦 · 层叠塔身 420.5 m', jin_mao(), M['jm'])
    me, cut = swfc(); install('环球金融中心 · 梯形风洞 492 m', me, M['swfc'], cut)
    cl = sorted([o for o in bpy.data.objects if o.name.startswith('陆家嘴 · 滨水楼群') and not o.library], key=lambda o: o.name)
    for k, o in enumerate(cl):
        for s in o.material_slots:
            s.link = 'OBJECT'; s.material = M['cA'] if k % 2 == 0 else M['cB']
    print('ST07 cluster towers re-skinned', len(cl))
    bpy.ops.wm.save_mainfile(compress=True)


main()
