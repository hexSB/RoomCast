# RoomCast

Pick one of three setups. To build them yourself, see the [build instructions](../README.md).

| Setup | Works with | You need | How it appears |
| --- | --- | --- | --- |
| **1. Equibop plugin** | Equibop on Mac | The custom Equibop build and RoomCast.app | A screen share, with optional system audio |
| **2. Mac app** | Normal Discord and other video apps | RoomCast.app, Google Chrome, Homebrew Node.js and OBS installed. OBS never needs to be open | Your camera |
| **3. Windows app** | Normal Discord and other video apps | [RoomCast-Setup.exe](https://github.com/hexSB/RoomCast/releases/latest/download/RoomCast-Setup.exe) only | Your camera |

Steps: [Equibop plugin](#in-equibop), [Mac app](#use-roomcast-as-your-camera-in-discord) or [Windows app](#on-windows).

## On Windows

1. Run **RoomCast-Setup.exe** and click **Yes** when Windows asks for permission. If Windows shows a blue warning, choose **More info → Run anyway**.
2. Open **RoomCast** from the desktop or Start menu and click **Start video**. It uses your webcam to move the avatar.
3. In Discord, open **Settings → Voice & Video**, choose **RoomCast Camera** and turn on your video. Restart Discord if it was open during the install. Discord remembers the choice.

OBS is not needed. The camera shows black until you start video and a dimmed last picture after you stop. The views, desk setup and controls below work the same way. Equibop sharing is only on the Mac.

To use less processor, turn on **Settings → Track on graphics card**. It starts off. Turn it off again if a game slows down. If your graphics card cannot run it, RoomCast says so and keeps using the processor.

## In Equibop

1. End any ordinary desktop share, then choose **Share Screen → RoomCast → Open RoomCast**. Pick a view in the private window. Camera tracking and input tracking start off. On first use the virtual monitors show artwork. Previously shown displays can return live, so check the room before going live.
2. To put a Mac display on the 3D desk, open **Desk setup**. Click **Choose** under **Laptop** for the built-in Retina display on the far left, or under **Center** for the external display. Equibop lists only matching displays for each screen. If macOS prompts for **Screen & System Audio Recording**, grant it to the app named in the prompt. Reopen RoomCast if requested. Each display supplies video. You can add sound separately in Equibop.
3. Inspect the **Preview only** image. Click **Show** to put it on the virtual monitor. Repeat for the other live screen if wanted. Next session, RoomCast restores each matching display as you left it. A shown display returns live and a hidden one returns as a private preview. Displays saved by older versions start in preview until you click **Show** once. **×** forgets a display. The right monitor always shows a northern lights picture. Shown displays stay live across all camera angles, including **Head POV** (8) and **POV** (4).
4. Return to the RoomCast tab in Equibop. Leave **Prefer Clarity** selected for readable screens. Start with 1080p at 60 fps. If motion stutters, try 30 fps at the same resolution. **Share System Audio** starts on for every share. To share silently, turn it off before **Go Live**. **Other Mac apps are included, even when their windows are hidden.** Equibop and its call audio are left out, so people on the call do not hear themselves. Check the room and click **Go Live**. If you are already streaming, **Show** makes the display visible immediately in the selected views.
5. **Hide** replaces one display with artwork but keeps its private preview. **×** disconnects that display. **Stop screens** or **Shift + Esc** in the controls disconnects both. Hiding or stopping the displays leaves system audio on. Stop sharing in Equibop, close the controls or click **End session** to stop the room and its audio. **Stop camera** only releases the webcam.

### Before showing a display

The **RoomCast** tab sends the rendered room, avatar and any displays you explicitly show. The tracking video and RoomCast controls stay separate. This local build also blocks Discord from directly opening your webcam. Only **Start camera** in the controls requests the tracking camera. The voice call still controls your microphone. Muting your microphone does not mute system audio. To return to a silent stream, end the share and start another with **Share System Audio** off.

The display images can show the Equibop window that started the share, including messages and call video. RoomCast and common camera apps stay hidden. **Close other camera previews, personal photos and sensitive windows first.** A browser or another included app can still show a face, messages or typed text. Excluded windows can reveal other windows behind them. Inspect both previews before sharing. Apps opened after selection may be missing. Disconnect and choose the display again to refresh the list. An interrupted or unsafe capture returns to artwork.

An ordinary **Screens & windows** share can expose everything in its source. If an update removes the RoomCast tab, cancel sharing and check **Equibop/README.md**.

## Custom rooms

1. Drag a `.glb` made for RoomCast onto the RoomCast window, or choose it with **Settings → Import a room → Import…**. Its seat and monitors are placed automatically. A room can have one to 16 screens. RoomCast explains what is wrong if the file does not follow the standard.
2. Use the room menu at the top to switch rooms or return to **Bedroom**. The change is live, including in Equibop. Viewers see the new room as soon as it loads. Your camera, tracking and call stay on, and RoomCast remembers the room next time.
3. To share a room, send its `.glb`. The other person imports it the same way. Importing a file with the same name replaces the earlier version.

**Live screens stay live when you switch rooms.** Private previews stay private. Sources follow their screen number, with Laptop first and Center second in Bedroom. In Equibop, Bedroom puts a built-in display on Laptop and an external display on Center. System audio stays on if you enabled it.

If a room has fewer monitors, extra sources stay connected offscreen and return to their previous state when their monitors are available again. **Stop screens** or **Shift + Esc** disconnects all sources, including offscreen ones. Large rooms can briefly slow the video while both rooms are in memory.

To make a room from a picture, open this repository in Claude Code, attach the picture and ask for a RoomCast room. The [roomcast-room skill](../.claude/skills/roomcast-room/SKILL.md) has the measurements, a starter room and a checker. Imported rooms are drawn live in 3D. The bedroom uses prerendered pictures, so its lighting is more detailed.

In a custom room, **Desk setup** lists every monitor as **Screen 1**, **Screen 2** and so on. In Equibop any display can go on any of them, and the choice is remembered for each room. More than two live screens in Equibop need the current plugin build. Each live screen adds work for your computer.

On a Mac, rooms are copied to `~/Library/Application Support/RoomCast/Rooms`. Delete a file there to remove a room. The Windows app keeps them with its settings in `%LOCALAPPDATA%\RoomCast`, so keep the original `.glb` to share it.

## Dark room

Turn on **Settings → Dark room** to light the avatar and desk from the monitors. A white page casts more light than a dark one. Colors follow the screen. Shown feeds light every camera angle. Hidden screens use wallpaper lighting. Private previews never contribute.

## Head POV in either mode

1. Press **8** for **Head POV**. Start the camera, look naturally at your center monitor and press **R** to set straight ahead. The view follows your head orientation. It does not measure eye movements. **POV** on **4** keeps the original fixed view over the keyboard.
2. **Settings → Head POV** starts with **Comfort mode** on. It holds the horizon level, limits turning speed and ignores small tremors. Short tracking gaps hold the last direction, then the camera gradually returns to center.
3. **Smoothing** starts at 62%. Increase it for steadier movement or decrease it for quicker response. Lower **Sensitivity** to make turns smaller. Set **View angle** below 0° to include more keyboard while facing forward. Try −10° and adjust from there. **Reset** restores these four controls. The standalone studio remembers changes. Equibop starts each private session with the defaults.
4. With the controls focused, press **F** or click **Hold view** to fix the camera in place. The avatar, hands and any shared monitors keep updating. Press **F** again to ease back to your current pose. **R** releases the hold and recalibrates. Changing views or stopping the camera also releases the hold.
5. In **Desk setup** enable **Follow keyboard & mouse** to move the hands as you work. Pause pointer activity and raise a hand to gesture. A hand at chest height is enough.

## Standalone studio

Open **RoomCast.app** in Finder. It opens a studio window in a dedicated Chrome profile on this Mac. The avatar starts with demo motion. Camera and input tracking start off each time. RoomCast restores your room and any remembered displays.

### Use RoomCast as your camera in Discord

This works with the normal Discord app and other apps that accept a webcam. No mods are needed.

1. Open **RoomCast.app** and click **Start video**.
2. The first time, RoomCast asks you to turn on **OBS Virtual Camera**. Click **Open Settings**, open **Camera Extensions** and switch it on. RoomCast continues by itself. OBS must stay installed, but you never open it.
3. In Discord, open **Settings → Voice & Video**, choose **OBS Virtual Camera** and turn on your video. Discord remembers the choice.

**Start video** also starts webcam tracking. **Stop video** or closing RoomCast stops both. The camera is 1080p at 30 fps with no sound, so your microphone stays a normal Discord setting. Discord may lower the quality in a call. It can still open your real webcam, so check which camera is selected before turning video on. Any monitor you **Show** is visible to viewers.

### Share the standalone window

1. Choose **Studio** for a side view with the laptop, **Portrait** for eye contact, or **Desk** for the full setup.
2. Click **Start camera**. Allow Chrome camera access if prompted. Sit naturally facing the camera until **Tracking** appears. Press **R** to recenter at any time. Hands track best with light on you from the front, and close enough that your head fills about a quarter of the picture's height or more.
3. Click **Open call window**. In the call application, share just the window named **RoomCast Live**. Keep the studio open. You can change the angle or settings without showing the controls.
4. Click **Stop camera** to release the camera. Close the studio to close the output as well. If a call app already has exclusive camera access, turn its camera off while sharing the RoomCast window.

Tracking runs on your Mac's graphics chip. To use the processor instead, turn off **Settings → Track on graphics card**. The camera restarts, so look straight ahead.

The settings button at the top changes cameras, output resolution and movement sensitivity. 1080p targets up to 60 fps during tracking. For a lighter workload choose 720p at 30 fps and switch webcam hand tracking off. The studio also has 1440p and 4K modes. The video your friends receive depends on your window size and call service.

### Live monitor feeds on Mac and Windows

**Set up a full display once.** In **Desk setup → Choose**, pick the display by name and check the preview. Click **Show** to include it in the room. Next time you open RoomCast, that same display returns live. **Hide** keeps it private across restarts. A missing or ambiguous display stays off. Reconnect it and click **Retry**. If you previously used the browser picker, choose the display from the new list once so RoomCast can remember its identity.

**Stop screens** pauses automatic sharing until you click **Resume**. **×** disconnects and forgets that display. The standalone Mac app supports two automatic display feeds. For additional sources, individual windows or tabs, use **This session**. That option uses the browser picker again after quitting. RoomCast saves preferences locally without saving screen contents or window titles.

1. In the studio, open **Desk setup**. Turn on **Follow keyboard & mouse** to move the avatar’s arms as you work in any Mac app. This also works with the camera off. Switch it off to stop the activity reader.
2. Under **Laptop**, choose the display for the far left. Under **Center**, choose the other display. If macOS asks for Screen Recording permission, allow the app named in the prompt. You may need to reopen the app after changing system permissions.
3. Check each private preview before clicking **Show**. You can use either source independently. The far right monitor always shows the northern lights picture.
4. Shown screens stay live when you change views or rooms. A hidden source still has an active capture session. **Hide** switches that monitor back to its artwork while keeping a preview. Click **×** to disconnect it.
5. **Stop screens** or **Shift + Esc** disconnects all sources immediately. Use the shortcut with either RoomCast window focused. Closing the studio also stops all tracking and capture.

Share only **RoomCast Live** in the call. Everyone watching that window can see what is on the two live 3D monitors, including text you type into a shared app. Selecting individual windows keeps other apps and notifications out of the picture. A full-display capture can include RoomCast itself, causing a repeating picture. For two displays, choose a specific window on each or keep RoomCast off the captured areas. Check the output before inviting viewers.

## Controls

- **1–8** switch between Studio, Portrait, Desk, POV, Wide, Room, Orbit and Head POV.
- **Orbit** loads the interactive cutaway. Drag to rotate, scroll to fly toward whatever is under the pointer and right-drag to move sideways, up or down. You can go anywhere in the room. Click Orbit again to reset.
- **W** waves. **R** recenters. **F** holds or resumes the Head POV camera.
- **H** or a double-click hides the controls. Press **Esc** to show them. Use this mode if your call app cannot list the separate window.

## What moves

Head rotation and lean, blinks, brows, smile, mouth opening and visible hand positions follow camera landmarks. The seated torso and elbows follow a rig. With desk tracking on, the right hand moves the black mouse on the pink mat, clicks, scrolls and returns to the keys for typing. The tracker uses cursor position across the combined desktop and the timing of key presses. Arm travel and finger choices are estimates. The spine, chest, collarbones and elbows move together as the hands reach. **W** triggers a wave even while the pointer is moving. Camera hand tracking estimates depth and can lose track of a palm behind the other hand. The face returns to a neutral pose when tracking is lost. For best results, light your face from the front and keep both wrists in frame for gestures.

## What stays private

RoomCast processes video in memory on this Mac. It does not record, upload or request microphone audio. The keyboard and mouse reader uses cursor coordinates, button states and elapsed times since scrolling or typing. It never reads keystroke identities, typed characters or clipboard contents. The camera and call window contain the rendered canvas, including any monitors you choose to show. The studio controls and raw camera feed stay out of the render.

The app uses Chrome and Homebrew Node.js already installed here. The server binds to loopback and stops shortly after the last studio window closes. The app includes the models and runtime for offline use. Quality, demo, hand tracking and movement preferences are saved locally in the dedicated Chrome profile. Imported rooms, the chosen room and saved display identities are saved in the RoomCast folder under Application Support.

## Inside the folder

- **Gallery** contains the call-window demos and stills. **Head-POV.mp4** shows a continuous turn from the seated camera. **Head-motion.mp4** shows the new POV, mouse, typing and gesture transitions with simulated measurements. **Desk-motion.mp4** shows two generated tabs captured by Chrome and simulated keyboard and pointer activity. No personal screen footage was used for these tests.
- **Model** contains the editable Blender scene, a complete GLB in a neutral pose, the separate seated figure and the texture files. RoomCast uses its own live pose rig. The static GLBs have no camera tracking attached.
- **Source** contains the app and desk authoring code. The six fixed views use 3840 × 2160 room renders with live 3D occlusion and shadows. Head POV uses an 8192 × 4096 panorama from the seated position, with the 3D hands, mouse and desk depth matched to it. Orbit uses the full real-time cutaway with simpler lighting.
