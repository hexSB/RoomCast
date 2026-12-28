#!/bin/zsh
# Builds RoomCast-Setup.exe on a Mac. Run Source/package.sh first, then see ../../README.md.
set -eu
cd "${0:A:h}"
root="$(cd ../.. && pwd)"
cache="$root/.local/windows" out="$root/RoomCast/.build/windows"
studio="$root/RoomCast/.build/Studio"
[[ -s "$studio/studio.js" && -s "$studio/head.webp" ]] || { echo "Run RoomCast/Source/package.sh first" >&2; exit 1; }
for tool in x86_64-w64-mingw32-g++ makensis; do
  whence -p $tool >/dev/null || { echo "Missing $tool. Run: brew install mingw-w64 makensis" >&2; exit 1; }
done
mkdir -p "$cache" && rm -rf "$out" && mkdir -p "$out/files" "$out/objects"

node_version=v26.15.1
node_sum=b1ace379282a421fdd144e7b4b6870bec23daba268f8919e3405b307d7c5500e
[[ -f "$cache/node-$node_version.exe" ]] || curl -fL "https://nodejs.org/dist/$node_version/win-x64/node.exe" -o "$cache/node-$node_version.exe"
echo "$node_sum  $cache/node-$node_version.exe" | shasum -a 256 -c -

# The virtual camera is Softcam (MIT) under RoomCast's name. camera.patch has the changes.
commit=35349254167528884873e41c0b7e6b1939c74d26
[[ -d "$cache/softcam" ]] || git clone -q https://github.com/tshino/softcam "$cache/softcam"
git -C "$cache/softcam" checkout -qf $commit
git -C "$cache/softcam" apply "$PWD/camera.patch"
compile=(x86_64-w64-mingw32-g++ -std=c++17 -O2 -DNDEBUG -DUNICODE -D_UNICODE -D_WIN32_WINNT=0x0A00)
src="$cache/softcam/src"
for file in "$src/baseclasses/"{amfilter,combase,dllentry,dllsetup,mtype,source,wxlist,wxutil}.cpp "$src/softcamcore/"*.cpp "$src/softcam/softcam.cpp"; do
  $compile -w -include camera-compat.h -I"$src" -I"$src/baseclasses" -c "$file" -o "$out/objects/${file:t:r}.o"
done
$compile -shared -static -s "$out/objects/"*.o "$src/softcam/softcam.def" \
  -lstrmiids -lole32 -loleaut32 -luuid -lwinmm -luser32 -ladvapi32 -lgdi32 -o "$out/files/RoomCastCamera.dll"

# The tracker runs MediaPipe (Apache-2.0) natively. Later releases add a usage uploader, so stay on this one.
wheel=mediapipe-0.10.32-py3-none-win_amd64.whl
[[ -f "$cache/$wheel" ]] || curl -fL "https://files.pythonhosted.org/packages/fe/63/c9172142521fc334fa891be9ef6259a3790502041b395127d63755cb3f0b/$wheel" -o "$cache/$wheel"
echo "438d98977a4e1b0f88070ad16537a328912f847ce9debf236da047b0b483cbfd  $cache/$wheel" | shasum -a 256 -c -
$compile -Wall -Wextra -Wno-cast-function-type -c tracker.cpp -o "$out/tracker.o"

python3 icon.py "$root/RoomCast/RoomCast.app/Contents/Resources/RoomCast.icns" "$out/files/RoomCast.ico"
echo '1 ICON "RoomCast.ico"' | x86_64-w64-mingw32-windres -I "$out/files" -o "$out/icon.o"
$compile -O3 -Wall -Wextra -Wno-cast-function-type -municode -mwindows -static -s RoomCast.cpp "$out/icon.o" \
  -lmf -lmfplat -lmfuuid -lwmcodecdspuuid -lole32 -luuid -o "$out/files/RoomCast.exe"

cp "$cache/node-$node_version.exe" "$out/files/node.exe"
cp ../Source/{server,monitor-service}.cjs "$out/files/"
cp "$cache/softcam/LICENSE" "$out/files/Softcam-LICENSE.txt"
curl -fsSL "https://raw.githubusercontent.com/nodejs/node/$node_version/LICENSE" -o "$out/files/Node-LICENSE.txt"
cp "$root/COPYING" "$out/files/"
cp -R "$studio" "$out/files/Studio"
unzip -jqo "$cache/$wheel" mediapipe/tasks/c/libmediapipe.dll -d "$out/files/Studio/tracker"
version=$(plutil -extract CFBundleShortVersionString raw ../Source/Info.plist)
makensis -V2 -DFILES="$out/files" -DOUTPUT="$out/RoomCast-Setup.exe" -DVERSION="$version" installer.nsi
ls -lh "$out/RoomCast-Setup.exe"
