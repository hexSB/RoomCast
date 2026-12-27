#!/bin/zsh
# Reuse only baked scene files and the offline tracker from a local RoomCast app.
set -eu
cd "${0:A:h}"
base="${1:-$HOME/Documents/local_exports/RoomCast}"
studio="$base/RoomCast.app/Contents/Resources/Studio"
[[ -d "$studio" ]] || studio="$base/.build/Studio"
[[ -s "$studio/head.webp" && -d "$studio/tracker/wasm" ]] || { echo "Missing local RoomCast assets in $base" >&2; exit 1; }
mkdir -p .build/Studio .build/work .build/Model Source/readouts Gallery Equibop/Proof
cp "$studio/"{across,face,front,head,keys,room,wide}.webp "$studio/"{contact.bin,bounce.bin,views.json,cutaway.glb,mouse.glb} .build/Studio/
cp -R "$studio/tracker/"{wasm,vision_bundle.js,face_landmarker.task,hand_landmarker.task} Source/tracker/
cd Source
node desk-src/aurora.mjs
node monitor-tests/fixtures.mjs ../Equibop/Checks/Displays
