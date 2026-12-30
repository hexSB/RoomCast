#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
mkdir -p readouts
flags=(-mmacosx-version-min=13.0 -fobjc-arc -Os -Wall -Werror -framework Cocoa -framework CoreGraphics
       -framework ColorSync -framework ScreenCaptureKit -framework CoreMedia -framework CoreVideo -framework CoreImage -framework ImageIO
       -framework AVFoundation -framework CoreMediaIO -framework VideoToolbox)
# Compile production without executing it. The test target omits live APIs.
echo 'int trackMain(void) { return 1; }' | clang "${flags[@]}" launch.m activity.c monitor.m camera.m -x c - -o readouts/native-monitor-link
clang "${flags[@]}" monitor-tests/native.m -o readouts/native-monitor-test
readouts/native-monitor-test
