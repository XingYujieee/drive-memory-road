"""Export a station's render-only geometry-node scatters (grass carpet, reed belts) for the browser.

blender -b --factory-startup --disable-autoexec stations/ST01_.../ST01.blend -P tools/export_drive_scatter.py -- ST01

The station GLBs carry only the 'distribution' scatters; carpets such as ST01's short grass
(~138k clumps, ~6 M triangles) and the reed belts of ST02/ST06 exist only at render time. They
are written as instances of their real prototype clumps:
  export/STxx/scatter/protos.glb      one object per prototype ('proto · <mesh>'), packed like the
                                      station LODs (KTX2 textures, meshopt)
  export/STxx/scatter/<k>.bin         12 bytes per instance: uint16 x, y, z (quantised over the
                                      bounds in scatter.json), uint16 yaw (0..2pi), uint8 scale
                                      (lo..hi), int8 tilt about x and y (radians * 300), uint8 0
  export/STxx/scatter/scatter.json    prototypes, bounds, and 16 m cells [ix, iy, first, count];
                                      inside a cell instances are shuffled, so drawing the first n
                                      of a cell gives an even subset (the page thins grass with
                                      distance by drawing fewer per cell)
Station-local Blender metres (x east, y north, z up), like station.json.
"""
import json, math, os, random, subprocess, sys, tempfile
from pathlib import Path
from collections import defaultdict
import bpy
import numpy as np

key = sys.argv[sys.argv.index('--') + 1]
D = Path(__file__).resolve().parents[1]
OUT = D / 'export' / key / 'scatter'
CELL = 16.0
dg = bpy.context.evaluated_depsgraph_get()
groups = defaultdict(list); protos = {}
for inst in dg.object_instances:
    if not (inst.is_instance and inst.parent): continue
    par = inst.parent.original; o = inst.object.original
    if par.get('distribution') or o.type != 'MESH' or not o.data.polygons: continue
    if not any(m.type == 'NODES' for m in par.modifiers): continue
    m = inst.matrix_world
    loc, rot, sc = m.decompose(); e = rot.to_euler('ZXY')
    groups[o.data.name].append((loc.x, loc.y, loc.z, e.z, sc[0], e.x, e.y))
    protos[o.data.name] = o
if not groups:
    print('SCATTER', key, 'none'); sys.exit(0)
OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob('*'): f.unlink()
rng = random.Random(7)
meta = {'station': key, 'cell_m': CELL, 'bytes_per_instance': 12, 'prototypes': []}
for i, (name, rows) in enumerate(sorted(groups.items())):
    a = np.array(rows, np.float64)
    lo, hi = a[:, :3].min(0), a[:, :3].max(0); span = np.maximum(hi - lo, 1e-3)
    slo, shi = float(a[:, 4].min()), float(a[:, 4].max()) + 1e-6
    cells = defaultdict(list)
    for r in range(len(a)):
        cells[(int(math.floor(a[r, 0] / CELL)), int(math.floor(a[r, 1] / CELL)))].append(r)
    order, table = [], []
    for (cx, cy), idx in sorted(cells.items()):
        rng.shuffle(idx); table.append([cx, cy, len(order), len(idx)]); order += idx
    a = a[order]
    q = np.zeros((len(a), 6), np.uint16)
    q[:, :3] = np.round((a[:, :3] - lo) / span * 65535)
    q[:, 3] = np.round((a[:, 3] % (2 * math.pi)) / (2 * math.pi) * 65535) % 65536
    buf = np.zeros(len(a) * 12, np.uint8)
    v = buf.view(np.uint16).reshape(-1, 6)
    v[:, :4] = q[:, :4]
    b8 = buf.reshape(-1, 12)
    b8[:, 8] = np.round((a[:, 4] - slo) / (shi - slo) * 255)
    b8[:, 9] = np.clip(np.round(a[:, 5] * 300), -127, 127).astype(np.int8).view(np.uint8)
    b8[:, 10] = np.clip(np.round(a[:, 6] * 300), -127, 127).astype(np.int8).view(np.uint8)
    fn = f'p{i}.bin'; (OUT / fn).write_bytes(buf.tobytes())
    tilt = float(np.degrees(np.abs(a[:, 5:7]).max()))
    meta['prototypes'].append({'mesh': name, 'object': 'proto · ' + name, 'file': fn, 'count': len(a),
                               'bounds': [lo.tolist(), hi.tolist()], 'scale': [slo, shi], 'cells': table,
                               'tris': sum(len(p.vertices) - 2 for p in protos[name].data.polygons),
                               'parent': None})
    print('SCATTER', key, name, len(a), 'instances,', len(table), 'cells, max tilt %.1f deg' % tilt)

# prototypes: one object each at the origin, exported and packed like the station LODs
sc = bpy.data.scenes.new('scatter export'); bpy.context.window.scene = sc if bpy.context.window else sc
objs = []
for name, o in protos.items():
    ob = bpy.data.objects.new('proto · ' + name, o.data); sc.collection.objects.link(ob); objs.append(ob)
with tempfile.TemporaryDirectory(dir=OUT, prefix='.') as tmp:
    raw = Path(tmp) / 'near.raw.glb'
    with bpy.context.temp_override(scene=sc):
        for ob in sc.objects: ob.select_set(True)
        bpy.ops.export_scene.gltf(filepath=str(raw), export_format='GLB', use_selection=True, export_apply=True,
                                  export_normals=True, export_texcoords=True, export_animations=False,
                                  export_extras=True, export_vertex_color='NONE')
    subprocess.run(['node', str(D / 'tools/pack_scatter.mjs'), str(raw), str(OUT / 'protos.glb')], check=True)
(OUT / 'scatter.json').write_text(json.dumps(meta, ensure_ascii=False))
# index for the page: which stations have carpets (so it does not probe the others)
idx = sorted(p.parent.parent.name for p in (D / 'export').glob('ST*/scatter/scatter.json'))
(D / 'runtime/drive/scatter_index.json').write_text(json.dumps(idx))
print('SCATTER', key, 'written', sum(p['count'] for p in meta['prototypes']), 'instances,',
      (OUT / 'protos.glb').stat().st_size // 1024, 'KiB prototypes')
