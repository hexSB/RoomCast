import './tracker/pose.js';
import { openMacTracker } from './mac-tracker.js';
// A session owns the camera and inference. Nothing starts until start().
// RoomCast.exe runs the same models natively and shares a buffer for the pixels.
// The Mac runs them natively only on the graphics chip, and otherwise in a worker.
const webview = window.chrome?.webview;
let pixels;
webview?.addEventListener('sharedbufferreceived', event => {
  if (event.additionalData?.name === 'webcam') pixels = new Uint8Array(event.getBuffer());
});
const roomCamera = device => /^(OBS Virtual|RoomCast) Camera/.test(device?.label);
async function listDevices() {
  const devices = await navigator.mediaDevices?.enumerateDevices?.();
  return devices?.filter(device => device.kind === 'videoinput' && !roomCamera(device)) || [];
}

export function createTracker({ onPose, onStatus, onNoGPU }) {
  let session = null;
  let hands = true;
  let gpu = false;
  let swapping = false; // The last result of the old tracker can still arrive.
  let told = false;

  function release(s) {
    session = null;
    clearTimeout(s.timer);
    clearTimeout(s.lostTimer);
    clearTimeout(s.due);
    if (s.vfc != null) s.video.cancelVideoFrameCallback(s.vfc);
    clearTimeout(s.watchdog);
    window.removeEventListener('pagehide', stop);
    s.worker?.terminate();
    if (s.mac) {
      s.mac.close();
      s.done?.();
    }
    if (s.receive) {
      webview.removeEventListener('message', s.receive);
      webview.postMessage({ type: 'track-stop' });
      s.done?.(); // Lets the feed close the frame it is waiting on.
    }
    s.reader?.cancel().catch(() => {});
    s.stream?.getTracks().forEach(track => {
      track.onended = null;
      track.stop();
    });
    s.video.pause();
    s.video.srcObject = null;
  }

  function stop() {
    if (!session) return;
    const s = session;
    release(s);
    s.reject(new DOMException('Camera start cancelled.', 'AbortError'));
    onStatus('stopped');
  }

  function fail(s, error) {
    if (session !== s) return;
    release(s);
    const message = {
      NotAllowedError: 'Allow camera access in this browser and in system settings, then retry.',
      NotFoundError: 'No camera found. Connect a camera and retry.',
      NotReadableError: 'Camera unavailable. Close other apps using it and retry.',
      OverconstrainedError: 'The selected camera is unavailable. Pick a different camera.',
    }[error.name] || error.message || 'Camera tracking failed. Try restarting the camera.';
    s.reject(new Error(message));
    onStatus('error', message);
  }

  // Transfer only the most recent frame. Never queue behind slow inference.
  function capture(s, now) {
    const { video } = s;
    if (video.readyState < 2 || video.currentTime === s.frame) return;
    if (s.busy) {
      s.pending = true;
      return;
    }
    // Compositor callbacks can arrive early, especially without a visible
    // preview. Recheck the newest frame at the deadline instead of losing
    // a camera interval. Never buffer a bitmap or start a second inference.
    if (now + 5 < s.next) {
      s.due ??= setTimeout(() => {
        s.due = null;
        if (session === s) capture(s, performance.now());
      }, s.next - now);
      return;
    }
    clearTimeout(s.due);
    s.due = null;
    s.frame = video.currentTime;
    s.busy = true;
    const interval = 1000 / 30;
    s.next = (now - s.next > interval ? now : s.next) + interval;
    createImageBitmap(video).then(bitmap => {
      if (session !== s) return bitmap.close();
      try {
        s.worker.postMessage({ type: 'frame', bitmap, now }, [bitmap]);
      } catch (error) {
        bitmap.close();
        throw error;
      }
    }).catch(error => fail(s, error));
  }

  function schedule(s) {
    let lastCallback = -Infinity;
    const frame = () => {
      if (session !== s) return;
      lastCallback = performance.now();
      capture(s, lastCallback);
      s.vfc = s.video.requestVideoFrameCallback(frame);
    };
    if (s.video.requestVideoFrameCallback) frame();

    // The window being shared can sit behind another app. Some browsers
    // stop delivering compositor callbacks while camera frames still arrive.
    const watch = () => {
      if (session !== s) return;
      const now = performance.now();
      const polling = document.hidden || now - lastCallback > 110;
      if (polling) capture(s, now);
      s.watchdog = setTimeout(watch, polling ? 33 : 120);
    };
    watch();
  }

  function show(s, pose) {
    if (!pose) return;
    if (!s.tracking) {
      s.tracking = true;
      onStatus('tracking');
    }
    clearTimeout(s.lostTimer);
    s.lostTimer = setTimeout(() => {
      s.tracking = false;
      onStatus('searching');
    }, 450);
    if (!hands) pose.leftHand = pose.rightHand = null;
    onPose(pose);
  }

  function openNative(s) {
    s.mapper = createPoseMapper();
    const receive = ({ data }) => {
      if (session !== s) return;
      if (data?.type === 'track-error') fail(s, new Error(data.message));
      if (data?.type === 'track-ready') swapping = false;
      if (data?.type === 'track-ready' && !s.ready) {
        s.ready = true;
        begin(s);
      }
      // A stopped session can still have one result on its way.
      if (data?.type === 'track-result' && data.now === s.now) {
        s.done();
        if (gpu && !data.gpu && !told && !swapping) {
          told = true;
          onNoGPU();
        }
        show(s, s.mapper.measure(data.face, data.hands, data.width, data.height, data.now));
      }
    };
    if (!webview) {
      s.mac = openMacTracker(receive, () => {
        // Go on with the same camera in the worker.
        if (session !== s) return;
        s.mac.close();
        s.mac = s.mapper = null;
        s.ready = false;
        s.reader?.cancel().catch(() => {});
        s.done?.();
        onNoGPU();
        openWorker(s).catch(error => fail(s, error));
      });
      s.ready = true;
      return begin(s);
    }
    s.receive = receive;
    webview.addEventListener('message', s.receive);
    webview.postMessage({ type: 'track-start', hands, gpu });
  }

  // Read camera frames directly. While one is tracked only the newest is kept.
  async function feed(s) {
    const { mac } = s;
    const reader = s.reader = new MediaStreamTrackProcessor({ track: s.stream.getVideoTracks()[0] }).readable.getReader();
    const interval = 1000 / 30;
    let next = 0;
    while (session === s && s.mac === mac) {
      const { value: frame, done } = await reader.read();
      if (done) return;
      try {
        const at = frame.timestamp / 1000;
        if (session !== s || at + 12 < next) continue;
        next = (at - next > interval ? at : next) + interval;
        const { width, height } = frame.visibleRect;
        const now = Math.round(performance.now());
        await frame.copyTo(mac ? mac.pixels(width, height) : pixels, { format: 'RGBA' });
        if (session !== s || s.mac !== mac) return;
        const result = new Promise(resolve => { s.done = resolve; });
        s.now = now;
        if (mac) mac.frame(now, width, height, hands);
        else webview.postMessage({ type: 'track-frame', now, width, height });
        await result;
      } finally {
        frame.close();
      }
    }
  }

  async function open(s, deviceId) {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext)
      throw new Error('Open the app on localhost in a browser with camera access.');
    if (!window.Worker || !window.createImageBitmap || !window.OffscreenCanvas)
      throw new Error('This browser lacks local tracking support. Try a current version of Chrome.');

    const request = id => navigator.mediaDevices.getUserMedia({
      video: {
        ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
        // Wide, so raised hands stay in the picture. A 4:3 camera keeps its own format instead of a cut one.
        width: { ideal: 640 }, height: { ideal: 360 }, resizeMode: 'none', frameRate: { ideal: 30 },
      },
      audio: false,
    });
    let stream = await request(deviceId);
    // Chrome may default to the camera RoomCast sends to. Track a real webcam instead.
    if (roomCamera(stream.getVideoTracks()[0])) {
      stream.getTracks().forEach(track => track.stop());
      const [webcam] = await listDevices();
      if (!webcam) throw new Error('Connect a webcam to move the avatar.');
      stream = await request(webcam.deviceId);
    }
    // The browser permission prompt can outlive this session.
    if (session !== s) return stream.getTracks().forEach(track => track.stop());
    s.stream = stream;
    for (const track of stream.getVideoTracks()) {
      track.onended = () => fail(s, new Error('Camera disconnected. Reconnect it and retry.'));
    }
    s.timer = setTimeout(() => fail(s, new Error('Camera or local models took too long to start.')), 20000);

    if (webview || gpu) return openNative(s);
    return openWorker(s);
  }

  async function openWorker(s) {
    const worker = s.worker = new Worker(new URL('./tracker/worker.js', document.baseURI));
    worker.onerror = () => fail(s, new Error('Could not load the local tracking worker.'));
    worker.onmessage = ({ data }) => {
      if (session !== s) return;
      if (data.type === 'error') return fail(s, new Error(data.message));
      if (data.type === 'ready') {
        s.ready = true;
        begin(s);
      }
      if (data.type === 'result') {
        s.busy = false;
        // If another decoded frame arrived during inference, sample the newest
        // one now instead of waiting a whole extra camera interval.
        if (s.pending) {
          s.pending = false;
          capture(s, performance.now());
        }
        show(s, data.pose);
      }
    };
    worker.postMessage({ type: 'init', hands });

    // Detached, silent video. Only the local worker ever receives the pixels.
    s.video.muted = true;
    s.video.playsInline = true;
    s.video.srcObject = s.stream;
    await s.video.play();
    s.playing = true;
    begin(s);
  }

  function begin(s) {
    if (session !== s || !s.ready || !(s.mapper || s.playing)) return;
    clearTimeout(s.timer);
    onStatus('searching');
    if (s.mapper) feed(s).catch(error => fail(s, error));
    else schedule(s);
    s.resolve();
  }

  return {
    start(deviceId) {
      stop();
      return new Promise((resolve, reject) => {
        const s = session = { video: document.createElement('video'), resolve, reject, next: 0 };
        window.addEventListener('pagehide', stop);
        onStatus('loading');
        open(s, deviceId).catch(error => fail(s, error));
      });
    },
    stop,
    // Without private canvas draws the compositor can miss individual
    // callbacks. Use the existing scene clock to check for a fresh frame.
    poll(now) {
      if (session?.playing && session.ready && now >= session.next) capture(session, now);
    },
    recenter() {
      session?.worker?.postMessage({ type: 'recenter' });
      session?.mapper?.reset();
    },
    setHands(enabled) {
      hands = !!enabled;
      session?.worker?.postMessage({ type: 'hands', hands });
      if (session?.mapper) {
        session.mapper.clearHands();
        webview?.postMessage({ type: 'track-hands', hands });
      }
    },
    // On Windows starting again swaps the tracker under a running session. The center stays.
    // On the Mac it applies to the next start.
    setGPU(enabled) {
      gpu = !!enabled;
      told = false;
      swapping = !!(webview && session?.mapper);
      if (swapping) webview.postMessage({ type: 'track-start', hands, gpu });
    },
    listDevices,
  };
}
