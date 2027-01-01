const { test } = require('node:test');
const assert = require('node:assert/strict');
const { updateScene } = require('../dist/node/runtime/edit');
const { prepareWorkspaceEdit } = require('../dist/node/runtime/workspace-edit');

const key = { time: 100, position: [-5.160000119, 8.67500002, -1.30000001], rotation: [2, 3, 4] };
const change = { objectId: 'a', timeMs: 100, positionDelta: { y: 0.25 } };
const edit = objectKeyChanges => updateScene.parse({ projectId: 'test', requestId: 'm', expectedRevision: 0, objectKeyChanges });
const scene = () => ({
  projectId: 'test', name: 'test', revision: 0,
  boxes: [{ objectId: 'a', name: 'A', color: '#eeeeee', size: [1, 2, 3], position: [0, 0, 0] }],
  cinematography: { cameras: [], shots: [], objects: [{ id: 'a', keys: [structuredClone(key)] }] }
});
const apply = (s, changes) => prepareWorkspaceEdit(s, edit(changes), 'test.json', undefined, undefined);

test('relative root edit preserves exact axes, original data and retry identity', async () => {
  const s = scene();
  const { next, result } = await apply(s, [change]);
  assert.deepEqual(next.cinematography.objects[0].keys[0], {
    ...key, position: [key.position[0], key.position[1] + 0.25, key.position[2]]
  });
  assert.deepEqual(s, scene());
  assert.deepEqual(await apply(next, [change]), { result });
});

test('explicit segment required, absolute zero accepted', async () => {
  const s = scene();
  s.cinematography.objects[0] = { id: 'a', keys: [], segments: [
    { id: 'seg', startMs: 0, durationMs: 200, keys: [structuredClone(key)] }
  ] };
  await assert.rejects(apply(s, [change]), /existing root/);
  const { next } = await apply(s, [{ objectId: 'a', timeMs: 100, segmentId: 'seg', position: { x: 0 } }]);
  assert.deepEqual(next.cinematography.objects[0].segments[0].keys[0].position, [0, ...key.position.slice(1)]);
});

test('invalid and duplicate writes fail atomically', async () => {
  const s = scene();
  for (const bad of [{ positionDelta: {} }, { position: { x: 1 } }, { positionDelta: { x: Infinity } }]) {
    assert.throws(() => edit([{ ...change, ...bad }]));
  }
  await assert.rejects(apply(s, [change, change]), /Duplicate/);
  await assert.rejects(apply(s, [change, { ...change, timeMs: 101 }]), /existing root/);
  assert.deepEqual(s, scene());
});
