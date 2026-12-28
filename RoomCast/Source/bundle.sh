#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export OUT="$(cd .. && pwd)/.build"
mkdir -p "$OUT/Studio" "$OUT/work" readouts
dest="$OUT/Studio"
mkdir -p "$dest"
./node_modules/.bin/esbuild studio.js clean.js --bundle --minify --target=chrome117 --outdir="$dest"
cp index.html clean.html studio.css mark.svg output.html output.css output.js "$dest/"
cp desk-src/aurora.webp "$dest/"
model="${ROOMCAST_SAKURADA:-$HOME/Documents/local_exports/RoomCast-avatar-options/Sakurada_Fumiriya.vrm}"
if [[ ! -f "$model" ]]; then
  echo "Set ROOMCAST_SAKURADA to the Sakurada_Fumiriya.vrm sample (see README.md)" >&2
  exit 1
fi
echo "d8fb05f33e377df028cb6b9d58c441ce68326c41fa23f6c735d40c65ae3dc710  $model" | shasum -a 256 -c -
node pack-sakurada.mjs "$model" "$dest/sakurada.glb"
cp -R tracker "$dest/"
test -s "$dest/tracker/vision_bundle.js"
test -s "$dest/head.webp"
cp node_modules/three/LICENSE "$dest/THREE-LICENSE.txt"
cp server.cjs monitor-service.cjs room-service.cjs "$OUT/"
