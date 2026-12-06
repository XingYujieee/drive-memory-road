"""python3 tools/regrade_st03_start.py — ST03_ST04 起头 20 个点的高程改成接上 ST03 自己画的路。

ST03 站内的路（03—04 云杉秋林）往东下坡进一个洼地，在测量线的第一个点处只有 77.92 m，而测量线从 87.48 m
起头、平着悬在洼地上方，到第 20 个点（84.5 m）才落到地面上。站外的路面从站核心的半径处画起，
它的起头就悬在半空，车从站里的路开过来，正好从它底下钻过去，或顶在它的端面上。
这里把第 0–19 个点的高程换成一条三次 Hermite 曲线：起点 77.92 m、坡度和站内路的末端一样（-0.26），
终点接回第 20 个点，坡度和测量线一致。平面位置不动；端口（world_manifest 的 source_port）也不动。
改两处：world_manifest.json 的 survey_points 与 export/routes.json 的 points。可以重复运行。"""
import json, math
from pathlib import Path
D = Path(__file__).resolve().parents[1]
ROUTE, N = 'ST03_ST04', 20
Z0, G0 = 77.92, -0.26          # 站内路末端的高度与坡度（米/米），在页面里量的：physics.groundAt

def regrade(P):
    s = [0.0]
    for a, b in zip(P, P[1:]): s.append(s[-1] + math.dist(a[:2], b[:2]))
    L = s[N]; z1 = P[N][2]; g1 = (P[N + 1][2] - P[N][2]) / (s[N + 1] - s[N])
    out = [list(p) for p in P]
    for i in range(N):
        t = s[i] / L; h00, h10, h01, h11 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t, -2*t**3 + 3*t**2, t**3 - t**2
        out[i][2] = round(h00 * Z0 + h10 * G0 * L + h01 * z1 + h11 * g1 * L, 3)
    return out

mp = D / 'world_manifest.json'; M = json.loads(mp.read_text())
r = next(x for x in M['routes'] if x['id'] == ROUTE); r['survey_points'] = regrade(r['survey_points'])
mp.write_text(json.dumps(M, indent=2, ensure_ascii=False) + '\n')
rp = D / 'export/routes.json'; R = json.loads(rp.read_text())
q = next(x for x in R if x['id'] == ROUTE); q['points'] = regrade(q['points'])
rp.write_text(json.dumps(R, separators=(',', ':')))
print(ROUTE, [p[2] for p in q['points'][:N + 2]])
