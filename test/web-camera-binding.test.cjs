const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webFrame } = require('../dist/node/shared/web-frame');
const { editStationPose } = require('../dist/node/shared/station-edit');
const { shotRanges } = require('../dist/node/shared/cinematography');
const { sceneTargets } = require('../dist/node/shared/camera-targets');
const { defaultWebView: view } = require('../dist/node/shared/web-camera');
const { webManifest } = require('../dist/node/shared/web-scene');
const { cinematography } = require('../dist/node/runtime/edit');

const shot = { cameraId: 'c', groupId: 'g', durationMs: 1000, motion: 'keyframes', keys: [{ at: 0, view }, { at: 1, view }] };
const scene = { revision: 1, boxes: [], webScene: webManifest.parse({ width: 1200, height: 800, durationMs: 2000,
  version: 1, camera: 'studio', objects: [{ objectId: 'tip', name: 'Tip' }] }),
  cinematography: { cameras: [{ id: 'c', name: 'C', view }], shots: [{ ...shot, id: 'a' }, { ...shot, id: 'b' }] } };

test('Web camera edits resample both sides of the key and shared stations through the next retained key', () => {
  const project = structuredClone(scene);
  const ranges = shotRanges(project.cinematography.shots);
  project.cinematography.shots = editStationPose(ranges, ranges[1], 0, { ...view, target: [0, 2, 0], yaw: 30, fov: 60 },
    project.cinematography.cameras[0], sceneTargets(project));
  cinematography.parse(project.cinematography);
  for (const ms of [999, 1000, 1001]) {
    const camera = webFrame(project, ms).view;
    assert.ok(Math.abs(camera.target[1] - 2) < 0.01);
    assert.ok(Math.abs(camera.yaw - 30) < 0.1);
    assert.ok(Math.abs(camera.fov - 60) < 0.1);
  }
  for (const ms of [0, 2000]) assert.deepEqual(webFrame(project, ms).view.target, view.target);
});

test('Web camera follows current animated target and page-owned paths stay private', () => {
  const project = structuredClone(scene);
  project.cinematography.shots[0].follow = { id: 'tip', origin: [0, 0, 0] };
  project.cinematography.objects = [{ id: 'tip', keys: [0, 1000].map(time => ({
    time, position: [time / 100, 0, 0], rotation: [0, 0, 0]
  })) }];
  assert.equal(webFrame(project, 500).view.target[0], 5);
  project.webScene.camera = 'page';
  assert.equal(webFrame(project, 500).view, undefined);
});

test('a bound object retains its local scale when targeted, independent of its physical bounds', () => {
  const project = structuredClone(scene);
  const tip = project.webScene.objects[0];
  tip.position = [4, -2, 3];
  tip.size = [8, 7, 6];
  tip.scale = [2, 3, 4];
  const targets = sceneTargets(project);
  assert.equal(targets.bounds('tip', 0).height, 21);
  assert.deepEqual(targets.point('tip', 0, [1, 1, 1]), [6, 1, 7]);
  assert.ok(targets.point('tip', 0, [6, 1, 7], true).every(value => Math.abs(value - 1) < 1e-6));
});

test('Web export and native stills use the same camera order, hidden tracks and explicit camera selection', () => {
  const { planStill } = require('../dist/node/runtime/video-frame-plan');
  const project = structuredClone(scene);
  const side = { ...view, yaw: -45 };
  project.cinematography.cameras.unshift({ id: 'hidden', hidden: true, name: 'Side', view: side });
  project.cinematography.shots.push({ ...shot, startMs: 0, id: 'other', cameraId: 'hidden',
    keys: [{ at: 0, view: side }, { at: 1, view: side }] });
  const native = { ...project, webScene: undefined };
  for (const id of [undefined, 'hidden', 'c']) {
    const pose = webFrame(project, 500, id).view;
    assert.deepEqual(pose, planStill(native, 500, id).frame.view);
    assert.equal(pose.yaw, id === 'hidden' ? -45 : 0);
  }
});

test('the default camera can capture stills before its first edit without inventing a camera on page-owned scenes', () => {
  const { planStill } = require('../dist/node/runtime/video-frame-plan');
  const { defaultCameraId } = require('../dist/node/shared/cinematography');
  const project = structuredClone(scene);
  delete project.cinematography;
  assert.equal(planStill(project, 500, defaultCameraId).frame.webCameraId, defaultCameraId);
  assert.throws(() => planStill(project, 500, 'missing'), /Unknown Web camera/);
  project.webScene.camera = 'page';
  assert.throws(() => planStill(project, 500, defaultCameraId), /Unknown Web camera/);
});
