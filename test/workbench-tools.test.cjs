const { cameraPath } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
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

async function fixture(t, library = {}, exportStill) {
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
  const client = new Client({ name: 'workbench-test', version: '1' });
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
  return { call, workspace, services, descriptor };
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
        if (request.kind === 'import') {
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
