#!/bin/zsh
# Make a disposable build directory. Never edit an installed Equibop checkout.
set -eu
cd "${0:A:h}"
revision=3da8577e4f10acaf1a170c0e4b2bcac9771b7f47
upstream=https://github.com/Equicord/Equicord.git
target="$PWD/.local/equicord"
if [[ ! -d "$target/.git" ]]; then
  mkdir -p "$target"
  git -C "$target" init -q
  git -C "$target" remote add origin "$upstream"
  git -C "$target" fetch --depth=1 "${EQUICORD_BASE:-$upstream}" "$revision"
  git -C "$target" checkout --quiet --detach "$revision"
fi
[[ "$(git -C "$target" rev-parse HEAD)" == "$revision" ]] || { echo "Unexpected Equicord version in $target" >&2; exit 1; }
mkdir -p "$target/src/userplugins"
cp -R src/userplugins/*.equibop "$target/src/userplugins/"
cp scripts/*.mjs "$target/scripts/"
echo "Prepared $target at $revision"
