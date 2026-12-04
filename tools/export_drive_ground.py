"""Export a station's own terrain material textures (stations that do not use the shared splat).

TOKTX=... blender -b --factory-startup --disable-autoexec stations/ST02_.../ST02.blend -P tools/export_drive_ground.py -- ST02

Writes export/STxx/ground/<map>.ktx2 for every image in the material on the station's terrain tiles,
and ground.json {material, maps: {node name: file}}. The page (runtime/drive/terrain.js) holds the
shading for each such material (ST01 Färlev meadow: terrain_color image; ST02 aerial sand).
"""
import json, os, subprocess, sys, tempfile
from pathlib import Path
import bpy

key = sys.argv[sys.argv.index('--') + 1]
D = Path(__file__).resolve().parents[1]
OUT = D / 'export' / key / 'ground'
tiles = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith('tile_') and o.material_slots]
mat = tiles[0].material_slots[0].material
if mat.name == 'Terrain · eight scanned surfaces':
    print('GROUND', key, 'shared splat'); sys.exit(0)
OUT.mkdir(parents=True, exist_ok=True)
maps = {}
with tempfile.TemporaryDirectory(dir=OUT, prefix='.') as tmp:
    for n in mat.node_tree.nodes:
        if n.type != 'TEX_IMAGE' or not n.image: continue
        im = n.image; data = im.colorspace_settings.name == 'Non-Color'
        src = Path(tmp) / 'in.png'
        if im.packed_file: src.write_bytes(im.packed_file.data)
        else: im.save_render(str(src))
        name = n.name.replace(' ', '_').replace('.', '_').lower() + '.ktx2'
        enc = ['--encode', 'uastc', '--uastc_quality', '1', '--uastc_rdo_l', '1.5', '--zcmp', '12'] if 'normal' in im.name.lower() \
            else ['--encode', 'etc1s', '--clevel', '2', '--qlevel', '200']
        subprocess.run([os.environ.get('TOKTX', 'toktx'), '--t2', '--genmipmap', '--assign_oetf', 'linear' if data else 'srgb',
                        '--assign_primaries', 'bt709', *enc, str(OUT / name), str(src)], check=True)
        maps[n.name] = {'file': name, 'image': im.name, 'size': list(im.size)}
        print('GROUND', key, n.name, im.name, (OUT / name).stat().st_size // 1024, 'KiB')
(OUT / 'ground.json').write_text(json.dumps({'material': mat.name, 'maps': maps}, ensure_ascii=False, indent=1))
