"""ST06 吉萨 round 6: grey-beige limestone and real missing blocks.

blender -b --factory-startup stations/ST06_吉萨/ST06.blend -P tools/build_st06_r6.py
Run after build_st06_r4.py (it reuses its block texture, constants and materials).

* Colour: the round-4/5 block map (base 0.33/0.29/0.235) and rubble tint read orange-tan under
  the dusk sun. Giza limestone (R4_a/b) is a grey-beige: the base moves to 0.45/0.40/0.33
  with a narrower per-block hue spread; the rubble scan and Khafre's casing get the same shift.
* Missing blocks are geometry, not dark texture patches: on the four faces, below 55 % of the
  height, a block-sized notch (1.0-2.8 m long, one course high, 0.5-1.5 m deep) is cut into
  a course roughly every 45-110 m along it (denser low down; higher up a notch is under a
  pixel from any road view, and the 6 MiB LOD0 budget is the limit). Each notch has a floor, back wall
  and two cheeks; where it is deeper than the step to the next course, the course above
  overhangs it (ceiling), otherwise the tread above is open. Notches never stack directly on
  the one below. The mesh stays manifold: every edge on a shared line carries the same split
  points, so LOD simplification does not open cracks. The texture's 5 % painted recesses are
  removed.
* Course heights, step-in, jitter and corner chamfers follow round 4 (same rules, now with a
  fixed seed: round 4 used Python's per-process string hash).
Re-runnable: pyramid meshes and the Khafre casing cap are replaced.
"""
import math, random, sys, zlib
from pathlib import Path
import bpy, bmesh
from mathutils import Vector

T = Path(__file__).resolve().parent
src = (T / 'build_st06_r4.py').read_text().rsplit('\nmain()', 1)[0]
for a, b in (('base = np.array([0.33, 0.29, 0.235])', 'base = np.array([0.45, 0.40, 0.33])'),
             ('hue = np.array([1.0, rng.uniform(0.96, 1.02), rng.uniform(0.92, 1.05)])',
              'hue = np.array([1.0, rng.uniform(0.97, 1.01), rng.uniform(0.95, 1.03)])'),
             ('if rng.random() < 0.05:                                   # missing block: deep recess',
              'if rng.random() < 0.0:                                    # round 6: missing blocks are geometry'),
             ("tint=(0.82, 0.71, 0.54), tint_mix=0.35", "tint=(0.82, 0.75, 0.62), tint_mix=0.45")):
    assert a in src, a
    src = src.replace(a, b)
ns = {'__file__': str(T / 'build_st06_r4.py'), '__name__': 'r4'}
exec(compile(src, 'build_st06_r4 (round 6)', 'exec'), ns)
P, PYRS, GEN, link = ns['P'], ns['PYRS'], ns['GEN'], ns['link']


def rings_for(base, height, rng, truncate):
    """Round-4 course rings: (z, half width, chamfer, jitter) per course boundary."""
    zs = [0.0]
    while zs[-1] < height - truncate - 0.5:
        zs.append(zs[-1] + rng.uniform(0.55, 0.95) * (1.5 - 0.7 * zs[-1] / height))
    zs[-1] = height - truncate
    cham = 1.5; rings = []
    for z in zs:
        a = (base / 2) * (1 - z / height)
        cham = min(3.5, max(0.3, cham + rng.uniform(-0.6, 0.6))) if rng.random() > 0.07 else rng.uniform(4.0, 9.0)
        cham = cham if cham <= 3.5 else cham * 0.7 + 1.0
        rings.append((z, a, cham, [rng.uniform(-0.25, 0.25) for _ in range(4)]))
    return rings


def ring_pts(a, c, jit, z):
    e, nn, w, s = (a + jit[0], a + jit[1], a + jit[2], a + jit[3])
    c = min(c, a * 0.4)
    return [Vector((x, y, z)) for x, y in [(e, -s + c), (e, nn - c), (e - c, nn), (-w + c, nn), (-w, nn - c),
                                           (-w, -s + c), (-w + c, -s), (e - c, -s)]]


def stepped6(base, height, seed, cap_from=None, truncate=0.0):
    rng = random.Random(seed); nrng = random.Random(seed + 1)
    rings = rings_for(base, height, rng, truncate)
    nb = len(rings) - 1
    if cap_from is not None:
        nb = next(k for k in range(len(rings)) if rings[k][0] >= cap_from)
    Rb = [ring_pts(a, c, j, z) for z, a, c, j in rings[:nb]]
    Rt = [ring_pts(rings[k][1], rings[k][2], rings[k][3], rings[k + 1][0]) for k in range(nb)]
    Rn = [ring_pts(*rings[k + 1][1:], rings[k + 1][0]) for k in range(nb)]

    # notches per (course, side): list of (ta, tb, depth) in side parameter t
    S = [[[] for _ in range(8)] for _ in range(nb + 1)]
    count = 0
    for k in range(nb - 2):
        frac = rings[k][0] / height
        if frac > 0.55: break
        for i in (0, 2, 4, 6):
            P0, P1 = Rb[k][i], Rb[k][(i + 1) % 8]; L = (P1 - P0).length
            if L < 10: continue
            below = [(ta * L - 0.6, tb * L + 0.6) for ta, tb, _ in (S[k - 1][i] if k else [])]
            x = nrng.uniform(2.0, 40.0)
            while True:
                l = nrng.uniform(1.0, 2.8)
                if x + l > L - 4: break
                if not any(a < x + l and x < b for a, b in below):
                    S[k][i].append((x / L, (x + l) / L, nrng.uniform(0.5, 1.5))); count += 1
                x += l + 2.0 + nrng.expovariate(1 / (45.0 + 110.0 * frac))

    bm = bmesh.new(); uv = bm.loops.layers.uv.new('Meter'); cuv = bm.loops.layers.uv.new('Course')
    cache = {}
    def V(p):
        key = (round(p.x, 3), round(p.y, 3), round(p.z, 3))
        v = cache.get(key)
        if v is None: v = cache[key] = bm.verts.new(p)
        return v

    def face(pts, expect, kind, k, z0, z1, off, axis):
        vs = []
        for p in pts:
            v = V(p)
            if not vs or vs[-1] is not v: vs.append(v)
        if len(vs) > 2 and vs[0] is vs[-1]: vs.pop()
        if len(vs) < 3: return
        try:
            f = bm.faces.new(vs)
        except ValueError:
            return
        f.normal_update()
        if f.normal.dot(expect) < 0: f.normal_flip()
        f.smooth = False
        for loop in f.loops:
            c = loop.vert.co
            if kind == 'riser':
                along = c.x * axis.x + c.y * axis.y + off
                loop[uv].uv = (along, c.z + off * 0.37)
                loop[cuv].uv = (along, (k % 16) + 0.02 + 0.96 * (c.z - z0) / max(z1 - z0, 1e-3))
            else:
                loop[uv].uv = (c.x, c.y)
                loop[cuv].uv = (c.x + c.y + off, (k % 16) + 0.985)

    def pts_on(ts, a, b):
        return [t for t in ts if a - 1e-9 <= t <= b + 1e-9]

    up, down = Vector((0, 0, 1)), Vector((0, 0, -1))
    for k in range(nb):
        z0, z1 = rings[k][0], rings[k + 1][0]
        off = rng.uniform(0, 48)
        for i in range(8):
            j = (i + 1) % 8
            P0, P1, Q0, Q1, N0, N1 = Rb[k][i], Rb[k][j], Rt[k][i], Rt[k][j], Rn[k][i], Rn[k][j]
            bot = lambda t: P0.lerp(P1, t); top = lambda t: Q0.lerp(Q1, t); nxt = lambda t: N0.lerp(N1, t)
            e = (P1 - P0); e.z = 0
            if e.length < 1e-6: continue
            e.normalize()
            out = Vector((e.y, -e.x, 0))
            if out.dot(Vector((P0.x + P1.x, P0.y + P1.y, 0))) < 0: out = -out
            def step(t):
                d = nxt(t) - top(t); d.z = 0
                return d.length, (d.normalized() if d.length > 1e-6 else -out)
            notch = S[k][i]
            cuts = sorted({0.0, 1.0, *[t for n in notch for t in n[:2]]})
            Bpts = sorted({0.0, 1.0, *[t for n in notch for t in n[:2]], *[t for n in (S[k - 1][i] if k else []) for t in n[:2]]})
            Npts = sorted({0.0, 1.0, *[t for n in notch for t in n[:2]], *[t for n in S[k + 1][i] for t in n[:2]]})
            depth = {}
            for ta, tb, d in notch:
                (sa, _), (sb, _) = step(ta), step(tb)
                if min(sa, sb) <= d <= max(sa, sb): d = max(sa, sb) + 0.05
                depth[ta] = d; depth[tb] = d
            nd = {ta: d for ta, tb, d in notch}
            def inset(t, d):
                return step(t)[1] * d
            for a, b in zip(cuts[:-1], cuts[1:]):
                if a in nd:                                                   # missing block
                    d = depth[a]; oa, ob = inset(a, d), inset(b, d)
                    face([bot(t) for t in pts_on(Bpts, a, b)] + [bot(b) + ob, bot(a) + oa], up, 'tread', k, z0, z1, off, e)
                    face([bot(a) + oa, bot(b) + ob, top(b) + ob, top(a) + oa], out, 'riser', k, z0, z1, off, e)
                    for t, o, sgn in ((a, oa, 1), (b, ob, -1)):
                        cheek = [bot(t), bot(t) + o, top(t) + o] + ([nxt(t)] if d > step(t)[0] else []) + [top(t)]
                        face(cheek, e * sgn, 'riser', k, z0, z1, off, -out)
                    if d < step(a)[0]:
                        face([top(a) + oa, top(b) + ob] + [nxt(t) for t in reversed(pts_on(Npts, a, b))], up, 'tread', k, z0, z1, off, e)
                    else:
                        face([nxt(t) for t in pts_on(Npts, a, b)] + [top(b) + ob, top(a) + oa], down, 'tread', k, z0, z1, off, e)
                else:
                    face([bot(t) for t in pts_on(Bpts, a, b)] + [top(b), top(a)], out, 'riser', k, z0, z1, off, e)
                    poly = [top(a), top(b)]
                    if b in nd and depth[b] < step(b)[0]: poly.append(top(b) + inset(b, depth[b]))
                    poly += [nxt(t) for t in reversed(pts_on(Npts, a, b))]
                    if a in depth and a not in nd and depth[a] < step(a)[0]: poly.append(top(a) + inset(a, depth[a]))
                    face(poly, up, 'tread', k, z0, z1, off, e)
    cap = None
    if cap_from is None:
        face(Rn[nb - 1], up, 'tread', nb, 0, 1, 0, Vector((1, 0, 0)))
    else:
        zc, a = rings[nb][0], (base / 2) * (1 - rings[nb][0] / height)
        cap = bmesh.new(); cl = cap.loops.layers.uv.new('Meter')
        b4 = [cap.verts.new(p) for p in [(a, -a, zc), (a, a, zc), (-a, a, zc), (-a, -a, zc)]]
        apex = cap.verts.new((0, 0, height))
        for q in range(4):
            f = cap.faces.new((b4[q], b4[(q + 1) % 4], apex))
            for loop in f.loops: loop[cl].uv = (loop.vert.co.x + loop.vert.co.y, loop.vert.co.z)
    return bm, cap, count


def main():
    blocks = ns['block_material']()
    stone, sand, mud = ns['materials']()
    casing = P.pbr_material('GZ06 · 哈夫拉外包石', P.texture_set('white_sandstone_bricks', 'GZ06', 512, 512,
                            tint=(0.88, 0.81, 0.68), tint_mix=0.5), tile_m=3.0, uv='Meter')
    for name, base, height, key in PYRS:
        o = bpy.data.objects[name]
        bm, cap, n = stepped6(base, height, zlib.crc32(key.encode()) % 1000,
                              cap_from=height * 0.78 if key == 'khafre' else None, truncate=9.0 if key == 'khufu' else 0.0)
        nm = sum(1 for e in bm.edges if len(e.link_faces) > 2)
        bound = sum(1 for e in bm.edges if len(e.link_faces) == 1)
        me = bpy.data.meshes.new(name + ' · r6'); bm.to_mesh(me); bm.free(); me.materials.append(blocks)
        old = o.data; o.data = me
        if old.users == 0 and not old.use_fake_user: bpy.data.meshes.remove(old)
        print('ST06 r6 %s: %d missing blocks, %d tris, non-manifold %d, open edges %d'
              % (key, n, sum(len(p.vertices) - 2 for p in me.polygons), nm, bound))
        if cap is not None:
            c = bpy.data.objects[GEN + 'Khafre casing cap']
            cme = bpy.data.meshes.new(GEN + name + ' casing r6'); cap.to_mesh(cme); cap.free(); cme.materials.append(casing)
            oldc = c.data; c.data = cme
            if oldc.users == 0: bpy.data.meshes.remove(oldc)
    bpy.ops.wm.save_mainfile(compress=True)


main()
