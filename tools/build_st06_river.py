"""ST06 隔河望吉萨 round 3: the Nile in frame, and life on the near bank.

blender -b --factory-startup stations/ST06_吉萨/ST06.blend -P tools/build_st06_river.py

The stage-1 channel ('尼罗河 · 曲流') is already cut into the tiles (floor 25 m) between
the 40 m floodplain on the camera side and the Giza plateau escarpment (65 m) behind, but
its water sat at 30.7 m, 9 m below the plain, so no camera could see it.
* Water level 39.0 m, 1 m under the floodplain. The water polygon is rebuilt from the
  channel's centre line: on each side it runs out to where the terrain reaches 39.4 m,
  plus 3 m tucked under the bank. Material: murky green Nile water, low roughness, so the
  pyramids and the dusk sky reflect.
* Near bank: irrigated plots (berseem clover, young wheat, fallow) separated by earth
  bunds and 1.2 m water ditches running down to the river, a 3.5 m dirt track from the
  bottom of frame to a moored felucca, and a reed fringe along the shore (render_only).
  Crops use the Leafy Grass scan, track and bunds the Gravelly Sand / Brown Mud scans
  (all Poly Haven, CC0).
* Palms standing in the new water are moved back onto the bank; the two feluccas float
  at the new level, one moored at the end of the track.
* Camera 06 moves onto the east bank (see CAM_POS) so the river fills the lower third.
Re-runnable: originals are kept in 'round3_origin' / 'round3_z' and generated objects are
replaced.
"""
import math, random, sys
from pathlib import Path
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P
from drive_veg import blade_clump

W = 39.0
RIVER = '尼罗河 · 曲流'
GEN = 'ST06 r3 · '            # prefix of every generated object


def terrain_bvh():
    bm = bmesh.new()
    for o in bpy.data.collections['terrain'].objects:
        if o.type != 'MESH': continue
        t = bmesh.new(); t.from_mesh(o.data); t.transform(o.matrix_world)
        me = bpy.data.meshes.new('_t'); t.to_mesh(me); t.free(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    bvh = BVHTree.FromBMesh(bm); bm.free()
    return bvh


BVH = terrain_bvh()


def ground(x, y):
    h = BVH.ray_cast(Vector((x, y, 1000)), Vector((0, 0, -1)), 2000)
    return h[0].z if h[0] is not None else None


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def centreline():
    o = bpy.data.objects[RIVER]
    if 'round3_mesh' not in o:
        o['round3_mesh'] = o.data.name
        o['round3_matrix'] = [v for row in o.matrix_world for v in row]
    src = bpy.data.meshes[o['round3_mesh']]
    src.use_fake_user = True                     # keep the stage-1 ribbon for re-runs
    from mathutils import Matrix
    M0 = Matrix([o['round3_matrix'][r * 4:r * 4 + 4] for r in range(4)])
    V = np.array([tuple(M0 @ v.co) for v in src.vertices])
    pts = []
    for y in np.arange(V[:, 1].min() + 4, V[:, 1].max() - 4, 6.0):
        m = np.abs(V[:, 1] - y) < 6
        if m.sum() >= 2:
            pts.append((0.5 * (V[m, 0].min() + V[m, 0].max()), y))
    c = np.array(pts)
    k = np.ones(5) / 5                                                  # smooth the zig-zag
    c[:, 0] = np.convolve(np.pad(c[:, 0], 2, mode='edge'), k, 'valid')
    return c


def water_mesh(c):
    o = bpy.data.objects[RIVER]
    left, right = [], []
    for i, (x, y) in enumerate(c):
        d = c[min(i + 1, len(c) - 1)] - c[max(i - 1, 0)]; d /= np.linalg.norm(d)
        n = np.array([-d[1], d[0]])                                      # left normal
        side = []
        for sgn in (1, -1):
            r = 0.0
            while r < 200:
                z = ground(x + sgn * n[0] * r, y + sgn * n[1] * r)
                if z is not None and z >= W + 0.4: break
                r += 1.0
            side.append(r + 3.0)
        left.append((x + n[0] * side[0], y + n[1] * side[0])); right.append((x - n[0] * side[1], y - n[1] * side[1]))
    bm = bmesh.new()
    L = [bm.verts.new((px, py, W)) for px, py in left]; R = [bm.verts.new((px, py, W)) for px, py in right]
    for i in range(len(c) - 1):
        f = bm.faces.new((R[i], R[i + 1], L[i + 1], L[i]))
    for f in bm.faces:
        if f.normal.z < 0: f.normal_flip()
    me = bpy.data.meshes.new(RIVER + ' · r3'); bm.to_mesh(me); bm.free()
    uv = me.uv_layers.new(name='Meter')
    for l in me.loops:
        v = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (v.x, v.y)
    me.materials.append(nile_material())
    o.data = me; o.matrix_world.identity()
    widths = [np.hypot(a[0] - b[0], a[1] - b[1]) for a, b in zip(left, right)]
    print('ST06 water: level %.1f m, %d quads, width %.0f-%.0f m' % (W, len(me.polygons), min(widths), max(widths)))
    return left, right


def nile_material():
    m = bpy.data.materials.get('GZ06 · 尼罗河水') or bpy.data.materials.new('GZ06 · 尼罗河水')
    m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.030, 0.050, 0.035, 1)   # silty green-brown
    b.inputs['Roughness'].default_value = 0.06
    b.inputs['IOR'].default_value = 1.333
    return m


def strip(name, pts, width, mat, lift=0.05, coll='props', uvscale=1.0):
    bm = bmesh.new(); prev = None
    P2 = np.array(pts, float)
    for i, p in enumerate(P2):
        d = P2[min(i + 1, len(P2) - 1)] - P2[max(i - 1, 0)]; d /= np.linalg.norm(d)
        n = np.array([-d[1], d[0]]) * width / 2
        a, b = p + n, p - n
        za, zb = ground(*a), ground(*b)
        if za is None or zb is None:                 # off the terrain: break the strip here
            prev = None; continue
        cur = (bm.verts.new((a[0], a[1], za + lift)), bm.verts.new((b[0], b[1], zb + lift)))
        if prev: bm.faces.new((prev[0], prev[1], cur[1], cur[0]))
        prev = cur
    me = bpy.data.meshes.new(GEN + name); bm.to_mesh(me); bm.free()
    uv = me.uv_layers.new(name='Meter')
    for l in me.loops:
        v = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (v.x * uvscale, v.y * uvscale)
    me.materials.append(mat)
    o = bpy.data.objects.new(GEN + name, me); bpy.data.collections[coll].objects.link(o)
    return o


def patch(name, quad, mat, lift=0.04, step=4.0):
    """Draped quad (4 corners, counter-clockwise) subdivided every ~step metres."""
    q = np.array(quad, float)
    nu = max(1, int(np.linalg.norm(q[1] - q[0]) / step)); nv = max(1, int(np.linalg.norm(q[3] - q[0]) / step))
    bm = bmesh.new(); grid = {}
    for i in range(nu + 1):
        for j in range(nv + 1):
            u, v = i / nu, j / nv
            p = (q[0] * (1 - u) + q[1] * u) * (1 - v) + (q[3] * (1 - u) + q[2] * u) * v
            z = ground(*p)
            grid[i, j] = bm.verts.new((p[0], p[1], (z if z is not None else 40.0) + lift))
    for i in range(nu):
        for j in range(nv):
            bm.faces.new((grid[i, j], grid[i + 1, j], grid[i + 1, j + 1], grid[i, j + 1]))
    me = bpy.data.meshes.new(GEN + name); bm.to_mesh(me); bm.free()
    uv = me.uv_layers.new(name='Meter')
    for l in me.loops:
        v = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (v.x, v.y)
    me.materials.append(mat)
    o = bpy.data.objects.new(GEN + name, me); bpy.data.collections['props'].objects.link(o)
    return o


def materials():
    # One Leafy Grass texture set shared by all crops (keeps LOD0 inside 6 MiB); each crop
    # gets its colour as a base-colour factor.
    leaf = P.texture_set('leafy_grass', 'GZ06crop', 512, 512, gamma=0.7)
    crop = {}
    for key, mult in (('berseem', (0.62, 1.0, 0.45)), ('wheat', (1.0, 0.95, 0.52)), ('onion', (0.55, 0.85, 0.55))):
        crop[key] = P.pbr_material(f'GZ06 · 田块 {key}', leaf, tile_m=2.0, uv='Meter', normal_strength=0.8, base_mult=mult)
    soil = P.pbr_material('GZ06 · 田埂泥土', P.texture_set('brown_mud_leaves_01', 'GZ06', 512, 512,
                          tint=(0.45, 0.36, 0.26), tint_mix=0.4), tile_m=1.3, uv='Meter')
    track = P.pbr_material('GZ06 · 田间土路', P.texture_set('gravelly_sand', 'GZ06', 512, 512,
                           tint=(0.62, 0.52, 0.40), tint_mix=0.3), tile_m=2.5, uv='Meter')
    return crop, soil, track


def fields(shore, crop, soil, track):
    """Plots between the track and the shore, ditches running down to the river."""
    sh = np.array(shore); f_sh = lambda y: float(np.interp(y, sh[:, 1], sh[:, 0]))
    rng = random.Random(606)
    kinds = ['berseem', 'wheat', 'berseem', 'onion', 'wheat', 'berseem', 'fallow', 'onion', 'berseem']
    y = -55.0; k = 0; made = 0
    while y < 115:
        wy = rng.uniform(18, 30)
        x_r = -26.0 + rng.uniform(-3, 3)                       # inner edge (track side)
        x_l0, x_l1 = f_sh(y) + 9, f_sh(y + wy) + 9            # river side, behind the reeds
        kind = kinds[k % len(kinds)]; k += 1
        quad = [(x_l0, y + 1.6), (x_r, y + 1.6), (x_r, y + wy - 1.6), (x_l1, y + wy - 1.6)]
        if kind == 'fallow':
            patch(f'田块 {made:02d} 休耕', quad, soil)
        else:
            patch(f'田块 {made:02d} {kind}', quad, crop[kind], lift=0.06)
        # bund (earth ridge) and ditch along the plot's south edge, down to the river
        strip(f'田埂 {made:02d}', [(x_r, y + 0.4), (f_sh(y) + 7, y + 0.4)], 1.4, soil, lift=0.12)
        strip(f'水渠 {made:02d}', [(x_r, y - 0.9), (f_sh(y) + 7, y - 0.9)], 1.2, nile_material(), lift=0.03)
        made += 1; y += wy
    trk = [(8, -40), (-2, -18), (-12, 4), (-20, 26), (-24, 40)]
    trk += [(f_sh(46) + 6, 46)]
    strip('田间土路', trk, 3.5, track, lift=0.05)
    print('ST06 fields', made, 'track to', tuple(round(v) for v in trk[-1]))
    return trk[-1]


def reeds(shore):
    mat = bpy.data.materials.get('ST06 · 尼罗河芦苇') or bpy.data.materials.new('ST06 · 尼罗河芦苇')
    mat.use_nodes = True; b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.13, 0.20, 0.06, 1); b.inputs['Roughness'].default_value = 0.6
    rng = random.Random(61)
    coll = bpy.data.collections.get('ST06 reed clumps') or bpy.data.collections.new('ST06 reed clumps')
    for o in list(coll.objects): bpy.data.objects.remove(o)
    for i in range(5):
        me = blade_clump(f'ST06 reed clump {i}', rng, rng.randint(18, 28), 1.2, 2.3, 0.2, lean=(0.05, 0.25))
        me.materials.clear(); me.materials.append(mat); coll.objects.link(bpy.data.objects.new(me.name, me))
    coll.use_fake_user = True
    band = strip('芦苇岸带', [(x + 5.5, y) for x, y in shore], 6.0, mat, lift=0.0, coll='veg')
    band['render_only'] = True
    band.hide_render = False
    g = bpy.data.node_groups.get('ST06 · 芦苇岸带') or bpy.data.node_groups.new('ST06 · 芦苇岸带', 'GeometryNodeTree')
    g.nodes.clear()
    if not g.interface.items_tree:
        g.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        g.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N = g.nodes.new; Lk = g.links.new
    gi = N('NodeGroupInput'); go = N('NodeGroupOutput')
    dist = N('GeometryNodeDistributePointsOnFaces'); dist.inputs['Density'].default_value = 3.0; dist.inputs['Seed'].default_value = 6
    Lk(gi.outputs[0], dist.inputs['Mesh'])
    nz = N('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 0.05
    th = N('ShaderNodeMapRange'); th.inputs['From Min'].default_value = 0.45; th.inputs['From Max'].default_value = 0.55
    Lk(nz.outputs['Fac'], th.inputs['Value'])
    dm = N('ShaderNodeMath'); dm.operation = 'MULTIPLY'; dm.inputs[1].default_value = 3.0
    Lk(th.outputs['Result'], dm.inputs[0]); Lk(dm.outputs[0], dist.inputs['Density'])
    ci = N('GeometryNodeCollectionInfo'); ci.inputs['Collection'].default_value = coll
    ci.inputs['Separate Children'].default_value = True; ci.inputs['Reset Children'].default_value = True
    inst = N('GeometryNodeInstanceOnPoints'); inst.inputs['Pick Instance'].default_value = True
    Lk(dist.outputs['Points'], inst.inputs['Points']); Lk(ci.outputs[0], inst.inputs['Instance'])
    rot = N('FunctionNodeRandomValue'); rot.data_type = 'FLOAT_VECTOR'; rot.inputs['Max'].default_value = (0.1, 0.1, 6.283)
    Lk(rot.outputs['Value'], inst.inputs['Rotation'])
    idx = N('FunctionNodeRandomValue'); idx.data_type = 'INT'; idx.inputs['Max'].default_value = 4
    Lk(idx.outputs['Value'], inst.inputs['Instance Index'])
    Lk(inst.outputs['Instances'], go.inputs[0])
    for mod in list(band.modifiers): band.modifiers.remove(mod)
    band.modifiers.new('芦苇', 'NODES').node_group = g


def inside(poly, x, y):
    n = len(poly); c = False; j = n - 1
    for i in range(n):
        xi, yi = poly[i]; xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi): c = not c
        j = i
    return c


def relocate(left, right, moor):
    poly = right + left[::-1]
    moved = 0
    for o in bpy.data.objects:
        if o.library or o.get('species') != 'palm': continue
        if 'round3_origin' not in o: o['round3_origin'] = list(o.location)
        o.location = Vector(o['round3_origin'])
        if inside(poly, o.location.x, o.location.y):
            # step east (toward the camera bank) until dry
            x = o.location.x
            while inside(poly, x, o.location.y) and x < 50: x += 2.0
            o.location.x = x + 6.0; o.location.z = ground(o.location.x, o.location.y) - 0.2; moved += 1
        cp = Vector(CAM_POS[:2] + (0,)); d = Vector((o.location.x, o.location.y, 0)) - cp
        if d.length < 30:                            # fronds would brush the lens: step behind camera 06
            p2 = cp - d.normalized() * max(d.length, 12)
            o.location.x, o.location.y = p2.x, p2.y; o.location.z = ground(p2.x, p2.y) - 0.2; moved += 1
    boats = sorted([o for o in bpy.data.objects if o.name.startswith('三角帆船') and not o.library], key=lambda o: o.name)
    for k, o in enumerate(boats):
        if 'round3_origin' not in o: o['round3_origin'] = list(o.location); o['round3_rot'] = list(o.rotation_euler)
        o.location = Vector(o['round3_origin']); o.rotation_euler = o['round3_rot']
        lo = min(v.co.z for v in o.data.vertices) * o.scale.z
        if k == 0:                                   # moored off the near bank, bow upstream
            o.location = Vector((MOOR[0], MOOR[1], 0)); o.rotation_euler.z = math.radians(8)
        o.location.z = W - lo - 0.55                 # 0.55 m draught
    print('ST06 palms moved out of the water', moved, '; feluccas at water level', len(boats))


def camera():
    cam = bpy.data.objects['06 · 隔河望吉萨']
    if 'round3_origin' not in cam:
        cam['round3_origin'] = list(cam.location); cam['round3_rot'] = list(cam.rotation_euler)
    cam.location = CAM_POS
    cam.rotation_euler = (Vector(CAM_TARGET) - Vector(CAM_POS)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = CAM_LENS
    print('ST06 camera', CAM_POS, 'lens', CAM_LENS)


# On the east bank, ~35 m back from the water and 15 m above it, looking south-west
# across the river: all three pyramids fit a 24 mm frame pitched up 4 degrees, the water
# band fills the lower third, and the pyramids' middle courses reflect in it.
CAM_POS = (-112.0, 38.0, 54.0)
CAM_TARGET = (-494.0, -79.0, 82.0)
CAM_LENS = 24.0
MOOR = (-170.0, 5.0)                       # moored felucca, right foreground

if __name__ == '__main__':
    clear()
    c = centreline()
    left, right = water_mesh(c)
    crop, soil, track = materials()
    moor = fields(right, crop, soil, track)
    reeds(right)
    relocate(left, right, moor)
    camera()
    bpy.ops.wm.save_mainfile(compress=True)
    print('ST06 river done')
