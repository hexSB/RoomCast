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
for file in tracker.mm tracker-net.mm ../Windows/tracker.cpp ../Windows/tracker-gpu.cpp; do
  clang++ -std=c++17 -mmacosx-version-min=13.0 -O2 -fobjc-arc -Wall -Wextra -include tracker-mac.h -c $file -o "$OUT/work/${file:t}.o"
done
clang -mmacosx-version-min=13.0 -Os -fobjc-arc -framework Cocoa -framework CoreGraphics \
  -framework ColorSync -framework ScreenCaptureKit -framework CoreMedia -framework CoreVideo -framework CoreImage -framework ImageIO \
  -framework AVFoundation -framework CoreMediaIO -framework VideoToolbox \
  -framework Metal -framework MetalPerformanceShaders -framework MetalPerformanceShadersGraph -lc++ \
  launch.m activity.c monitor.m camera.m "$OUT/work/"tracker*.o -o "$app/Contents/MacOS/RoomCast"
cp -R "$OUT/Studio/" "$resources/Studio/"
cp server.cjs monitor-service.cjs room-service.cjs "$resources/"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict --verbose=2 "$app"
plutil -lint "$app/Contents/Info.plist"
diff -qr "$OUT/Studio" "$resources/Studio"
