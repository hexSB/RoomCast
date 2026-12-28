#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export OUT="$(cd .. && pwd)/.build"
mkdir -p "$OUT/Studio" "$OUT/work" readouts
./bundle.sh
app="$OUT/../RoomCast.app"
resources="$app/Contents/Resources"
mkdir -p "$resources/Studio" "$app/Contents/MacOS"
cp Info.plist "$app/Contents/"
if [[ ! -f "$resources/RoomCast.icns" ]]; then
  node icon.mjs
  iconutil -c icns -o "$resources/RoomCast.icns" readouts/RoomCast.iconset
fi
clang -mmacosx-version-min=13.0 -Os -fobjc-arc -framework Cocoa -framework CoreGraphics \
  -framework ScreenCaptureKit -framework CoreMedia -framework CoreVideo -framework CoreImage -framework ImageIO \
  -framework AVFoundation -framework CoreMediaIO -framework VideoToolbox \
  launch.m activity.c monitor.m camera.m -o "$app/Contents/MacOS/RoomCast"
cp -R "$OUT/Studio/" "$resources/Studio/"
cp server.cjs monitor-service.cjs room-service.cjs "$resources/"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict --verbose=2 "$app"
plutil -lint "$app/Contents/Info.plist"
diff -qr "$OUT/Studio" "$resources/Studio"
