const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { parseProject } = require('../dist/node/runtime/project');
const { encodeScene } = require('../dist/node/runtime/scene-file');
const { planFrames } = require('../dist/node/runtime/video-frame-plan');
const { Workspace } = require('../dist/node/runtime/workspace');

const view = { target: [0, 0, 0], distance: 6, yaw: 10, pitch: 5, fov: 50 };
const camera = { id: 'main', name: 'Main', view };
const shot = { id: 'opening', cameraId: camera.id, durationMs: 1000, motion: 'keyframes', keys: [{ at: 0, view }] };

test('the toolbar format survives camera replacement, partial shot edits, empty timelines and restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-aspect-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new Workspace(directory, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Portrait sequence');
  assert.equal((await workspace.open(projectId)).projectAspect, '16:9');
  const select = { projectId, expectedRevision: 0, requestId: 'select', projectAspect: '4:3' };
  await assert.rejects(workspace.update(select), /projectAspect/);
  await assert.rejects(workspace.update({ ...select, projectAspect: '1.33:1' }, true));
  const selected = await workspace.update(select, true);
  assert.deepEqual(await workspace.update(select, true), selected);
  assert.equal((await workspace.active()).cinematography, undefined);

  const sequence = {
    cameras: [{ ...camera, aspect: 1.33 }, { ...camera, id: 'second', name: 'Second' }],
    shots: [{ ...shot, aspect: 9 / 16, bakedAspect: 9 / 16 }]
  };
  await workspace.update({ projectId, expectedRevision: 1, requestId: 'add', cinematography: sequence });
  await workspace.update({ projectId, expectedRevision: 2, requestId: 'patch',
    shotChanges: [{ id: shot.id, name: 'Updated', aspect: 1, bakedAspect: 1 }] });
  const before = await workspace.active();
  assert.equal(before.projectAspect, '4:3');
  assert.deepEqual(before.cinematography.cameras.map(item => item.aspect), [4 / 3, 4 / 3]);
  assert.deepEqual(before.cinematography.shots[0], { ...shot, name: 'Updated', aspect: 4 / 3, bakedAspect: 4 / 3 });
  await assert.rejects(workspace.update({ ...select, requestId: 'stale', projectAspect: '9:16' }, true),
    { code: 'revision_conflict' });

  await workspace.update({ ...select, expectedRevision: 3, requestId: 'portrait', projectAspect: '9:16' }, true);
  const switched = await workspace.active();
  const plan = planFrames(switched, { projectId, revision: switched.revision, fps: 24 });
  assert.equal(plan.aspect, 9 / 16);
  assert.equal(plan.frameAt(0).frame.shotAspect, 9 / 16);
  const horizontal = (vertical, ratio) => Math.tan(vertical * Math.PI / 360) * ratio;
  assert.ok(Math.abs(horizontal(plan.frameAt(0).frame.view.fov, 9 / 16) - horizontal(view.fov, 4 / 3)) < 1e-10);
  await workspace.restore(projectId, 4, 'undo');
  assert.equal((await workspace.active()).projectAspect, '4:3');
  await workspace.restore(projectId, 5, 'redo');
  await workspace.update({ projectId, expectedRevision: 6, requestId: 'clear', cinematography: { cameras: [], shots: [] } });
  await workspace.close();
  const restarted = new Workspace(directory, undefined, () => {});
  await restarted.init();
  assert.equal((await restarted.open(projectId)).projectAspect, '9:16');
  await restarted.update({ projectId, expectedRevision: 7, requestId: 'recreate', cinematography: { cameras: [camera], shots: [shot] } });
  const reopened = await restarted.active();
  assert.equal(reopened.cinematography.cameras[0].aspect, 9 / 16);
  assert.equal(reopened.cinematography.shots[0].aspect, 9 / 16);
  assert.equal(planFrames(reopened, { projectId, revision: reopened.revision, fps: 24 }).frameAt(0).frame.shotAspect, 9 / 16);
});

test('legacy files adopt the nearest preset to their first shot and keep it across saves', () => {
  const old = { schemaVersion: 1, projectId: 'legacy', name: 'Legacy', revision: 1, boxes: [],
    cinematography: { cameras: [{ ...camera, aspect: 16 / 9 }], shots: [{ ...shot, id: 'later', startMs: 1000, aspect: 1 }, { ...shot, startMs: 0, aspect: 1.33 }] } };
  for (const file of [old, encodeScene(old)]) {
    const loaded = parseProject(JSON.stringify(file), 'legacy.json');
    assert.equal(loaded.projectAspect, '4:3');
    assert.equal(loaded.cinematography.cameras[0].aspect, 4 / 3);
    assert.equal(loaded.cinematography.shots[0].aspect, 4 / 3);
    const saved = encodeScene(loaded);
    assert.equal(saved.extensions.projectAspect, '4:3');
    assert.deepEqual(JSON.parse(JSON.stringify(parseProject(JSON.stringify(saved), 'saved.json'))),
      JSON.parse(JSON.stringify(loaded)));
  }
});
