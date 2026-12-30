// Exercise projection, identity and calibration separately from browser timing.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { Matrix4, Euler, Vector3 } from 'three';

const code = await readFile(new URL('../tracker/pose.js', import.meta.url), 'utf8');
const mapper = runInNewContext(code + '\ncreatePoseMapper()');
const rotate = (pitch, yaw, roll) => new Matrix4().makeRotationFromEuler(new Euler(pitch, yaw, roll, 'YXZ'));
const camera = rotate(-.19, .23, -.15).setPosition(2, -3, -63);
const raw = new Matrix4().setPosition(0, 0, -60);
const face = [];
face[10] = { x: .5, y: .25 };
face[152] = { x: .5, y: .75 };
face[234] = { x: .35, y: .5 };
face[454] = { x: .65, y: .5 };
const measure = (matrix, hands = null, time = 0, points = face) => mapper.measure({
  faceLandmarks: [points],
  facialTransformationMatrixes: [{ data: matrix.elements }],
  faceBlendshapes: [{ categories: [
    { categoryName: 'eyeBlinkRight', score: .98 },
    { categoryName: 'eyeLookOutLeft', score: .5 },
    { categoryName: 'eyeLookDownLeft', score: .4 },
    { categoryName: 'eyeLookOutRight', score: 1 },
    { categoryName: 'eyeSquintLeft', score: .5 },
    { categoryName: 'jawOpen', score: .9 },
    { categoryName: 'mouthSmileRight', score: .8 },
    { categoryName: 'mouthSmileLeft', score: .8 },
    { categoryName: 'browInnerUp', score: .5 },
  ] }],
}, hands, 640, 480, time);

function expectPose(pose, target, tolerance = 1e-6) {
  for (const [name, value] of Object.entries(target)) if (typeof value === "number")
    assert.ok(Math.abs(pose[name] - value) < tolerance, name + ' = ' + pose[name] + ', expected ' + value);
}

const zero = { pitch: 0, yaw: 0, roll: 0, leanX: 0, leanZ: 0 };
assert.equal(mapper.measure({ faceLandmarks: [] }), null);
expectPose(measure(camera), zero);
const movement = rotate(-.31, -.51, -.24).setPosition(-7, 0, -10);
const current = camera.clone().multiply(movement);
expectPose(measure(current), {
  yaw: -.51, pitch: .31, roll: .24, leanX: .07, leanZ: .1,
  gazeYaw: .18, gazePitch: -.104, blinkL: .11, blinkR: 1, mouth: 1, smile: 1, brow: .35,
});
mapper.reset();
expectPose(measure(current), zero);
assert.equal(measure(current.clone().setPosition(NaN, 0, 0)), null);
assert.equal(measure(new Matrix4().makeScale(0, 0, 0)), null);

// An unmirrored camera sees the nose travel right when the user turns left.
// Project actual camera-space forward and up vectors into the POV basis.
for (const mount of [raw, camera]) {
  mapper.reset();
  measure(mount);
  for (const trace of [rotate(0, .65, 0), rotate(-.3, 0, 0), rotate(0, 0, -.25), rotate(.31, -.44, .2)]) {
    const { pitch, yaw, roll } = measure(mount.clone().multiply(trace));
    const pov = rotate(pitch, yaw, roll);
    for (const vector of [new Vector3(0, 0, 1), new Vector3(0, 1, 0)]) {
      const expected = vector.clone().applyMatrix4(trace).multiply(new Vector3(-1, 1, -1));
      const actual = vector.multiply(new Vector3(-1, 1, -1)).applyMatrix4(pov);
      assert.ok(actual.distanceTo(expected) < 1e-6);
    }
  }
}
console.log('PASS tilted and level camera calibration, forward/up POV vectors, expression ranges and recenter');

const px = 240 / .235;
function hand(side, x, y, { score = .94, size = 1, angle = 0 } = {}) {
  const landmarks = [];
  const point = (dx, dy) => ({
    x: .5 + (dx * size - px * x) / 640,
    y: .5 + (dy * size * Math.cos(angle) - px * (y - 1.28)) / 480,
    z: dy * size * Math.sin(angle) / 640,
  });
  landmarks[0] = point(0, 49.5);
  for (let i = 0; i < 4; i++) landmarks[5 + 4 * i] = point((i - 1.5) * 28, -40.5);
  return { landmarks, label: [{ categoryName: side, score }] };
}
const detect = (...palms) => ({
  landmarks: palms.map(p => p.landmarks),
  handedness: palms.map(p => p.label),
});
mapper.reset();
measure(raw);
const samples = (t, ...palms) => measure(raw, detect(...palms), t);

// Crossing, changing detector order, one wrong label and a short occlusion.
// Left crosses to positive X, right crosses to negative X.
for (let i = 0; i < 13; i++) {
  const x = -.24 + i * .04;
  const left = hand(i === 6 ? 'Right' : 'Left', x, 1.25);
  const right = hand(i === 6 ? 'Left' : 'Right', -x, 1.21);
  const detections = i === 7 || i === 8 ? [right] : i % 2 ? [left, right] : [right, left];
  const pose = samples(i * 34, ...detections);
  if (detections.length === 2) expectPose(pose.leftHand, { x, y: 1.25 }, .012);
  else assert.equal(pose.leftHand, null);
  expectPose(pose.rightHand, { x: -x, y: 1.21 }, .012);
}

// Single crossed hand on first acquisition, a weak side label, then a turn
// of the wrist with constant projected 3D bone lengths.
mapper.clearHands();
const left = hand('Left', .15, 1.21);
const first = samples(500, left).leftHand;
assert.ok(first.x > .13);
for (const [i, score] of [.51, .84, .97].entries()) {
  const pose = samples(535 + i * 35, hand(i === 1 ? 'Right' : 'Left', .15, 1.21, { score, angle: .97 }));
  expectPose(pose.leftHand, first);
  assert.equal(pose.rightHand, null);
}
assert.equal(samples(640).leftHand, null);
assert.equal(mapper.measure({ faceLandmarks: [] }), null);
const still = samples(735, left).leftHand;
expectPose(still, first);
const shifted = face.map(p => ({ x: p.x * .8 + .22, y: p.y * .8 + .04 }));
const leaned = raw.clone().multiply(rotate(.08, .23, -.13).setPosition(8, -4, 10));
expectPose(measure(leaned, detect(left), 775, shifted).leftHand, first);
assert.equal(samples(1140, hand('Right', .15, 1.21)).leftHand, null);
console.log('PASS reordered and crossed hands, short occlusion, label flicker, wrist rotation, fixed anchor and expiry');

mapper.clearHands();
samples(0, hand('Left', .23, 1.17, { score: .999 }));
for (let i = 1; i <= 3; i++) samples(i * 33, hand('Right', .23, 1.17, { score: .72 }));
const corrected = samples(132, hand('Right', .23, 1.17));
assert.equal(corrected.leftHand, null);
assert.ok(corrected.rightHand.x > .2);
console.log('PASS correct a confident but mistaken first hand label');

mapper.clearHands();
const rest = samples(1200, hand('Right', .15, 1.23)).rightHand;
const near = samples(1400, hand('Right', .24, 1.20, { size: 1.6 })).rightHand;
assert.ok(near.z < rest.z - .1);
expectPose(near, { x: rest.x, y: rest.y }, .03);
const cached = mapper.measure({ faceLandmarks:[shifted], faceBlendshapes:[],
  facialTransformationMatrixes:[{data:leaned.elements}] }, undefined, 640, 480, 1440);
expectPose(cached.rightHand, near);
assert.equal(samples(1480).rightHand, null);
assert.equal(samples(1520, hand('Right', NaN, 1.22)).rightHand, null);
mapper.clearHands();
const bounded = samples(1800, hand('Left', -1, 2.5, { size: 4 })).leftHand;
assert.ok(bounded.x >= -.61 && bounded.y <= 1.62 && bounded.z >= -.51 && bounded.z <= -.14);
console.log('PASS perspective, depth, skipped vs missing frames and invalid or extreme coordinates');

// A hand can hide the face. The head holds still and the hands go on, for at most two seconds.
mapper.reset();
const hidden = (time, hands) => mapper.measure({ faceLandmarks: [] }, hands, 640, 480, time);
assert.equal(hidden(0, detect(left)), null);
measure(raw, null, 100);
const turned = raw.clone().multiply(rotate(0, .3, 0));
const shown = measure(turned, detect(left), 133);
const behind = hidden(166, detect(left));
assert.equal(behind.yaw, shown.yaw);
expectPose(behind.leftHand, shown.leftHand);
assert.equal(behind.rightHand, null);
assert.equal(hidden(200, detect()), null);
assert.ok(hidden(2133, detect(left)));
assert.equal(hidden(2134, detect(left)), null);
measure(raw, null, 2200);
mapper.reset();
assert.equal(hidden(2233, detect(left)), null);
console.log('PASS hands go on while the face is hidden');

// Rotate identical digit chains out of the image plane. Only the bent
// digit should move, even when the detector reverses the order of hands.
function digitPose(closed, tilt) {
  const points = [{x:0,y:0,z:0}];
  for (let i=0; i<5; i++) {
    const axis = new Vector3((i-2.5)*.23,1,0).normalize();
    const p = axis.clone().multiplyScalar(.08);
    for (let j=0; j<4; j++) {
      if (j) p.addScaledVector(axis.clone().applyAxisAngle(new Vector3(axis.y,-axis.x,0),
        closed===i ? j*1.32 : 0), .023);
      points.push(p.clone().applyAxisAngle(new Vector3(1,0,0),tilt));
    }
  }
  return points;
}
mapper.clearHands();
const pair = detect(hand('Right', .2, 1.25), hand('Left', -.2, 1.25));
for (let i=1; i<=4; i++) {
  pair.worldLandmarks = [digitPose(i,1.2),digitPose(5-i,0)];
  const p = measure(raw,pair,2000+i*33);
  for (let k=1; k<=4; k++) {
    assert.equal(p.rightHand.fingers[k], +(i===k));
    assert.equal(p.leftHand.fingers[k], +(5-i===k));
  }
  assert.ok(p.rightHand.fingers[5] >= 0 && p.rightHand.fingers[5] <= 1);
}
const folded = digitPose(0,0);
folded[4] = folded[17];
pair.worldLandmarks[0] = folded;
assert.equal(measure(raw,pair,2200).rightHand.fingers[0],1);
pair.worldLandmarks[0][2].x = NaN;
assert.equal(measure(raw,pair,2233).rightHand.fingers,undefined);
const imageHand = digitPose(3,.9).map(({x,y,z}) => ({x:.35+x,y:.54+y*640/480,z}));
mapper.clearHands();
const fallback = measure(raw, detect({landmarks:imageHand,label:pair.handedness[0]}),2300);
assert.equal(fallback.rightHand.fingers[3],1);
assert.equal(fallback.rightHand.fingers[2],0);
console.log('PASS independent digit curls, rotation, thumb opposition and incomplete landmarks');

for (const angle of [0,Math.PI/2,Math.PI,Math.PI*1.5]) {
  const palm=hand('Right',.18,1.28)
  const world=palm.landmarks.map(p=>new Vector3((p.x-.5)*640,(p.y-.5)*480,p.z*640))
  const axis=new Vector3(0,1,0)
  for (const p of world) if (p) p.applyAxisAngle(axis,angle)
  const detection=detect(palm)
  detection.worldLandmarks=[world]
  const {across,back}=measure(raw,detection,2400+angle*100).rightHand.axes
  assert.ok(new Vector3(...across).distanceTo(new Vector3(-Math.cos(angle),0,-Math.sin(angle)))<1e-6)
  assert.ok(new Vector3(...back).distanceTo(new Vector3(0,-1,0))<.17)
}
console.log('PASS palm rotation follows world landmarks with fixed image position')
