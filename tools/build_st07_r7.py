"""ST07 上海 round 7: crisper LED media facades.

blender -b --factory-startup stations/ST07_上海/ST07.blend -P tools/build_st07_r7.py
Run after build_st07_r6.py. Only the two 'SH07 · 媒体立面 k' images change.

At the hero distance a media tower is ~25 px wide, so round 6's soft multi-hue waves (red,
orange, blue, magenta) averaged into a purple smudge. The new content is built to survive that
scale: three bold horizontal bands per 120 m of facade (cyan-to-deep-blue, a white ticker line,
warm amber), 4 m dark separators, a 0.6 m LED pitch grid. Saturated, no purple, no text or marks.
"""
import sys
from pathlib import Path
import bpy
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

S = 512                                   # texture: 60 m wide x 120 m tall (the material's Meter UV scale)


def crisp(seed):
    rng = np.random.default_rng(seed)
    y = (np.arange(S)[:, None] + 0.5) / S * 120.0          # metres up the 120 m tile (row 0 = bottom)
    x = (np.arange(S // 2)[None, :] + 0.5) / (S // 2) * 60.0
    col = np.zeros((S, S // 2, 3))
    cyan = np.clip((y - 4) / 40, 0, 1)[..., None] * (np.array([0.0, 0.25, 1.0]) - np.array([0.1, 0.85, 1.0])) + np.array([0.1, 0.85, 1.0])
    bands = [(4, 44, None), (48, 56, np.array([1.0, 1.0, 1.0])), (60, 112, np.array([1.0, 0.55, 0.08]))]
    shift = rng.uniform(0, 30)
    for lo, hi, c in bands:
        m = ((y >= lo) & (y < hi)).astype(float)
        if c is None:
            col += m[..., None] * cyan * np.ones_like(x)[..., None]
        elif hi - lo < 10:                                   # ticker: bright blocks running along the line
            blocks = ((np.floor((x + shift) / 3.0) % 3) != 0).astype(float)
            col += (m * blocks)[..., None] * c
        else:
            fade = 0.75 + 0.25 * np.cos((x / 60.0) * 2 * np.pi + shift)
            col += (m * fade)[..., None] * c
    pitch = ((np.mgrid[0:S, 0:S // 2][0] % 3) < 2) & ((np.mgrid[0:S, 0:S // 2][1] % 3) < 2)
    col *= (0.45 + 0.55 * pitch)[..., None]
    return np.concatenate([col, np.ones((S, S // 2, 1))], -1).astype(np.float32)


n = 0
for m in bpy.data.materials:
    if not m.name.startswith('SH07 · 媒体立面') or not m.use_nodes: continue
    tx = next(t for t in m.node_tree.nodes if t.type == 'TEX_IMAGE')
    old = tx.image
    tx.image = P._new_packed(old.name, crisp(700 + n), False, old)
    tx.interpolation = 'Closest'                             # keep the LED pitch crisp up close
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Emission Strength'].default_value = 2.0; m['dusk_emission'] = 2.0
    n += 1
print('ST07 r7: LED facades rebuilt', n)
bpy.ops.wm.save_mainfile(compress=True)
