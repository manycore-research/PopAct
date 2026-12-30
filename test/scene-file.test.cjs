const { characterAnimation } = require('./fixtures/character-animation.cjs');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { loadProject } = require('../dist/node/runtime/project');
const { encodeScene } = require('../dist/node/runtime/scene-file');
const { saveProject } = require('../dist/node/runtime/project-library');
const { objectFrames } = require('../dist/node/shared/object-animation');
const { shotAt, shotRanges } = require('../dist/node/shared/cinematography');
const { evaluateRange, sceneTargets } = require('../dist/node/shared/camera-sequence');

async function filename(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-blocks-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'project.json');
}

function sample(project, time) {
  const { shots, cameras, objects } = project.cinematography;
  const ranges = shotRanges(shots);
  const selected = shotAt(ranges, time, cameras);
  const camera = cameras.find(c => c.id === selected.shot.cameraId);
  return {
    shot: selected.shot.id,
    camera: evaluateRange(selected, ranges, camera.view, time, sceneTargets(project), camera.aspect),
    pose: objectFrames(objects, time, project.modeling.objects)
  };
}

test('v2 custom areas extension round trips independently of the editable areas', async t => {
  const path = await filename(t);
  const file = encodeScene(characterAnimation());
  const custom = { layout: ['north', 42], metadata: null };
  file.extensions = { ...file.extensions, areas: custom, fileExtensions: 'previous extension', other: false };
  await writeFile(path, JSON.stringify(file));
  const legacy = await loadProject(path);
  assert.equal(legacy.areas, undefined);
  await saveProject(path, legacy);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).extensions.areas, custom);
  const areas = [{ id: 'room', name: 'Room' }];
  const edited = { ...await loadProject(path), areas };
  edited.modeling.objects[0].areaId = 'room';
  await saveProject(path, edited);
  const encoded = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(encoded.extensions.areas, custom);
  assert.equal(encoded.extensions.fileExtensions, 'previous extension');
  assert.equal(encoded.extensions.other, false);
  assert.deepEqual(encoded.scenes[encoded.activeScene].areas, areas);
  const reopened = await loadProject(path);
  assert.deepEqual(reopened.areas, areas);
  assert.equal(reopened.modeling.objects[0].areaId, 'room');

  const v1 = { ...characterAnimation(), fileExtensions: 'older application data' };
  await writeFile(path, JSON.stringify(v1));
  await saveProject(path, await loadProject(path));
  assert.equal(JSON.parse(await readFile(path, 'utf8')).extensions.fileExtensions, v1.fileExtensions);
});

test('v2 binds camera, trajectory and joint actions across cuts, gaps and retimed motion', async t => {
  const path = await filename(t);
  const scene = characterAnimation();
  const sequence = scene.cinematography;
  const main = sequence.cameras[0];
  const subject = scene.modeling.objects[0];
  // A camera can share a local ID with a model, and part keys can contain the file separator.
  main.id = subject.objectId;
  const arm = subject.parts.find(p => p.key === 'rightForearm');
  const originalKey = arm.key;
  arm.key = 'right/forearm~1';
  for (const p of subject.parts) if (p.attachTo === originalKey) p.attachTo = arm.key;
  for (const action of subject.actions)
    for (const channel of action.channels) if (channel.part === originalKey) channel.part = arm.key;
  const binding = { lookAt: subject.objectId, lookAtPart: arm.key, follow: { id: subject.objectId, origin: [1, 2, 3] } };
  main.pending = [{ time: 5000, framing: { ...main.view, up: [0.2, 1, 0] } }];
  const opening = sequence.shots[0];
  Object.assign(opening, binding, { cameraId: main.id, durationMs: 1800, parameterKeys: [{ at: .5, y: 2.5, rz: 30 }] });
  sequence.cameras.push({ ...main, pending: [], id: 'second' });
  sequence.shots.push({ id: 'cross', cameraId: 'second', motion: 'hold', keys: [], startMs: 1700, durationMs: 600 });
  sequence.shots.push({ ...opening, id: 'final', startMs: 2500, durationMs: 1500 });
  sequence.objects[0].clips[2].durationMs = 1300;
  await saveProject(path, scene);
  const file = JSON.parse(await readFile(path));
  const handId = 'part/performer/right~1forearm~01';
  assert.equal(file.objects[handId].anchor, 'tip');
  assert.equal(file.objects[handId].parent, 'part/performer/rightArm');
  assert.equal(file.scenes.main.timeline.shots[0].lookAtPart, handId);
  assert.deepEqual(file.scenes.main.timeline.shots[0].follow.origin, [1, -3, 2]);
  assert.equal(file.scenes.main.timeline.tracks[0].clips[2].actionId, 'action/performer/wave');
  assert.equal(file.objects['camera/performer'].type, 'CAMERA');
  assert.equal(file.objects['object/performer'].type, 'EMPTY');
  const reopened = await loadProject(path);
  assert.deepEqual(reopened, { ...scene, projectAspect: '16:9' });
  for (const ms of [0, 300, 1699, 1700, 1799, 1800, 2299, 2300, 2400, 2500, 3150, 4000])
    assert.deepEqual(sample(reopened, ms), sample(scene, ms), 'Pose and camera at ' + ms + 'ms');
});

test('v2 refuses broken surface, collection and attachment references', async t => {
  const path = await filename(t);
  const source = characterAnimation();
  for (const corrupt of [
    f => { f.objects['part/performer/hips'].material = 'missing'; },
    f => { f.collections.root.objects.pop(); },
    f => { f.meshes.unused = { kind: 'primitive', form: 'sphere' }; },
    f => { f.objects['part/performer/chest'].parent = 'part/performer/head'; },
    f => { f.objects['part/performer/head'].anchor = 'origin'; },
    f => { f.objects['part/performer/head'].location = [0, 1]; },
    f => { f.objects['camera/camera'].data = 'constructor'; }
  ]) {
    const file = encodeScene(source);
    corrupt(file);
    await writeFile(path, JSON.stringify(file));
    await assert.rejects(loadProject(path));
  }
});


test('editing a saved camera object transform changes its shooting view', async t => {
  const path = await filename(t);
  const file = encodeScene(characterAnimation());
  const camera = file.objects['camera/camera'];
  camera.location = [3, 4, 5];
  camera.rotationQuaternion = [1, 0, 0, 0];
  await writeFile(path, JSON.stringify(file));
  const { view } = (await loadProject(path)).cinematography.cameras[0];
  const { eye } = require('../dist/node/shared/camera-geometry');
  const actual = eye(view);
  [3, 5, -4].forEach((v, i) => assert.ok(Math.abs(v - actual[i]) < 1e-10));
  assert.equal(view.pitch, 90, "A camera saved with identity rotation looks along the scene file's negative Z axis");
});

test('a weather field round-trips its local center and extent through Z-up storage', async t => {
  const path = await filename(t);
  const project = characterAnimation();
  const field = { kind: 'ground-fog', offset: [-7,2,3], size: [20,4,12] };
  project.modeling.objects[0].particleField = field;
  const file = encodeScene(project);
  const owner = Object.values(file.objects).find(block => block.particleField);
  assert.deepEqual(owner.particleField, { kind: 'ground-fog', offset: [-7,-3,2], size: [20,12,4] });
  await writeFile(path, JSON.stringify(file));
  assert.deepEqual((await loadProject(path)).modeling.objects[0].particleField, field);
});

test('manual gaze offsets survive saving and reopening camera keys', async t => {
  const path = await filename(t);
  const project = characterAnimation();
  const { cameras, shots } = project.cinematography;
  const gaze = { mode: 'world', point: [1, 1.5, -2] };
  cameras[0].gaze = gaze;
  const offset = [8.5, -4];
  cameras[0].pending = [{ time: 10000, framing: { ...cameras[0].view, gazeOffset: offset } }];
  const shot = shots[0];
  const view = { ...cameras[0].view, gazeOffset: offset };
  Object.assign(shot, { gaze, motion: 'keyframes', keys: [{ at: 0, view }, { at: 1, view: cameras[0].view }] });
  await saveProject(path, project);
  const reopened = await loadProject(path);
  assert.deepEqual(reopened.cinematography.cameras[0].pending[0].framing.gazeOffset, offset);
  assert.deepEqual(reopened.cinematography.shots[0].keys[0].view.gazeOffset, offset);
  assert.deepEqual(sample(reopened, 750), sample(project, 750));
});

test('an underwater environment and spotlight scattering survive save and reopen', async t => {
  const { updateScene } = require('../dist/node/runtime/edit');
  const path = await filename(t);
  const project = characterAnimation();
  const underwater = { color: '#1979ac', attenuationDistance: 18 };
  const softboxes = [{
    objectId: 'water-shaft', name: 'Water shaft', type: 'spot', position: [2, 8, -3],
    target: [0, 0, 1], size: [1, 1], range: 24, color: '#d6f4ff', intensity: 20,
    spotAngle: 22, spotBlend: 0.35, volumetricScattering: 2
  }];
  const edit = { projectId: project.projectId, expectedRevision: project.revision, requestId: 'underwater' };
  Object.assign(project.modeling, updateScene.parse({ ...edit, environment: { underwater, softboxes } }).environment);
  await saveProject(path, project);
  const reopened = await loadProject(path);
  assert.deepEqual(reopened.modeling.underwater, underwater);
  assert.deepEqual(reopened.modeling.softboxes, softboxes);
  assert.equal(updateScene.parse({ ...edit, environment: { underwater: null } }).environment.underwater, null);
  assert.equal(updateScene.safeParse({
    ...edit, environment: { underwater: { ...underwater, attenuationDistance: 0 } }
  }).success, false);
});

test('disabled depth of field preserves camera and shot settings across both file formats', async t => {
  const { shootingView } = require('../dist/node/shared/camera-focus');
  const { cinematography } = require('../dist/node/runtime/edit');
  const path = await filename(t);
  const original = characterAnimation();
  const lens = { enabled: false, aperture: 2, focusDistance: 8, focusPoint: [0, 3, 1] };
  const pull = { from: [0, 3, 5], to: [0, 3, 1], start: .25, end: .75 };
  original.cinematography.cameras[0].depthOfField = lens;
  Object.assign(original.cinematography.shots[0], { openingAperture: 8, focusPull: pull });
  for (const file of [original, encodeScene(original)]) {
    await writeFile(path, JSON.stringify(file));
    const { cameras, shots } = (await loadProject(path)).cinematography;
    const savedLens = cameras[0].depthOfField;
    const range = shotRanges(shots)[0];
    assert.deepEqual(savedLens, lens);
    assert.deepEqual(range.shot.focusPull, pull);
    const pose = { target: [0, 3, 0], yaw: 0, pitch: 0, distance: 9 };
    for (const [fraction, aperture, focusDistance] of [[0, 8, 4], [.5, 4, 6], [1, 2, 8]]) {
      const time = range.start + fraction * range.shot.durationMs;
      assert.equal(shootingView(pose, savedLens, range, time), pose);
      assert.deepEqual(shootingView(pose, { ...savedLens, enabled: true }, range, time).depthOfField,
        { aperture, focusDistance });
    }
    assert.equal(shootingView(pose, { ...savedLens, enabled: true }).depthOfField.focusDistance, 8);
  }
  original.cinematography.shots[0].focusPull.end = pull.start;
  assert.equal(cinematography.safeParse(original.cinematography).success, false);
});

test('equivalent external transforms preserve authored camera turns, poles and absent up across ten reloads', () => {
  const { decodeScene } = require('../dist/node/runtime/scene-file');
  for (const pitch of [9, 90, -90]) {
    const project = characterAnimation();
    const view = { target: [0, 0, 0], distance: 22.2, yaw: 693, pitch, fov: 28 };
    project.cinematography.cameras[0].view = view;
    let saved = encodeScene(project);
    for (let round = 0; round < 10; round++) {
      const camera = Object.values(saved.objects).find(o => o.type === 'CAMERA');
      camera.rotationQuaternion = camera.rotationQuaternion.map((v, i) => -v + (i === 0 ? 1e-16 : 0));
      camera.location[1] += Number.EPSILON;
      const restored = decodeScene(JSON.parse(JSON.stringify(saved)));
      assert.deepEqual(restored.cinematography.cameras[0].view, view, 'preserve orbit on reload ' + round);
      saved = encodeScene(restored);
    }
  }
});
