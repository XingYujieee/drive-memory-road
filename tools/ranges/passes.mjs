// Round 11 · where each road crosses its pass. The reveal at a gorge mouth works only where the road, 20-40 m past
// the crest, faces the next station's landmark (slightly off-centre). TARGET: the arc length (m, from the route's
// first point) of the crest on each route, chosen from the landmark bearing along the road (.work tools best.mjs).
// The room boundary is moved there with a local weight on one of the two rooms (rooms.mjs SHIFT), solved here
// by bisection; writes passes.json (read by rooms.mjs, so design / bake_rooms / crossings all follow).
//   node tools/ranges/passes.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
process.env.NOSHIFT = '1';
const { ST, room, warp, setShift } = await import('./rooms.mjs');
const routes = JSON.parse(fs.readFileSync(ROOT + '/export/routes.json'));
// landmark the reveal frames (forward direction, A → B) and the crest position
export const TARGET = {
  ST01_ST02: { s: 405, sees: '丹霞 hogbacks and yardangs' },
  ST01_ST03: { s: 300, sees: 'the snow massif across the valley (round 12: was the stupa at s 478, out of frame of the peaks)', at: [86, 382], r: 300 },
  ST01_ST04: { s: 688, sees: 'the ginkgo avenue and the vermilion wall' },
  ST01_ST05: { s: 572, sees: 'Zifeng tower' },
  ST01_ST06: { s: 352, sees: 'the pyramids' },
  ST01_ST07: { s: 255, sees: 'the Bund and the Lujiazui skyline' },
  ST02_ST03: { s: 1128, sees: 'the white stupa in the meadow valley' },
  ST02_ST06: { s: 222, sees: 'the pyramids' },
  ST03_ST04: { s: 92, sees: 'the ginkgo avenue and the vermilion wall' },
  ST04_ST05: { s: 150, sees: 'Zifeng tower' },
  ST05_ST07: { s: 100, sees: 'the Lujiazui skyline across the river' },
};
const len = (r) => r.points.reduce((a, p, i) => i ? a + Math.hypot(p[0] - r.points[i - 1][0], p[1] - r.points[i - 1][1]) : 0, 0);
function at(r, s) { let acc = 0; const P = r.points; for (let i = 0; i < P.length - 1; i++) { const L = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]); if (acc + L >= s) { const t = (s - acc) / L; return [P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t]; } acc += L; } return r.points.at(-1); }
/** the rooms along a route and where it changes room */
export function crossing(r) {
  let s = 0, last = -1; const seq = [], xs = [];
  for (let i = 0; i < r.points.length; i++) { const p = r.points[i]; if (i) s += Math.hypot(p[0] - r.points[i - 1][0], p[1] - r.points[i - 1][1]);
    const [wx, wy] = warp(p[0], p[1]), q = room(wx, wy, p[0], p[1]).i; if (q !== last) { seq.push(ST[q].id); if (last >= 0) xs.push(s); last = q; } }
  return { seq, s: xs[0] ?? -1, ok: seq.length === 2 && seq.every((id) => r.id.includes(id)) };
}
if (process.argv[1]?.endsWith('/passes.mjs')) {
  const shift = []; setShift(shift);
  for (let pass = 0; pass < 3; pass++) for (const r of routes) {
    const T = TARGET[r.id]; if (!T) continue;
    const c = crossing(r); if (Math.abs(c.s - T.s) < 6 && c.ok) continue;
    // round 12: a target may set the weight's centre and radius (`at`, `r`): a 200 m bubble at the crest itself can
    // split the road into three rooms when the crest moves far (ST01 → ST03 by 180 m)
    const [A, B] = r.id.split('_'), id = T.s < c.s ? B : A, [x, y] = T.at ?? at(r, T.s);
    let e = shift.find((q) => q.route === r.id); if (!e) shift.push(e = { route: r.id, id, x: Math.round(x), y: Math.round(y), w: 0, r: T.r ?? 200 });
    e.x = Math.round(x); e.y = Math.round(y); e.r = T.r ?? 200;
    if (e.id !== id) { e.w = -e.w; e.id = id; }
    // bisection on the weight: more weight moves the boundary further away from the growing room's station
    let lo = 0, hi = 700, w0 = e.w;
    for (let k = 0; k < 24; k++) { e.w = (lo + hi) / 2; const q = crossing(r); const far = id === B ? q.s > T.s : q.s < T.s; if (far || !q.ok) lo = e.w; else hi = e.w; }
    e.w = Math.round(e.w + (pass ? w0 : 0) * 0);
  }
  let bad = 0;
  for (const r of routes) { const c = crossing(r); if (!c.ok) bad++; console.log(r.id.padEnd(10), c.seq.map((s) => s.slice(2)).join(' → '), 'crest at', Math.round(c.s), 'target', TARGET[r.id].s, c.ok ? '' : '✗', '/', Math.round(len(r))); }
  fs.writeFileSync(ROOT + '/tools/ranges/passes.json', JSON.stringify({ note: 'round 11: local room weights placing each pass where its reveal works (tools/ranges/passes.mjs)', target: TARGET, shift }, null, 1));
  console.log(shift.map((e) => `${e.route} ${e.id} w${e.w}`).join('\n'), bad ? '\nBAD ROUTES ' + bad : '');
}
