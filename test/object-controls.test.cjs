const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Workspace } = require('../dist/node/runtime/workspace');
const { loadProject } = require('../dist/node/runtime/project');
const { sceneTargets } = require('../dist/node/shared/camera-targets');
const { skeletalTrajectory, inPlaceHip } = require('../dist/node/shared/skeletal-trajectory');
const { fitEditorSelection } = require('../dist/node/shared/editor-framing');

const part = { key: 'seat', offset: [0, 1, 0], geometry: { kind: 'primitive', form: 'box', size: [2, 2, 2] }, color: '#888888' };
const model = { objectId: 'a', name: 'Chair', position: [0, 0, 0], rotation: [0, 0, 0], parts: [part] };
const project = { schemaVersion: 1, projectId: 'scene', name: 'Set', revision: 0, boxes: [],
  modeling: { hour: 12, cloudCoverage: 0, objects: [model, { ...model, objectId: 'b', role: 'surroundings', position: [2, 0, 0] }] } };

async function open(t, scene) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-object-edit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'scene.json');
  await writeFile(file, JSON.stringify(scene));
  const workspace = new Workspace(dir, file, () => {});
  await workspace.init();
  await workspace.open('scene');
  return { workspace, file };
}

test('shift selection is atomic, keeps the primary object and group edits undo in one step', async t => {
  const { workspace, file } = await open(t, project);
  await workspace.select('scene', 'a', true);
  await workspace.select('scene', 'b', true, true);
  const group = await workspace.active();
  assert.deepEqual(group.selectedObjectIds, ['a', 'b']);
  assert.equal(group.selectedObjectId, 'b');
  const edit = { projectId: 'scene', expectedRevision: 0, expectedSelectedObjectId: 'b',
    expectedSelectedObjectIds: ['a', 'b'], requestId: 'turn-both', changes: [
      { objectId: 'a', rotation: [0, 90, 0], position: [1, 0, 1] },
      { objectId: 'b', rotation: [0, 90, 0], position: [1, 0, -1] }
    ] };
  await workspace.select('scene', 'a', true, true);
  await assert.rejects(workspace.update(edit, true), /Selection changed/);
  assert.equal((await workspace.active()).revision, 0);
  await workspace.select('scene', 'a', true);
  await workspace.select('scene', 'b', true, true);
  const result = await workspace.update(edit, true);
  const saved = (await loadProject(file)).modeling.objects;
  assert.deepEqual(saved.map(object => object.position), [[1, 0, 1], [1, 0, -1]]);
  assert.equal(saved[1].role, 'surroundings');
  await workspace.restore('scene', result.revision, 'undo');
  assert.deepEqual((await workspace.active()).modeling.objects, project.modeling.objects);
  await workspace.select('scene', null, true);
  assert.equal((await workspace.active()).selectedObjectIds, undefined);
});

test('modeled scale persists on the root and changes camera target bounds without reshaping the parts', async t => {
  const { workspace, file } = await open(t, project);
  await workspace.select('scene', 'a');
  await workspace.update({ projectId: 'scene', expectedRevision: 0, expectedSelectedObjectId: 'a',
    expectedSelectedObjectIds: ['a'], requestId: 'scale', changes: [{ objectId: 'a', scale: [2, 3, 4] }] });
  const saved = await loadProject(file);
  assert.deepEqual(saved.modeling.objects[0].scale, [2, 3, 4]);
  assert.deepEqual(saved.modeling.objects[0].parts, [part]);
  assert.equal(sceneTargets(saved).bounds('a', 0).height, 6);
  assert.deepEqual(sceneTargets(saved).point('a', 0, [1, 1, 1]), [2, 3, 4]);
});

test('old boxes persist rotation and dimensions, including keyed movement after a group transform', async t => {
  const box = { name: 'Old box', objectId: 'a', position: [1, 0, 0], size: [1, 1, 1], color: '#777777' };
  const { workspace, file } = await open(t, { ...project, modeling: undefined, boxes: [box],
    cinematography: { cameras: [], shots: [], objects: [{ id: 'a', keys: [
      { time: 0, position: [2, 0, 0], rotation: [0, 0, 0] }] }] } });
  await workspace.select('scene', 'a');
  await workspace.update({ projectId: 'scene', expectedRevision: 0, expectedSelectedObjectId: 'a',
    expectedSelectedObjectIds: ['a'], requestId: 'turn-box', changes: [{ objectId: 'a', size: [2, 3, 4], rotation: [0, 90, 0] }] });
  const saved = await loadProject(file);
  assert.deepEqual(saved.boxes[0].size, [2, 3, 4]);
  assert.deepEqual(saved.boxes[0].rotation, [0, 90, 0]);
  const key = saved.cinematography.objects[0].keys[0];
  assert.ok(Math.abs(key.position[0] - 1) < 1e-6 && Math.abs(key.position[2] + 1) < 1e-6);
});

test('focus frames just the selection and retains the current viewing direction', () => {
  const view = { yaw: 71, pitch: -10, fov: 50, target: [98, 3, 12], distance: 40 };
  const fit = fitEditorSelection(view, [[-1, 0, -1], [1, 2, 1]], { width: 800, height: 600 });
  assert.deepEqual(fit.target, [0, 1, 0]);
  assert.equal(fit.yaw, view.yaw);
  assert.equal(fit.pitch, view.pitch);
  assert.ok(fit.distance > 0 && fit.distance < view.distance);
});

test('a scaled character travels the scaled distance and retains vertical hip motion', () => {
  const rotation = [0, 0, 0];
  const keys = [{ time: 0, position: [0, 0, 0], rotation }, { time: 100, position: [1, 1, 1], rotation }];
  const action = { id: 'walk', durationMs: 100, channels: [{ part: 'hips', keys }] };
  const actor = { ...model, rotation, scale: [2, 3, 4], parts: [{ key: 'hips' }], actions: [action] };
  const clip = { id: 'step', actionId: 'walk', startMs: 0, durationMs: 100 };
  assert.deepEqual(skeletalTrajectory(actor, clip, actor).keys.at(-1).position, [2, 0, 4]);
  assert.deepEqual(inPlaceHip(actor, action, 'hips', keys[1], rotation).position, [0, 1, 0]);
});

test('material drill-down replaces the model selection and clears on the next selection', async t => {
  const { workspace } = await open(t, project);
  await workspace.select('scene', 'a', true);
  await workspace.select('scene', 'b', true, true);
  await workspace.select('scene', 'b', true, false, 'seat');
  const material = await workspace.active();
  assert.deepEqual(material.selectedMaterial, { objectId: 'b', part: 'seat' });
  assert.equal(material.selectedObjectId, undefined);
  assert.equal(material.selectedObjectIds, undefined);
  assert.equal(material.revision, 0);
  await assert.rejects(workspace.select('scene', 'b', true, false, 'missing'));
  await assert.rejects(workspace.select('scene', 'a', true, false, 'seat'));
  assert.deepEqual((await workspace.active()).selectedMaterial, material.selectedMaterial);
  await workspace.select('scene', 'a', true);
  assert.equal((await workspace.active()).selectedMaterial, undefined);
  await workspace.select('scene', 'a', true, true);
  assert.equal((await workspace.active()).requestedCameraSelection.id, null);
  await workspace.select('scene', 'b', true, false, 'seat');
  await workspace.select('scene', null, true);
  assert.equal((await workspace.active()).selectedMaterial, undefined);
});

test('deleting the viewport selection cleans scene references in one undoable, revision-checked edit', async t => {
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 10 };
  const cinematography = { cameras: [{ id: 'cam', name: 'Camera', view, lookAt: 'a', gaze: { mode: 'local', point: [0,0,0] } }],
    shots: [], objects: [{ id: 'b', keys: [] }] };
  const { workspace, file } = await open(t, { ...project, cinematography });
  await workspace.select('scene', 'a');
  await workspace.select('scene', 'b', true, true);
  await assert.rejects(workspace.update({ projectId: 'scene', expectedRevision: 0, requestId: 'stale-selection',
    expectedSelectedObjectIds: ['a'], removeObjects: ['a'] }, true), /Selection changed/);
  const request = { projectId: 'scene', expectedRevision: 0, expectedSelectedObjectIds: ['a','b'],
    requestId: 'delete-selection', removeObjects: ['a','b'] };
  const result = await workspace.update(request, true);
  assert.deepEqual(await workspace.update(request, true), result);
  const saved = await loadProject(file);
  assert.deepEqual(saved.modeling.objects, []);
  assert.deepEqual(saved.cinematography.objects, []);
  assert.equal(saved.cinematography.cameras[0].lookAt, undefined);
  assert.equal(saved.cinematography.cameras[0].gaze, undefined);
  assert.equal((await workspace.active()).selectedObjectId, undefined);
  await workspace.restore('scene', result.revision, 'undo');
  assert.equal((await loadProject(file)).cinematography.cameras[0].lookAt, 'a');
});

test('older projects retain saved editor views when edited and reopened', async t => {
  const view = { target: [1, 2, 3], yaw: 24, pitch: 35, distance: 10 };
  const { workspace } = await open(t, { ...project, savedViews: [view] });
  await workspace.update({ projectId: 'scene', expectedRevision: 0, requestId: 'move',
    changes: [{ objectId: 'a', position: [3, 0, 0] }] }, true);
  await workspace.close();
  const reopened = await workspace.open('scene');
  assert.deepEqual(reopened.savedViews, [view]);
  assert.equal(reopened.cinematography, undefined);
});

test('viewport Insert divides the selected movement at half its travelled distance', () => {
  const { insertViewportStation } = require('../dist/node/shared/viewport-path');
  const camera = { id: 'camera', name: 'Camera', view: { target: [0,0,0], yaw: 0, pitch: 0, distance: 1 } };
  const shot = { id: 'move', groupId: 'path', cameraId: camera.id, startMs: 20, durationMs: 1000,
    motion: 'keyframes', pathMode: 'linear',
    keys: [{ at: 0, view: camera.view }, { at: 1, view: { ...camera.view, target: [10,0,0] } }] };
  shot.keys.splice(1, 0, { at: 0.5, view: { ...camera.view, target: [2,0,0] } });
  const item = { shot, start: 20, end: 1020 };
  const split = insertViewportStation(item, [item], camera, () => undefined);
  assert.ok(Math.abs(split.time - 707) <= 2, 'The halfway position lies after the slower first half');
  assert.equal(split.shots[0].durationMs + split.shots[1].durationMs, shot.durationMs);
  assert.equal(split.shots[0].groupId, split.shots[1].groupId);
  assert.ok(split.shots[0].keys.some(key => !key.generated && key.at > 0 && key.at < 1 &&
    Math.abs(key.at * split.shots[0].durationMs - 500) < 1e-6), 'The original station remains editable at the same time');
  assert.deepEqual(split.shots[0].keys.at(-1).view, split.shots[1].keys[0].view);
  for (const constraint of [{ sourceLocked: true }, { follow: { id: 'subject', origin: [0,0,0] } }]) {
    const protectedRange = { ...item, shot: { ...shot, ...constraint } };
    assert.equal(insertViewportStation(protectedRange, [protectedRange], camera, () => undefined), undefined);
  }
});

test('deleting the middle of a viewport path separates the surviving selectable groups', () => {
  const { deleteViewportClips } = require('../dist/node/shared/viewport-path');
  const ranges = ['a', 'b', 'c', 'd'].map((id, i) => ({ start: i * 100, end: (i + 1) * 100,
    shot: { id, cameraId: 'cam', groupId: 'path', durationMs: 100, motion: 'keyframes', keys: [] } }));
  const [first, third, fourth] = deleteViewportClips(ranges, new Set(['b']));
  assert.equal(first.groupId, 'path');
  assert.notEqual(first.groupId, third.groupId);
  assert.equal(third.groupId, fourth.groupId);
  assert.deepEqual([first.startMs, third.startMs, fourth.startMs], [0, 200, 300]);
});

test('the character menu requires a single character selection, including legacy clip-based characters', () => {
  const { selectedCharacterId } = require('../dist/node/shared/project');
  const actor = { ...model, actions: [{ id: 'idle' }] };
  const prop = { ...model, objectId: 'prop' };
  const scenery = { ...actor, objectId: 'background', role: 'surroundings' };
  const legacy = { ...model, objectId: 'legacy' };
  const scene = { ...project, modeling: { ...project.modeling, objects: [actor, prop, scenery, legacy] },
    cinematography: { objects: [{ id: 'legacy', keys: [], clips: [{ id: 'walk' }] }] } };
  const selected = (id, extra) => selectedCharacterId({ ...scene, selectedObjectId: id, ...extra });
  assert.equal(selected('a'), 'a');
  assert.equal(selected('legacy'), 'legacy');
  assert.equal(selected('a', { selectedObjectIds: ['prop', 'a'] }), undefined);
  assert.equal(selected('a', { selectedMaterial: { objectId: 'background', part: 'seat' } }), undefined);
  for (const id of [undefined, 'prop', 'background', 'light', 'camera']) assert.equal(selected(id), undefined);
});
