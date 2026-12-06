"""python3 tools/regrade_st03_roads.py — 进出 ST03 的两条路，在站核心边上的高程改成接上地面和站内的路。

两处都是测量线平着悬在洼地上，站外路面的头悬空，车从它底下钻过去、或者从站里开出来时迎面一堵爬不上去的坡：
- ST03_ST04 起头：站内的路（03—04 云杉秋林）往东下坡进洼地，末端 77.92 m；测量线从 87.48 m 起头，
  到第 20 个点（84.5 m）才落地。第 0–19 个点换成三次 Hermite：起点 77.92 m、坡度同站内路末端（-0.26），
  终点接回第 20 个点、坡度同测量线。
- ST01_ST03 结尾：测量线沿山脊到 88 m，最后 25 m 仍是 88 m，而地面先陡降 20 m（局部 41°）再进一个洼地，
  站内的路从端口（68.48 m）往站里爬。第 262 个点以后换成 Hermite：从第 262 个点（84.6 m，坡度同测量线）
  平顺下到端口 68.48 m（平均 9.5°）。路基（land.js：ST03 的路核心由 180 m 改 150 m）把山脊切开、洼地填起。
平面位置不动；端口（world_manifest 的 source_port / target_port）的平面位置也不动。端口高程是在页面里量的
（physics.groundAt）。改两处：world_manifest.json 的 survey_points 与 export/routes.json 的 points。可以重复运行。"""
import json, math
from pathlib import Path
D = Path(__file__).resolve().parents[1]

def hermite(t, z0, m0, z1, m1):
    return (2*t**3 - 3*t**2 + 1) * z0 + (t**3 - 2*t**2 + t) * m0 + (-2*t**3 + 3*t**2) * z1 + (t**3 - t**2) * m1

def along(P):
    s = [0.0]
    for a, b in zip(P, P[1:]): s.append(s[-1] + math.dist(a[:2], b[:2]))
    return s

def st03_st04(P):                                    # the first 20 points
    N, Z0, G0 = 20, 77.92, -0.26
    s = along(P); L = s[N]; g1 = (P[N + 1][2] - P[N][2]) / (s[N + 1] - s[N]); out = [list(p) for p in P]
    for i in range(N): out[i][2] = round(hermite(s[i] / L, Z0, G0 * L, P[N][2], g1 * L), 3)
    return out

def st01_st03(P):                                    # from point 262 to the end
    K, Z1, G1 = 262, 68.48, 0.0
    s = along(P); L = s[-1] - s[K]; g0 = (P[K][2] - P[K - 1][2]) / (s[K] - s[K - 1]); out = [list(p) for p in P]
    for i in range(K + 1, len(P)): out[i][2] = round(hermite((s[i] - s[K]) / L, P[K][2], g0 * L, Z1, G1 * L), 3)
    return out

FIX = {'ST03_ST04': st03_st04, 'ST01_ST03': st01_st03}
mp = D / 'world_manifest.json'; M = json.loads(mp.read_text())
rp = D / 'export/routes.json'; R = json.loads(rp.read_text())
for rid, f in FIX.items():
    r = next(x for x in M['routes'] if x['id'] == rid); r['survey_points'] = f(r['survey_points'])
    q = next(x for x in R if x['id'] == rid); q['points'] = f(q['points'])
    print(rid, [p[2] for p in (q['points'][:22] if rid == 'ST03_ST04' else q['points'][258:])])
mp.write_text(json.dumps(M, indent=2, ensure_ascii=False) + '\n')
rp.write_text(json.dumps(R, separators=(',', ':')))
