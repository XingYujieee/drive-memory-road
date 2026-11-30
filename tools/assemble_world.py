"""blender -b -P tools/assemble_world.py; optional DRIVE_MANIFEST and DRIVE_WORLD for isolated layout tests."""
import bpy, math, json, os
from mathutils import Matrix,Vector
from pathlib import Path
D=Path(__file__).resolve().parents[1]
M=json.loads(Path(os.environ.get('DRIVE_MANIFEST',D/'world_manifest.json')).read_text());stations={x['id']:x for x in M['stations']}
bpy.ops.wm.read_factory_settings(use_empty=True);s=bpy.context.scene;s.name='Drive · 黄昏白模';s.unit_settings.system='METRIC'
def link(p,t,n):
 with bpy.data.libraries.load(str(p),link=True,relative=True) as (a,b):setattr(b,t,[n])
 item=getattr(b,t)[0]
 if item is None:raise ValueError(f'{p}: {n}')
 return item
def inst(c,name,mat):
 o=bpy.data.objects.new(name,None);s.collection.objects.link(o);o.instance_type='COLLECTION';o.instance_collection=c;o.matrix_world=mat;o.empty_display_size=.25;return o
def transform(r):return Matrix.Translation(Vector(r['origin']))@Matrix.Rotation(math.radians(r['heading_deg']),4,'Z')
def endpoint(r,p):
 m=transform(r);v=m@Vector(p['pos']);a=math.radians(r['heading_deg']+p['dir_deg']);return v,Vector((math.cos(a),math.sin(a),0))
cams=[]
for id,r in stations.items():
 c=link(D/r['file'],'collections',r['collection']);m=transform(r);inst(c,id,m)
 for cam in c.all_objects:
  if cam.type=='CAMERA':
   proxy=bpy.data.objects.new(cam.name+' · world',cam.data);s.collection.objects.link(proxy);proxy.matrix_world=m@cam.matrix_basis;cams.append(proxy)
for ix,o in enumerate(sorted(cams,key=lambda x:x.name)):
 marker=s.timeline_markers.new(o.name,frame=1+30*ix);marker.camera=o
s.frame_end=max(1,len(cams)*30);s.frame_set(1)
env=D/'shared/world_environment.blend';s.world=link(env,'worlds','Nishita · project solar clock');c=link(env,'collections','World environment');s.collection.children.link(c)
gn=link(D/'shared/lib_road.blend','node_groups','Road section rural_v1')
def has_terrain(x,y):
 for st in stations.values():
  ox,oy,_=st['origin'];a=math.radians(-st['heading_deg']);u=(x-ox)*math.cos(a)-(y-oy)*math.sin(a);v=(x-ox)*math.sin(a)+(y-oy)*math.cos(a)
  for t in st.get('tiles',[]):
   x0,y0=t['xy_local'];x1,y1,x2,y2=t['valid_samples'];step=t['size_m']/(t['samples']-1)
   if x0+x1*step<=u<=x0+x2*step and y0+y1*step<=v<=y0+y2*step:return True
 return False
def transition(points):
 verts=[];faces=[]
 for a,b in zip(points,points[1:]):
  x,y=(a[0]+b[0])/2,(a[1]+b[1])/2
  if has_terrain(x,y):continue
  v=Vector((b[0]-a[0],b[1]-a[1],0)).normalized();n=Vector((-v.y,v.x,0));i=len(verts)
  for end in [a,b]:
   for w,h in [(-34,-3),(-4.35,-.56),(4.35,-.56),(34,-3)]:
    verts.append(list(Vector(end)+n*w+Vector((0,0,h))))
  for k in range(3):faces.append([i+k,i+4+k,i+5+k,i+k+1])
 return verts,faces
runtime=[]
for route in M['routes']:
 ra,rb=stations[route['from']],stations[route['to']]
 def port(r,target,fallback):
  return next((e for e in r['exits'] if e.get('route')==route['id'] and e.get('to')==target),route.get(fallback,r['entry']))
 a,va=endpoint(ra,port(ra,rb['id'],'source_port'));b,vb=endpoint(rb,port(rb,ra['id'],'target_port'));rest=route.get('rest_endpoints',[])
 legacy=route.get('legacy_collection') and len(rest)==2 and (a-Vector(rest[0])).length<.02 and (b-Vector(rest[1])).length<.02
 if legacy:
  c=link(D/'shared/legacy_connections.blend','collections',route['legacy_collection']);inst(c,route['id'],Matrix.Identity(4))
  points=route['survey_points']
 else:
  h=min((b-a).length*.32,130);steps=max(8,math.ceil((b-a).length/5))
  points=[]
  for k in range(steps+1):
   u=k/steps;t=1-u;points.append(list(t**3*a+3*t*t*u*(a+h*va)+3*t*u*u*(b+h*vb)+u**3*b))
  cr=bpy.data.curves.new(route['id'],'CURVE');cr.dimensions='3D';cr.twist_mode='Z_UP';sp=cr.splines.new('POLY');sp.points.add(len(points)-1)
  for pt,v in zip(sp.points,points):pt.co=(*v,1)
  o=bpy.data.objects.new(route['id'],cr);s.collection.objects.link(o);o.modifiers.new('Road cross section','NODES').node_group=gn
 vertices,faces=transition(points) if not legacy else ([],[])
 if faces:
  mesh=bpy.data.meshes.new('Transition ground');mesh.from_pydata(vertices,[],faces);mesh.update();ground=bpy.data.objects.new(route['id']+' · transition',mesh);s.collection.objects.link(ground)
 runtime.append(dict(id=route['id'],points=points,width_m=route.get('width_m',5.5),transition=dict(vertices=vertices,faces=faces)))
s.cycles.max_bounces=4;s.cycles.volume_bounces=1;s.cycles.transparent_max_bounces=14;s.cycles.volume_step_rate=4;s.cycles.volume_max_steps=64
s.render.engine='CYCLES';s.cycles.samples=32;s.cycles.use_denoising=True;s.render.resolution_x=1280;s.render.resolution_y=720;s.render.resolution_percentage=100;s.view_settings.view_transform='AgX';s.view_settings.exposure=0
for screen in bpy.data.screens:
 for area in screen.areas:
  if area.type=='VIEW_3D':area.spaces.active.region_3d.view_perspective='CAMERA';area.spaces.active.clip_end=10000
bpy.context.preferences.filepaths.save_version=0
dest=Path(os.environ.get('DRIVE_WORLD',D/'world.blend'));bpy.ops.wm.save_as_mainfile(filepath=str(dest),compress=True,relative_remap=True)
if 'DRIVE_WORLD' not in os.environ:bpy.ops.wm.save_as_mainfile(filepath=str(D/'Drive_Lookdev_v2.blend'),compress=True)
(Path(os.environ.get('DRIVE_ROUTES',D/'export/routes.json'))).write_text(json.dumps(runtime,separators=(',',':')))
