/* Memories: when the car arrives at a station, the trip it stands for comes back (round 8), as the
   island stops of the x1ng drive mode did.
   · arrival: a title card (place, 中文, region, coordinates) and the first prints sliding up from the
     bottom edge, once per visit; it stays while the car is near the station's photo boards
   · Enter / tap on the card (or the ● button on touch) opens the photographs: one at a time with the
     title in both languages, ← → / swipe, Esc / tap outside to drive on
   Data: memories/memories.json (tools/build_drive_memories.py). The trigger radius is the distance
   from the boards to the nearest route plus 60 m (70-200 m), so it fires as the car reaches the
   station from any of its roads. */
const BASE = new URL('./memories/', import.meta.url);
/** an <img> that retries a failed load (slow mobile networks drop requests while the stations stream in) */
function retry(img, tries = 3) {
  img.onerror = () => { if (tries-- <= 0) return; const u = img.src.split('?')[0]; setTimeout(() => { img.src = u + '?r=' + (3 - tries); }, 800 * (3 - tries)); };
  return img;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Memories {
  async init(routes, onPause) {
    this.data = await (await fetch(new URL('memories.json', BASE))).json();
    this.onPause = onPause; this.current = null; this.shown = new Set(); this.viewing = null; this.i = 0;
    for (const [id, s] of Object.entries(this.data)) {
      let d = Infinity; for (const r of routes) for (const p of r.points) d = Math.min(d, Math.hypot(p[0] - s.anchor[0], p[1] - s.anchor[1]));
      s.radius = Math.min(200, Math.max(70, d + 60)); s.id = id;
    }
    const root = document.createElement('div'); root.className = 'mem'; root.innerHTML = `
      <div class="mem-card" role="button" tabindex="0" aria-live="polite"><p class="mem-meta"></p><h2></h2><p class="mem-region"></p>
        <div class="mem-prints"></div><span class="mem-open">View photos · Enter</span></div>
      <div class="mem-view" hidden><figure><img alt=""><figcaption></figcaption></figure>
        <button class="mem-btn mem-prev" aria-label="Previous">←</button><button class="mem-btn mem-next" aria-label="Next">→</button>
        <button class="mem-btn mem-close" aria-label="Back to driving">Esc · 回到车上</button></div>`;
    document.body.append(root);
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    Object.assign(this, { root, card: root.querySelector('.mem-card'), view: root.querySelector('.mem-view') });
    this.card.addEventListener('click', () => this.open());
    root.querySelector('.mem-prev').onclick = () => this.step(-1); root.querySelector('.mem-next').onclick = () => this.step(1);
    root.querySelector('.mem-close').onclick = () => this.close();
    this.view.addEventListener('click', (e) => { if (e.target === this.view) this.close(); });
    let sx = null;
    this.view.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) sx = e.clientX; });
    this.view.addEventListener('pointerup', (e) => { if (sx !== null && Math.abs(e.clientX - sx) > 50) this.step(e.clientX < sx ? 1 : -1); sx = null; });
    addEventListener('keydown', (e) => {
      if (this.viewing) { if (e.code === 'ArrowRight') this.step(1); else if (e.code === 'ArrowLeft') this.step(-1); else if (['Escape', 'Enter', 'Backspace'].includes(e.code)) this.close(); else return; e.preventDefault(); e.stopPropagation(); return; }
      if ((e.code === 'Enter' || e.code === 'KeyE') && this.current) { this.open(); e.preventDefault(); }
    }, true);
    return this;
  }
  /** car: Blender world [x, y]; called every frame */
  update(x, y) {
    let near = null;
    for (const s of Object.values(this.data)) if (Math.hypot(x - s.anchor[0], y - s.anchor[1]) < s.radius) near = s;
    if (near === this.current) return;
    this.current = near;
    if (near) this.arrive(near); else this.card.classList.remove('is-on', 'is-new');
  }
  /** show a station's card now (the intro's last shot) */
  present(id) { const s = this.data[id]; if (!s || this.current === s) return; this.current = s; this.arrive(s); }
  arrive(s) {
    const p = s.photos;
    this.card.querySelector('.mem-meta').textContent = `${s.id.slice(2)} · ${s.lat !== '—' ? `${s.lat} ${s.lon}` : 'on the road'} · ${p.length} frames`;
    this.card.querySelector('h2').innerHTML = `${esc(s.en)} <span>${esc(s.zh)}</span>`;
    this.card.querySelector('.mem-region').textContent = s.region;
    this.card.querySelector('.mem-prints').innerHTML = p.slice(0, 4).map((ph, k) =>
      `<img src="${new URL(ph.s, BASE).href}" alt="" style="--k:${k};--r:${((k * 37) % 9) - 4}deg">`).join('');
    const first = !this.shown.has(s.id); this.shown.add(s.id);
    this.card.querySelectorAll('.mem-prints img').forEach((i) => retry(i));
    this.card.classList.add('is-on'); this.card.classList.toggle('is-new', first);
  }
  open(id) {
    const s = id ? this.data[id] : this.current; if (!s) return;
    this.viewing = s; this.i = 0; this.view.hidden = false; this.onPause?.(true); this.show();
  }
  step(d) { const n = this.viewing.photos.length; this.i = (this.i + d + n) % n; this.show(); }
  show() {
    const s = this.viewing, ph = s.photos[this.i], img = this.view.querySelector('img');
    img.classList.remove('is-in'); retry(img); img.onload = () => img.classList.add('is-in'); img.src = new URL(ph.m, BASE).href;
    this.view.querySelector('figcaption').innerHTML = `<span>${String(this.i + 1).padStart(2, '0')} / ${String(s.photos.length).padStart(2, '0')} · ${esc(s.en)} ${esc(s.zh)}</span><strong>${esc(ph.title)}</strong><em>${esc(ph.zh)}</em>`;
  }
  close() { this.viewing = null; this.view.hidden = true; this.onPause?.(false); }
}

const CSS = `
.mem{position:fixed;inset:0;pointer-events:none;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;color:#fff;z-index:5}
.mem-card{position:absolute;left:50%;top:9vh;transform:translate(-50%,-12px);opacity:0;transition:opacity .7s,transform .7s;text-align:center;pointer-events:none;cursor:pointer;
  text-shadow:0 1px 12px #0008;width:min(92vw,640px)}
.mem-card.is-on{opacity:1;transform:translate(-50%,0);pointer-events:auto}
.mem-meta{margin:0;font:12px/1.4 ui-monospace,Menlo,monospace;letter-spacing:.08em;opacity:.85}
.mem-card h2{margin:.15em 0 .1em;font:600 clamp(28px,5vw,52px)/1.05 Georgia,"Songti SC",serif;letter-spacing:.01em}
.mem-card h2 span{font-weight:400;opacity:.85}
.mem-region{margin:0 0 .9em;font-size:14px;opacity:.9}
.mem-prints{display:flex;justify-content:center;gap:10px;height:clamp(70px,13vh,120px)}
.mem-prints img{height:100%;border:5px solid #f4f1ea;border-bottom-width:14px;box-shadow:0 6px 18px #0007;transform:rotate(var(--r));opacity:0;translate:0 30px;transition:opacity .6s,translate .6s;transition-delay:calc(.35s + var(--k)*.15s)}
.mem-card.is-on .mem-prints img{opacity:1;translate:0 0}
.mem-open{display:inline-block;margin-top:12px;padding:6px 14px;border-radius:99px;background:#fffd;color:#111;font-size:13px;text-shadow:none}
.mem-view{position:absolute;inset:0;background:#0a0a0cee;pointer-events:auto;display:grid;place-items:center}
.mem-view[hidden]{display:none}
.mem-view figure{margin:0;display:grid;gap:12px;justify-items:center;max-width:92vw}
.mem-view img{max-width:92vw;max-height:78vh;opacity:0;transition:opacity .4s}.mem-view img.is-in{opacity:1}
.mem-view figcaption{display:grid;gap:2px;text-align:center;font-size:14px}.mem-view figcaption span{font:12px ui-monospace,Menlo,monospace;opacity:.7}
.mem-view figcaption em{font-style:normal;opacity:.8}
.mem-btn{position:absolute;background:#ffffff1a;color:#fff;border:0;border-radius:99px;padding:10px 16px;font-size:15px;cursor:pointer}
.mem-prev{left:2vw;top:50%}.mem-next{right:2vw;top:50%}.mem-close{right:2vw;top:2vh;font-size:13px}
@media (pointer:coarse){.mem-card{top:6vh}}`;
