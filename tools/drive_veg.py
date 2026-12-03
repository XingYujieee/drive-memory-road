"""Mesh helpers shared by the vegetation prototype generators (bark tubes, alpha cards)."""
import math
import bmesh
from mathutils import Vector, Quaternion


class Builder:
    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def tube(self, pts, radii, sides, mat):
        rings = []
        vlen = 0.0
        prev_side = None
        for i, (p, r) in enumerate(zip(pts, radii)):
            if i:
                vlen += (p - pts[i - 1]).length
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            side = prev_side if prev_side is not None else d.orthogonal().normalized()
            side = (side - d * side.dot(d)).normalized()
            prev_side = side
            up = d.cross(side)
            ring = []
            for k in range(sides):
                a = 2 * math.pi * k / sides
                ring.append(self.bm.verts.new(p + (side * math.cos(a) + up * math.sin(a)) * r))
            rings.append((ring, vlen, r))
        for (ra, va, rr0), (rb, vb, rr1) in zip(rings, rings[1:]):
            circ = 2 * math.pi * max(rr0, rr1)
            for k in range(sides):
                k2 = (k + 1) % sides
                f = self.bm.faces.new((ra[k], ra[k2], rb[k2], rb[k]))
                f.material_index = mat; f.smooth = True
                u0, u1 = circ * k / sides, circ * (k + 1) / sides
                for loop, uv in zip(f.loops, [(u0, va), (u1, va), (u1, vb), (u0, vb)]):
                    loop[self.uv].uv = uv
        tip = self.bm.verts.new(pts[-1] + (pts[-1] - pts[-2]).normalized() * radii[-1] * 0.8)
        ring = rings[-1][0]
        for k in range(sides):
            f = self.bm.faces.new((ring[k], ring[(k + 1) % sides], tip)); f.material_index = mat; f.smooth = True

    def card(self, base, direction, size, roll, mat):
        d = direction.normalized()
        side = d.orthogonal().normalized()
        side = Quaternion(d, roll) @ side
        corners = [base - side * size / 2, base + side * size / 2,
                   base + side * size / 2 + d * size, base - side * size / 2 + d * size]
        vs = [self.bm.verts.new(c) for c in corners]
        f = self.bm.faces.new(vs); f.material_index = mat; f.smooth = False
        for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop[self.uv].uv = uv


def curve(start, direction, length, droop, rng, steps):
    pts = [start.copy()]
    d = direction.normalized()
    p = start.copy()
    for i in range(steps):
        p = p + d * (length / steps)
        bend = Vector((rng.uniform(-.08, .08), rng.uniform(-.08, .08), droop))
        d = (d + bend).normalized()
        pts.append(p.copy())
    return pts


def frond(B, pts, widths, side, fold, mat):
    """Folded alpha strip along pts: three vertices per station (left, rachis, right).
    side: unit vector across the frond; fold: how far the blades rise above the rachis (m)."""
    n = len(pts)
    rows = []
    total = sum((pts[i] - pts[i - 1]).length for i in range(1, n)) or 1.0
    acc = 0.0
    for i, (p, w) in enumerate(zip(pts, widths)):
        if i:
            acc += (pts[i] - pts[i - 1]).length
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        s = (side - d * side.dot(d)).normalized()
        up = s.cross(d).normalized()
        v = acc / total
        rows.append(([B.bm.verts.new(p - s * w / 2 + up * fold * w),
                      B.bm.verts.new(p),
                      B.bm.verts.new(p + s * w / 2 + up * fold * w)], v))
    for (ra, va), (rb, vb) in zip(rows, rows[1:]):
        for k, (u0, u1) in enumerate(((0.0, 0.5), (0.5, 1.0))):
            f = B.bm.faces.new((ra[k], ra[k + 1], rb[k + 1], rb[k]))
            f.material_index = mat; f.smooth = True
            for loop, uv in zip(f.loops, [(u0, va), (u1, va), (u1, vb), (u0, vb)]):
                loop[B.uv].uv = uv


def blade_clump(name, rng, n_blades, hmin, hmax, spread, lean=(0.15, 0.55), width=(0.006, 0.012)):
    """Tuft of tapered blades (3 segments each). UV v runs 0 at the root to 1 at the tip."""
    import bpy
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap')
    for _ in range(n_blades):
        a = rng.uniform(0, 2 * math.pi); r = rng.uniform(0, spread)
        base = Vector((r * math.cos(a), r * math.sin(a), 0))
        h = rng.uniform(hmin, hmax); w = rng.uniform(*width) * (1 + h)
        lv = Vector((math.cos(a), math.sin(a), 0)) * rng.uniform(*lean) * h
        side = Vector((-math.sin(a + 1.2), math.cos(a + 1.2), 0))
        pts = [base + lv * (t * t) + Vector((0, 0, h * t)) for t in (0, 0.5, 0.82, 1)]
        ws = [w, w * 0.75, w * 0.6, 0.0005]
        verts = [(bm.verts.new(p - side * ww), bm.verts.new(p + side * ww)) for p, ww in zip(pts, ws)]
        vs = (0, 0.5, 0.82, 1)
        for k, (va, vb) in enumerate(zip(verts, verts[1:])):
            f = bm.faces.new((va[0], va[1], vb[1], vb[0]))
            for loop, c in zip(f.loops, [(0, vs[k]), (1, vs[k]), (1, vs[k + 1]), (0, vs[k + 1])]):
                loop[uv].uv = c
    me = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    return me
