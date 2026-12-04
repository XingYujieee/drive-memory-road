"""Cloud sky for camera and reflection rays, on top of the solar-clock lighting.

blender -b --factory-startup shared/world_environment.blend -P tools/build_cloud_sky.py

Lighting is unchanged: the 'Solar key' lamp, the Nishita sky and the height-fog volume
still come from shared/solar_clock.py. What changes is what a camera ray or a glossy
(reflection) ray sees when it leaves the scene: the Nishita gradient plus a Poly Haven CC0
pure-sky HDRI with real cumulus/cirrus, rotated so its sun sits on the solar-clock sun. Glass and water therefore reflect clouds and a sky gradient.
Near the horizon the HDRI is seen through the height fog, which gives the haze.
The 'Beijing dusk override' branch (camera 04, sealed) keeps priority and is untouched.

Per-phase image, rotation and strength live in solar_clock.py (CLOUD_SKY); this script
builds the nodes and leaves the world on the calibrated dusk.
"""
import math, sys
from pathlib import Path
import bpy

D = Path(__file__).resolve().parents[1]
w = bpy.data.worlds['Nishita · project solar clock']
nt = w.node_tree; N = nt.nodes; L = nt.links
for n in [n for n in N if n.name.startswith('Cloud sky')]:
    N.remove(n)
add = N['Add Shader']; mix = N['Mix Shader']
tc = N.new('ShaderNodeTexCoord'); tc.name = 'Cloud sky coords'; tc.location = (-900, 700)
mp = N.new('ShaderNodeMapping'); mp.name = 'Cloud sky rotation'; mp.location = (-700, 700)
env = N.new('ShaderNodeTexEnvironment'); env.name = 'Cloud sky HDRI'; env.location = (-500, 700)
bg = N.new('ShaderNodeBackground'); bg.name = 'Cloud sky strength'; bg.location = (-250, 700)
lp = N.new('ShaderNodeLightPath'); lp.name = 'Cloud sky rays'; lp.location = (-500, 400)
mx = N.new('ShaderNodeMath'); mx.name = 'Cloud sky camera or glossy'; mx.operation = 'MAXIMUM'; mx.location = (-250, 450)
on = N.new('ShaderNodeValue'); on.name = 'Cloud sky on'; on.outputs[0].default_value = 1.0; on.location = (-250, 300)
fac = N.new('ShaderNodeMath'); fac.name = 'Cloud sky factor'; fac.operation = 'MULTIPLY'; fac.location = (0, 400)
lvl = N.new('ShaderNodeValue'); lvl.name = 'Cloud sky level'; lvl.location = (0, 250)
bs = N.new('ShaderNodeMath'); bs.name = 'Cloud sky strength by ray'; bs.operation = 'MULTIPLY'; bs.location = (150, 350)
cm = N.new('ShaderNodeAddShader'); cm.name = 'Cloud sky add'; cm.location = (150, 550)
cut = N.new('ShaderNodeValue'); cut.name = 'Cloud sky gradient cut'; cut.location = (0, 150)
cf = N.new('ShaderNodeMath'); cf.name = 'Cloud sky cut by ray'; cf.operation = 'MULTIPLY'; cf.location = (150, 200)
blk = N.new('ShaderNodeBackground'); blk.name = 'Cloud sky black'; blk.inputs['Strength'].default_value = 0.0; blk.location = (0, 600)
dim = N.new('ShaderNodeMixShader'); dim.name = 'Cloud sky dim'; dim.location = (0, 750)
L.new(tc.outputs['Generated'], mp.inputs['Vector']); L.new(mp.outputs['Vector'], env.inputs['Vector'])
L.new(env.outputs['Color'], bg.inputs['Color'])
L.new(lp.outputs['Is Camera Ray'], mx.inputs[0]); L.new(lp.outputs['Is Glossy Ray'], mx.inputs[1])
L.new(mx.outputs[0], fac.inputs[0]); L.new(on.outputs[0], fac.inputs[1])
# Add Shader -> Mix Shader input 1 becomes Add Shader -> Cloud mix -> Mix Shader input 1
for l in list(mix.inputs[1].links):
    L.remove(l)
# camera/glossy rays see Nishita + clouds; other rays see Nishita only (strength 0)
# round 6: camera/glossy rays see the gradient dimmed by 'gradient cut' plus the clouds, so the
# clouds replace part of the haze instead of only brightening it (they were lost at 01/08)
L.new(fac.outputs[0], cf.inputs[0]); L.new(cut.outputs[0], cf.inputs[1]); L.new(cf.outputs[0], dim.inputs['Fac'])
L.new(add.outputs['Shader'], dim.inputs[1]); L.new(blk.outputs['Background'], dim.inputs[2])
L.new(dim.outputs['Shader'], cm.inputs[0]); L.new(bg.outputs['Background'], cm.inputs[1])
L.new(fac.outputs[0], bs.inputs[0]); L.new(lvl.outputs[0], bs.inputs[1]); L.new(bs.outputs[0], bg.inputs['Strength'])
L.new(cm.outputs['Shader'], mix.inputs[1])

sys.path.insert(0, str(D / 'shared'))
src = (D / 'shared/solar_clock.py').read_text()
ns = {}
exec(compile(src, 'solar_clock', 'exec'), ns)
bpy.context.scene.world = w
ns['set_phase'](2)          # also writes the corrected Nishita rotation into the saved dusk
print('CLOUD SKY nodes built; dusk image', env.image and env.image.filepath, 'rotation %.1f deg' % math.degrees(mp.inputs['Rotation'].default_value[2]),
      'level', lvl.outputs[0].default_value)
bpy.ops.wm.save_mainfile(compress=True, relative_remap=True)
