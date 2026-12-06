await L.init(); const out = [];
for (const r of L.D.driver.routes) for (const rev of A.both ? [false, true] : [false]) {
  const s = await L.sweep(r.id, 0, { secs: 90, rev }); out.push({ id: r.id + (rev ? ' rev' : ''), reached: s.reached, ev: s.ev.map((e) => e.fell ? 'FELL ' + e.p : `${e.t}s ${e.from}->${e.to} @${e.p} [${e.contacts}]`) });
  console.log('@' + JSON.stringify(out.at(-1)));
}
return out;
