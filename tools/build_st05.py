"""ST05 南京 round-2 lookdev. Run after tools/build_plane_trees.py.

blender -b --factory-startup stations/ST05_南京/ST05.blend -P tools/build_st05.py

* Plane trees (species 'plane') use the plane_r2__v* prototypes from lib_vegetation,
  keeping placement, species and variant so far cards still map via prototypes.json.
* Zhonghua Gate (ref B): pale limestone footing, grey city brick above, worn stone coping.
"""
import sys
from pathlib import Path
import bpy
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drive_pbr as P

D = Path(__file__).resolve().parents[1]


def relink_trees():
    names = [f'plane_r2__v{i}' for i in range(3)]
    with bpy.data.libraries.load(str(D / 'shared/lib_vegetation.blend'), link=True, relative=True) as (a, b):
        b.meshes = names
    meshes = {m.name: m for m in b.meshes}
    n = 0
    for o in bpy.data.objects:
        if o.get('species') == 'plane' and o.type == 'MESH' and not o.library:
            o.data = meshes[f"plane_r2__v{int(o.get('variant', 0)) % 3}"]
            n += 1
    print('ST05 relinked plane trees', n)


def gate():
    g = bpy.data.objects['中华门 · 双道券门、瓮城与条砖城墙']
    brick = P.pbr_material('NJ05 · 中华门城砖', P.texture_set('castle_brick_02_white', 'NJ05', 1024, 512,
                           tint=(0.78, 0.76, 0.72), tint_mix=0.35, gamma=1.15), tile_m=2.5, uv='Meter')
    footing = P.pbr_material('NJ05 · 条石基座', P.texture_set('white_sandstone_blocks_02', 'NJ05', 1024, 512,
                             tint=(0.85, 0.83, 0.78), tint_mix=0.3), tile_m=2.0, uv='Meter')
    coping = P.pbr_material('NJ05 · 压顶旧石', P.texture_set('old_stone_wall', 'NJ05', 512, 512), tile_m=2.0, uv='Meter')
    for slot in g.material_slots:
        nm = slot.material.name if slot.material else ''
        if 'brick' in nm:
            slot.material = brick
        elif 'granite' in nm:
            slot.material = footing
        elif 'trim' in nm:
            slot.material = coping
    print('ST05 gate slots', [s.material.name for s in g.material_slots])


relink_trees()
gate()
bpy.ops.wm.save_mainfile(compress=True)
