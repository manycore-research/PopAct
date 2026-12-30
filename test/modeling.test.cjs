const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { loadProject } = require('../dist/node/runtime/project');
const { Workspace } = require('../dist/node/runtime/workspace');

test('part removal and replacement are atomic, scoped to the model, retryable and undoable', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-remove-parts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let displayed;
  const studio = new Workspace(dir, undefined, scene => { displayed = scene; });
  await studio.init();
  const { projectId } = await studio.create('Rings', 'empty');
  await studio.open(projectId);
  const sphere = { kind: 'primitive', form: 'sphere', size: [.02, .02, .02] };
  const band = { key: 'band', color: '#00ffff', geometry: sphere };
  const cap = { ...band, key: 'cap', attachTo: 'band' };
  const origin = { position: [0, 0, 0], rotation: [0, 0, 0] };
  const channel = part => ({ part, keys: [{ time: 0, ...origin }] });
  const model = { name: 'Ring', role: 'surroundings', ...origin, parts: [band, cap],
    staticPoses: [{ name: 'Rest', parts: [band, cap].map(({ key }) => ({ key, ...origin })) }],
    actions: [{ id: 'both', name: 'Both', durationMs: 100, channels: [channel('band'), channel('cap')] },
      { id: 'cap-only', name: 'Cap', durationMs: 100, channels: [channel('cap')] }] };
  const { objectIds: [id, other] } = await studio.update({ projectId, expectedRevision: 0, requestId: 'create', addModels: [model, model] });
  const camera = { id: 'cam', name: 'Hero', lookAt: id, lookAtPart: 'cap', view: { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 3 } };
  const tracks = [id, other].flatMap(objectId => [
    { id: objectId, keys: [], clips: [{ id: 'clip', actionId: 'cap-only', durationMs: 100, startMs: 0, extractMovement: false }] },
    { id: objectId, ...channel('cap') }
  ]);
  await studio.update({ projectId, expectedRevision: 1, requestId: 'bind', cinematography: { cameras: [camera], shots: [], objects: tracks } });
  const selection = await studio.select(projectId, id, false, false, 'cap');
  assert.deepEqual(selection.selectedMaterial, { objectId: id, part: 'cap' });
  const replacement = { ...band, geometry: { kind: 'torus', ringRadius: .6, tubeRadius: .01 } };
  const edit = { projectId, expectedRevision: 2, requestId: 'repair', expectedSelectedMaterial: { objectId: id, part: 'cap' } };
  for (const change of [{ removeParts: ['band'] }, { removeParts: ['missing'] }, { removeParts: ['cap', 'cap'] },
    { removeParts: ['band', 'cap'] }, { removeParts: ['cap'], replaceParts: [cap] }]) {
    await assert.rejects(studio.update({ ...edit, changes: [{ objectId: id, ...change }] }));
    assert.equal((await studio.active()).revision, 2);
  }
  const repair = { ...edit, changes: [{ objectId: id, removeParts: ['cap'], replaceParts: [replacement] }] };
  const result = await studio.update(repair);
  assert.deepEqual(await studio.update(repair), result);
  assert.equal(displayed.objectEdit.transformsOnly, false);
  assert.equal(displayed.selectedMaterial, undefined);
  const saved = await loadProject(join(dir, projectId + '.json'));
  const [fixed, untouched] = saved.modeling.objects;
  assert.equal(fixed.objectId, id);
  assert.deepEqual(fixed.parts, [replacement]);
  assert.deepEqual(fixed.actions.map(a => a.channels.map(c => c.part)), [['band']]);
  assert.deepEqual(fixed.staticPoses[0].parts.map(p => p.key), ['band']);
  assert.deepEqual(untouched.parts, [band, cap]);
  assert.equal(saved.cinematography.cameras[0].lookAt, id);
  assert.equal(saved.cinematography.cameras[0].lookAtPart, undefined);
  assert.deepEqual(saved.cinematography.objects.filter(t => t.id === other), tracks.filter(t => t.id === other));
  assert.ok(saved.cinematography.objects.filter(t => t.id === id).every(t => !t.part && !t.clips?.length));
  await studio.restore(projectId, result.revision, 'undo');
  assert.deepEqual((await studio.active()).modeling.objects[0].parts, [band, cap]);
});

test('a selected modeled object keeps its identity and transform when reshaped and reopened', async t => {
  const dir = await mkdtemp(join(tmpdir(),'studio-model-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  let displayed;
  const workspace = () => new Workspace(dir, undefined, scene => { displayed = scene; });
  const studio = workspace();
  await studio.init();
  const {projectId} = await studio.create('Modeling','empty');
  const empty = await studio.open(projectId);
  assert.equal(empty.modeling, undefined);
  const trunk = {key:'spine',color:'#9a7660',geometry:{kind:'tube',
    path:[{at:[0,0,0],radius:0.2},{at:[1,4,0],radius:0.12}]}};
  const leaf = {key:'leaf',attachTo:'spine',color:'#557731',geometry:{kind:'blade',width:0.8,
    path:[[0,0,0],[1,1,0],[2,0,0]],leafletPairs:15}};
  const tree = {name:'Tree',position:[1,0,2],rotation:[0,0,0],parts:[trunk,leaf]};
  const add = {projectId,requestId:'build',expectedRevision:0,renderer:'playcanvas',addModels:[tree,tree],environment:{hour:17.5,waterLevel:-0.2}};
  await assert.rejects(studio.update({ ...add, renderer: 'three' }));
  const added = await studio.update(add);
  assert.deepEqual(displayed.objectEdit, { baseRevision: 0, indices: [0, 1], transformsOnly: false });
  assert.deepEqual(await studio.update(add),added);
  const [id,otherId] = added.objectIds;
  await studio.select(projectId,id);
  const moved = {position:[3,0,2],rotation:[0,22,0]};
  await studio.update({projectId,requestId:'gizmo',expectedRevision:1,expectedSelectedObjectId:id,changes:[{objectId:id,...moved}]});
  assert.deepEqual(displayed.objectEdit, { baseRevision: 1, indices: [0], transformsOnly: true });
  const beforeReshape = displayed.modeling.objects[0];
  const bent = structuredClone(trunk);
  bent.geometry.path[1].at = [1.8,3.2,0];
  bent.material = {roughness:0.54,metalness:0.08,wear:0.75};
  const reshape = {projectId,requestId:'reshape',expectedRevision:2,expectedSelectedObjectId:id,changes:[{objectId:id,replaceParts:[bent]}]};
  await studio.select(projectId,otherId);
  await assert.rejects(studio.update(reshape), /Selection changed/);
  await studio.select(projectId,id);
  await assert.rejects(studio.update({...reshape,changes:[{objectId:id,replaceParts:[{...bent,attachTo:'leaf'}]}]}),/earlier part/);
  for (const property of ['roughness','metalness','wear']) {
    const invalid = {...bent,material:{...bent.material,[property]:1.1}};
    await assert.rejects(studio.update({...reshape,changes:[{objectId:id,replaceParts:[invalid]}]}));
  }
  await studio.update(reshape);
  assert.deepEqual(displayed.objectEdit, { baseRevision: 2, indices: [0], transformsOnly: false });
  assert.deepEqual(beforeReshape.parts[0], trunk);
  assert.equal((await studio.active()).objectEdit, undefined);
  // A project from the dual-renderer version keeps all geometry, revisions and receipts.
  const filename = join(dir, projectId + '.json');
  const legacy = await loadProject(filename);
  legacy.modeling.renderer = 'three';
  await writeFile(filename, JSON.stringify(legacy));
  const fresh = workspace();
  await fresh.init();
  const restored = await fresh.open(projectId);
  assert.deepEqual(restored.modeling.objects,[
    {...tree,...moved,objectId:id,parts:[bent,leaf]}, {...tree,objectId:otherId}
  ]);
  assert.equal(restored.modeling.renderer,'playcanvas');
  assert.equal(restored.modeling.hour,17.5);
  assert.equal(restored.modeling.waterLevel,-0.2);
  assert.equal(restored.revision,3);
  assert.deepEqual(await fresh.update(add), added);
  await fresh.update({projectId,requestId:'edit-after-migration',expectedRevision:3,environment:{hour:12}});
  assert.equal(JSON.parse(await readFile(filename, 'utf8')).scenes.main.environment.renderer, 'playcanvas');
});

test('static geometry batches keep transformed vertices, normals, colors and triangle boundaries', () => {
  const { StaticModelGeometry } = require('../dist/node/shared/static-model-geometry');
  const { partSurface } = require('../dist/node/shared/model-geometry');
  const batch = new StaticModelGeometry();
  batch.append({ key: 'tile', color: '#102030', offset: [2, 3, 4], rotation: [0, 90, 0],
    geometry: { kind: 'primitive', form: 'box', size: [2, 4, 6] } });
  const firstCount = batch.positions.length / 3;
  const firstIndices = batch.indices.length;
  const close = (a, b) => Math.abs(a - b) < 1e-6;
  for (let i = 0; i < firstCount; i++) {
    const [x, y, z] = batch.positions.slice(3*i, 3*i+3);
    assert.ok(close(Math.abs(x-2), 3) && close(Math.abs(y-3), 2) && close(Math.abs(z-4), 1));
    const [nx, ny, nz] = batch.normals.slice(3*i, 3*i+3);
    assert.ok(close(Math.hypot(nx, ny, nz), 1) && (x-2)*nx + (y-3)*ny + (z-4)*nz > 0);
    assert.deepEqual(batch.colors.slice(4*i, 4*i+4), [16, 32, 48, 255]);
  }
  const geometry = { kind: 'blade', path: [[0,0,0],[.3,.6,0],[.6,.45,0]], width: .18 };
  const leaf = partSurface(geometry, '#87a466', false);
  batch.append({ key: 'leaf', color: '#87a466', geometry });
  assert.deepEqual(batch.positions.slice(firstCount*3), leaf.positions);
  assert.deepEqual(batch.colors.slice(firstCount*4), leaf.colors);
  assert.deepEqual(batch.indices.slice(firstIndices), leaf.indices.map(i => firstCount+i));

  const textured = new StaticModelGeometry();
  textured.append({ key: 'leaf', color: '#87a466', material: { roughness: .5, metalness: .2, wear: .4 }, geometry });
  const worn = partSurface(geometry, '#87a466', true);
  assert.deepEqual(textured.uvs, worn.uvs);
  assert.equal(textured.indices.length, worn.positions.length / 3);
});

test('authored scenery stays editable across reload, role changes and undo', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-surroundings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = () => new Workspace(dir, undefined, () => {});
  const studio = workspace();
  await studio.init();
  const { projectId } = await studio.create('Observatory', 'empty');
  await studio.open(projectId);
  const shape = { key: 'shape', color: '#7a6452', geometry: { kind: 'primitive', form: 'box', size: [4, 2, 1] } };
  const model = { name: 'Telescope', position: [0, 1, 0], rotation: [0, 0, 0], parts: [shape] };
  const environment = { hour: 18, cloudCoverage: 0.6, ground: { level: -2, color: '#705844' }, hazeDensity: 0.001 };
  const added = await studio.update({ projectId, requestId: 'build', expectedRevision: 0, environment,
    addModels: [model, { ...model, role: 'surroundings', name: 'Escarpment', position: [0, -2, -340] }] });
  const fresh = workspace();
  await fresh.init();
  const scene = (await fresh.open(projectId)).modeling;
  assert.deepEqual(scene.ground, environment.ground);
  assert.equal(scene.hazeDensity, environment.hazeDensity);
  const { framingModels } = require('../dist/node/shared/surroundings');
  assert.deepEqual(framingModels(scene.objects).map(m => m.name), ['Telescope']);
  const scenery = scene.objects[1];
  assert.deepEqual(framingModels([scenery]), [scenery], 'A landscape remains frameable on its own');
  assert.equal(scenery.objectId, added.objectIds[1]);
  await studio.update({ projectId, requestId: 'feature-cliff', expectedRevision: 1,
    changes: [{ objectId: scenery.objectId, role: 'subject', position: [1, -2, -320] }],
    environment: { ground: null, waterLevel: null } });
  assert.equal(framingModels((await studio.active()).modeling.objects).length, 2);
  await studio.restore(projectId, 2, 'undo');
  assert.deepEqual((await studio.active()).modeling, scene);

  const filename = join(dir, projectId + '.json');
  const stored = await loadProject(filename);
  delete stored.modeling.ground;
  Object.assign(stored.modeling, { surroundings: 'city', groundLevel: -2 });
  await writeFile(filename, JSON.stringify(stored));
  const legacy = workspace();
  await legacy.init();
  const restored = (await legacy.open(projectId)).modeling;
  assert.deepEqual(restored.objects, scene.objects);
  assert.equal(restored.ground.level, -2);
  assert.equal(restored.surroundings, undefined);
});

test('canopy batches remain parts of the selected tree across edits and reload', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-trees-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let displayed;
  const studio = new Workspace(dir, undefined, scene => { displayed = scene; });
  await studio.init();
  const { projectId } = await studio.create('Grove', 'empty');
  await studio.open(projectId);
  const trunk = { key: 'trunk', color: '#614632', geometry: { kind: 'primitive', form: 'cylinder', size: [1, 4, 1] } };
  const tree = { name: '乔木', position: [0, 0, 0], rotation: [0, 0, 0], parts: [trunk] };
  const { objectIds: [id, neighbor] } = await studio.update({ projectId, expectedRevision: 0,
    requestId: 'trees', addModels: [tree, { ...tree, position: [5, 0, 0] }] });
  await studio.select(projectId, id);
  const leaves = Array.from({ length: 128 }, (_, i) => ({ key: 'leaf-' + i, attachTo: 'trunk', color: '#46702a',
    geometry: { kind: 'blade', width: 0.1, path: [[0, 0, 0], [i / 128, 1, 0]] } }));
  const append = { projectId, expectedRevision: 1, requestId: 'canopy', changes: [{ objectId: id, appendParts: leaves }] };
  const receipt = await studio.update(append);
  assert.deepEqual(await studio.update(append), receipt);
  assert.deepEqual(receipt.objectIds, [id]);
  assert.deepEqual(displayed.objectEdit, { baseRevision: 1, indices: [0], transformsOnly: false });
  assert.equal(displayed.selectedObjectId, id);
  for (const part of [leaves[0], { ...leaves[0], key: 'new', attachTo: 'missing' }]) {
    await assert.rejects(studio.update({ projectId, expectedRevision: 2, requestId: 'invalid',
      changes: [{ objectId: id, position: [8, 0, 0], appendParts: [part] }] }));
  }
  assert.deepEqual((await studio.active()).modeling.objects[0].position, tree.position);
  await studio.restore(projectId, 2, 'undo');
  assert.deepEqual(displayed.modeling.objects[0].parts, [trunk]);
  await studio.restore(projectId, 3, 'redo');
  const placement = { position: [1, 0, 2], rotation: [0, 15, 0] };
  await studio.update({ projectId, expectedRevision: 4, expectedSelectedObjectId: id, requestId: 'move-tree',
    changes: [{ objectId: id, ...placement }] });
  await studio.close();
  const reopened = await studio.open(projectId);
  assert.deepEqual(reopened.modeling.objects, [
    { ...tree, objectId: id, ...placement, parts: [trunk, ...leaves] },
    { ...tree, objectId: neighbor, position: [5, 0, 0] }
  ]);
});

test('particle edits persist on their owner and refresh the viewport geometry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-particles-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let displayed;
  const studio = new Workspace(dir, undefined, scene => { displayed = scene; });
  await studio.init();
  const { projectId } = await studio.create('Particles', 'empty');
  await studio.open(projectId);
  const model = { name: 'Outlet', position: [1, 0, 3], rotation: [0, 90, 0], parts: [] };
  const smokeEmitter = { offset: [0, 2, -1], wind: [-3, .5, 1] };
  const particleField = { kind: 'snow', offset: [2, 1, 0], size: [12, 4, 9] };
  const add = { projectId, expectedRevision: 0, requestId: 'add' };
  await assert.rejects(studio.update({ ...add, addModels: [model] }), /geometry or a particle effect/);
  const added = await studio.update({ ...add, addModels: [{ ...model, smokeEmitter }] });
  const [objectId] = added.objectIds;
  const readModel = async () => (await loadProject(added.savedPath)).modeling.objects[0];
  assert.deepEqual((await readModel()).smokeEmitter, smokeEmitter);
  const edit = (fields, revision = 1) => studio.update({ projectId, expectedRevision: revision,
    requestId: 'edit-' + revision, changes: [{ objectId, ...fields }] });
  await assert.rejects(edit({ particleField }), /one particle effect/);
  await assert.rejects(edit({ smokeEmitter: null }), /geometry or a particle effect/);
  await edit({ smokeEmitter: null, particleField });
  assert.deepEqual(displayed.objectEdit, { baseRevision: 1, indices: [0], transformsOnly: false });
  assert.deepEqual(await readModel(), { ...model, objectId, particleField });
  const base = { key: 'base', color: '#886655', geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] } };
  await edit({ particleField: null, appendParts: [base] }, 2);
  assert.deepEqual(await readModel(), { ...model, objectId, parts: [base] });
});

test('studio softboxes keep their world-space rig when reopened and can be removed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-softbox-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const openWorkspace = () => new Workspace(directory, undefined, () => {});
  const studio = openWorkspace();
  await studio.init();
  const { projectId } = await studio.create('Product lighting', 'empty');
  await studio.open(projectId);
  const key = { name: 'Strip', position: [-1, 2, 1], target: [0, 1, 0],
    size: [.3, 1.5], color: '#fff6e4', intensity: 2, range: 4, roll: 12 };
  const edit = { projectId, expectedRevision: 0, requestId: 'light', environment: { lighting: 'studio', softboxes: [key] } };
  await assert.rejects(studio.update({ ...edit, environment: { ...edit.environment, softboxes: [{ ...key, target: key.position }] } }));
  await studio.update(edit);
  const fresh = openWorkspace();
  await fresh.init();
  const [{ objectId, ...light }] = (await fresh.open(projectId)).modeling.softboxes;
  assert.ok(objectId);
  assert.deepEqual(light, key);
  await fresh.select(projectId, objectId);
  assert.equal((await fresh.active()).selectedObjectId, objectId);
  await fresh.update({ projectId, expectedRevision: 1, requestId: 'clear', environment: { softboxes: [] } });
  assert.deepEqual((await fresh.active()).modeling.softboxes, []);
  assert.equal((await fresh.active()).selectedObjectId, undefined);
});

test('softbox motion survives reopening and samples the same absolute timeline in either seek direction', async t => {
  const { softboxPosition, softboxTimeRange } = require('../dist/node/shared/softbox-motion');
  const { outputTimeRange } = require('../dist/node/shared/video-export');
  const directory = await mkdtemp(join(tmpdir(), 'studio-softbox-keys-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Moving light', 'empty');
  await studio.open(projectId);
  const light = { name: 'Strip', position: [2,1,0], target: [0,0,0], size: [1,2],
    color: '#ddffff', intensity: 1, range: 4 };
  const keys = [{ time: 100, position: [2,1,0] }, { time: 500, position: [4,3,0] }];
  const edit = positionKeys => studio.update({ projectId, requestId: 'motion', expectedRevision: 0,
    environment: { lighting: 'studio', softboxes: [light, { ...light, positionKeys }] } });
  for (const invalid of [[keys[1], keys[0]], [keys[0], keys[0]], [{ ...keys[0], time: -1 }]])
    await assert.rejects(edit(invalid));
  await edit(keys);
  const [fixed, animated] = (await studio.open(projectId)).modeling.softboxes;
  assert.notEqual(fixed.objectId, animated.objectId, 'Two lights with the same name must select independently.');
  assert.deepEqual(animated.positionKeys, keys);
  assert.deepEqual(softboxPosition(animated, 700), keys[1].position);
  assert.deepEqual(softboxPosition(animated, 300), [3,2,0]);
  assert.deepEqual(softboxPosition(animated, 0), keys[0].position);
  assert.deepEqual(softboxPosition(fixed, 300), light.position);
  const range = softboxTimeRange([fixed, animated]);
  assert.deepEqual(outputTimeRange({ cameras: [{}], shots: [] }, [], range), { startMs: 100, endMs: 500 });
  await studio.previewTimeline(projectId, 1, { timeMs: 500, layout: 'editor', playing: true });
  await studio.select(projectId, animated.objectId);
  async function replaceRig(requestId, softboxes) {
    return studio.update({ projectId, requestId, expectedRevision: 1, environment: { softboxes } });
  }
  await assert.rejects(replaceRig('duplicate-light', [fixed, fixed]));
  await replaceRig('reorder-lights', [{ ...animated, name: 'Moving strip' }, fixed]);
  assert.equal((await studio.active()).selectedObjectId, animated.objectId);
  const reopened = await studio.open(projectId);
  assert.deepEqual(reopened.modeling.softboxes.map(box => box.objectId), [animated.objectId, fixed.objectId]);
  assert.deepEqual(reopened.modeling.softboxes[0].positionKeys, keys);
});

test('dragging a softbox path handle previews and saves the picked key at its original time', async t => {
  const ts = require('typescript');
  const Module = require('node:module');
  const filename = join(__dirname, '../dist/node/renderer/camera/guides/softbox-guide.js');
  const harness = new Module(filename, module);
  harness.filename = filename;
  const source = await readFile(join(__dirname, '../src/renderer/camera/guides/softbox-guide.ts'), 'utf8');
  harness._compile(ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), filename);
  const { softboxGuide } = harness.exports;
  const { softboxPosition } = require('../dist/node/shared/softbox-motion');

  const dir = await mkdtemp(join(tmpdir(), 'studio-light-drag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Sweep', 'empty');
  await workspace.open(projectId);
  const light = { name: 'Strip', position: [0, 2, 2], target: [0, 0, 0], size: [1, 2],
    color: '#fff0ee', range: 5, intensity: 1 };
  const keys = [{ time: 100, position: [-2, 2, 1] }, { time: 500, position: [0, 2, 1] },
    { time: 900, position: [2, 2, 1] }];
  await workspace.update({ projectId, expectedRevision: 0, requestId: 'rig', environment: {
    lighting: 'studio', softboxes: [light, { ...light, positionKeys: keys }] } });
  const [fixed, sweep] = (await workspace.active()).modeling.softboxes;
  await workspace.select(projectId, sweep.objectId);
  let playhead = 250;
  const edits = [];
  const options = { base: sweep, context: {}, time: playhead, locked: false,
    select(time) { playhead = time; }, change(box, preview) { edits.push({ box, preview }); }, cancel() {} };
  const guide = softboxGuide(sweep, options);
  assert.deepEqual(guide.paths, [keys.map(k => k.position)]);
  const handle = guide.points[1];
  handle.select();
  assert.equal(playhead, 500);
  handle.change([1, 3, 1], true);
  const preview = edits[0].box;
  assert.deepEqual(softboxGuide(preview, { ...options, time: playhead }).paths[0][1], [1, 3, 1]);
  assert.deepEqual(softboxPosition(preview, playhead), [1, 3, 1]);
  assert.deepEqual(sweep.positionKeys, keys);
  handle.change([1, 4, 3], false);
  assert.deepEqual(edits.map(edit => edit.preview), [true, false]);
  await workspace.update({ projectId, expectedRevision: 1, expectedSelectedObjectId: sweep.objectId,
    requestId: 'drag', environment: { softboxes: [fixed, edits[1].box] } });
  const reopened = await workspace.open(projectId);
  assert.deepEqual(reopened.modeling.softboxes, [fixed, { ...sweep,
    positionKeys: [keys[0], { time: 500, position: [1, 4, 3] }, keys[2]] }]);
  assert.deepEqual(softboxPosition(reopened.modeling.softboxes[1], 300), [-0.5, 3, 2]);
  assert.equal(softboxGuide(sweep, { ...options, locked: true }).interactive, false);
});

test('a softbox path composes with independent follow and aim targets through edits and reopening', async t => {
  const { appendSoftboxPath, changeSoftboxFollow, softboxAuthoredPosition, softboxPosition, softboxTarget, softboxTimeRange } =
    require('../dist/node/shared/softbox-motion');
  const { sceneTargets } = require('../dist/node/shared/camera-targets');
  const dir = await mkdtemp(join(tmpdir(), 'studio-light-bindings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const studio = new Workspace(dir, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Tracking light', 'empty');
  await studio.open(projectId);
  const model = { name: 'Stand', position: [0,0,0], rotation: [0,0,0],
    parts: [{ key: 'base', color: '#888888', geometry: { kind: 'primitive', form: 'box', size: [1,1,1] } }] };
  const { objectIds: [followId, aimId] } = await studio.update({ projectId, requestId: 'models', expectedRevision: 0,
    addModels: [model, { ...model, position: [0,1,0] }] });
  const light = { name: 'Strip', position: [0,2,2], target: [0,0,0], size: [1,2], color: '#eeeedd',
    intensity: 2, range: 9, exposure: 1, roll: 15 };
  const track = (id, from, to) => ({ id, keys: [{ time: 100, position: from, rotation: [0,0,0] },
    { time: 3100, position: to, rotation: [0,0,0] }] });
  const tracks = [track(followId, [1,0,0], [7,0,0]), track(aimId, [0,1,0], [0,1,6])];
  await studio.update({ projectId, requestId: 'tracks', expectedRevision: 1, cinematography: {
    cameras: [{ id: 'c', name: 'Camera', view: { target: [0,0,0], yaw: 0, pitch: 0, distance: 5 } }],
    shots: [], objects: tracks } });
  const targets = sceneTargets(await studio.active());
  const bound = { ...changeSoftboxFollow(light, followId, 100, targets), lookAt: aimId };
  assert.deepEqual(softboxTimeRange([bound], tracks), { startMs: 100, endMs: 3100 });
  for (const path of ['straight', 's-curve', 'semicircle']) {
    const sweep = appendSoftboxPath(bound, path, 100, targets);
    assert.deepEqual(softboxPosition(sweep, 100, targets), light.position);
    assert.equal(sweep.positionKeys.at(-1).time, 3100);
    const appended = appendSoftboxPath(sweep, path, 100, targets);
    assert.deepEqual(appended.positionKeys.slice(0, sweep.positionKeys.length), sweep.positionKeys);
    assert.ok(appended.positionKeys.every((k, i, all) => !i || k.time > all[i-1].time));
  }
  const sweep = appendSoftboxPath(bound, 'straight', 100, targets);
  const edit = box => studio.update({ projectId, requestId: 'bindings', expectedRevision: 2,
    environment: { lighting: 'studio', softboxes: [box] } });
  await assert.rejects(edit({ ...sweep, lookAt: 'missing' }), /target/);
  await edit(sweep);
  const saved = (await studio.open(projectId)).modeling.softboxes[0];
  const world = softboxPosition(saved, 1600, targets);
  assert.deepEqual(world, [1,2,2]);
  assert.deepEqual(softboxAuthoredPosition(saved, 1600, world, targets), [-2,2,2]);
  assert.deepEqual(softboxTarget(saved, 1600, targets), [0,1,3]);
  assert.deepEqual(softboxPosition(changeSoftboxFollow(saved, '', 1600, targets), 1600, targets), world);
  assert.deepEqual(softboxPosition(changeSoftboxFollow(saved, aimId, 1600, targets), 1600, targets), world);
  assert.equal(saved.exposure, 1);
});
