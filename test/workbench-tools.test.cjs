const { cameraPath } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { Document, NodeIO } = require('@gltf-transform/core');
const { validateBytes } = require('gltf-validator');
const { Workspace } = require('../dist/node/runtime/workspace');
const { startStudioServer } = require('../dist/node/runtime/server');
const { desktopWorkbenchActions } = require('../dist/node/desktop/workbench-actions');
const { EditorInspector } = require('../dist/node/desktop/editor-inspector');
const { BlenderExport } = require('../dist/node/exports/blender/exporter');
const { DesktopModelLibrary } = require('../dist/node/desktop/model-library');

const workspaceRoot = resolve(__dirname, '..');
const defaultView = { target: [0, 1, 0], distance: 5, yaw: 10, pitch: 10 };

async function fixture(t, library = {}, exportStill, clientName = 'workbench-test') {
  const profile = await mkdtemp(join(tmpdir(), 'studio-workbench-'));
  const workspace = new Workspace(join(profile, 'projects'), undefined, () => {});
  await workspace.init();
  const editor = new EditorInspector(async id => {
    const scene = await workspace.active();
    editor.complete(id, { projectId: scene.projectId, revision: scene.revision, timeMs: 217,
      playing: false, layout: 'dual', selectedShotIds: [], selectedObjectIds: [],
      cameras: [{ id: 'camera-1', name: 'Existing default camera', view: defaultView }] });
  });
  const services = { workspace, library, editor, directory: profile, blender: new BlenderExport(),
    blenderExecutable: async () => process.env.STUDIO_TEST_BLENDER,
    deleteProject: (id, revision) => workspace.deleteProject(id, revision),
    listGenerations: async () => [{ taskId: 'one', targetProjectId: 'first' }, { taskId: 'two', targetProjectId: 'second' }] };
  const runtime = await startStudioServer(workspace, () => {}, () => ({ workspaceRoot }), undefined, undefined,
    undefined, undefined, profile, undefined, undefined, undefined, undefined, undefined, desktopWorkbenchActions(services),
    undefined, undefined, exportStill);
  const descriptor = join(profile, 'runtime-session.json');
  await writeFile(descriptor, JSON.stringify({ port: runtime.port, token: runtime.token, workspaceRoot }));
  const client = new Client({ name: clientName, version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [join(workspaceRoot, 'dist/node/mcp/main.js')], env: { STUDIO_USER_DATA: profile } }));
  } finally {
    t.after(async () => { await client.close(); await runtime.close(); await rm(profile, { recursive: true, force: true }); });
  }
  async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  return { call, workspace, services, descriptor, client };
}

test('MCP plans a still from the saved camera and scale animation in a background project', async t => {
  const { planStill } = require('../dist/node/runtime/video-frame-plan');
  const { call, workspace } = await fixture(t, {}, async ({ projectId, revision, cameraId, timeMs }, taskId) => {
    const { scene } = await workspace.snapshotForBuildVideo(projectId, revision, taskId);
    return planStill(scene, timeMs, cameraId);
  });
  const build = await call('create_project', { name: 'Animated build', generating: true, projectAspect: '9:16' });
  const camera = { id: 'camera', name: 'Still camera', view: defaultView, aspect: 9 / 16 };
  const edit = { projectId: build.projectId, expectedRevision: build.revision, requestId: randomUUID() };
  const layout = await call('update_scene', { ...edit, addModels: [{
    name: 'Prop', position: [0, 0, 0], rotation: [0, 0, 0],
    parts: [{ key: 'body', color: '#ffffff', geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] } }]
  }] });
  const { scene } = await call('get_active_scene', { projectId: build.projectId });
  const [{ objectId }] = scene.modeling.objects;
  const keys = [
    { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 2, 3] },
    { time: 1000, position: [0, 0, 0], rotation: [0, 0, 0], scale: [3, 4, 5] }
  ];
  const saved = await call('update_scene', { ...edit, expectedRevision: layout.revision, requestId: randomUUID(),
    cinematography: { cameras: [camera], shots: [], objects: [{ id: objectId, keys }] } });
  const foreground = await workspace.create('Foreground', undefined, true);
  const still = await call('export_viewport', { projectId: build.projectId, revision: saved.revision, cameraId: camera.id, timeMs: 500 });
  assert.equal(still.cameraId, camera.id);
  const { videoFrameSize } = require('../dist/node/shared/video-export');
  assert.deepEqual(videoFrameSize(still.frame, 2026, 1080), { width: 1080, height: 1920 });
  assert.equal(still.frame.shotAspect, still.frame.aspect);
  assert.deepEqual(still.frame.objects[0].scale, [2, 3, 4]);
  assert.equal((await workspace.active()).projectId, foreground.projectId);
});

test('MCP exports the full scene, a scene without generated ground, or one selected model', async t => {
  const { call } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'GLB scopes', generating: false });
  await call('open_project', { projectId });
  const updated = await call('update_scene', {
    projectId, expectedRevision: 0, requestId: randomUUID(), environment: { ground: { level: 0, color: '#777777' } },
    addModels: ['Subject', 'Scenery'].map(name => ({
      name, position: [0, 0, 0], rotation: [0, 0, 0],
      parts: [{ key: 'body', color: '#ffffff', geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] } }]
    }))
  });
  const { scene } = await call('get_active_scene', { projectId });
  const request = { projectId, revision: updated.revision };
  async function exportNodes(options) {
    const { path } = await call('export_scene_glb', { ...request, ...options });
    return (await new NodeIO().read(path)).getRoot().getDefaultScene().listChildren();
  }
  const full = await exportNodes({});
  assert.deepEqual(full.map(node => node.getName()).sort(), ['Ground', 'Scenery', 'Subject']);
  assert.equal(full.find(node => node.getName() === 'Ground').getExtras().popactGround, true);
  assert.deepEqual((await exportNodes({ includeGround: false })).map(node => node.getName()).sort(), ['Scenery', 'Subject']);
  const objectId = scene.modeling.objects.find(object => object.name === 'Subject').objectId;
  assert.deepEqual((await exportNodes({ objectId })).map(node => node.getName()), ['Subject']);
  await assert.rejects(call('export_scene_glb', { ...request, objectId, includeGround: false }), /includeGround/);
});

test('MCP reduces a material on a placed model, saves a placeable copy and preserves shared geometry', async t => {
  const document = new Document();
  const io = new NodeIO();
  const buffer = document.createBuffer();
  const gridSize = 12;
  const points = [];
  const faces = [];
  for (let z = 0; z <= gridSize; z++) {
    for (let x = 0; x <= gridSize; x++) {
      points.push(x, 0, z);
      if (x === gridSize || z === gridSize) continue;
      const i = z * (gridSize + 1) + x;
      faces.push(i, i + gridSize + 1, i + 1, i + 1, i + gridSize + 1, i + gridSize + 2);
    }
  }
  const positions = document.createAccessor().setBuffer(buffer).setType('VEC3').setArray(Float32Array.from(points));
  const indices = document.createAccessor().setBuffer(buffer).setArray(Uint16Array.from(faces));
  const mesh = document.createMesh();
  for (const name of ['Body', 'Glass']) {
    mesh.addPrimitive(document.createPrimitive().setAttribute('POSITION', positions)
      .setIndices(indices).setMaterial(document.createMaterial(name)));
  }
  document.createScene().addChild(document.createNode().setMesh(mesh));
  const original = await io.writeBinary(document);
  const assets = new Map([['original', original]]);
  const library = new DesktopModelLibrary({
    webContents: {
      send(_channel, key, request) {
        if (request.kind === 'store-output') {
          assets.set(request.id, request.bytes);
          library.complete(key, true);
        } else {
          assert.equal(request.kind, 'read');
          library.complete(key, assets.get(request.id) ?? null);
        }
      }
    }
  });
  const { call, workspace } = await fixture(t, library);
  workspace.setLocalAssetReader(id => library.readAsset(id));
  const { projectId } = await call('create_project', { name: 'Mesh reduction', generating: false });
  await call('open_project', { projectId });
  const placed = await call('update_scene', {
    projectId, expectedRevision: 0, requestId: randomUUID(),
    addAssetInstances: { localAssetId: 'original', instances: [{ name: 'Original', position: [0, 0, 0] }] }
  });
  const source = { kind: 'project', projectId, revision: placed.revision, objectId: placed.objectIds[0] };
  const before = await workspace.active();
  const result = await call('simplify_model', { source, name: 'Reduced', materialName: 'Body' });
  const trianglesPerPrimitive = faces.length / 3;
  assert.equal(result.trianglesBefore, trianglesPerPrimitive * 2);
  assert.ok(result.trianglesAfter < result.trianglesBefore);
  assert.equal(result.simplifiedPrimitives, 1);
  assert.deepEqual(await workspace.active(), before);
  const bytes = assets.get(result.localAssetId);
  assert.equal(bytes.byteLength, result.byteLength);
  assert.deepEqual(assets.get('original'), original);
  const { issues } = await validateBytes(bytes);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  const [body, glass] = (await io.readBinary(bytes)).getRoot().listMeshes()[0].listPrimitives();
  assert.equal(body.getIndices().getCount() / 3, result.trianglesAfter - trianglesPerPrimitive);
  assert.deepEqual(Array.from(glass.getIndices().getArray()), faces);
  assert.deepEqual(Array.from(glass.getAttribute('POSITION').getArray()), points);
  const noMatch = await call('simplify_model', { source: { kind: 'library', localAssetId: 'original' }, materialName: 'Missing' });
  assert.deepEqual(noMatch, { trianglesBefore: result.trianglesBefore, trianglesAfter: result.trianglesBefore, simplifiedPrimitives: 0 });
  assert.equal(assets.size, 2);
  const added = await call('update_scene', {
    projectId, expectedRevision: placed.revision, requestId: randomUUID(),
    addAssetInstances: { localAssetId: result.localAssetId, instances: [result.sourceInstance] }
  });
  assert.equal(added.revision, placed.revision + 1);
  assert.equal((await workspace.active()).assetInstances.length, 2);
  const fromLibrary = await call('simplify_model', { source: { kind: 'library', localAssetId: 'original' } });
  assert.equal(fromLibrary.simplifiedPrimitives, 2);
  assert.ok(fromLibrary.trianglesAfter < result.trianglesAfter);
});

test('MCP preserves the live camera, edits one shot, replays its receipt and round-trips the native package', async t => {
  const { call, descriptor } = await fixture(t);
  assert.equal(await call('get_editor_state'), null);
  const { projectId } = await call('create_project', { name: 'Workbench test', generating: false });
  await call('open_project', { projectId });
  assert.equal((await call('get_editor_state')).timeMs, 217);
  const trajectory = join(dirname(descriptor), 'camera-path.json');
  await writeFile(trajectory, JSON.stringify(cameraPath()));
  const imported = await call('import_camera_path', { projectId, expectedRevision: 0, requestId: randomUUID(),
    path: trajectory });
  const sequence = (await call('get_active_scene')).scene.cinematography;
  assert.equal(sequence.cameras[0].name, 'Existing default camera');
  assert.equal(sequence.cameras.length, 2);
  const first = sequence.shots[0];
  await call('select_camera', { projectId, cameraId: first.cameraId });
  const edit = { projectId, expectedRevision: imported.revision, requestId: randomUUID(),
    shotChanges: [{ id: first.id, name: 'Updated in isolation' }] };
  const saved = await call('update_scene', edit);
  assert.deepEqual(await call('update_scene', edit), saved);
  const edited = (await call('get_active_scene')).scene.cinematography;
  assert.deepEqual(edited, { ...sequence, shots: [{ ...first, name: 'Updated in isolation' }] });
  await assert.rejects(call('update_scene', { ...edit, expectedRevision: saved.revision, requestId: randomUUID(),
    shotChanges: [{ id: 'missing', name: 'Bad' }] }), /unknown_shot/);
  const undo = await call('restore_project', { projectId, expectedRevision: saved.revision, direction: 'undo' });
  assert.equal(undo.canRedo, true);
  assert.deepEqual((await call('get_active_scene')).scene.cinematography, sequence);
  const redo = await call('restore_project', { projectId, expectedRevision: undo.revision, direction: 'redo' });
  const { path } = await call('export_project_file', { projectId, revision: redo.revision });
  assert.match(path, /\.o3studio$/);
  const copy = await call('duplicate_project', { projectId, suffix: 'Copy' });
  const restored = await call('import_project_file', { path });
  assert.notEqual(restored.projectId, projectId);
  assert.deepEqual((await call('get_active_scene')).scene.cinematography, edited);
  await assert.rejects(call('delete_project', { projectId: copy.projectId, expectedRevision: copy.revision + 1 }), /revision_conflict/);
  await call('delete_project', { projectId: copy.projectId, expectedRevision: copy.revision });
  assert.ok(!(await call('list_projects')).some(p => p.projectId === copy.projectId));
  assert.deepEqual(await call('list_3d_generations', { projectId: 'second' }), [{ taskId: 'two', targetProjectId: 'second' }]);
  const build = await call('create_project', { name: 'Build', generating: true });
  assert.ok((await call('list_build_tasks', { status: 'active', projectId: build.projectId })).some(t => t.id === build.taskId));
  await call('set_scene_generation', { projectId: build.projectId, taskId: build.taskId, active: false, outcome: 'completed' });
  assert.equal((await call('list_build_tasks', { status: 'completed', projectId: build.projectId }))[0].id, build.taskId);
  await rm(descriptor);
  assert.deepEqual(await call('get_popact_status'), { online: false });
});

test('MCP preserves saved templates and accepts manual shots while rejecting new templates in both edit forms', async t => {
  const { call, services, workspace } = await fixture(t);
  const { writeProjectPackage } = require('../dist/node/runtime/project-package');
  const { shotRanges } = require('../dist/node/shared/cinematography');
  const { sampleRange } = require('../dist/node/shared/camera-sequence');
  const camera = { id: 'cam', name: 'Camera', view: defaultView };
  const fixed = { id: 'first', cameraId: camera.id, durationMs: 500, motion: 'hold', keys: [] };
  const push = { ...fixed, id: 'push', motion: 'push', view: { ...defaultView, yaw: 75 } };
  const last = { ...fixed, id: 'last', view: { ...defaultView, distance: 3 } };
  const continuous = { ...fixed, id: 'join', transition: { kind: 'continuous', from: fixed.id, to: push.id } };
  const whip = { ...fixed, id: 'whip', transition: { kind: 'whip', from: push.id, to: last.id } };
  const legacy = [fixed, continuous, push, whip, last];
  const file = join(services.directory, 'legacy.o3studio');
  await writeProjectPackage({ schemaVersion: 1, projectId: 'legacy', revision: 0, boxes: [], name: 'Legacy',
    cinematography: { cameras: [camera], shots: legacy } }, file, file);
  const { projectId, revision } = await call('import_project_file', { path: file });
  const edit = (expectedRevision, changes) => call('update_scene', { projectId, expectedRevision, requestId: randomUUID(), ...changes });
  const manual = { ...fixed, id: 'station', groupId: 'group', view: defaultView };
  const moving = { ...manual, id: 'move', motion: 'keyframes', keys: [{ at: 0, view: defaultView }, { at: 1, view: last.view }] };
  const shots = [...legacy, manual, moving];
  const sequence = { cameras: [camera], shots };
  const saved = await edit(revision, { cinematography: sequence });
  const blocked = changes => assert.rejects(edit(saved.revision, changes), /invalid_input.*keyframes/);
  for (const shot of [fixed, push])
    await blocked({ cinematography: { ...sequence, shots: [...shots, { ...shot, id: 'copy' }] } });
  await blocked({ shotChanges: [{ id: moving.id, motion: 'push' }] });
  for (const kind of ['continuous', 'whip']) {
    const transition = { kind, from: manual.id, to: moving.id };
    const seam = { ...fixed, id: 'new-seam', transition };
    await blocked({ cinematography: { ...sequence, shots: [...legacy, manual, seam, moving] } });
    await blocked({ shotChanges: [{ id: manual.id, transition: { kind, from: last.id, to: moving.id } }] });
  }
  const renamed = await edit(saved.revision, { shotChanges: [{ id: push.id, name: 'Original move' }] });
  await workspace.close();
  const reopened = await workspace.open(projectId);
  assert.equal(reopened.revision, renamed.revision);
  assert.deepEqual(reopened.cinematography.shots, shots.map(shot => shot === push ? { ...shot, name: 'Original move' } : shot));
  const before = shotRanges(legacy), after = shotRanges(reopened.cinematography.shots);
  const targets = () => undefined;
  for (const [i, range] of before.entries()) {
    const time = range.start + 237;
    assert.deepEqual(sampleRange(after[i], after, camera.view, time, targets),
      sampleRange(range, before, camera.view, time, targets), range.shot.id + ' playback after reopening');
  }
});

test('Blender MCP export returns a job and produces a native file', { skip: !process.env.STUDIO_TEST_BLENDER }, async t => {
  const { call } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Blender export', generating: false });
  await call('open_project', { projectId });
  const { active } = await call('export_blender_project', { projectId, revision: 0 });
  let receipt;
  for (let n = 0; !receipt && n < 300; n++) {
    await delay(200);
    receipt = (await call('get_blender_export', { projectId })).receipt;
  }
  assert.equal(receipt?.jobId, active.jobId);
  assert.ok(receipt.path, JSON.stringify(receipt));
  assert.ok((await readFile(receipt.path)).length > 1024);
});

test('editor snapshots correlate concurrent responses and reject an answer from a changed project', async () => {
  const ids = [];
  const editor = new EditorInspector(id => ids.push(id));
  const first = editor.read('first', 1);
  const second = editor.read('second', 2);
  editor.complete(ids[1], { projectId: 'second', revision: 2, timeMs: 1700 });
  editor.complete(ids[0], { projectId: 'second', revision: 2, timeMs: 1700 });
  assert.equal((await second).timeMs, 1700);
  await assert.rejects(first, /project changed/);
});

test('MCP packages an authorized background build without changing the displayed project', async t => {
  const { call, workspace } = await fixture(t);
  const displayed = await workspace.create('Displayed', 'empty', true);
  const build = await call('create_project', { name: 'Background package', generating: true });
  const request = { projectId: build.projectId, revision: build.revision };
  await assert.rejects(call('export_project_file', { ...request, revision: build.revision + 1 }), /revision_conflict/);
  const receipt = await call('export_project_file', request);
  assert.ok(receipt.path.endsWith('.o3studio'));
  assert.equal((await workspace.active()).projectId, displayed.projectId);
  await call('set_scene_generation', { projectId: build.projectId, taskId: build.taskId, active: false, outcome: 'completed' });
  await assert.rejects(call('export_project_file', request), /revision_conflict/);
  const imported = await call('import_project_file', { path: receipt.path });
  assert.equal(imported.name, 'Background package');
});

test('Codex and WorkBuddy read the same project notes and observe clearing via MCP', async t => {
  const { call, workspace, descriptor } = await fixture(t, {}, undefined, 'codex-mcp-client');
  const { projectId } = await call('create_project', { name: 'Shared review', generating: false });
  await call('open_project', { projectId });
  await workspace.saveShotNotes(projectId, 0, 0, [{
    id: 'note', revision: 0, cameraId: 'camera-1', cameraName: 'Main', timeMs: 563, aspect: 2, comment: 'Shared review',
    shot: { id: 'shot', start: 0, end: 1000 },
    annotations: ['box', 'arrow'].map(kind => ({ mark: { kind, from: { x: .1, y: .2 }, to: { x: .5, y: .7 } } })),
    content: [{ drawing: 0 }, 'Shared review', { drawing: 1 }]
  }]);
  const other = new Client({ name: 'WorkBuddy', version: '1' });
  await other.connect(new StdioClientTransport({ command: process.execPath,
    args: [join(workspaceRoot, 'dist/node/mcp/main.js')], env: { STUDIO_USER_DATA: dirname(descriptor) } }));
  try {
    const readOther = async () => {
      const result = await other.callTool({ name: 'list_shot_notes', arguments: { projectId } });
      assert.ok(!result.isError);
      return JSON.parse(result.content[0].text);
    };
    const batch = await call('list_shot_notes', { projectId });
    assert.equal(batch.notes[0].comment, 'Shared review');
    assert.deepEqual(await readOther(), batch);
    const response = await other.callTool({ name: 'get_active_scene', arguments: {} });
    const snapshot = JSON.parse(response.content[0].text).scene.shotNotes;
    assert.deepEqual(snapshot.items[0].content, [{ drawing: 0 }, 'Shared review', { drawing: 1 }]);
    assert.equal(snapshot.items[0].timeMs, 563);
    assert.equal(snapshot.items[0].startMs, undefined);
    await assert.rejects(workspace.saveShotNotes(projectId, 0, batch.version, [{
      ...snapshot.items[0], content: [{ drawing: 0 }, 'Shared review', { drawing: 2 }]
    }]));
    await workspace.saveShotNotes(projectId, 0, batch.version, []);
    assert.equal((await readOther()).count, 0);
    assert.equal((await call('list_shot_notes')).count, 0);
  } finally {
    await other.close();
  }
});

test('MCP reads the saved review batch after scene undo and project reload, with ordered path coordinates', async t => {
  const { call, workspace, descriptor } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Review', generating: false });
  await call('open_project', { projectId });
  assert.equal((await call('list_shot_notes')).count, 0);
  const frame = { revision: 0, cameraId: 'camera-1', cameraName: 'Main', timeMs: 500, aspect: 2,
    shot: { id: 's1', name: 'Reveal', start: 0, end: 2100 }, startMs: 200, endMs: 1750 };
  const from = { x: .2, y: .6 }, to = { x: .9, y: .4 };
  const box = { ...frame, id: 'a', comment: '压暗反光', mark: { kind: 'box', from: { x: .1, y: .2 }, to } };
  const path = { ...frame, id: 'b', comment: '沿弧线移动', reference: { kind: 'part', id: 'stick', name: 'Stick', ownerId: 'pad' },
    mark: { kind: 'path', from, to, points: [from, { x: .4, y: .2 }, to] } };
  await workspace.saveShotNotes(projectId, 0, 0, [box]);
  await workspace.saveShotNotes(projectId, 0, 1, [box, path]);
  const batch = await call('list_shot_notes', { projectId, version: 2 });
  assert.equal(batch.count, 2);
  assert.equal(batch.revision, 0);
  const numbered = [{ ...box, number: 1 }, { ...path, number: 2 }];
  assert.deepEqual(batch.notes, numbered);
  await assert.rejects(call('list_shot_notes', { projectId: 'other' }), /project_conflict|requested project/);
  await assert.rejects(call('list_shot_notes', { version: 1 }), /revision_conflict|changed/);
  await assert.rejects(workspace.saveShotNotes(projectId, 0, 1, []));
  await assert.rejects(workspace.saveShotNotes(projectId, 0, 2, [path, path]));
  await assert.rejects(workspace.saveShotNotes(projectId, 0, 2, [{ ...path, endMs: 9999 }]));
  const reloaded = new Workspace(join(dirname(descriptor), 'projects'), undefined, () => {});
  await reloaded.init();
  assert.deepEqual((await reloaded.open(projectId)).shotNotes, { version: 2, items: numbered, lastNumber: 2 });
  const trajectory = join(dirname(descriptor), 'review-camera-path.json');
  await writeFile(trajectory, JSON.stringify(cameraPath()));
  const edit = await call('import_camera_path', { projectId, expectedRevision: 0, requestId: randomUUID(), path: trajectory });
  assert.deepEqual((await call('list_shot_notes')).notes, numbered);
  await workspace.saveShotNotes(projectId, edit.revision, 2, [path]);
  await call('restore_project', { projectId, expectedRevision: edit.revision, direction: 'undo' });
  const restored = await call('list_shot_notes', { projectId, version: 3 });
  assert.deepEqual(restored.notes, [numbered[1]]);
  const guided = { ...path, guide: { kind: 'top', center: [5, 2, 1], height: 10 } };
  await workspace.saveShotNotes(projectId, restored.revision, 3, [guided]);
  const result = await call('list_shot_notes', { projectId, version: 4 });
  assert.deepEqual(result.notes[0].guide, guided.guide);
  assert.deepEqual(result.notes[0].worldOffsetsXYZ, [[0, 0, 0], [4, 0, -4], [14, 0, -2]]);
});

test('scene and review use one selection, including groups, parts, deselection and persisted note targets', async t => {
  const { workspace, call } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Shared picks', generating: false });
  await call('open_project', { projectId });
  const edit = await call('update_scene', {
    projectId, expectedRevision: 0, requestId: randomUUID(),
    addModels: ['Body', 'Wheel'].map(name => ({
      name, position: [0, 0, 0], rotation: [0, 0, 0],
      parts: [{ key: 'panel', color: '#ffffff', geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] } }]
    }))
  });
  const objects = (await workspace.active()).modeling.objects.slice(-2);
  const [a, b] = objects.map(item => ({ objectId: item.objectId }));
  await workspace.select(projectId, a.objectId, true);
  await workspace.selectTargets(projectId, [b], 'toggle');
  assert.deepEqual((await call('get_active_scene')).scene.selectedObjectIds, [a.objectId, b.objectId]);
  await workspace.selectTargets(projectId, [a], 'pick');
  assert.equal((await workspace.active()).selectedObjectId, b.objectId);
  await workspace.selectTargets(projectId, [b], 'pick');
  assert.equal((await workspace.active()).selectedObjectId, undefined);
  const part = { ...b, part: 'panel' };
  await workspace.selectTargets(projectId, [a, part], 'replace');
  const mixed = (await call('get_active_scene')).scene;
  assert.deepEqual(mixed.selectedTargets, [a, part]);
  assert.equal(mixed.selectedObjectIds, undefined, 'a mixed selection must not transform entire owners');
  const references = [{ kind: 'object', id: a.objectId, name: 'Body' },
    { kind: 'part', id: 'panel', ownerId: b.objectId, name: 'Wheel panel' }];
  const note = { id: 'together', cameraId: 'c1', cameraName: 'Main', timeMs: 100, aspect: 2, revision: edit.revision,
    reference: references[1], references, comment: 'Move together' };
  await workspace.saveShotNotes(projectId, edit.revision, 0, [note]);
  await workspace.select(projectId, null, true);
  assert.equal((await workspace.active()).selectedTargets, undefined);
  assert.deepEqual((await call('list_shot_notes')).notes[0].references, references);
  const a1 = { x: .1, y: .2 }, a2 = { x: .4, y: .6 };
  const guide = { kind: 'scene', aspect: 2.25, view: { target: [1, 2, 3], distance: 7, yaw: -12, pitch: 30, fov: 55, near: .01, far: 100 } };
  const mark = { kind: 'brush', from: a1, strokes: [[a1, a2], [a2, a1]] };
  const drawing = { ...note, mark, guide, comment: 'Fill this gap' };
  const inkOnly = { ...drawing, id: 'sketch', comment: '' };
  delete inkOnly.reference;
  delete inkOnly.references;
  await workspace.saveShotNotes(projectId, edit.revision, 1, [drawing, inkOnly]);
  const batch = await call('list_shot_notes', { version: 2 });
  assert.equal(batch.count, 2);
  assert.deepEqual(batch.notes[0].references, references);
  assert.deepEqual(batch.notes[0].guide, guide);
  assert.deepEqual(batch.notes[0].mark, mark);
  assert.equal(batch.notes[0].comment, drawing.comment);
  assert.equal(batch.notes[0].worldOffsetsXYZ, undefined);
  assert.equal(batch.notes[1].comment, '');
  assert.equal(batch.notes[1].reference, undefined);
  assert.match(batch.coordinates, /no implied movement/);
  await assert.rejects(workspace.saveShotNotes(projectId, edit.revision, 2, [{ ...note, comment: '  ' }]));
  await assert.rejects(workspace.saveShotNotes(projectId, edit.revision, 2, [{ ...drawing, mark: { ...mark, strokes: [[]] } }]));
  const annotations = [{ mark: { kind: 'box', from: a1, to: a2 } },
    { mark: { kind: 'box', from: a1, to: a2 }, guide },
    { mark, guide }, { mark: { kind: 'arrow', from: a2, to: a1 } }, { mark }];
  const multi = { ...note, annotations };
  await workspace.saveShotNotes(projectId, edit.revision, 2, [multi]);
  const multiple = await call('list_shot_notes', { version: 3 });
  assert.equal(multiple.count, 1);
  assert.deepEqual(multiple.notes, [{ ...multi, number: 1 }]);
  assert.match(multiple.coordinates, /annotations in drawing order/);
  await assert.rejects(workspace.saveShotNotes(projectId, edit.revision, 3, [{ ...multi, mark }]));
  await workspace.saveShotNotes(projectId, edit.revision, 3, []);
  assert.equal((await call('list_shot_notes')).count, 0);
  assert.equal((await workspace.active()).revision, edit.revision);
});

test('annotation completion waits for generation end and uses the refreshed notes version', async t => {
  const { call, workspace } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Review', generating: false });
  await call('open_project', { projectId });
  const note = { id: 'one', comment: 'Review', revision: 0, cameraId: 'cam', cameraName: 'Main', timeMs: 0, aspect: 2 };
  await workspace.saveShotNotes(projectId, 0, 0, [note, { ...note, id: 'two' }]);
  const list = () => call('list_shot_notes', { projectId, format: 'summary' });
  const complete = (noteId, version) => call('set_shot_note_status', { projectId, expectedRevision: 0, noteId, version, completed: true });
  const { taskId } = await call('set_scene_generation', { projectId, active: true });
  await assert.rejects(complete('one', 1), /generation_conflict|生成中/);
  await call('set_scene_generation', { projectId, active: false, taskId, outcome: 'completed' });
  const pending = await list();
  assert.deepEqual(pending.notes.map(n => n.completed), [false, false]);
  const first = await complete('one', pending.version);
  await assert.rejects(complete('two', pending.version), /revision_conflict|changed/);
  const second = await complete('two', first.version);
  const saved = await list();
  assert.equal(saved.version, second.version);
  assert.equal(saved.revision, pending.revision);
  assert.deepEqual(saved.notes.map(n => n.completed), [true, true]);
});

test('MCP writes only verified note IDs atomically and skips unchanged batches', async t => {
  const { call, workspace } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Batch review', generating: false });
  await call('open_project', { projectId });
  const note = { comment: 'Review', revision: 0, cameraId: 'cam', cameraName: 'Main', timeMs: 0, aspect: 2 };
  await workspace.saveShotNotes(projectId, 0, 0, ['a', 'b', 'c'].map(id => ({ ...note, id, completed: id === 'a' })));
  const set = args => call('set_shot_note_status', { projectId, expectedRevision: 0, version: 1, completed: true, ...args });
  const list = () => call('list_shot_notes', { projectId, format: 'summary' });
  const before = await list();
  for (const args of [{}, { noteIds: [] }, { noteId: 'a', noteIds: ['b'] }, { noteIds: ['b', 'b'] },
    { noteIds: ['b', 'unknown'] }, { noteIds: ['b', 'c'], version: 0 }]) {
    await assert.rejects(set(args));
  }
  assert.deepEqual(await list(), before);
  const noteIds = ['c', 'a'];
  assert.deepEqual(await set({ noteIds }), { projectId, version: 2, noteIds, completed: true });
  assert.equal((await set({ noteIds, version: 2 })).version, 2);
  const saved = await list();
  assert.equal(saved.revision, before.revision);
  assert.deepEqual(saved.notes.map(n => n.completed), [true, false, true]);
  assert.equal((await set({ noteIds, version: 2, completed: false })).version, 3);
  assert.deepEqual((await list()).notes.map(n => n.completed), [false, false, false]);
});

test('MCP retrieves only the requested saved annotation image and protects note identity', async t => {
  const { call, workspace, client, descriptor } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Note images', generating: false });
  await call('open_project', { projectId });
  const a = { id: 'a', comment: 'Move here', revision: 0, cameraId: 'c', cameraName: 'Main', timeMs: 100, aspect: 2 };
  const b = { ...a, id: 'b' };
  const data = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8ADf/Z';
  await workspace.saveShotNotes(projectId, 0, 0, [a, b], { noteId: 'b', data });
  const args = { projectId, version: 1, noteId: 'b' };
  for (const format of ['summary', 'raw', 'context', 'inline']) {
    const list = await call('list_shot_notes', { projectId, format });
    assert.deepEqual(list.notes.map(n => !!n.hasImage), [false, true]);
    assert.ok(!JSON.stringify(list).includes(data));
  }
  const name = 'get_shot_note_image';
  const read = values => call(name, { ...args, ...values });
  await assert.rejects(read({ noteId: 'a' }), /unavailable/);
  await assert.rejects(read({ noteId: '../b' }), /Unknown noteId/);
  await assert.rejects(read({ projectId: 'other' }), /project_conflict/);
  const image = await client.callTool({ name, arguments: args });
  assert.deepEqual(image.content[1], { type: 'image', mimeType: 'image/jpeg', data });
  assert.equal(JSON.parse(image.content[0].text).stale, false);
  const restored = new Workspace(join(dirname(descriptor), 'projects'), undefined, () => {});
  await restored.init();
  const project = await restored.open(projectId);
  assert.ok(!JSON.stringify(project).includes(data));
  assert.equal(await restored.noteImages(projectId).read(project.shotNotes.items[1]), data);
  await call('set_shot_note_status', { ...args, expectedRevision: 0, completed: true });
  await assert.rejects(read({}), /revision_conflict/);
  assert.equal((await read({ version: 2 })).number, 2);
  const path = join(dirname(descriptor), 'camera.json');
  await writeFile(path, JSON.stringify(cameraPath()));
  const edit = await call('import_camera_path', { projectId, expectedRevision: 0, requestId: randomUUID(), path });
  assert.equal((await read({ version: 2 })).stale, true);
  await assert.rejects(call('set_shot_note_status', { ...args, version: 2, expectedRevision: 0, completed: false }), /revision/);
  await workspace.saveShotNotes(projectId, edit.revision, 2, [a, { ...b, timeMs: 200 }], { noteId: 'b', data: 'invalid' });
  await assert.rejects(read({ version: 3 }), /unavailable/);
  assert.equal(await restored.noteImages(projectId).read(project.shotNotes.items[1]), undefined);
});

test('range-only edits keep the original annotation image available through MCP', async t => {
  const { call, workspace, client } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Range edits', generating: false });
  await call('open_project', { projectId });
  const note = { id: 'box', comment: '', revision: 0, cameraId: 'c', cameraName: 'Main', timeMs: 100, aspect: 2,
    shot: { id: 's', start: 0, end: 1000 }, startMs: 100, endMs: 600,
    mark: { kind: 'box', from: { x: .1, y: .2 }, to: { x: .4, y: .6 } } };
  const data = (await require('sharp')({ create: { width: 4, height: 2, channels: 3, background: 'white' } })
    .jpeg().toBuffer()).toString('base64');
  let saved = await workspace.saveShotNotes(projectId, 0, 0, [note], { noteId: note.id, data });
  for (const range of [{ endMs: 590 }, { startMs: 50 }, { startMs: undefined, endMs: undefined },
    { startMs: 50, endMs: 590 }]) {
    const previous = saved.items[0];
    saved = await workspace.saveShotNotes(projectId, 0, saved.version, [{ ...previous, ...range }]);
    const list = await call('list_shot_notes', { projectId, format: 'summary' });
    assert.equal(list.notes[0].hasImage, true);
    const result = await client.callTool({ name: 'get_shot_note_image',
      arguments: { projectId, version: saved.version, noteId: note.id } });
    assert.equal(result.content[1].data, data);
    assert.equal(await workspace.noteImages(projectId).read(previous), undefined);
  }
  const changed = await workspace.saveShotNotes(projectId, 0, saved.version, [{ ...note, comment: 'New request' }]);
  assert.equal(await workspace.noteImages(projectId).read(changed.items[0]), undefined);
});

test('annotation replay restores only verified numbers and matching images outside scene history', async t => {
  const { call, workspace } = await fixture(t);
  const { projectId } = await call('create_project', { name: 'Annotation history', generating: false });
  await call('open_project', { projectId });
  const note = { id: 'a', comment: 'Move here', revision: 0, cameraId: 'c', cameraName: 'Main', timeMs: 100, aspect: 2 };
  const data = Buffer.from([255, 216, 255, 0, 255, 217]).toString('base64');
  const start = workspace.historyState;
  const initial = await workspace.saveShotNotes(projectId, 0, 0, [note, { ...note, id: 'b' }], { noteId: 'a', data });
  await workspace.saveShotNotes(projectId, 0, 1, []);
  assert.equal(await workspace.noteImages(projectId).read(initial.items[0]), undefined);
  const restored = await workspace.saveShotNotes(projectId, 0, 2, initial.items, undefined, true);
  assert.deepEqual(restored.items, initial.items);
  assert.equal(await workspace.noteImages(projectId).read(restored.items[0]), data);
  await workspace.saveShotNotes(projectId, 0, 3, []);
  const other = await workspace.saveShotNotes(projectId, 0, 4, [{ ...initial.items[0], comment: 'Other' }], undefined, true);
  assert.equal(other.items[0].number, 3);
  assert.equal(await workspace.noteImages(projectId).read(other.items[0]), undefined);
  assert.deepEqual(workspace.historyState, start);
  assert.equal((await workspace.active()).revision, 0);
});

test('Web MCP binds a blank project, preserves stable IDs and checks losses before writing a GLB', async t => {
  const { call, services } = await fixture(t);
  const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
  const path = join(services.directory, 'scene.html');
  const manifest = { version: 1, width: 640, height: 360, durationMs: 15000, resources: ['item.glb'],
    objects: [{ objectId: 'item', name: 'Item', assetId: 'item.glb' }], effects: ['Bloom'] };
  await writeFile(path, '<script type="application/json" id="popact-web">' + JSON.stringify(manifest) + '</script>');
  await writeFile(join(services.directory, 'item.glb'), await createTriangleGlb());
  const preview = await call('import_html_scene', { path, dryRun: true });
  assert.equal(preview.webScene.durationMs, 15000);
  const build = await call('create_project', { name: 'Web', generating: true });
  const { projectId } = build;
  const input = { projectId, expectedRevision: build.revision, path, requestId: randomUUID() };
  const { revision } = await call('update_web_source', input);
  assert.equal((await call('inspect_web_object', { projectId, objectId: 'item' })).object.name, 'Item');
  const { scene } = await call('get_active_scene', { projectId });
  assert.equal(scene.webSource, undefined);
  assert.equal(scene.webScene.sourceHash, preview.webScene.sourceHash);
  const { report } = await call('validate_web_scene', { projectId, format: 'glb' });
  assert.ok(report.findings.some(f => f.name === 'Bloom' && f.visual === 'missing'));
  await call('set_scene_generation', { projectId, taskId: build.taskId, active: false, outcome: 'completed' });
  await call('open_project', { projectId });
  const prompt = await call('export_scene_glb', { projectId, revision });
  assert.equal(prompt.status, 'needs_confirmation');
  const result = await call('export_scene_glb', { projectId, revision, acceptReport: prompt.acceptReport });
  assert.equal((await new NodeIO().read(result.path)).getRoot().listMeshes().length, 1);
});

test('editing saved Web source over MCP keeps the desktop move and timeline', async t => {
  const { call, workspace, services } = await fixture(t);
  const { webFrame } = require('../dist/node/shared/web-frame');
  const original = join(services.directory, 'original');
  await mkdir(join(original, 'assets'), { recursive: true });
  const texture = Buffer.from([0, 1, 255]);
  const script = `PopAct.bindObject('car', car => {
    const style = document.getElementById('car').style;
    style.background = car.properties.find(p => p.id === 'paint').value;
    style.left = car.position[0] * 10 + 'px';
  });
  PopAct.register({ renderAt() {} });`;
  await writeFile(join(original, 'assets', 'texture.bin'), texture);
  await writeFile(join(original, 'car.js'), script);
  const manifest = { version: 1, width: 640, height: 360, durationMs: 2000, camera: 'studio',
    resources: ['assets/texture.bin'], objects: [{ objectId: 'car', name: 'Car', properties: [
      { id: 'paint', name: 'Paint', type: 'color', value: '#aa1122' },
      { id: 'shine', name: 'Shine', type: 'number', value: 0.2 },
      { id: 'trim', name: 'Trim', type: 'color', value: '#111111' }
    ] }] };
  const path = join(original, 'scene.html');
  await writeFile(path, '<script id="popact-web" type="application/json">' + JSON.stringify(manifest) +
    '</script><div id="car"></div><script src="car.js"></script>');
  const build = await call('create_project', { name: 'Car', generating: true });
  const { projectId } = build;
  const published = await call('update_web_source', { projectId, expectedRevision: build.revision, requestId: randomUUID(), path });
  const buildCopy = await call('get_web_source', { projectId, expectedRevision: published.revision });
  t.after(() => rm(buildCopy.directory, { recursive: true, force: true }));
  assert.match(await readFile(buildCopy.path, 'utf8'), /#aa1122/, 'the build owner can read the saved source before opening the project');
  await rm(original, { recursive: true });
  await call('set_scene_generation', { projectId, taskId: build.taskId, active: false, outcome: 'completed' });
  await workspace.open(projectId);

  const camera = { id: 'camera', name: 'Follow car', view: defaultView, lookAt: 'car' };
  const framing = await workspace.update({ projectId, expectedRevision: published.revision,
    requestId: randomUUID(), projectAspect: '9:16' }, true);
  const timeline = await workspace.update({ projectId, expectedRevision: framing.revision, requestId: randomUUID(),
    cinematography: { cameras: [camera], shots: [{ id: 'shot', cameraId: camera.id, durationMs: 1500, motion: 'keyframes',
      keys: [{ at: 0, view: defaultView }, { at: 1, view: { ...defaultView, yaw: 24 } }] }],
      objects: [{ id: 'car', keys: [{ time: 500, position: [1, 0, -1], rotation: [0, 15, 0] },
        { time: 1200, position: [2, 0, -2], rotation: [0, 30, 0] }] }] }
  }, true);
  await workspace.select(projectId, 'car', true);
  const position = [4, 1, -3];
  await workspace.update({ projectId, expectedRevision: timeline.revision, requestId: randomUUID(),
    expectedSelectedObjectId: 'car', expectedSelectedObjectIds: ['car'], changes: [{ objectId: 'car', position }],
    webChanges: [{ objectId: 'car', properties: [{ id: 'shine', value: 0.8 }, { id: 'trim', value: '#111111' }] }]
  }, true);
  const stored = JSON.parse(await readFile(published.savedPath, 'utf8'));
  assert.equal(stored.extensions.webScene, undefined, 'the saved project only stores Web overrides');
  assert.deepEqual(stored.extensions.webState.overrides, [{ objectId: 'car', position,
    properties: [{ id: 'shine', value: 0.8 }, { id: 'trim', value: '#111111' }] }],
    'persist the user’s explicit edits, including a value equal to the original default');
  assert.ok(stored.scenes.main.timeline, 'the project keeps the editable timeline');
  await workspace.close();
  await workspace.open(projectId);

  const { scene: before } = await call('get_active_scene', { projectId });
  assert.equal(before.webOverrides, undefined, 'the AI receives the resolved scene without storage metadata');
  assert.deepEqual(before.webScene.objects[0].position, position, 'the desktop move is saved before editing the source');
  await assert.rejects(call('get_web_source', { projectId, expectedRevision: timeline.revision }), /revision_conflict/);
  const source = await call('get_web_source', { projectId, expectedRevision: before.revision });
  t.after(() => rm(source.directory, { recursive: true, force: true }));
  assert.equal(source.sourceHash, before.webScene.sourceHash, 'the working copy is based on the requested revision');
  const html = await readFile(source.path, 'utf8');
  assert.deepEqual(await readFile(join(source.directory, 'assets', 'texture.bin')), texture, 'declared resources are restored from the project');
  const scriptPath = html.match(/<script src="([^"]+)">/)[1];
  assert.equal(await readFile(join(source.directory, scriptPath), 'utf8'), script, 'linked scripts are recovered as editable files');
  const roundTrip = await call('import_html_scene', { path: source.path, dryRun: true });
  assert.equal(roundTrip.webScene.sourceHash, source.sourceHash, 'an untouched working copy packs back into the same source');

  await writeFile(source.path, html.replace('#aa1122', '#2244bb').replace('"value":0.2', '"value":0.5').replace('#111111', '#ffffdd'));
  const update = { projectId, expectedRevision: source.revision, requestId: randomUUID(), path: source.path };
  await assert.rejects(call('update_web_source', { ...update, expectedRevision: timeline.revision }), /revision_conflict/);
  const saved = await call('update_web_source', update);
  const { scene: after } = await call('get_active_scene', { projectId });
  assert.equal(after.revision, saved.revision, 'the new source is saved on the same project');
  assert.equal(after.projectAspect, '9:16', 'an appearance edit keeps the user’s delivery aspect');
  assert.deepEqual(after.webScene.objects[0].position, position, 'publishing a new appearance preserves the desktop position');
  assert.deepEqual(after.cinematography, before.cinematography, 'publishing source preserves the saved camera, shot and object path');
  for (const time of [0, 850, 1200]) {
    const beforeFrame = webFrame(before, time);
    const afterFrame = webFrame(after, time);
    assert.deepEqual(afterFrame.view, beforeFrame.view, `the saved shot keeps its camera view at ${time} ms`);
    assert.deepEqual(afterFrame.objects[0].position, beforeFrame.objects[0].position, `the object keeps its timeline position at ${time} ms`);
    assert.deepEqual(afterFrame.objects[0].properties.map(p => p.value), ['#2244bb', 0.8, '#111111'],
      `the frame gets the new paint and keeps the user's shine and trim at ${time} ms`);
  }
  const packaged = await call('export_project_file', { projectId, revision: saved.revision });
  const duplicate = await call('import_project_file', { path: packaged.path });
  const { scene: reopened } = await call('get_active_scene', { projectId: duplicate.projectId });
  assert.deepEqual(reopened.webScene, after.webScene, 'the exported project restores the resolved Web scene');
  assert.deepEqual(reopened.cinematography, after.cinematography, 'the exported project restores the camera and object timeline');
});

test('Web MCP edits registered values and a shot in the current project without changing HTML', async t => {
  const { call, workspace, services } = await fixture(t);
  const { webFrame } = require('../dist/node/shared/web-frame');
  const camera = { id: 'camera', name: 'Product camera', view: defaultView };
  const manifest = { version: 1, width: 640, height: 360, durationMs: 1000, camera: 'studio',
    objects: [{ objectId: 'car', name: 'Car', properties: [
      { id: 'paint', name: 'Paint', type: 'color', value: '#aa1122' },
      { id: 'shine', name: 'Shine', type: 'number', value: 0.2 }
    ] }], cinematography: { cameras: [camera], shots: [{ id: 'shot', cameraId: camera.id, durationMs: 1000,
      motion: 'keyframes', gaze: { mode: 'free' }, keys: [0, 0.5, 1].map(at => ({ at, view: defaultView })) }],
    objects: [{ id: 'car', rotationMode: 'euler', keys: [0, 500, 1000].map((time, index) => ({
      time, position: [0, 0, index - 1], rotation: [0, index * 15, 0]
    })) }] } };
  const path = join(services.directory, 'current-edit.html');
  await writeFile(path, '<script id="popact-web" type="application/json">' + JSON.stringify(manifest) + '</script>');
  const initial = await call('import_html_scene', { path });
  const { projectId } = initial;
  const edit = revision => ({ projectId, expectedRevision: revision, requestId: randomUUID() });
  const read = async () => (await call('get_active_scene', { projectId })).scene;
  await workspace.select(projectId, 'car', true);
  await workspace.update({ ...edit(initial.revision), expectedSelectedObjectId: 'car', expectedSelectedObjectIds: ['car'],
    changes: [{ objectId: 'car', position: [1, 0, 0] }],
    webChanges: [{ objectId: 'car', properties: [{ id: 'shine', value: 0.8 }] }]
  }, true);

  const before = await read();
  await call('update_scene', { ...edit(before.revision), webChanges: [{ objectId: 'car', properties: [{ id: 'paint', value: '#2244bb' }] }] });
  const painted = await read();
  assert.deepEqual(painted.webScene.objects[0].position, [1, 0, 0], 'changing the paint keeps the editor position');
  assert.deepEqual(painted.cinematography, before.cinematography, 'changing the paint keeps the complete timeline');

  const shot = painted.cinematography.shots[0];
  const [x, , z] = painted.webScene.objects[0].position;
  await call('update_scene', { ...edit(painted.revision), changes: [{ objectId: 'car', position: [x, 2, z] }],
    shotChanges: [{ id: shot.id, keys: shot.keys.map(key => key.at === 0.5
      ? { ...key, view: { ...key.view, distance: 3 } } : key) }]
  });
  const moved = await read();
  assert.deepEqual(moved.webScene.objects[0].position, [1, 2, 0], 'the position edit retains the user’s X coordinate');
  for (const [time, distance] of [[0, 5], [500, 3], [1000, 5]]) {
    const frame = webFrame(moved, time);
    const original = webFrame(painted, time);
    assert.ok(Math.abs(frame.view.distance - distance) < 1e-6, `the shot reaches the intended distance at ${time} ms`);
    assert.deepEqual(frame.objects[0].position, [1, 2, original.objects[0].position[2]],
      `the saved path follows the position edit at ${time} ms when a shot is also edited`);
  }
  for (const time of [499, 501]) {
    assert.ok(Math.abs(webFrame(moved, time).view.distance - 3) < 0.02, `distance stays continuous at ${time} ms`);
  }

  const sequence = structuredClone(moved.cinematography);
  sequence.objects[0].keys[1].rotation[1] = 60;
  await call('update_scene', { ...edit(moved.revision), cinematography: sequence });
  const animated = await read();
  const middle = webFrame(animated, 500);
  assert.deepEqual(middle.objects[0].rotation, [0, 60, 0], 'the saved object track controls rotation at the edited key');
  assert.deepEqual(middle.objects[0].properties.map(p => p.value), ['#2244bb', 0.8], 'timeline edits keep the paint and user’s shine');
  assert.deepEqual(animated.cinematography.shots, moved.cinematography.shots, 'the object animation edit keeps the camera shot');
  assert.equal(animated.webScene.sourceHash, before.webScene.sourceHash, 'all registered edits leave HTML untouched');
  await call('restore_project', { projectId, expectedRevision: animated.revision, direction: 'undo' });
  const restored = await read();
  assert.deepEqual(restored.cinematography, moved.cinematography, 'undo restores the preceding motion and camera state');
  assert.deepEqual(restored.webScene, moved.webScene, 'undo keeps the earlier saved position and paint');
});
