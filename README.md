# RoomCast

RoomCast shares a 3D room with a tracked avatar and live displays in Discord.

## Three ways to set up

| Setup | Works with | You need | How it appears |
| --- | --- | --- | --- |
| **1. Equibop plugin** | Equibop on Mac | The custom Equibop build and RoomCast.app | A screen share, with optional system audio |
| **2. Mac app** | Normal Discord and other video apps | RoomCast.app, Google Chrome, Homebrew Node.js and OBS installed. OBS never needs to be open | Your camera |
| **3. Windows app** | Normal Discord and other video apps | [RoomCast-Setup.exe](https://github.com/hexSB/RoomCast/releases/latest/download/RoomCast-Setup.exe) only | Your camera |

Follow the matching steps for the [Equibop plugin](RoomCast/Quick%20start.md#in-equibop), [Mac app](RoomCast/Quick%20start.md#use-roomcast-as-your-camera-in-discord) or [Windows app](RoomCast/Quick%20start.md#on-windows). The Mac app sends through OBS's camera because macOS only loads cameras signed with a paid Apple account. Windows includes its own **RoomCast Camera**.

## Use your own room

Drag a `.glb` made for RoomCast onto the window, or pick it with **Settings → Import a room**. The monitors, from one to 16, are already mapped in the file and RoomCast remembers the room. Send the same file to anyone who wants to use it. The [roomcast-room skill](.claude/skills/roomcast-room/SKILL.md) holds the standard and lets Claude Code build a room from an image. See [custom rooms](RoomCast/Quick%20start.md#custom-rooms).

**Source only.** Packaging the app requires an existing RoomCast export with the baked scene and tracking files. Those assets are excluded from this repository.

See the [RoomCast guide](RoomCast/Quick%20start.md), [Equibop integration](RoomCast/Equibop/README.md) and [source notes](RoomCast/Source/README.md). The RoomCast share defaults to **Prefer Clarity**. **Share System Audio** starts off. When enabled it includes other Mac apps, even when their windows are hidden. Equibop and its call audio are left out.

## Rebuild RoomCast from the local assets

Room geometry, scene authoring scripts, baked assets and tracking model downloads stay outside Git. Keep the local RoomCast export backed up separately. Rebuilding requires the local export or a copy of the existing app and its assets.

Run from the repo root with Google Chrome and the Xcode command line tools installed. Download the CC0 [Sakurada Fumiriya model](https://github.com/madjin/vrm-samples/blob/master/vroid/beta/Sakurada_Fumiriya.vrm) to `~/Documents/local_exports/RoomCast-avatar-options/Sakurada_Fumiriya.vrm` or export `ROOMCAST_SAKURADA` with the path to that file before packaging.

```sh
cd RoomCast/Source
npm ci
../prepare-local.sh
./package.sh
```

The preparation script reads the existing export at `~/Documents/local_exports/RoomCast`. Pass an alternate export folder as its first argument if needed. It stages the required files and generates test displays locally. The resulting app is `RoomCast/RoomCast.app` in this checkout. Equibop launches the separately installed copy at `~/Documents/local_exports/RoomCast/RoomCast.app`.

## Build the Windows installer

Build on a Mac after the steps above.

```sh
brew install mingw-w64 makensis
RoomCast/Windows/package.sh
```

The script downloads pinned copies of the WebView2 SDK and installer, MediaPipe, the DirectML header and [Softcam](https://github.com/tshino/softcam) (MIT), applies [camera.patch](RoomCast/Windows/camera.patch) and writes `RoomCast/.build/windows/RoomCast-Setup.exe`. The installer adds a 64-bit DirectShow camera and needs administrator approval. It is unsigned, so Windows SmartScreen may warn when it is downloaded. RoomCast runs in WebView2, which comes with Windows 11 and most Windows 10 PCs. The installer adds it when it is missing, which needs internet.

To test on Windows, install RoomCast and close it. Copy `test.mjs` and `launch.mjs` from `RoomCast/Windows` and `RoomCast/Source/tracker-tests/fixture.js` to a folder and run `npm install playwright-core`, then `node test.mjs fixture.js`. Run it on the desktop, not over SSH, which has no graphics card. It keeps RoomCast hidden and opens the installed camera from a hidden Edge. `room-test.mjs` checks importing a room, using `RoomCast/Source/readouts/screens-6.glb` from the studio's own room test.

## Build the optional Equibop plugin

Use macOS with the Xcode command line tools, Node.js 22 or newer and the pnpm version declared by the upstream checkout.

```sh
./prepare-equicord.sh
cd .local/equicord
npm exec --yes --package=pnpm@12.29.0 -- pnpm install --no-frozen-lockfile
npm exec --yes --package=pnpm@12.29.0 -- pnpm build
```

The pinned upstream revision requests pnpm 12.29.0 but its lockfile still lists pnpm 12.28.0. The first install refreshes the package manager entries in the disposable checkout.

The preparation script checks out [Equicord at the tested revision](https://github.com/Equicord/Equicord/commit/3da8577e4f10acaf1a170c0e4b2bcac9771b7f47) and copies this repo’s plugin and scripts into the ignored build directory. Set `EQUICORD_BASE` to an existing Equicord checkout to fetch the commit locally. Make edits here and rerun the preparation script to refresh the copies. The picker integration targets Equibop 3.3.4.

## Checks

Run in `.local/equicord` after preparing the plugin with Equibop installed in Applications.

```sh
node scripts/testMacScreenAudio.mjs
```

For the offline RoomCast share test, build both components first. With Equibop installed in Applications, run these commands from the repo root. The harness uses a temporary profile, simulated tracking, generated display content and local WebRTC peers.

```sh
npm install --prefix .local/checks electron@45.3.2 react@19.3.1 react-dom@19.3.1
modules="$PWD/.local/checks/node_modules"
RoomCast/Equibop/Checks/verify.sh "$modules/electron/dist/Electron.app/Contents/MacOS/Electron" "$modules"
```

Plugin license notices are retained in the source. See [COPYING](COPYING) for the GPL text and [tracker notices](RoomCast/Source/tracker/NOTICE.txt) for MediaPipe dependencies.
