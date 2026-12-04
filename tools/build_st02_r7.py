"""ST02 月牙泉 round 7: a sharp foreground dune crest and wind ripples on the sand.

blender -b --factory-startup stations/ST02_月牙泉/ST02.blend -P tools/build_st02_r7.py
Run after build_st02_r5.py.

* Foreground crest (R4_b's strongest element). The afternoon sun is ESE, close behind camera 02's
  line of sight, so most faces turned from the sun are also turned from the camera. Where the frame
  has free sand (lower right, north-east of the camera) a west-facing slip face is both in shadow and
  in view, so the crest runs north-south: windward face east (lit), 33 deg slip face west (shadow).
  9 m high, 80 m long, tapering at both ends, clear of the lake and the compound; it sits on the
  terrain (each vertex is raised from the ground under it).
* Wind ripples: a Wave texture (bands across the wind, 1.1 m wavelength, distorted by noise) as a
  bump on the aerial-sand material, so the ground and the new dune carry the same ripples. The
  browser's sand shader (runtime/drive/terrain.js) evaluates the same Wave texture.
Re-runnable.
"""
import math, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_st02_crescent as C

GEN = 'YQ02 r7 · '
CENTRE = (65.0, 152.0)            # station-local: the empty sand at the lower right of camera 02, clear of the lake
LENGTH, HEIGHT, WIND_DEG, LEE_DEG, WIDTH_W = 80.0, 9.0, 11.0, 33.0, 40.0
# crest north-south: the windward face (east) takes the ESE afternoon sun; the 33 deg slip face faces
# west, so it is in shadow and, seen from camera 02 (south-west of it, 70 m up), still in view: the
# crest is a hard lit/shadow edge running as a steep diagonal in the lower right of the frame
CREST, WIND = Vector((0.0, 1.0, 0.0)), Vector((1.0, 0.0, 0.0))
SUN = Vector((0.741, -0.579, 0.0)).normalized()          # afternoon key light azimuth (solar_clock phase 4)
# Wave 'Bands X' is sin(20 * scale * x): scale 0.29 gives a 1.08 m wavelength
RIPPLE = dict(scale=0.29, distortion=2.2, detail=3.0, detail_scale=1.2, strength=0.6, distance=0.08)


def clear():
    for o in [o for o in bpy.data.objects if o.name.startswith(GEN)]:
        me = o.data; bpy.data.objects.remove(o)
        if me and me.users == 0: bpy.data.meshes.remove(me)


def ground():
    d = bpy.data.objects[C.DETAIL]
    bm = bmesh.new(); bm.from_mesh(d.data); bm.transform(d.matrix_world)
    t = BVHTree.FromBMesh(bm); bm.free()
    def z(x, y):
        h = t.ray_cast(Vector((x, y, 600)), Vector((0, 0, -1)), 1200)[0]
        return h.z if h else None
    return z


def dune(sand):
    crest, wind = CREST, WIND
    zg = ground()
    nu, nv = 80, 46
    lee_w = HEIGHT / math.tan(math.radians(LEE_DEG)) * 1.0
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('Meter'); grid = []
    for i in range(nu + 1):
        u = i / nu - 0.5; taper = math.sin(math.pi * (u + 0.5)) ** 0.6
        h = HEIGHT * taper
        row = []
        for j in range(nv + 1):
            # v: metres across the dune, windward (sun side) negative → crest at 0 → slip face positive
            v = -WIDTH_W + (WIDTH_W + lee_w * 1.15) * j / nv
            if v <= 0: prof = (1 + v / WIDTH_W) ** 1.6                     # long convex windward slope
            else: prof = max(0.0, 1 - v / (lee_w * max(taper, 0.3)))       # straight slip face at the angle of repose
            c = Vector((*CENTRE, 0)) + crest * (u * LENGTH) - wind * v
            g = zg(c.x, c.y)
            row.append(bm.verts.new((c.x, c.y, (g if g is not None else 40.0) + h * prof - 0.4)))
        grid.append(row)
    for i in range(nu):
        for j in range(nv):
            f = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
            for l in f.loops: l[uvl].uv = (l.vert.co.x, l.vert.co.y)
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(GEN + '前景沙脊'); bm.to_mesh(me); bm.free(); me.materials.append(sand)
    # the crest stays sharp: no smoothing across the crest line
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(GEN + '前景沙脊', me); bpy.data.collections['hero'].objects.link(o)
    print('ST02 r7: foreground crest, %d faces, crest %.0f m, height %.0f m' % (len(me.polygons), LENGTH, HEIGHT))
    return o


def ripples(m):
    nt = m.node_tree; N = nt.nodes
    for n in [n for n in N if n.name.startswith('Ripple')]: N.remove(n)
    bsdf = N['Principled BSDF']
    tc = N.new('ShaderNodeTexCoord'); tc.name = 'Ripple coords'
    wv = N.new('ShaderNodeTexWave'); wv.name = 'Ripple wave'
    wv.wave_type = 'BANDS'; wv.bands_direction = 'X'; wv.wave_profile = 'SIN'
    wv.inputs['Scale'].default_value = RIPPLE['scale']; wv.inputs['Distortion'].default_value = RIPPLE['distortion']
    wv.inputs['Detail'].default_value = RIPPLE['detail']; wv.inputs['Detail Scale'].default_value = RIPPLE['detail_scale']
    mp = N.new('ShaderNodeMapping'); mp.name = 'Ripple orient'
    mp.inputs['Rotation'].default_value = (0, 0, math.atan2(SUN.y, SUN.x))          # crests square to the wind
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], wv.inputs['Vector'])
    bump = N.new('ShaderNodeBump'); bump.name = 'Ripple bump'
    bump.inputs['Strength'].default_value = RIPPLE['strength']; bump.inputs['Distance'].default_value = RIPPLE['distance']
    nt.links.new(wv.outputs['Fac'], bump.inputs['Height'])
    prev = bsdf.inputs['Normal'].links[0].from_socket if bsdf.inputs['Normal'].is_linked else None
    if prev: nt.links.new(prev, bump.inputs['Normal'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])


clear()
sand = bpy.data.materials['鸣沙山 · 米色风成沙']
ripples(sand)
dune(sand)
bpy.ops.wm.save_mainfile(compress=True)
