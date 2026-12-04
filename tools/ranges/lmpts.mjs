// landmark sample points per station (Blender world): for each landmark node, top-centre and bbox top corners
import fs from 'node:fs'; import path from 'node:path'; import {createRequire} from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const req = createRequire(ROOT + '/tools/package.json');
const {NodeIO} = req('@gltf-transform/core'); const {ALL_EXTENSIONS} = req('@gltf-transform/extensions');
const {MeshoptDecoder} = await import(req.resolve('meshoptimizer')); await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder': MeshoptDecoder});
const D = ROOT, man = JSON.parse(fs.readFileSync(D + '/world_manifest.json'));
const LM = { ST01: /谷仓|木电线杆|废弃老公交/, ST02: /丹霞|雅丹|泉畔木楼|鸣月阁|经幡/, ST03: /白塔|纳西围院|观景台/, ST04: /角楼|城墙|围墙|墙帽/,
  ST05: /中华门|紫峰|旧桥 · 梁板/, ST06: /KHUFU|KHAFRE|MENKAURE|Khafre|塔基积沙|柱廊|土坯房/,
  ST07: /东方明珠|上海中心|环球金融|金茂|陆家嘴|外滩|海关|汇丰|国际会议|灯塔|浦东滨江低层|冠灯|塔檐灯/ };
const mul = (m, v) => [m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+m[12], m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13], m[2]*v[0]+m[6]*v[1]+m[10]*v[2]+m[14]];
const out = {}, plan = {};
for (const s of man.stations) {
  const doc = await io.read(path.join(D, s.lod_assets, 'LOD1.glb')); out[s.id] = []; plan[s.id] = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    let nm = node.getName(); for (let p = node.getParentNode?.(); p; p = p.getParentNode?.()) nm += '|' + p.getName();
    if (!LM[s.id].test(nm)) continue;
    let lo=[1e9,1e9,1e9], hi=[-1e9,-1e9,-1e9];
    for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION'); const l=a.getMin([]), h=a.getMax([]); for (let k=0;k<3;k++){lo[k]=Math.min(lo[k],l[k]);hi[k]=Math.max(hi[k],h[k]);} }
    const m = node.getWorldMatrix(); const W = [];
    for (const X of [lo[0],hi[0]]) for (const Y of [lo[1],hi[1]]) for (const Z of [lo[2],hi[2]]) { const w = mul(m,[X,Y,Z]); W.push([w[0] + s.origin[0], -w[2] + s.origin[1], w[1]]); }
    const zt = Math.max(...W.map(w => w[2])), zb = Math.min(...W.map(w => w[2])), cx = W.reduce((a, w) => a + w[0], 0) / 8, cy = W.reduce((a, w) => a + w[1], 0) / 8;
    if (zt - zb < 4) continue;
    const xs = W.map(w => w[0]), ys = W.map(w => w[1]);
    const pts = [[cx, cy, zt], [cx, cy, zb + (zt - zb) * 0.6]];
    const big = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) > 30;
    if (big) for (const [x, y] of [[Math.min(...xs), cy], [Math.max(...xs), cy], [cx, Math.min(...ys)], [cx, Math.max(...ys)]]) pts.push([(x + cx) / 2, (y + cy) / 2, zb + (zt - zb) * 0.7]);
    out[s.id].push({name: node.getName(), h: Math.round(zt - zb), pts: pts.map(p => p.map(v => +v.toFixed(1)))});
    plan[s.id].push([cx, cy]);
  }
  console.log(s.id, out[s.id].length, 'landmarks, max top', Math.max(...out[s.id].map(o => o.pts[0][2])).toFixed(0));
}
fs.writeFileSync(process.argv[2], JSON.stringify(out)); fs.writeFileSync(process.argv[2].replace('.json', '_plan.json'), JSON.stringify(plan));
