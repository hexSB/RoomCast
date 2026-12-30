// Classic worker so MediaPipe can load the local Emscripten runtime via importScripts.
self.exports = {};
importScripts('./vision_bundle.js', './pose.js');

(() => {
  const { FaceLandmarker, HandLandmarker, FilesetResolver } = self.exports;
  const mapper = createPoseMapper();
  let face, hand, files, useHands, loadingHands;
  let lastCheck = -Infinity, faceAt = -Infinity, activeUntil = 0, inferenceMs = 16;

  function postError(message) {
    self.postMessage({ type: 'error', message });
  }

  async function loadHands() {
    if (!useHands || hand || loadingHands || !face) return;
    loadingHands = true;
    try {
      hand = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: './hand_landmarker.task' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandPresenceConfidence: .3, // Fast hands blur.
      });
    } catch {
      postError('Hand tracking could not start. Turn hands off and retry.');
    } finally {
      loadingHands = false;
    }
  }

  async function init() {
    files = await FilesetResolver.forVisionTasks('./wasm');
    face = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: './face_landmarker.task' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    await loadHands();
    self.postMessage({ type: 'ready' });
  }

  function analyze(bitmap, now) {
    try {
      const start = performance.now();
      const result = face.detectForVideo(bitmap, now);
      let hands;
      // A hand in front of the face hides it, so hands go on for a while without one.
      if (result.faceLandmarks.length) faceAt = now;
      if (now - faceAt > 2000 || !useHands || !hand) {
        hands = null;
        lastCheck = -Infinity;
      } else {
        // Search at low cost while hands are absent. Once visible, sample
        // every face frame while the combined work can sustain 24 Hz.
        const gap = now > activeUntil ? 76 : inferenceMs <= 42 ? 0 : Math.min(75, inferenceMs * 1.3);
        if (now - lastCheck >= gap) {
          lastCheck = now;
          hands = hand.detectForVideo(bitmap, now);
          if (hands.landmarks.length) activeUntil = now + 300;
          inferenceMs += (Math.min(80, performance.now() - start) - inferenceMs) * .18;
        }
      }
      const pose = mapper.measure(result, hands, bitmap.width, bitmap.height, now);
      self.postMessage({ type: 'result', pose });
    } catch {
      postError('Local landmark tracking stopped. Restart the camera to retry.');
    } finally {
      bitmap.close();
    }
  }

  self.onmessage = ({ data }) => {
    switch (data.type) {
      case 'init':
        useHands = data.hands;
        init().catch(() => postError('Local face tracking could not start. Check WebGL and the model files.'));
        break;
      case 'frame':
        analyze(data.bitmap, data.now);
        break;
      case 'recenter':
        mapper.reset();
        lastCheck = -Infinity;
        break;
      case 'hands':
        useHands = data.hands;
        mapper.clearHands();
        lastCheck = -Infinity;
        loadHands();
        break;
    }
  };
})();
