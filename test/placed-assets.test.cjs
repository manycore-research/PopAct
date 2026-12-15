const { characterAnimation } = require('./fixtures/character-animation.cjs');
const { speakerProject } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NodeIO } = require('@gltf-transform/core');
const { validateBytes } = require('gltf-validator');
const { Workspace } = require('../dist/node/runtime/workspace');
const { exportSceneGlb } = require('../dist/node/runtime/glb-export');
const { useOfflineFallbacks } = require('../dist/node/shared/glb-compat');

test('optional compression uses embedded fallback geometry while required offline codecs are detected', () => {
  const source = { extensionsUsed: ['KHR_draco_mesh_compression'], accessors: [{ bufferView: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: {} } }] }] };
  for (const codec of ['KHR_draco_mesh_compression', 'KHR_meshopt_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'])
    assert.throws(() => useOfflineFallbacks({ ...source, extensionsRequired: [codec] }), /decoder/);
  assert.throws(() => useOfflineFallbacks({ ...structuredClone(source), accessors: [{}] }), /fallback/);
  assert.equal(useOfflineFallbacks(source), true);
  assert.deepEqual(source.extensionsUsed, []);
  assert.equal(source.meshes[0].primitives[0].extensions.KHR_draco_mesh_compression, undefined);
});

test('historical box projects keep their original objects when an asset is placed and undone', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-legacy-asset-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'speaker.json'), JSON.stringify(speakerProject()));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const original = await studio.open('product-demo');
  assert.equal(original.assetResources, undefined);
  assert.equal(original.assetInstances, undefined);
  studio.setLocalAssetReader(createTriangleGlb);
  const { objectIds, revision } = await studio.update({ projectId: original.projectId,
    expectedRevision: original.revision, requestId: 'legacy-place',
    addAssetInstances: { localAssetId: 'lamp', instances: [{ name: 'Lamp', position: [0, 0, 0] }] } });
  const scene = await studio.active();
  assert.deepEqual(scene.boxes, original.boxes);
  assert.equal(scene.assetInstances[0].objectId, objectIds[0]);
  await studio.select(original.projectId, objectIds[0]);
  await studio.restore(original.projectId, revision, 'undo');
  const undone = await studio.active();
  assert.deepEqual(undone.boxes, original.boxes);
  assert.equal(undone.selectedObjectId, undefined);
  assert.equal(undone.assetInstances, undefined);
});

test('a duplicate keeps scene bindings and owns its GLBs after the original is deleted', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-project-copy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sourceFile = join(directory, 'original.json');
  await writeFile(sourceFile, JSON.stringify(characterAnimation()));
  const studio = new Workspace(directory, sourceFile, () => {});
  await studio.init(true);
  const source = await studio.active();
  const bytes = await createTriangleGlb();
  studio.setLocalAssetReader(async () => bytes);
  await studio.update({ projectId: source.projectId, expectedRevision: source.revision, requestId: 'place-lamp',
    addAssetInstances: { generationTaskId: 'original-task', localAssetId: 'lamp', instances: [{ name: 'Lamp', position: [0, 0, 0] }] } });
  const saved = await studio.active();
  const copy = await studio.duplicateProject(source.projectId, '副本');
  const resourceId = saved.assetResources[0].resourceId;
  assert.notEqual(copy.projectId, source.projectId);
  assert.equal(copy.name, source.name + ' 副本');
  assert.deepEqual(await studio.active(), { ...saved, projectId: copy.projectId, name: copy.name, revision: 0 });
  assert.deepEqual(studio.historyState, { canUndo: false, canRedo: false });
  assert.equal(await studio.generationPlacement(copy.projectId, 'original-task', 'lamp'), undefined);
  await studio.deleteProject(source.projectId);
  const reopened = new Workspace(directory, undefined, () => {});
  await reopened.init();
  await reopened.open(copy.projectId);
  assert.deepEqual(await reopened.readProjectResource(copy.projectId, resourceId), bytes);

  const assetPath = join(directory, copy.projectId + '.json.assets', resourceId + '.glb');
  const before = (await readdir(directory)).sort();
  const corrupt = Buffer.from(bytes);
  corrupt[corrupt.length - 1] ^= 1;
  await writeFile(assetPath, corrupt);
  await assert.rejects(reopened.duplicateProject(copy.projectId, '副本'), /damaged/);
  assert.deepEqual((await readdir(directory)).sort(), before);
  assert.deepEqual((await reopened.listSummaries()).map(project => project.projectId), [copy.projectId]);
  assert.equal((await reopened.active()).projectId, copy.projectId);
});

test('one generated GLB survives placement replay, editing, restart, independent removal and export', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-placed-asset-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const makeStudio = () => new Workspace(directory, undefined, () => {});
  let studio = makeStudio();
  await studio.init();
  const { projectId } = await studio.create('Lamps');
  await studio.open(projectId);
  const lamp = await createTriangleGlb();
  let reads = 0;
  studio.setLocalAssetReader(async id => { assert.equal(id, 'lamp'); reads++; return lamp; });
  const placements = [0, 2, 4].map(x => ({ name: 'Lamp', position: [x, 0, 1] }));
  const place = { projectId, expectedRevision: 0, requestId: 'place-1',
    addAssetInstances: { localAssetId: 'lamp', generationTaskId: 'task-1', instances: placements } };
  const result = await studio.update(place);
  assert.equal(new Set(result.objectIds).size, 3);
  assert.deepEqual(await studio.update(place), result);
  assert.equal(reads, 1);
  await assert.rejects(studio.update({ ...place, requestId: 'duplicate', expectedRevision: 1 }), { code: 'request_conflict' });
  await assert.rejects(studio.update({ ...place, addAssetInstances: { ...place.addAssetInstances, instances: [placements[0]] } }), { code: 'request_conflict' });
  assert.equal((await readdir(result.savedPath + '.assets')).length, 1);
  assert.equal((await studio.active()).assetResources.length, 1);
  await studio.close();
  studio = makeStudio();
  await studio.init();
  assert.deepEqual(await studio.generationPlacement(projectId, 'task-1', 'lamp'), { requestId: place.requestId, objectIds: result.objectIds });
  assert.equal(await studio.generationPlacement(projectId, 'task-1', 'other'), undefined);
  const scene = await studio.open(projectId);
  const [first, second, third] = result.objectIds;
  assert.deepEqual(scene.assetInstances.map(object => object.objectId), [first, second, third]);
  assert.deepEqual(await studio.readProjectResource(projectId, scene.assetResources[0].resourceId), lamp);
  await assert.rejects(studio.readProjectResource(projectId, '../other'), { code: 'unknown_asset' });
  await studio.select(projectId, first);
  await studio.update({ projectId, expectedRevision: 1, requestId: 'edit', expectedSelectedObjectId: first,
    changes: [{ objectId: first, position: [3, 0, -1], rotation: [0, 45, 0], scale: [2, 2, 2] }] }, true);
  await studio.update({ projectId, expectedRevision: 2, requestId: 'delete', removeAssetInstances: [second] });
  const edited = await studio.active();
  assert.deepEqual(edited.assetInstances.map(object => object.objectId), [first, third]);
  assert.deepEqual(edited.assetInstances[0].scale, [2, 2, 2]);
  assert.deepEqual(edited.assetInstances[1].position, placements[2].position);
  const { path } = await exportSceneGlb(studio, { projectId, revision: 3 }, directory);
  const bytes = await readFile(path);
  const { issues } = await validateBytes(bytes);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  const root = (await new NodeIO().readBinary(bytes)).getRoot();
  const nodes = root.listNodes().filter(node => node.getExtras().objectId);
  assert.deepEqual(nodes.map(node => node.getExtras().objectId).sort(), [first, third].sort());
  assert.equal(root.listMeshes().length, (await new NodeIO().readBinary(lamp)).getRoot().listMeshes().length);
});
