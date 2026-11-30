"""Match coincident station border samples in meters. Preserve 16-bit precision when exporting one station."""
import math,struct,zlib
from pathlib import Path
def read_png(path):
 raw=path.read_bytes();off=8;chunks=[]
 while off<len(raw):
  n,t=struct.unpack_from('>I4s',raw,off);d=raw[off+8:off+8+n];off+=12+n
  if t==b'IHDR':
   w,h,depth,color,_,_,interlace=struct.unpack('>IIBBBBB',d)
   if (depth,color,interlace)!=(16,0,0):raise ValueError('Expected grayscale 16-bit PNG: '+str(path))
  if t==b'IDAT':chunks.append(d)
 data=zlib.decompress(b''.join(chunks));pr=bytearray(w*2);rows=[];stride=w*2+1
 for y in range(h):
  f=data[y*stride];row=bytearray(data[y*stride+1:(y+1)*stride])
  if f:
   for k in range(2*w):
    l=row[k-2] if k>=2 else 0;u=pr[k];d=pr[k-2] if k>=2 else 0;p=l+u-d
    pref=(l,u,d)[min(range(3),key=lambda j:abs(p-(l,u,d)[j]))]
    row[k]=(row[k]+(0,l,u,(l+u)//2,pref)[f])&255
  rows.append(list(struct.unpack('>'+str(w)+'H',row)));pr=row
 return rows
def write_png(path,rows):
 h=len(rows);w=len(rows[0]);pack=lambda t,v:struct.pack('>I',len(v))+t+v+struct.pack('>I',zlib.crc32(t+v))
 data=b''.join(b'\0'+struct.pack('>'+str(w)+'H',*r) for r in rows)
 path.write_bytes(b'\x89PNG\r\n\x1a\n'+pack(b'IHDR',struct.pack('>IIBBBBB',w,h,16,0,0,0,0))+pack(b'IDAT',zlib.compress(data,8))+pack(b'IEND',b''))
def border(st,t):
 n=t['samples'];x0,y0=t['xy_local'];cs=math.cos(math.radians(st['heading_deg']));sn=math.sin(math.radians(st['heading_deg']));ox,oy,_=st['origin'];unit=t['size_m']/(n-1)
 for x,y in [(x,y) for x in range(n) for y in (0,n-1)]+[(x,y) for y in range(1,n-1) for x in (0,n-1)]:
  u,v=x0+x*unit,y0+y*unit;yield (round(ox+cs*u-sn*v,4),round(oy+sn*u+cs*v,4)),x,y
def align(root,stations,station,dst):
 # Existing stations supply the fixed boundary for this export. Within the station the first tile owns its edges.
 entries={}
 for s in stations:
  if s['id']==station['id']:continue
  for t in s.get('tiles',[]):
   p=root/s['lod_assets']/t['file']
   if not p.exists():p=(root/s['file']).parent/t['file']
   rows=read_png(p);lo,hi=t['z_range_m']
   for xy,x,y in border(s,t):entries.setdefault(xy,s['origin'][2]+lo+(hi-lo)*rows[y][x]/65535)
 for t in station.get('tiles',[]):
  p=dst/t['file'];rows=read_png(p);lo,hi=t['z_range_m'];z=station['origin'][2];changed=False
  for xy,x,y in border(station,t):
   val=entries.setdefault(xy,z+lo+(hi-lo)*rows[y][x]/65535);v=round((val-z-lo)/(hi-lo)*65535)
   if not 0<=v<=65535:raise ValueError('Shared edge outside height range in '+t['id'])
   changed|=v!=rows[y][x];rows[y][x]=v
  if changed:write_png(p,rows)
