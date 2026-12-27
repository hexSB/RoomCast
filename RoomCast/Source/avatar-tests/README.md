# Avatar checks

Run from the task workspace with Three.js, esbuild, Playwright and local Chrome available.

- `node avatar-tests/stats.cjs` builds the avatar and exercises 360 animated poses. It checks finite positions and normals on construction and at 30-frame intervals, and prints geometry and timing totals.
- `node avatar-tests/export.cjs` exports the posed avatar to GLB in memory, imports it again in Chrome, checks finite vertex attributes and expected bounds, and reports the fingertip heights.
- `node avatar-tests/check.cjs face angle rear side back body hands wave wink down up near raise lower` renders the named local WebGL views. These isolated renders use a plain desk proxy and test lights. The room renders are separate.

The motion tests use programmatically supplied pose values. They require no camera or network connection.

## Desk movement

- `node avatar-tests/motion.cjs` runs the 704-frame generated activity test and separately checks typing pulses at 24, 30 and 60 fps. It checks fingertip travel, desk height, microphone clearance, mouse travel over the rotated pad, gestures, the disabled-input path, and the vertex count against the ambient occlusion bake.
- `node avatar-tests/inspect-arm.cjs` prints fingertip measurements in millimetres. Mouse measurements are local to the mouse, and keyboard measurements are in chair space.
- `ROOMCAST_STUDIO=/path/to/Studio node avatar-tests/desk-check.cjs` renders the moving mouse and room cutaway in Chrome from local GLBs, using generated activity. The browser test intercepts requests locally. It accepts optional view names such as `rest reach typing` after the script path.

## Articulated rig

Run `node avatar-tests/skeleton.cjs` from the task workspace. It checks the original mesh traversal and index signature, moves through 510 pointer positions, and measures a diagonal reach at 24, 30, 60 and 120 fps. It also checks head orientation and palm contact across a 480-frame gesture and lean sequence. A second avatar updates only at nine checkpoints and must reproduce the same positions, transforms and normals as the continuously updated avatar.
