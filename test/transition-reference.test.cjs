const fs = require('node:fs'),
  path = require('node:path'),
  Module = require('node:module'),
  assert = require('node:assert/strict');
const { test } = require('node:test');
const ref = process.env.LUXREAL_STUDIO_ROOT ?? path.resolve(__dirname, '../../luxreal-3d-studio');
const available =
  fs.existsSync(path.join(ref, 'scripts/test-camera-motion.cjs')) && fs.existsSync(path.join(ref, 'node_modules'));
const a = { target: [0, 0, 0], distance: 6, yaw: -35, pitch: 18, fov: 38, near: 0.1, far: 200 };
const b = { target: [1, 0.5, 0.25], distance: 3.8, yaw: 56, pitch: -11, fov: 73, near: 0.05, far: 400 };

test('transition playback matches pinned LuxReal samples in a standalone checkout', () => {
  const { eye, sampleRange } = require('../dist/node/shared/camera-sequence');
  const { shotRanges } = require('../dist/node/shared/cinematography');
  // Captured from LuxReal f28d86d76b0d with sampleClip, in Studio coordinates.
  // Values are eye, target, up, vertical FOV and clipping planes.
  const samples = [
    ['continuous', 1375, [-0.942023836, 1.196092905, 3.934290883, 0.315889179, 0.158202762, 0.078306408,
      0.129584176, 0.967288352, -0.218085273, 49.683014996, 0.08125, 275]],
    ['whip', 1643, [1.946059338, 0.380826203, 3.017353406, 0.708176923, 0.354609842, 0.176057880,
      0.081412967, 0.995679522, -0.044656662, 58.988610691, 0.06785, 328.6]]
  ];
  const clip = { id: 'a', cameraId: 'c', durationMs: 1000, motion: 'hold', keys: [], view: a };
  for (const [kind, time, expected] of samples) {
    const ranges = shotRanges([clip, { ...clip, id: 'transition', transition: { kind, from: 'a', to: 'b' } },
      { ...clip, id: 'b', view: b }]);
    const view = sampleRange(ranges[1], ranges, a, time, () => undefined, 16 / 9);
    const values = [...eye(view), ...view.target, ...view.up, view.fov, view.near, view.far];
    assert.ok(values.every((value, i) => Math.abs(value - expected[i]) < 1e-7), kind + ' pose at ' + time + ' ms');
  }
});

test(
  'transitions retain LuxReal playback outside the continuous seam velocity corrections',
  { skip: available ? false : 'Requires a LuxReal Studio checkout with its development dependencies' },
  () => {
    const file = path.join(ref, 'scripts/test-camera-motion.cjs');
    const harness = new Module(file, module);
    harness.filename = file;
    harness.paths = Module._nodeModulePaths(path.dirname(file));
    harness._compile(fs.readFileSync(file, 'utf8').split('const tests = [];')[0], file);
    const cameraDir = path.join(ref, 'src/app/features/creation-studio/camera-motion');
    const { compileTransition } = require(path.join(cameraDir, 'compiler.ts'));
    const { orientation, rotate } = require(path.join(cameraDir, 'geometry.ts'));
    const { eye, evaluateRange, sampleRange, sceneTargets } = require('../dist/node/shared/camera-sequence');
    const { shotRanges } = require('../dist/node/shared/cinematography');
    const vec = (p) => ({ x: p[0], y: -p[2], z: p[1] });
    const tup = (p) => [p.x, p.z, -p.y];
    const toPose = (v, aspect) => ({
      position: vec(eye(v)),
      lookAt: vec(v.target),
      up: vec(v.up ?? [0, 1, 0]),
      fov: v.fov,
      near: v.near,
      far: v.far,
      hfov: (Math.atan(Math.tan((v.fov * Math.PI) / 360) * aspect) * 360) / Math.PI
    });
    let checks = 0,
      maxError = 0;

    const { writeSamples, sampleClip } = require(path.join(cameraDir, 'channels.ts'));
    let playbackChecks = 0,
      playbackError = 0;
    for (const aspect of [16 / 9, 1, 9 / 16])
      for (const duration of [400, 1000, 1755])
        for (const scenario of ['free', 'follow', 'framed', 'guard'])
          for (const kind of ['continuous', 'whip']) {
            const start = 1000,
              end = start + duration;
            const following = scenario !== 'free',
              framed = scenario === 'framed' || scenario === 'guard';
            const scene = { boxes: [{ objectId: 'actor', size: [1, 2, 1], position: [0, 0, 0] }] };
            const lookup = sceneTargets(scene);
            const target = (t) => {
              const f = (t - start) / 1000;
              return following ? [0.8 * Math.sin(f * 2 * Math.PI), 0.4 * f * f, 0.32 * f] : [0, 0, 0];
            };
            const targets = (id, t) => target(t);
            if (framed)
              targets.bounds = (id, t) => {
                const old = lookup.bounds(id, t),
                  delta = old.center.clone().set(...target(t));
                return {
                  ...old,
                  center: old.center.clone().add(delta),
                  corners: old.corners.map((p) => p.clone().add(delta)),
                  region: old.region.map((p) => p.clone().add(delta))
                };
              };
            const snap = (t) => ({
              id: 'actor',
              position: vec(target(t)),
              orientation: [0, 0, 0, 1],
              bounds: { min: { x: -0.5, y: -0.5, z: -1 }, max: { x: 0.5, y: 0.5, z: 1 } }
            });
            const clip = {
              id: 'a',
              motion: 'hold',
              keys: [],
              cameraId: 'c',
              durationMs: 1000,
              view: a,
              ...(following && { follow: { id: 'actor', origin: [0, 0, 0] }, lookAt: 'actor' })
            };
            const next = scenario === 'guard' ? { ...b, target: [5, 1, 0], yaw: 151 } : b;
            const ranges = shotRanges([
              clip,
              { ...clip, id: 'transition', durationMs: duration, transition: { kind, from: 'a', to: 'b' } },
              { id: 'b', cameraId: 'c', motion: 'hold', keys: [], durationMs: 1000, view: next }
            ]);
            const samples = compileTransition(
              { transitionType: kind === 'continuous' ? 'CONTINUOUS' : 'WHIP_CUT' },
              start,
              duration,
              toPose(a, aspect),
              toPose(next, aspect),
              following ? (t) => vec(target(t)) : undefined,
              following ? (t) => vec(target(t)) : undefined,
              true,
              framed ? { targetAt: snap, aspect } : undefined
            );
            const clipData = { id: 'transition', durationMs: duration, startMs: start };
            const track = { id: 'track', clips: [clipData], childTracks: [], extensions: {} };
            writeSamples(track, clipData, samples, aspect);
            const moments = [
              ...samples.map((s) => ({ ...s, raw: true })),
              ...Array.from({ length: 94 }, (_, i) => {
                const timeMs = start + (i * duration) / 94;
                return { timeMs, pose: sampleClip(track, clipData, timeMs, toPose(a, aspect), aspect), raw: false };
              })
            ];
            for (const { timeMs, pose, raw } of moments) {
              const result = (raw ? evaluateRange : sampleRange)(ranges[1], ranges, a, timeMs, targets, aspect);
              const expectedFov = (Math.atan(Math.tan((pose.hfov * Math.PI) / 360) / aspect) * 360) / Math.PI;
              const values = [...eye(result), ...result.target, result.fov, result.near, result.far];
              const expected = [...tup(pose.position), ...tup(pose.lookAt), expectedFov, pose.near, pose.far];
              const up = rotate({ x: 0, y: 1, z: 0 }, orientation(pose));
              const actualUp = rotate({ x: 0, y: 1, z: 0 }, orientation(toPose(result, aspect)));
              values.push(...tup(actualUp));
              expected.push(...tup(up));
              const seamDistance = Math.min(timeMs - start, end - timeMs);
              const correctionWindow = Math.min(240, duration / 3);
              if (kind === 'continuous' && seamDistance > 1e-8 && seamDistance < correctionWindow + (raw ? 0 : 70)) {
                assert.ok(values.every(Number.isFinite), 'seam correction must keep every pose channel finite');
                assert.ok(Math.abs(values[7] - expected[7]) < 1e-7 && Math.abs(values[8] - expected[8]) < 1e-7,
                  'seam correction must preserve clip planes');
                continue;
              }
              const tolerance = kind === 'continuous' && !raw ? 0.002 : 1e-7;
              const error = Math.max(...values.map((v, i) => Math.abs(v - expected[i])));
              assert.ok(error < tolerance, JSON.stringify({ aspect, scenario, kind, timeMs, error, values, expected }));
              if (raw) {
                maxError = Math.max(maxError, error);
                checks++;
              } else {
                playbackError = Math.max(playbackError, error);
                playbackChecks++;
              }
            }
          }
    assert.ok(checks > 3500 && playbackChecks > 4000);
    assert.ok(maxError < 1e-7 && playbackError < 0.002);
    console.info({ compilationSamples: checks, playbackSamples: playbackChecks, maxError, playbackError });
  }
);
