"""ST05 南京 round 8: remove the floating stage-1 paddy terraces.

blender -b --factory-startup stations/ST05_南京/ST05.blend -P tools/build_st05_r8.py

'南京平原 · 稻田' (.000-.005) are stage-1 terrace slices 37 x 47 m and 29-57 m tall, 400-480 m west of
the station, beyond the end of ST05's own terrain tiles. Nothing lies under them (they float 20-50 m
over the neighbouring ground); no hero camera frames them, but from the ST01-ST04 road they hung in
the sky as tilted yellow-green fans. Removed; meshes kept with fake users. Re-runnable.
"""
import bpy
n = 0
for o in [o for o in bpy.data.objects if o.name.startswith('南京平原 · 稻田') and o.type == 'MESH']:
    o.data.use_fake_user = True; bpy.data.objects.remove(o); n += 1
print('ST05 r8: removed %d floating paddy terraces' % n)
bpy.ops.wm.save_mainfile(compress=True)
