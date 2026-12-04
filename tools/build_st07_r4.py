"""ST07 上海 round 4 lookdev: glass that reflects, lights by tenant, a foreground for scale.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07_r4.py
Run after tools/build_st07_r3.py (which builds the supertall geometry).

Facades. At dusk a curtain wall is a mirror first. Every facade map here is built on a
panel grid (floor height x bay width) where each panel gets
  * a random tilt of up to ~1.5 degrees in the normal map ('oil-canning'), so sky
    reflections break into a soft irregular grid instead of a flat mirror,
  * a small roughness and tint jitter,
  * mullions and spandrels that differ from the glass by only a few percent, so the grid
    is a texture at 700 m, not a pattern of legible windows.
Lit windows are placed by tenant: blocks of 2-6 floors x 8-40 bays are either occupied
(lit) or not; inside a lit block ~80 % of windows are on, at one colour temperature per
tenant (warm 2700 K, neutral 3500 K or cool 4500 K). No isolated random windows. The
emission map tiles on a longer period than the colour map so the two never line up.
Materials:
  上海中心  pale blue-grey double-skin glass, sky-lobby band every ~60 m, few lights
  金茂      silver vertical metal fins over dark glass, warm hotel floors at the top
  环球金融  dark blue-grey glass with brighter steel horizontals
  filler    four facade families (blue ribbon glass, green grid glass, beige stone with
            punched windows, dark grey grid) x three tints, assigned per building
Oriental Pearl spheres: metallic rose with a clear coat so they catch the sky.
Water: one ripple normal whose waves run mostly across the line of sight, so lights and
the sky reflect as vertical streaks; roughness 0.08.
Foreground: a Bund flood-wall parapet with a cast-iron railing 6-9 m in front of camera
07, and the two river cruise boats rebuilt at real size (~42 m) with stern wakes.
All maps are generated here (no outside textures). Re-runnable.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

S = 512
GEN = 'SH07 r4 · '


def _pack(name, arr):
    one = np.ones(arr.shape[:2] + (1,), np.float32)
    nc = not name.endswith(('color', 'emission'))
    return P._new_packed(name, np.concatenate([arr.astype(np.float32), one], -1), nc, bpy.data.images.get(name))


def facade_maps(tag, seed, tile_m, floor_m, bay_m, glass, frame, frame_w, spandrel, glass_metal,
                lights=0.10, temps=(0.5, 0.3, 0.2), fins=0.0, bands=None, stone=False):
    """Returns (color, normal, orm, emission) images and the emission tile length in metres."""
    rng = np.random.default_rng(seed)
    px = S / tile_m
    y, x = (np.mgrid[0:S, 0:S] + 0.5) / px                       # metres; row 0 = bottom (Blender pixel order)
    fy, fx = y % floor_m, x % bay_m
    fi, bi = (y // floor_m).astype(int), (x // bay_m).astype(int)
    nf, nb = int(tile_m // floor_m) + 2, int(tile_m // bay_m) + 2
    span_h = floor_m * (0.55 if stone else 0.22)
    span = fy < span_h
    frm = (fx < frame_w) | (fx > bay_m - frame_w) | ((fy > span_h) & (fy < span_h + frame_w * 0.6))
    if stone:                                                    # punched windows: the wall is the frame
        frm = frm | (fx < bay_m * 0.22) | (fx > bay_m * 0.78)
    fin = np.zeros_like(fx, bool)
    if fins:
        fin = np.abs(fx - bay_m / 2) < fins / 2
    # per-panel jitter
    tone = rng.uniform(0.86, 1.12, (nf, nb))[fi, bi]
    tilt_x = rng.normal(0, 0.022, (nf, nb))[fi, bi]; tilt_y = rng.normal(0, 0.022, (nf, nb))[fi, bi]
    rgh = rng.uniform(0.035, 0.09, (nf, nb))[fi, bi]
    col = np.empty(fx.shape + (3,)); col[:] = glass; col *= tone[..., None]
    col[span] = spandrel; col[frm] = frame; col[fin] = frame
    rough = np.where(frm | fin, 0.38, np.where(span, 0.3, rgh))
    metal = np.where(frm | fin, 1.0 if not stone else 0.0, np.where(span, 0.1, glass_metal))
    if bands:                                                    # sky lobbies / mechanical floors
        period, height = bands
        b = (y % period) < height
        col[b] = np.array(spandrel) * 0.8; rough[b] = 0.35; metal[b] = 0.2
    if stone:
        g = rng.normal(0, 0.03, fx.shape)
        col[frm] = np.clip(np.array(frame) * (1 + g[frm])[:, None], 0, 1)
        rough[frm] = 0.75; metal[frm] = 0
        # weathering darkest low on each floor band of stone
        col[frm] *= (0.88 + 0.12 * np.clip(fy[frm] / floor_m, 0, 1))[:, None]
    nrm = np.zeros(fx.shape + (3,)); nrm[..., 2] = 1
    glassm = ~(frm | span | fin)
    nrm[glassm, 0] = tilt_x[glassm]; nrm[glassm, 1] = tilt_y[glassm]
    edge = 0.25 if not stone else 0.6
    nrm[frm & (fx < bay_m / 2), 0] -= edge; nrm[frm & (fx >= bay_m / 2), 0] += edge
    if fins:
        nrm[fin, 0] = np.clip((fx[fin] - bay_m / 2) / (fins / 2), -1, 1) * 0.9
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    nrm = nrm * 0.5 + 0.5
    orm = np.stack([np.ones_like(rough), rough, metal], -1)
    # emission on its own, longer tile so lights never align with the colour tile
    et = tile_m * 1.6
    epx = S / et
    ey, ex = (np.mgrid[0:S, 0:S] + 0.5) / epx
    efi, ebi = (ey // floor_m).astype(int), (ex // bay_m).astype(int)
    enf, enb = int(et // floor_m) + 2, int(et // bay_m) + 2
    occ = np.zeros((enf, enb)); temp = np.zeros((enf, enb, 3)); lvl = np.zeros((enf, enb))
    T = np.array([[1.0, 0.70, 0.42], [1.0, 0.86, 0.68], [0.82, 0.90, 1.0]])
    f = 0
    while f < enf:
        h = int(rng.integers(1, 4)); b = 0
        while b < enb:
            w = int(rng.integers(4, 17))
            if rng.random() < lights:
                t = T[rng.choice(3, p=temps)]
                on = rng.random((h, w)) < 0.8
                occ[f:f + h, b:b + w] = on[:occ[f:f + h, b:b + w].shape[0], :occ[f:f + h, b:b + w].shape[1]]
                temp[f:f + h, b:b + w] = t; lvl[f:f + h, b:b + w] = rng.uniform(0.55, 1.0)
            b += w
        f += h
    efy, efx = ey % floor_m, ex % bay_m
    ewin = (efy > span_h + 0.15) & (efy < floor_m - 0.15) & (efx > frame_w + 0.05) & (efx < bay_m - frame_w - 0.05)
    if stone:
        ewin &= (efx > bay_m * 0.24) & (efx < bay_m * 0.76)
    lit = ewin & (occ[efi, ebi] > 0)
    em = np.zeros(ex.shape + (3,))
    em[lit] = (temp[efi, ebi] * lvl[efi, ebi][..., None])[lit]
    if fins:                                                    # fins hide part of each lit window
        em[np.abs(efx - bay_m / 2) < fins / 2] = 0
    return (_pack(f'SH07 {tag} color', col), _pack(f'SH07 {tag} normal', nrm), _pack(f'SH07 {tag} orm', orm),
            _pack(f'SH07 {tag} emission', em)), et


def facade_material(name, maps, tile_m, emission, tint=None, coat=0.0):
    (color, normal, orm, emis), et = maps
    m = P.pbr_material(name, (color, normal, orm), tile_m=tile_m, uv='Meter', normal_strength=1.0, base_mult=tint)
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    uv = next(n for n in nt.nodes if n.type == 'UVMAP')
    mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / et, 1 / et, 1)
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = emis
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], t.inputs['Vector'])
    nt.links.new(t.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = emission
    b.inputs['Specular IOR Level'].default_value = 0.65
    if coat:
        b.inputs['Coat Weight'].default_value = coat
    return m


def materials():
    M = {}
    M['shc'] = facade_material('SH07 · 上海中心双层玻璃', facade_maps('shc4', 401, 120.0, 4.5, 1.6, (0.20, 0.25, 0.28),
                               (0.30, 0.34, 0.37), 0.06, (0.17, 0.21, 0.24), 0.35, lights=0.025, temps=(0.5, 0.4, 0.1),
                               bands=(60.0, 3.0)), 120.0, 0.9)
    M['jm'] = facade_material('SH07 · 金茂银灰金属竖肋', facade_maps('jm4', 402, 64.0, 4.0, 1.5, (0.06, 0.07, 0.08),
                              (0.58, 0.58, 0.60), 0.05, (0.30, 0.30, 0.31), 0.25, lights=0.07, temps=(0.8, 0.2, 0.0),
                              fins=0.34), 64.0, 1.0)
    M['swfc'] = facade_material('SH07 · 环球金融中心深色玻璃', facade_maps('sw4', 403, 96.0, 4.2, 1.5, (0.07, 0.10, 0.14),
                                (0.34, 0.37, 0.41), 0.07, (0.36, 0.38, 0.42), 0.30, lights=0.04, temps=(0.6, 0.3, 0.1)),
                                96.0, 0.9)
    fam = {
        'blue': facade_maps('fA', 411, 80.0, 3.8, 1.5, (0.10, 0.15, 0.21), (0.30, 0.33, 0.36), 0.06, (0.12, 0.16, 0.21), 0.30, lights=0.06, temps=(0.6, 0.3, 0.1)),
        'green': facade_maps('fB', 412, 80.0, 3.6, 1.8, (0.11, 0.16, 0.15), (0.40, 0.42, 0.42), 0.08, (0.22, 0.25, 0.25), 0.25, lights=0.06, temps=(0.6, 0.3, 0.1)),
        'stone': facade_maps('fC', 413, 64.0, 3.6, 2.4, (0.08, 0.09, 0.10), (0.62, 0.56, 0.47), 0.10, (0.58, 0.52, 0.44), 0.10,
                             lights=0.08, temps=(0.8, 0.2, 0.0), stone=True),
        'grey': facade_maps('fD', 414, 80.0, 3.8, 1.35, (0.07, 0.08, 0.09), (0.22, 0.23, 0.24), 0.07, (0.15, 0.16, 0.17), 0.30, lights=0.06, temps=(0.6, 0.3, 0.1)),
    }
    tints = [(1.0, 1.0, 1.0), (0.86, 0.90, 0.96), (0.96, 0.92, 0.84)]
    filler = []
    for k, maps in fam.items():
        tile = 64.0 if k == 'stone' else 80.0
        for j, t in enumerate(tints):
            filler.append(facade_material(f'SH07 · 楼群立面 {k} {j}', maps, tile, 0.9, tint=t))
    M['filler'] = filler
    return M


def pearl():
    o = bpy.data.objects['东方明珠 · 468 m']
    for s in o.material_slots:
        m = s.material
        if m and m.name == 'SH07 · 明珠玫红球体':
            b = m.node_tree.nodes['Principled BSDF']
            b.inputs['Base Color'].default_value = (0.72, 0.22, 0.34, 1)
            b.inputs['Metallic'].default_value = 0.85; b.inputs['Roughness'].default_value = 0.16
            b.inputs['Coat Weight'].default_value = 0.6; b.inputs['Coat Roughness'].default_value = 0.05
        elif m and m.name == 'SH07 · 明珠立柱':
            b = m.node_tree.nodes['Principled BSDF']
            b.inputs['Base Color'].default_value = (0.70, 0.70, 0.69, 1)
            b.inputs['Metallic'].default_value = 0.4; b.inputs['Roughness'].default_value = 0.35


def water():
    m = bpy.data.materials['SH07 · 黄浦江水']; nt = m.node_tree
    t = next(n for n in nt.nodes if n.type == 'TEX_IMAGE')
    rng = np.random.default_rng(4707)
    y, x = np.mgrid[0:S, 0:S] / S * 2 * np.pi
    h = np.zeros((S, S))
    for _ in range(40):
        kx = int(rng.integers(3, 28)) * (1 if rng.random() < 0.5 else -1)   # waves vary along u (east, the view line)
        ky = int(rng.integers(-3, 4))
        h += (1.0 / math.hypot(kx, ky) ** 1.2) * np.sin(kx * x + ky * y + rng.uniform(0, 2 * np.pi))
    gy, gx = np.gradient(h)
    n = np.stack([-gx * 22, -gy * 22, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
    t.image = _pack('SH07 river streak normal', n * 0.5 + 0.5)
    mp = next(n_ for n_ in nt.nodes if n_.type == 'MAPPING'); mp.inputs['Scale'].default_value = (1 / 30, 1 / 30, 1)
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.08
    b.inputs['Base Color'].default_value = (0.040, 0.046, 0.040, 1)


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def box(bm, lo, hi):
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    v = [bm.verts.new(p) for p in [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]]
    for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
        bm.faces.new([v[i] for i in f])


def mesh_obj(name, bm, mats, coll='props'):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(GEN + name); bm.to_mesh(me); bm.free()
    uv = me.uv_layers.new(name='Meter')
    for p in me.polygons:
        nrm = p.normal
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = (c.y, c.z) if abs(nrm.x) > 0.7 else ((c.x, c.z) if abs(nrm.y) > 0.7 else (c.x, c.y))
    for m in mats: me.materials.append(m)
    o = bpy.data.objects.new(GEN + name, me); bpy.data.collections[coll].objects.link(o)
    return o


def foreground():
    """Bund flood-wall parapet and railing, running along y in front of camera 07."""
    cam = bpy.data.objects['07 · 浦江西岸']
    gz = cam.location.z - 1.6                                     # promenade: eye height 1.6 m
    granite = bpy.data.materials.get('PBR / granite / near / Meter')
    iron = bpy.data.materials.get('SH07 · 铸铁栏杆') or bpy.data.materials.new('SH07 · 铸铁栏杆')
    iron.use_nodes = True; b = iron.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.03, 0.03, 0.03, 1); b.inputs['Metallic'].default_value = 0.6
    b.inputs['Roughness'].default_value = 0.45
    x = cam.location.x + 8.0
    y0, y1 = cam.location.y - 70, cam.location.y + 70
    bm = bmesh.new()
    box(bm, (x - 0.35, y0, gz - 4.0), (x + 0.35, y1, gz + 0.55))           # granite parapet wall
    box(bm, (x - 0.45, y0, gz + 0.55), (x + 0.45, y1, gz + 0.66))          # coping
    wall = mesh_obj('外滩防汛墙压顶', bm, [granite])
    bm = bmesh.new(); rng = random.Random(7)
    y = y0
    while y < y1:
        box(bm, (x - 0.06, y - 0.06, gz + 0.66), (x + 0.06, y + 0.06, gz + 1.18))             # post every 2.4 m
        for k in range(1, 6):                                                              # balusters
            yy = y + k * 0.4
            box(bm, (x - 0.012, yy - 0.012, gz + 0.66), (x + 0.012, yy + 0.012, gz + 1.13))
        y += 2.4
    box(bm, (x - 0.04, y0, gz + 1.10), (x + 0.04, y1, gz + 1.18))                           # top rail
    box(bm, (x - 0.03, y0, gz + 0.75), (x + 0.03, y1, gz + 0.80))                           # bottom rail
    rail = mesh_obj('外滩铸铁栏杆', bm, [iron])
    rail['max_lod'] = 1
    print('ST07 foreground parapet and railing at x=%.1f, %.0f m long' % (x, y1 - y0))


def boats(river_z):
    """Rescale the two tour boats to ~42 m and give each a stern wake."""
    rng = np.random.default_rng(77)
    yy, xx = np.mgrid[0:256, 0:256] / 256.0                    # u across, v along the wake (0 = stern)
    spread = 0.08 + 0.42 * yy
    edge = np.exp(-((np.abs(xx - 0.5) - spread * 0.5) / (0.02 + 0.05 * yy)) ** 2)
    core = np.exp(-((xx - 0.5) / (0.05 + 0.1 * yy)) ** 2) * (1 - yy)
    foam = np.clip((edge * 0.9 + core * 0.8) * (1 - yy) ** 1.4 * (0.7 + 0.6 * rng.random((256, 256))), 0, 1)
    rgba = np.stack([np.full_like(foam, 0.85), np.full_like(foam, 0.86), np.full_like(foam, 0.84), foam], -1).astype(np.float32)
    img = P._new_packed('SH07 wake', rgba, False, bpy.data.images.get('SH07 wake'))
    m = bpy.data.materials.get('SH07 · 船尾浪花') or bpy.data.materials.new('SH07 · 船尾浪花')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); bs = nt.nodes.new('ShaderNodeBsdfPrincipled')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
    nt.links.new(t.outputs['Color'], bs.inputs['Base Color']); nt.links.new(t.outputs['Alpha'], bs.inputs['Alpha'])
    bs.inputs['Roughness'].default_value = 0.7; nt.links.new(bs.outputs['BSDF'], out.inputs['Surface'])
    m.blend_method = 'CLIP'
    for o in sorted([o for o in bpy.data.objects if o.name.startswith('浦江双层游船') and not o.library], key=lambda o: o.name):
        if 'round4_scale' not in o:
            o['round4_scale'] = list(o.scale); o['round4_loc'] = list(o.location)
        o.scale = Vector(o['round4_scale']) * 3.5
        o.location = Vector(o['round4_loc'])
        lo = min((o.matrix_world @ v.co).z for v in o.data.vertices)
        o.location.z += river_z + 0.0 - lo - 1.2                    # 1.2 m draught
        bpy.context.view_layer.update()
        # wake behind the stern: boat long axis is local y
        ax = (o.matrix_world.to_3x3() @ Vector((0, 1, 0))).normalized()
        L = o.dimensions.y
        stern = o.matrix_world.translation - ax * (L / 2)
        side = Vector((-ax.y, ax.x, 0))
        bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap')
        wl, ww = 160.0, 40.0
        pts = [stern - side * 4 + Vector((0, 0, 0)), stern + side * 4, stern - ax * wl + side * ww, stern - ax * wl - side * ww]
        vs = [bm.verts.new((p.x, p.y, river_z + 0.04)) for p in pts]
        f = bm.faces.new(vs)
        for loop, c in zip(f.loops, [(0.42, 0), (0.58, 0), (1, 1), (0, 1)]): loop[uv].uv = c
        me = bpy.data.meshes.new(GEN + 'wake ' + o.name); bm.to_mesh(me); bm.free(); me.materials.append(m)
        w = bpy.data.objects.new(GEN + 'wake ' + o.name, me); bpy.data.collections['props'].objects.link(w)
        print('ST07 boat %s now %.0f m, wake %.0f m' % (o.name, L, wl))


SUPERTALL_SHIFT = 290.0      # metres east: the three supertalls stand ~1 km from the Bund, behind the Pearl


def relayout():
    for name in ('上海中心 · 扭转塔冠 632 m', '金茂大厦 · 层叠塔身 420.5 m', '环球金融中心 · 梯形风洞 492 m'):
        o = bpy.data.objects[name]
        if 'round4_loc' not in o: o['round4_loc'] = list(o.location)
        o.location = Vector(o['round4_loc']) + Vector((SUPERTALL_SHIFT, 0, 0))
    print('ST07 supertalls moved %.0f m east' % SUPERTALL_SHIFT)


def riverside(filler):
    """Low-rise strip and riverside trees along the Pudong bank (x ~ 490-560)."""
    rng = random.Random(4508)
    by_mat = {}
    y = -360.0
    while y < 300:
        w = rng.uniform(14, 40); d = rng.uniform(14, 30); h = rng.uniform(12, 36)
        x0 = rng.uniform(492, 520)
        m = rng.choice(filler)
        by_mat.setdefault(m.name, (m, bmesh.new()))
        box(by_mat[m.name][1], (x0, y, 37.0), (x0 + d, y + w, 37.0 + h))
        y += w + rng.uniform(3, 14)
    for k, (m, bm) in enumerate(by_mat.values()):
        mesh_obj(f'浦东滨江低层 {k:02d}', bm, [m])
    tree = bpy.data.materials.get('SH07 · 滨江行道树冠') or bpy.data.materials.new('SH07 · 滨江行道树冠')
    tree.use_nodes = True; b = tree.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.05, 0.08, 0.04, 1); b.inputs['Roughness'].default_value = 0.85
    bm = bmesh.new()
    y = -360.0
    while y < 300:
        r = rng.uniform(3.0, 5.0); cx = rng.uniform(482, 490)
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r,
                                   matrix=__import__('mathutils').Matrix.Translation((cx, y, 37.0 + r * 1.2)))
        y += rng.uniform(5, 11)
    mesh_obj('浦东滨江行道树', bm, [tree])
    print('ST07 riverside: %d low-rise material groups and a tree line' % len(by_mat))


def main():
    clear()
    relayout()
    M = materials()
    for name, key in (('上海中心 · 扭转塔冠 632 m', 'shc'), ('金茂大厦 · 层叠塔身 420.5 m', 'jm'), ('环球金融中心 · 梯形风洞 492 m', 'swfc')):
        o = bpy.data.objects[name]
        for s in o.material_slots:
            s.link = 'OBJECT'; s.material = M[key]
    rng = random.Random(4071)
    cl = sorted([o for o in bpy.data.objects if o.name.startswith('陆家嘴 · 滨水楼群') and not o.library], key=lambda o: o.name)
    for o in cl:
        m = rng.choice(M['filler'])
        for s in o.material_slots:
            s.link = 'OBJECT'; s.material = m
    print('ST07 facades: 3 landmarks, %d filler towers over %d variants' % (len(cl), len(M['filler'])))
    riverside(M['filler'])
    pearl(); water()
    wz = min((bpy.data.objects['黄浦江 · 两岸水面'].matrix_world @ v.co).z for v in bpy.data.objects['黄浦江 · 两岸水面'].data.vertices)
    foreground(); boats(wz)
    bpy.ops.wm.save_mainfile(compress=True)


main()
