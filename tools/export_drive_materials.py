"""Procedural colour that glTF cannot carry, for the browser.

blender -b --factory-startup --disable-autoexec world.blend -P tools/export_drive_materials.py

Some materials colour themselves in the shader instead of from an image: grass clumps and reeds
take a colour from a Color Ramp driven by Object Info > Random (one colour per instance), blend
it from root to tip along the blade (UV y) and add translucency. glTF exports them white.
For every material used in the stations whose Base Color is driven by a Color Ramp, this writes
runtime/drive/materials.json:
  {name: {ramp: [[pos, r, g, b], ...], interp, root: {mix, colour, range}, tip: {...}, translucent}}
read by the page (world.js) to rebuild the same colours: random per instance (or per object),
root/tip by the vertex height within the prototype.
"""
import json
from pathlib import Path
import bpy

D = Path(bpy.path.abspath('//'))
out = {}


def src(sock):
    return sock.links[0].from_node if sock.is_linked else None


def val(sock):
    v = sock.default_value
    return [round(x, 4) for x in v][:3] if hasattr(v, '__len__') else round(v, 4)


for m in bpy.data.materials:
    if not m.use_nodes or m.name in out: continue
    nt = m.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not bsdf or not bsdf.inputs['Base Color'].is_linked: continue
    ramp = next((n for n in nt.nodes if n.type == 'VALTORGB'), None)
    if not ramp or any(n.type == 'TEX_IMAGE' for n in nt.nodes): continue
    feeds = src(ramp.inputs['Fac'])
    entry = {'ramp': [[round(e.position, 4), *[round(c, 4) for c in e.color[:3]]] for e in ramp.color_ramp.elements],
             'interp': ramp.color_ramp.interpolation, 'by': feeds.type if feeds else None,
             'by_output': ramp.inputs['Fac'].links[0].from_socket.name if feeds else None, 'mix': []}
    # the chain from the ramp to Base Color: Mix nodes blending toward constant colours by a factor
    node = src(bsdf.inputs['Base Color'])
    while node is not None and node.type == 'MIX' and len(entry['mix']) < 4:
        a, b = node.inputs['A'], node.inputs['B']
        fac = node.inputs['Factor']
        fsrc = src(fac)
        rng = None
        if fsrc is not None and fsrc.type == 'MAP_RANGE':
            rng = [fsrc.inputs['From Min'].default_value, fsrc.inputs['From Max'].default_value,
                   fsrc.inputs['To Min'].default_value, fsrc.inputs['To Max'].default_value]
            rsrc = src(fsrc.inputs['Value'])
            rng.append(rsrc.type if rsrc else None)
        const = val(a) if not a.is_linked else val(b) if not b.is_linked else None
        entry['mix'].append({'blend': node.blend_type, 'factor': rng if rng else val(fac),
                             'constant': const, 'constant_is': 'A' if not a.is_linked else 'B' if not b.is_linked else None})
        node = src(a) if a.is_linked and src(a).type == 'MIX' else src(b) if b.is_linked and src(b).type == 'MIX' else None
    mixsh = next((n for n in nt.nodes if n.type == 'MIX_SHADER'), None)
    entry['translucent'] = val(mixsh.inputs['Fac']) if mixsh and not mixsh.inputs['Fac'].is_linked else None
    entry['roughness'] = val(bsdf.inputs['Roughness']) if not bsdf.inputs['Roughness'].is_linked else None
    out[m.name] = entry
    print('MAT', m.name, entry['by'], len(entry['ramp']), 'stops', [x['blend'] for x in entry['mix']])
(D / 'runtime/drive/materials.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))
print('MATERIALS', len(out))
