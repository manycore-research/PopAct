import { applyTransitionVelocity, velocityCorrection } from './transition-velocity';
import { framingFor, templateView } from './shot-framing/template-view';
import { Vec3 as Vec, tuple } from './spatial-math';
import { type CameraBindings, commonGaze, sampleShot, type Shot, type ShotKey, type ShotRange } from './cinematography';
import type { CameraView, Vector3 } from './project';

import { stationCurveKeys, stationPositionKeys } from './station-curve';
import { applyParameters, parameterKeys } from './camera-parameters';
import { aimed, aimWithRoll, cameraRoll, eye, preserveOpeningFraming, mixUp, mixRotation, rad, withCameraRoll, withEye } from './camera-geometry';
export { aimed, eye } from './camera-geometry';
import { authoredCameraRoll, compileSamples, sampleKeys, sampleKeyPosition, sampleLens, upperKeyIndex } from './camera-samples';
import type { TargetLookup } from './camera-targets';
import { frameTransition, regionVisible } from './transition-framing';
export { sceneTargets } from './camera-targets';

function gazeAt(targets: TargetLookup, id: string, time: number, part?: string) {
  const bounds = targets.bounds?.(id, time, part);
  return bounds ? tuple(bounds.center) : targets(id, time);
}
export function resolvedGaze(binding: CameraBindings, targets: TargetLookup, time: number) {
  if (binding.gaze?.mode === 'world') return binding.gaze.point;
  if (!binding.lookAt) return;
  return binding.gaze?.mode === 'local' ? targets.point?.(binding.lookAt, time, binding.gaze.point)
    : gazeAt(targets, binding.lookAt, time, binding.lookAtPart);
}

const wrapAngle = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180;

export function gazeOffsetForView(view: CameraView, binding: CameraBindings, time: number, targets: TargetLookup,
  reference?: CameraView): CameraView['gazeOffset'] {
  const target = resolvedGaze(binding, targets, time);
  if (!target) return;
  const referenceView = reference ?? aimed(view, eye(view), target);
  return [wrapAngle(view.yaw - referenceView.yaw), view.pitch - referenceView.pitch];
}

function applyGazeOffset(pose: CameraView, offset: CameraView['gazeOffset']) {
  if (!offset?.some(value => Math.abs(value) > 1e-9)) return pose;
  const yaw = pose.yaw + offset[0];
  const pitch = Math.max(-90, Math.min(90, pose.pitch + offset[1]));
  return withCameraRoll(withEye({ ...pose, yaw, pitch }, eye(pose)), cameraRoll(pose));
}

const gazeOffsetKeys = new WeakMap<Shot, { at: number; offset: NonNullable<CameraView['gazeOffset']> }[]>();
function sampleGazeOffset(shot: Shot, at: number): CameraView['gazeOffset'] {
  let keys = gazeOffsetKeys.get(shot);
  if (!keys) {
    keys = shot.keys.filter(key => !key.generated).map(key => ({ at: key.at, offset: key.view.gazeOffset ?? [0, 0] }));
    if (!keys.some(key => key.offset.some(Boolean))) keys = [];
    if (keys.length && keys[0].at > 0) keys.unshift({ at: 0, offset: [0, 0] });
    for (let i = 1; i < keys.length; i++) {
      const previous = keys[i - 1].offset[0];
      const [yaw, pitch] = keys[i].offset;
      keys[i].offset = [previous + wrapAngle(yaw - previous), pitch];
    }
    gazeOffsetKeys.set(shot, keys);
  }
  if (!keys.length) return;
  const index = Math.max(0, upperKeyIndex(keys, at) - 1);
  const next = keys[index + 1];
  const u = next ? (at - keys[index].at) / (next.at - keys[index].at) : 0;
  return [sampleLens(keys, index, u, key => key.offset[0], 'continuous'),
    sampleLens(keys, index, u, key => key.offset[1], 'continuous')];
}
export function surfaceGaze(binding: CameraBindings, targets: TargetLookup, time: number, point: Vector3, hit?: string): CameraBindings {
  if (hit) {
    const world = binding.lookAt === hit ? point : gazeAt(targets, hit, time);
    const local = world && targets.point?.(hit, time, world, true);
    if (local) return { lookAt: hit, lookAtPart: undefined, gaze: { mode: 'local', point: local } };
  }
  return { lookAt: undefined, lookAtPart: undefined, gaze: { mode: 'world', point } };
}

function unboundPose(shot: Shot, base: CameraView, fraction: number, aspect: number, spatialKeys: ShotKey[]) {
  let pose = sampleShot(shot, base, fraction, shot.pathMode ? shot.keys : spatialKeys, shot.aspect ?? aspect);
  let gaze: Vector3 | undefined;
  if (shot.motion === 'keyframes' && shot.keys.length) {
    const end = upperKeyIndex(shot.keys, fraction);
    const a = shot.keys[end - 1], b = shot.keys[end];
    if (shot.gaze?.mode === 'legacy' && !shot.bakedAspect) {
      const left = a?.view ?? shot.view ?? base;
      const right = b?.view ?? shot.keys[end - 2]?.view;
      if (right) gaze = commonGaze(left, right);
    }
    if (a && b && fraction > a.at) pose = curvePose(a, b, pose, (fraction - a.at) / (b.at - a.at));
  }
  pose = applyParameters(shot, pose, fraction);
  if (!shot.pathMode && parameterKeys(shot, 'motion').length) {
    const knots = stationPositionKeys(shot, base);
    pose = withEye(pose, tuple(sampleKeyPosition(knots, fraction)));
  }
  if (shot.pathMode && spatialKeys.length && fraction >= spatialKeys[0].at)
    pose = withEye(pose, tuple(sampleKeyPosition(spatialKeys, fraction, shot.pathMode === 'linear', true, shot.easePositionEnds)));
  // Path handles and inspector position keys can move the eye again. An explicit
  // rotation channel owns the direction, otherwise preserve the authored gaze.
  if (gaze && pose.target.some((v, i) => Math.abs(v - gaze[i]) > 1e-8) && !parameterKeys(shot, 'framing').length)
    pose = aimed(pose, eye(pose), gaze);
  return pose;
}
function boundPose(shot: Shot, base: CameraView, fraction: number, time: number, targets: TargetLookup,
  aspect: number, spatialKeys = shot.pathMode ? stationPositionKeys(shot, base) : shot.keys) {
  let pose = unboundPose(shot, base, fraction, aspect, spatialKeys);
  const gazeOffset = sampleGazeOffset(shot, fraction);
  // Baked samples can contain incidental banking from the old aim interpolation.
  // A bound curve only needs its authored roll and the live target direction.
  if (shot.bakedAspect && shot.pathMode === 'curve' && (shot.lookAt || shot.gaze?.mode === 'world') &&
    !parameterKeys(shot, 'framing').length) {
    const keys = authoredRollKeys(shot.keys);
    if (keys.length) pose = withCameraRoll(pose, authoredCameraRoll(keys, fraction, base.up));
  }
  const framing = framingFor(shot, targets);
  if (framing) {
    const start = Math.round(time - fraction * shot.durationMs);
    const fitted = templateView(shot, framing, base, targets, aspect, start, spatialKeys, start + fraction * shot.durationMs,
      ms => constrainCamera(unboundPose(shot, base, (ms - start) / shot.durationMs, aspect, spatialKeys),
        { follow: shot.follow }, ms, targets));
    if (fitted) return applyGazeOffset(fitted, gazeOffset);
  }
  if (shot.preserveComposition) {
    const start = time - fraction * shot.durationMs;
    const first = resolvedGaze(shot, targets, start);
    // Without an authored landmark, attach the opening center to the root.
    // Re-fitting an animated bounding box every frame makes the composition breathe.
    const anchor = first && shot.lookAt && !shot.lookAtPart && shot.gaze?.mode !== 'local'
      ? targets.point?.(shot.lookAt, start, first, true) : undefined;
    const current = anchor && shot.lookAt
      ? targets.point?.(shot.lookAt, time, anchor) : resolvedGaze(shot, targets, time);
    if (first && current) {
      const opening = fraction === 0 ? pose : unboundPose(shot, base, 0, aspect, spatialKeys);
      const framed = preserveOpeningFraming(constrainCamera(opening, {follow:shot.follow}, start, targets), first,
        constrainCamera(pose, {follow:shot.follow}, time, targets), current);
      return applyGazeOffset(framed, gazeOffset);
    }
  }
  return constrainCamera({ ...pose, gazeOffset }, shot, time, targets);
}

const rollKeys = new WeakMap<ShotKey[], ShotKey[]>();
function authoredRollKeys(keys: ShotKey[]) {
  let authored = rollKeys.get(keys);
  if (!authored) {
    authored = keys.filter(key => !key.generated);
    rollKeys.set(keys, authored);
  }
  return authored;
}

export function constrainCamera(pose: CameraView, shot: CameraBindings, time: number, targets: TargetLookup) {
  const { gazeOffset, ...view } = pose;
  pose = view;
  const follow = shot.follow && targets(shot.follow.id, time);
  if (follow && shot.follow) {
    const origin = shot.follow.origin;
    pose = { ...pose, target: pose.target.map((v, i) => v + follow[i] - origin[i]) as Vector3 };
  }
  const gaze = resolvedGaze(shot, targets, time);
  return gaze ? applyGazeOffset(aimWithRoll(pose, gaze), gazeOffset) : pose;
}

// LuxReal compileTransitionSteps with connectToNext. Position and gaze are independently
// corrected against the incoming shot at the end time. Lens channels run in linear time.
export function evaluateRange(
  range: ShotRange,
  ranges: ShotRange[],
  base: CameraView,
  time: number,
  targets: TargetLookup,
  aspect = 16 / 9
): CameraView {
  const { shot, start, end } = range;
  aspect = shot.aspect ?? aspect;
  const t = Math.max(0, Math.min(1, (time - start) / shot.durationMs));
  const seam = shot.transition;
  if (shot.gapFill?.followEndpoints) {
    const left = ranges.find((r) => r.shot.id === shot.gapFill!.from);
    const right = ranges.find((r) => r.shot.id === shot.gapFill!.to);
    if (left && right && !left.shot.gapFill && !right.shot.gapFill && !left.shot.transition && !right.shot.transition)
      return gapPose(
        boundPose(left.shot, base, 1, start, targets, aspect),
        boundPose(right.shot, base, 0, end, targets, aspect),
        t,
        aspect
      );
  }
  if (!seam) return boundPose(shot, base, t, start + t * shot.durationMs, targets, aspect, stationCurveKeys(range, ranges, base));
  const before = ranges.find((r) => r.shot.id === seam.from)!;
  const after = ranges.find((r) => r.shot.id === seam.to)!;
  const a = sampleRange(before, ranges, base, start, targets, aspect);
  const b = sampleRange(after, ranges, base, end, targets, aspect);
  if (t === 0) return a;
  if (t === 1) return b;
  const windowMs = Math.min(240, shot.durationMs / 3);
  const transitionAt = (ms: number) =>
    transitionPose(before, a, b, base, ms, start, end, targets, aspect, seam.kind, windowMs);
  const pose = transitionAt(time);
  const incoming = time - start < windowMs;
  const distanceMs = incoming ? time - start : end - time;
  if (seam.kind !== 'continuous' || distanceMs >= windowMs) return pose;
  const neighbour = incoming ? before : after;
  const interval = Math.min(0.5, windowMs / 20, neighbour.shot.durationMs / 2);
  const boundary = incoming ? start : end;
  const interior = transitionAt(boundary + (incoming ? interval : -interval));
  const adjacent = sampleRange(neighbour, ranges, base, boundary + (incoming ? -interval : interval), targets, aspect);
  const correction = velocityCorrection(incoming ? a : b, adjacent, interior, base, interval);
  return applyTransitionVelocity(pose, base, correction, distanceMs, windowMs);
}

function transitionPose(
  before: ShotRange, a: CameraView, b: CameraView, base: CameraView, time: number, start: number,
  end: number, targets: TargetLookup, aspect: number, kind: NonNullable<Shot['transition']>['kind'], windowMs: number
) {
  const t = (time - start) / (end - start);
  const smooth = t * t * (3 - 2 * t);
  function bridge(from: Vector3, to: Vector3, binding?: string, lookup = targets): Vector3 {
    const first = binding && lookup(binding, start);
    const current = binding && lookup(binding, time);
    const last = binding && lookup(binding, end);
    return from.map((v, i) => {
      const delta = first && current && last ? current[i] - first[i] : 0;
      const endDelta = first && current && last ? last[i] - first[i] : 0;
      return v + delta + (to[i] - v - endDelta) * smooth;
    }) as Vector3;
  }
  const position = bridge(eye(a), eye(b), kind === 'continuous' ? before.shot.follow?.id : undefined);
  const target = bridge(a.target, b.target, before.shot.lookAt ?? before.shot.follow?.id, (id, t) =>
    resolvedGaze(before.shot, targets, t) ?? targets(id, t)
  );
  const pose: CameraView & { hfov?: number } = aimed(a, position, target);
  pose.up = mixUp(a, b, smooth);
  for (const key of ['fov', 'near', 'far'] as const) {
    if (a[key] === undefined && b[key] === undefined) continue;
    const fallback = base[key] ?? { fov: 45, near: 0.01, far: 1000 }[key];
    const from = a[key] ?? fallback;
    pose[key] = from + ((b[key] ?? fallback) - from) * t;
  }
  // LuxReal writes horizontal FOV keys. Independently interpolated VFOV is used
  // during visibility checks, while the final optical projection uses HFOV.
  if (pose.fov !== undefined) {
    const horizontal = (v: CameraView) =>
      (2 * Math.atan(Math.tan(((v.fov ?? base.fov ?? 45) * rad) / 2) * aspect)) / rad;
    pose.hfov = horizontal(a) + (horizontal(b) - horizontal(a)) * t;
  }
  const subject = before.shot.lookAt ?? before.shot.follow?.id;
  const bounds = subject && targets.bounds?.(subject, time, before.shot.lookAtPart);
  let result = pose;
  if (subject && bounds) {
    const first = targets.bounds!(subject, start, before.shot.lookAtPart),
      last = targets.bounds!(subject, end, before.shot.lookAtPart);
    const preserve =
      !!first &&
      !!last &&
      regionVisible(a, eye(a), first.corners, aspect) &&
      regionVisible(b, eye(b), last.corners, aspect);
    const landmark = before.shot.gaze?.mode === 'local' && resolvedGaze(before.shot, targets, time);
    const center = landmark && new Vec(...landmark);
    const trackingBounds = center ? { ...bounds, center, region: bounds.region.map(p => p.clone().sub(bounds.center).add(center)) } : bounds;
    result = frameTransition(pose, trackingBounds, aspect, preserve, kind === 'continuous', eye, aimed);
    const seamDistance = Math.min(time - start, end - time);
    if (kind === 'continuous' && seamDistance < windowMs) {
      // Framing may need a different aim or lens in the bridge. Introduce that
      // adjustment gradually from the exact authored composition on each side.
      const u = seamDistance / windowMs;
      const weight = u * u * (3 - 2 * u);
      const blend = (from: Vector3, to: Vector3) =>
        tuple(new Vec().lerp(new Vec(...from), new Vec(...to), weight));
      const horizontal = (view: CameraView & { hfov?: number }) =>
        view.hfov ?? 2 * Math.atan(Math.tan((view.fov ?? base.fov ?? 45) * rad / 2) * aspect) / rad;
      const openingLens = horizontal(pose);
      result = {
        ...aimed(result, blend(eye(pose), eye(result)), blend(pose.target, result.target)),
        hfov: openingLens + (horizontal(result) - openingLens) * weight
      };
    }
  }
  const { hfov, ...view } = result;
  return hfov === undefined ? view : { ...view, fov: (2 * Math.atan(Math.tan((hfov * rad) / 2) / aspect)) / rad };
}

export function gapPose(a: CameraView, b: CameraView, fraction: number, aspect: number): CameraView {
  if (fraction <= 0) return a;
  if (fraction >= 1) return b;
  const u = fraction * fraction * (3 - 2 * fraction);
  const mix = (x: number, y: number) => x + (y - x) * u;
  const rotation = mixRotation(a, b, u);
  const forward = rotation.transformVector(Vec.FORWARD);
  const position = new Vec().lerp(new Vec(...eye(a)), new Vec(...eye(b)), u);
  const target = position
    .clone()
    .addScaled(new Vec(forward.x, forward.z, -forward.y), mix(a.distance, b.distance));
  const hfov = (v: CameraView) => Math.atan(Math.tan(((v.fov ?? 45) * rad) / 2) * aspect);
  return {
    ...aimed(a, tuple(position), tuple(target)),
    up: mixUp(a, b, u),
    fov: (2 * Math.atan(Math.tan(mix(hfov(a), hfov(b))) / aspect)) / rad,
    near: mix(a.near ?? 0.01, b.near ?? 0.01),
    far: mix(a.far ?? 1000, b.far ?? 1000)
  };
}

interface Compiled {
  base: CameraView;
  targets: TargetLookup;
  aspect: number;
  keys: ShotKey[];
}
const compiled = new WeakMap<ShotRange[], WeakMap<ShotRange, Compiled>>();
function rangeKeys(range: ShotRange, ranges: ShotRange[], base: CameraView, targets: TargetLookup, aspect: number) {
  let tracks = compiled.get(ranges);
  if (!tracks) {
    tracks = new WeakMap();
    compiled.set(ranges, tracks);
  }
  let entry = tracks.get(range);
  if (!entry || entry.base !== base || entry.targets !== targets || entry.aspect !== aspect) {
    const keys = compileSamples(
      range.shot.durationMs,
      (time) => evaluateRange(range, ranges, base, range.start + time, targets, aspect),
      aspect,
      range.start
    );
    tracks.set(range, (entry = { base, targets, aspect, keys }));
  }
  return entry.keys;
}
export function sampleRange(
  range: ShotRange,
  ranges: ShotRange[],
  base: CameraView,
  time: number,
  targets: TargetLookup,
  aspect = 16 / 9
) {
  if (!range.shot.transition && !range.shot.gapFill?.followEndpoints && !framingFor(range.shot, targets))
    return evaluateRange(range, ranges, base, time, targets, aspect);
  aspect = range.shot.aspect ?? aspect;
  const fraction = (time - range.start) / range.shot.durationMs;
  const view =
    fraction <= 0 || fraction >= 1
      ? evaluateRange(range, ranges, base, time, targets, aspect)
      : sampleKeys(rangeKeys(range, ranges, base, targets, aspect), fraction, aspect);
  const rectified = range.shot.view?.rectified ?? base.rectified;
  return rectified === undefined ? view : { ...view, rectified };
}
export function bakeShot(
  range: ShotRange,
  ranges: ShotRange[],
  base: CameraView,
  targets: TargetLookup,
  aspect = 16 / 9
): Shot {
  const { shot } = range;
  const keys = rangeKeys(range, ranges, base, targets, shot.aspect ?? aspect);
  return {
    ...shot,
    view: { ...keys[0].view, rectified: shot.view?.rectified ?? base.rectified ?? keys[0].view.rectified },
    motion: 'keyframes',
    reversePath: undefined,
    keys,
    bakedAspect: shot.aspect ?? aspect,
    gapFill: undefined,
    transition: undefined,
    path: undefined,
    pathMode: undefined,
    follow: undefined,
    framingTemplate: undefined,
    preserveComposition: undefined,
    lensEasing: undefined,
    gaze: undefined,
    lookAt: undefined,
    lookAtPart: undefined,
    framingKeys: undefined,
    parameterKeys: undefined,
    source:
      shot.source ??
      (shot.motion === 'hold' || shot.motion === 'push'
        ? {
            motion: shot.motion,
            reversePath: shot.reversePath,
            view: shot.view,
            transition: shot.transition,
            durationMs: shot.durationMs,
            rate: shot.rate,
            follow: shot.follow,
            framingTemplate: shot.framingTemplate,
            preserveComposition: shot.preserveComposition,
            lensEasing: shot.lensEasing,
            gaze: shot.gaze,
            lookAt: shot.lookAt,
            lookAtPart: shot.lookAtPart,
            path: shot.path,
            framingKeys: shot.framingKeys
          }
        : undefined)
  };
}

export function curvePose(a: ShotKey, b: ShotKey, view: CameraView, u: number): CameraView {
  if (!a.outgoing && !b.incoming) return view;
  const start = eye(a.view),
    end = eye(b.view);
  const pos = start.map((n, i) => {
    const p = n + (a.outgoing?.[i] ?? (end[i] - n) / 3);
    const q = end[i] + (b.incoming?.[i] ?? (n - end[i]) / 3);
    return (1 - u) ** 3 * n + 3 * (1 - u) ** 2 * u * p + 3 * (1 - u) * u * u * q + u ** 3 * end[i];
  }) as Vector3;
  return withEye(view, pos);
}
