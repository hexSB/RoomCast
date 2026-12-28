#!/bin/zsh
set -eu
unset ELECTRON_RUN_AS_NODE
here="${0:A:h}"
export EC="${EC:-${here:h:h:h}/.local/equicord}"
mkdir -p "$here/../Proof"
export S="${here:h:h}/Source"
export TEST_RC_RESOURCES="${here:h:h}/RoomCast.app/Contents/Resources"
export TEST_RC_NODE="$(command -v node)"
export TEST_RC_FIXTURES="$here/Displays"
electron="${1:?Pass an isolated Electron 45 binary as the first argument.}"
react="${2:?Pass the node_modules folder containing React 19 and ReactDOM 19 as the second argument.}"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
export ROOMCAST_DATA="$scratch/data"
cd "$EC"
node -e 'const asar = require("@electron/asar");require("fs").writeFileSync(process.argv[1],asar.extractFile("/Applications/equibop.app/Contents/Resources/app.asar","dist/js/renderer.js"))' "$scratch/renderer.js"
node -e 'const asar = require("@electron/asar");const css = JSON.parse(asar.extractFile("/Applications/equibop.app/Contents/Resources/app.asar","dist/js/renderer.css.map"));require("fs").writeFileSync(process.argv[1],css.sourcesContent[css.sources.findIndex(f=>f.endsWith("/screenSharePicker.css"))])' "$scratch/renderer-components_screenSharePicker.css"
node scripts/testMacScreenAudio.mjs
node scripts/testRoomCastPicker.mjs "$scratch/renderer.js" "$react" "$scratch"
./node_modules/.bin/esbuild src/userplugins/macScreenAudio.equibop/native.ts --bundle --minify --platform=node --define:IS_EQUIBOP=true --define:IS_REPORTER=false --external:electron --outfile="$scratch/plugin.cjs"
cp "$here/session.cjs" "$here/preload.cjs" "$scratch/"
cp "$S/monitor-tests/"{equibop,quality}.cjs "$scratch/"
cd "$scratch"
"$electron" --no-first-run --disable-background-networking --disable-sync --disable-extensions "$scratch/session.cjs"
# Written by Source/room-test.mjs.
"$electron" "$S/monitor-tests/many-screens.cjs" "$S/readouts/screens-6.glb"
cp ./*.png ./Receiver*.json "$here/../Proof/"
