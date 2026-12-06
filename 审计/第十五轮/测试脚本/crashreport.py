# python3 crashreport.py before.json after.json : markdown tables of the crash test
import json, sys, collections
B, A = (json.load(open(f)) for f in sys.argv[1:3])
TYPES = ['carIn', 'camIn', 'camNear', 'camBlocked', 'camUnder', 'phantomStop', 'climbed']
def counts(d):
    out = {}
    for sid, v in d.items():
        c = collections.Counter(); n = 0; bad = 0
        for r in v['res']:
            if r.get('skip'): continue
            n += 1; ts = {i['type'].replace('(rev)', '') for i in r.get('inc', [])}
            for t in ts: c[t] += 1
            if ts: bad += 1
        out[sid] = (n, bad, c)
    return out
cb, ca = counts(B), counts(A)
print('| 站 | 撞击次数 | 有问题的撞击（之前 → 之后） | ' + ' | '.join(TYPES) + ' |')
print('|---|---:|---:|' + '---:|' * len(TYPES))
tot = [0, 0, 0, collections.Counter(), collections.Counter()]
for sid in sorted(set(cb) | set(ca)):
    nb, bb, xb = cb.get(sid, (0, 0, collections.Counter())); na, ba, xa = ca.get(sid, (0, 0, collections.Counter()))
    print(f'| {sid} | {na} | {bb} → **{ba}** | ' + ' | '.join(f'{xb[t]} → {xa[t]}' for t in TYPES) + ' |')
    tot[0] += na; tot[1] += bb; tot[2] += ba; tot[3].update(xb); tot[4].update(xa)
print(f'| 合计 | {tot[0]} | {tot[1]} → **{tot[2]}** | ' + ' | '.join(f'{tot[3][t]} → {tot[4][t]}' for t in TYPES) + ' |')
for name, d in (('之前', B), ('之后', A)):
    print(f'\n**{name}的问题**（站 · 序号 · 目标 · 类型 · 位置 · 接触）')
    for sid, v in d.items():
        for i, r in enumerate(v['res']):
            for inc in r.get('inc', []):
                print(f"- {sid} #{i} {r['t']['name'][:28]} · {inc['type']} · {inc.get('at')} · {inc.get('what') or inc.get('contactsNow') or ''}")
