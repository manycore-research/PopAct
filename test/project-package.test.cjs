const { characterAnimation } = require('./fixtures/character-animation.cjs');
const assert = require('node:assert/strict');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { buffer } = require('node:stream/consumers');
const { test } = require('node:test');
const { openPromise } = require('yauzl');
const { ZipFile } = require('yazl');
const { decodeScene } = require('../dist/node/runtime/scene-file');
const { Workspace } = require('../dist/node/runtime/workspace');

test('project package preserves the editable sequence and bundles each placed model once', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-package-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'working.json');
  await writeFile(file, JSON.stringify(characterAnimation()));
  let workspace = new Workspace(directory, file, () => {});
  await workspace.init(true);
  const initial = await workspace.active();
  const lamp = await createTriangleGlb();
  workspace.setLocalAssetReader(async () => lamp);
  await workspace.update({ projectId: initial.projectId, expectedRevision: initial.revision, requestId: 'place-lamps',
    addAssetInstances: { localAssetId: 'lamp', instances: [
      { name: 'Lamp A', position: [0, 0, 0] }, { name: 'Lamp B', position: [2, 0, 0] }
    ] } });
  // Simulate a legacy project whose GLB carries saved Pro material overrides.
  const saved = JSON.parse(await readFile(file, 'utf8'));
  const instance = saved.extensions.assetInstances[0];
  const cloudMaterials = [{ resourceId: instance.resourceId, meshId: 'lamp', part: 'node/0/primitive/0',
    componentIndex: 0, state: { targetMaterialId: 'brass', overrides: { roughness: 0.25 } } }];
  instance.cloudMaterials = cloudMaterials;
  await writeFile(file, JSON.stringify(saved));
  workspace = new Workspace(directory, file, () => {});
  await workspace.init(true);
  const scene = await workspace.active();
  assert.deepEqual(scene.assetInstances[0].cloudMaterials, cloudMaterials);
  const destination = join(directory, 'sequence.o3studio');
  const assetName = scene.assetResources[0].resourceId + '.glb';
  await assert.rejects(workspace.exportProjectFile(scene.projectId, initial.revision, destination), /active scene/);
  await workspace.exportProjectFile(scene.projectId, scene.revision, destination);
  const archive = await openPromise(destination);
  const entries = new Map();
  try {
    for await (const entry of archive.eachEntry()) {
      assert.ok(!entries.has(entry.fileName));
      entries.set(entry.fileName, await buffer(await archive.openReadStreamPromise(entry)));
    }
  } finally { archive.close(); }
  assert.deepEqual([...entries.keys()].sort(), ['project.json', 'project.json.assets/' + assetName]);
  assert.deepEqual(entries.get('project.json.assets/' + assetName), lamp);
  const restored = decodeScene(JSON.parse(entries.get('project.json').toString('utf8')));
  assert.deepEqual(JSON.parse(JSON.stringify(restored)), JSON.parse(JSON.stringify(scene)));
  assert.ok(restored.cinematography.shots.length && restored.cinematography.objects.length);
  assert.equal(restored.editReceipts, undefined);

  // A failed replacement must leave the last good export intact.
  const original = await readFile(destination);
  const files = (await readdir(directory)).sort();
  const broken = Buffer.from(lamp);
  broken[broken.length - 1] ^= 1;
  await writeFile(join(file + '.assets', assetName), broken);
  await assert.rejects(workspace.exportProjectFile(scene.projectId, scene.revision, destination), /damaged/);
  assert.deepEqual(await readFile(destination), original);
  assert.deepEqual((await readdir(directory)).sort(), files);

  // Import on a different installation with no original project or local asset library.
  const library = join(directory, 'imported');
  const other = new Workspace(library, undefined, () => {});
  await other.init();
  const first = await other.importProjectFile(destination);
  const second = await other.importProjectFile(destination);
  assert.equal(new Set([scene.projectId, first.projectId, second.projectId]).size, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(await other.active())),
    { ...JSON.parse(JSON.stringify(scene)), projectId: second.projectId, revision: 0 });
  const resourceId = scene.assetResources[0].resourceId;
  assert.deepEqual(await other.readProjectResource(second.projectId, resourceId), lamp);

  const beforeFailure = (await readdir(library)).sort();
  const badArchive = new ZipFile();
  const badBytes = buffer(badArchive.outputStream);
  badArchive.addBuffer(entries.get('project.json'), 'project.json');
  badArchive.addBuffer(broken, 'project.json.assets/' + assetName);
  badArchive.end();
  await writeFile(destination, await badBytes);
  await assert.rejects(other.importProjectFile(destination));
  assert.equal((await other.active()).projectId, second.projectId);
  assert.deepEqual((await readdir(library)).sort(), beforeFailure);

  await rm(destination);
  await other.deleteProject(second.projectId);
  const reopened = new Workspace(library, undefined, () => {});
  await reopened.init();
  await reopened.open(first.projectId);
  assert.deepEqual((await reopened.active()).cinematography, restored.cinematography);
  assert.deepEqual(await reopened.readProjectResource(first.projectId, resourceId), lamp);
  assert.deepEqual((await reopened.active()).assetInstances[0].cloudMaterials, cloudMaterials);
});

test('a native part decal stays editable after packaging and importing into another profile', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-decal-package-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new Workspace(join(directory, 'source'), undefined, () => {});
  await workspace.init();
  const initial = await workspace.create('Decal panel', 'empty', true);
  const edit = (revision, requestId, payload) => workspace.update({
    projectId: initial.projectId, expectedRevision: revision, requestId, ...payload
  });
  const made = await edit(initial.revision, 'panel', { addModels: [{ name: 'Panel', position: [0, 0, 0],
    rotation: [0, 0, 0], parts: [{ key: 'front', color: '#b9bec4',
      geometry: { kind: 'primitive', form: 'box', size: [.20, .06, .004] } }] }] });
  const sharp = require('sharp');
  const png = (await sharp({ create: { width: 8, height: 4, channels: 4,
    background: { r: 210, g: 25, b: 40, alpha: .5 } } }).png().toBuffer()).toString('base64');
  const placement = { center: [.018, -.002], size: [.05, .015], rotation: 12 };
  const updateDecal = decal => ({ changes: [{ objectId: made.objectIds[0], partDecal: { partKey: 'front', decal } }] });
  await assert.rejects(edit(made.revision, 'invalid', updateDecal({ ...placement, png: 'iVBORw0KGgo=' })),
    /valid PNG/);
  const bound = await edit(made.revision, 'bind', updateDecal({ ...placement, png }));
  const moved = await edit(bound.revision, 'move', updateDecal({ ...placement, center: [0, 0] }));
  const destination = join(directory, 'panel.o3studio');
  await workspace.exportProjectFile(initial.projectId, moved.revision, destination);
  const other = new Workspace(join(directory, 'other'), undefined, () => {});
  await other.init();
  const imported = await other.importProjectFile(destination);
  const readPart = async () => (await other.active()).modeling.objects[0].parts[0];
  assert.deepEqual((await readPart()).decal, { ...placement, center: [0, 0], png });
  const removed = await other.update({ projectId: imported.projectId, expectedRevision: imported.revision,
    requestId: 'remove', ...updateDecal(null) });
  assert.equal((await readPart()).decal, undefined);
  await other.restore(imported.projectId, removed.revision, 'undo');
  assert.equal((await readPart()).decal.png, png);
});
