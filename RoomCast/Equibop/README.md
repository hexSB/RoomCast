# RoomCast in Equibop

Equibop 3.3.4 uses the custom Equicord build described in the [build guide](../../README.md). The signed Equibop application itself is unchanged. Keep RoomCast.app at ~/Documents/local_exports/RoomCast/RoomCast.app.

## Using it

1. End any existing ordinary screen share. Select **Share Screen → RoomCast → Open RoomCast** and wait for the private preview.
2. Select **Head POV** (8) and **Start camera** to look around the desk with your head. Face your center monitor and press **R** to recenter. **F** holds or resumes the view. In **Settings → Head POV**, adjust smoothing, sensitivity and view angle. Comfort mode starts on for level, slower turns. Set a negative angle to include more keyboard. **POV** (4) stays fixed. In **Desk setup**, enable **Follow keyboard & mouse** for mouse, scroll, click and typing motion. The camera starts off. The control window never shows raw camera frames. Only the controller can request camera access. Equibop's Discord pages cannot open a webcam directly, including outside a RoomCast session.
3. In **Desk setup**, click **Choose** under **Laptop** for the built-in Retina display on the far left or **Center** for the external display. The right monitor always shows a local picture of the northern lights. Check each private preview. Click **Show** to include it in every camera view. Changing views keeps the display live. **Hide** returns the monitor to artwork. **×** disconnects and forgets it. Shown displays reappear live next session and hidden displays return as private previews. **Stop screens** or **Shift + Esc** with the controls focused releases all displays and pauses automatic reconnection. macOS may require Screen & System Audio Recording permission for the app it identifies.
4. When **Your avatar is ready** appears, turn off **Share System Audio** to share silently. It starts on for each share. Keep **Prefer Clarity** selected, choose your resolution and frame rate, then click **Go Live**. Start with 1080p at 60 fps. Minimizing the controls pauses the private 3D preview to save work. Camera tracking, shared displays and the separate renderer keep running. Restoring the window resumes the preview.
5. Choose **End session** or stop sharing in Equibop to close both windows. Stopping tracking alone releases the camera while the render stays on.

## Stream detail

RoomCast starts each new share on **Prefer Clarity**. This asks the encoder to preserve fine detail, including text on the virtual screens. It keeps your Equibop resolution and frame rate choices. **Screens & windows** keeps its own content preference.

If motion is uneven, try 1080p at 30 fps with clarity on. If fluid motion matters more than text, choose **Prefer Smoothness**. It can reduce the stream resolution. Actual call quality depends on the available bandwidth, encoder and viewer. The private window shows the scene before encoding.

## System audio

The switch uses the same Mac audio capture as sharing a screen. It includes alert sounds and sound from other apps on your Mac, even if no monitor is visible in the room. Equibop is left out, including call voices and anything played inside it, so participants do not hear themselves. A separate Discord app or a browser call is still included. The microphone remains a separate call setting.

The private header shows **System audio on** when you share sound. **Hide**, **Stop screens** and **Stop camera** leave the sound on. End the share to stop it. To share the room silently, start again with the switch off. If the share request only supports video, the picker says so. If macOS requests **Screen & System Audio Recording**, use the permission for Equibop. This setting only applies to the RoomCast tab in Equibop.

## Privacy boundaries

Only **RoomCast** uses this isolated renderer. An ordinary **Screens & windows** share can include a visible camera tile. Voice chat is independent of the shared video.

Both display sources default to off the first time. A previous **Show** applies again only to a unique matching display ID. **Hide** saves a private preview. Older name-only choices reopen privately. Check the room before going live. ScreenCaptureKit limits each display to eligible apps running when selected. The Equibop window that started the share can appear on its display, including messages and call video. The filter excludes other Equibop windows, RoomCast, common camera apps and other meeting clients. An excluded window can expose an app underneath. Other apps can still display faces, video calls, photos, messages or typed text. Close sensitive content and check both previews before showing them. A newly opened app may require disconnecting and reselecting the display. Disable Presenter Overlay. The desktop background, menu bar and Dock may be absent.

The controller and renderer run in an in-memory Electron session with a loopback service. The scene link accepts numeric motion and view data plus two display feed IDs. The controller alone can list displays, start a private preview or approve a feed. A separate route supplies the renderer with approved frames. It cannot request a webcam, microphone or screen capture. The share contains the rendered video track and, only when selected, a separate system audio track. It stops if the renderer or controls close, the graphics context is lost or scene validation fails. A lost display reverts to artwork. There is no automatic fallback to a camera or desktop.

## Local files

Proof and Backup refer to the installed local export. These directories stay outside version control.

The [MacScreenAudio plugin](../../src/userplugins/macScreenAudio.equibop) lives alongside the other plugins at the repository root. The RoomCast sources, including clean.js, link.js, studio.js, stage.js and server.cjs, are in the parent folder's Source directory. The plugin adds a picker tab to the installed Equibop renderer when its expected structure matches. If Equibop replaces the custom build or changes its picker, confirm that the tab and private preview are available again before using it.

**Proof** contains a synthetic test from an isolated instance of Electron 45.3.2. Shared.png and Isolated.png are frames from the received media track. Controls.png and Covered.png show the private window at the corresponding stages. HeadPOV.png and HeadTurn.png show the track before and after turning a synthetic face. HeadControls.png is the private controller during that turn. DeskMonitors.png, POVMonitors.png and HeadMonitors.png show the simulated Retina display on the left laptop, the simulated external display in the center and the northern lights on the right. BeforeLayout.png shows the earlier screen assignment. BeforeHeadPOV.png shows the former, higher eye point. Artwork.png shows the Desk frame before Show. MonitorControls.png shows the private controls. The initial, ready and audio picker images use the patched vendor picker with simulated Discord components. BeforeSystemAudio.png shows the earlier picker. No real call or physical camera was used for testing.

ReceiverStill.png and ReceiverMotion.png show decoded frames at rest and during simulated head turns. The matching JSON files report resolution and frame rate from a pair of local WebRTC peers. BeforeClarityStill and BeforeClarityMotion are earlier measurements with the motion preference. These checks use generated windows and no live Discord call.

**Checks** contains the repeatable offline checks. With the custom checkout present, run verify.sh with the absolute path to an isolated Electron 45.3.2 executable and a separate node_modules directory containing React 19 and ReactDOM 19. It uses a temporary profile, fake devices, a synthetic face, local scripts and the installed picker's code. It checks audio off, on, reset and video-only requests. It detects a synthetic test pulse and verifies that stopping the video or losing the renderer also stops audio. It refreshes Proof. The normal app has no testing or recording hooks.

**Backup/Before stream clarity** holds the previous custom build, plugin sources, tests and user guides. **Backup/Before system audio** contains the earlier local build, RoomCast app, plugin sources, guides and checks. **Backup/Before monitor feeds** contains the picker and custom build immediately before display support. The top level of **Backup** contains the previous custom module, archive and original source files. Restoring the old build removes both the tab and the camera block. Do not restore over later changes. For a rollback to the original build, quit Equibop first, compare versions and restore the saved equibop directory and equibop.asar in the custom dist. Restore the old native.ts, index.ts and testMacScreenAudio.mjs before rebuilding.
