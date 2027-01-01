const { test } = require('node:test');
const assert = require('node:assert/strict');
const { desktopWorkbenchActions } = require('../dist/node/desktop/workbench-actions');
const { runWorkbenchTool } = require('../dist/node/runtime/workbench-tools');
const { motionImpact } = require('../dist/node/runtime/motion-impact');
const { updateScene } = require('../dist/node/runtime/edit');

function fixture(points = [[0, 0], [1000, 0]]) {
  const view = { target: [0, 0, 0], distance: 10, yaw: 0, pitch: 0, fov: 60 };
  const scene = {
    projectId: 'test', revision: 1, name: 'Test',
    boxes: [{ objectId: 'box', name: 'Box', color: '#eeeeee', position: [0, 0, 0], size: [1, 1, 1] }],
    cinematography: {
      cameras: [{ id: 'cam', name: 'Camera', view, aspect: 16 / 9 }],
      shots: [0, 1].map(i => ({ id: 's' + i, cameraId: 'cam', startMs: i * 1000,
        durationMs: 1000, motion: 'hold', keys: [], view })),
      objects: [{ id: 'box', pathMode: 'linear',
        keys: points.map(([time, y]) => ({ time, position: [0, y, 0], rotation: [0, 0, 0] })) }]
    }
  };
  const handlers = desktopWorkbenchActions({ workspace: { active: async () => scene } });
  const inspect = args => runWorkbenchTool(handlers, 'inspect_motion', { timeMs: 500, objectIds: ['box'], ...args });
  return { scene, inspect };
}

test('inspection separates a stationary hold from a move and batches exact samples across a cut', async () => {
  const { inspect, scene } = fixture([[0, 0], [400, 0], [600, 1], [1000, 1]]);
  const snapshot = structuredClone(scene);
  const result = await inspect({ sampleTimesMs: [1000, 0, 500] });
  assert.deepEqual(result.samples.map(s => s.timeMs), [1000, 0, 500]);
  assert.deepEqual(result.at.pivots[0][0], [0, 0.5, 0]);
  assert.deepEqual(result.samples[1].pivots[0], [[0, 0, 0], 10, 10, [0.5, 0.5]]);
  assert.deepEqual(result.world[0].spans.map(s => s.kind), ['hold', 'move', 'hold']);
  assert.equal(result.world[0].spans[1].fromMs, 400);
  assert.equal(result.world[0].spans[1].toMs, 600);
  assert.equal((await inspect({ timeMs: 1000 })).shot.localMs, 0);
  assert.deepEqual(scene, snapshot);
});

test('motion inspection rejects stale, wrong-project, unknown and oversized reads', async () => {
  const { inspect } = fixture();
  await assert.rejects(inspect({ revision: 0 }), /revision/);
  await assert.rejects(inspect({ projectId: 'wrong' }), /project/);
  await assert.rejects(inspect({ objectIds: ['missing'] }), /Unknown/);
  await assert.rejects(inspect({ sampleTimesMs: Array(65).fill(1) }));
  assert.equal(updateScene.shape.verifyMotion.safeParse({ timeMs: -1 }).success, false);
});

test('Web motion inspection and impact sample the exported object and camera', async () => {
  const { scene, inspect } = fixture([[0, 0], [1000, 2]]);
  scene.webScene = { width: 640, height: 480, durationMs: 2100, camera: 'studio', mode: 'seekable',
    objects: scene.boxes.map(o => ({ ...o, visible: true, rotation: [0, 0, 0], scale: [1, 1, 1], actions: [] })) };
  const { at } = await inspect({});
  assert.deepEqual(at.pivots[0][0], [0, 1, 0]);
  assert.deepEqual(at.eye, [0, 0, 10]);
  const next = structuredClone(scene);
  next.cinematography.objects[0].keys[1].position[1] = 4;
  const report = motionImpact(scene, next, { timeMs: 500, objectIds: ['box'] });
  assert.deepEqual(report.at, [{ kind: 'object', id: 'box', delta: [0, 1, 0] }]);
  assert.ok(report.exports.every(scan => scan.changes[0].changedFrames > 0));
  scene.webScene.camera = 'page';
  const page = await inspect({ timeMs: 2100 });
  assert.equal(page.cameraEye, null);
  assert.deepEqual(page.at.pivots[0], [[0, 2, 0], null, null, null]);
});

const check = (a, b, timeMs) => motionImpact(a, b, { timeMs, objectIds: ['box'] });
test('a subframe pulse may miss the entire 24 fps grid while hitting one 30 fps frame', () => {
  const original = fixture().scene;
  const after = fixture([[0, 0], [699, 0], [700, 1], [701, 0], [1000, 0]]).scene;
  const r = check(original, after, 700);
  assert.deepEqual(r.at[0].delta, [0, 1, 0]);
  const [slow, fast] = r.exports;
  assert.deepEqual(slow.missed, ['box']);
  assert.equal(fast.changes[0].changedFrames, 1);
  assert.equal(fast.changes[0].abruptAtMs, 700);
  assert.equal(fast.outsideShot, false);
});

test('a missed object pulse is distinct from a changing camera channel with the same ID', () => {
  const id = 'cameraEyeTarget';
  const before = fixture().scene;
  const after = fixture([[0, 0], [699, 0], [700, 1], [701, 0], [1000, 0]]).scene;
  for (const scene of [before, after]) {
    scene.boxes[0].objectId = id;
    scene.cinematography.objects[0].id = id;
  }
  after.cinematography.shots[0].view = { ...before.cinematography.shots[0].view, distance: 11 };
  const report = motionImpact(before, after, { timeMs: 700, objectIds: [id] });
  const [slow, fast] = report.exports;
  assert.deepEqual(slow.missed, [id]);
  assert.deepEqual(slow.missedChannels, [{ kind: 'object', id }]);
  assert.deepEqual(report.at.map(row => row.kind), ['camera', 'object']);
  assert.deepEqual(fast.changes.map(({ kind, changedFrames }) => [kind, changedFrames]), [['camera', 30], ['object', 1]]);
});

test('a cut is not flagged as a jump and interpolation spill into the prior shot is reported', () => {
  const original = fixture().scene;
  const cut = fixture([[0, 0], [999, 0], [1000, 1], [2000, 1]]).scene;
  const spill = fixture([[0, 0], [1000, 1], [2000, 1]]).scene;
  for (const scan of check(original, cut, 1200).exports) {
    assert.equal(scan.outsideShot, false);
    assert.equal(scan.changes[0].abruptAtMs, undefined);
  }
  for (const scan of check(original, spill, 1200).exports) {
    assert.equal(scan.outsideShot, true);
    assert.deepEqual(scan.changes[0].shotIds, ['s0', 's1']);
  }
  for (const scan of check(original, original, 0).exports) assert.deepEqual(scan.changes, []);
});

test('a camera-only change reports the affected shots without moving the world pivot', () => {
  const { scene } = fixture();
  const next = structuredClone(scene);
  next.cinematography.shots[1].view = { ...next.cinematography.shots[1].view, distance: 20 };
  for (const scan of check(scene, next, 1250).exports) {
    assert.deepEqual(scan.changes.map(row => row.id), ['cameraEyeTarget']);
    assert.deepEqual(scan.changes[0].shotIds, ['s1']);
  }
});

test('an opted-in edit compares the committed revision without adding analysis to the project', async t => {
  const { mkdtemp, writeFile, rm } = require('node:fs/promises');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const { Workspace } = require('../dist/node/runtime/workspace');
  const directory = await mkdtemp(join(tmpdir(), 'popact-motion-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'test.json');
  const { scene } = fixture();
  await writeFile(file, JSON.stringify({ ...scene, schemaVersion: 1 }));
  const workspace = new Workspace(directory, file, () => {});
  await workspace.init(true);
  const active = await workspace.active();
  const cinematography = structuredClone(active.cinematography);
  const id = active.boxes[0].objectId;
  cinematography.objects = [{ ...fixture([[0, 0], [500, 1], [1000, 0]]).scene.cinematography.objects[0], id }];
  const request = { projectId: active.projectId, expectedRevision: active.revision, requestId: 'change',
    cinematography, verifyMotion: { timeMs: 500, objectIds: [id] } };
  const result = await workspace.update(request);
  assert.equal(result.revision, active.revision + 1);
  assert.deepEqual(result.motionImpact.at, [{ kind: 'object', id, delta: [0, 1, 0] }]);
  assert.deepEqual(result.motionImpact.exports.map(r => r.fps), [24, 30]);
  assert.equal((await workspace.active()).revision, result.revision);
  assert.ok(!JSON.stringify(await workspace.active()).includes('motionImpact'));
  const reopened = new Workspace(directory, file, () => {});
  await reopened.init(true);
  assert.deepEqual(JSON.parse(JSON.stringify(await reopened.update(request))), JSON.parse(JSON.stringify(result)));
});
