const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Mat4, Vec3: Vector3 } = require('../dist/node/shared/spatial-math');
const { Vec4 } = require('playcanvas/build/playcanvas/src/core/math/vec4.js');
const { eye } = require('../dist/node/shared/camera-geometry');
const { axisAngles, boxZoomView, cameraBodyPoints, newCameraPlacement, resetEditorView, selectionRect, turnEditorView } = require('../dist/node/shared/editor-framing');

const editor = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 10, fov: 60, near: 0.01, far: 100 };
test('camera creation captures the editor eye and lens, and backs the editor away to reveal the model', () => {
  const size = { width: 320, height: 900 };
  const source = { ...editor, pitch: 45, yaw: 30, target: [3, 2, 4] };
  const { view, editorView } = newCameraPlacement(source, size);
  assert.ok(Math.abs(view.target[1]) < 1e-9);
  assert.ok(new Vector3(...eye(view)).distance(new Vector3(...eye(source))) < 1e-9);
  assert.deepEqual([view.yaw, view.pitch, view.fov], [source.yaw, source.pitch, source.fov]);
  assert.equal(editorView.distance, source.distance);
  assert.equal(editorView.yaw, source.yaw);
  assert.equal(editorView.pitch, source.pitch);
  const camera = new Mat4().setLookAt(new Vector3(...eye(editorView)), new Vector3(...editorView.target), Vector3.UP);
  const projection = new Mat4().setPerspective(editorView.fov, size.width / size.height, editorView.near, editorView.far).mul(camera.invert());
  for (const point of cameraBodyPoints(view)) {
    const clip = projection.transformVec4(new Vec4(...point, 1));
    assert.ok(clip.w > 0 && [clip.x, clip.y, clip.z].every(value => Math.abs(value) < clip.w));
  }
});

test('camera creation uses a 100 m forward target for level, upward or distant ground views', () => {
  for (const pitch of [0, -35, 0.1]) {
    const source = { ...editor, pitch, target: [2, 8, 4] };
    const { view } = newCameraPlacement(source, { width: 800, height: 400 });
    assert.equal(view.distance, 100);
    assert.ok(new Vector3(...eye(view)).distance(new Vector3(...eye(source))) < 1e-9);
  }
  assert.equal(newCameraPlacement(editor, { width: 0, height: 400 }), undefined);
});

test('box zoom uses the nearest content in the selected rectangle and falls back to the focus plane', () => {
  const size = { width: 800, height: 600 };
  const rect = selectionRect({ x: 600, y: 320 }, { x: 400, y: 200 }, size);
  const zoom = boxZoomView(editor, rect, size, [[0.2, 0, 8], [0.2, 0, 7], [-1, 0, 9]]);
  assert.equal(zoom.distance, 0.5);
  assert.equal(zoom.target[2], 8);
  assert.ok(zoom.target[0] > 0 && zoom.target[1] > 0);
  assert.equal(zoom.fov, editor.fov);
  assert.equal(boxZoomView(editor, rect, size, []).distance, 2.5);
  assert.equal(boxZoomView(editor, { ...rect, width: 3 }, size, []), undefined);
});

test('reset fits the shooting camera body and distant path samples in portrait and landscape', () => {
  const points = [...cameraBodyPoints(editor), [-20, 80, 100], [0, -40, -100], [1000, 0, 1]];
  for (const { width, height } of [{ width: 800, height: 600 }, { width: 320, height: 900 }]) {
    const view = resetEditorView(editor, points, { width, height });
    assert.equal(view.pitch, 45);
    const camera = new Mat4().setLookAt(new Vector3(...eye(view)), new Vector3(...view.target), Vector3.UP);
    const clipMatrix = new Mat4().setPerspective(view.fov, width / height, view.near, view.far).mul(camera.invert());
    for (const p of points) {
      const homogeneous = clipMatrix.transformVec4(new Vec4(...p, 1));
      const clip = homogeneous.mulScalar(1 / homogeneous.w);
      assert.ok(Math.abs(clip.x) <= 1 - 64 / width + 1e-8);
      assert.ok(Math.abs(clip.y) <= 1 - 64 / height + 1e-8);
      assert.ok(Math.abs(clip.z) < 1);
    }
  }
});

test('all six film-set axes turn about the eye with the correct world-space direction', () => {
  const worldAxes = { '+X': [1, 0, 0], '-X': [-1, 0, 0], '+Y': [0, 0, -1], '-Y': [0, 0, 1],
    '+Z': [0, 1, 0], '-Z': [0, -1, 0] };
  for (const [axis, angles] of Object.entries(axisAngles)) {
    const view = turnEditorView(editor, ...angles);
    const position = new Vector3(...eye(view));
    assert.ok(position.distance(new Vector3(...eye(editor))) < 1e-9, axis);
    const forward = new Vector3(...view.target).sub(position).normalize();
    assert.ok(forward.dot(new Vector3(...worldAxes[axis])) > 0.99999999, axis);
    assert.equal(view.distance, editor.distance);
  }
});
