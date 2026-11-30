import bpy,math,os,time
from mathutils import Vector
bpy.ops.wm.open_mainfile(filepath='/home/claude/ld/Drive_Lookdev.blend')
s=bpy.context.scene
exec(bpy.data.texts['solar_clock.py'].as_string())
s.frame_set(1); set_phase(2)
s.camera=bpy.data.objects['01 · 牧场出发']
P=dict(az=float(os.getenv('AZ','-45')), el=float(os.getenv('EL','7')), sun=float(os.getenv('SUN','3.8')), sky=float(os.getenv('SKY','0.10')),
       fog=float(os.getenv('FOG','0.0016')), aniso=float(os.getenv('ANI','0.6')), exp=float(os.getenv('EXP','0.3')))
cam=s.camera; f=-cam.matrix_world.to_3x3().col[2]; f.z=0; f.normalize()
a=math.radians(P['az']); d=Vector((f.x*math.cos(a)-f.y*math.sin(a), f.x*math.sin(a)+f.y*math.cos(a),0))
el=math.radians(P['el']); v=Vector((d.x*math.cos(el), d.y*math.cos(el), math.sin(el)))
sky=s.world.node_tree.nodes['Physical sky']; sky.sun_elevation=el; sky.sun_rotation=math.atan2(v.y,v.x)%(2*math.pi); sky.sun_disc=True
s.world.node_tree.nodes['Sky energy'].inputs[1].default_value=P['sky']
s.world.node_tree.nodes['Ambient night'].inputs[1].default_value=0.03
sunO=bpy.data.objects['Solar key']; sunO.rotation_euler=(-v).to_track_quat('-Z','Y').to_euler(); sunO.data.energy=P['sun']; sunO.data.color=(1,.62,.36); sunO.data.angle=math.radians(1.2)
m=bpy.data.materials['Atmosphere · height falloff'].node_tree.nodes
m['Sea level extinction'].inputs[1].default_value=P['fog']; m['Volume Scatter'].inputs['Color'].default_value=(1,.86,.72,1); m['Volume Scatter'].inputs['Anisotropy'].default_value=P['aniso']
s.view_settings.exposure=P['exp']
s.render.resolution_x=int(os.getenv('W','640')); s.render.resolution_y=s.render.resolution_x*9//16; s.cycles.samples=int(os.getenv('SPP','12')); s.cycles.device='CPU'
exec(open('/home/claude/ld/extra.py').read()) if os.path.exists('/home/claude/ld/extra.py') and os.getenv('EXTRA','1')=='1' else None
s.render.filepath='/home/claude/ld/'+os.getenv('OUT','t.png')
t=time.time(); bpy.ops.render.render(write_still=True); print('t',time.time()-t)
if os.getenv('SAVE'): bpy.ops.wm.save_as_mainfile(filepath=os.getenv('SAVE'))
