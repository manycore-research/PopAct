const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openPromise } = require('yauzl');
const { NodeIO } = require('@gltf-transform/core');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { Workspace } = require('../dist/node/runtime/workspace');
const { loadProject } = require('../dist/node/runtime/project');
const { exportWebPlayer } = require('../dist/node/runtime/web-project-export');
const { encodeSceneGlb } = require('../dist/node/runtime/scene-glb');
const { blenderTimeline } = require('../dist/node/exports/blender/timeline');

test('package restores edits without original files, offline player and GLB export preserve tracks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'web-delivery-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'page.html');
  const model = join(dir, 'asset.glb');
  const bytes = await createTriangleGlb();
  await writeFile(model, bytes);
  const manifest = { version: 1, width: 640, height: 360, durationMs: 1000, resources: ['asset.glb'],
    objects: [{ objectId: 'a', name: 'Model', assetId: 'asset.glb' }],
    cinematography: { cameras: [], shots: [], objects: [{ id: 'a',
      keys: [0, 1000].map(time => ({ time, position: [0, time / 100, 0], rotation: [0, 0, 0] })) }] } };
  await writeFile(path, '<script id="popact-web" type="application/json">' + JSON.stringify(manifest) + '</script>');
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.importProjectFile(path);
  const placement = { projectId, requestId: 'place', expectedRevision: 0, addAssetInstances: {
    generationTaskId: 'task', localAssetId: 'library', webObjectIds: ['a'],
    instances: [{ name: 'Model', position: [5, 0, 0] }]
  } };
  workspace.setLocalAssetReader(async () => Buffer.from('other'));
  await assert.rejects(workspace.update(placement), /selected local GLB/);
  workspace.setLocalAssetReader(async () => bytes);
  const result = await workspace.update(placement);
  assert.deepEqual(result.objectIds, ['a']);
  assert.deepEqual(await workspace.update(placement), result);
  assert.deepEqual((await workspace.generationPlacement(projectId, 'task', 'library')).objectIds, ['a']);
  const file = await workspace.exportProjectFile(projectId, 1, join(dir, 'file.o3studio'));
  await workspace.deleteProject(projectId, 1);
  await rm(path);
  await rm(model);
  const restored = await workspace.importProjectFile(file);
  const project = await loadProject(join(dir, restored.projectId + '.json'));
  assert.deepEqual(project.webScene.objects[0].position, [5, 0, 0]);
  const glb = await new NodeIO().readBinary(await encodeSceneGlb(project));
  assert.equal(glb.getRoot().listMeshes().length, 1);
  assert.equal(glb.getRoot().listAnimations()[0].listChannels().length, 3);
  assert.ok([...blenderTimeline(project)].some(item => item.kind === 'object' && item.id === 'a'));
  const receipt = await workspace.update({ projectId: restored.projectId, expectedRevision: restored.revision, requestId: 'local-receipt',
    webChanges: [{ objectId: 'a', visible: false }] });
  const snapshot = workspace.snapshotForWebVideo(restored.projectId, receipt.revision);
  // Exercise the exporter directly with a project object that contains a runtime-only receipt.
  const editedScene = { ...snapshot, editReceipts: [{ requestId: 'local-receipt', result: receipt }] };
  const html = await readFile(await exportWebPlayer(editedScene, join(dir, 'page.html'), 'html'), 'utf8');
  const playerScene = JSON.parse(html.match(/<script id="project" type="application\/json">(.*?)<\/script>/s)[1]);
  assert.equal(playerScene.editReceipts, undefined, 'a shared player must never include local edit receipts');
  assert.equal(playerScene.webScene.objects[0].visible, false, 'the player keeps the saved object edit');
  assert.ok(html.includes('data:model/gltf-binary;base64,'));
  assert.ok(html.includes('allow-scripts'));
  const zip = await openPromise(await exportWebPlayer(editedScene, join(dir, 'page.zip'), 'zip'));
  for await (const entry of zip.eachEntry()) {
    assert.equal(entry.fileName, 'index.html');
    assert.equal(entry.uncompressedSize, Buffer.byteLength(html));
  }
});
