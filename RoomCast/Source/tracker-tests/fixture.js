// Draw entirely synthetic test frames. Disabled by default so the first frame
// exercises the no-face path. No camera permissions or personal media.
const source = document.createElement('canvas');
source.width = 640;
source.height = 480;
const ctx = source.getContext('2d');
const settings = { visible: false, angle: 0, x: 0, turn: 0, lookUp: 0 };

function oval(x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  if (typeof color === 'string') ctx.fillStyle = color;
  else {
    const g = ctx.createRadialGradient(x, y, .01, x, y, Math.max(rx, ry));
    g.addColorStop(0, color[0]);
    g.addColorStop(1, color[1]);
    ctx.fillStyle = g;
  }
  ctx.fill();
}

function hand(side) {
  ctx.save();
  const position = side === 1 ? settings.leftAt : settings.rightAt;
  ctx.translate(position?.x ?? 320 + side * 210, position?.y ?? 237);
  // Palm towards camera, fingers up. The anatomical right thumb points
  // toward image-right in raw video, even if the whole hand crosses sides.
  ctx.scale(-side, 1);
  ctx.rotate(.07 + (settings.handTurn ?? 0));
  const skin = ['#f5c5a1', '#b67455'];
  ctx.fillStyle = '#c18b6b';
  ctx.fillRect(-33, 38, 66, 250);
  for (const [x, y, length, angle, r] of [
    [-40, -24, 74, -.26, 10],
    [-14, -32, 97, -.11, 12],
    [12, -35, 104, .03, 12],
    [38, -30, 91, .21, 12],
    [36, 24, 86, .91, 15],
  ]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const g = ctx.createLinearGradient(-r, 0, r, 0);
    g.addColorStop(0, '#b07258');
    g.addColorStop(.55, '#e4b095');
    g.addColorStop(1, '#c98b6a');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-r, -length, r * 2, length + 28, r);
    ctx.fill();
    ctx.restore();
  }
  oval(0, 2, 49, 65, skin);
  oval(25, 26, 30, 42, skin);
  ctx.restore();
}

function draw() {
  ctx.fillStyle = '#e6dccf';
  ctx.fillRect(0, 0, 640, 480);
  if (!settings.visible) return;
  ctx.save();
  ctx.translate(320 + settings.x, 230);
  ctx.rotate(settings.angle);
  oval(0, 247, 213, 90, '#425d62');
  oval(0, 132, 57, 84, '#ad7960');
  oval(0, -46, 113, 132, '#3f2a27');
  oval(-97, 2, 17, 37, '#c58469');
  oval(97, 2, 17, 37, '#c58469');
  oval(0, 0, 99, 136, ['#ffdebc', '#ae7760']);
  oval(-23, -133, 85, 32, '#3e2a25');
  ctx.translate(17 * settings.turn, -19 * settings.lookUp);
  for (const sign of [-1, 1]) {
    const x = sign * 41;
    oval(x, -12, 35, 20, ['#ac6b50','#dca882']);
    oval(x, -37, 29, 6, '#593d2d');
    if (sign > 0 && settings.wink) {
      oval(x, -11, 21, 3, '#5a3323');
      continue;
    }
    oval(x, -13, 22, 10, '#f2e4da');
    oval(x, -13, 10, 10, '#51392a');
    oval(x, -13, 6, 6, '#1b1412');
    oval(x - 3, -17, 2, 2, '#fffffb');
  }
  ctx.save();
  ctx.translate(22 * settings.turn, -16 * settings.lookUp);
  oval(0, 16, 13, 29, ['#fdd6b9','#d9a383']);
  oval(0, 33, 20, 10, ['#e2ad8c','#ba7655']);
  oval(-10, 37, 5, 3, '#804834');
  oval(10, 37, 5, 3, '#804834');
  ctx.restore();
  oval(0, 73, 35, settings.speak ? 29 : 11, '#ba6555');
  oval(0, 72, 34, settings.speak ? 23 : 3, '#4b2121');
  ctx.restore();
  if (settings.left) hand(1);
  if (settings.right) hand(-1);
}

const requests = [], cameras = [];
let mode = 'canvas', resolvePermission;
Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async constraints => {
  requests.push(constraints);
  if (mode === 'deny') throw new DOMException('Denied', 'NotAllowedError');
  const stream = source.captureStream(30);
  cameras.push(stream.getVideoTracks()[0]);
  if (mode === 'wait') await new Promise(resolve => { resolvePermission = resolve; });
  return stream;
}});
setInterval(draw, 1000 / 30);
