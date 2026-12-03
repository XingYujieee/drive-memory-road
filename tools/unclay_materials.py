"""Route shared PBR materials from the white-model clay shader to their textured Principled BSDF.

blender -b --factory-startup shared/lib_materials.blend -P tools/unclay_materials.py [-- --revert]

Stage 1 kept every PBR material wired to a white 'Drive · clay' shader while the
texture chain sat unused beside it. This script reconnects the Principled BSDF to
the active Material Output (or back to clay with --revert) and saves the library.
"""
import sys, bpy

revert = '--revert' in sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else False
changed = []
for m in bpy.data.materials:
    if m.library or not m.use_nodes:
        continue
    nt = m.node_tree
    clay = nt.nodes.get('Drive · clay')
    pbr = nt.nodes.get('Principled BSDF')
    out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output), None)
    if not (clay and pbr and out):
        continue
    src = clay if revert else pbr
    surf = out.inputs['Surface']
    if surf.is_linked and surf.links[0].from_node == src:
        continue
    for l in list(surf.links):
        nt.links.remove(l)
    nt.links.new(src.outputs['BSDF'], surf)
    changed.append(m.name)
print('UNCLAY changed', len(changed), 'materials', 'to clay' if revert else 'to PBR')
bpy.ops.wm.save_mainfile(compress=True)
