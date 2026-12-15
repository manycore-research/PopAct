const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Workspace } = require('../dist/node/runtime/workspace');
const { lightSource } = require('../dist/node/shared/studio-light');
const { sceneTargets } = require('../dist/node/shared/camera-targets');
const { moveSoftboxKey, softboxPosition, softboxTarget } = require('../dist/node/shared/softbox-motion');

const lamp = { name: 'Key', position: [1,2,3], target: [0,0,0], size: [1,2], range: 9, color: '#ffedce', intensity: 2 };

test('retiming a light key across its neighbor preserves authored positions and occupied keys', () => {
  const positions = [[2, 1, 4], [-3, 0, 1], [6, 2, -5]];
  const box = { ...lamp, follow: { id: 'subject', origin: [1, 2, 3] },
    positionKeys: positions.map((position, i) => ({ time: 250 + 500 * i, position })) };
  const moved = moveSoftboxKey(box, 1250, 0);
  assert.deepEqual(moved.positionKeys, [
    { time: 0, position: positions[2] }, { time: 250, position: positions[0] }, { time: 750, position: positions[1] }
  ]);
  assert.deepEqual(softboxPosition(moved, 0, () => [2, 4, 6]), [7, 4, -2]);
  assert.deepEqual(box.positionKeys.map(key => key.time), [250, 750, 1250]);
  assert.equal(moveSoftboxKey(box, 1250, 250), box);
  assert.equal(moveSoftboxKey(box, 1250, 1250), box);
  assert.equal(moveSoftboxKey(box, 100, 0), box);
});

test('switching a selected light retains its editable path, bindings and per-type parameters on disk', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-light-types-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const studio = new Workspace(dir, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Types', 'empty');
  await studio.open(projectId);
  const { objectIds: [id] } = await studio.update({ projectId, requestId: 'target', expectedRevision: 0,
    addModels: [{ name: 'Stand', position: [1,1,1], rotation: [0,0,0],
      parts: [{ key: 'leg', color: '#555555', geometry: { kind: 'primitive', form: 'box', size: [1,2,1] } }] }] });
  const authored = { ...lamp, follow: { id, origin: [0,1,1] }, lookAt: id, exposure: 1, roll: 20,
    positionKeys: [{ time: 0, position: [1,2,3] }, { time: 2000, position: [1,4,3] }] };
  let revision = 1;
  const write = (box, requestId) => studio.update({ projectId, requestId, expectedRevision: revision,
    expectedSelectedObjectId: box.objectId, environment: { lighting: 'studio', softboxes: [box] } });
  await write(authored, 'legacy-area');
  revision++;
  const [original] = (await studio.active()).modeling.softboxes;
  assert.deepEqual(lightSource(original), { type: 'area', width: 1, height: 2 });
  await studio.select(projectId, original.objectId);
  let box = original;
  for (const patch of [{ type: 'point', radius: 0.24 }, { type: 'sun', sunAngle: 1.4 },
    { type: 'spot', spotAngle: 72, spotBlend: 0.7 }, { type: 'area' }, { type: 'point' }]) {
    box = { ...box, ...patch };
    await write(box, 'switch-' + revision);
    revision++;
    const scene = await studio.active();
    assert.equal(scene.selectedObjectId, original.objectId);
    assert.deepEqual(scene.modeling.softboxes[0], box);
    assert.deepEqual(softboxPosition(box, 1000, sceneTargets(scene)), [2,3,3]);
    assert.deepEqual(softboxTarget(box, 1000, sceneTargets(scene)), [1,1,1]);
  }
  assert.deepEqual((await studio.open(projectId)).modeling.softboxes[0], { ...original, type: 'point',
    radius: 0.24, sunAngle: 1.4, spotAngle: 72, spotBlend: 0.7 });
});

test('new light channels and mesh instance bindings survive saving and reopening; invalid edits preserve the rig', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-animated-light-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Emitters', 'empty');
  await workspace.open(projectId);
  const edit = async (requestId, change) => workspace.update({ projectId, requestId,
    expectedRevision: (await workspace.active()).revision, ...change });
  const { objectIds: [owner] } = await edit('owner', { addModels: [{ name: 'Panel', position: [0,0,0],
    rotation: [0,0,0], parts: [{ key: 'face', color: '#ffffff', geometry: { kind: 'primitive', form: 'box', size: [1,1,1] } }] }] });
  const keys = (a, b) => [{ time: 0, value: a }, { time: 1000, value: b }];
  const disk = { ...lamp, type: 'disk', diskRadius: 0.25, animation: { radius: keys(0.25, 1),
    color: keys([0,0,0], [1,1,1]), rotation: keys([0,0,0], [0,360,0]), exposure: keys(-1,1) } };
  const mesh = { ...lamp, name: 'Emitter', type: 'mesh', meshBinding: { objectId: owner, subMeshIndex: 3 } };
  const ies = { ...lamp, name: 'Profile', type: 'ies', iesIndex: '14' };
  await edit('rig', { environment: { softboxes: [disk, mesh, ies] } });
  const saved = (await workspace.active()).modeling.softboxes;
  const reopened = await workspace.open(projectId);
  assert.deepEqual(reopened.modeling.softboxes, saved);
  assert.deepEqual(saved[0].animation, disk.animation);
  assert.deepEqual(saved[1].meshBinding, mesh.meshBinding);
  const { lightValues, colorHex } = require('../dist/node/shared/light-animation');
  const mid = lightValues(saved[0], 500);
  assert.deepEqual(mid.rotation, [0,180,0]);
  assert.equal(mid.radius, 0.625);
  assert.equal(mid.exposure, 0);
  assert.equal(colorHex(mid.color), '#bcbcbc');
  await assert.rejects(edit('unknown', { environment: { softboxes: [{ ...mesh, meshBinding: { objectId: 'unknown', subMeshIndex: 0 } }] } }),
    /model for the mesh light/);
  await assert.rejects(edit('duplicate', { environment: { softboxes: [mesh, { ...mesh, name: 'Other' }] } }), /one mesh light/);
  assert.deepEqual((await workspace.active()).modeling.softboxes, saved);
  await edit('remove-owner', { removeObjects: [owner] });
  assert.deepEqual((await workspace.active()).modeling.softboxes.map(box => box.type), ['disk', 'ies']);
});
