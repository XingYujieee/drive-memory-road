"""ST05 南京 round 3: fill the two 民国报刊栏 (newspaper display boards).

blender -b --factory-startup stations/ST05_南京/ST05.blend -P tools/build_st05_r3.py

The four panes PHOTO_05_01..04 rendered blank white. Each now shows a generated
Republic-era broadsheet page: aged paper, a masthead block with a red seal at the top
right, vertical columns of illegible pseudo-characters read right to left, boxed
sections, rules and halftone photographs. Nothing is legible and nothing is a real
title or brand. Pages are drawn at 512 px and averaged to 256 x 256 (LOD0 budget), packed into
ST05.blend as 'NJ05 · 报刊栏版面 0N'. The panes keep their station_id / photo_id
properties, so the drive page can still swap in a trip photo.
The plane trees themselves are rebuilt in shared/lib_vegetation by build_plane_trees.py.
"""
import sys
from pathlib import Path
import bpy
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

S = 512


def smooth_noise(rng, scale):
    n = rng.random((S // scale + 2, S // scale + 2))
    y = np.linspace(0, n.shape[0] - 2, S); x = np.linspace(0, n.shape[1] - 2, S)
    y0, x0 = y.astype(int), x.astype(int); ty, tx = (y - y0)[:, None], (x - x0)[None, :]
    a = n[y0][:, x0]; b = n[y0][:, x0 + 1]; c = n[y0 + 1][:, x0]; d = n[y0 + 1][:, x0 + 1]
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty


def glyph(img, rng, x, y, size, ink, weight):
    """Pseudo-character: 3-6 strokes inside a size x size cell (top-left x, y in pixels)."""
    for _ in range(rng.integers(3, 7)):
        kind = rng.integers(0, 3)
        if kind == 0:                                     # horizontal
            yy = y + rng.integers(0, size); x0 = x + rng.integers(0, size // 3); x1 = x + size - rng.integers(0, size // 3)
            img[yy:yy + weight, x0:x1] = ink
        elif kind == 1:                                   # vertical
            xx = x + rng.integers(0, size); y0 = y + rng.integers(0, size // 3); y1 = y + size - rng.integers(0, size // 4)
            img[y0:y1, xx:xx + weight] = ink
        else:                                             # short diagonal
            x0 = x + rng.integers(0, size // 2); y0 = y + rng.integers(0, size // 2); L = rng.integers(size // 3, size)
            sgn = 1 if rng.random() < 0.5 else -1
            for t in range(L):
                xx = min(max(x0 + sgn * t // 2 + (size // 2 if sgn < 0 else 0), 0), S - weight)
                yy = min(y0 + t, S - weight)
                img[yy:yy + weight, xx:xx + weight] = ink


def page(seed):
    rng = np.random.default_rng(seed)
    paper = np.array([0.86, 0.81, 0.68])
    img = np.ones((S, S, 3)) * paper
    img *= (0.93 + 0.1 * smooth_noise(rng, 64))[..., None]                       # foxing
    yy, xx = np.mgrid[0:S, 0:S] / S
    edge = np.minimum.reduce([xx, 1 - xx, yy, 1 - yy])
    img *= (1 - 0.18 * np.clip(1 - edge / 0.08, 0, 1))[..., None] * np.array([1, 0.97, 0.9])   # yellowed edges
    ink = np.array([0.10, 0.09, 0.08])
    m = 14
    # masthead: right-hand column block, two large pseudo-characters and a red seal
    mx0 = S - m - 92
    img[m:m + 160, mx0:S - m] = paper * 0.96
    for k in range(2):
        glyph(img, rng, mx0 + 22, m + 12 + k * 60, 48, ink, 5)
    img[m + 128:m + 152, mx0 + 30:mx0 + 54] = np.array([0.62, 0.12, 0.10])
    img[m:m + 2, m:S - m] = ink; img[S - m - 2:S - m, m:S - m] = ink               # page rules
    img[m:S - m, m:m + 2] = ink; img[m:S - m, S - m - 2:S - m] = ink
    img[m + 166:m + 168, mx0:S - m] = ink
    # body: boxed sections laid out right to left, vertical text columns inside
    x_right = mx0 - 6
    y_top = m + 4
    while x_right > m + 40:
        w = int(rng.integers(90, 170)); x_left = max(m + 4, x_right - w)
        y = y_top
        while y < S - m - 40:
            h = int(rng.integers(110, 220)); y_end = min(S - m - 4, y + h)
            img[y:y + 1, x_left:x_right] = ink * 1.5                               # section rule
            if rng.random() < 0.28:                                               # halftone photograph
                py0, py1 = y + 10, y_end - 34; px0, px1 = x_left + 8, x_right - 8
                if py1 - py0 > 20 and px1 - px0 > 20:
                    tone = smooth_noise(rng, 24)[py0:py1, px0:px1]
                    dots = ((np.indices(tone.shape).sum(0) % 3) == 0) * 0.08
                    img[py0:py1, px0:px1] = (0.3 + 0.55 * tone - dots)[..., None] * paper
                    for cx in range(px1 - 10, px0, -9):                            # caption
                        glyph(img, rng, cx, py1 + 6, 6, ink, 1)
            else:
                head = rng.random() < 0.6
                cx = x_right - 12
                if head:                                                          # headline column
                    for k in range(int((y_end - y - 20) / 18)):
                        glyph(img, rng, cx - 4, y + 8 + k * 18, 14, ink, 2)
                    cx -= 24
                while cx > x_left + 6:                                            # body columns
                    n = int((y_end - y - 14) / 8)
                    for k in range(n):
                        if rng.random() < 0.94:
                            glyph(img, rng, cx, y + 8 + k * 8, 6, ink * (1 + 0.6 * rng.random()), 1)
                    cx -= 9
            y = y_end + 4
        img[y_top:S - m - 4, x_left - 3:x_left - 2] = ink                            # column rule
        x_right = x_left - 6
    return np.clip(img, 0, 1)


def main():
    made = []
    for k in range(1, 5):
        o = bpy.data.objects[f'PHOTO_05_{k:02d}']
        px = page(500 + k)
        px = px.reshape(S // 2, 2, S // 2, 2, 3).mean((1, 3))            # 256 px: ~100 px on screen at camera 05
        h = S // 2
        rgba = np.concatenate([px[::-1], np.ones((h, h, 1))], -1).astype(np.float32)
        img = P._new_packed(f'NJ05 newspaper {k:02d}', rgba, False, bpy.data.images.get(f'NJ05 newspaper {k:02d}'))
        m = bpy.data.materials.get(f'NJ05 · 报刊栏版面 {k:02d}') or bpy.data.materials.new(f'NJ05 · 报刊栏版面 {k:02d}')
        m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
        uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'Photo'
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
        nt.links.new(uv.outputs['UV'], t.inputs['Vector']); nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
        b.inputs['Roughness'].default_value = 0.85
        nt.links.new(b.outputs['BSDF'], out.inputs['Surface'])
        if 'round3_material' not in o:
            o['round3_material'] = o.material_slots[0].material.name
        o.material_slots[0].link = 'OBJECT'; o.material_slots[0].material = m
        made.append(m.name)
        if k == 1:
            out_png = Path(bpy.path.abspath('//')).parents[1].parent / '.work' / 'r3' / 'audit' / '05_报刊版面样张.png'
            try:
                out_png.parent.mkdir(parents=True, exist_ok=True)
                s = bpy.data.images.new('_sample', h, h); s.pixels = rgba.ravel(); s.filepath_raw = str(out_png); s.file_format = 'PNG'; s.save()
            except Exception as e:
                print('sample not written', e)
    print('ST05 boards', made)


main()
bpy.ops.wm.save_mainfile(compress=True)
