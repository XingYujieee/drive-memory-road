#!/usr/bin/env python3
"""The trip photos each station brings back when the car arrives (round 8).

python3 tools/build_drive_memories.py ../X1NG

Reads the photo archive of the x1ng site (assets/js/photos.js: id, size, subject, title, 中文标题,
place) and copies the small and medium webp of each station's photos into
runtime/drive/memories/{s,m}/, then writes runtime/drive/memories/memories.json:
  {STxx: {place, en, zh, region, lat, lon, anchor: [x, y, z] (Blender world, the centre of the
          station's PHOTO_ boards), photos: [{id, s, m, w, h, title, zh}]}}
Stations and places follow the island stops of the x1ng drive mode:
  ST01 On the Road (twelve of the archive's photos without a place: the road and the open country, no
       city views; round 15)   ST02 Qinghai–Gansu   ST03 Yunnan   ST04 Beijing   ST05 Nanjing
  ST06 Egypt (Giza, Cairo, Luxor)   ST07 Shanghai
"""
import json, shutil, sys
from pathlib import Path

D = Path(__file__).resolve().parents[1]
X = Path(sys.argv[1]).resolve()
src = (X / 'assets/js/photos.js').read_text()
i = src.index('RAW_PHOTOS = ') + len('RAW_PHOTOS = '); rows = json.loads(src[i:src.index('];', i) + 1])
STATIONS = {
    'ST01': ('', 'On the Road', '在路上', 'Where the trip begins · 牧场出发', '—', '—'),
    'ST02': ('Qinghai–Gansu', 'Qinghai–Gansu', '青甘', 'Crescent Lake · Danxia · desert · 月牙泉', '40.09°N', '94.67°E'),
    'ST03': ('Yunnan', 'Yunnan', '云南', 'Meili across the valley · 隔谷望雪山', '27.83°N', '99.71°E'),
    'ST04': ('Beijing', 'Beijing', '北京', 'Ginkgo axis, the old city · 银杏中轴', '39.92°N', '116.39°E'),
    'ST05': ('Nanjing', 'Nanjing', '南京', 'Plane-tree road, Zijin Mountain · 梧桐老路', '32.06°N', '118.80°E'),
    'ST06': (('Giza', 'Cairo', 'Luxor'), 'Egypt', '埃及', 'Giza across the Nile · 隔河望吉萨', '29.98°N', '31.13°E'),
    'ST07': ('Shanghai', 'Shanghai', '上海', 'The Bund to Lujiazui · 浦江西岸', '31.24°N', '121.50°E'),
}
ST01_PICK = ['057', '061', '046', '089', '018', '031', '012', '016', '072', '121', '037', '048']   # windshield, hay-bale canyon, fields, terraces, storm, open arms, gulls, fireflies, islands
OUT = D / 'runtime/drive/memories'
for sub in ('s', 'm'):
    (OUT / sub).mkdir(parents=True, exist_ok=True)
    for f in (OUT / sub).glob('*.webp'): f.unlink()
man = json.loads((D / 'world_manifest.json').read_text())
out = {}
for st in man['stations']:
    sid = st['id']; place, en, zh, region, lat, lon = STATIONS[sid]
    places = place if isinstance(place, tuple) else (place,)
    sel = [r for r in rows if r[6] in places]
    # round 15: the pasture shows the road and the open country, not city skylines (the archive's place-less photos include
    # Shanghai night views; the first 12 of 'documentary, ecological, cityscape' put them at the barn)
    if sid == 'ST01': sel = [r for k in ST01_PICK for r in sel if r[0].startswith(k + '-')]
    meta = json.loads((D / st['lod_assets'] / 'station.json').read_text())
    boards = [p['pos'] for p in meta['interact'] if p['name'].startswith('PHOTO_')]
    c = [sum(p[k] for p in boards) / len(boards) + st['origin'][k] for k in range(3)]
    photos = []
    for pid, w, h, subject, title, title_zh, pl, style in sel:
        for sub in ('s', 'm'):
            shutil.copy2(X / 'media' / sub / (pid + '.webp'), OUT / sub / (pid + '.webp'))
        photos.append({'id': pid, 's': f's/{pid}.webp', 'm': f'm/{pid}.webp', 'w': w, 'h': h, 'title': title, 'zh': title_zh})
    out[sid] = {'place': places, 'en': en, 'zh': zh, 'region': region, 'lat': lat, 'lon': lon, 'anchor': [round(v, 1) for v in c], 'photos': photos}
    print(sid, en, len(photos), 'photos, anchor', out[sid]['anchor'])
(OUT / 'memories.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))
