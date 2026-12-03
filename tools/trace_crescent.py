"""Measure 月牙泉 on Sentinel-2 cloudless 2016 imagery (EOX, CC BY 4.0).

blender -b --factory-startup -P tools/trace_crescent.py -- <z16 mosaic.png> <out.json>

The mosaic is the 3x3 block of zoom-16 web-mercator tiles centred on 40.0886 N 94.6717 E
(1.827 m/px). Water/reed pixels darker than 0.62 x the median sand luminance inside the
lake crop are thresholded; the largest blob is the lake. Its principal axis gives length
and bearing; widths are measured across the axis in eight bins, and the sagitta is the
offset of the bin centres from the chord. At 10 m Sentinel resolution the horns are
blunted and reeds merge with water, so the numbers check the shape used in
tools/build_st02_crescent.py (published 218 m x 54 m, fuller western half, curved band);
they do not replace it.
"""
import json, math, sys
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
src, out = args[0], args[1]
import bpy
im = bpy.data.images.load(src)
w, h = im.size
px = np.array(im.pixels[:], np.float32).reshape(h, w, 4)[::-1]      # row 0 = top (north)
M_PX = 1.8274410087217043
crop = px[400:580, 170:380, :3]
luma = crop @ np.array([0.299, 0.587, 0.114])
mask = luma < np.median(luma) * 0.62
ys, xs = np.nonzero(mask)
seen = np.zeros_like(mask); best = []
for sy, sx in zip(ys, xs):
    if seen[sy, sx]: continue
    stack = [(sy, sx)]; blob = []; seen[sy, sx] = True
    while stack:
        y, x = stack.pop(); blob.append((y, x))
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny_, nx_ = y + dy, x + dx
            if 0 <= ny_ < mask.shape[0] and 0 <= nx_ < mask.shape[1] and mask[ny_, nx_] and not seen[ny_, nx_]:
                seen[ny_, nx_] = True; stack.append((ny_, nx_))
    if len(blob) > len(best): best = blob
b = np.array(best, float)
X = b[:, 1] * M_PX; Y = -b[:, 0] * M_PX                              # metres, y north
P = np.c_[X - X.mean(), Y - Y.mean()]
evals, evecs = np.linalg.eigh(np.cov(P.T))
ax = evecs[:, 1]; nrm = evecs[:, 0]
u = P @ ax; v = P @ nrm
bins = np.linspace(u.min(), u.max(), 9)
rows = []
for a, b in zip(bins, bins[1:]):
    sel = (u >= a) & (u < b)
    if sel.sum() < 3: continue
    rows.append(dict(u=float((a + b) / 2), width=float(v[sel].max() - v[sel].min() + M_PX), centre=float(v[sel].mean())))
c = np.array([r['centre'] for r in rows]); sag = float(c[len(c) // 2] - (c[0] + c[-1]) / 2)
res = dict(source='Sentinel-2 cloudless 2016 (EOX, CC BY 4.0), z16 tiles around 40.0886N 94.6717E', m_per_px=M_PX,
           pixels=len(best), area_m2=len(best) * M_PX ** 2, length_m=float(u.max() - u.min() + M_PX),
           bearing_deg=float(math.degrees(math.atan2(ax[1], ax[0]))), sagitta_m=sag, bins=rows)
json.dump(res, open(out, 'w'), indent=1)
print('TRACE length %.0f m, max width %.0f m, area %.0f m2, sagitta %.1f m, widths W->E %s' % (
    res['length_m'], max(r['width'] for r in rows), res['area_m2'], sag, [round(r['width']) for r in rows]))
