"""The player's car for the drive page: ST01's touring wagon, at the origin, length along Blender +y.

TOKTX=... blender -b --factory-startup --disable-autoexec stations/ST01_牧场/ST01.blend -P tools/export_drive_car.py
Writes runtime/drive/car.glb (packed like the scatter prototypes). The page hides the parked copy
in ST01 while driving.
"""
import subprocess, tempfile
from pathlib import Path
import bpy
from mathutils import Matrix

D = Path(__file__).resolve().parents[1]
src = bpy.data.objects['ESTATE · Touring wagon']
sc = bpy.data.scenes.new('car export')
ob = bpy.data.objects.new('car', src.data.copy()); sc.collection.objects.link(ob)
# origin on the ground under the middle of the wheelbase
ob.data.transform(Matrix.Diagonal((*src.scale, 1)))
zs = [v.co.z for v in ob.data.vertices]; xs = [v.co.x for v in ob.data.vertices]; ys = [v.co.y for v in ob.data.vertices]
ob.data.transform(Matrix.Translation((-(min(xs) + max(xs)) / 2, -(min(ys) + max(ys)) / 2, -min(zs))))
print('CAR size', round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2), round(max(zs) - min(zs), 2))
with tempfile.TemporaryDirectory(dir=D / 'runtime/drive', prefix='.car-') as tmp:
    raw = Path(tmp) / 'car.raw.glb'
    with bpy.context.temp_override(scene=sc):
        ob.select_set(True)
        bpy.ops.export_scene.gltf(filepath=str(raw), export_format='GLB', use_selection=True, export_apply=True, export_extras=True, export_vertex_color='NONE')
    subprocess.run(['node', str(D / 'tools/pack_scatter.mjs'), str(raw), str(D / 'runtime/drive/car.glb')], check=True)
print('CAR written', (D / 'runtime/drive/car.glb').stat().st_size // 1024, 'KiB')
