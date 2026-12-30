const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const sharp = require('sharp');
const { characterTrajectory, trajectoryLine, reanchorTrajectory } = require('../dist/node/shared/character-trajectory');
const { studioCharacter } = require('../dist/node/shared/studio-character');
const { objectFrames, objectPose, placeActionClip, setActionClips, setObjectKey } = require('../dist/node/shared/object-animation');
const { outputTimeRange } = require('../dist/node/shared/video-export');
const { sceneTargets } = require('../dist/node/shared/camera-targets');
const { cinematography } = require('../dist/node/runtime/edit');
const { newModel } = require('../dist/node/shared/modeling');
const { Workspace } = require('../dist/node/runtime/workspace');
const { TimelineVideoExporter } = require('../dist/node/desktop/timeline-video');

const character = studioCharacter('Performer', [0, 0, 0], { idle: 'Idle', walk: 'Walk', wave: 'Wave' });
const model = { ...character, objectId: 'performer' };
const view = { target: [0, 1, 0], distance: 4, yaw: 12, pitch: 8 };
const camera = { id: 'camera', name: 'Camera', view, aspect: 1 };
const walk = { id: 'first', actionId: 'walk', playbackRate: 2, startMs: 100, durationMs: 600 };
const wave = { id: 'second', actionId: 'wave', startMs: 800, durationMs: 1800 };
const track = { id: model.objectId, keys: [], clips: [walk, wave] };
const at = (time, tracks = [track]) => objectFrames(tracks, time, [model]);
const angle = (frames, part, axis) => frames.find(f => f.part === part)?.rotation[axis];

test('trajectory waypoints, editor lines, facing and skeletal action share the playback clock', () => {
  const start = 100, duration = 600, origin = { position: [3, 1, 5], rotation: [0, 15, 0] };
  const root = characterTrajectory(model.objectId, origin, 's-curve', start, duration, track);
  assert.deepEqual(root.keys[0].position, origin.position);
  assert.equal(root.clips, track.clips);
  const points = trajectoryLine(root);
  for (const [i, position] of points.entries()) {
    const frame = at(start + i * duration / (points.length - 1), [root]);
    assert.deepEqual(frame[0].position, position);
  }
  assert.equal(angle(at(400, [root]), 'leftThigh', 0), 25);
  const straight = { ...characterTrajectory(model.objectId, origin, 'straight', 0, duration), facePath: true };
  for (const ms of [0, 100, duration, duration + 100]) assert.ok(Math.abs(at(ms, [straight])[0].rotation[1] - 15) < 1e-8);
  const relocated = reanchorTrajectory(root, origin, { ...origin, position: [5, 1, 4] });
  assert.deepEqual(relocated.keys[2].position, root.keys[2].position.map((v,i) => v + [2,0,-1][i]));
  assert.equal(relocated.clips, root.clips);
  const hold = { ...root, keys: root.keys.map(k => ({ ...k, position: origin.position })) };
  assert.deepEqual(at(400, [hold])[0].position, origin.position);
  assert.equal(angle(at(400, [hold]), 'leftThigh', 0), 25);
});

test('trajectory sampling uses the outgoing segment at an exact waypoint in either seek direction', () => {
  const keys = [
    { time: 100, position: [0, 0, 0], rotation: [0, 20, 0] },
    { time: 200, position: [1, 0, 0], rotation: [0, 30, 0] },
    { time: 300, position: [1, 0, 1], rotation: [0, 40, 0] }
  ];
  const path = { keys, facePath: true, pathMode: 'linear' };
  for (const [time, yaw] of [[301, 0], [200, 0], [99, 90], [200.1, 0], [199.9, 90], [300, 0]]) {
    assert.equal(objectPose(path, time).rotation[1], yaw, 'Wrong trajectory segment at ' + time);
  }
  assert.deepEqual(objectPose(path, 200).position, keys[1].position);
  assert.deepEqual(objectPose({ keys }, 99), keys[0]);
  assert.deepEqual(objectPose({ keys }, 301), keys[2]);
  assert.deepEqual(objectPose({ keys: [keys[0]], facePath: true }, 301), keys[0]);
});

test('character clips use the playhead for retiming, gaps, adjacent cuts and reverse seeking', () => {
  assert.equal(angle(at(400), 'leftThigh', 0), 25);
  assert.equal(angle(at(0), 'leftThigh', 0), -25);
  assert.deepEqual(at(799), at(700));
  assert.equal(angle(at(1250), 'rightArm', 2), -108);
  assert.equal(angle(at(800), 'leftThigh', 0), undefined);
  assert.equal(angle(at(400), 'leftThigh', 0), 25);
  assert.deepEqual(at(3000), at(2600));
  const touching = { ...track, clips: [walk, { ...wave, startMs: 700 }] };
  assert.equal(angle(at(700, [touching]), 'rightArm', 2), 0);
  assert.deepEqual(at(250, [{ ...track, hidden: true }]), []);
});

test('muting a character silences part overrides and restores their individual visibility on resume', () => {
  const keys = [{ time: 4000, position: [1, 2, 3], rotation: [1, 2, 3] }];
  const part = { id: track.id, part: 'leftThigh', keys };
  const hiddenPart = { ...part, part: 'unused-part', hidden: true };
  const objects = [track, part, hiddenPart];
  const muted = [{ ...track, hidden: true }, part, hiddenPart];
  assert.deepEqual(at(300, muted), []);
  assert.deepEqual(outputTimeRange({ cameras: [camera], objects: muted, shots: [] }, []), { startMs: 0, endMs: 0 });
  assert.deepEqual(at(300, objects).find(frame => frame.part === part.part).rotation, keys[0].rotation);
  assert.equal(at(300, objects).some(frame => frame.part === hiddenPart.part), false);
  assert.equal(outputTimeRange({ cameras: [camera], objects, shots: [] }, []).endMs, 4000);
});

test('clip edits preserve root motion and part overrides, including deletion of the last key or clip', () => {
  const after = placeActionClip([walk, wave], { ...walk, id: 'third', startMs: 200 });
  assert.deepEqual(after.map(c => c.startMs), [100, 800, 2600]);
  assert.equal(placeActionClip(after, { ...after[2], startMs: 0, durationMs: 100 })[0].id, 'third');
  let tracks = setObjectKey([track], model.objectId, undefined, 0, { position: [2, 0, 0], rotation: [0, 90, 0] });
  tracks = setObjectKey(tracks, model.objectId, 'leftThigh', 0, { position: [0, 0, 0], rotation: [3, 0, 0] });
  assert.deepEqual(at(400, tracks).find(f => !f.part).position, [2, 0, 0]);
  assert.equal(angle(at(400, tracks), 'leftThigh', 0), 3);
  assert.equal(at(400, tracks).filter(f => f.part === 'leftThigh').length, 1);
  assert.equal(angle(at(400, tracks.map(t => ({ ...t, hidden: !!t.part }))), 'leftThigh', 0), 25);
  assert.deepEqual(setObjectKey(tracks, model.objectId, undefined, 0).find(t => !t.part).clips, track.clips);
  assert.equal(setActionClips(tracks, model.objectId, []).find(t => !t.part).keys.length, 1);
  assert.deepEqual(setActionClips([track], model.objectId, []), []);
});

test('character animation updates camera targets and rejects invalid action or clip data', () => {
  const sequence = { cameras: [camera], shots: [], objects: [track] };
  const scene = { boxes: [], modeling: { objects: [model] }, cinematography: sequence };
  const targets = sceneTargets(scene);
  assert.notDeepEqual(targets.bounds(model.objectId, 800, 'rightHand').center,
    targets.bounds(model.objectId, 1250, 'rightHand').center);
  assert.deepEqual(outputTimeRange(sequence, []), { startMs: 100, endMs: 2600 });
  const movement = { id: model.objectId, part: 'head', keys: [
    { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
    { time: 3000, position: [0, 0, 0], rotation: [0, 45, 0] }
  ] };
  assert.deepEqual(outputTimeRange({ ...sequence, objects: [track, movement] }, [{ start: 500, end: 1000 }]),
    { startMs: 0, endMs: 3000 });
  assert.equal(outputTimeRange({ ...sequence, objects: [{ ...track, hidden: true }] }, []).endMs, 0);
  const overlaps = { ...wave, startMs: 699 };
  assert.equal(cinematography.safeParse({ ...sequence, objects: [{ ...track, clips: [walk, overlaps] }] }).success, false);
  assert.equal(cinematography.safeParse({ ...sequence, objects: [{ ...track, part: 'head' }] }).success, false);
  const invalid = structuredClone(character);
  invalid.actions[0].channels[0].part = 'missing joint';
  assert.equal(newModel.safeParse(invalid).success, false);
});

test('saved character-only projects reopen, preview and export the same retimed poses per MP4 frame', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-character-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Performance');
  await workspace.open(projectId);
  const added = await workspace.update({ projectId, expectedRevision: 0, requestId: 'add', addModels: [character], environment: { lighting: 'studio' } });
  const [id] = added.objectIds;
  const clips = [{ ...walk, startMs: 0, durationMs: 500,
    sourceWindow: {start: .25, end: .75}, playbackRate: character.actions.find(a => a.id === walk.actionId).durationMs / 1000 }];
  const objects = [characterTrajectory(id, character, 'semicircle', 0, 500, { id, keys: [], clips })];
  const sequence = { cameras: [{ ...camera, id: 'muted', name: 'Muted', hidden: true, view: { ...view, yaw: 90 } }, camera], shots: [], objects };
  await workspace.update({ projectId, expectedRevision: 1, requestId: 'square', projectAspect: '1:1' }, true);
  await workspace.update({ projectId, expectedRevision: 2, requestId: 'place', cinematography: sequence });
  await assert.rejects(workspace.update({ projectId, expectedRevision: 3, requestId: 'invalid',
    cinematography: { ...sequence, objects: [{ id, keys: [], clips: [{ ...clips[0], actionId: 'unknown' }] }] } }), { code: 'invalid_input' });
  await workspace.close();
  const scene = await workspace.open(projectId);
  assert.deepEqual(scene.cinematography, sequence);
  await workspace.previewTimeline(projectId, scene.revision, { timeMs: 250, layout: 'dual', playing: true });
  await assert.rejects(workspace.previewTimeline(projectId, scene.revision, { timeMs: 501, layout: 'dual', playing: true }), { code: 'invalid_input' });
  const png = await sharp({ create: { width: 480, height: 480, channels: 3, background: 'white' } }).png().toBuffer();
  const poses = [];
  const done = Promise.withResolvers();
  const exporter = new TimelineVideoExporter(dir, () => workspace.active(), async (_id, _rev, frame) => {
    assert.deepEqual(frame.view, view);
    poses.push(frame.objects);
    return { png, width: 480, height: 480 };
  }, job => { if (job.state !== 'rendering') done.resolve(job); });
  await exporter.start({ projectId, revision: scene.revision, fps: 24, resolution: 480 });
  const job = await done.promise;
  assert.equal(job.state, 'completed', job.error);
  assert.equal(poses.length, 12);
  for (const [index, pose] of poses.entries())
    assert.deepEqual(pose, objectFrames(objects, index * 1000 / 24, scene.modeling.objects));
  assert.notDeepEqual(poses[0], poses[6]);
  assert.equal((await readFile(job.path)).toString('ascii', 4, 8), 'ftyp');
});

async function loadAnimator(t) {
  const ts = require('typescript');
  const source = await readFile(resolve(__dirname, '../src/renderer/viewport/animated-objects.ts'), 'utf8');
  const directory = await mkdtemp(join(__dirname, '.actor-animation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'animator.mjs');
  await writeFile(file, ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }));
  return import(pathToFileURL(file).href);
}

test('restored models and offscreen capture receive their own joint poses', async t => {
  const { animatedObjects } = await loadAnimator(t);
  const { GraphNode } = await import('playcanvas');
  let hand;
  const actors = animatedObjects((_id, part) => part === 'rightArm' ? hand : undefined);
  actors.apply(at(1250));
  actors.resync(() => { hand = new GraphNode('rightArm'); });
  const visible = hand.getLocalRotation().clone();
  assert.notEqual(visible.z, 0);
  actors.withFrames(at(800), () => assert.equal(hand.getLocalRotation().z, 0));
  assert.ok(hand.getLocalRotation().equals(visible));
  const previousHand = hand;
  actors.resync(() => {
    hand = new GraphNode('replacement arm');
    hand.setLocalPosition(1, 2, 3);
  });
  assert.equal(previousHand.getLocalRotation().z, 0, 'A detached joint must release its animation');
  assert.ok(hand.getLocalRotation().equals(visible), 'A rebuilt joint must inherit the sampled action');
  actors.apply([]);
  assert.deepEqual(hand.getLocalPosition().toArray(), [1, 2, 3]);
  assert.equal(hand.getLocalRotation().z, 0);
});

test('retained joints skip identical poses and released joints recover the latest authored transform', async t => {
  const { animatedObjects } = await loadAnimator(t);
  const { GraphNode } = await import('playcanvas');
  const root = new GraphNode('root'), hand = new GraphNode('hand');
  hand.setLocalPosition(0, 3, 0);
  hand.setLocalEulerAngles(5, 30, 0);
  const authoredRotation = hand.getLocalRotation().clone();
  root.addChild(hand);
  const actors = animatedObjects((_id, part) => part ? hand : root);
  const body = { id: 'actor', position: [2, 0, 0], rotation: [0, 20, 0] };
  const joint = { id: 'actor', part: 'hand', position: [0, 4, 0], rotation: [5, 60, 0] };
  actors.apply([body, joint]);
  let writes = 0;
  for (const node of [root, hand]) for (const method of ['setLocalPosition', 'setLocalRotation', 'setLocalEulerAngles']) {
    const original = node[method];
    node[method] = function (...args) { writes++; return original.call(this, ...args); };
  }
  actors.apply([joint, body]);
  assert.equal(writes, 0, 'An unchanged pose must survive a reordered sample without transform writes');
  actors.apply([{ ...body, position: [3, 0, 0] }, joint]);
  assert.equal(writes, 1, 'Moving just the root must only write its position');
  const animatedRotation = hand.getLocalRotation().clone();
  assert.throws(() => actors.withFrames([], () => {
    assert.equal(hand.getLocalPosition().y, 3);
    assert.ok(hand.getLocalRotation().equals(authoredRotation));
    throw Error('capture failed');
  }), /capture failed/);
  assert.ok(hand.getLocalRotation().equals(animatedRotation));
  assert.equal(root.getLocalPosition().x, 3);
  actors.apply([body]);
  assert.equal(hand.getLocalPosition().y, 3);
  assert.ok(hand.getLocalRotation().equals(authoredRotation));
  actors.resync(() => {
    assert.equal(root.getLocalPosition().x, 0);
    root.setLocalPosition(7, 0, 0);
  });
  assert.equal(root.getLocalPosition().x, 2);
  actors.clear();
  assert.equal(root.getLocalPosition().x, 7, 'Clearing animation must restore the edited authored pose');
});

test('stage trajectory handles seek, preview and commit edits without changing action clips', async () => {
  const Module = require('node:module');
  const ts = require('typescript');
  const filename = resolve(__dirname, '../dist/node/renderer/camera/guides/character-trajectory-guides.js');
  const harness = new Module(filename, module);
  harness.filename = filename;
  const source = await readFile(resolve(__dirname, '../src/renderer/camera/guides/character-trajectory-guides.ts'), 'utf8');
  harness._compile(ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), filename);
  const { characterTrajectoryGuides } = harness.exports;
  const root = characterTrajectory(model.objectId, model, 'straight', 100, 600, track);
  const changes = [], selections = [];
  const options = { models: [model], tracks: [root], context: {}, base: {}, locked: false,
    select: target => selections.push(target), change: (next, preview) => changes.push({ next, preview }), cancel() {} };
  const [guide] = characterTrajectoryGuides(options);
  guide.points[1].select();
  assert.deepEqual(selections, [{ id: model.objectId, segmentId: 'original', time: 700 }]);
  guide.points[1].change([4, 1, 3], true);
  guide.points[1].change([4, 2, 3], false);
  assert.deepEqual(changes.map(edit => edit.preview), [true, false]);
  assert.deepEqual(changes[1].next.keys[1], { ...root.keys[1], position: [4, 2, 3] });
  assert.equal(changes[1].next.keys[0], root.keys[0]);
  assert.equal(changes[1].next.clips, root.clips);
  guide.pathTarget(0, [1, 0, 0], 0).change([3, 0, 1], false);
  assert.deepEqual(changes[2].next.keys.map(k => k.position), [[2, 0, 1], [2, 0, -1]]);
  assert.ok(root.keys[1].position.every((v,i) => Math.abs(v - [0,0,-2][i]) < 1e-8));
  assert.equal(characterTrajectoryGuides({ ...options, locked: true })[0].interactive, false);
  assert.deepEqual(characterTrajectoryGuides({ ...options, tracks: [{ ...root, hidden: true }] }), []);
  assert.deepEqual(characterTrajectoryGuides({ ...options, models: [{ ...model, actions: [] }],
    tracks: [{ id: model.objectId, keys: root.keys }] }), []);
});

test('one position point survives reopening without affecting playback and two points fill only their own gap', () => {
  const { toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  const { encodeScene, decodeScene } = require('../dist/node/runtime/scene-file');
  const key = (time, x) => ({ time, position: [x, 2, 3], rotation: [0, 45, 0] });
  const original = { id: model.objectId, keys: [], clips: [walk] };
  const edit = (root, point) => toggleCharacterKey(root, root.segments ?? [], point, 'free').track;

  const first = edit(original, key(900, 4));
  assert.deepEqual(objectFrames([first], 900, [model]), objectFrames([original], 900, [model]));
  const sequence = { cameras: [camera], shots: [], objects: [first] };
  assert.deepEqual(outputTimeRange(sequence, []), { startMs: 100, endMs: 700 });
  const project = { schemaVersion: 1, name: 'Pending', projectId: 'pending', revision: 1,
    boxes: [], modeling: { objects: [model] }, cinematography: sequence };
  const reopened = decodeScene(encodeScene(project)).cinematography.objects[0];
  assert.deepEqual(reopened, first);

  const otherGap = edit(reopened, key(50, 0));
  assert.deepEqual(otherGap.pendingPositionKeys.map(p => p.time), [50, 900]);
  assert.deepEqual(edit(otherGap, key(50, 0)).pendingPositionKeys, [key(900, 4)]);
  const joined = edit(otherGap, key(800, 2));
  assert.deepEqual(joined.pendingPositionKeys, [key(50, 0)]);
  assert.deepEqual(joined.segments[0].keys, [key(800, 2), key(900, 4)]);
  assert.equal(joined.segments[0].startMs, 800);
  assert.equal(joined.segments[0].durationMs, 100);
  assert.deepEqual(joined.clips, [walk]);
  assert.deepEqual(objectPose(joined, 850).position, [3, 2, 3]);
  assert.equal(cinematography.safeParse({ ...sequence, objects: [joined] }).success, true);
  assert.equal(cinematography.safeParse({ ...sequence, objects: [
    { ...joined, pendingPositionKeys: [key(850, 9)] }
  ] }).success, false);
});

test('trajectory markers and edits at a shared cut belong to the incoming segment', () => {
  const { characterMotionMarkers, segmentAtTime, toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  const point = time => ({ time, position: [time, 0, 0], rotation: [0, 0, 0] });
  const a = { id: 'a', startMs: 0, durationMs: 200, keys: [point(0), point(200)],
    rotationKeys: [{ time: 100, rotation: [0, 30, 0] }, { time: 200, rotation: [0, 90, 0] }] };
  const b = { id: 'b', startMs: 200, durationMs: 100, keys: [point(200), point(300)] };
  const segments = [a, b];
  assert.deepEqual(characterMotionMarkers(segments, [point(400)]).map(m => [m.time, m.segmentId, m.position, m.rotation]), [
    [0, 'a', true, false], [100, 'a', false, true], [200, 'b', true, false],
    [300, 'b', true, false], [400, undefined, true, false]
  ]);
  assert.equal(segmentAtTime(segments, 200), b);
  assert.equal(segmentAtTime(segments, 200, 'a'), b);
  assert.equal(segmentAtTime(segments, 350, 'b'), undefined);
  const root = { id: model.objectId, keys: [], segments };
  assert.equal(toggleCharacterKey(root, segments, point(200), 'unused', 'a').track, root,
    'An explicit edit on the outgoing clip must not change either clip');
  const incoming = toggleCharacterKey(root, segments, point(200), 'unused', 'b').track;
  assert.equal(incoming.segments[0], a);
  assert.deepEqual(incoming.segments[1].keys.map(k => k.time), [300]);
  const { track: edited } = toggleCharacterKey(root, segments, point(100), 'unused', 'a');
  assert.deepEqual(edited.segments[0].keys, a.keys);
  assert.deepEqual(edited.segments[0].rotationKeys.map(k => k.time), [200]);
  assert.equal(edited.segments[1], b);

  const turn = { ...a, keys: [point(0)] };
  const retained = toggleCharacterKey({ ...root, segments: [turn] }, [turn], point(0), 'unused').track;
  assert.deepEqual(retained.segments[0].rotationKeys, turn.rotationKeys);
  const before = objectPose({ keys: [], segments: [turn] }, 150);
  const after = objectPose(retained, 150);
  assert.deepEqual(after.position, before.position);
  assert.deepEqual(after.rotation, before.rotation);
});

test('adding a free path retains legacy positions and rotations and other segments remain editable', () => {
  const { toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  const { movementSegments } = require('../dist/node/shared/character-trajectory');
  const base = characterTrajectory(model.objectId, model, 'straight', 100, 600);
  const point = time => ({ position: [1, 2, 3], rotation: [0, 45, 0], time });
  const edited = toggleCharacterKey(base, movementSegments(base), point(300), 'unused').track;
  assert.equal(edited.keys.length, base.keys.length + 1);
  const pending = toggleCharacterKey(edited, movementSegments(edited), point(800), 'unused').track;
  const { track: joined } = toggleCharacterKey(pending, movementSegments(pending), point(900), 'free');
  assert.deepEqual(joined.segments[0].keys, edited.keys);
  assert.deepEqual(objectPose(joined, 500), objectPose(edited, 500));
  assert.equal(cinematography.safeParse({ cameras: [camera], shots: [], objects: [joined] }).success, true);
});

test('character bindings and named static poses survive reopening and undo without changing action clips', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-static-pose-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Character properties');
  await workspace.open(projectId);
  const update = async edit => {
    const { revision } = await workspace.active();
    return workspace.update({ projectId, expectedRevision: revision, requestId: 'edit-' + revision, ...edit }, true);
  };
  const { objectIds: [objectId] } = await update({ addModels: [character] });
  await update({ cinematography: { cameras: [camera], shots: [], objects: [{ ...track, id: objectId }] } });
  const pose = { name: 'Look left', parts: character.parts.map(part => ({
    key: part.key, position: part.offset, rotation: part.key === 'head' ? [2, 35, 7] : [0, 0, 0]
  })) };
  const binding = { assetId: 'asset-a', name: 'Performer A' };
  await update({ changes: [{ objectId, characterBinding: binding, saveStaticPose: pose }] });
  await update({ changes: [{ objectId, applyStaticPose: pose.name, scale: [2, 2, 2] }] });
  await workspace.close();
  const reopened = await workspace.open(projectId);
  const saved = reopened.modeling.objects[0];
  assert.deepEqual(saved.staticPoses, [pose]);
  assert.deepEqual(saved.characterBinding, binding);
  assert.deepEqual(saved.scale, [2, 2, 2]);
  assert.deepEqual(saved.parts.find(p => p.key === 'head').rotation, [2, 35, 7]);
  assert.deepEqual(reopened.cinematography.objects[0].clips, track.clips);
  await update({ changes: [{ objectId, characterBinding: null }] });
  const unbound = await workspace.active();
  assert.equal(unbound.modeling.objects[0].characterBinding, undefined);
  await workspace.restore(projectId, unbound.revision, 'undo');
  assert.deepEqual((await workspace.active()).modeling.objects[0].characterBinding, binding);
});

test('motion library respects pending keys and retiming preserves distinct position and rotation samples', () => {
  const { insertCharacterAction, retimeCharacterSegment, writeCharacterSegment } = require('../dist/node/shared/character-motion-edit');
  const key = time => ({ time, position: [1, 2, 3], rotation: [0, 10, 0] });
  const root = { id: 'actor', keys: [], pendingPositionKeys: [key(1200)], clips: [{ ...walk, startMs: 1201, durationMs: 200 }] };
  const result = insertCharacterAction(root, { id: 'walk', durationMs: 1200 }, 0, 'new');
  assert.equal(result.clip.startMs, 1401);
  assert.deepEqual(result.track.pendingPositionKeys, root.pendingPositionKeys);
  const path = { id: 'original', startMs: 100, durationMs: 3000, keys: [100, 101, 102, 3100].map(key),
    rotationKeys: [{ time: 151, rotation: [0, 12, 0] }] };
  const short = retimeCharacterSegment(path, 500, 5);
  assert.deepEqual(short.keys.map(k => k.time), [500, 501, 502, 505]);
  assert.equal(short.baseDurationMs, 3000);
  assert.equal(short.rotationKeys[0].time, 500);
  const next = writeCharacterSegment({ id: 'actor', keys: path.keys }, short);
  assert.deepEqual(next.segments, [short]);
  assert.ok(cinematography.safeParse({ cameras: [], shots: [], objects: [next] }).success);
});

test('character panel keeps its clip outside the playhead and distinguishes point, clip and character edits', () => {
  const { characterPanelTarget, moveCharacterPath } = require('../dist/node/shared/character-motion-edit');
  const { pathMidpoint } = require('../dist/node/shared/character-trajectory');
  const key = (time, x) => ({ time, position: [x, 0, 0], rotation: [0, 0, 0] });
  const first = { id: 'path', startMs: 0, durationMs: 100, pathMode: 'linear', keys: [key(0, 1), key(80, 2), key(100, 7)] };
  const second = { id: 'second', startMs: 100, durationMs: 80, keys: [key(100, 8)] };
  const segments = [first, second];
  const root = { id: 'a', keys: [], segments, clips: [{ id: 'action', actionId: 'walk', startMs: 5, durationMs: 20 }] };
  assert.equal(characterPanelTarget(root, segments, 80).kind, 'object');
  assert.equal(characterPanelTarget(root, segments, 100, { segmentId: 'path', whole: true, time: 0 }).segment, first);
  assert.equal(characterPanelTarget(root, segments, 100, { segmentId: 'path' }).outside, true);
  assert.equal(characterPanelTarget(root, segments, 99, { segmentId: 'path' }).outside, false);
  assert.equal(characterPanelTarget(root, segments, 100).segment, second);
  assert.equal(characterPanelTarget(root, segments, 180, { segmentId: 'second' }).outside, false);
  const point = characterPanelTarget(root, segments, 50, { segmentId: 'path', time: 80 });
  assert.equal(point.point, first.keys[1]);
  assert.equal(point.kind, 'point');
  const away = characterPanelTarget(root, segments, 140, { clipId: 'action' });
  assert.equal(away.outside, true);
  assert.equal(away.span.startMs, 5);
  assert.equal(away.segment, undefined);
  assert.equal(characterPanelTarget(root, segments, 10, { clipId: 'action' }).segment, undefined);
  const center = pathMidpoint(trajectoryLine(first));
  assert.deepEqual(center, [4, 0, 0]);
  const moved = moveCharacterPath(root, first, 0, 10 - center[0]);
  assert.deepEqual(moved.segments[0].keys.map(k => k.position[0]), [7, 8, 13]);
  assert.equal(moved.segments[1], second);
  const one = moveCharacterPath(root, first, 0, 4, 80);
  assert.deepEqual(one.segments[0].keys.map(k => k.position[0]), [1, 6, 7]);
  assert.deepEqual(first.keys.map(k => k.position[0]), [1, 2, 7]);
});

test('character batch speed retimes mixed paths and actions across owners, or rejects the entire change', () => {
  const { retimeCharacterClips } = require('../dist/node/shared/character-clip-timing');
  const path = { id: 'path', startMs: 1200, durationMs: 1000, keys: [1200, 2200].map(time =>
    ({ time, position: [time, 0, 0], rotation: [0, 10, 0] })), rotationKeys: [{ time: 1700, rotation: [0, 30, 0] }] };
  const clip = { id: 'same', actionId: 'walk', startMs: 100, durationMs: 1000 };
  const a = { id: 'a', keys: [], clips: [clip], segments: [path] };
  const b = { id: 'b', keys: [], clips: [{ ...clip, playbackRate: 2 }] };
  const refs = [{ id: 'a', clipId: 'same' }, { id: 'b', clipId: 'same' }, { id: 'a', segmentId: 'path' }];
  const result = retimeCharacterClips([a, b], refs, 2, 1700);
  assert.deepEqual(result.tracks[0].clips[0], { ...clip, playbackRate: 2, durationMs: 500 });
  assert.equal(result.tracks[1].clips[0].durationMs, 1000);
  const changed = result.tracks[0].segments[0];
  assert.deepEqual(changed.keys.map(k => k.time), [700, 1200]);
  assert.equal(changed.rotationKeys[0].time, 950);
  assert.equal(result.time, 950);
  const restore = retimeCharacterClips(result.tracks, refs, 1, result.time);
  assert.equal(restore.tracks[0].segments[0].startMs, 1200);
  assert.equal(restore.time, 1700);
  const obstacle = { ...clip, id: 'obstacle', startMs: 2250 };
  assert.equal(retimeCharacterClips([{ ...a, clips: [clip, obstacle] }, b], refs, .5, 0), undefined);
  assert.equal(retimeCharacterClips([a, { ...b, hidden: true }], refs, 2, 0), undefined);
  assert.equal(retimeCharacterClips([a, b], [...refs, { id: 'missing' }], 2, 0), undefined);
  assert.equal(retimeCharacterClips([{ ...a, pendingPositionKeys: [{ time: 2500 }] }, b], refs, .5, 0), undefined);
  assert.deepEqual(a.clips[0], clip);
  assert.equal(path.keys[0].time, 1200);
});

test('scale previews release the original scale on cancel, capture and selection changes', async t => {
  const { animatedObjects } = await loadAnimator(t);
  const { GraphNode } = await import('playcanvas');
  const root = new GraphNode('character');
  root.setLocalScale(1, 2, 3);
  const actors = animatedObjects(() => root);
  const body = { id: 'actor', position: [0, 0, 0], rotation: [0, 10, 0] };
  actors.apply([{ ...body, scale: [2, 4, 6] }]);
  actors.withFrames([body], () => assert.deepEqual(root.getLocalScale().toArray(), [1, 2, 3]));
  assert.deepEqual(root.getLocalScale().toArray(), [2, 4, 6]);
  actors.apply([body]);
  assert.deepEqual(root.getLocalScale().toArray(), [1, 2, 3]);
  actors.apply([{ ...body, scale: [3, 6, 9] }]);
  actors.clear();
  assert.deepEqual(root.getLocalScale().toArray(), [1, 2, 3]);
});

test('trimmed action speed and duration use the same source span and retime detached keys together', () => {
  const { retimeCharacterClips } = require('../dist/node/shared/character-clip-timing');
  const action = { id: 'walk', durationMs: 4004 };
  const clip = { id: 'walk-clip', actionId: action.id, startMs: 153, durationMs: 1001, sourceWindow: { start: .25, end: .5 } };
  const path = { id: clip.id, startMs: 153, durationMs: 1001, keys: [153, 1154].map(time =>
    ({ time, position: [time, 0, 0], rotation: [0, 0, 0] })) };
  const root = { id: 'actor', keys: [], clips: [clip], segments: [path] };
  const models = [{ objectId: 'actor', actions: [action] }];
  const refs = [{ id: root.id, clipId: clip.id }];
  let tracks = [root];
  for (const rate of [2, 1.2, 1]) tracks = retimeCharacterClips(tracks, refs, rate, 10, models).tracks;
  assert.equal(tracks[0].clips[0].durationMs, 1001);
  const changed = retimeCharacterClips(tracks, refs, { durationMs: 1234 }, 10, models);
  assert.equal(changed.time, 10);
  assert.equal(changed.tracks[0].clips[0].playbackRate, 1001 / 1234);
  assert.equal(changed.tracks[0].segments[0].keys.at(-1).time, 153 + 1234);
  assert.deepEqual(changed.tracks[0].clips[0].sourceWindow, clip.sourceWindow);
});

test('clearing a legacy path persists an empty clip and its timed rotations after reopening', async t => {
  const { clearCharacterTrajectory, characterMotionMarkers, moveCharacterPath, toggleCharacterKey } =
    require('../dist/node/shared/character-motion-edit');
  const { movementSegments } = require('../dist/node/shared/character-trajectory');
  const dir = await mkdtemp(join(tmpdir(), 'studio-cleared-path-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Cleared path');
  await workspace.open(projectId);
  const added = await workspace.update({ projectId, expectedRevision: 0, requestId: 'model', addModels: [character] });
  const [id] = added.objectIds;
  const root = { id, keys: [
    { time: 100, position: [1, 0, 0], rotation: [0, 0, 0] },
    { time: 300, position: [5, 0, 0], rotation: [0, 90, 0] }
  ] };
  const sequence = { shots: [], cameras: [camera], objects: [root] };
  await workspace.update({ projectId, expectedRevision: 1, requestId: 'path', cinematography: sequence });
  const cleared = clearCharacterTrajectory(root, movementSegments(root)[0], 250);
  await workspace.update({ projectId, expectedRevision: 2, requestId: 'clear',
    cinematography: { ...sequence, objects: [cleared] } });
  const undone = await workspace.restore(projectId, 3, 'undo');
  assert.deepEqual(undone.objects, [root]);
  await workspace.restore(projectId, 4, 'redo');
  await workspace.close();
  const reopened = await workspace.open(projectId);
  const saved = reopened.cinematography.objects[0];
  const [clip] = saved.segments;
  assert.deepEqual([clip.id, clip.startMs, clip.durationMs, clip.keys], ['original', 100, 200, []]);
  assert.deepEqual(characterMotionMarkers([clip]).map(m => [m.time, m.position, m.rotation]),
    [[100, false, true], [300, false, true]]);
  for (const time of [0, 100, 150, 300, 400]) {
    assert.deepEqual(objectPose(saved, time).position, [1, 0, 0]);
    assert.deepEqual(objectPose(saved, time).rotation, objectPose(root, time).rotation);
  }
  assert.deepEqual(moveCharacterPath(saved, clip, 0, 3).segments[0].heldPose.position, [4, 0, 0]);
  const moved = reanchorTrajectory(saved, model, { ...model, position: [3, 0, 0] });
  assert.deepEqual(objectPose(moved, 150).position, [4, 0, 0]);
  const addedKey = toggleCharacterKey(saved, [clip], { ...objectPose(saved, 250), time: 250 }, 'unused', clip.id);
  assert.deepEqual(addedKey.track.segments[0].keys.map(k => k.time), [250]);
  assert.deepEqual(addedKey.track.segments[0].rotationKeys, clip.rotationKeys);
});

test('clearing extracted motion preserves the action, its timing and the sampled facing', () => {
  const { clearCharacterTrajectory } = require('../dist/node/shared/character-motion-edit');
  const path = { ...characterTrajectory(walk.id, model, 'semicircle', walk.startMs, walk.durationMs),
    startMs: walk.startMs, durationMs: walk.durationMs, facePath: true,
    rotationKeys: [{ time: 300, rotation: [0, 20, 0] }] };
  const root = { id: model.objectId, keys: [], clips: [walk, wave] };
  const cleared = clearCharacterTrajectory(root, path, 380);
  const [held] = cleared.segments;
  assert.deepEqual(cleared.clips, [{ ...walk, extractMovement: false }, wave]);
  assert.deepEqual(held.rotationKeys, path.rotationKeys);
  assert.deepEqual(objectPose(cleared, 500).rotation, objectPose({ keys: [], segments: [path] }, 380).rotation);
  assert.deepEqual(objectFrames([cleared], 500, [model]).find(frame => !frame.part).position, path.keys[0].position);
  assert.ok(path.keys.length > 0);
});

test('an incoming action without a path owns the cut and can receive its first key', () => {
  const { characterPanelTarget, characterMotionMarkers, toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  const key = time => ({ time, position: [1, 2, 3], rotation: [0, 0, 0] });
  const path = { id: 'out', startMs: 0, durationMs: 120, keys: [key(0), key(120)] };
  const clip = { ...wave, id: 'in', startMs: 120, extractMovement: false };
  const root = { id: model.objectId, keys: [], segments: [path], clips: [clip] };
  assert.equal(characterPanelTarget(root, [path], 120, { segmentId: path.id }).outside, true);
  assert.equal(characterPanelTarget(root, [path], 120).clip, clip);
  assert.deepEqual(characterMotionMarkers([path], [], [clip]).map(m => m.time), [0]);
  const next = toggleCharacterKey(root, [path], key(120), 'unused', 'in').track;
  assert.equal(next.segments[0], path);
  assert.equal(next.segments[1].id, 'in');
  assert.deepEqual(next.segments[1].keys, [key(120)]);
});
