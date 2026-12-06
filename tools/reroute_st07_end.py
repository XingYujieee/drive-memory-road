"""python3 tools/reroute_st07_end.py — ST01_ST07 的最后一段改走外滩南楼（外滩滨江石构立面.008）北头。

旧的测量线从楼后斜穿这栋楼，到楼前的中山东一路才结束；楼在第十五轮之前没有碰撞，车直接穿墙，
有了碰撞以后车就顶在后墙上。这里保留到楼后 (-67.7, 154.9)（站内局部坐标，Blender 的 X/Y）为止的点，
之后绕到楼的北山墙外 6 m，再沿中山东一路往南接回原来的端口 (-18.489, 130.146)；端口和另一条路
（ST05_ST07）都不动。改两处：world_manifest.json 的 survey_points 与 export/routes.json 的 points。
可以重复运行：每次都从同一个保留点重新生成。"""
import json, math
from pathlib import Path
D = Path(__file__).resolve().parents[1]
ROUTE, ST = 'ST01_ST07', 'ST07'
KEEP = (-67.7, 154.9)                     # 最后一个保留的点（楼后，离楼 21 m：满油门也转得过来）
WAY = [(-58.0, 159.5), (-47.0, 163.0), (-34.0, 164.5), (-23.0, 163.0), (-16.5, 155.0), (-15.5, 143.0)]
STEP = 3.0

def catmull(pts, step):
    out = []
    P = [pts[0]] + pts + [pts[-1]]
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        n = max(2, round(math.dist(p1[:2], p2[:2]) / step))
        for k in range(n):
            t = k / n; t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(3)))
    out.append(tuple(pts[-1]))
    return out

def reroute(points, ox, oy):
    loc = [(p[0] - ox, p[1] - oy, p[2]) for p in points]
    k = min(range(len(loc)), key=lambda i: math.dist(loc[i][:2], KEEP))
    if math.dist(loc[k][:2], KEEP) > 0.5: raise SystemExit(f'{ROUTE}: no survey point at {KEEP}')
    end = loc[-1]; z0 = loc[k][2]
    ctrl = [loc[k]] + [(x, y, z0 + (end[2] - z0) * (i + 1) / (len(WAY) + 1)) for i, (x, y) in enumerate(WAY)] + [end]
    tail = catmull(ctrl, STEP)[1:]
    return points[:k + 1] + [[round(x + ox, 3), round(y + oy, 3), round(z, 3)] for x, y, z in tail]

mp = D / 'world_manifest.json'; M = json.loads(mp.read_text())
o = next(s for s in M['stations'] if s['id'] == ST)['origin']
r = next(x for x in M['routes'] if x['id'] == ROUTE)
r['survey_points'] = reroute(r['survey_points'], o[0], o[1])
mp.write_text(json.dumps(M, indent=2, ensure_ascii=False) + '\n')
rp = D / 'export/routes.json'; R = json.loads(rp.read_text())
q = next(x for x in R if x['id'] == ROUTE)
q['points'] = reroute(q['points'], o[0], o[1])
rp.write_text(json.dumps(R, separators=(',', ':')))
print(ROUTE, len(r['survey_points']), 'survey points;', len(q['points']), 'runtime points; end', q['points'][-1])
