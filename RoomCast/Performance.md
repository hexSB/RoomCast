# RoomCast performance report

## Windows app: native window, camera and tracking

With tracking and video on, the Windows app uses about 2.7 times less CPU and half the memory. The goal was 10 times less. The remaining CPU is mostly the face and hand models themselves.

CPU is a percentage of one core. Memory is private working set. Both cover every RoomCast process.

| Scenario | CPU % | Memory MiB | Tracked poses per second |
| --- | ---: | ---: | ---: |
| Idle demo | 16 → 10 | 357 → 227 | Off |
| Face, Studio view | 185 → 69 | 726 → 375 | 26–30 → 30 |
| Face, another window in use | 186 → 64 | 718 → 376 | 26–30 → 25–30 |
| Face, Head POV | 203 → 78 | 848 → 494 | 27–30 → 30 |
| Face and both hands | 202 → 124 | 768 → 403 | 13–26 → 28–30 |

An app watching the camera used 16–26% before and 8–17% after. The camera ran at 30 fps throughout. The installer went from 54 to 33 MB.

These are medians of alternating 12-second runs on a Ryzen 7 5700X and RTX 5070 Ti: three for the new app, two for the old one and three for its hands row. A third old run of the other tracked rows was dropped because the script counted unrelated processes. That is fixed. CPU varied by up to 40% between identical runs, and by more when idle. The webcam was a synthetic clip. Measure in the desktop session: over SSH Edge draws without the graphics card, which made the old app look almost twice as slow.

- **Camera.** The page used to compress each picture to H.264, post it to Node.js and have RoomCast.exe decompress it in software. Now a shader packs it as I420 and RoomCast.exe copies it through shared memory. Nothing is compressed, and the camera picture is 47–50 dB PSNR against the canvas. Nothing is read back while no app watches.
- **Window.** RoomCast.exe hosts the page in WebView2, so Node.js, the local server and the separate helper processes are gone.
- **Tracking.** The same MediaPipe 0.10.32 models run natively instead of in WebAssembly. CPU per picture fell from 24–26 to 12–13 ms for a face and from 56–60 to 27–29 ms with both hands. Differences from the old tracker are mostly within the change it shows when started one frame later.
- **Drawing.** The avatar takes 12 draws instead of 50. Across 44 compared pictures the largest difference was 1/255 on at most 6 pixels. The preview draws at 30 fps while video is on and another window is in use, because the camera takes 30. Nothing is drawn when nobody can see it.
- **Rejected.** Eight browser flags, a desynchronized canvas and frozen matrices gained nothing measurable. More tracking threads cost more CPU in total.

### Tracking on the graphics card

**Settings → Track on graphics card** is off by default. It runs the same models through DirectML, which is part of Windows, so the installer stays at 33 MB.

| Scenario | CPU %, off → on | Memory MiB | GPU % | Tracked poses per second |
| --- | ---: | ---: | ---: | ---: |
| Face, Studio view | 101 → 47 | 381 → 352 | 4 → 8 | 30 → 30 |
| Face, another window in use | 88 → 34 | 367 → 338 | 2 → 6 | 30 → 29 |
| Face, Head POV | 95 → 48 | 494 → 465 | 3 → 8 | 30 → 30 |
| Face and both hands | 137 → 53 | 397 → 363 | 4 → 10 | 26 → 29 |

RoomCast.exe, which does the tracking, went from 91% to 5% with both hands. The rest is drawing and the webcam. These are medians of three alternating 15-second runs on the same PC while it was busy with other programs, so the "off" numbers are higher than in the table above. Both ways of tracking dropped below 27 poses per second with both hands in at least one run. The switch also takes about 87 MiB of video memory.

- **Accuracy.** On five clips both ways found the same faces, hands and left/right labels, and the landmarks differed by about as much as the tracker's own noise. In harder clips one frame differed: the graphics card still saw a hand that was leaving the picture.
- **Fallback.** Each model must give the right answer within 8 ms when the switch is turned on. Otherwise, or if the graphics card stops working later, the processor takes over and the page says so.
- **First use.** Turning it on for the first time can pause tracking for about 3 seconds. Later it takes about 1 second.
- **Not tested.** Laptops, Intel, AMD and built-in graphics, PCs with two graphics cards, and Windows 10. The most economical card that passes the check is used, so a slow one could still fall short of 30 poses per second with both hands.

Run [benchmark.mjs](Windows/benchmark.mjs) on Windows to repeat this. [webcam.mjs](Windows/webcam.mjs) makes the clips. Add `gpu` at the end to turn the switch on.

## Mac and Equibop

### Tracking on the graphics chip

The Mac and Equibop now run the face and hand models natively with Metal, using the same port of MediaPipe's steps as Windows. It is on by default because Equibop starts every session with the default settings and Mac chips are alike. **Settings → Track on graphics card** turns it off.

| Scenario | CPU %, before → after | Tracked poses per second |
| --- | ---: | ---: |
| Face | 65 → 50 | 30 → 30 |
| Face and both hands | 104 → 50 | 24 → 30 |

CPU is a percentage of one core and covers Chrome, the server and the native helper. These are medians of three alternating 10-second runs of the standalone app on an M5 Pro with a synthetic webcam clip, a visible 60 fps preview and other programs open. Equibop runs the same code in Electron but its CPU was not measured. Memory varied too much between runs to compare.

- **Accuracy.** Each model gives the same sum as TensorFlow Lite on a test pattern, and is refused otherwise. On five of seven clips the same faces, hands and left/right labels were found in every frame. In the clips with someone leaving the picture and with fast crossing hands one frame differed.
- **Hands since then.** The models are the same, but the graphics chip now follows hands differently from MediaPipe, so the two no longer agree in every frame. On four signing clips that were not used for tuning, it missed 5.1% instead of 9.6% of hands, and 9% instead of 18% of fast ones. In the dark it missed 7% instead of 18%. Runs of 5 or more lost frames fell from 58 to 23. Models run 3.9 instead of 4.0 times per picture, and a picture takes about 3.5 ms as before, or 0.3 ms more in the dark. The reference was the same hand model on full-size pictures, not hand-marked. Hands that the reference did not have rose from 1.3 to 2.3 per 100 pictures. Most of those checked were real. The processor paths only got a lower limit for keeping a hand. Windows was not run. [hands-bench.mjs](Source/tracker-tests/hands-bench.mjs) compares versions on your own clips.
- **Hand motion.** In synthetic tests a 2 Hz wave trails by 36 instead of 67 ms, with less jitter when still. At chest height fingers and wrists now show in full. Fingers showed at 43%.
- **Fallback.** Without the helper the page goes on with its own tracker, the same camera and a notice.
- **Loopback.** Each picture is a request that carries its result back. An open stream used up the browser's six connections with two displays shared, and changing the view hung.
- **Drawing.** Merging the avatar's draws read every texture for every pixel. That took 60% more graphics time per frame on Apple chips and delayed the tracker's start by up to 20 seconds. Each part now reads its own texture. Frame time and CPU match the old build, and 32 pictures differ from it by at most 1/255.
- **Measuring.** Playwright records every upload, which made this route look three times as expensive in `benchmark.mjs`. The numbers above come from a plain Chrome.

### Earlier work

The optimized build keeps the same quality presets and removes work from both halves of an Equibop share. The measurements do not support a 100× application speedup. Tracked 1080p already runs near its configured 60 fps limit, so the useful measures are time to first preview, CPU use at the same frame rate, memory and tracking cadence.

## Second pass with both displays changing

This round compares the first pass at `bf22771` with the updated renderer, using two published synthetic displays and dark-room lighting. The earlier measurements below used no live displays.

The clearest gains were less geometry sent to the GPU and lower median memory in all six scenarios. Face view used about 4% less CPU and 36 MiB less summed resident memory. Head POV used 46 MiB less memory but about 2% more CPU. Other CPU results were mixed. The tracked scene stayed near its 60 fps limit. The output decoded a median 29.5 display images per second combined in every scenario on both builds.

| 1080p scenario | Scene fps | CPU % | RSS MiB | Two-hand Hz |
| --- | ---: | ---: | ---: | ---: |
| Demo | 30.0 → 30.0 | 59.4 → 56.5 | 1728.8 → 1680.4 | Off |
| Tracking, front | 60.0 → 60.0 | 163.4 → 164.7 | 2128.5 → 2112.3 | 27.0 → 28.0 |
| Tracking, Face | 60.0 → 59.9 | 163.4 → 156.9 | 2226.1 → 2189.7 | 28.2 → 28.7 |
| Tracking, Head POV | 60.2 → 60.0 | 152.5 → 155.2 | 2503.9 → 2457.8 | 28.5 → 28.0 |
| Minimized, Head POV | 59.9 → 60.0 | 143.9 → 146.5 | 2512.1 → 2458.5 | 29.5 → 30.0 |
| Minimized, front | 60.0 → 60.2 | 144.7 → 149.7 | 2551.7 → 2504.8 | 30.0 → 30.2 |

These are medians of three interleaved sessions per build on the same Mac and Chrome version as the first pass. Each scenario warmed for one second and ran for four. Small differences overlap run-to-run variation. For example, Head POV returned 27.5–28.7 two-hand poses per second on **both** builds. The tracker source is unchanged. First preview took 831 → 828 ms. CPU and RSS cover Chrome processes and can include shared pages. They exclude capture, the helper, Discord and encoding. The changing synthetic displays exercise RoomCast’s screen path. The benchmark excludes any game’s own workload.

| Output view | Submitted triangles per frame | Reduction |
| --- | ---: | ---: |
| Front | 319,848 → 201,896 | 37% |
| Face | 319,842 → 138,086 | 57% |
| Head POV at the tested angle | 248,502 → 86,664 | 65% |

In a separate uncapped 1080p render loop, median wall time per frame was 1.39 → 1.26 ms in front, 1.11 → 1.09 ms in Face and 1.07 → 1.08 ms in moving Head POV. Each view used seven alternating batches of 120 frames per build with a one-pixel readback at each batch end, daylight, no displays and no inference. Timing ranges overlapped. Triangle counts alone cannot establish GPU time or energy savings.

### What changed

- The desk and chair still supply full-resolution depth, normals and shadows. For the two camera passes, a triangle is omitted only when all three vertices are outside the same viewing plane with a safety margin. In Head POV the viewer rotates around a fixed eye point. The extra margin covers the maximum distance each vertex can move in camera space over a 10° turn. Larger turns rebuild the list before drawing. Orbit uses its own complete cutaway.
- The face, body and hair now share one set of 107 joint matrices. Packaging verifies the original joints and inverse binds before combining them. Index storage fell from 32 to 16 bits with an overflow check and a comparison of every expanded index to the source. The model fell another 252,056 bytes, to 9,417,116. The face uses two sets of expression textures instead of ten. All ten materials still draw, with transparent layers kept separate from opaque shadow casters.
- The server compares validated JPEG bytes within a single display session. An exact repeat sends a four-byte keepalive to each connected page. The most recent image stays available for reconnects and slow readers. Blanking still clears it immediately. A moving game can change every frame, so the timing test alternates distinct images. The browser uses the incoming bytes directly for complete packets and reuses a bounded buffer for split packets. The JPEG decoder, capture resolution, compression, display limit and WebRTC settings are unchanged.

### Rejected experiments

- On 120 moving synthetic camera inputs, switching both MediaPipe models to GPU reduced average worker round-trip time from 29.2 to 19.6 ms in one trial. Blink and mouth outputs differed by up to 0.045 and 0.037 respectively. Hand values also varied between repeated CPU runs. There was no independent evidence of equal accuracy, so the CPU models, input path and sampling schedule remain unchanged from the first pass.
- The browser’s bitmap renderer raised CPU use and lowered two-hand throughput in a trial with two displays. Transferring a rendered 1080p image between pages also cost about 4 ms per frame on the sending thread in a separate test. Both experiments were discarded. The controller still sends only numeric scene data, and the output still needs explicit permission for each display.

### Second-pass verification

All 14 avatar PNGs and 20 additional room frames matched the original reference bytes. The new clip-space check compared the full desk index to the submitted triangles in 27 camera orientations, including turns across the reuse threshold. It found no missing potentially visible triangles or reordering. Twelve automated display tests passed, including fragmented and combined packets, repeat frames, backpressure, reconnects, malformed data and withdrawal. Native tests and the two-display relay passed with generated patches only.

In the isolated Electron share, the local WebRTC receiver decoded 1920 × 1080 at 59.6 fps still and 59.9 fps in motion. Both 3.3-second samples reported zero dropped frames and no resolution changes. No physical webcam or live call was used. These results apply to the tested fixtures and local network path.

Run `node benchmark.mjs --displays` from [Source](Source/README.md#performance-checks) after packaging to reproduce the paired-window test. Supply another app path to compare builds.

## First pass against the original build

Both windows were ready in **873 ms** compared with **1,112 ms** originally, a 21% shorter wait. Each cell below gives the original and optimized medians. Two-hand Hz counts poses with both hands detected per second.

| 1080p scenario | Scene fps | CPU % | RSS MiB | Two-hand Hz |
| --- | ---: | ---: | ---: | ---: |
| Demo | 30.0 → 30.0 | 28.9 → 23.2 | 1501.1 → 1335.2 | Off |
| Tracking, front | 59.9 → 59.9 | 130.5 → 128.7 | 1868.7 → 1766.6 | 28.5 → 29.5 |
| Tracking, Head POV | 59.9 → 59.9 | 115.2 → 115.8 | 2147.1 → 1984.1 | 29.0 → 29.7 |
| Minimized, Head POV | 60.0 → 60.0 | 116.0 → 111.8 | 2161.1 → 1998.5 | 29.0 → 28.7 |
| Minimized, front | 59.9 → 59.9 | 128.2 → 115.4 | 2165.0 → 2006.2 | 28.5 → 27.7 |

Summed RSS fell by 102–166 MiB. Demo CPU fell by 20% and minimized front CPU by 10%. With tracking and a visible preview, CPU was effectively flat. Front fell by 1.4% and Head POV rose by 0.5%. The active tracker is a substantial part of the remaining load. A 76% reduction in front-view draw calls does not imply a comparable reduction in GPU time or CPU use.

Two-hand detection rates improved in the visible windows. With controls minimized, the medians were 0.3–0.8 Hz lower and varied across runs. In a separate check, Chrome played a generated 640 × 480, 30 fps Y4M file through its simulated camera. The optimized build returned 29.7 two-hand poses per second in both minimized views, compared with 30.0 in Head POV and 27.0 in front originally. This single check used a different input path and ran alongside other tests. It cannot establish identical timing on a physical webcam.

The table uses medians from five runs per build on an Apple M5 Pro, macOS 26.5.1, Chrome 159 with Metal. Both builds use the same source assets. The original is commit `862c78a`. Baseline runs were interleaved with development builds, then the final build was measured separately. System load and browser scheduling can affect timing. Each session used a new browser profile with both pages open. Each scenario warmed for one second and sampled four seconds. Startup runs from navigation until the controller reports its first acknowledged frame. Chrome launch and camera initialization are outside that interval.

CPU sums process CPU time, where 100% means one full core. RSS sums resident process memory and may double-count shared pages. The numbers include the test video generator, renderer instrumentation and actual offline MediaPipe inference on synthetic input. They exclude Discord, live display capture and the video encoder. Scene fps counts output acknowledgements. The receiver test measures decoded video separately. The minimized rows use the same preview signal as the plugin. The original kept drawing both windows. Small differences within run-to-run variation are inconclusive. There was no direct GPU time, battery or power measurement.

## Where the work went

- Direct comparisons verified all 17 base maps, joint assignments, skin weights, inverse bind matrices, expression deltas and triangle order. The original VRM contains 83 hair primitives. Five runs of adjacent matching materials can draw the same triangles in the same order. Four body primitives also share a material. Packaging keeps all 39,548 avatar triangles, the complete skin and skeleton, the original color textures and the five expression channels already driven by RoomCast. Unused VRM presets, thumbnail, maps and unused facial channels stay in the original authoring file. Runtime model size fell from 19,342,280 to 9,669,172 bytes.
- In the front view, one renderer submits 50 draws instead of 212 including shadows, with 319,840 triangles in both cases. Head POV already hid most of the avatar and went from 15 to 13 draws with 248,494 triangles. The private window submits zero 3D draws when minimized. It continues to solve motion, publish packets and process display withdrawals. The isolated renderer remains responsible for the share.
- Immutable image bitmaps in the paired windows are released after GPU upload. The full 8192 × 4096 panorama, original screen textures, filters, antialiasing and shadow settings remain intact. Standalone mode retains its normal sources for context recovery. Orbit now keeps 230,631 shared room vertices instead of expanding them into 1,015,560 vertex records. The desk depth mesh uses 16-bit indices when the vertex count fits.
- The dark-room light meter avoids reading unchanged native canvases while retaining its original sample clock, smoothing and immediate withdrawal. Video sources still follow the original sampling path.
- An early camera callback could skip a full interval, especially when the private canvas stopped drawing. A single timer rechecks the latest frame at the deadline. While minimized, the existing scene clock also checks for a fresh frame if the compositor misses a callback. Only one inference may be in flight. The face and hand models, camera request, active and idle inference policy, finger mapping, wrist rotation and 94-number packet validation are unchanged.

## Quality checks

- All 14 deterministic avatar PNGs matched byte for byte. These cover gaze, glints, expressions, raised fingers, palm orientation, keyboard and mouse contact. Another 20 deterministic renders matched across all eight angles, day and dark, with two generated screen textures and return visits to Head POV and front. The front and Head POV comparisons used 4K. Matching frames establish parity for these fixtures only.
- With two published fixture displays and Prefer Clarity, the local WebRTC receiver decoded 1920 × 1080 at 59.6 fps at rest and 60 fps in motion. It reported 0 dropped frames across the two 3.3-second samples. No live Discord call was placed.
- The restricted native relay test verified two simultaneous physical displays using only generated color patches, at 1392 × 900 and 1440 × 810. Preview isolation, publication, hiding and stopping passed. No personal screen content or physical webcam was used.
- The offline checks covered hand crossing, independent curls, rotating palms, occlusion, recentering, early callbacks, a busy inference worker, shutdown, display loss, audio opt-in and renderer isolation. The Electron fixture dispatches minimize and restore events to the plugin while tracing private draws and tracking the output. It does not operate the macOS Dock.

## Remaining cost

Face and hand inference, high-resolution sampling, shadows and encoding still require work. The measurements give no basis for lowering the camera rate, skipping hand detections, downscaling monitors or changing the clarity preference. Real call quality still depends on the encoder, network and receiver.

To reproduce the timing comparison, build both versions separately and run [the benchmark](Source/benchmark.mjs) from the updated Source directory with the path to each app. See the [measurement notes](Source/README.md#performance-checks) and [offline share checks](Equibop/README.md#local-files).
