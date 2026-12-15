const assert = require('node:assert/strict');
const { test } = require('node:test');
const { inspectorAngles, withInspectorAngles, eye } = require('../dist/node/shared/camera-geometry');
const { inspectorKeyTimes, writeInspectorKey } = require('../dist/node/shared/inspector-keys');
const { pendingView, recordPending } = require('../dist/node/shared/pending-camera-keys');
const { applyParameters, changeParameterTime } = require('../dist/node/shared/camera-parameters');
const { sampleShot } = require('../dist/node/shared/cinematography');
const { cinematography } = require('../dist/node/runtime/edit');
const view = { target: [1, 1, 0], yaw: 0, pitch: 0, distance: 4, fov: 50 };
const camera = { id: 'cam', name: 'Camera', view };
const shot = { id: 'shot', cameraId: 'cam', durationMs: 1000, keys: [], motion: 'hold' };
const close = (actual, expected) =>
  expected.forEach((v, i) => assert.ok(Math.abs(actual[i] - v) < 1e-8, actual + ' ≠ ' + expected));

test('Z-up angle keys retain camera position, roll and focus distance after persistence', () => {
  close(inspectorAngles(view), [90, 0, 0]);
  const rotated = withInspectorAngles(view, [62, 13, 27]);
  close(eye(rotated), eye(view));
  const keyed = writeInspectorKey(shot, 0.5, 'angle', rotated);
  const restored = cinematography.parse({ cameras: [camera], shots: [keyed] }).shots[0];
  const sampled = applyParameters(restored, view, 0.5);
  close(inspectorAngles(sampled), [62, 13, 27]);
  close(eye(sampled), eye(view));
  assert.ok(Math.abs(sampled.distance - view.distance) < 1e-8);
});

test('deleting or moving inspector keys preserves other parameters captured at the same time', () => {
  const high = { ...view, target: [1, 1.5, 0], clippingEnabled: false, near: 0.12 };
  let keyed = shot;
  for (const p of ['position', 'height', 'angle', 'fov', 'clipping'])
    keyed = writeInspectorKey(keyed, 0.5, p, high);
  keyed = writeInspectorKey(keyed, 0.5, 'position');
  keyed = writeInspectorKey(keyed, 0.5, 'fov');
  assert.deepEqual(inspectorKeyTimes(keyed, 'position'), []);
  assert.deepEqual(inspectorKeyTimes(keyed, 'height'), [0.5]);
  assert.equal(sampleShot(keyed, view, 0.4).clippingEnabled, false);
  const sampled = sampleShot(keyed, view, 0.5);
  assert.equal(sampled.clippingEnabled, false);
  assert.equal(sampled.near, 0.12);
  keyed = { ...keyed, parameterKeys: changeParameterTime(keyed.parameterKeys, 'motion', 0.5, 0.75) };
  assert.deepEqual(inspectorKeyTimes(keyed, 'height'), [0.75]);
  assert.deepEqual(inspectorKeyTimes(keyed, 'angle'), [0.5]);
  assert.equal(cinematography.safeParse({ cameras: [camera], shots: [keyed] }).success, true);
});

test('pending height and lens controls form one editable clip and preserve their independent channels', () => {
  const high = { ...view, target: [1, 2, 0] };
  let next = recordPending(camera, [], 100, 'motion', high, 'first', 'height').camera;
  next = recordPending(next, [], 100, 'framing', { ...view, fov: 65 }, 'lens', 'fov').camera;
  const combined = pendingView(next, next.pending[0]);
  close(eye(combined), eye(high));
  assert.equal(combined.fov, 65);
  const result = recordPending(next, [], 1100, 'framing', { ...view, fov: 75 }, 'clip', 'fov');
  assert.deepEqual(result.camera.pending, []);
  assert.deepEqual(inspectorKeyTimes(result.shot, 'height'), [0]);
  assert.deepEqual(inspectorKeyTimes(result.shot, 'fov'), [0, 1]);
  assert.deepEqual(inspectorKeyTimes(result.shot, 'angle'), []);
  assert.equal(sampleShot(result.shot, view, 1).fov, 75);
});

test('horizontal FOV limits survive aspect conversion, validation and keyframe sampling', () => {
  const { aspectView } = require('../dist/node/shared/shot-aspect');
  for (const aspect of [16 / 9, 9 / 16]) {
    for (const horizontal of [1, 179]) {
      const pose = aspectView({ ...view, fov: horizontal }, 1, aspect);
      const keyed = writeInspectorKey(shot, 0.5, 'fov', pose);
      const sequence = cinematography.parse({ cameras: [{ ...camera, aspect, view: pose }], shots: [keyed] });
      const sampled = sampleShot(sequence.shots[0], sequence.cameras[0].view, 0.5);
      assert.ok(Math.abs(aspectView(sampled, aspect, 1).fov - horizontal) < 1e-8);
    }
  }
});

test('template direction reverses only the trajectory and survives detaching and restoring', () => {
  const { isTemplateShot, shotRanges } = require('../dist/node/shared/cinematography');
  const { bakeShot, sampleRange } = require('../dist/node/shared/camera-sequence');
  const { restoreSource } = require('../dist/node/shared/clip-edit');
  const target = () => undefined;
  const forward = { ...shot, motion: 'push', path: 's-curve', framingKeys: [{at: 0, fov: 50}, {at: 1, fov: 32}] };
  const reverse = { ...forward, reversePath: true };
  for (const at of [0, .25, .5, 1]) {
    close(eye(sampleShot(reverse, view, at)), eye(sampleShot(forward, view, 1 - at)));
    assert.equal(sampleShot(reverse, view, at).fov, sampleShot(forward, view, at).fov);
  }
  const ranges = shotRanges([reverse]);
  const baked = bakeShot(ranges[0], ranges, view, target);
  const saved = cinematography.parse({ cameras: [camera], shots: [baked] });
  assert.equal(isTemplateShot(saved.shots[0]), false);
  assert.equal(saved.shots[0].source.reversePath, true);
  const free = shotRanges(saved.shots);
  for (const ms of [0, 317, 1000])
    close(eye(sampleRange(free[0], free, view, ms, target)), eye(sampleRange(ranges[0], ranges, view, ms, target)));
  const [restored] = restoreSource(free, free[0]);
  assert.equal(isTemplateShot(restored), true);
  assert.equal(restored.reversePath, true);
  assert.equal(isTemplateShot({ ...shot, groupId: 'station' }), false);
});
