const assert = require('node:assert/strict');
const { test } = require('node:test');
const { editStationPose, recordShotPosition, recordShotPositions, translateShot, translateView } = require('../dist/node/shared/station-edit');
const { orientation, withCameraRoll, withEye } = require('../dist/node/shared/camera-geometry');
const { bakeShot, eye, sampleRange } = require('../dist/node/shared/camera-sequence');
const { sampleShot, shotRanges } = require('../dist/node/shared/cinematography');
const { cameraDisplayPath, cameraPathInsertion } = require('../dist/node/shared/camera-path-display');
const { withCameraColors } = require('../dist/node/shared/camera-palette');
const { stationEndpoints } = require('../dist/node/shared/station-timing');
const { cinematography } = require('../dist/node/runtime/edit');

const base = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 3, fov: 45 };
const camera = { id: 'camera', name: 'A', view: base };
const targets = () => undefined;
const clip = { id: 'move', cameraId: 'camera', durationMs: 1000, motion: 'keyframes', keys: [], groupId: 'g' };
const point = (x, z = 0) => ({ ...base, target: [x, 0, z] });
const close = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} vs ${b}`));

test('fixed shots and adjoining motion clips share station numbers', () => {
  const track = shotRanges([
    { ...clip, id: 'first', motion: 'hold' },
    clip,
    { ...clip, id: 'middle', motion: 'hold' },
    { ...clip, id: 'next' },
    { ...clip, id: 'separate', groupId: 'other', motion: 'hold' }
  ]);
  const stations = stationEndpoints(track);
  const numbers = track.map(range => {
    const { start, end } = stations.get(range);
    return end ? [start.number, end.number] : [start.number];
  });
  assert.deepEqual(numbers, [[1], [1, 2], [2], [2, 3], [1]]);
});

function polylineDistance(path, point) {
  const { Vec3: Vector3 } = require('../dist/node/shared/spatial-math');
  const p = new Vector3(...point);
  return Math.min(
    ...path.slice(1).map((b, i) => {
      const a = new Vector3(...path[i]),
        delta = new Vector3(...b).sub(a);
      const u = Math.max(0, Math.min(1, p.clone().sub(a).dot(delta) / (delta.lengthSq() || 1)));
      return p.distance(a.addScaled(delta, u));
    })
  );
}

test('dragging a station updates both sides of its hold while preserving a cut and another camera', () => {
  const ranges = shotRanges([
    {
      ...clip,
      keys: [
        { at: 0, view: base },
        { at: 1, view: point(1) }
      ]
    },
    { ...clip, id: 'hold', motion: 'hold', view: point(1) },
    {
      ...clip,
      id: 'next',
      keys: [
        { at: 0, view: point(1) },
        { at: 1, view: point(2) }
      ]
    },
    { ...clip, id: 'cut', groupId: 'other', startMs: 2000, keys: [] },
    { ...clip, id: 'another', cameraId: 'other', startMs: 2000, keys: [] }
  ]);
  const edited = new Map(editStationPose(ranges, ranges[0], 1, point(9), camera, targets).map((s) => [s.id, s]));
  assert.deepEqual(edited.get('move').keys[1].view, point(9));
  assert.deepEqual(edited.get('hold').view, point(9));
  assert.deepEqual(edited.get('next').keys[0].view, point(9));
  assert.deepEqual(edited.get('next').keys[1].view, point(2));
  for (const id of ['cut', 'another']) assert.equal(edited.get(id), ranges.find((r) => r.shot.id === id).shot);
});

test('moving a station on a procedural shot preserves its live object gaze', () => {
  const lookAt = 'subject';
  const gaze = { mode: 'local', point: [0.2, 0.3, -0.4] };
  const movedBy = [0.8, 0.3, -0.2];
  const lookup = Object.assign(() => undefined, {
    point: (id, time, localPoint) => id === lookAt ? [localPoint[0] + time / 1000, localPoint[1], localPoint[2]] : undefined
  });
  const track = shotRanges([{ ...clip, motion: 'push', lookAt, gaze }]);
  const at = 0.5;
  const time = at * clip.durationMs;
  const original = sampleRange(track[0], track, base, time, lookup);
  const moved = translateView(original, [0, 0, 0], movedBy);
  const [edited] = editStationPose(track, track[0], at, moved, camera, lookup);
  const next = shotRanges([edited]);
  assert.equal(edited.lookAt, lookAt);
  assert.deepEqual(edited.gaze, gaze);
  const sampled = sampleRange(next[0], next, base, time, lookup);
  close(eye(sampled), eye(moved));
  close(sampled.target, lookup.point(lookAt, time, gaze.point));
  close(sampleRange(next[0], next, base, 800, lookup).target, lookup.point(lookAt, 800, gaze.point));
});

test('recording a camera position in a hold adds a key at the playhead and replaces it on a second recording', () => {
  const [range] = shotRanges([{ ...clip, startMs: 200, motion: 'hold', view: base }]);
  const record = (item, position) => recordShotPosition(item, 0.4,
    withEye({ ...base, yaw: 40, pitch: 10, fov: 20 }, position), camera, targets);
  const first = record(range, [1, 2, 3]);
  const second = record({ ...range, shot: first }, [2, 3, 4]);
  assert.deepEqual(second.keys.map(key => key.at), [0, 0.4]);
  assert.deepEqual(second.keys[0], first.keys[0]);
  const track = shotRanges([second]);
  const sampled = sampleRange(track[0], track, base, 600, targets);
  close(eye(sampled), [2, 3, 4]);
  assert.deepEqual([sampled.yaw, sampled.pitch, sampled.fov], [base.yaw, base.pitch, base.fov]);
});

test('applying framing updates inspector angle keys so they cannot override the preview on save', () => {
  const [range] = shotRanges([{ ...clip, gaze: { mode: 'free' },
    keys: [{ at: 0, view: base }, { at: 1, view: point(1) }],
    parameterKeys: [{ at: 0.5, yaw: -70, pitch: -30 }],
    framingKeys: [{ at: 0.5, fov: 38 }]
  }]);
  const preview = withEye(withCameraRoll({ ...base, yaw: 31, pitch: 16 }, -14), [4, 3, 2]);
  const track = shotRanges(recordShotPositions([range], range, 0.5, preview, camera, targets));
  const sampled = sampleRange(track[0], track, base, 500, targets);
  close(eye(sampled), eye(preview));
  assert.ok(Math.abs(orientation(sampled).dot(orientation(preview))) > 1 - 1e-9);
  assert.ok(Math.abs(sampled.fov - 38) < 1e-9);
});

test('taking a new framing key at an uneven time keeps position and gaze velocity continuous', () => {
  const gaze = { mode: 'world', point: [0, 1, 0] };
  const [range] = shotRanges([{ ...clip, pathMode: 'curve', gaze,
    keys: [{ at: 0, view: withEye(base, [3, 1, 4]) }, { at: 1, view: withEye(base, [1, 2, -4]) }]
  }]);
  const time = 230;
  const adjusted = withEye(base, [3.2, 1.5, 2]);
  const track = shotRanges(recordShotPositions([range], range, time / clip.durationMs, adjusted, camera, targets));
  const read = ms => sampleRange(track[0], track, base, ms, targets);
  const k = read(time), a = read(time - 0.01), b = read(time + 0.01);
  close(eye(k), eye(adjusted));
  close(eye(k).map((n, i) => n - eye(a)[i]), eye(b).map((n, i) => n - eye(k)[i]));
  assert.ok(Math.abs((k.yaw - a.yaw) - (b.yaw - k.yaw)) < 1e-6);
  close(eye(read(1000)), eye(range.shot.keys.at(-1).view));
});

test('saving keyboard translation on a gaze-bound shot preserves the composition after key release', () => {
  const { cameraBasis } = require('../dist/node/shared/editor-framing');
  const { sceneTargets } = require('../dist/node/shared/camera-sequence');
  const gaze = { mode: 'local', point: [0.5, 0.25, -0.3] };
  const subject = { objectId: 'subject', name: 'Subject', size: [2, 1, 1], position: [1, 2, -3], rotation: [0, 26, 0] };
  const lookup = sceneTargets({ boxes: [subject] });
  const read = (track, ms) => sampleRange(track[0], track, camera.view, ms, lookup);
  const time = 400;
  for (const preserveComposition of [false, true]) {
    const original = shotRanges([{ ...clip, pathMode: 'curve', lookAt: subject.objectId, gaze, preserveComposition,
      keys: [{ at: 0, view: point(0) }, { at: 1, view: point(3) }]
    }]);
    const [range] = original;
    const before = read(original, time);
    const { forward, right } = cameraBasis(before);
    const axes = [forward.toArray(), forward.clone().mulScalar(-1).toArray(), right.toArray(),
      right.clone().mulScalar(-1).toArray(), [0, 1, 0], [0, -1, 0]];
    for (const direction of axes) {
      const moved = translateView(before, [0, 0, 0], direction.map(value => value * 0.3));
      const shots = recordShotPositions(original, range, time / clip.durationMs, moved, camera, lookup, true);
      const track = shotRanges(cinematography.parse({ cameras: [camera], shots }).shots);
      const saved = read(track, time);
      close(eye(saved), eye(moved));
      assert.ok(Math.abs(orientation(saved).dot(orientation(moved))) > 1 - 1e-9);
      assert.deepEqual(track[0].shot.gaze, gaze);
      const next = read(track, time + 1);
      assert.ok(Math.abs(orientation(saved).dot(orientation(next))) > 1 - 1e-5);
      close(read(track, 1000).target, read(original, 1000).target);
    }
  }
});

test('framing offers to detach only when the bound shot overrides the requested framing', t => {
  const { planFramingKey } = require('../dist/node/shared/framing-key-edit');
  const { sceneTargets } = require('../dist/node/shared/camera-sequence');
  const view = { ...base, distance: 8, fov: 32 };
  const owner = { ...camera, view, aspect: 16 / 9 };
  const lookup = sceneTargets({ boxes: [{ objectId: 'actor', name: 'Actor', size: [2, 2, 2], position: [0, 0, 0] }] });
  const tracked = { ...clip, id: 'tracked', durationMs: 1700, pathMode: 'curve', lookAt: 'actor',
    keys: [{ at: 0, view }, { at: 1, view }] };
  const fitting = { ...tracked, framingTemplate: { subjectAreaRatio: 0.4, subjectTopOffsetRatio: 0.1,
    subjectCenterXRatio: 0.5, startHfov: 38, endHfov: 38 } };
  const time = 800;
  const plan = (shot, position) => {
    const other = { ...tracked, id: 'other', startMs: 1800 };
    const sequence = { cameras: [owner], shots: [shot, other] };
    const ranges = shotRanges(sequence.shots);
    const current = sampleRange(ranges[0], ranges, view, time, lookup, owner.aspect);
    const requested = withEye(current, position);
    return { result: planFramingKey(sequence, ranges, owner, ranges[0], time, requested, lookup, () => 'new'),
      requested, other };
  };
  for (const shot of [tracked, { ...tracked, lookAt: undefined }, { ...tracked, lookAt: 'missing' }, fitting]) {
    const { result } = plan(shot, [3, 2, 10]);
    assert.equal(result.kind, 'save');
    assert.equal(result.sequence.shots[0].lookAt, shot.lookAt);
  }
  assert.equal(plan({ ...fitting, sourceLocked: true }, [0, 0, 0.1]).result, undefined);

  // The template reports its unsatisfied lens limits when it enters the target.
  t.mock.method(console, 'warn', () => {});
  const { result, requested, other } = plan(fitting, [0, 0, 0.1]);
  assert.equal(result.kind, 'gaze-conflict');
  assert.equal(fitting.lookAt, 'actor');
  assert.equal(result.unbound.shots[0].lookAt, undefined);
  assert.equal(result.unbound.shots[0].gaze.mode, 'free');
  assert.equal(result.unbound.shots[1], other);
  const saved = shotRanges(cinematography.parse(result.unbound).shots);
  const sampled = sampleRange(saved[0], saved, view, time, lookup, owner.aspect);
  close(eye(sampled), eye(requested));
  assert.ok(Math.abs(orientation(sampled).dot(orientation(requested))) > 1 - 1e-9);
  assert.ok(Math.abs(sampled.fov - requested.fov) < 1e-6);
});

test('editing a baked pose smoothly rebuilds the following rotation through the next authored key', () => {
  const keys = Array.from({ length: 101 }, (_, index) => ({
    at: index / 100,
    generated: ![0, 25, 50, 75, 100].includes(index),
    view: { ...point(index / 25), yaw: index / 10, fov: 40 + index / 10 }
  }));
  const [range] = shotRanges([{ ...clip, gaze: { mode: 'free' }, pathMode: 'curve', bakedAspect: 16 / 9, keys }]);
  const preview = { ...keys[50].view, yaw: 35 };
  const track = shotRanges(recordShotPositions([range], range, 0.5, preview, camera, targets));
  const read = ms => sampleRange(track[0], track, base, ms, targets);
  assert.ok(Math.abs(read(500).yaw - 35) < 1e-6);
  assert.ok(read(510).yaw > 34, 'the next baked frame must follow the edit');
  for (let ms = 510; ms <= 750; ms += 10) {
    assert.ok(read(ms).yaw <= read(ms - 10).yaw);
    assert.ok(Math.abs(read(ms).fov - (40 + ms / 100)) < 1e-6);
  }
  assert.deepEqual(track[0].shot.keys[75], keys[75]);
  assert.deepEqual(track[0].shot.keys[76], keys[76]);
  assert.ok(Math.abs(read(750).yaw - 7.5) < 1e-6);
});

test('deleting an interior framing-preview pose removes its baked motion while preserving the remaining anchors and lens', () => {
  const { removeKeyframe } = require('../dist/node/shared/clip-edit');
  const { canDeleteFramingShotKey, canDeleteFramingPendingKey } = require('../dist/node/shared/framing-key-edit');
  const keys = Array.from({ length: 11 }, (_, i) => ({
    at: i / 10, generated: ![0, 5, 10].includes(i),
    view: withEye({ ...base, yaw: 40 - 8 * Math.abs(i - 5), fov: 40 + i }, [i / 10, 1, 5])
  }));
  keys[5].view = withEye(keys[5].view, [0.5, 3, 5]);
  const shot = { ...clip, startMs: 0, gaze: { mode: 'free' }, pathMode: 'curve', bakedAspect: 16 / 9,
    keys, framingKeys: [{ at: 0.5, fov: 45 }] };
  for (const at of [0, 1]) assert.equal(canDeleteFramingShotKey(shot, at), false);
  assert.equal(canDeleteFramingShotKey(shot, 0.5), true);
  assert.equal(canDeleteFramingShotKey({ ...shot, sourceLocked: true }, 0.5), false);
  const pendingOwner = { ...camera, pending: [1100, 1300, 1500].map(time => ({ time, motion: base })) };
  assert.equal(canDeleteFramingPendingKey(pendingOwner, [], 1100), false);
  assert.equal(canDeleteFramingPendingKey(pendingOwner, [], 1300), true);
  assert.equal(canDeleteFramingPendingKey(pendingOwner, shotRanges([shot]), 1100), true);
  assert.equal(canDeleteFramingPendingKey(pendingOwner, shotRanges([shot]), 1500), false);

  const track = shotRanges(removeKeyframe([shot], shot.id, 'motion', 0.5));
  const updated = track[0].shot;
  assert.deepEqual(updated.keys.filter(key => !key.generated), [keys[0], keys[10]]);
  assert.deepEqual(updated.framingKeys, shot.framingKeys);
  const read = ms => sampleRange(track[0], track, base, ms, targets);
  for (const ms of [0, 490, 500, 510, 1000]) {
    close(eye(read(ms)), [ms / 1000, 1, 5]);
    assert.ok(Math.abs(read(ms).yaw) < 1e-6);
  }
  assert.ok(Math.abs(read(500).fov - 45) < 1e-6);
});

test('recording a shared free-camera pose updates the next clip at the seam', () => {
  const makeShot = (id, from, to) => ({ ...clip, id, pathMode: 'curve', gaze: { mode: 'free' },
    keys: [{ at: 0, view: from }, { at: 1, view: to }] });
  const track = shotRanges([makeShot('first', point(0), point(1)), makeShot('next', point(1), point(2))]);
  const preview = withEye({ ...base, yaw: 28 }, [1, 2, 3]);
  const updated = shotRanges(recordShotPositions(track, track[0], 1, preview, camera, targets));
  const read = (index, ms) => sampleRange(updated[index], updated, base, ms, targets);
  assert.ok(Math.abs(orientation(read(0, 1000)).dot(orientation(read(1, 1000)))) > 1 - 1e-9);
  assert.ok(Math.abs(read(1, 1010).yaw - read(1, 1000).yaw) < 0.02);
  assert.equal(read(1, 2000).yaw, base.yaw);
});

test('recorded positions shape baked paths independently of the original lens samples', () => {
  const source = shotRanges([{ ...clip, motion: 'orbit-left' }]);
  const baked = bakeShot(source[0], source, base, targets);
  for (const pathMode of [undefined, 'linear']) {
    const [range] = shotRanges([{ ...baked, pathMode }]);
    const recorded = recordShotPosition(range, 0.5, point(-1, 2), camera, targets);
    const track = shotRanges([recorded]);
    const sample = ms => sampleRange(track[0], track, base, ms, targets);
    const before = eye(sample(499.9)), center = eye(sample(500)), after = eye(sample(500.1));
    close(center, eye(point(-1, 2)));
    const incoming = center.map((v, axis) => v - before[axis]);
    const outgoing = after.map((v, axis) => v - center[axis]);
    const alignment = incoming.reduce((sum, v, axis) => sum + v * outgoing[axis], 0) /
      (Math.hypot(...incoming) * Math.hypot(...outgoing));
    assert.equal(recorded.pathMode, pathMode ?? 'curve');
    if (pathMode) assert.ok(alignment < 0.99);
    else assert.ok(alignment > 0.999);
    assert.ok(Math.abs(sample(300).fov - sampleRange(range, [range], base, 300, targets).fov) < 1e-9);
  }
});

test('recording a shared station keeps adjoining bound shots connected through the key', () => {
  const shot = (id, from, to, groupId = clip.groupId) => ({ ...clip, id, groupId, pathMode: 'curve', lookAt: 'actor',
    keys: [{ at: 0, view: from }, { at: 1, view: to }] });
  const ranges = shotRanges([shot('left', point(-3), point(0)), shot('right', point(0.3), point(5, 1)),
    shot('cut', point(0), point(1), 'cut')]);
  const lookup = id => id === 'actor' ? [0, 0, -2] : undefined;
  const edited = recordShotPositions(ranges, ranges[0], 1, point(1, 2), camera, lookup);
  assert.equal(edited[2], ranges[2].shot);
  const track = shotRanges(edited);
  const sample = (index, ms) => sampleRange(track[index], track, base, ms, lookup);
  const left = sample(0, 1000), right = sample(1, 1000);
  close(eye(left), eye(point(1, 2)));
  close(eye(right), eye(left));
  assert.deepEqual(left.target, right.target);
  const position = eye(left);
  const before = eye(sample(0, 999.9)), after = eye(sample(1, 1000.1));
  const incoming = position.map((v, axis) => v - before[axis]), outgoing = after.map((v, axis) => v - position[axis]);
  const dot = incoming.reduce((sum, v, axis) => sum + v * outgoing[axis], 0);
  assert.ok(dot / (Math.hypot(...incoming) * Math.hypot(...outgoing)) > 0.999);
});

test('dragging a baked motion key bends the path between authored neighbours and keeps lens samples', () => {
  const ranges = shotRanges([{ ...clip, motion: 'orbit-left' }]);
  const baked = bakeShot(ranges[0], ranges, base, targets, 16 / 9);
  const middle = baked.keys.find((k) => k.at === 0.5);
  middle.generated = false;
  const track = shotRanges([baked]);
  const moved = translateView(middle.view, [0, 0, 0], [0.8, 0.3, 0]);
  const [edited] = editStationPose(track, track[0], 0.5, moved, camera, targets);
  const next = shotRanges([edited]);
  close(eye(sampleRange(next[0], next, base, 500, targets)), eye(moved));
  close(eye(sampleRange(next[0], next, base, 0, targets)), eye(baked.keys[0].view));
  close(eye(sampleRange(next[0], next, base, 1000, targets)), eye(baked.keys.at(-1).view));
  assert.ok(edited.keys.every((k) => !k.generated || k.positionKey === false));
  assert.equal(edited.keys.length, baked.keys.length);
  assert.ok(baked.keys.some((k) => k.generated && k.positionKey));
});

test('a path drag translates camera positions and gaze together without changing timing or relative tangents', () => {
  const shot = {
    ...clip,
    keys: [
      { at: 0, view: base, outgoing: [1, 0, 0] },
      { at: 1, view: point(2) }
    ],
    parameterKeys: [{ at: 0.5, x: 3 }]
  };
  const moved = translateShot(shot, base, [8, 2, 3], [10, 3, 7]);
  const before = shotRanges([shot]),
    after = shotRanges([moved]);
  for (const t of [0, 250, 500, 750, 1000]) {
    const source = sampleRange(before[0], before, base, t, targets);
    const expected = translateView(source, [0, 0, 0], [2, 1, 4]);
    const actual = sampleRange(after[0], after, base, t, targets);
    close(eye(actual), eye(expected));
    close(actual.target, expected.target);
  }
  assert.deepEqual(moved.keys[0].outgoing, shot.keys[0].outgoing);
});

test('old projects acquire stable camera colors through a save, reorder and additional cameras', () => {
  const original = [camera, { ...camera, id: 'second', colorSlot: 0 }];
  const cameras = withCameraColors(original);
  assert.deepEqual(
    cameras.map((c) => c.colorSlot),
    [1, 0]
  );
  const saved = cinematography.parse({ cameras, shots: [] }).cameras.reverse();
  assert.deepEqual(
    withCameraColors([...saved, { ...camera, id: 'new' }]).map((c) => c.colorSlot),
    [0, 1, 2]
  );
  assert.equal(original[0].colorSlot, undefined);
});

test('display and picking share the sampled path, keeping reversals and separate cuts', () => {
  const track = shotRanges([
    {
      ...clip,
      keys: [
        { at: 0, view: base },
        { at: 0.5, view: point(2) },
        { at: 1, view: base }
      ]
    },
    { ...clip, id: 'hold', view: point(8), motion: 'hold' }
  ]);
  const path = cameraDisplayPath(track[0], track, camera, targets);
  assert.deepEqual(path, [eye(base), eye(point(2)), eye(base)]);
  assert.equal(cameraDisplayPath(track[0], track, camera, targets), path);
  assert.deepEqual(cameraDisplayPath(track[1], track, camera, targets), [eye(point(8))]);
});

for (const path of ['semicircle', 's-curve']) {
  test(`the saved ${path} preset curves through its editable keys in playback and the viewport`, () => {
    const template = { ...clip, motion: 'hold', view: base, path };
    const keys = [0, 0.25, 0.5, 0.75, 1].map((at) => ({ at, view: sampleShot(template, base, at) }));
    const saved = cinematography.parse({ cameras: [camera], shots: [{ ...template, motion: 'keyframes', keys }] });
    const track = shotRanges(saved.shots);
    const sample = (t) => eye(sampleRange(track[0], track, base, t * clip.durationMs, targets));
    const display = cameraDisplayPath(track[0], track, camera, targets);
    keys.forEach((k) => close(sample(k.at), eye(k.view)));
    for (let i = 1; i < keys.length; i++) {
      const a = eye(keys[i - 1].view),
        b = eye(keys[i].view);
      const midpoint = sample((keys[i - 1].at + keys[i].at) / 2);
      const chordError = Math.hypot(...midpoint.map((v, j) => v - (a[j] + b[j]) / 2));
      assert.ok(chordError > 0.01, `segment ${i} must curve between its keys, deviation ${chordError}`);
      assert.ok(
        polylineDistance(display, midpoint) <= 0.0001,
        'guide follows playback within the 0.1 mm display tolerance'
      );
    }
    for (const { at } of keys.slice(1, -1)) {
      const left = sample(at - 0.0001),
        middle = sample(at),
        right = sample(at + 0.0001);
      const incoming = middle.map((v, j) => v - left[j]),
        outgoing = right.map((v, j) => v - middle[j]);
      const cosine =
        incoming.reduce((sum, v, j) => sum + v * outgoing[j], 0) / (Math.hypot(...incoming) * Math.hypot(...outgoing));
      assert.ok(cosine > 0.999, `camera must pass smoothly through key ${at}`);
    }
    const moved = translateView(keys[2].view, [0, 0, 0], [0, 1, 0]);
    const revised = shotRanges(editStationPose(track, track[0], 0.5, moved, camera, targets));
    close(eye(sampleRange(revised[0], revised, base, 500, targets)), eye(moved));
    assert.ok(eye(sampleRange(revised[0], revised, base, 375, targets))[1] > 0);
  });
}

test('group curves use adjacent station positions across a hold and refresh the adjacent guide after a drag', () => {
  const views = [point(-2, 1), point(0, 0), point(2, 1)];
  const move = (id, a, b) => ({
    ...clip,
    id,
    keys: [
      { at: 0, view: a },
      { at: 1, view: b }
    ]
  });
  const shots = [
    move('before', views[0], views[1]),
    { ...clip, id: 'hold', motion: 'hold', view: views[1] },
    move('after', views[1], views[2])
  ];
  const track = shotRanges(shots);
  const continuous = { ...clip, keys: views.map((view, i) => ({ at: i / 2, view })) };
  for (const t of [0, 0.1, 0.5, 0.9, 1]) {
    close(eye(sampleRange(track[0], track, base, 1000 * t, targets)), eye(sampleShot(continuous, base, (t + t * t * (1 - t)) / 2)));
    close(eye(sampleRange(track[1], track, base, 1000 + 1000 * t, targets)), eye(views[1]));
    close(
      eye(sampleRange(track[2], track, base, 2000 + 1000 * t, targets)),
      eye(sampleShot(continuous, base, (1 + t * t * (2 - t)) / 2))
    );
  }
  const previous = cameraDisplayPath(track[0], track, camera, targets);
  const edited = shotRanges(editStationPose(track, track[2], 1, point(2, 3), camera, targets));
  assert.equal(edited[0].shot, track[0].shot);
  assert.notDeepEqual(cameraDisplayPath(edited[0], edited, camera, targets), previous);
  for (const last of [
    { ...shots[2], groupId: 'cut' },
    { ...shots[2], startMs: 3000 }
  ]) {
    const cut = shotRanges([...shots.slice(0, 2), last]);
    close(eye(sampleRange(cut[0], cut, base, 500, targets)), eye(point(-0.75, 0.375)));
  }
});

test('linear mode and curve insertion survive saving with unequal key intervals', () => {
  const keys = [
    { at: 0, view: point(0) },
    { at: 0.01, view: point(1, 1) },
    { at: 1, view: point(3) }
  ];
  const saved = cinematography.parse({ cameras: [camera], shots: [{ ...clip, keys, pathMode: 'linear' }] });
  const track = shotRanges(saved.shots);
  const line = cameraDisplayPath(track[0], track, camera, targets);
  assert.deepEqual(
    line,
    keys.map((k) => eye(k.view))
  );
  const position = eye(point(0.3, 0.3));
  const at = cameraPathInsertion(track[0].shot, line, 0, position);
  assert.equal(at, 0.003);
  assert.equal(cameraPathInsertion(track[0].shot, line, 0, line[0]), undefined);
  const edited = shotRanges(editStationPose(track, track[0], at, point(0.3, 0.3), camera, targets));
  close(eye(sampleRange(edited[0], edited, base, 3, targets)), position);
  const curved = shotRanges([{ ...track[0].shot, pathMode: 'curve' }]);
  const guide = cameraDisplayPath(curved[0], curved, camera, targets);
  for (let i = 1; i < 10; i++)
    assert.ok(polylineDistance(guide, eye(sampleRange(curved[0], curved, base, i, targets))) <= 0.00015);
  assert.ok(guide.length > 3);
});

test('explicit path modes keep independent lens samples and use inspector position knots', () => {
  const keys = [
    { at: 0, view: point(0) },
    { at: 0.25, generated: true, positionKey: false, view: { ...point(8), fov: 57 } },
    { at: 0.5, view: point(1, 2) },
    { at: 1, view: point(4) }
  ];
  const track = shotRanges([{ ...clip, bakedAspect: 1, keys, pathMode: 'linear' }]);
  const pose = sampleRange(track[0], track, base, 250, targets, 1);
  close(eye(pose), eye(point(0.5, 1)));
  assert.ok(Math.abs(pose.fov - 57) < 1e-9);
  const axes = shotRanges([
    {
      ...clip,
      keys: [keys[0], keys[3]],
      pathMode: 'curve',
      parameterKeys: [
        { at: 0, y: 0 },
        { at: 0.3, y: 5 },
        { at: 1, y: 0 }
      ]
    }
  ]);
  const p = eye(sampleRange(axes[0], axes, base, 300, targets));
  assert.equal(p[1], 5);
  const guide = cameraDisplayPath(axes[0], axes, camera, targets);
  assert.ok(guide.some((v) => Math.abs(v[1] - 5) < 1e-9));
  assert.ok(polylineDistance(guide, eye(sampleRange(axes[0], axes, base, 450, targets))) <= 0.00015);
});

test('a three-station push and a fixed-target orbit pass their middle key with continuous velocity', () => {
  const frameMs = 1000 / 30;
  const difference = (a, b) => a.map((v, i) => v - b[i]);
  for (const orbit of [false, true]) {
    const views = [0, 1, 2].map(i => orbit
      ? { ...base, distance: 5, yaw: [0, 30, 100][i] }
      : point(0, -[0, 1, 5][i]));
    const keys = views.map((view, i) => ({ at: i / 2, view }));
    const track = shotRanges([{ ...clip, durationMs: 4000, keys,
      gaze: orbit ? { mode: 'world', point: base.target } : undefined }]);
    const pose = ms => sampleRange(track[0], track, base, ms, targets);
    for (const key of keys) close(eye(pose(key.at * 4000)), eye(key.view));
    for (const [dt, tolerance] of [[frameMs, 0.07], [0.01, 0.0001]]) {
      const middle = eye(pose(2000));
      const incoming = difference(middle, eye(pose(2000 - dt)));
      const outgoing = difference(eye(pose(2000 + dt)), middle);
      assert.ok(Math.hypot(...difference(incoming, outgoing)) * 1000 / dt < tolerance,
        'world velocity should agree on both sides of the through key');
    }
    if (orbit) {
      // Horizontal pixel offset of a fixed outer landmark [1, 0, 0] in a 1080p image.
      const pixel = ms => {
        const view = pose(ms);
        close(view.target, base.target);
        const yaw = view.yaw * Math.PI / 180;
        return 540 * Math.cos(yaw) / (Math.tan(view.fov * Math.PI / 360) * (view.distance - Math.sin(yaw)));
      };
      assert.ok(Math.abs(pixel(2000 + frameMs) + pixel(2000 - frameMs) - 2 * pixel(2000)) < 0.03,
        'orbit landmark displacement should stay continuous through the station');
    }
  }
});

test('grouped moves share real-time velocity across unequal durations and stop at repeated keys', () => {
  const a = point(0), b = point(1), c = point(5);
  const track = shotRanges([
    { ...clip, keys: [{ at: 0, view: a }, { at: 1, view: b }] },
    { ...clip, id: 'next', durationMs: 3000, keys: [{ at: 0, view: b }, { at: 0.4, view: c }, { at: 1, view: c }] }
  ]);
  const x = (i, ms) => eye(sampleRange(track[i], track, base, ms, targets))[0];
  assert.ok(Math.abs(x(0, 999.9) + x(1, 1000.1) - 2) < 1e-7, 'segments must agree on through velocity');
  assert.ok(5 - x(1, 2199.9) < 1e-7, 'camera must decelerate into an authored stop');
  for (const ms of [2200, 3100, 4000]) assert.equal(x(1, ms), 5);
});

test('automatic pacing redistributes moving stations and preserves a scheduled dwell', () => {
  const { paceCameraShot } = require('../dist/node/shared/camera-pacing');
  const keys = [0, 1, 5, 5, 7].map((x, i) => ({ at: [0, .3, .6, .8, 1][i], view: point(x) }));
  const shot = { ...clip, groupId: undefined, keys };
  const paced = paceCameraShot(shot);
  assert.ok(paced.keys[1].at < .23, 'allocate more of the first moving run to the longer portion');
  assert.deepEqual(paced.keys.slice(2), keys.slice(2), 'the scheduled dwell and ending station keep their times');
  assert.equal(shot.keys[1].at, .3, 'the original key array must remain editable at its authored time');
  const [range] = shotRanges([paced]);
  const sample = at => eye(sampleRange(range, [range], base, at * shot.durationMs, targets));
  for (const key of paced.keys) close(sample(key.at), eye(key.view));
  close(sample(.7), eye(keys[2].view));
  assert.ok(Math.abs(sample(.00001)[0] - sample(0)[0]) < 1e-6, 'automatic paths ease in from rest');
  assert.ok(Math.abs(sample(1)[0] - sample(.99999)[0]) < 1e-6, 'automatic paths ease out to rest');
});

test('independent cameras carry world velocity through a timed Bezier join', () => {
  const handoff = point(4);
  const sequence = cinematography.parse({
    cameras: [camera, { ...camera, id: 'orbit' }],
    shots: [
      { id: 'approach', cameraId: camera.id, durationMs: 4000, motion: 'keyframes', keys: [
        { at: 0, view: point(-4) },
        { at: 0.75, view: point(2) },
        { at: 1, view: handoff, incoming: [-2 / 3, 0, 0] }
      ] },
      { id: 'reveal', cameraId: 'orbit', startMs: 4000, durationMs: 6000, motion: 'keyframes', keys: [
        { at: 0, view: handoff, outgoing: [1, 0, 0] },
        { at: 0.25, view: point(10) },
        { at: 1, view: point(16) }
      ] }
    ]
  });
  const ranges = shotRanges(sequence.shots);
  const sample = (index, time) => sampleRange(ranges[index], ranges, base, time, targets);
  close(eye(sample(0, 4000)), eye(sample(1, 4000)));
  const frameMs = 1000 / 24;
  const before = sample(0, 4000 - frameMs);
  const join = sample(1, 4000);
  const after = sample(1, 4000 + frameMs);
  for (const [a, b] of [[before, join], [join, after]]) {
    const step = eye(b).map((value, i) => value - eye(a)[i]);
    assert.ok(Math.abs(step[0] * 24 - 2) < 0.12, 'The seam must carry the authored 2 m/s at delivery frame rate');
    close(step.slice(1), [0, 0]);
    assert.equal(b.yaw, a.yaw);
    assert.equal(b.fov, a.fov);
  }
});
