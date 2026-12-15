const { characterAnimation } = require('./fixtures/character-animation.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { lightClipEdit, lightIntervals } = require('../dist/node/shared/light-timeline-edit');
const { objectClipEdit } = require('../dist/node/shared/object-timeline-edit');
const { clickTime, dragSpan } = require('../dist/node/shared/timeline-span');
const { lightValues } = require('../dist/node/shared/light-animation');
const { softboxPosition, setSoftboxKey } = require('../dist/node/shared/softbox-motion');
const { retimeMotionKey } = require('../dist/node/shared/character-motion-edit');
const { decodeScene, encodeScene } = require('../dist/node/runtime/scene-file');

const position = time => [time / 100, 1, 0];
const key = time => ({ time, position: position(time), rotation: [0, 0, 0] });
const lamp = id => ({
  objectId: id, name: id, size: [2, 2], color: '#ffffff', range: 10, intensity: 1,
  position: [0, 1, 0], target: [0, 0, 0],
  positionKeys: [0, 100, 200, 300].map(time => ({ time, position: position(time) }))
});
const spans = box => lightIntervals(box).map(({ startMs, durationMs }) => [startMs, durationMs]);

test('trimming and deleting a shared light interval preserves both neighbors and holds their gap', () => {
  const box = lamp('A');
  const ref = { id: 'A', startMs: 100 };
  const focus = lightIntervals(box)[1];
  const edit = lightClipEdit([box], [ref], focus);
  const next = dragSpan(focus, 40, 'left', edit.bounds);
  const [trimmed] = edit.apply(next, 'left');
  assert.deepEqual(spans(trimmed), [[0, 100], [140, 60], [200, 100]]);
  assert.deepEqual(softboxPosition(trimmed, 125), position(100));
  const [removed] = edit.apply();
  assert.deepEqual(spans(removed), [[0, 100], [200, 100]]);
  assert.deepEqual(softboxPosition(removed, 199), position(100));
  assert.deepEqual(softboxPosition(removed, 200), position(200));
  assert.deepEqual(spans(setSoftboxKey(removed, 200, [7, 8, 9])), spans(removed));
  assert.deepEqual(spans(setSoftboxKey(removed, 200)), [[0, 100]]);
  assert.deepEqual(spans(box), [[0, 100], [100, 100], [200, 100]]);
});

test('moving the last intervals of two lights keeps their relative timing and the preceding endpoints', () => {
  const boxes = [lamp('A'), lamp('B')];
  const refs = boxes.map(box => ({ id: box.objectId, startMs: 200 }));
  const focus = lightIntervals(boxes[0])[2];
  const edit = lightClipEdit(boxes, refs, focus);
  assert.deepEqual(dragSpan(focus, -150, undefined, edit.bounds), { startMs: 200, durationMs: 100 });
  const result = edit.apply(dragSpan(focus, 75, undefined, edit.bounds));
  for (const box of result) assert.deepEqual(spans(box), [[0, 100], [100, 100], [275, 100]]);
});

test('scene save and reload retain track order, light gaps and the animation mute setting', () => {
  const project = characterAnimation();
  const lampA = lamp('A');
  const [box] = lightClipEdit([lampA], [{ id: 'A', startMs: 100 }], lightIntervals(lampA)[1]).apply();
  const order = project.modeling.objects.map(obj => obj.objectId).reverse();
  project.cinematography.objectOrder = order;
  project.modeling.softboxes = [{ ...box, animationMuted: true, animation: { intensity: [{ time: 100, value: 5 }] } }];
  const loaded = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
  assert.deepEqual(loaded.cinematography.objectOrder, order);
  const [muted] = loaded.modeling.softboxes;
  assert.deepEqual(spans(muted), [[0, 100], [200, 100]]);
  assert.deepEqual(softboxPosition(muted, 250), lampA.position);
  assert.equal(lightValues(muted, 250).intensity, 1);
  const active = { ...muted, animationMuted: false };
  assert.equal(lightValues(active, 250).intensity, 5);
  assert.deepEqual(softboxPosition(active, 250), position(250));
});

test('moving a character action and a legacy prop path together preserves authored keys and unselected tracks', () => {
  const clip = { id: 'walk', actionId: 'walk', startMs: 100, durationMs: 100 };
  const path = { id: 'walk', startMs: 100, durationMs: 100, keys: [key(100), key(200)] };
  const tracks = [
    { id: 'actor', keys: [], clips: [clip], segments: [path] },
    { id: 'prop', keys: [key(200), key(300)], pendingPositionKeys: [key(350)] },
    { id: 'actor', part: 'hand', keys: [key(100)] }
  ];
  const refs = [{ id: 'actor', clipId: 'walk' }, { id: 'prop', segmentId: 'original' }];
  const edit = objectClipEdit(tracks, refs, [], clip);
  const next = dragSpan(clip, 100, undefined, edit.bounds);
  assert.equal(next.startMs, 149, 'The pending prop key limits the whole group');
  const [actor, prop, hand] = edit.apply(next);
  assert.equal(actor.clips[0].startMs, 149);
  assert.deepEqual(actor.segments[0].keys.map(k => k.time), [149, 249]);
  assert.deepEqual(prop.segments[0].keys.map(k => k.time), [249, 349]);
  assert.equal(hand, tracks[2]);
  const [clearedActor, clearedProp] = edit.apply();
  assert.equal(clearedActor.clips.length, 0);
  assert.equal(clearedActor.segments.length, 0);
  assert.equal(clearedProp.keys.length, 0);
  assert.deepEqual(clearedProp.pendingPositionKeys, [key(350)]);
  const trim = objectClipEdit(tracks, [refs[0]], [], clip);
  const [resized] = trim.apply(dragSpan(clip, 50, 'left', trim.bounds), 'left');
  assert.deepEqual(resized.segments[0].keys.map(k => k.time), [150, 200]);
  assert.equal(resized.clips[0].playbackRate, 2);
  assert.deepEqual([99, 100, 144, 200, 201].map(t => clickTime(clip, t)), [100, 100, 144, 200, 100]);
});

test('retiming a model key moves its rotation with it and refuses occupied destinations', () => {
  const path = { id: 'path', startMs: 100, durationMs: 200, keys: [key(100), key(200), key(300)],
    rotationKeys: [{ time: 200, rotation: [15, 0, 0] }] };
  const root = { id: 'prop', keys: [], segments: [path], pendingPositionKeys: [key(500)] };
  const marker = { time: 200, segmentId: 'path', position: true, rotation: true };
  const next = retimeMotionKey(root, [path], marker, 180);
  assert.deepEqual(next.segments[0].keys.map(k => k.time), [100, 180, 300]);
  assert.equal(next.segments[0].rotationKeys[0].time, 180);
  assert.equal(retimeMotionKey(root, [path], marker, 100), root);
  assert.equal(retimeMotionKey(root, [path], { time: 500, position: true }, 250), root);
});

test('a mixed move maps the playhead inside any selected member and edits muted tracks in the same revision', async t => {
  const { timelineClipEdit, timelineClips, mappedClipTime } = require('../dist/node/shared/timeline-clips');
  const { Workspace } = require('../dist/node/runtime/workspace');
  const { mkdtemp, rm } = require('node:fs/promises');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'studio-mixed-clips-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const studio = new Workspace(dir, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Timeline', 'empty');
  await studio.open(projectId);
  const camera = { id: 'cam', name: 'Cam', view: { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 4 } };
  const shot = { id: 'a', cameraId: 'cam', motion: 'keyframes', startMs: 500, durationMs: 500, keys: [{ at: 0, view: camera.view }] };
  const part = { key: 'body', color: '#123456', geometry: { kind: 'primitive', form: 'sphere', size: [1, 1, 1] } };
  const prop = { name: 'Prop', position: [0, 0, 0], rotation: [0, 0, 0], parts: [part] };
  const actor = { ...prop, name: 'Actor', actions: [{ id: 'act', name: 'Act', durationMs: 100,
    channels: [{ part: 'body', keys: [key(0)] }] }] };
  const { objectIds: [actorId, propId] } = await studio.update({ projectId, expectedRevision: 0, requestId: 'setup',
    addModels: [actor, prop], environment: { softboxes: [{ ...lamp('light'), animationMuted: true }] } });
  const tracks = [{ id: actorId, keys: [], hidden: true, clips: [{ id: 'clip', actionId: 'act', startMs: 50, durationMs: 100, extractMovement: false }] },
    { id: propId, keys: [key(100), key(200)] }];
  await studio.update({ projectId, expectedRevision: 1, requestId: 'sequence',
    cinematography: { cameras: [camera], shots: [shot], objects: tracks } });
  const before = await studio.active();
  const boxes = before.modeling.softboxes;
  const ranges = [{ shot, start: 500, end: 1000 }];
  const entries = timelineClips(ranges, tracks, before.modeling.objects, boxes);
  const focus = entries[0], keys = new Set(entries.map(e => e.key));
  const edit = timelineClipEdit(entries, keys, focus, ranges, tracks, before.modeling.objects, boxes);
  const next = { ...focus, startMs: 1500 };
  const changed = edit.apply(r => r.shot, next);
  assert.equal(mappedClipTime(250, edit.moving, focus, next), 1250);
  assert.equal(mappedClipTime(420, edit.moving, focus, next), 420);
  assert.equal(mappedClipTime(750, [focus], focus, { startMs: 500, durationMs: 1000 }), 1000);
  await studio.update({ projectId, expectedRevision: before.revision, requestId: 'move',
    cinematography: { ...before.cinematography, shots: changed.shots, objects: changed.objects }, environment: { softboxes: changed.softboxes } }, true);
  const saved = await studio.open(projectId);
  assert.equal(saved.revision, before.revision + 1);
  assert.equal(saved.cinematography.shots[0].startMs, 1500);
  assert.deepEqual(spans(saved.modeling.softboxes[0]), [[1000, 100], [1100, 100], [1200, 100]]);
  assert.equal(saved.cinematography.objects[0].clips[0].startMs, 1050);
  assert.equal(saved.cinematography.objects[1].segments[0].startMs, 1100);
  const deleted = edit.apply(r => r.shot);
  assert.deepEqual(deleted.shots, []);
  assert.deepEqual(deleted.softboxes[0].positionKeys, []);
  assert.deepEqual(deleted.objects[0].clips, []);
  assert.deepEqual(deleted.objects[1].keys, []);
  await studio.restore(projectId, saved.revision, 'undo');
  const undone = await studio.active();
  assert.deepEqual(undone.cinematography, before.cinematography);
  assert.deepEqual(undone.modeling.softboxes, before.modeling.softboxes);
});

test('light keys on opposite sides of a cut keep independent times and values through trim and reload', () => {
  const { editLightMotion, lightMotionMarkers } = require('../dist/node/shared/light-motion-keys');
  const box = lamp('A');
  const edited = editLightMotion(box, 0, 100, 80, [7, 8, 9]);
  assert.deepEqual(softboxPosition(edited, 90), [7, 8, 9]);
  assert.deepEqual(softboxPosition(edited, 100), position(100));
  const trimmed = lightClipEdit([edited], [{ id: 'A', startMs: 0 }], lightIntervals(edited)[0]).apply({ startMs: 0, durationMs: 50 }, 'right')[0];
  assert.equal(lightMotionMarkers(trimmed)[1].time, 40);
  assert.deepEqual(softboxPosition(trimmed, 75), [7, 8, 9]);
  const project = characterAnimation();
  project.modeling.softboxes = [trimmed];
  const restored = decodeScene(JSON.parse(JSON.stringify(encodeScene(project)))).modeling.softboxes[0];
  const removed = editLightMotion(restored, 100, 100);
  assert.deepEqual(lightMotionMarkers(removed).filter(m => m.start === 100).map(m => m.time), [200]);
  assert.deepEqual(softboxPosition(removed, 75), [7, 8, 9]);
  assert.deepEqual(softboxPosition(removed, 100), position(200));
});

test('new clips and gap fills respect neighboring spans and standalone keys', () => {
  const { insertLightInterval } = require('../dist/node/shared/light-timeline-edit');
  const { clipGaps, newClipSpan } = require('../dist/node/shared/timeline-span');
  const box = lamp('A');
  const [withGap] = lightClipEdit([box], [{ id: 'A', startMs: 100 }], lightIntervals(box)[1]).apply();
  const intervals = lightIntervals(withGap);
  assert.deepEqual(clipGaps(intervals, [150]), []);
  const [gap] = clipGaps(intervals);
  assert.deepEqual(gap, { startMs: 100, durationMs: 100 });
  const filled = insertLightInterval(withGap, gap, position(100), position(200));
  assert.deepEqual(spans(filled), spans(box));
  assert.deepEqual(softboxPosition(filled, 150), position(150));
  assert.deepEqual(newClipSpan(250, intervals, [3300]), { startMs: 3301, durationMs: 3000 });
});

test('editing the ending character marker leaves the incoming key at the same millisecond intact', () => {
  const { toggleCharacterKey, characterMotionMarkers } = require('../dist/node/shared/character-motion-edit');
  const a = { id: 'a', startMs: 0, durationMs: 100, keys: [key(0), key(100)] };
  const b = { id: 'b', startMs: 100, durationMs: 100, keys: [key(100), key(200)] };
  const root = { id: 'prop', segments: [a, b], keys: [] };
  const markers = characterMotionMarkers(root.segments, [], [], true).filter(k => k.time === 100);
  assert.deepEqual(markers.map(k => k.segmentId), ['a', 'b']);
  const changed = toggleCharacterKey(root, root.segments, key(100), 'new', 'a', true).track;
  assert.deepEqual(changed.segments[0].keys, [key(0)]);
  assert.equal(changed.segments[1], b);
});

test('recording isolated light keys in a gap builds a new clip without extending neighboring clips', () => {
  const { recordStandaloneLightKey, moveStandaloneLightKey } = require('../dist/node/shared/light-timeline-edit');
  const box = lamp('A');
  const first = recordStandaloneLightKey(box, 450, position(450));
  assert.deepEqual(spans(first), spans(box));
  assert.equal(moveStandaloneLightKey(first, 450, 250), first);
  const shifted = moveStandaloneLightKey(first, 450, 430);
  const paired = recordStandaloneLightKey(shifted, 400, position(400));
  assert.deepEqual(spans(paired), [...spans(box), [400, 30]]);
});

test('removing either legacy boundary key preserves the original span, including after reload', () => {
  const { toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  const { movementSegments } = require('../dist/node/shared/character-trajectory');
  const root = { id: 'performer', keys: [0, 500, 1000].map(key) };
  for (const boundary of [0, 1000]) {
    const result = toggleCharacterKey(root, movementSegments(root), key(boundary), 'new', 'original', true);
    const project = characterAnimation();
    project.cinematography.objects = [result.track];
    const loaded = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
    const [path] = movementSegments(loaded.cinematography.objects[0]);
    assert.deepEqual([path.startMs, path.durationMs], [0, 1000]);
    assert.deepEqual(path.keys, root.keys.filter(k => k.time !== boundary));
  }
});

test('capture at a shared action cut creates the selected path even if the neighbor already has a key', () => {
  const { toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  const clips = [0, 100].map(startMs => ({ id: String(startMs), actionId: 'wave', startMs, durationMs: 100 }));
  const root = { id: 'actor', keys: [], clips };
  for (const first of ['0', '100']) {
    const second = first === '0' ? '100' : '0';
    const a = toggleCharacterKey(root, [], key(100), 'new', first, true, true);
    const b = toggleCharacterKey(a.track, a.track.segments, key(100), 'new', second, true, true);
    assert.deepEqual(b.track.segments.map(s => [s.id, s.startMs, s.durationMs, s.keys[0].time]),
      [['0', 0, 100, 100], ['100', 100, 100, 100]]);
    assert.equal(b.track.segments.find(s => s.id === first), a.track.segments[0]);
  }
});

test('light property keys keep clip ownership through a shared cut, trim, move, deletion and scene reload', () => {
  const { setLightKey } = require('../dist/node/shared/light-animation');
  const box = { ...lamp('A'), animation: { intensity: [{ time: 100, value: 3 }, { time: 450, value: 9 }] } };
  const edited = setLightKey(setLightKey(box, 'intensity', 100, 2, 0), 'rotation', 50, [1, 2, 3], 0);
  assert.equal(lightValues(edited, 100, 0).intensity, 2);
  assert.equal(lightValues(edited, 100).intensity, 3);
  const change = (light, start) => lightClipEdit([light], [{ id: 'A', startMs: start }], lightIntervals(light).find(s => s.startMs === start));
  const [trimmed] = change(edited, 0).apply({ startMs: 0, durationMs: 60 }, 'right');
  const [moved] = change(trimmed, 0).apply({ startMs: 20, durationMs: 60 });
  assert.deepEqual(moved.animation.rotation, [{ time: 50, value: [1, 2, 3], clipStartMs: 20 }]);
  assert.deepEqual(moved.animation.intensity.map(k => [k.time, k.value]), [[80, 2], [100, 3], [450, 9]]);
  const project = characterAnimation();
  project.modeling.softboxes = [edited];
  const [restored] = decodeScene(JSON.parse(JSON.stringify(encodeScene(project)))).modeling.softboxes;
  assert.deepEqual(restored.animation, edited.animation);
  const [deleted] = change(restored, 100).apply();
  assert.deepEqual(deleted.animation.intensity.map(k => [k.time, k.value]), [[100, 2], [450, 9]]);
});

test('editing action keys respects source windows and only changes playback of the edited occurrence', () => {
  const { actionKeyTimes, editActionKey } = require('../dist/node/shared/action-key-edit');
  const { objectFrames, validActionBindings } = require('../dist/node/shared/object-animation');
  const project = characterAnimation();
  const model = project.modeling.objects.find(model => model.actions?.length);
  const source = { ...model.actions[0], durationMs: 400, channels: [{ part: 'chest', keys: [0, 100, 200, 300, 400].map(key) }] };
  model.actions = [source];
  const a = { id: 'a', actionId: source.id, startMs: 1000, durationMs: 100, playbackRate: 2, sourceWindow: { start: 0.25, end: 0.75 } };
  const b = { ...a, id: 'b', startMs: 1100 };
  assert.deepEqual(actionKeyTimes(a, source).map(k => k.time), [1000, 1050, 1100]);
  const moved = editActionKey(a, source, 200, 1060);
  assert.equal(editActionKey(moved, source, 220, 1100), moved, 'Moving onto an occupied pose preserves both markers');
  const recorded = editActionKey(moved, source, undefined, 1030);
  const edited = editActionKey(recorded, source, 300);
  project.cinematography.objects = [{ id: model.objectId, keys: [], clips: [edited, b] }];
  assert.ok(validActionBindings(project));
  const loaded = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
  assert.deepEqual(loaded.cinematography.objects[0].clips, JSON.parse(JSON.stringify([edited, b])));
  assert.deepEqual(actionKeyTimes(edited, source).map(k => k.time), [1000, 1030, 1060]);
  assert.deepEqual(actionKeyTimes(b, source).map(k => k.time), [1100, 1150, 1200]);
  const pose = time => objectFrames(loaded.cinematography.objects, time, loaded.modeling.objects).find(f => f.part === 'chest').position;
  assert.deepEqual(pose(1060), position(200));
  assert.deepEqual(pose(1150), position(200));
  assert.notDeepEqual(pose(1050), pose(1150));
});

test('shortening a light clip preserves normalized keys even when the resulting clip is one millisecond', () => {
  const { lightMotionMarkers } = require('../dist/node/shared/light-motion-keys');
  const box = lamp('lamp');
  const keys = [0, .501, .504, 1].map(at => ({ at, position: [at, 1, 0] }));
  box.positionKeys[1].motionKeys = keys;
  const edit = lightClipEdit([box], [{ id: 'lamp', startMs: 0 }], lightIntervals(box)[0]);
  assert.equal(edit.bounds.minDuration, 1);
  const [trimmed] = edit.apply({ startMs: 0, durationMs: 1 }, 'right');
  assert.deepEqual(lightMotionMarkers(trimmed).filter(k => k.start === 0).map(k => k.time), keys.map(k => k.at));
  assert.deepEqual(trimmed.positionKeys[1].motionKeys, keys);
});

test('inserting or recording a light clip preserves existing property keys at the cut and in the gap', () => {
  const { insertLightInterval, recordStandaloneLightKey } = require('../dist/node/shared/light-timeline-edit');
  const { lightOwner } = require('../dist/node/shared/light-key-timing');
  const box = lamp('lamp');
  box.positionKeys = box.positionKeys.slice(0, 2);
  box.animation = { intensity: [100, 160, 200].map(time => ({ time, value: 2 })) };
  const inserted = insertLightInterval(box, { startMs: 100, durationMs: 100 }, position(100), position(200));
  const project = characterAnimation();
  project.modeling.softboxes = [inserted];
  const [restored] = decodeScene(JSON.parse(JSON.stringify(encodeScene(project)))).modeling.softboxes;
  assert.deepEqual(restored.animation.intensity.map(k => lightOwner(restored, k)), [0, undefined, undefined]);
  const noPath = { ...box, positionKeys: [box.positionKeys[1]] };
  const recorded = recordStandaloneLightKey(noPath, 200, position(200));
  assert.deepEqual(recorded.animation.intensity.map(k => lightOwner(recorded, k)), [undefined, undefined, undefined]);
});

test('recording and deleting a model trajectory endpoint leaves a coincident standalone key intact', () => {
  const { toggleCharacterKey } = require('../dist/node/shared/character-motion-edit');
  for (const id of ['actor', 'prop']) {
    const segment = { id: 'path', startMs: 0, durationMs: 100, keys: [key(0), key(100)] };
    const root = { id, keys: [], segments: [segment], pendingPositionKeys: [key(100)] };
    assert.equal(toggleCharacterKey(root, [segment], key(100), 'new', segment.id, true, true).track, root);
    const removed = toggleCharacterKey(root, [segment], key(100), 'new', segment.id, true).track;
    assert.deepEqual(removed.segments[0].keys.map(k => k.time), [0]);
    assert.deepEqual(removed.pendingPositionKeys, root.pendingPositionKeys);
    const independent = toggleCharacterKey(root, [segment], key(100), 'new', undefined, true).track;
    assert.deepEqual(independent.segments, root.segments);
    assert.deepEqual(independent.pendingPositionKeys, []);
  }
});

test('editing legacy prop rotation preserves the earlier pose and samples an intermediate rotation', () => {
  const { editPropKey } = require('../dist/node/shared/prop-keyframes');
  const { objectFrames } = require('../dist/node/shared/object-animation');
  const root = { id: 'prop', keys: [key(0), key(1000)] };
  const { track } = editPropKey(root, { ...key(1000), rotation: [0, 90, 0] },
    { edit: 'write', channel: 'rotation' });
  assert.deepEqual(track.segments[0].rotationKeys, [
    { time: 0, rotation: [0, 0, 0] },
    { time: 1000, rotation: [0, 90, 0] }
  ]);
  const [middle] = objectFrames([track], 500);
  assert.deepEqual(middle.position, position(500));
  assert.ok(Math.abs(middle.rotation[1] - 45) < 1e-6);
});

test('key snapping retains a fractional playhead while integer clip edits get a writable guide', () => {
  const { snappedTimelineTime } = require('../dist/node/shared/timeline-span');
  const at = 299 / 3;
  assert.deepEqual(snappedTimelineTime(98, [0, at, 100], 6, true), { time: at, guide: at });
  assert.deepEqual(snappedTimelineTime(98, [0, at, 100], 6, false), { time: 100, guide: 100 });
  assert.deepEqual(snappedTimelineTime(202.8, [0, at, 100], 6, true), { time: 203, guide: undefined });
});
