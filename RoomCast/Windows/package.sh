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

fetch() { # url, sha256, file
  [[ -f "$cache/$3" ]] || curl -fL "$1" -o "$cache/$3"
  echo "$2  $cache/$3" | shasum -a 256 -c -
}
webview=1.0.4443.33
fetch "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webview/microsoft.web.webview2.$webview.nupkg" \
  a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b "webview2-$webview.zip"
# Microsoft's Evergreen bootstrapper, for the few PCs without WebView2.
fetch https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/63f5c9e2-3ccf-47c3-88cc-36a62477a1c5/MicrosoftEdgeWebview2Setup.exe \
  63e5bf691a7ef836950a28ab98dca63a0572bdadabe15a69588e61cf7f1812a1 webview2-setup.exe
sdk="$cache/webview2-$webview"
[[ -d "$sdk" ]] || unzip -q "$sdk.zip" LICENSE.txt 'build/native/include/*' 'build/native/x64/*' -d "$sdk"

# camera.cpp builds on Microsoft's DirectShow base classes, as packaged and MinGW-ready by Softcam (MIT) with camera.patch.
commit=35349254167528884873e41c0b7e6b1939c74d26
[[ -d "$cache/softcam" ]] || git clone -q https://github.com/tshino/softcam "$cache/softcam"
git -C "$cache/softcam" checkout -qf $commit
git -C "$cache/softcam" apply "$PWD/camera.patch"
compile=(x86_64-w64-mingw32-g++ -std=c++17 -O2 -DNDEBUG -DUNICODE -D_UNICODE -D_WIN32_WINNT=0x0A00)
src="$cache/softcam/src/baseclasses"
for file in "$src/"{amfilter,combase,dllentry,dllsetup,mtype,source,wxlist,wxutil}.cpp camera.cpp; do
  $compile -w -include camera-compat.h -I"$src" -c "$file" -o "$out/objects/${file:t:r}.o"
done
$compile -shared -static -s "$out/objects/"*.o camera.def \
  -lstrmiids -lole32 -loleaut32 -luuid -lwinmm -luser32 -ladvapi32 -lgdi32 -o "$out/files/RoomCastCamera.dll"

# The tracker runs MediaPipe (Apache-2.0) natively. Later releases add a usage uploader, so stay on this one.
wheel=mediapipe-0.10.32-py3-none-win_amd64.whl
fetch "https://files.pythonhosted.org/packages/fe/63/c9172142521fc334fa891be9ef6259a3790502041b395127d63755cb3f0b/$wheel" \
  438d98977a4e1b0f88070ad16537a328912f847ce9debf236da047b0b483cbfd $wheel
# DirectML itself is part of Windows. Only the header is needed to build (MIT).
directml=1.4.0
fetch "https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/$directml/microsoft.ai.directml.$directml.nupkg" \
  b5072517833c8dad9ce35feced3379f9edb1ae2717239411866001f8b455c5fa "directml-$directml.zip"
[[ -d "$cache/directml-$directml" ]] || unzip -q "$cache/directml-$directml.zip" include/DirectML.h -d "$cache/directml-$directml"
for file in tracker{,-gpu,-net}; do
  $compile -Wall -Wextra -Wno-cast-function-type -isystem "$cache/directml-$directml/include" -c $file.cpp -o "$out/$file.o"
done

python3 icon.py "$root/RoomCast/RoomCast.app/Contents/Resources/RoomCast.icns" "$out/files/RoomCast.ico"
echo '1 ICON "RoomCast.ico"' | x86_64-w64-mingw32-windres -I "$out/files" -o "$out/icon.o"
$compile -O3 -Wall -Wextra -Wno-cast-function-type -municode -mwindows -static -s RoomCast.cpp "$out/"{tracker,tracker-gpu,tracker-net,icon}.o \
  -isystem "$sdk/build/native/include" "$sdk/build/native/x64/WebView2Loader.dll" \
  -lole32 -luuid -ldwmapi -lwtsapi32 -lshlwapi -lgdi32 -o "$out/files/RoomCast.exe"

cp "$sdk/build/native/x64/WebView2Loader.dll" "$out/files/"
cp "$cache/webview2-setup.exe" "$out/"
cp "$cache/softcam/LICENSE" "$out/files/Softcam-LICENSE.txt"
cp "$sdk/LICENSE.txt" "$out/files/WebView2-LICENSE.txt"
cp "$root/COPYING" "$out/files/"
cp -R "$studio" "$out/files/Studio"
rm -r "$out/files/Studio/tracker/"{wasm,vision_bundle.js,worker.js}
unzip -jqo "$cache/$wheel" mediapipe/tasks/c/libmediapipe.dll -d "$out/files/Studio/tracker"
version=$(plutil -extract CFBundleShortVersionString raw ../Source/Info.plist)
makensis -V2 -DFILES="$out/files" -DOUTPUT="$out/RoomCast-Setup.exe" -DWEBVIEW="$out/webview2-setup.exe" -DVERSION="$version" installer.nsi
ls -lh "$out/RoomCast-Setup.exe"
