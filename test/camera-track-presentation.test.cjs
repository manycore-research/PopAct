const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Vec3: Vector3 } = require('../dist/node/shared/spatial-math');
const { cameraTrackSummary, framingSummary, trackMarkers } = require('../dist/node/shared/camera-track-presentation');

const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 10, fov: 50 };
const owner = { id: 'camera', aspect: 1, view };
const shot = { id: 'shot', cameraId: owner.id, durationMs: 2000, motion: 'hold', keys: [] };
const range = { shot, start: 0, end: 2000 };

// Position a planar subject at known screen coordinates and projected area.
function subject(fov, xRatio, area) {
  const half = view.distance * Math.tan(fov * Math.PI / 360);
  const x = (2 * xRatio - 1) * half;
  const radius = Math.sqrt(area) * half;
  return {
    center: new Vector3(x, 0, 0),
    corners: [new Vector3(x - radius, -radius, 0), new Vector3(x + radius, radius, 0)]
  };
}

test('template lane summaries describe the opening composition, shot scale and horizontal lens', () => {
  const targets = Object.assign(() => [0, 0, 0], { bounds: () => subject(50, 0.5, 0.06) });
  const bound = { ...range, shot: { ...shot, lookAt: 'subject' } };
  assert.deepEqual(cameraTrackSummary(bound, owner, targets), {
    motion: ['camera.fixedStation'], framing: ['camera.centered', 'camera.longShot', 'camera.standard']
  });
  assert.deepEqual(framingSummary({ ...view, fov: 85 }, 1, subject(85, 2 / 3, 0.18)), ['camera.rightThird', 'camera.mediumShot', 'camera.wideAngle']);
  assert.deepEqual(cameraTrackSummary(range, owner, targets).framing, ['camera.standard']);
  assert.deepEqual(framingSummary(view, 2), ['camera.wideAngle']);
  assert.equal(cameraTrackSummary({ ...range, shot: { ...shot, motion: 'keyframes' } }, owner, targets), undefined);
});

test('template endpoints are navigable while editable markers stay scoped to their own lane', () => {
  const keyed = { ...shot, framingKeys: [{ at: 0.5, fov: 70 }], parameterKeys: [{ at: 0, x: 3 }, { at: 0.5, yaw: 10 }] };
  assert.deepEqual(trackMarkers(keyed, 'motion'), [{ at: 0, editable: true }, { at: 1, editable: false }]);
  assert.deepEqual(trackMarkers(keyed, 'framing'), [{ at: 0, editable: false }, { at: 0.5, editable: true }, { at: 1, editable: false }]);
  const detached = { ...shot, motion: 'keyframes', keys: [{ at: 0.2, view }, { at: 0.6, view, generated: true }] };
  assert.deepEqual(trackMarkers(detached, 'motion'), [{ at: 0.2, editable: true }]);
  assert.deepEqual(trackMarkers(detached, 'framing'), []);
});
