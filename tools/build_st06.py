"""ST06 吉萨 round-2 lookdev. Run after tools/build_palms.py.

blender -b --factory-startup stations/ST06_吉萨/ST06.blend -P tools/build_st06.py

* Palms (species 'palm') use palm_r2__v* from lib_vegetation; placement, species and
  variant are kept so far cards still map through prototypes.json.
* Pyramids (ref B): weathered tan limestone courses; Khafre keeps a paler casing cap.
"""
import sys
from pathlib import Path
import bpy
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

D = Path(__file__).resolve().parents[1]


def relink(species, prefix):
    names = [f'{prefix}__v{i}' for i in range(3)]
    with bpy.data.libraries.load(str(D / 'shared/lib_vegetation.blend'), link=True, relative=True) as (a, b):
        b.meshes = names
    meshes = {m.name: m for m in b.meshes}
    n = 0
    for o in bpy.data.objects:
        if o.get('species') == species and o.type == 'MESH' and not o.library:
            o.data = meshes[f"{prefix}__v{int(o.get('variant', 0)) % 3}"]; n += 1
    print('ST06 relinked', species, n)


def pyramids():
    courses = P.pbr_material('GZ06 · 金字塔叠石', P.texture_set('large_sandstone_blocks', 'GZ06', 1024, 512,
                             tint=(0.80, 0.64, 0.44), tint_mix=0.45, gamma=1.05), tile_m=4.0, uv='Meter',
                             normal_strength=1.5)
    casing = P.pbr_material('GZ06 · 哈夫拉外包石', P.texture_set('white_sandstone_bricks', 'GZ06', 512, 512,
                            tint=(0.86, 0.76, 0.60), tint_mix=0.5), tile_m=3.0, uv='Meter')
    for o in bpy.data.objects:
        if 'masonry' not in o.name or o.type != 'MESH':
            continue
        for s in o.material_slots:
            if s.material and 'blocks' in s.material.name:
                s.material = courses
            elif s.material and 'plasterPale' in s.material.name:
                s.material = casing
        print('ST06 pyramid', o.name, [s.material.name for s in o.material_slots])


relink('palm', 'palm_r2')
pyramids()
bpy.ops.wm.save_mainfile(compress=True)
