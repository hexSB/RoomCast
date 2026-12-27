// node tracker-tests/smoke.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = new URL('../', import.meta.url);
const { outputFiles } = await build({
  entryPoints: [new URL('tracking.js', root).pathname],
  bundle: true, format: 'iife', globalName: 'localTracking', write: false,
});
const visits = [];
let missingModel = false;
const server = createServer(async (request, response) => {
  const path = request.url;
  const ext = extname(path);
  const mime = { '.js': 'application/javascript', '.wasm': 'application/wasm', '.task': 'application/octet-stream' };
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; media-src 'self' blob:");
  response.setHeader('Permissions-Policy', 'camera=(), microphone=()');
  response.setHeader('Content-Type', mime[ext] || 'text/html');
  visits.push(path);
  try {
    if (path === '/') return response.end('<script src="/tracker-tests/fixture.js"></script><script src="/app.js"></script>');
    if (path === '/app.js') return response.end(outputFiles[0].contents);
    if (missingModel && path === '/tracker/face_landmarker.task') return response.writeHead(404).end();
    if (path !== '/tracker-tests/fixture.js' && !/^\/tracker\/(wasm\/)?[a-z_.]+$/.test(path)) throw Error();
    response.end(await readFile(new URL(path.slice(1), root)));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ permissions: [] });
  const offsite = [], errors = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) {
      offsite.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => {
    if (msg.type() === 'error' || process.env.VERBOSE) console.log(msg.text());
  });
  await page.goto(origin);
  await page.evaluate(() => {
    window.events = [];
    window.poses = [];
    window.times = [];
    window.tracker = localTracking.createTracker({
      onStatus(state, message) { events.push(state); console.log(state, message ?? ''); },
      onPose(pose) { poses.push(pose); times.push(performance.now()); },
    });
  });
  assert.equal(await page.evaluate(() => requests.length), 0);
  await page.evaluate(() => tracker.start('mock-id'));
  assert.deepEqual(await page.evaluate(() => events), ['loading', 'searching']);
  assert.ok(visits.includes('/tracker/face_landmarker.task'));
  assert.ok(visits.includes('/tracker/hand_landmarker.task'));
  assert.ok(visits.some(path => path.endsWith('.wasm')));
  assert.equal(await page.evaluate(() => requests[0].video.deviceId.exact), 'mock-id');
  assert.equal(await page.evaluate(() => requests[0].audio), false);
  assert.equal(await page.locator('video').count(), 0);
  await page.evaluate(() => { settings.visible = true; });
  await page.waitForFunction(() => poses.length >= 5, null, { timeout: 5000 });
  console.log('synthetic face', await page.evaluate(() => poses.at(-1)));
  await page.evaluate(() => Object.assign(settings, { left: true, right: true, speak: true, wink: true }));
  await page.waitForFunction(() => {
    const p = poses.at(-1);
    return p.leftHand?.x < -.08 && p.rightHand?.x > .08 &&
      [p.leftHand, p.rightHand].every(h => h.axes?.back.length === 3 && h.axes.across.length === 3 && h.fingers?.length === 6 && h.fingers.every(n => n >= 0 && n <= 1)) &&
      p.leftHand.y > 1.1 && p.rightHand.y > 1.1 &&
      p.blinkL > p.blinkR + .1 && p.mouth > .04;
  }, null, { timeout: 4000 });
  console.log('hand test', await page.evaluate(() => poses.at(-1)));
  const first = await page.evaluate(() => poses.length);
  for (const [turn, lookUp, field, sign] of [[1, 0, 'yaw', 1], [-1, 0, 'yaw', -1],
    [0, 1, 'pitch', 1], [0, -1, 'pitch', -1]]) {
    await page.evaluate(v => Object.assign(settings, v), { turn, lookUp, speak: false, wink: false });
    await page.waitForFunction(([field, sign]) => poses.at(-1)[field] * sign > .075, [field, sign], { timeout: 4000 });
  }
  await page.waitForFunction(i => poses.length >= i + 24, first, { timeout: 5500 });
  const stats = await page.evaluate(i => {
    const sample = poses.slice(i, i + 24);
    const wrist = sample.map(p => p.rightHand?.x).filter(Number.isFinite);
    return {
      poseRate: Math.round(23000 / (times[i + 23] - times[i])),
      handUpdates: new Set(wrist).size,
      driftMm: Math.round(1000 * (Math.max(...wrist) - Math.min(...wrist))),
    };
  }, first);
  assert.ok(stats.handUpdates >= 3 && stats.driftMm < 25);
  console.log('head turns with stationary palms, 24 poses', stats);
  const initial = await page.evaluate(() => poses.at(-1).rightHand.axes.back[0]);
  await page.evaluate(() => { settings.handTurn = .45; });
  await page.waitForFunction(x => poses.at(-1).rightHand?.axes?.back[0] > x + .22,
    initial, { timeout: 4000 });
  console.log('PASS MediaPipe follows a rotated synthetic palm');
  await page.evaluate(() => { settings.handTurn = 0; tracker.setHands(false); });
  await page.waitForFunction(() => !poses.at(-1).leftHand && !poses.at(-1).rightHand);
  await page.evaluate(() => {
    Object.assign(settings, { lookUp: 0, leftAt: { x: 110, y: 237 }, rightAt: { x: 530, y: 237 } });
    tracker.setHands(true);
  });
  await page.waitForFunction(() => poses.at(-1).leftHand?.x > .12 && poses.at(-1).rightHand?.x < -.12, null, { timeout: 4000 });
  await page.evaluate(() => { settings.left = false; });
  await page.waitForFunction(() => !poses.at(-1).leftHand && poses.at(-1).rightHand?.x < -.12, null, { timeout: 4000 });
  await page.evaluate(() => Object.assign(settings, { right: false, leftAt: null, rightAt: null }));
  await page.evaluate(() => { settings.angle = .29; settings.x = 45; });
  await page.waitForFunction(() => poses.at(-1).roll > .18 && poses.at(-1).leanX < -.02, null, { timeout: 4000 });
  console.log('rotated and moved', await page.evaluate(() => poses.at(-1)));
  await page.evaluate(() => tracker.recenter());
  await page.waitForFunction(() => Math.abs(poses.at(-1).roll) < .02 && Math.abs(poses.at(-1).leanX) < .01);
  await page.evaluate(() => { settings.visible = false; tracker.setHands(false); });
  await page.waitForFunction(() => events.at(-1) === 'searching');
  await page.evaluate(() => tracker.stop());
  assert.equal(await page.evaluate(() => cameras.at(-1).readyState), 'ended');
  await page.evaluate(() => { mode = 'deny'; });
  await assert.rejects(page.evaluate(() => tracker.start()), /Allow camera access/);
  await page.evaluate(() => {
    mode = 'wait';
    window.pending = tracker.start().catch(e => e.name);
    tracker.stop();
    resolvePermission();
  });
  assert.equal(await page.evaluate(() => pending), 'AbortError');
  await page.waitForFunction(() => cameras.every(track => track.readyState === 'ended'));
  const before = visits.filter(path => path.endsWith('hand_landmarker.task')).length;
  await page.evaluate(() => {
    // Simulate the compositor suspending video callbacks in the background.
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
    mode = 'canvas';
    settings.visible = true;
    return tracker.start();
  });
  await page.waitForFunction(() => events.at(-1) === 'tracking');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true });
    settings.angle = -.08;
  });
  await page.waitForFunction(() => poses.at(-1).roll < -.2, null, { timeout: 4000 });
  assert.equal(visits.filter(path => path.endsWith('hand_landmarker.task')).length, before);
  await page.evaluate(() => { settings.right = true; tracker.setHands(true); });
  await page.waitForFunction(() => poses.at(-1).rightHand && !poses.at(-1).leftHand, null, { timeout: 4000 });
  assert.ok(visits.filter(path => path.endsWith('hand_landmarker.task')).length > before);
  await page.evaluate(() => cameras.at(-1).dispatchEvent(new Event('ended')));
  assert.equal(await page.evaluate(() => events.at(-1)), 'error');
  assert.ok(await page.evaluate(() => cameras.every(track => track.readyState === 'ended')));
  missingModel = true;
  await assert.rejects(page.evaluate(() => tracker.start()), /face tracking could not start/);
  assert.ok(await page.evaluate(() => cameras.every(track => track.readyState === 'ended')));
  missingModel = false;
  await page.evaluate(() => tracker.start());
  await page.waitForFunction(() => events.at(-1) === 'tracking');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  assert.ok(await page.evaluate(() => events.at(-1) === 'stopped' && cameras.every(track => track.readyState === 'ended')));

  // Independently verify the bundled model's handedness convention, before
  // any avatar transforms or screen-position heuristics. Input is unmirrored.
  const labels = await page.evaluate(async () => {
    window.exports = {};
    await import('/tracker/vision_bundle.js');
    const { FilesetResolver, HandLandmarker } = window.exports;
    const files = await FilesetResolver.forVisionTasks('/tracker/wasm');
    const hand = await HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/tracker/hand_landmarker.task' }, runningMode: 'IMAGE', numHands: 1,
    });
    Object.assign(settings, { x: 0, angle: 0 });
    try {
      return [true, false].flatMap(right => [110, 530].map(x => {
        Object.assign(settings, { left: !right, right, leftAt: { x, y: 237 }, rightAt: { x, y: 237 } });
        draw();
        const { categoryName, score } = hand.detect(source).handedness[0][0];
        return { x, categoryName, score };
      }));
    } finally {
      hand.close();
    }
  });
  assert.deepEqual(labels.map(p => p.categoryName), ['Right', 'Right', 'Left', 'Left']);
  assert.ok(labels.every(p => p.score > .7));
  console.log('raw model handedness on each side', labels);
  assert.deepEqual(errors, []);
  assert.deepEqual(offsite, []);
  console.log('PASS', await page.evaluate(() => ({ events, poses: poses.length })));
} finally {
  await browser?.close();
  server.close();
}
