"""Shared helpers for building glTF-friendly PBR materials inside Blender.

Texture sets live outside the repo (DRIVE_TEXTURES, default ../.work/tex next to the
Drive root) as Poly Haven style folders: diff.jpg, nor.jpg (OpenGL), rough.jpg, ao.jpg.
Every material gets three packed images, all <= 2048 px per scale_reference.md:
  color (sRGB), normal (non-color), ORM (R=AO, G=roughness, B=metallic).
The node layout matches the approved BJ04 materials so pack_station.mjs and the
Blender glTF exporter read them the same way.
"""
import os
from pathlib import Path
import bpy
import numpy as np

D = Path(__file__).resolve().parents[1]
TEX = Path(os.environ.get('DRIVE_TEXTURES', D.parent / '.work' / 'tex'))


def _load(path, size, non_color=False):
    im = bpy.data.images.load(str(path), check_existing=False)
    if non_color:
        im.colorspace_settings.name = 'Non-Color'
    if size and max(im.size) > size:
        im.scale(size, size)
    return im


def _pixels(im):
    return np.array(im.pixels[:], np.float32).reshape(im.size[1], im.size[0], 4)


def _new_packed(name, px, non_color, old=None):
    h, w = px.shape[:2]
    if old is not None:
        bpy.data.images.remove(old)
    im = bpy.data.images.new(name, w, h, alpha=px.shape[2] == 4 and bool((px[..., 3] < 1).any()), float_buffer=False)
    im.pixels.foreach_set(px.astype(np.float32).ravel())
    # A generated image is rebuilt blank on reload; round-trip through a PNG file
    # so the packed data is a real file image.
    import tempfile
    tmp = Path(tempfile.mkdtemp()) / (''.join(c if c.isalnum() else '_' for c in name) + '.png')
    im.filepath_raw = str(tmp); im.file_format = 'PNG'; im.save()
    bpy.data.images.remove(im)
    im = bpy.data.images.load(str(tmp)); im.name = name
    im.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    im.pack()
    im.filepath = '//textures/' + tmp.name
    tmp.unlink(); tmp.parent.rmdir()
    return im


def texture_set(tex_id, prefix, size=1024, data_size=512, tint=None, tint_mix=0.0, gamma=1.0, rough_scale=1.0):
    """Return (color, normal, orm) packed images named '<prefix> <tex_id> ...'.

    tint: optional linear RGB tuple multiplied into the color map by tint_mix
    gamma: >1 darkens, <1 lightens the color map (applied in linear space)
    """
    src = TEX / tex_id
    names = [f'{prefix} {tex_id} color', f'{prefix} {tex_id} normal', f'{prefix} {tex_id} orm']
    for n in names:
        if n in bpy.data.images:
            bpy.data.images.remove(bpy.data.images[n])
    col = _load(src / 'diff.jpg', size)
    px = _pixels(col)
    if gamma != 1.0:
        px[..., :3] = np.clip(px[..., :3], 0, 1) ** gamma
    if tint is not None and tint_mix:
        lum = px[..., :3].mean(axis=2, keepdims=True)
        px[..., :3] = px[..., :3] * (1 - tint_mix) + lum * np.array(tint, np.float32) * tint_mix
    color = _new_packed(names[0], px, False, col)
    nor = _load(src / 'nor.jpg', data_size, True)
    npx = _pixels(nor)
    normal = _new_packed(names[1], npx, True, nor)
    rough = _load(src / 'rough.jpg', data_size, True)
    rpx = _pixels(rough)[..., 0]
    if (src / 'ao.jpg').exists():
        ao = _load(src / 'ao.jpg', data_size, True)
        apx = _pixels(ao)[..., 0]; bpy.data.images.remove(ao)
    else:
        apx = np.ones_like(rpx)
    bpy.data.images.remove(rough)
    orm = np.stack([apx, np.clip(rpx * rough_scale, 0.03, 1), np.zeros_like(rpx), np.ones_like(rpx)], axis=2)
    return color, normal, _new_packed(names[2], orm, True)


def gltf_output_group():
    g = bpy.data.node_groups.get('glTF Material Output')
    if g:
        return g
    g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    g.interface.new_socket('Thickness', in_out='INPUT', socket_type='NodeSocketFloat')
    g.nodes.new('NodeGroupInput')
    return g


def pbr_material(name, images, tile_m=1.0, uv='', normal_strength=1.0, alpha=False, emission=None,
                 base_mult=None, double_sided=False):
    """Create or rebuild a material. tile_m = real-world metres covered by one texture tile,
    assuming the mesh UVs are in metres (the project's 'Meter' UV convention)."""
    color, normal, orm = images
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); out.location = (900, 0)
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled'); bsdf.location = (550, 0)
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.location = (-900, 0); uvn.uv_map = uv
    vec = uvn.outputs['UV']
    if tile_m != 1.0:
        mp = nt.nodes.new('ShaderNodeMapping'); mp.location = (-700, 0)
        mp.inputs['Scale'].default_value = (1 / tile_m, 1 / tile_m, 1)
        nt.links.new(vec, mp.inputs['Vector']); vec = mp.outputs['Vector']

    def tex(img, y, non_color):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; t.location = (-400, y)
        t.interpolation = 'Linear'
        nt.links.new(vec, t.inputs['Vector'])
        return t
    tc = tex(color, 300, False)
    if base_mult:
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
        mix.location = (150, 300); mix.inputs['Factor'].default_value = 1.0
        nt.links.new(tc.outputs['Color'], mix.inputs['A']); mix.inputs['B'].default_value = (*base_mult, 1)
        nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    else:
        nt.links.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
    if alpha:
        nt.links.new(tc.outputs['Alpha'], bsdf.inputs['Alpha'])
        m.blend_method = 'CLIP' if hasattr(m, 'blend_method') else None
    tn = tex(normal, 0, True)
    nm = nt.nodes.new('ShaderNodeNormalMap'); nm.location = (150, 0); nm.inputs['Strength'].default_value = normal_strength
    if uv:
        nm.uv_map = uv
    nt.links.new(tn.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    to = tex(orm, -300, True)
    sep = nt.nodes.new('ShaderNodeSeparateColor'); sep.location = (150, -300)
    nt.links.new(to.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    grp = nt.nodes.new('ShaderNodeGroup'); grp.node_tree = gltf_output_group(); grp.location = (550, -450)
    nt.links.new(sep.outputs['Red'], grp.inputs['Occlusion'])
    if emission:
        bsdf.inputs['Emission Color'].default_value = (*emission[0], 1)
        bsdf.inputs['Emission Strength'].default_value = emission[1]
    m.use_backface_culling = not double_sided
    return m


def flat_material(name, rgb, rough=0.6, metal=0.0, emission=None, alpha=1.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    bsdf.inputs['Base Color'].default_value = (*rgb, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if alpha < 1:
        bsdf.inputs['Alpha'].default_value = alpha
    if emission:
        bsdf.inputs['Emission Color'].default_value = (*emission[0], 1)
        bsdf.inputs['Emission Strength'].default_value = emission[1]
    m.diffuse_color = (*rgb, 1)
    return m
