"""blender -b -P tools/new_station.py -- ST08 站名"""
import bpy,sys,re
from pathlib import Path
root=Path(__file__).resolve().parents[1]
id,name=sys.argv[sys.argv.index('--')+1:]
if not re.fullmatch(r'ST[0-9]{2,}',id) or '/' in name or '\\' in name:raise ValueError('Invalid station name')
dst=root/'stations'/f'{id}_{name}'/(id+'.blend')
if dst.exists():raise FileExistsError(dst)
bpy.ops.wm.open_mainfile(filepath=str(root/'_template/ST_template.blend'))
bpy.data.collections['ST_template'].name=id;bpy.context.scene.name=name
dst.parent.mkdir(parents=True,exist_ok=True);bpy.ops.wm.save_as_mainfile(filepath=str(dst),compress=True,relative_remap=True)
