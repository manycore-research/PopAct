const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');
const { shotRanges } = require('../dist/node/shared/cinematography');
const {
  constrainCamera,
  eye,
  sampleRange,
  evaluateRange,
  sceneTargets
} = require('../dist/node/shared/camera-sequence');
const { changeFollow } = require('../dist/node/shared/station-edit');
const { detachEditedTransitions } = require('../dist/node/shared/transition-edit');
const { restoreSource } = require('../dist/node/shared/clip-edit');
const { characterTrajectory } = require('../dist/node/shared/character-trajectory');
const { objectFrames, objectPose, actionSourceTime, setObjectKey } = require('../dist/node/shared/object-animation');
const { skeletalTrajectory, movementTrack } = require('../dist/node/shared/skeletal-trajectory');
const { studioCharacter } = require('../dist/node/shared/studio-character');
const { Vec3, Quat } = require('../dist/node/shared/spatial-math');
const { cinematography } = require('../dist/node/runtime/edit');
const { track: convertTrack } = require('../dist/node/runtime/scene-coordinates');

const ref = process.env.LUXREAL_STUDIO_ROOT ?? path.resolve(__dirname, '../../luxreal-3d-studio');
const harnessFile = path.join(ref, 'scripts/test-camera-motion.cjs');
const available = fs.existsSync(harnessFile) && fs.existsSync(path.join(ref, 'node_modules'));
if (available) {
  const harness = new Module(harnessFile, module);
  harness.filename = harnessFile;
  harness.paths = Module._nodeModulePaths(path.dirname(harnessFile));
  harness._compile(fs.readFileSync(harnessFile, 'utf8').split('const tests = [];')[0], harnessFile);
}
const reference = (name) => require(path.join(ref, 'src/app/features/creation-studio', name + '.ts'));
const compare = (name, fn) =>
  test(name, { skip: available ? false : 'Requires a LuxReal Studio development checkout' }, fn);
const vec = ([x, y, z]) => ({ x, y: -z, z: y });
const tuple = (p) => [p.x, p.z, -p.y];
const zero = [0, 0, 0];
const identity = [0, 0, 0, 1];
const view = { target: zero, yaw: 0, pitch: 0, distance: 10, fov: 45, near: 0.1, far: 100 };
const aspect = 16 / 9;
const camera = { id: 'c', name: 'Camera', view, aspect };
const clip = { id: 'a', cameraId: 'c', durationMs: 3000, startMs: 0, motion: 'hold', keys: [], view };
const toPose = (v) => ({
  position: vec(eye(v)),
  lookAt: vec(v.target),
  up: vec(v.up ?? [0, 1, 0]),
  fov: v.fov,
  near: v.near,
  far: v.far
});
const quat = (r) => {
  const q = new Quat().setFromEulerAngles(...r);
  return [q.x, -q.z, q.y, q.w];
};
const none = () => undefined;
function close(actual, expected, tolerance = 1e-7) {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) =>
    assert.ok(Math.abs(v - expected[i]) <= tolerance, 'component ' + i + ' differs: ' + v + ' vs ' + expected[i])
  );
}
function cameraMatch(span, ms, refPose) {
  const actual = sampleRange(span[0], span, view, ms, none, aspect);
  close(
    [...eye(actual), ...actual.target, actual.near, actual.far],
    [...tuple(refPose.position), ...tuple(refPose.lookAt), refPose.near, refPose.far]
  );
  return actual;
}
function channelTrack(channels) {
  return {
    clips: [clip],
    childTracks: Object.entries(channels).map(([name, keys]) => ({
      type: 'camera.' + name,
      keyframes: keys.map(([timeMs, value]) => ({ timeMs, value, clipId: clip.id }))
    }))
  };
}
const position = [
  [0, 0, 0],
  [2, 0, 0],
  [2, 0, 2],
  [4, 0, 2]
];
const keys = position.map((p, i) => ({ time: i * 1000, position: p, rotation: zero }));
const times = [3000, 2999.5, 2250, 2000, 1250, 1000, 357.25, 0];

compare('01 switching and clearing follow preserves the evaluated eye and target', () => {
  const { changeCameraFollow } = reference('camera-motion/constraints');
  const follow = (id, t) => (id === 'first' ? [t * 0.003, 0, 0] : [0, t * 0.001, 2]);
  const prev = { ...clip, follow: { id: 'first', origin: zero } };
  for (const id of ['second', undefined]) {
    const old = {
      version: 1,
      gaze: { mode: 'none' },
      follow: { mode: 'object', objectId: 'first', referenceTimeMs: 0, referencePositionWorldM: vec(zero) }
    };
    const expected = changeCameraFollow(old, id, toPose(view), 1000, (id, t) => ({
      positionWorldM: vec(follow(id, t))
    }));
    const next = changeFollow(prev, view, id, 1000, follow);
    const actual = constrainCamera(next.view, next, 1000, follow);
    close(eye(actual), tuple(expected.basePose.position));
    close(actual.target, tuple(expected.basePose.lookAt));
    if (id) close(next.follow.origin, tuple(expected.constraints.follow.referencePositionWorldM));
  }
});

compare('02 inspector position channels interpolate between their combined spatial knots', () => {
  const { sampleClip } = reference('camera-motion/channels');
  const ranges = shotRanges([
    { ...clip, parameterKeys: keys.map((k) => ({ at: k.time / 3000, x: k.position[0], z: 10 + k.position[2] })) }
  ]);
  const refTrack = channelTrack({
    positionX: keys.map((k) => [k.time, k.position[0]]),
    positionY: keys.map((k) => [k.time, -10 - k.position[2]])
  });
  for (const t of times) cameraMatch(ranges, t, sampleClip(refTrack, clip, t, toPose(view), aspect));
});

compare('03 focus distance moves the focus point with a stationary eye', () => {
  const { sampleClip } = reference('camera-motion/channels');
  const ranges = shotRanges([
    {
      ...clip,
      framingKeys: [
        { at: 0, distance: 10 },
        { at: 1, distance: 4 }
      ]
    }
  ]);
  const refTrack = channelTrack({
    focusDistance: [
      [0, 10],
      [3000, 4]
    ]
  });
  for (const t of times) cameraMatch(ranges, t, sampleClip(refTrack, clip, t, toPose(view), aspect));
});

compare('04 pose clipping planes interpolate and a delayed switch holds its first value', () => {
  const { sampleClip } = reference('camera-motion/channels');
  const ranges = shotRanges([
    {
      ...clip,
      motion: 'keyframes',
      keys: [
        { at: 0, view },
        { at: 1, view: { ...view, near: 0.5, far: 500 } }
      ],
      framingKeys: [
        { at: 0.5, clippingEnabled: false },
        { at: 0.75, clippingEnabled: true }
      ]
    }
  ]);
  const refTrack = channelTrack({
    cameraClippingNear: [
      [0, 0.1],
      [3000, 0.5]
    ],
    cameraFar: [
      [0, 100],
      [3000, 500]
    ],
    cameraClippingEnabled: [
      [1500, 0],
      [2250, 1]
    ]
  });
  for (const t of [...times, 1500, 2249, 1500.5]) {
    const expected = sampleClip(refTrack, clip, t, toPose(view), aspect);
    assert.equal(cameraMatch(ranges, t, expected).clippingEnabled, expected.clippingEnabled);
  }
});

compare('05 close-ups fit the opening, follow an animated head and hold a missing landmark in model space', () => {
  const { openingFramingSequence } = reference('camera-motion/framingSequence');
  const { sampleGenerated } = reference('camera-motion/compiler');
  const { sampleClip, writeSamples } = reference('camera-motion/channels');
  const model = {
    ...studioCharacter('actor', zero, { idle: 'idle', walk: 'walk', wave: 'wave' }),
    rotation: zero,
    objectId: 'actor'
  };
  for (const missing of [false, true]) {
    const parts = missing
      ? model.parts.map((p) => ({
          ...p,
          key: p.key === 'head' ? 'crown' : p.key,
          attachTo: p.attachTo === 'head' ? 'crown' : p.attachTo
        }))
      : model.parts;
    const head = parts.find((p) => p.key === (missing ? 'crown' : 'head'));
    const motion = {
      id: 'actor',
      part: head.key,
      keys: [
        { time: 0, position: head.offset, rotation: zero },
        { time: 600, position: [0.4, head.offset[1] + 0.2, 0.1], rotation: [0, 35, 0] }
      ]
    };
    const target = sceneTargets({
      boxes: [],
      modeling: { objects: [{ ...model, parts }] },
      cinematography: { objects: [motion] }
    });
    const bones = ['head', 'chest'];
    const snapshot = (t) => target.snapshot('actor', t, bones);
    assert.equal(!!snapshot(0).trackingPoint, !missing);
    assert.equal(snapshot(0).framingFallback, missing ? 'missing-bones' : undefined);
    if (!missing) assert.ok(snapshot(600).trackingPoint.x - snapshot(0).trackingPoint.x > 0.3);
    const config = {
      subjectAreaRatio: 0.4,
      subjectTopOffsetRatio: 0.1,
      subjectCenterXRatio: 0.45,
      startHfov: 32,
      endHfov: 37,
      boneNames: bones
    };
    const shot = { ...clip, lookAt: 'actor', durationMs: 600, framingTemplate: config };
    const ranges = shotRanges([shot]);
    const sampler = openingFramingSequence({
      startMs: 0,
      durationMs: 600,
      positionAt: () => vec(eye(view)),
      targetAt: (t, fit = true) => target.snapshot('actor', t, fit ? bones : []),
      fallback: toPose(view),
      recipe: {
        aspect,
        targetObjectId: 'actor',
        template: {
          id: 'a',
          rules: {
            composition: { definition: config },
            shotScale: { definition: config },
            focalLength: { definition: { ...config, mode: 'ZOOM' } }
          }
        }
      }
    });
    const refTrack = { clips: [shot], childTracks: [] };
    writeSamples(refTrack, shot, sampleGenerated(0, 600, sampler), aspect);
    for (const t of [0, 600, 353.7, 20, 200, 520, 0]) {
      for (const [a, b] of [
        [evaluateRange(ranges[0], ranges, view, t, target), sampler(t)],
        [sampleRange(ranges[0], ranges, view, t, target), sampleClip(refTrack, shot, t, toPose(view), aspect)]
      ]) {
        close(
          [...eye(a), ...a.target, ...a.up, a.fov, a.near, a.far],
          [...tuple(b.position), ...tuple(b.lookAt), ...tuple(b.up), b.fov, b.near, b.far]
        );
      }
    }
  }
});

compare(
  '06 moving either adjacent endpoint detaches the pre-edit transition and preserves restoration and locking',
  () => {
    const { CameraMotionService } = reference('camera-motion/service');
    const { compileTransition } = reference('camera-motion/compiler');
    const { sampleClip, writeSamples } = reference('camera-motion/channels');
    const end = { ...view, target: [2, 0, 0] };
    const a = {
      ...clip,
      motion: 'keyframes',
      keys: [
        { at: 0, view },
        { at: 1, view }
      ]
    };
    const b = {
      ...a,
      id: 'b',
      startMs: 4000,
      view: end,
      keys: [
        { at: 0, view: end },
        { at: 1, view: end }
      ]
    };
    const seam = {
      ...clip,
      id: 's',
      startMs: 3000,
      durationMs: 1000,
      transition: { from: 'a', to: 'b', kind: 'continuous' }
    };
    const config = { kind: 'transition', fromSegmentId: 'a', toSegmentId: 'b' };
    for (const [item, at] of [
      [a, 1],
      [b, 0]
    ]) {
      const before = { shots: [a, seam, b], cameras: [camera] };
      const edit = {
        ...item,
        keys: item.keys.map((k) => (k.at === at ? { ...k, view: { ...view, target: [5, 0, 0] } } : k))
      };
      const next = { ...before, shots: before.shots.map((s) => (s === item ? edit : s)) };
      const result = detachEditedTransitions(before, next, none);
      const refSeam = { ...seam, extensions: { cameraMotion: { config } } };
      const track = { objectRef: { id: 'c' }, clips: [a, refSeam, b], childTracks: [] };
      writeSamples(
        track,
        refSeam,
        compileTransition(
          { transitionType: 'CONTINUOUS' },
          3000,
          1000,
          toPose(view),
          toPose(end),
          undefined,
          undefined,
          true
        ),
        aspect
      );
      const service = Object.create(CameraMotionService.prototype);
      service.constraints = () => ({ version: 1, gaze: { mode: 'none' }, follow: { mode: 'none' } });
      service.constraintTargets = () => none;
      service.detachRelatedTransitions(track, item.id, item.startMs + at * item.durationMs);
      const detached = refSeam.extensions.cameraMotion.config;
      assert.equal(detached.kind, 'free');
      assert.equal(result.shots[1].transition, undefined);
      assert.equal(result.shots[1].source.transition.from, detached.transitionSource.data.config.fromSegmentId);
      const spans = shotRanges(result.shots);
      const original = shotRanges(before.shots);
      for (const t of [3000, 3000.5, 3275.5, 3900, 4000]) {
        const actual = sampleRange(spans[1], spans, view, t, none);
        const originalPose = sampleRange(original[1], original, view, t, none);
        close([...eye(actual), ...actual.target], [...eye(originalPose), ...originalPose.target]);
        if (t === 3000 || t === 3275.5 || t === 4000) {
          const expected = sampleClip(track, refSeam, t, toPose(view), aspect);
          close([...eye(actual), ...actual.target], [...tuple(expected.position), ...tuple(expected.lookAt)]);
        }
      }
      assert.deepEqual(restoreSource(spans, spans[1])[1].transition, seam.transition);
      const locked = { ...seam, sourceLocked: true };
      assert.throws(() => detachEditedTransitions({ ...before, shots: [a, locked, b] }, next, none));
      refSeam.sourceLocked = true;
      refSeam.extensions.cameraMotion.config = config;
      assert.throws(() => service.detachRelatedTransitions(track, item.id, item.startMs + at * item.durationMs));
    }
  }
);

compare('07 character templates start along the model forward and manual turns follow the reference curve', () => {
  const { placeMotionTemplate } = reference('motion-trajectory/templatePlacement');
  const { positionAt } = reference('motion-trajectory/curve');
  for (const shape of ['straight', 's-curve', 'semicircle'])
    for (const rotation of [
      [0, 15, 0],
      [10, -90, 20],
      [0, 180, 0]
    ]) {
      const origin = [5, 1, -2],
        forward = new Quat()
          .setFromEulerAngles(...rotation)
          .transformVector(Vec3.BACK)
          .toArray();
      const actual = characterTrajectory('actor', { position: origin, rotation }, shape, 100, 1000);
      const template = {
        durationMs: 1000,
        keys: actual.keys.map((k, i) => {
          const u = i / (actual.keys.length - 1),
            x = shape === 'semicircle' ? 1 - Math.cos(u * Math.PI) : 2 * u;
          const z =
            shape === 'straight' ? 0 : shape === 'semicircle' ? Math.sin(u * Math.PI) : 0.5 * Math.sin(2 * u * Math.PI);
          return { relativeMs: k.time - 100, value: vec([x, 0, z]) };
        })
      };
      const expected = placeMotionTemplate(template, vec(origin), vec(forward));
      actual.keys.forEach((k, i) => close(k.position, tuple(expected[i].value)));
    }
  const motion = { positionKeys: keys.map((k) => ({ timeMs: k.time, value: vec(k.position) })) };
  for (const t of times) close(objectPose({ keys }, t).position, tuple(positionAt(motion, t)));
});

compare('08 movement segments own independent positions, rotations and facing across cuts and gaps', () => {
  const { motionSample } = reference('motion-trajectory/curve');
  for (const startMs of [3000, 3500]) {
    const b = {
      id: 'b',
      startMs,
      durationMs: 1000,
      keys: [
        { time: startMs, position: [10, 1, 2], rotation: zero },
        { time: startMs + 1000, position: [12, 1, 3], rotation: zero }
      ],
      rotationKeys: [
        { time: startMs + 100, rotation: [0, 20, 0] },
        { time: startMs + 900, rotation: [0, 80, 0] }
      ]
    };
    const segments = [{ id: 'a', startMs: 0, durationMs: 3000, keys, facePath: true }, b];
    const track = { id: 'actor', keys: [], segments };
    const state = {
      anchor: { positionWorldM: vec(zero), rotationWorld: identity },
      baseOrientationLocal: identity,
      clips: segments.map((s) => ({
        ...s,
        followMovementDirection: s.facePath,
        positionKeys: s.keys.map((k) => ({ timeMs: k.time, value: vec(k.position) })),
        rotationKeys: s.rotationKeys?.map((k) => ({ timeMs: k.time, value: quat(k.rotation) }))
      }))
    };
    for (const t of [6000, startMs + 500, startMs, startMs - 0.01, 3000, 1000, 0]) {
      const actual = objectPose(track, t),
        expected = motionSample(state, t);
      close(actual.position, tuple(expected.positionWorldM));
      close([Math.abs(quat(actual.rotation).reduce((v, n, i) => v + n * expected.orientation[i], 0))], [1]);
    }
    const edited = setObjectKey([track], 'actor', undefined, startMs, { position: [8, 1, 0], rotation: zero }, 'b')[0];
    assert.equal(edited.segments[0], segments[0]);
    assert.deepEqual(convertTrack(convertTrack(edited, 'save'), 'load'), edited);
    assert.ok(cinematography.safeParse({ cameras: [], shots: [], objects: [edited] }).success);
  }
});

compare('09 sampled hips produce an editable horizontal path and preserve vertical motion in the body', () => {
  const { buildHorizontalTrajectory } = reference('motion-trajectory/horizontalTrajectory');
  const { positionAt } = reference('motion-trajectory/curve');
  const fps = 10,
    durationMs = 1000,
    clip = { id: 'walk', actionId: 'walk', startMs: 100, durationMs, playbackRate: 1 };
  const source = Array.from({ length: 11 }, (_, i) => [
    i * 0.1,
    1 + Math.sin((i * Math.PI) / 5) * 0.2,
    Math.sin((i * Math.PI) / 5) * 0.5
  ]);
  const channel = { part: 'hips', keys: source.map((position, i) => ({ time: i * 100, position, rotation: zero })) };
  for (const rotation of [
    [0, 0, 0],
    [0, 55, 0],
    [20, 40, 10]
  ]) {
    const model = {
      objectId: 'actor',
      parts: [{ key: 'hips' }],
      position: [2, 0, 1],
      rotation,
      actions: [{ id: 'walk', durationMs, channels: [channel] }]
    };
    const turn = new Quat().setFromEulerAngles(...rotation);
    const basis = [Vec3.RIGHT, Vec3.UP, Vec3.BACK].map((axis) => {
      const p = turn.transformVector(axis);
      return [p.x, -p.z, 0];
    });
    const matrices = source.map(([x, y, z]) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z]);
    const expected = buildHorizontalTrajectory(
      { frameCount: 11, tracks: [{ name: 'mixamorig:Hips', matrices }] },
      { durationMs, fps },
      clip,
      vec(model.position),
      { x: basis[0], y: basis[1], z: basis[2], maxKeys: 128, allowStationary: true }
    );
    const segment = skeletalTrajectory(model, clip, model);
    assert.deepEqual(
      segment.keys.map((k) => k.time),
      expected.keys.map((k) => k.timeMs)
    );
    const track = { id: 'actor', keys: [], clips: [clip] };
    assert.equal(movementTrack(track, model).segments[0].id, clip.id);
    for (const t of [100, 160, 325, 600, 949.5, 1100, 1500]) {
      const [root, hips] = objectFrames([track], t, [model]);
      close(root.position, tuple(positionAt({ positionKeys: expected.keys }, t)));
      const local = objectPose({ ...channel, pathMode: 'linear' }, actionSourceTime(clip, durationMs, t)).position;
      const raw = turn.transformVector(new Vec3(...local).sub(new Vec3(...source[0])));
      const remaining = turn.transformVector(new Vec3(...hips.position).sub(new Vec3(...source[0])));
      close(remaining.toArray(), [0, raw.y, 0]);
    }
  }
});

compare('10 action playback, including legacy clips with no speed, uses the source clock', () => {
  const { skeletonFrame } = reference('motion-trajectory/skeletalAnimation');
  for (const playbackRate of [undefined, 0.5, 2.2])
    for (const sourceWindow of [undefined, { start: 0.2, end: 0.65 }]) {
      const clip = { startMs: 100, durationMs: 1000, playbackRate, sourceWindow };
      for (const t of [-100, 100, 350, 600, 1010.25, 2000])
        close([actionSourceTime(clip, 2000, t)], [(1000 * skeletonFrame({ durationMs: 2000, fps: 30 }, clip, t)) / 30]);
    }
});

test('saved character shots and movement segments reopen and reach the preview and MP4 export samplers', async (t) => {
  const { Workspace } = require('../dist/node/runtime/workspace');
  const { TimelineVideoExporter } = require('../dist/node/desktop/timeline-video');
  const { outputTimeRange } = require('../dist/node/shared/video-export');
  const { mkdtemp, rm } = require('node:fs/promises');
  const sharp = require('sharp');
  const directory = await mkdtemp(path.join(require('node:os').tmpdir(), 'studio-motion-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new Workspace(directory, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Motion comparison');
  await workspace.open(projectId);
  const actor = studioCharacter('actor', zero, { idle: 'idle', walk: 'walk', wave: 'wave' });
  const hips = actor.parts.find((p) => p.key === 'hips');
  actor.actions.push({
    id: 'cross',
    name: 'Cross',
    durationMs: 1000,
    channels: [
      {
        part: 'hips',
        keys: [
          { time: 0, position: hips.offset, rotation: zero },
          { time: 1000, position: [1, hips.offset[1] + 0.2, 0], rotation: zero }
        ]
      }
    ]
  });
  const added = await workspace.update({ projectId, requestId: 'actor', expectedRevision: 0, addModels: [actor] });
  const id = added.objectIds[0];
  const root = {
    id,
    keys: [],
    clips: [{ id: 'action', actionId: 'cross', startMs: 0, durationMs: 250 }],
    segments: [
      {
        id: 'second',
        startMs: 250,
        durationMs: 250,
        facePath: false,
        keys: [
          { time: 250, position: [3, 0, 0], rotation: zero },
          { time: 500, position: [4, 0, 0], rotation: zero }
        ],
        rotationKeys: [
          { time: 250, rotation: zero },
          { time: 450, rotation: [0, 30, 0] }
        ]
      }
    ]
  };
  // Older template records carry the target and the opening-composition flag.
  const shot = { ...clip, aspect: 1, durationMs: 500, preserveComposition: true, lookAt: id, lookAtPart: 'head' };
  const sequence = { cameras: [{ ...camera, aspect: 1 }], shots: [shot], objects: [root] };
  await workspace.close();
  const { loadProject } = require('../dist/node/runtime/project');
  const { saveProject } = require('../dist/node/runtime/project-library');
  const filename = path.join(directory, projectId + '.json');
  await saveProject(filename, { ...await loadProject(filename), projectAspect: '1:1', cinematography: sequence });
  const reopened = await workspace.open(projectId);
  assert.deepEqual(reopened.cinematography, sequence);
  const targets = sceneTargets(reopened),
    ranges = shotRanges(sequence.shots);
  const explicit = shotRanges([
    {
      ...shot,
      framingTemplate: {
        subjectAreaRatio: 0.4,
        subjectTopOffsetRatio: 0.1,
        subjectCenterXRatio: 0.5,
        startHfov: 32,
        endHfov: 32
      }
    }
  ]);
  const expectedView = (t) => sampleRange(ranges[0], ranges, view, t, targets, 1);
  for (const t of [0, 122, 249, 250, 499]) {
    const raw = expectedView(t);
    const fitted = sampleRange(explicit[0], explicit, view, t, targets, 1);
    close([...eye(raw), ...raw.target, raw.fov], [...eye(fitted), ...fitted.target, fitted.fov]);
  }
  await workspace.previewTimeline(projectId, reopened.revision, { timeMs: 250, layout: 'dual', playing: true });
  const movementOnly = { ...sequence, shots: [], objects: [{ ...root, clips: [] }] };
  assert.deepEqual(outputTimeRange(movementOnly, []), { startMs: 250, endMs: 500 });
  const png = await sharp({ create: { width: 480, height: 480, channels: 3, background: 'white' } })
    .png()
    .toBuffer();
  const done = Promise.withResolvers();
  let frames = 0;
  const exporter = new TimelineVideoExporter(
    directory,
    () => workspace.active(),
    async (_id, _rev, frame) => {
      const t = (frames++ * 1000) / 24;
      const expected = expectedView(t);
      close(
        [...eye(frame.view), ...frame.view.target, frame.view.fov],
        [...eye(expected), ...expected.target, expected.fov]
      );
      assert.deepEqual(frame.objects, objectFrames([root], t, reopened.modeling.objects));
      return { png, width: 480, height: 480 };
    },
    (job) => {
      if (job.state !== 'rendering') done.resolve(job);
    }
  );
  await exporter.start({ projectId, revision: reopened.revision, fps: 24, resolution: 480 });
  const result = await done.promise;
  assert.equal(result.state, 'completed', result.error);
  assert.equal(frames, 12);
});

test('an over-budget hip fit is rejected for new motion while an existing action stays playable', () => {
  const model = {
    objectId: 'actor',
    position: zero,
    rotation: zero,
    parts: [{ key: 'hips' }],
    actions: [
      {
        id: 'step',
        durationMs: 1500,
        channels: [
          {
            part: 'hips',
            keys: Array.from({ length: 151 }, (_, i) => ({
              time: i * 10,
              rotation: zero,
              position: [i / 150, (i % 3) * 0.1, i % 2]
            }))
          }
        ]
      }
    ]
  };
  const track = { id: 'actor', keys: [], clips: [{ id: 'one', actionId: 'step', startMs: 0, durationMs: 1500 }] };
  const [hips] = objectFrames([track], 10, [model]);
  assert.equal(hips.part, 'hips');
  close(hips.position, [1 / 150, 0.1, 1]);
  assert.throws(() => movementTrack(track, model, true), /motion.trajectory-fit-failed/);
});

compare('PL500 linear station positions and shared cut poses retain LuxReal timing', () => {
  const { sampleClip, poseValues } = reference('camera-motion/channels');
  const scenes = [
    [[0, -.84, 1.45, 2.5, -8, 5.5, 29], [.3, -.25, 1.47, 2.42, -3, 5.8, 29],
      [.63, .82, 1.49, 2.22, 8, 7, 29], [.84, 1.28, 1.49, 2.19, 13, 8.4, 29],
      [1, 1.34, 1.48, 2.2, 15, 9, 29]],
    [[0, 1.34, 1.48, 2.2, 15, 9, 29], [.27, .94, 1.04, 3.75, 23, 13, 30]]
  ];
  for (const [i, stations] of scenes.entries()) {
    const startMs = i === 0 ? 4000 : 9500;
    const keys = stations.map(([at, x, z, distance, yaw, pitch, fov]) => ({
      at, view: { ...view, target: [x, .28, z], distance, yaw, pitch, fov }
    }));
    const shot = { ...clip, startMs, durationMs: 5500, motion: 'keyframes', pathMode: 'linear', keys };
    const ranges = shotRanges([shot]);
    // LuxReal stores a straight station interval as a cubic with one-third chord handles.
    const poses = keys.map(key => toPose(key.view));
    const values = poses.map(p => poseValues(p, aspect));
    const track = channelTrack(Object.fromEntries(Object.keys(values[0]).map(channel =>
      [channel, values.map((v, j) => [startMs + keys[j].at * 5500, v[channel]])])));
    const xKeys = track.childTracks.find(child => child.type === 'camera.positionX').keyframes;
    for (let j = 0; j < xKeys.length - 1; j++) {
      const vector = factor => Object.fromEntries(['x', 'y', 'z'].map(axis =>
        [axis, (poses[j + 1].position[axis] - poses[j].position[axis]) * factor]));
      xKeys[j].extensions = { trimmedCurve: { delta: vector(1), left: vector(1 / 3), right: vector(-1 / 3) } };
    }
    const times = i === 0 ? [8620 - 1000 / 30, 8620, 8620 + 1000 / 30, 9500 - 1000 / 30, 9500]
      : [9500, 9500 + 1000 / 30];
    for (const time of times) {
      const expected = sampleClip(track, shot, time, poses[0], aspect);
      const actual = sampleRange(ranges[0], ranges, keys[0].view, time, none, aspect);
      close([...eye(actual), actual.fov], [...tuple(expected.position), expected.fov]);
      if (keys.length === 2 || keys.some(key => startMs + key.at * 5500 === time))
        close(actual.target, tuple(expected.lookAt));
    }
  }
});

compare('rotation and zoom diagnostics match LuxReal at the opening, threshold and beyond', () => {
  const { cameraContinuity } = require('../dist/node/shared/camera-continuity');
  const { readFramingConstraints } = reference('camera-motion/framingDiagnostics');
  const target = { position: vec(zero), orientation: identity,
    bounds: { min: vec([-1, -1, 1]), max: vec([1, 1, -1]) } };
  const recipe = { aspect, template: { rules: { shotScale: { definition: {} } } } };
  const startMs = 4000;
  assert.equal(cameraContinuity(view, startMs, startMs, () => assert.fail('sampled across a cut')), undefined);
  for (const [elapsed, factor] of [[5, 1], [100, .5], [100, 2]]) {
    const time = startMs + elapsed;
    const previousTime = Math.max(startMs, time - 1000 / 60);
    const seconds = (time - previousTime) / 1000;
    const current = { ...view, yaw: 180 * seconds * factor,
      fov: Math.atan(Math.tan(view.fov * Math.PI / 360) * 4 ** (seconds * factor)) * 360 / Math.PI };
    const result = cameraContinuity(current, time, startMs, t => {
      assert.equal(t, previousTime);
      return view;
    });
    const expected = readFramingConstraints({ pose: toPose(current), previous: toPose(view),
      target, recipe, deltaSeconds: seconds, transition: true });
    for (const [metric, id] of [[result.rotation, 'angular-continuity'], [result.lens, 'lens-continuity']]) {
      const item = expected.constraints.find(c => c.id === id);
      close([metric.actual, metric.limit], [item.actual, item.tolerance]);
      assert.equal(metric.exceeded, item.status === 'unmet');
    }
  }
});
