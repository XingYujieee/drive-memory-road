/* Memories: when the car arrives at a station, the trip it stands for comes back (round 8), as the
   island stops of the x1ng drive mode did.
   · arrival (round 15): a small toast in the top-left corner (place, 中文, one print, the count), fading after ~4 s;
     it used to be a title card over the top third of the screen for as long as the car stayed
   · Enter (or tapping the toast; on touch a small photo button stays in the corner while near) opens the
     photographs: one at a time with the title in both languages, ← → / swipe, Esc / tap outside to drive on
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
      <div class="mem-card" role="button" tabindex="0" aria-live="polite"><div class="mem-prints"></div><div class="mem-txt"><p class="mem-meta"></p><h2></h2><p class="mem-region"></p>
        <span class="mem-open"></span></div></div>
      <button class="mem-pill" aria-label="Photos" hidden>▣</button>
      <div class="mem-view" hidden><figure><img alt=""><figcaption></figcaption></figure>
        <button class="mem-btn mem-prev" aria-label="Previous">←</button><button class="mem-btn mem-next" aria-label="Next">→</button>
        <button class="mem-btn mem-close" aria-label="Back to driving">Esc · 回到车上</button></div>`;
    document.body.append(root);
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    Object.assign(this, { root, card: root.querySelector('.mem-card'), view: root.querySelector('.mem-view'), pill: root.querySelector('.mem-pill') });
    this.touch = matchMedia('(pointer: coarse)').matches; this.fade = null;
    this.card.addEventListener('click', () => this.open()); this.pill.addEventListener('click', () => this.open());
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
    if (near) this.arrive(near); else { this.card.classList.remove('is-on', 'is-new'); this.pill.hidden = true; clearTimeout(this.fade); }
  }
  /** show a station's card now (the intro's last shot) */
  present(id) { const s = this.data[id]; if (!s || this.current === s) return; this.current = s; this.arrive(s); }
  arrive(s) {
    const p = s.photos;
    this.card.querySelector('.mem-meta').textContent = `${s.id.slice(2)} · ${s.lat !== '—' ? `${s.lat} ${s.lon}` : 'on the road'}`;
    this.card.querySelector('h2').innerHTML = `${esc(s.en)} <span>${esc(s.zh)}</span>`;
    this.card.querySelector('.mem-region').textContent = s.region;
    this.card.querySelector('.mem-open').textContent = `${p.length} photos · ${this.touch ? 'tap' : 'Enter'}`;
    this.card.querySelector('.mem-prints').innerHTML = p.slice(0, 1).map((ph) => `<img src="${new URL(ph.s, BASE).href}" alt="">`).join('');
    const first = !this.shown.has(s.id); this.shown.add(s.id);
    this.card.querySelectorAll('.mem-prints img').forEach((i) => retry(i));
    this.card.classList.add('is-on'); this.card.classList.toggle('is-new', first);
    clearTimeout(this.fade); this.fade = setTimeout(() => this.card.classList.remove('is-on'), 4200);   // gone after ~4 s; Enter still opens
    this.pill.hidden = !this.touch;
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
.mem-card{position:absolute;left:16px;top:16px;display:flex;gap:10px;align-items:center;max-width:min(78vw,360px);padding:8px 12px 8px 8px;border-radius:12px;
  background:#0a0c10b3;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);opacity:0;transform:translateY(-8px);transition:opacity .6s,transform .6s;pointer-events:none;cursor:pointer}
.mem-card.is-on{opacity:1;transform:none;pointer-events:auto}
.mem-prints img{display:block;width:52px;height:52px;object-fit:cover;border-radius:6px}
.mem-txt{min-width:0}
.mem-meta{margin:0;font:10px/1.3 ui-monospace,Menlo,monospace;letter-spacing:.06em;opacity:.75}
.mem-card h2{margin:.05em 0;font:600 17px/1.15 Georgia,"Songti SC",serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mem-card h2 span{font-weight:400;opacity:.85}
.mem-region{margin:0;font-size:11px;opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mem-open{display:inline-block;margin-top:3px;font-size:11px;opacity:.9}
.mem-pill{position:absolute;left:16px;top:16px;width:40px;height:40px;border-radius:99px;border:0;background:#0a0c10b3;color:#fff;font-size:16px;pointer-events:auto}
.mem-card.is-on ~ .mem-pill{visibility:hidden}
.mem-pill[hidden]{display:none}
.mem-view{position:absolute;inset:0;background:#0a0a0cee;pointer-events:auto;display:grid;place-items:center}
.mem-view[hidden]{display:none}
.mem-view figure{margin:0;display:grid;gap:12px;justify-items:center;max-width:92vw}
.mem-view img{max-width:92vw;max-height:78vh;opacity:0;transition:opacity .4s}.mem-view img.is-in{opacity:1}
.mem-view figcaption{display:grid;gap:2px;text-align:center;font-size:14px}.mem-view figcaption span{font:12px ui-monospace,Menlo,monospace;opacity:.7}
.mem-view figcaption em{font-style:normal;opacity:.8}
.mem-btn{position:absolute;background:#ffffff1a;color:#fff;border:0;border-radius:99px;padding:10px 16px;font-size:15px;cursor:pointer}
.mem-prev{left:2vw;top:50%}.mem-next{right:2vw;top:50%}.mem-close{right:2vw;top:2vh;font-size:13px}`;
