#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export OUT="$(cd .. && pwd)/.build"
./node_modules/.bin/esbuild bake-entry.js --bundle --platform=node --outfile=readouts/bake.cjs
node readouts/bake.cjs
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 -P ao.py
