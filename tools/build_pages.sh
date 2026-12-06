#!/bin/sh
# Static site for the drive page (GitHub Pages, branch gh-pages).
#   tools/build_pages.sh OUTDIR
# Copies only what the browser loads: runtime/ (drive page, vendor libs, env, terrain, memories),
# export/ (station LODs, heights, scatter) and world_manifest.json. Every URL in the page is built from
# import.meta.url, so the site works from any subpath (https://<user>.github.io/drive-memory-road/).
set -e
SRC=$(cd "$(dirname "$0")/.." && pwd)
OUT=$1
[ -n "$OUT" ] || { echo "usage: $0 OUTDIR"; exit 1; }
mkdir -p "$OUT"
rsync -a --delete --exclude '.git' --exclude '.DS_Store' --exclude '.*-*' \
  "$SRC/runtime" "$SRC/export" "$SRC/world_manifest.json" "$OUT/"
touch "$OUT/.nojekyll"
# round 15: the redirect keeps the query and hash (?intro=full, ?weather=afterrain …); the meta refresh is only the
# no-script fallback (it dropped them)
cat > "$OUT/index.html" <<'H'
<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Drive · 一条穿过记忆的路</title>
<script>location.replace('runtime/drive/' + location.search + location.hash);</script>
<noscript><meta http-equiv="refresh" content="0; url=runtime/drive/"></noscript>
<a href="runtime/drive/">Drive · 开车 →</a>
H
du -sh "$OUT"
