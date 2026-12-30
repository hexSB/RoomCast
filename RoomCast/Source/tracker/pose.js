// Camera frames are unmirrored. Only bounded avatar controls leave the worker.
function createPoseMapper() {
  const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
  const valid = p => Number.isFinite(p?.x) && Number.isFinite(p.y) && Number.isFinite(p.z ?? 0);
  const keys = ['leftHand', 'rightHand'];
  let neutral, origin, lastFace, lastHands, tracks = [];

  function clearHands() {
    tracks = [];
    lastHands = null;
  }

  function measure(result, hands, width, height, now = Date.now()) {
    const m = result.facialTransformationMatrixes?.[0]?.data;
    const points = result.faceLandmarks[0];
    if (!points || m?.length !== 16 || !m.every(Number.isFinite) || Math.hypot(m[8], m[9], m[10]) < .001) {
      lastHands = null;
      // A hand in front of the face hides it. Hold the head while the hands go on.
      if (!origin || !lastFace || now - lastFace.time > 2000 || !hands?.landmarks.length) return null;
      const pose = { ...lastFace.pose };
      locate(pose, hands, width, height, now);
      return pose;
    }
    neutral ??= Array.from(m);

    // MediaPipe uses column-major matrices, with the face looking along +Z.
    // Inverse(neutral) * current cancels a tilted webcam. Rotate the basis
    // 180° around Y for Three's -Z forward, then extract local YXZ angles.
    const dot = (i, j) => neutral[i] * m[j] + neutral[i+1] * m[j+1] + neutral[i+2] * m[j+2];
    const displacement = i => (
      neutral[i] * (neutral[12] - m[12]) + neutral[i+1] * (neutral[13] - m[13]) + neutral[i+2] * (neutral[14] - m[14])
    ) / (100 * Math.hypot(neutral[i], neutral[i+1], neutral[i+2]));
    const pose = {
      yaw: clamp(Math.atan2(dot(0, 8), dot(8, 8)), -1.1, 1.1),
      pitch: clamp(Math.atan2(dot(4, 8), Math.hypot(dot(0, 8), dot(8, 8))), -.72, .72),
      roll: clamp(Math.atan2(-dot(4, 0), dot(4, 4)), -.78, .78),
      leanX: clamp(displacement(0), -.2, .2),
      leanZ: clamp(displacement(8), -.22, .17),
      leftHand: null, rightHand: null,
    };
    const scores = {};
    for (const c of result.faceBlendshapes[0]?.categories ?? []) scores[c.categoryName] = c.score;
    const score = name => scores[name] || 0;
    pose.blinkL = clamp((score('eyeBlinkLeft') - .08) / .68);
    pose.blinkR = clamp((score('eyeBlinkRight') - .08) / .68);
    // Anatomical left is positive yaw. Ignore the closed eye during a wink.
    const l = 1 - pose.blinkL, r = 1 - pose.blinkR;
    if (l + r > .4) {
      pose.gazeYaw = clamp(.36 * (l * (score('eyeLookOutLeft') - score('eyeLookInLeft')) +
        r * (score('eyeLookInRight') - score('eyeLookOutRight'))) / (l + r), -.28, .28);
      pose.gazePitch = clamp(.26 * (l * (score('eyeLookUpLeft') - score('eyeLookDownLeft')) +
        r * (score('eyeLookUpRight') - score('eyeLookDownRight'))) / (l + r), -.18, .18);
    }
    // Retain asymmetric squints without adding another morph target.
    pose.blinkL = Math.max(pose.blinkL, .22 * clamp(score('eyeSquintLeft')));
    pose.blinkR = Math.max(pose.blinkR, .22 * clamp(score('eyeSquintRight')));
    pose.mouth = clamp((score('jawOpen') - .025) * 1.7);
    pose.smile = clamp((score('mouthSmileLeft') + score('mouthSmileRight')) * .65);
    pose.brow = clamp(.7 * score('browInnerUp') + .3 * (score('browOuterUpLeft') + score('browOuterUpRight')));

    // Anchor hands in the neutral frame. A head turn or a change in face
    // detection scale must not move stationary palms.
    if (!origin && [10, 152, 234, 454].every(i => valid(points[i]))) {
      const span = (a, b) => Math.hypot((points[a].x - points[b].x) * width, (points[a].y - points[b].y) * height);
      const size = Math.max(span(10, 152), 1.28 * span(234, 454));
      if (size > 1) {
        const roll = Math.atan2(neutral[1], neutral[0]);
        origin = {
          x: (points[234].x + points[454].x) / 2,
          y: (points[10].y + points[152].y) / 2,
          scale: .235 * height / size,
          cos: Math.cos(roll), sin: Math.sin(roll),
        };
      }
    }
    lastFace = { time: now, pose: { ...pose } };
    if (origin && hands) {
      locate(pose, hands, width, height, now);
      lastHands = { time: now, leftHand: pose.leftHand, rightHand: pose.rightHand };
    } else if (hands === undefined && lastHands && now - lastHands.time < 100) {
      // Reuse a finished measurement only when the worker skipped this pass.
      for (const key of keys) pose[key] = lastHands[key];
    }
    return pose;
  }

  // Compare directions along each chain in metric space. Wrist-relative
  // image depth uses image width, so undo the aspect ratio on fallback.
  function fingers(points, aspect = 1) {
    const direction = (a, b) => {
      const v = [b.x - a.x, (b.y - a.y) * aspect, (b.z ?? 0) - (a.z ?? 0)];
      const length = Math.hypot(...v);
      return length > 1e-6 ? v.map(n => n / length) : null;
    };
    const angle = (a, b) => Math.acos(clamp(a[0]*b[0] + a[1]*b[1] + a[2]*b[2], -1, 1));
    if (points?.length !== 21 || !Array.from(points).every(valid)) return;
    const curls = [];
    const proximal = [];
    for (const base of [1, 5, 9, 13, 17]) {
      const [a, b, c, d] = [0, 1, 2, 3].map(i =>
        direction(points[i ? base+i-1 : 0], points[base+i]));
      if (!a || !b || !c || !d) return;
      proximal.push(b);
      const bend = angle(a,b) + angle(b,c) + angle(c,d);
      curls.push(clamp((bend - .38) / 3.25));
    }
    // A straight thumb can also fold across the palm.
    const span = (a, b) => Math.hypot(a.x-b.x, (a.y-b.y)*aspect, (a.z??0)-(b.z??0));
    const width = span(points[5],points[17]);
    if (width < 1e-6) return;
    curls[0] = clamp((1.48 - span(points[4],points[17]) / width) / .98);
    const spread = clamp((angle(proximal[1], proximal[4]) - .08) / .65);
    return [...curls, spread];
  }

  // Track the rigid palm independently of curled fingertips. The camera
  // sees chair +X to the left and +Y up. Negative depth faces the lens.
  function palmAxes(points, aspect = 1) {
    if (![0,5,9,13,17].every(i => valid(points?.[i]))) return;
    const unit = (a,b) => {
      const x = a.x-b.x, y = (a.y-b.y)*aspect, z = (b.z??0)-(a.z??0);
      const length = Math.hypot(x,y,z);
      if (length < 1e-6) return;
      return [(x*origin.cos-y*origin.sin)/length, (y*origin.cos+x*origin.sin)/length, z/length];
    };
    const across = unit(points[5],points[17]);
    const back = unit(points[9],points[0]);
    if (!across || !back || Math.abs(across.reduce((sum,v,i)=>sum+v*back[i],0)) > .94) return;
    return {across,back};
  }

  function palm(hand, label, w, h, world) {
    const wrist = hand[0];
    const knuckles = [hand[5], hand[9], hand[13], hand[17]];
    if (!valid(wrist) || !knuckles.every(valid)) return null;
    const center = k => wrist[k] * .45 + knuckles.reduce((sum, p) => sum + p[k], 0) * .1375;
    const dx = (origin.x - center('x')) * origin.scale * w / h;
    const dy = (origin.y - center('y')) * origin.scale;
    const x = dx * origin.cos - dy * origin.sin;
    const y = dy * origin.cos + dx * origin.sin;

    // Use the palm bones, not fingertip spread, for approximate depth.
    // Landmark z is wrist-relative in units of image width. Include it to
    // reduce foreshortening when a wrist bends or turns edge-on.
    const length = (a, b) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h, ((a.z ?? 0) - (b.z ?? 0)) * w);
    const size = (length(wrist, hand[9]) + length(wrist, hand[5]) + length(hand[5], hand[17])) / 3;
    if (size < 3) return null;
    const scale = clamp(.09 * h / (size * origin.scale), .45, 1.35);
    const side = label?.categoryName === 'Left' ? -1 : label?.categoryName === 'Right' ? 1 : 0;
    const axes = palmAxes(world) ?? palmAxes(hand,h/w);
    return { x, y, scale, axes, fingers: fingers(world) ?? fingers(hand, h/w), vote: side * clamp(2 * (label?.score ?? .5) - 1) };
  }

  // Compare each candidate with both predicted palm positions. A weak or
  // momentarily wrong handedness label should not override a continuous path.
  function cost(p, index, now) {
    const side = index ? 1 : -1;
    const previous = tracks[index];
    const disagreement = .13 * Math.max(0, -side * p.vote);
    if (!previous) return .14 + disagreement + clamp(-side * p.x, 0, .08) * (1 - Math.abs(p.vote));
    const age = (now - previous.time) / 1000;
    const dt = Math.min(.1, age);
    const dx = p.x - previous.x - dt * previous.vx;
    const dy = p.y - previous.y - dt * previous.vy;
    const distance = Math.hypot(dx, dy, (p.scale - previous.scale) * .055);
    const labelCost = disagreement * clamp(distance / .12, .15, 1);
    // Three consistent contrary labels can correct a mistaken first frame,
    // even while the palm stays still and position alone favours the old side.
    const correction = previous.conflicts >= 2 && side * p.vote < -.25 ? .34 : 0;
    return Math.min(.31, distance) + labelCost + correction + Math.max(0, age - .1) * .35;
  }

  function locate(pose, hands, w, h, now) {
    const palms = hands.landmarks.map((hand, i) => palm(hand, hands.handedness?.[i]?.[0], w, h, hands.worldLandmarks?.[i])).filter(Boolean);
    for (let i = 0; i < 2; i++) if (tracks[i] && now - tracks[i].time > 320) tracks[i] = null;
    if (!palms.length) return;

    const [a, b] = palms;
    const first = cost(a, 0, now) + (b ? cost(b, 1, now) : 0);
    const second = cost(a, 1, now) + (b ? cost(b, 0, now) : 0);
    const order = first <= second ? [a, b] : [b, a];
    order.forEach((p, i) => {
      if (!p) return;
      const prev = tracks[i];
      const dt = prev ? clamp((now - prev.time) / 1000, .01, .32) : 1;
      const velocity = k => dt > .12 ? 0 : clamp((p[k] - prev[k]) / dt, -2, 2);
      const scale = prev ? p.scale + (prev.scale - p.scale) * Math.exp(-dt * 12) : p.scale;
      tracks[i] = {
        x: p.x, y: p.y, time: now, scale, vx: velocity('x'), vy: velocity('y'),
        conflicts: p.vote * (i ? 1 : -1) < -.25 ? 1 + (prev?.conflicts ?? 0) : 0,
      };
      const perspective = clamp(scale, .68, 1.08);
      // Handedness scores describe side, not visibility. A detected palm
      // should never sink towards the desk just because its thumb turns.
      pose[keys[i]] = {
        x: clamp(p.x * perspective, -.61, .61),
        y: clamp(1.28 + p.y * perspective, .81, 1.62),
        z: clamp(-.205 + (scale - 1) * .47, -.51, -.14),
        confidence: 1,
        ...(p.axes && { axes: p.axes }),
        ...(p.fingers && { fingers: p.fingers }),
      };
    });
  }

  function reset() {
    neutral = origin = lastFace = null;
    clearHands();
  }
  return { measure, reset, clearHands };
}
// Worker and page share this file, so it cannot be a module.
globalThis.createPoseMapper = createPoseMapper;
