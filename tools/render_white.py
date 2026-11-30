"""blender -b world.blend -P tools/render_white.py -- /path/to/comparison-set"""
import sys,bpy
from pathlib import Path
out=Path(sys.argv[sys.argv.index('--')+1]).resolve();out.mkdir(parents=True,exist_ok=True)
s=bpy.context.scene;s.timeline_markers.clear()
s.render.engine='CYCLES';s.cycles.samples=32;s.cycles.use_denoising=True;s.render.resolution_x=1280;s.render.resolution_y=720;s.render.resolution_percentage=100;s.render.image_settings.file_format='PNG'
for cam in sorted((o for o in s.objects if o.type=='CAMERA'),key=lambda o:o.name):
 s.camera=cam;s.render.filepath=str(out/(cam.name[:2]+'.png'));bpy.ops.render.render(write_still=True)
