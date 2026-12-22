const { characterAnimation } = require('./fixtures/character-animation.cjs');
const { legacyIsland, legacySpeaker, speakerProject } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, stat, utimes, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { startRuntime } = require('../dist/node/runtime/server');
const { Workspace } = require('../dist/node/runtime/workspace');

test('one unreadable project leaves healthy projects available and the original file recoverable', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-isolation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const damaged = join(directory, 'a-damaged.json');
  const healthy = { schemaVersion: 1, projectId: 'healthy', name: 'Healthy', revision: 0, boxes: [] };
  await writeFile(join(directory, 'z-healthy.json'), JSON.stringify(healthy));
  const launch = async () => {
    const studio = new Workspace(directory, undefined, () => {});
    await studio.init();
    return studio;
  };
  for (const contents of ['{"unfinished":', JSON.stringify({ ...healthy, projectId: 'invalid', boxes: [{}] })]) {
    await writeFile(damaged, contents);
    const studio = await launch();
    assert.deepEqual(await studio.listUnavailableProjectFiles(), [damaged]);
    for (const projects of [await studio.listSummaries(), await studio.list()]) {
      assert.deepEqual(projects.map(p => p.projectId).sort(), ['healthy']);
    }
    assert.deepEqual(await studio.open('healthy'), { ...healthy, projectAspect: '16:9' });
    assert.equal(await readFile(damaged, 'utf8'), contents);
  }
  const repaired = { ...healthy, projectId: 'repaired' };
  await writeFile(damaged, JSON.stringify(repaired));
  const restarted = await launch();
  assert.deepEqual(await restarted.listUnavailableProjectFiles(), []);
  assert.deepEqual(await restarted.open('repaired'), { ...repaired, projectAspect: '16:9' });
});

test('damage after indexing is isolated when listing or opening a project', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-late-damage-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const healthy = await studio.create('Healthy');
  for (const discover of ['open', 'list']) {
    const { projectId } = await studio.create(discover);
    await studio.open(projectId);
    const file = join(directory, projectId + '.json');
    await writeFile(file, '{');
    if (discover === 'open') await assert.rejects(studio.open(projectId), { code: 'unavailable_project' });
    else assert.deepEqual((await studio.list()).map(p => p.projectId), [healthy.projectId]);
    assert.equal(await studio.active(), null);
    assert.equal(studio.hasProject(projectId), false);
    assert.ok((await studio.listUnavailableProjectFiles()).includes(file));
    assert.equal((await studio.open(healthy.projectId)).projectId, healthy.projectId);
  }
});

test('explicitly launching a corrupt project still opens the library', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-startup-damage-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const startup = join(directory, 'startup.json');
  await writeFile(startup, '{');
  await writeFile(join(directory, 'healthy.json'), JSON.stringify(speakerProject()));
  const studio = new Workspace(directory, startup, () => {});
  await studio.init(true);
  assert.equal(await studio.active(), null);
  assert.deepEqual(await studio.listUnavailableProjectFiles(), [startup]);
  assert.equal((await studio.open('product-demo')).projectId, 'product-demo');
});

test('catalog summaries track committed scenes without changing navigation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-catalog-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId, name } = await studio.create('Empty project');
  const summary = async () => (await studio.listSummaries()).find(row => row.projectId === projectId);
  const filename = join(directory, projectId + '.json');
  const modified = async () => Math.trunc((await stat(filename)).mtimeMs);
  assert.deepEqual(await summary(), { projectId, name, revision: 0, objectCount: 0, updatedAt: await modified() });
  assert.equal(await studio.active(), null);
  const scene = await studio.open(projectId);
  assert.deepEqual(scene.boxes, []);
  assert.equal(scene.island, undefined);
  await studio.update({ projectId, expectedRevision: 0, requestId: 'add-seat', addModels: [
    { name: 'Seat', position: [1, 0, 0], rotation: [0, 0, 0], parts: [
      { key: 'seat', color: '#aa9977', geometry: { kind: 'primitive', form: 'box', size: [1, 0.2, 1] } }
    ] }
  ] });
  assert.deepEqual(await summary(), { projectId, name, revision: 1, objectCount: 1, updatedAt: await modified() });
  await studio.deleteProject(projectId);
  assert.equal(await summary(), undefined);
});

test('restart reads unchanged summaries and revalidates externally replaced files and broken caches', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-summary-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'scene.json');
  const scene = { schemaVersion: 1, projectId: 'cached', name: 'First', revision: 0, boxes: [] };
  const fixedTime = new Date('2024-01-01T00:00:00Z');
  await writeFile(file, JSON.stringify(scene));
  await utimes(file, fixedTime, fixedTime);
  const load = t.mock.method(require('../dist/node/runtime/project'), 'loadProject');
  const launch = async () => {
    const workspace = new Workspace(directory, file, () => {});
    await workspace.init();
    return workspace;
  };
  await launch();
  load.mock.resetCalls();
  const cached = await launch();
  assert.equal(load.mock.callCount(), 0, 'An unchanged explicit launch file should use its saved summary');
  assert.deepEqual(await cached.open(scene.projectId), { ...scene, projectAspect: '16:9' });
  assert.equal(load.mock.callCount(), 1, 'Opening a project must validate the actual file');

  await writeFile(file, JSON.stringify({ ...scene, name: 'Other' }));
  await utimes(file, fixedTime, fixedTime);
  assert.equal((await launch()).projectSummary(scene.projectId).name, 'Other', 'Same size and modification date can still have new contents');
  const cache = join(directory, '.project-summaries-v1');
  const { readdir } = require('node:fs/promises');
  const [entry] = await readdir(cache);
  await writeFile(join(cache, entry), '{');
  load.mock.resetCalls();
  assert.equal((await launch()).projectSummary(scene.projectId).name, 'Other');
  assert.equal(load.mock.callCount(), 1, 'An unreadable summary should be rebuilt');
});

test('model data blocks follow part replacements and undo and preserves retry receipts across restarts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-model-save-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'scene.json');
  const scene = characterAnimation();
  const model = scene.modeling.objects[0];
  scene.modeling.objects.push({ ...model, objectId: 'other', name: '模型 "B"' });
  await writeFile(file, JSON.stringify(scene));
  const launch = async () => {
    const workspace = new Workspace(directory, file, () => {});
    await workspace.init(true);
    return workspace;
  };
  const studio = await launch();
  const { projectId } = scene, { objectId } = model;
  const move = { projectId, expectedRevision: scene.revision, requestId: 'move', changes: [{ objectId, position: [1, 2, 3] }] };
  const receipt = await studio.update(move);
  const replaced = { ...model.parts[0], color: '#123456' };
  await studio.update({ projectId, expectedRevision: receipt.revision, requestId: 'replace', changes: [{ objectId, replaceParts: [replaced] }] });
  const snapshot = async () => JSON.parse(await readFile(file, 'utf8'));
  const disk = await snapshot();
  assert.equal(disk.schemaVersion, 2);
  assert.equal(disk.materials[disk.objects['part/performer/' + replaced.key].material].baseColor, replaced.color);
  assert.deepEqual(JSON.parse(await readFile(file + '.v1.bak', 'utf8')), scene);
  const saved = await require('../dist/node/runtime/project').loadProject(file);
  assert.deepEqual(saved.modeling, (await studio.active()).modeling);
  assert.deepEqual(saved.modeling.objects[0].parts[0], replaced);
  assert.deepEqual(saved.modeling.objects[1], scene.modeling.objects[1]);
  await studio.restore(projectId, saved.revision, 'undo');
  const restarted = await launch();
  assert.deepEqual((await restarted.active()).modeling.objects[0], { ...model, position: [1, 2, 3] });
  assert.deepEqual(await restarted.update(move), receipt);
  assert.equal((await snapshot()).revision, saved.revision + 1);
});

test('opening a legacy project and migrating its box IDs preserves its modification date across restarts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-updated-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const scene = legacySpeaker();
  scene.projectId = 'legacy';
  delete scene.boxes[0].objectId;
  const file = join(directory, 'legacy.json');
  await writeFile(file, JSON.stringify(scene));
  const original = new Date('2023-06-08T09:05:00Z');
  await utimes(file, original, original);
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  await studio.open(scene.projectId);
  await studio.setView(scene.projectId, 'back');
  await studio.close();
  assert.equal(studio.projectSummary(scene.projectId).updatedAt, original.getTime());
  const restarted = new Workspace(directory, undefined, () => {});
  await restarted.init();
  assert.equal(restarted.projectSummary(scene.projectId).updatedAt, original.getTime());
});

test('deletion targets the selected project, closes an active scene and persists across launches', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-delete-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const events = [];
  const launch = async () => {
    const workspace = new Workspace(directory, undefined, scene => events.push(scene));
    await workspace.init();
    return workspace;
  };

  const workspace = await launch();
  assert.deepEqual(await workspace.listSummaries(), []);
  assert.deepEqual(await workspace.listUnavailableProjectFiles(), []);
  const active = await workspace.create('Same name');
  const other = await workspace.create('Same name');
  await workspace.open(active.projectId);
  await workspace.deleteProject(other.projectId);
  assert.equal((await workspace.active()).projectId, active.projectId);
  assert.equal(events.length, 1);
  await assert.rejects(readFile(join(directory, other.projectId + '.json')), { code: 'ENOENT' });
  await workspace.deleteProject(active.projectId);
  assert.deepEqual(await workspace.active(), null);
  assert.equal(events.at(-1), null);
  await assert.rejects(workspace.open(active.projectId), { code: 'unknown_project' });
  const restarted = await launch();
  assert.deepEqual(await restarted.list(), []);
});

test('serves the selected project only, with a session token', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-test-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const project = legacySpeaker();
  project.projectId = 'second-project';
  project.revision = 3;
  const filename = join(directory, 'project.json');
  await writeFile(filename, JSON.stringify(project));
  const runtime = await startRuntime(filename);
  t.after(() => runtime.close());
  const headers = { Authorization: 'Bearer ' + runtime.token };
  const response = await fetch(runtime.projectUrl, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...project, projectAspect: '16:9' });
  assert.equal((await fetch(runtime.projectUrl)).status, 401);
  assert.equal((await fetch(new URL('/v1/projects/product-demo', runtime.projectUrl), { headers })).status, 404);
  assert.equal((await fetch(runtime.projectUrl, { headers, method: 'POST' })).status, 405);
});

test('rejects invalid scene geometry before opening a listener', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-invalid-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const filename = join(directory, 'invalid.json');
  await writeFile(filename, JSON.stringify({
    schemaVersion: 1, projectId: 'bad', revision: 1, name: 'Bad', boxes: [{}]
  }));
  await assert.rejects(startRuntime(filename), /Unsupported project format/);
});

test('project history restores object and camera edits in order and branches after undo', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await writeFile(join(directory, 'legacy-island.json'), JSON.stringify(legacyIsland()));
  await studio.init();
  const { projectId, island } = await studio.open('legacy-island');
  const objectId = island.objects[0].objectId;
  const move = { projectId, changes: [{ objectId, position: [4, 3, 2] }], expectedRevision: 0, requestId: 'move' };
  const sequence = { cameras: [], shots: [] };
  await studio.update(move);
  await studio.update({ projectId, expectedRevision: 1, requestId: 'camera', cinematography: sequence });
  assert.deepEqual((await studio.active(true)).history, { canUndo: true, canRedo: false });
  await studio.restore(projectId, 2, 'undo');
  assert.equal((await studio.active()).cinematography, undefined);
  assert.deepEqual((await studio.active()).island.objects[0].position, [4, 3, 2]);
  await assert.rejects(studio.restore(projectId, 2, 'undo'), { code: 'revision_conflict' });
  await studio.restore(projectId, 3, 'undo');
  assert.deepEqual((await studio.active()).island, island);
  assert.deepEqual(studio.historyState, { canUndo: false, canRedo: true });
  await studio.update(move);
  assert.equal((await studio.active()).revision, 4, 'Replaying a receipt must not consume a history entry');
  await studio.restore(projectId, 4, 'redo');
  assert.deepEqual(await studio.restore(projectId, 5, 'redo'), sequence);
  assert.deepEqual(studio.historyState, { canUndo: true, canRedo: false });
  await studio.restore(projectId, 6, 'undo');
  await studio.update({ ...move, expectedRevision: 7, requestId: 'no-change' });
  assert.equal(studio.historyState.canRedo, true);
  await studio.update({ ...move, expectedRevision: 8, requestId: 'branch', changes: [{ objectId, position: [0, 1, 2] }] });
  await assert.rejects(studio.restore(projectId, 9, 'redo'), { code: 'invalid_input' });
  await studio.restore(projectId, 9, 'undo');
  await studio.close();
  const reopened = await studio.open(projectId);
  assert.equal(reopened.revision, 10);
  assert.deepEqual(reopened.island.objects[0].position, [4, 3, 2]);
  assert.deepEqual(studio.historyState, { canUndo: false, canRedo: false });
});

test('open project tabs isolate undo history and release it when a tab closes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-tabs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const first = await studio.create('First');
  const second = await studio.create('Second');
  await studio.open(first.projectId);
  await studio.update({ projectId: first.projectId, expectedRevision: first.revision, requestId: 'set-lighting',
    environment: { lighting: 'studio' } });
  await studio.open(second.projectId);
  assert.equal(studio.historyState.canUndo, false);
  await studio.open(first.projectId);
  assert.equal(studio.historyState.canUndo, true);
  await studio.restore(first.projectId, first.revision + 1, 'undo');
  await studio.close(true);
  await studio.open(first.projectId);
  assert.deepEqual(studio.historyState, { canUndo: false, canRedo: true });
  assert.equal(await studio.forgetProjectTab(first.projectId), false);
  await studio.open(second.projectId);
  assert.equal(await studio.forgetProjectTab(first.projectId), true);
  await studio.open(first.projectId);
  assert.deepEqual(studio.historyState, { canUndo: false, canRedo: false });
});

test('camera and model selection follow click order and only the selected model can move', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-selection-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await writeFile(join(directory, 'legacy-island.json'), JSON.stringify(legacyIsland()));
  await studio.init();
  const { projectId, island } = await studio.open('legacy-island');
  const objectId = island.objects[0].objectId;
  const move = { projectId, expectedRevision: 0, expectedSelectedObjectId: objectId,
    requestId: 'move-selected', changes: [{ objectId, position: [4, 3, 2] }] };

  await Promise.all([studio.select(projectId, objectId), studio.selectCamera(projectId, 'camera-1')]);
  const camera = await studio.active();
  assert.equal(camera.selectedObjectId, undefined);
  assert.equal(camera.requestedCameraSelection.id, 'camera-1');
  await assert.rejects(studio.update(move), { code: 'selection_conflict' });

  await Promise.all([studio.selectCamera(projectId, 'camera-1'), studio.select(projectId, objectId)]);
  const model = await studio.active();
  assert.equal(model.selectedObjectId, objectId);
  assert.equal(model.requestedCameraSelection, undefined);
  assert.deepEqual(studio.historyState, { canUndo: false, canRedo: false });
  await studio.update(move);
  assert.deepEqual((await studio.active()).island.objects[0].position, [4, 3, 2]);
});

test('a background click clears camera or model selection in click order without editing the project', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-clear-selection-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await writeFile(join(directory, 'legacy-island.json'), JSON.stringify(legacyIsland()));
  await studio.init();
  const empty = await studio.create('Background click');
  for (const projectId of [empty.projectId, 'legacy-island']) {
    const { island } = await studio.open(projectId);
    await Promise.all([studio.selectCamera(projectId, 'camera-1'), studio.select(projectId, null)]);
    const clear = await studio.active();
    assert.equal(clear.requestedCameraSelection.id, null);
    assert.equal(clear.selectedObjectId, undefined);

    if (island) {
      await studio.select(projectId, island.objects[0].objectId);
      await studio.select(projectId, null);
      const scene = await studio.active();
      assert.equal(scene.selectedObjectId, undefined);
      assert.equal(scene.requestedCameraSelection.id, null);
      assert.ok(scene.requestedCameraSelection.sequence > clear.requestedCameraSelection.sequence);
    }
    assert.equal((await studio.active()).revision, 0);
    assert.deepEqual(studio.historyState, { canUndo: false, canRedo: false });
  }
});

test('generation spans batches, blocks editor mutations and playback, and expires abandoned owners', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-generation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const events = [];
  const studio = new Workspace(directory, undefined, scene => events.push(scene));
  await writeFile(join(directory, 'legacy-island.json'), JSON.stringify(legacyIsland()));
  await studio.init();
  const { projectId: id, island } = await studio.open('legacy-island');
  const { objectId } = island.objects[0];
  const update = { projectId: id, expectedRevision: 0, requestId: 'move', changes: [{ objectId, position: [1, 0, 0] }] };
  await studio.setGeneration(id, 'builder', 'begin');
  assert.equal(events.at(-1).generating, true);
  await studio.update(update);
  const otherProject = await studio.create('Other project');
  await studio.open(otherProject.projectId);
  assert.equal((await studio.active()).generating, undefined);
  assert.equal((await studio.open(id)).generating, true);
  const blocked = { code: 'generation_conflict' };
  await assert.rejects(studio.update({ ...update, expectedRevision: 1, requestId: 'user' }, true), blocked);
  await assert.rejects(studio.select(id, objectId, true), blocked);
  await assert.rejects(studio.selectCamera(id, 'camera'), blocked);
  await assert.rejects(studio.restore(id, 1, 'undo'), blocked);
  await assert.rejects(studio.previewTimeline(id, 1, { layout: 'dual', playing: true, timeMs: 0 }), blocked);
  await studio.setView(id, 'front');
  assert.equal((await studio.active()).revision, 1);
  assert.equal(JSON.parse(await readFile(join(directory, id + '.json'))).generating, undefined);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  await studio.setGeneration(id, 'second-builder', 'begin');
  const verification = { layout: 'shooting', playing: false, timeMs: 400 };
  await studio.previewTimeline(id, 1, verification);
  await studio.setGeneration(id, 'builder', 'end');
  assert.equal((await studio.active()).requestedTimeline.timeMs, 400, 'A second active builder can still capture the verification frame');
  t.mock.timers.tick(80000);
  await studio.setGeneration(id, 'second-builder', 'renew');
  t.mock.timers.tick(20000);
  assert.equal((await studio.active()).generating, true, 'An active builder keeps the project read-only');
  t.mock.timers.tick(90000);
  await studio.setGeneration(id, 'second-builder', 'renew');
  assert.equal((await studio.active()).generating, undefined, 'A late heartbeat cannot resurrect an expired build');
  assert.equal((await studio.active()).requestedTimeline, undefined, 'An expired build releases its shooting preview');
  await studio.select(id, objectId, true);
  await studio.update({ ...update, expectedRevision: 1, requestId: 'user' }, true);
  assert.equal((await studio.active()).revision, 2);
});

test('timeline renames reject duplicate cameras and allow matching clip names up to twenty characters', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-timeline-names-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Timeline names');
  await studio.open(projectId);
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 5 };
  const cameras = [{ id: 'wide', name: 'Wide', view }, { id: 'detail', name: 'A legacy name longer than twenty characters', view }];
  const shots = ['first', 'second'].map(id => ({ id, cameraId: 'wide', durationMs: 1000, motion: 'keyframes', keys: [] }));
  const save = (requestId, expectedRevision, cinematography) => studio.update({ projectId, requestId, expectedRevision, cinematography }, true);
  await save('initial', 0, { cameras, shots });
  await assert.rejects(save('duplicate-camera', 1, { cameras: [cameras[0], { ...cameras[1], name: ' wide ' }], shots }),
    /Camera names must be unique/);
  await assert.rejects(save('long-camera', 1, { cameras: [{ ...cameras[0], name: '近'.repeat(21) }, cameras[1]], shots }),
    /Camera names may contain at most 20 characters/);
  await assert.rejects(save('long-clip', 1, { cameras, shots: [{ ...shots[0], name: '近'.repeat(21) }, shots[1]] }),
    /Clip names may contain at most 20 characters/);

  const name = '👩‍👩‍👧‍👦'.repeat(20);
  await save('rename', 1, { cameras: [{ ...cameras[0], name }, cameras[1]], shots: shots.map(shot => ({ ...shot, name })) });
  const saved = (await studio.open(projectId)).cinematography;
  assert.deepEqual(saved.cameras.map(camera => camera.name), [name, cameras[1].name]);
  assert.deepEqual(saved.shots.map(shot => [shot.id, shot.name, shot.durationMs]), [['first', name, 1000], ['second', name, 1000]]);
});

test('a saved final camera sequence finishes automatic builds but keeps explicit generation active through verification', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-generation-shots-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Camera sequence');
  await studio.open(projectId);
  await studio.setGeneration(projectId, 'creator', 'automatic');
  await studio.setGeneration(projectId, 'verifier', 'begin');
  const sequence = { cameras: [{ id: 'top', name: 'Overhead', aspect: 16 / 9, view: { target: [0, 0, 0], yaw: 0, pitch: 60, distance: 10 } }],
    shots: [{ id: 'wide', groupId: 'station', cameraId: 'top', durationMs: 1000, motion: 'hold', keys: [] }] };
  const edit = { projectId, requestId: 'shots', expectedRevision: 0, cinematography: sequence };
  await assert.rejects(studio.update({ ...edit, expectedRevision: 1 }), { code: 'revision_conflict' });
  assert.equal((await studio.setGeneration(projectId, 'creator', 'renew')).owned, true);
  await studio.update(edit);
  assert.equal((await studio.setGeneration(projectId, 'creator', 'renew')).owned, false);
  assert.equal((await studio.active()).generating, true);
  const still = { layout: 'shooting', playing: false, timeMs: 650 };
  await studio.previewTimeline(projectId, 1, still);
  await studio.setGeneration(projectId, 'verifier', 'end');
  assert.equal((await studio.active()).generating, undefined);
  assert.equal((await studio.active()).requestedTimeline, undefined, 'Finishing the build releases the verification frame without reopening the project');
  assert.deepEqual((await studio.active()).cinematography, sequence);
  await studio.previewTimeline(projectId, 1, still);
  assert.equal((await studio.active()).requestedTimeline.layout, 'shooting', 'An explicit preview after handoff still opens the shooting view');
});

test('build results stay scoped to a session and survive failed project navigation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-task-results-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const updates = [];
  const studio = new Workspace(directory, undefined, () => {}, tasks => updates.push(tasks));
  await studio.init();
  const { projectId } = await studio.create('Background build');
  const begin = owner => studio.setGeneration(projectId, owner, 'begin');
  const end = (owner, taskId, outcome) => studio.setGeneration(projectId, owner, 'end', { taskId, outcome });
  const { taskId: first } = await begin('one');
  const { taskId: second } = await begin('two');
  const snapshot = await studio.snapshotForBuildVideo(projectId, 0, first);
  assert.equal(snapshot.scene.projectId, projectId, 'export reads the requested background project');
  assert.equal(await studio.active(), null, 'reading the snapshot leaves the workspace page alone');
  await assert.rejects(studio.snapshotForBuildVideo(projectId, 1, first), { code: 'revision_conflict' });
  const report = { sequence: 1, steps: [{ id: 'layout', name: 'Layout', status: 'done' }] };
  await studio.reportBuildProgress(projectId, 'one', first, report);
  const changes = updates.length;
  await studio.reportBuildProgress(projectId, 'one', first, report);
  await studio.setGeneration(projectId, 'one', 'renew');
  assert.equal(updates.length, changes, 'Duplicate reports and heartbeats do not redraw the task list');
  await assert.rejects(studio.reportBuildProgress(projectId, 'two', first, report), { code: 'generation_conflict' });
  await assert.rejects(studio.reportBuildProgress(projectId, 'one', first, { sequence: 2, steps: [] }), { code: 'invalid_input' });
  assert.equal(studio.listBuildTasks()[0].progress.sequence, 1);
  await end('one', first, 'completed');
  await assert.rejects(studio.snapshotForBuildVideo(projectId, 0, first), { code: 'project_conflict' });
  const { taskId: next } = await begin('one');
  await assert.rejects(end('one', first, 'cancelled'), { code: 'generation_conflict' });
  const { taskId: sibling } = await begin('three');
  await end('three', sibling, 'completed');
  await studio.open(projectId, sibling);
  assert.equal(studio.listBuildTasks().find(task => task.id === first)?.outcome, 'completed',
    'Opening a completed task keeps its sibling result in the same project');
  assert.ok(!studio.listBuildTasks().some(task => task.id === sibling));
  studio.dismissBuildResult(first);
  assert.deepEqual(studio.listBuildTasks().map(task => task.id), [second, next]);
  await studio.open(projectId);
  await end('one', next, 'completed');
  assert.equal((await studio.active()).generating, true, 'A foreground completion leaves its sibling running');
  await studio.close();
  assert.deepEqual(studio.listBuildTasks().map(task => task.id), [second], 'Leaving does not replay the foreground result');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await studio.setGeneration(projectId, 'two', 'renew');
  t.mock.timers.tick(90000);
  await studio.active();
  assert.equal(studio.listBuildTasks()[0].outcome, 'interrupted', 'An abandoned background build exposes its terminal state');
  await studio.deleteProject(projectId);
  const otherProject = await studio.create('Other project');
  await studio.open(otherProject.projectId);
  await assert.rejects(studio.open(projectId), { code: 'unknown_project' });
  assert.equal((await studio.active()).projectId, otherProject.projectId);
  assert.equal(studio.listBuildTasks()[0].id, second, 'An unsuccessful open keeps the result available to dismiss');
  studio.dismissBuildResult(second);
  assert.deepEqual(studio.listBuildTasks(), []);
});

test('automatically paced camera shots save actual key times without retiming existing shots', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-camera-pacing-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Camera pacing');
  await studio.open(projectId);
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 5 };
  const keys = [0, 1, 5].map((x, i) => ({ at: i / 2, view: { ...view, target: [x, 0, 0] } }));
  const shot = { id: 'manual', cameraId: 'camera', durationMs: 4000, motion: 'keyframes', keys };
  const cameras = [{ id: 'camera', name: 'Camera', view }];
  await studio.update({ projectId, expectedRevision: 0, requestId: 'manual', cinematography: { cameras, shots: [shot] } });
  const auto = { ...shot, id: 'auto' };
  const edit = { projectId, expectedRevision: 1, requestId: 'paced', autoPaceShotIds: ['auto'],
    cinematography: { cameras, shots: [shot, auto] } };
  await studio.update(edit);
  await studio.update(edit);
  const saved = await studio.open(projectId);
  const [manual, paced] = saved.cinematography.shots;
  assert.deepEqual(manual.keys, keys);
  assert.equal(paced.durationMs, 4000);
  assert.ok(paced.keys[1].at < .32);
  assert.equal(paced.easePositionEnds, true);
  await assert.rejects(studio.update({ ...edit, requestId: 'retime-existing', expectedRevision: saved.revision }),
    { code: 'invalid_input' });
});

test('new orbit to overhead shots save a shared, eased seam and keep the subject in a portrait frame', async t => {
  const { cameraRoll } = require('../dist/node/shared/camera-geometry');
  const { eye, sampleRange, sceneTargets } = require('../dist/node/shared/camera-sequence');
  const { shotRanges } = require('../dist/node/shared/cinematography');
  const { framingClearance, regionVisible } = require('../dist/node/shared/transition-framing');
  const directory = await mkdtemp(join(tmpdir(), 'studio-overhead-transition-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Product orbit', 'empty', undefined, '9:16');
  await studio.open(projectId);
  const target = [0.2, 0.5, -0.3];
  const view = (yaw, pitch, distance = 3.7) => ({ target, yaw, pitch, distance, fov: 34 });
  const orbit = { id: 'orbit', cameraId: 'a', durationMs: 4000, motion: 'keyframes', pathMode: 'curve',
    keys: [-62, -20, 25, 72, 118].map((yaw, index) => ({ at: index / 4, view: view(yaw, 31) })) };
  const top = { id: 'overhead', cameraId: 'b', durationMs: 3000, motion: 'keyframes', pathMode: 'curve', keys: [
    { at: 0, view: view(127, 39, 4.1) }, { at: 0.3, view: view(137, 57, 4.8) },
    { at: 0.8, view: view(15, 87, 3.25) }, { at: 1, view: { ...view(0, 90, 3.25), up: [0, 0, -1] } }
  ] };
  const cinematography = {
    cameras: [
      { id: 'a', name: 'A', view: orbit.keys[0].view },
      { id: 'b', name: 'B', view: { ...top.keys[0].view, near: 0.18, far: 8.5 } }
    ], shots: [orbit, top]
  };
  const assembly = [{
    name: 'Product', position: target, rotation: [0, 0, 0], parts: [
      { key: 'Shell', color: '#eeeeee', geometry: { kind: 'primitive', form: 'box', size: [2.5, 0.5, 1.8] } }
    ]
  }, {
    name: 'Cyclorama', role: 'surroundings', position: target, rotation: [0, 0, 0], parts: [
      { key: 'Stage', color: '#222222', geometry: { kind: 'primitive', form: 'box', size: [40, 0.2, 40] } }
    ]
  }];
  const request = { projectId, expectedRevision: 0, requestId: 'first-timeline', cinematography, addModels: assembly };
  const result = await studio.update(request);
  assert.deepEqual(await studio.update(request), result, 'Retry should return the saved edit');
  const saved = await studio.open(projectId);
  const shots = saved.cinematography.shots;
  const ranges = shotRanges(shots);
  const aspect = 9 / 16;
  const targets = sceneTargets(saved);
  const bounds = targets.bounds(result.objectIds[0], 4000).corners;
  const pose = (i, time) => sampleRange(ranges[i], ranges, saved.cinematography.cameras[i].view, time, targets, aspect);
  assert.deepEqual(ranges.map(range => [range.start, range.end]), [[0, 4000], [4000, 7000]]);
  assert.deepEqual(pose(0, 4000), pose(1, 4000), 'Both cameras should evaluate to the same seam pose and optics');
  assert.equal(shots[0].easePositionEnds, true);
  assert.deepEqual(eye(pose(0, 0)), eye(orbit.keys[0].view), 'Framing must keep the orbit opening aligned with an earlier shot');
  assert.deepEqual(shots[0].keys.map(key => key.at), orbit.keys.map(key => key.at), 'Orbit station times should survive');
  const displacement = (a, b) => Math.hypot(...eye(a).map((value, index) => value - eye(b)[index]));
  assert.ok(displacement(pose(0, 3990), pose(0, 4000)) < displacement(pose(0, 3980), pose(0, 3990)));
  assert.ok(displacement(pose(1, 4000), pose(1, 4010)) < displacement(pose(1, 4010), pose(1, 4020)));
  let previous = pose(1, 4000);
  for (let time = 4000; time <= 7000; time += 10) {
    const current = pose(1, time);
    assert.ok(regionVisible(current, eye(current), bounds, aspect), 'Subject leaves portrait frame at ' + time);
    assert.ok(framingClearance(current, eye(current), bounds, aspect, 0.02).farRoom >= -1e-5,
      'Framing pullback clips the subject at ' + time);
    assert.ok(eye(current)[1] >= eye(previous)[1] - 0.005, 'Camera dips during the lift at ' + time);
    assert.ok(current.pitch >= previous.pitch - 0.15, 'Pitch reverses at ' + time);
    assert.ok(current.yaw <= previous.yaw + 0.2, 'Yaw reverses at ' + time);
    assert.ok(Math.abs(cameraRoll(current)) < 2, 'Camera rolls at ' + time);
    previous = current;
  }
  assert.ok(previous.pitch > 89 && Math.abs(previous.yaw) < 0.01);
  assert.ok(previous.distance < 12, 'The surroundings should not affect subject framing');
  const held = pose(1, 6750);
  assert.ok(displacement(held, previous) < 1e-9, 'End of the overhead shot should hold its position');
  assert.ok(held.up.every((value, index) => Math.abs(value - previous.up[index]) < 1e-9),
    'End of the overhead shot should hold its orientation');
  await studio.update({ projectId, expectedRevision: 1, requestId: 'edit-existing',
    cinematography: { ...saved.cinematography, shots: [shots[0], top] } });
  const edited = await studio.open(projectId);
  assert.deepEqual(edited.cinematography.shots[1].keys, top.keys, 'Editing an existing overhead shot should leave the authored keys in place');
  const locked = { ...top, id: 'authored-top', easePositionEnds: false };
  await studio.update({ projectId, expectedRevision: 2, requestId: 'authored-cut',
    cinematography: { ...cinematography, shots: [orbit, locked] } });
  const authored = await studio.open(projectId);
  assert.deepEqual(authored.cinematography.shots.map(shot => shot.keys), [orbit.keys, locked.keys],
    'An explicitly authored transition should keep both camera paths');
});

test('project cards retain a completed scene until the user views it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-unopened-scenes-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const updates = [];
  const launch = async () => {
    const studio = new Workspace(directory, undefined, () => {}, undefined, summary => updates.push(summary.sceneStatus));
    await studio.init();
    return studio;
  };
  let studio = await launch();
  const { projectId } = await studio.create('Background scene');
  const status = async () => (await studio.listSummaries())[0].sceneStatus;
  assert.equal(await status(), undefined);
  const { taskId } = await studio.setGeneration(projectId, 'builder', 'begin');
  await studio.setGeneration(projectId, 'builder', 'end', { outcome: 'completed', taskId });
  studio.dismissBuildResult(taskId);
  assert.deepEqual(updates, ['generating', 'generated']);
  studio = await launch();
  await studio.open(projectId, undefined, undefined, undefined, false);
  assert.equal(await status(), 'generated', 'A background open preserves the unseen result after restart');
  await studio.open(projectId);
  assert.equal(await status(), undefined);
  studio = await launch();
  assert.equal(await status(), undefined, 'The first user open acknowledges the result across restarts');

  await studio.setGeneration(projectId, 'builder', 'begin');
  await studio.open(projectId);
  assert.equal(await status(), 'generating');
  await studio.setGeneration(projectId, 'builder', 'end');
  await studio.close();
  assert.equal(await status(), undefined, 'A completion seen in the editor has no badge');
  for (const outcome of ['failed', 'cancelled', 'interrupted']) {
    await studio.setGeneration(projectId, 'builder', 'begin');
    await studio.setGeneration(projectId, 'builder', 'end', { outcome });
    assert.equal(await status(), undefined, outcome);
  }
});
