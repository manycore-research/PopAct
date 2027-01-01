const { cameraPath } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { randomUUID } = require('node:crypto');
const { mkdtemp, rm, truncate, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { Workspace } = require('../dist/node/runtime/workspace');
const { DesktopModelLibrary } = require('../dist/node/desktop/model-library');
const { importIntoProject } = require('../dist/node/desktop/project-import');
const { maxAssetBytes } = require('../dist/node/shared/asset-limits');

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-project-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const project = await workspace.create('古代小院', undefined, true);
  const files = new Map();
  const library = new DesktopModelLibrary({ webContents: { send(_event, key, request) {
    if (request.kind === 'import') {
      files.set(request.id, request.bytes);
      library.complete(key, true);
    } else if (request.kind === 'read') {
      library.complete(key, files.get(request.id) ?? null);
    } else throw new Error('Unexpected library operation');
  } } });
  workspace.setLocalAssetReader(id => library.readAsset(id));
  const run = async (source, pick = () => assert.fail('Unexpected file chooser'), selectImportedModel = false) => {
    const scene = await workspace.active();
    return importIntoProject(workspace, library, pick, { projectId: project.projectId,
      expectedRevision: scene.revision, requestId: randomUUID(), source, selectImportedModel });
  };
  return { dir, workspace, library, files, run, projectId: project.projectId };
}

test('importing a GLB from the asset library saves it without placing it in the active project', async t => {
  const { dir, workspace, library, files } = await setup(t);
  const path = join(dir, 'triangle.glb');
  const bytes = await createTriangleGlb();
  await writeFile(path, bytes);
  const before = await workspace.active();

  assert.equal(await library.importFromPicker(async () => path), 'imported');
  assert.deepEqual([...files.values()].map(file => Buffer.from(file)), [bytes]);
  assert.deepEqual(await workspace.active(), before);
});

test('asset library import leaves the library empty on cancellation, invalid files and oversized files', async t => {
  const { dir, library, files } = await setup(t);
  assert.equal(await library.importFromPicker(async () => undefined), 'cancelled');

  const unsupported = join(dir, 'triangle.obj');
  await writeFile(unsupported, await createTriangleGlb());
  assert.equal(await library.importFromPicker(async () => unsupported), 'invalidFile');

  const invalid = join(dir, 'invalid.glb');
  await writeFile(invalid, 'invalid');
  assert.equal(await library.importFromPicker(async () => invalid), 'invalidFile');
  await truncate(invalid, maxAssetBytes + 1);
  assert.equal(await library.importFromPicker(async () => invalid), 'fileTooLarge');
  assert.equal(files.size, 0);
});

test('file and library imports share GLB bytes, keep original dimensions and survive duplication', async t => {
  const { dir, workspace, run, projectId } = await setup(t);
  const file = join(dir, 'triangle.glb');
  const bytes = await createTriangleGlb();
  await writeFile(file, bytes);
  assert.equal(await run({ kind: 'localModel' }, extension => { assert.equal(extension, 'glb'); return file; }), 'imported');
  const first = await workspace.active();
  assert.equal(first.selectedObjectId, undefined);
  const [instance] = first.assetInstances;
  const [resource] = first.assetResources;
  const size = Math.max(...resource.max.map((n, i) => n - resource.min[i]));
  assert.deepEqual(instance.scale, [size, size, size]);
  assert.deepEqual(instance.position, [(resource.min[0] + resource.max[0]) / 2, resource.min[1],
    (resource.min[2] + resource.max[2]) / 2]);
  assert.equal(await run({ kind: 'libraryModel', localAssetId: instance.localAssetId, name: instance.name }), 'imported');
  const placed = await workspace.active();
  assert.equal(placed.assetInstances.length, 2);
  assert.equal(placed.assetResources.length, 1);
  assert.notEqual(placed.assetInstances[1].objectId, instance.objectId);
  assert.deepEqual(placed.assetInstances[1].position, [0, 0, 0]);
  await workspace.restore(projectId, placed.revision, 'undo');
  assert.deepEqual((await workspace.active()).assetInstances, [instance]);
  const copy = await workspace.duplicateProject(projectId, '副本');
  assert.equal(copy.name, '古代小院 副本');
  await workspace.open(projectId);
  await workspace.open(copy.projectId);
  assert.deepEqual(Buffer.from(await workspace.readProjectResource(copy.projectId, resource.resourceId)), bytes);
});

test('editor model imports can select the newly placed instance from either source', async t => {
  const { dir, workspace, run } = await setup(t);
  const file = join(dir, 'triangle.glb');
  await writeFile(file, await createTriangleGlb());
  assert.equal(await run({ kind: 'localModel' }, () => file, true), 'imported');
  const first = await workspace.active();
  const [instance] = first.assetInstances;
  assert.equal(first.selectedObjectId, instance.objectId);

  assert.equal(await run({ kind: 'libraryModel', localAssetId: instance.localAssetId, name: instance.name }, undefined, true), 'imported');
  const second = await workspace.active();
  assert.equal(second.selectedObjectId, second.assetInstances[1].objectId);
  assert.notEqual(second.selectedObjectId, instance.objectId);

  assert.equal(await run({ kind: 'localModel' }, () => undefined, true), 'cancelled');
  assert.equal((await workspace.active()).selectedObjectId, second.selectedObjectId);
});

test('trajectory appends editable keys after existing shots and restores the original sequence in one undo', async t => {
  const { dir, workspace, run, projectId } = await setup(t);
  const trajectory = join(dir, 'camera-path.json');
  const path = cameraPath();
  await writeFile(trajectory, JSON.stringify(path));
  const camera = { id: 'original', name: 'Original', aspect: 16 / 9, view: path.keys[0].view };
  const original = { cameras: [camera], shots: [
    { id: 'first', cameraId: camera.id, startMs: 200, durationMs: 800, motion: 'keyframes', keys: [] }
  ] };
  await workspace.update({ projectId, expectedRevision: 0, requestId: randomUUID(), cinematography: original }, true);
  assert.equal(await run({ kind: 'cameraPath' }, extension => { assert.equal(extension, 'json'); return trajectory; }), 'imported');
  const scene = await workspace.active();
  const { cameras, shots } = scene.cinematography;
  assert.equal(cameras.length, 2);
  assert.equal(shots.length, 2);
  assert.deepEqual(shots[0], original.shots[0]);
  assert.equal(shots[1].cameraId, cameras[1].id);
  assert.equal(shots[1].startMs, 1000);
  assert.equal(shots[1].durationMs, path.durationMs);
  assert.deepEqual(shots[1].keys, path.keys);
  assert.deepEqual(cameras[1].view, path.keys[0].view);
  await workspace.restore(projectId, scene.revision, 'undo');
  assert.deepEqual((await workspace.active()).cinematography, original);
});

test('cancel, invalid files, oversized GLB and changing tabs leave the scene untouched', async t => {
  const { dir, workspace, run, projectId } = await setup(t);
  for (const kind of ['localModel', 'cameraPath']) assert.equal(await run({ kind }, () => undefined), 'cancelled');
  const invalid = join(dir, 'invalid.glb');
  await writeFile(invalid, 'invalid');
  assert.equal(await run({ kind: 'localModel' }, () => invalid), 'failed');
  await truncate(invalid, maxAssetBytes + 1);
  assert.equal(await run({ kind: 'localModel' }, () => invalid), 'fileTooLarge');
  const trajectory = join(dir, 'camera-path.json');
  const path = cameraPath();
  await writeFile(trajectory, JSON.stringify(path));
  path.keys[1].at = 0;
  const invalidPath = join(dir, 'invalid-path.json');
  await writeFile(invalidPath, JSON.stringify(path));
  assert.equal(await run({ kind: 'cameraPath' }, () => invalidPath), 'invalidPath');
  assert.equal((await workspace.active()).revision, 0);
  assert.equal(await run({ kind: 'cameraPath' }, async () => {
    await workspace.create('Other', undefined, true);
    return trajectory;
  }), 'changed');
  assert.equal((await workspace.active()).revision, 0);
  await workspace.open(projectId);
  assert.equal((await workspace.active()).revision, 0);
});
