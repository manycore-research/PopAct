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
const { decodeScene, encodeScene } = require('../dist/node/runtime/scene-file');
const { Workspace } = require('../dist/node/runtime/workspace');
const { desktopWorkbenchActions } = require('../dist/node/desktop/workbench-actions');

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

for (const route of ['duplicate', 'package']) {
  test(route + ' preserves review numbers, screenshot ownership and stale status', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-review-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, 'source.json');
    const scene = { ...characterAnimation(), revision: 3 };
    await writeFile(file, JSON.stringify(scene));
    const workspace = new Workspace(directory, file, () => {});
    await workspace.init(true);
    const { projectId } = await workspace.active();
    const note = { id: 'a', revision: 3, cameraId: 'c', cameraName: 'Front', timeMs: 0, aspect: 1, comment: 'move' };
    const data = Buffer.from([255, 216, 255, 1, 255, 217]).toString('base64');
    const saved = await workspace.saveShotNotes(projectId, 3, 0,
      [note, { ...note, id: 'b', revision: 0, completed: true }], { noteId: 'a', data });
    let target = workspace;
    if (route === 'duplicate') {
      await workspace.duplicateProject(projectId, 'copy');
    } else {
      const pack = join(directory, 'review.o3studio');
      await workspace.exportProjectFile(projectId, 3, pack);
      target = new Workspace(join(directory, 'other'), undefined, () => {});
      await target.init();
      await target.importProjectFile(pack);
    }
    const { projectId: copyId } = await target.active();
    target = new Workspace(route === 'duplicate' ? directory : join(directory, 'other'), undefined, () => {});
    await target.init();
    await target.open(copyId);
    const copy = await target.active();
    assert.notEqual(copy.projectId, projectId);
    assert.ok(copy.shotNotes);
    assert.deepEqual(copy.shotNotes.items.map(n => n.number), saved.items.map(n => n.number));
    assert.equal(copy.shotNotes.lastNumber, saved.lastNumber);
    assert.equal(copy.shotNotes.items[1].completed, true);
    const actions = desktopWorkbenchActions({ workspace: target });
    const summary = await actions.list_shot_notes({ format: 'summary' });
    assert.deepEqual(summary.notes.map(n => !!n.stale), [false, true]);
    const params = { projectId: copy.projectId, version: saved.version };
    assert.equal((await actions.get_shot_note_image({ ...params, noteId: 'a' })).data, data);
    await assert.rejects(actions.get_shot_note_image({ ...params, noteId: 'b' }), /Image unavailable/);
    await target.noteImages(copy.projectId).clear();
    assert.equal(await workspace.noteImages(projectId).read(saved.items[0]), data);
  });
}

test('legacy packages without images keep current notes at revision zero and reject unrelated images', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-legacy-review-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new Workspace(directory, undefined, () => {});
  await workspace.init();
  const note = { id: 'n', revision: 3, timeMs: 0, cameraId: 'c', cameraName: 'Front', aspect: 1, comment: 'move' };
  const scene = { ...characterAnimation(), revision: 3, shotNotes: { version: 2, items: [note] } };
  const path = join(directory, 'legacy.o3studio');
  async function writePackage(extra) {
    const archive = new ZipFile();
    const bytes = buffer(archive.outputStream);
    archive.addBuffer(Buffer.from(JSON.stringify(encodeScene(scene))), 'project.json');
    if (extra) archive.addBuffer(Buffer.from('invalid'), 'project.json.notes/' + 'a'.repeat(64) + '.jpg');
    archive.end();
    await writeFile(path, await bytes);
  }
  await writePackage(false);
  await workspace.importProjectFile(path);
  const copy = await workspace.active();
  assert.equal(copy.revision, 0);
  assert.deepEqual(copy.shotNotes.items, [{ ...note, revision: 0 }]);
  await writePackage(true);
  await assert.rejects(workspace.importProjectFile(path), /resource list/);
  assert.equal((await workspace.active()).projectId, copy.projectId);
});
