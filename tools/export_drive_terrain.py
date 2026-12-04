"""Export the shared terrain material ('Terrain · eight scanned surfaces') for the browser.

TOKTX=... blender -b --factory-startup --disable-autoexec shared/lib_materials.blend -P tools/export_drive_terrain.py

The Blender material (shared/lib_materials.blend) splats eight scanned surfaces with three
world-space masks over the 3200 x 2400 m world (mask uv = (x / 3200 + 0.5, y / 2400 + 0.5)) and
tiles each surface once per metre. Weights, as wired in the node tree:
  grass     biome.r * (1 - var.r) * (1 - var.b) * (1 - road)
  drygrass  biome.r * var.r       * (1 - var.b) * (1 - road)
  sand      biome.g               * (1 - var.b) * (1 - road)
  redrock   biome.b * var.g       * (1 - var.b) * (1 - road)
  limestone biome.b * (1 - var.g) * (1 - var.b) * (1 - road)
  snow      biome.a               * (1 - var.b) * (1 - road)
  gravel    var.b                 * (1 - road)
  asphalt   road
colour = sum(w * colour * (0.78 + 0.22 * ao)) * (0.83 + 0.31 * var.a) * noise tint; the page shader
(runtime/drive/terrain.js) repeats this.
Writes runtime/drive/terrain/ (masks UASTC with RDO, linear):
  biome.ktx2, variation.ktx2, road.ktx2 (2048^2) and three 8-layer arrays (512^2, mipmapped):
  surface_color.ktx2 (ETC1S, sRGB), surface_normal.ktx2 (UASTC, linear), surface_orm.ktx2 (ETC1S, linear).
Layer order = LAYERS below.
"""
import os, subprocess, tempfile
from pathlib import Path
import bpy

LAYERS = ['grass', 'drygrass', 'sand', 'redrock', 'limestone', 'snow', 'gravel', 'asphalt']
D = Path(bpy.path.abspath('//')).parent
OUT = D / 'runtime/drive/terrain'; OUT.mkdir(parents=True, exist_ok=True)
TOKTX = os.environ.get('TOKTX', 'toktx')
tmp = Path(tempfile.mkdtemp(dir=D / 'runtime/drive', prefix='.terrain-'))


def dump(name):
    im = bpy.data.images[name]
    f = tmp / (name.split(' ')[0])
    f.write_bytes(im.packed_file.data)
    return f


def ktx(out, files, enc, oetf, mips=True):
    args = [TOKTX, '--t2', '--assign_oetf', oetf, '--assign_primaries', 'bt709', *enc]
    if len(files) > 1: args += ['--layers', str(len(files))]
    if mips: args += ['--genmipmap']
    subprocess.run(args + [str(OUT / out)] + [str(f) for f in files], check=True)
    print('KTX', out, (OUT / out).stat().st_size // 1024, 'KiB')


UASTC = ['--encode', 'uastc', '--uastc_quality', '2', '--uastc_rdo_l', '2.0', '--zcmp', '18']
ETC1S = ['--encode', 'etc1s', '--clevel', '2', '--qlevel', '200']
try:
    for m in ('biome-rgba.png [data]', 'variation-rgba.png [data]', 'road-r8.png [data]'):
        f = dump(m)
        ktx(m.split('-')[0] + '.ktx2', [f], UASTC, 'linear')
    ktx('surface_color.ktx2', [dump(f'{k}_color.png') for k in LAYERS], ETC1S, 'srgb')
    ktx('surface_normal.ktx2', [dump(f'{k}_normal.png [data]') for k in LAYERS], UASTC, 'linear')
    ktx('surface_orm.ktx2', [dump(f'{k}_orm.png [data]') for k in LAYERS], ETC1S, 'linear')
finally:
    for f in tmp.iterdir(): f.unlink()
    tmp.rmdir()
