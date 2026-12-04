"""Bake Blender's view transform (AgX + look) into a 3D LUT for the browser.

blender -b --factory-startup --disable-autoexec -P tools/bake_view_lut.py -- OUTDIR

The browser renders scene-linear Rec.709 radiance (as Cycles does), multiplies by 2^exposure
(Blender's exposure is the same scene-linear gain) and looks up this LUT, so the web frame goes
through the same display transform as the Blender render.

LUT layout: N^3 RGB half floats, r fastest, then g, then b (a WebGL2 Data3DTexture as-is).
Input shaper: x = (log2(max(c, 2^LO)) - LO) / (HI - LO) per channel, the lg2 allocation AgX itself
uses, so the grid spends its samples evenly per stop. Output: display-encoded sRGB.
Two LUTs: the global grade (shared/solar_clock.py GRADE) and the sealed one (SEALED_GRADE).
"""
import sys, json
from pathlib import Path
import bpy
import numpy as np

N = int(sys.argv[sys.argv.index('--') + 2]) if len(sys.argv) > sys.argv.index('--') + 2 else 48
LO, HI = -12.47393, 12.5260688117
out = Path(sys.argv[sys.argv.index('--') + 1]); out.mkdir(parents=True, exist_ok=True)
D = Path(__file__).resolve().parents[1]
ns = {}
src = (D / 'shared/solar_clock.py').read_text()
grade = src.split('GRADE = ', 1)[1].split('\n', 1)[0]
sealed = src.split('SEALED_GRADE = ', 1)[1].split('\n', 1)[0]
GRADE, SEALED = eval(grade), eval(sealed)

g = np.arange(N) / (N - 1)
lin = np.exp2(LO + g * (HI - LO))
r, gg, b = np.meshgrid(lin, lin, lin, indexing='ij')                 # [r, g, b]
px = np.zeros((N, N * N, 4), np.float32)                               # rows = g, cols = r + N*b
for bi in range(N):
    px[:, bi * N:(bi + 1) * N, 0] = r[:, :, bi].T
    px[:, bi * N:(bi + 1) * N, 1] = gg[:, :, bi].T
    px[:, bi * N:(bi + 1) * N, 2] = b[:, :, bi].T
px[..., 3] = 1
img = bpy.data.images.new('lut_in', N * N, N, alpha=True, float_buffer=True)
img.colorspace_settings.name = 'Linear Rec.709'
img.pixels.foreach_set(px.ravel())
s = bpy.context.scene
s.render.image_settings.file_format = 'PNG'; s.render.image_settings.color_depth = '16'
s.render.image_settings.color_mode = 'RGB'; s.render.dither_intensity = 0
s.view_settings.view_transform = 'AgX'; s.view_settings.exposure = 0; s.view_settings.gamma = 1
s.display_settings.display_device = 'sRGB'
meta = {'size': N, 'shaper_log2': [LO, HI], 'layout': 'RGB float16, r fastest, then g, then b',
        'input': 'scene-linear Rec.709 times 2^exposure', 'output': 'display sRGB', 'luts': {}}
for name, look in [('global', GRADE[0])] + [('sealed_' + k, v[0]) for k, v in SEALED.items()]:
    s.view_settings.look = look
    f = out / f'view_lut_{name}.png'
    img.save_render(str(f), scene=s)
    # the browser reads a raw half-float file (WebGL2 3D texture, r fastest, then g, then b)
    back = bpy.data.images.load(str(f)); back.colorspace_settings.name = 'Non-Color'; back.reload(); a = np.array(back.pixels[:], np.float32).reshape(N, N * N, 4)[..., :3]
    bpy.data.images.remove(back)
    cube = a.reshape(N, N, N, 3).transpose(1, 0, 2, 3)                # [b, g, r, c] from rows g, cols (b, r)
    cube.astype(np.float16).tofile(out / f'view_lut_{name}.f16')
    f.unlink()
    meta['luts'][name] = {'file': f'view_lut_{name}.f16', 'look': look,
                          'exposure_offset': GRADE[1] if name == 'global' else SEALED[name[7:]][1]}
    print('LUT', name, look, f)
(out / 'view_lut.json').write_text(json.dumps(meta, indent=2))
