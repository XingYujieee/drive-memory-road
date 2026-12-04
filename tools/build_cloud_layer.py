"""Procedural cumulus + cirrus layer on the world sky, visible at every station and phase.

blender -b --factory-startup shared/world_environment.blend -P tools/build_cloud_layer.py
Run after tools/build_cloud_sky.py.

The photo-sky HDRI only has clouds in some directions, so stations that look elsewhere (01,
03, 08) showed a clear sky. This layer projects each camera/reflection ray onto two
altitude planes:
  cumulus  1.5 km, ~1 km cells, 25-30 % cover, self-shadowed away from the sun; round 7: two more
           octaves, crisper edges, deeper self-shadow and darker thick cores (volume), and the layer is
           projected by z + 0.15 so it does not stretch into streaks near the horizon
  cirrus   8 km, streaks stretched along 120 deg, 45 % opacity
Cloud colour is derived from the clear-sky (Nishita) colour on the same ray, desaturated
toward the key light's colour, lit by the sun direction and brightened by forward glow
near the sun, so dawn / noon / dusk / night / afternoon need no separate tuning.
The clouds fade out 1-7 deg above the horizon, where the height fog takes over.
solar_clock.set_phase() writes the sun direction, sun colour and strength into the
'Cloud layer ...' nodes. Direct lighting is unchanged (camera and glossy rays only).
"""
import math, sys
from pathlib import Path
import bpy

D = Path(__file__).resolve().parents[1]
w = bpy.data.worlds['Nishita · project solar clock']
nt = w.node_tree; N = nt.nodes; L = nt.links
for n in [n for n in N if n.name.startswith('Cloud layer')]:
    N.remove(n)
X0, Y0 = -400, 1300
def node(kind, name, x, y, **kw):
    n = N.new(kind); n.name = 'Cloud layer ' + name; n.location = (X0 + x * 180, Y0 - y * 160)
    for k, v in kw.items(): setattr(n, k, v)
    return n
def math_(op, name, x, y, a=None, b=None):
    n = node('ShaderNodeMath', name, x, y, operation=op)
    if a is not None: n.inputs[0].default_value = a
    if b is not None: n.inputs[1].default_value = b
    return n

tc = node('ShaderNodeTexCoord', 'coords', 0, 0)
nrm = node('ShaderNodeVectorMath', 'dir', 1, 0, operation='NORMALIZE'); L.new(tc.outputs['Generated'], nrm.inputs[0])
sep = node('ShaderNodeSeparateXYZ', 'dir xyz', 2, 0); L.new(nrm.outputs['Vector'], sep.inputs[0])
# round 7: divide by z + 0.15 instead of max(z, 0.02): near the horizon the layer no longer stretches
# ~1/z^2 into smeared streaks (distance to the layer at the horizon ~7x the altitude instead of 50x)
zc = math_('ADD', 'z clamp', 3, 1, b=0.15); L.new(sep.outputs['Z'], zc.inputs[0])

def plane(alt_km, tag, row, stretch=None):
    """Vector on an altitude plane, in km: dir.xy / dir.z * alt."""
    px = math_('DIVIDE', tag + ' px', 4, row); L.new(sep.outputs['X'], px.inputs[0]); L.new(zc.outputs[0], px.inputs[1])
    py = math_('DIVIDE', tag + ' py', 4, row + 1); L.new(sep.outputs['Y'], py.inputs[0]); L.new(zc.outputs[0], py.inputs[1])
    cb = node('ShaderNodeCombineXYZ', tag + ' plane', 5, row); L.new(px.outputs[0], cb.inputs[0]); L.new(py.outputs[0], cb.inputs[1])
    sc = node('ShaderNodeVectorMath', tag + ' km', 6, row, operation='SCALE'); sc.inputs['Scale'].default_value = alt_km
    L.new(cb.outputs[0], sc.inputs[0])
    out = sc.outputs[0]
    if stretch:
        mp = node('ShaderNodeMapping', tag + ' stretch', 7, row)
        mp.inputs['Rotation'].default_value = (0, 0, math.radians(stretch[0])); mp.inputs['Scale'].default_value = (stretch[1], stretch[2], 1)
        L.new(out, mp.inputs['Vector']); out = mp.outputs['Vector']
    return out

def noise(vec, tag, x, row, scale, detail, rough, lo, hi):
    nz = node('ShaderNodeTexNoise', tag + ' noise', x, row, noise_dimensions='3D')
    nz.inputs['Scale'].default_value = scale; nz.inputs['Detail'].default_value = detail; nz.inputs['Roughness'].default_value = rough
    L.new(vec, nz.inputs['Vector'])
    mr = node('ShaderNodeMapRange', tag + ' cover', x + 1, row, clamp=True)
    mr.inputs['From Min'].default_value = lo; mr.inputs['From Max'].default_value = hi
    L.new(nz.outputs['Fac'], mr.inputs['Value'])
    return mr.outputs['Result'], mr

# cumulus, with a second sample shifted toward the sun for self-shadowing
cu = plane(1.5, 'cumulus', 3)
cu_d, cu_mr = noise(cu, 'cumulus', 8, 3, 0.6, 5.0, 0.55, 0.50, 0.60)          # round 7: 2 more octaves, crisper edges
sun = node('ShaderNodeCombineXYZ', 'sun dir', 0, 6)                       # set by solar_clock
sunxy = node('ShaderNodeVectorMath', 'sun offset', 6, 6, operation='SCALE'); sunxy.inputs['Scale'].default_value = 0.35
L.new(sun.outputs[0], sunxy.inputs[0])
sh_v = node('ShaderNodeVectorMath', 'shadow sample', 7, 6, operation='ADD'); L.new(cu, sh_v.inputs[0]); L.new(sunxy.outputs[0], sh_v.inputs[1])
sh_d, _ = noise(sh_v.outputs[0], 'shadow', 8, 6, 0.6, 5.0, 0.55, 0.46, 0.62)
# cirrus
ci = plane(8.0, 'cirrus', 9, stretch=(120, 0.55, 1.5))
ci_d, _ = noise(ci, 'cirrus', 8, 9, 0.35, 3.0, 0.6, 0.55, 0.75)
ci_op = math_('MULTIPLY', 'cirrus opacity', 10, 9, b=0.30); L.new(ci_d, ci_op.inputs[0])
# combined coverage 1-(1-a)(1-b), faded toward the horizon
a1 = math_('SUBTRACT', 'one minus cu', 11, 3, a=1.0); L.new(cu_d, a1.inputs[1])
b1 = math_('SUBTRACT', 'one minus ci', 11, 9, a=1.0); L.new(ci_op.outputs[0], b1.inputs[1])
ab = math_('MULTIPLY', 'clear', 12, 6); L.new(a1.outputs[0], ab.inputs[0]); L.new(b1.outputs[0], ab.inputs[1])
cov = math_('SUBTRACT', 'coverage', 13, 6, a=1.0); L.new(ab.outputs[0], cov.inputs[1])
hz = node('ShaderNodeMapRange', 'horizon fade', 4, 12, clamp=True, interpolation_type='SMOOTHSTEP')
hz.inputs['From Min'].default_value = 0.02; hz.inputs['From Max'].default_value = 0.12; L.new(sep.outputs['Z'], hz.inputs['Value'])
den = math_('MULTIPLY', 'density', 14, 6); L.new(cov.outputs[0], den.inputs[0]); L.new(hz.outputs['Result'], den.inputs[1])
# lighting: base = clear-sky colour, desaturated toward the sun colour
sky = N['Physical sky']
bw = node('ShaderNodeRGBToBW', 'sky luma', 9, 14); L.new(sky.outputs['Color'], bw.inputs['Color'])
suncol = node('ShaderNodeRGB', 'sun colour', 9, 15)                       # set by solar_clock
grey = node('ShaderNodeMix', 'grey', 10, 14, data_type='RGBA', blend_type='MULTIPLY'); grey.inputs['Factor'].default_value = 1.0
L.new(bw.outputs['Val'], grey.inputs['A']); L.new(suncol.outputs[0], grey.inputs['B'])
base = node('ShaderNodeMix', 'base', 11, 14, data_type='RGBA'); base.inputs['Factor'].default_value = 0.65
L.new(sky.outputs['Color'], base.inputs['A']); L.new(grey.outputs['Result'], base.inputs['B'])
shadow = node('ShaderNodeMapRange', 'self shadow', 11, 16); shadow.inputs['To Min'].default_value = 1.5; shadow.inputs['To Max'].default_value = 0.4
L.new(sh_d, shadow.inputs['Value'])
dot = node('ShaderNodeVectorMath', 'sun dot', 9, 17, operation='DOT_PRODUCT'); L.new(nrm.outputs['Vector'], dot.inputs[0]); L.new(sun.outputs[0], dot.inputs[1])
dpos = math_('MAXIMUM', 'sun dot pos', 10, 17, b=0.0); L.new(dot.outputs['Value'], dpos.inputs[0])
glow = math_('POWER', 'forward glow', 11, 17, b=8.0); L.new(dpos.outputs[0], glow.inputs[0])
gl2 = math_('MULTIPLY_ADD', 'glow gain', 12, 17, b=0.8, ); gl2.inputs[2].default_value = 1.0; L.new(glow.outputs[0], gl2.inputs[0])
lit0 = math_('MULTIPLY', 'light', 13, 16); L.new(shadow.outputs['Result'], lit0.inputs[0]); L.new(gl2.outputs[0], lit0.inputs[1])
# toward a low sun thick cloud is backlit: darker core, so it still reads against the glare
p3 = math_('POWER', 'backlit pow', 11, 19, b=3.0); L.new(dpos.outputs[0], p3.inputs[0])
bk = math_('MULTIPLY', 'backlit core', 12, 19); L.new(p3.outputs[0], bk.inputs[0]); L.new(cu_d, bk.inputs[1])
bk2 = math_('MULTIPLY_ADD', 'backlit factor', 13, 19, b=-0.6); bk2.inputs[2].default_value = 1.0; L.new(bk.outputs[0], bk2.inputs[0])
lit1 = math_('MULTIPLY', 'light backlit', 14, 17); L.new(lit0.outputs[0], lit1.inputs[0]); L.new(bk2.outputs[0], lit1.inputs[1])
# round 7: thick cores darker than thin edges (1 - 0.35 d^2), so a cumulus reads as a volume, not a brush stroke
th2 = math_('POWER', 'thickness', 12, 20, b=2.0); L.new(cu_d, th2.inputs[0])
th3 = math_('MULTIPLY_ADD', 'thickness shade', 13, 20, b=-0.35); th3.inputs[2].default_value = 1.0; L.new(th2.outputs[0], th3.inputs[0])
lit = math_('MULTIPLY', 'light volume', 15, 17); L.new(lit1.outputs[0], lit.inputs[0]); L.new(th3.outputs[0], lit.inputs[1])
col = node('ShaderNodeVectorMath', 'colour', 14, 14, operation='SCALE'); L.new(base.outputs['Result'], col.inputs[0]); L.new(lit.outputs[0], col.inputs['Scale'])
floor = node('ShaderNodeRGB', 'floor', 14, 16)                          # night: moon / city glow, set by solar_clock
floor.outputs[0].default_value = (0, 0, 0, 1)
# round 7: skylight fill, so shaded undersides read blue-grey (lit by the sky) instead of a darker sun colour
fill = node('ShaderNodeVectorMath', 'sky fill', 13, 13, operation='SCALE'); fill.inputs['Scale'].default_value = 0.45
L.new(sky.outputs['Color'], fill.inputs[0])
colf = node('ShaderNodeVectorMath', 'colour filled', 15, 13, operation='ADD'); L.new(col.outputs[0], colf.inputs[0]); L.new(fill.outputs[0], colf.inputs[1])
fl = node('ShaderNodeVectorMath', 'with floor', 15, 15, operation='ADD'); L.new(colf.outputs[0], fl.inputs[0]); L.new(floor.outputs[0], fl.inputs[1])
bg = node('ShaderNodeBackground', 'shader', 16, 14); L.new(fl.outputs[0], bg.inputs['Color'])      # strength set by solar_clock
# camera + glossy rays only, switchable
fac = N['Cloud sky factor']
on = node('ShaderNodeValue', 'on', 13, 8); on.outputs[0].default_value = 1.0
f1 = math_('MULTIPLY', 'ray density', 15, 7); L.new(den.outputs[0], f1.inputs[0]); L.new(fac.outputs[0], f1.inputs[1])
f2 = math_('MULTIPLY', 'mix factor', 16, 7); L.new(f1.outputs[0], f2.inputs[0]); L.new(on.outputs[0], f2.inputs[1])
mixn = N['Mix Shader']; cm = N['Cloud sky add']
mx = node('ShaderNodeMixShader', 'mix', 17, 10)
for l in list(mixn.inputs[1].links): L.remove(l)
L.new(f2.outputs[0], mx.inputs['Fac']); L.new(cm.outputs['Shader'], mx.inputs[1]); L.new(bg.outputs['Background'], mx.inputs[2])
L.new(mx.outputs['Shader'], mixn.inputs[1])

src = (D / 'shared/solar_clock.py').read_text(); ns = {}
exec(compile(src, 'solar_clock', 'exec'), ns)
bpy.context.scene.world = w
ns['set_phase'](2)
print('CLOUD LAYER built:', len([n for n in N if n.name.startswith('Cloud layer')]), 'nodes')
bpy.ops.wm.save_mainfile(compress=True, relative_remap=True)
