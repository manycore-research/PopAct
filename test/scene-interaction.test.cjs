const { characterAnimation } = require('./fixtures/character-animation.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Workspace } = require('../dist/node/runtime/workspace');
const { broadcastScene } = require('../dist/node/desktop/scene-broadcast');
const { subscribeScene } = require('../dist/node/shared/scene-subscription');

function bridge(read) {
  const listeners = new Map();
  function on(channel, callback) {
    listeners.set(channel, callback);
    return () => listeners.delete(channel);
  }
  return {
    onSceneChanged: fn => on('studio:scene-changed', fn),
    onSceneInteraction: fn => on('studio:scene-interaction', fn),
    getActiveScene: read,
    send(channel, ...args) { listeners.get(channel)?.(...structuredClone(args)); }
  };
}

test('selection, camera selection, and view broadcasts apply to the existing geometry and sequence', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-scene-interaction-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const example = characterAnimation();
  const { projectId, revision } = example;
  const file = join(dir, 'project.json');
  await writeFile(file, JSON.stringify(example));
  let channel, payload, current, summary, reads = 0;
  const receiver = bridge(() => { reads++; return workspace.active(true); });
  const sender = { send(name, ...args) {
    channel = name;
    payload = args;
    receiver.send(name, ...args);
  } };
  const workspace = new Workspace(dir, file, (...args) => broadcastScene(sender, workspace, ...args));
  await workspace.init();
  const subscription = subscribeScene(receiver, (scene, row) => { current = scene; summary = row; }, assert.fail);
  t.after(subscription.unsubscribe);
  await subscription.ready;
  await workspace.open(projectId);
  assert.equal(summary.projectId, projectId);
  const model = example.modeling.objects[0], camera = example.cinematography.cameras[0];
  await workspace.update({ projectId, expectedRevision: revision, requestId: 'move', changes: [{ objectId: model.objectId, position: [2, 1, 0] }] });
  assert.ok(current.objectEdit);
  await workspace.previewTimeline(projectId, revision + 1, { timeMs: 0, playing: false, layout: 'dual' });
  const base = current;
  async function checkInteraction(action) {
    await action;
    assert.equal(channel, 'studio:scene-interaction');
    assert.equal(payload.length, 1);
    for (const key of ['modeling', 'island', 'boxes', 'cinematography', 'objectEdit']) assert.ok(!(key in payload[0]), key);
    assert.equal(current.modeling, base.modeling);
    assert.equal(current.cinematography, base.cinematography);
    assert.equal(current.objectEdit, undefined);
    assert.equal(summary, null);
    assert.deepEqual(JSON.parse(JSON.stringify(current)), JSON.parse(JSON.stringify(await workspace.active(true))));
  }
  await checkInteraction(workspace.select(projectId, model.objectId, true));
  await checkInteraction(workspace.setView(projectId, 'back', { target: [1, 2, 3], distance: 4 }));
  assert.equal(current.requestedTimeline, undefined);
  await checkInteraction(workspace.selectCamera(projectId, camera.id, 'camera-station'));
  assert.equal(current.selectedObjectId, undefined);
  assert.equal(current.timelineSelectionId, 'camera-station');
  await checkInteraction(workspace.select(projectId, model.objectId, true, false, undefined, 'character-key'));
  assert.equal(current.requestedCameraSelection, undefined);
  assert.equal(current.timelineSelectionId, 'character-key');
  await checkInteraction(workspace.select(projectId, null, true));
  assert.equal(current.requestedCameraSelection.id, null);
  assert.equal(current.timelineSelectionId, undefined);
  await checkInteraction(workspace.select(projectId, model.objectId, true));
  assert.equal(current.requestedCameraSelection, undefined);
  assert.equal(reads, 1, 'Matching revisions only need the initial read');
  await workspace.close();
  assert.equal(current, null);
});

test('missing revisions coalesce a burst into a single snapshot with the latest interaction', async () => {
  const reads = [], applied = [];
  const studio = bridge(() => new Promise(resolve => reads.push(resolve)));
  const subscription = subscribeScene(studio, scene => applied.push(scene), assert.fail);
  const base = { projectId: 'scene', revision: 1, boxes: [] };
  reads.shift()(base);
  await subscription.ready;
  const next = { ...base, revision: 2, boxes: [{ name: 'new' }] };
  for (const id of ['a', 'b', 'c']) studio.send('studio:scene-interaction', { projectId: 'scene', revision: 2, selectedObjectId: id });
  assert.equal(reads.length, 1);
  assert.equal(applied.length, 1, 'The old revision must never receive a new selection');
  reads.shift()({ ...next, selectedObjectId: 'a' });
  await new Promise(setImmediate);
  assert.equal(applied.at(-1).selectedObjectId, 'c');
  assert.equal(applied.at(-1).boxes, next.boxes);
  assert.equal(reads.length, 0);
  subscription.unsubscribe();
});

test('late replies cannot reopen a closed project or replace a new project with the same revision', async () => {
  const reads = [], applied = [];
  const studio = bridge(() => new Promise(resolve => reads.push(resolve)));
  const subscription = subscribeScene(studio, scene => applied.push(scene), assert.fail);
  const old = { projectId: 'old', revision: 1, boxes: [] };
  const next = { ...old, projectId: 'new' };
  studio.send('studio:scene-changed', old, null);
  studio.send('studio:scene-interaction', { projectId: 'new', revision: 1, selectedObjectId: 'a' });
  reads.shift()(old);
  await new Promise(setImmediate);
  assert.equal(reads.length, 1, 'The old response must be replaced after a project switch');
  studio.send('studio:scene-changed', next, null);
  studio.send('studio:scene-changed', null, null);
  reads.shift()(next);
  await subscription.ready;
  assert.deepEqual(applied, [old, next, null]);
  subscription.unsubscribe();
  studio.send('studio:scene-changed', old, null);
  assert.equal(applied.length, 3);
});
