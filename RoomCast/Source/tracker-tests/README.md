# Tracker checks

From the source directory with the project npm dependencies and Chrome installed, run

    node tracker-tests/pose.mjs
    node tracker-tests/smoke.mjs
    node tracker-tests/cadence.mjs
    node tracker-tests/native.mjs

The first checks POV direction for level and tilted cameras, expression ranges, calibration, crossing hands, changing detection order, occlusions and correction of an initially wrong left/right identity. It verifies that moving the head does not shift a stationary palm.

The second builds the tracker into memory and exercises both bundled landmark models on loopback with a synthetic canvas stream. The test server disables access to physical cameras and microphones via Permissions Policy. A generated face turns, looks up and down, moves, winks, opens its mouth, raises both hands and disappears. The test also runs the actual hand model directly on each drawn palm on both sides of the frame to check the raw handedness labels. Reported update rates are observations on that machine, outside the full renderer.

The browser check also covers hand toggling, a selected camera ID, recovery after permission denial, cancellation during a permission request, interrupted hardware, a missing model, page hide and restart. It simulates a background window by withholding video frame callbacks and overriding the hidden flag. No real call or hardware is exercised.

The cadence check drives the camera scheduler with a fake clock. It verifies that early arrivals are sampled at the deadline, a busy worker sees only the newest frame and stopping cancels pending callbacks.

The native check drives the route used inside RoomCast.exe with a fake host and camera. [tracker-test.cpp](../../Windows/tracker-test.cpp) and [tracker-test.mjs](../../Windows/tracker-test.mjs) compare the native library with the browser runtime on Windows, frame by frame.

To see how well the graphics chip tracks hands in your own clips on a Mac, run

    node tracker-tests/hands-bench.mjs <folder of videos>

It needs ffmpeg and the Xcode command line tools and never opens a camera. For each clip it prints how often one and two hands were found, how often a hand vanished for up to half a second, the left/right changes and the time per picture. Run it from another checkout to compare versions. It has no reference: a wrongly found hand counts as found, so look at the clip too.

Set VERBOSE=1 for browser diagnostics. TensorFlow Lite prints an informational message about XNNPACK when each model starts.
