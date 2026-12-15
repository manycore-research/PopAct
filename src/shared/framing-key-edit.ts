import { eye, orientation, rad, withEye } from './camera-geometry';
import { bakeShot, constrainCamera, gazeOffsetForView, resolvedGaze, sampleRange } from './camera-sequence';
import { shotRanges, type Cinematography, type ShootingCamera, type Shot, type ShotRange } from './cinematography';
import type { TargetLookup } from './camera-targets';
import { inspectorLane, type InspectorParameter } from './inspector-keys';
import { editPending, pendingView, recordPending } from './pending-camera-keys';
import type { CameraView } from './project';
import { recordShotPosition, recordShotPositions, stationLocalView } from './station-edit';
import { stationPathMode } from './station-curve';

type FramingKeyPlan =
  | { kind: 'save'; sequence: Cinematography }
  | { kind: 'gaze-conflict'; unbound: Cinematography };

const freeGaze = { gaze: { mode: 'free' as const }, lookAt: undefined, lookAtPart: undefined };

export function canDeleteFramingShotKey(shot: Shot, at: number) {
  return at > 0 && at < 1 && !shot.sourceLocked && !shot.transition && !shot.gapFill;
}

export function canDeleteFramingPendingKey(camera: ShootingCamera, track: ShotRange[], time: number) {
  const pending = camera.pending ?? [];
  return (track.some(range => range.start < time) || pending.some(key => key.time < time)) &&
    (track.some(range => range.end > time) || pending.some(key => key.time > time));
}

function sameFraming(requested: CameraView, sampled: CameraView) {
  // Ignore sampling noise in metres and degrees before offering to remove a binding.
  const position = eye(sampled);
  const error = Math.hypot(...eye(requested).map((value, i) => value - position[i]));
  const rotation = Math.abs(orientation(requested).dot(orientation(sampled)));
  return error <= 0.001 && rotation >= Math.cos(0.05 * rad / 2) &&
    Math.abs((requested.fov ?? 45) - (sampled.fov ?? 45)) <= 0.02;
}

export function planFramingKey(sequence: Cinematography, ranges: ShotRange[], camera: ShootingCamera,
  range: ShotRange | undefined, timeMs: number, view: CameraView, targets: TargetLookup, makeShotId: () => string): FramingKeyPlan | undefined {
  const binding = range?.shot ?? camera;
  const bound = resolvedGaze(binding, targets, timeMs) !== undefined;
  let newShotId: string | undefined;
  const getShotId = () => newShotId ??= makeShotId();
  const plan = (detach: boolean) => range
    ? editShotFraming(sequence, ranges, camera, range, timeMs, view, targets, detach)
    : editPendingFraming(sequence, ranges, detach ? { ...camera, ...freeGaze } : camera, timeMs, view, targets, getShotId);
  const kept = plan(false);
  if (!kept) return;
  if (bound && !sameFraming(view, sampleFraming(kept, camera.id, range?.shot.id, timeMs, targets))) {
    const unbound = plan(true);
    if (unbound && sameFraming(view, sampleFraming(unbound, camera.id, range?.shot.id, timeMs, targets))) {
      return { kind: 'gaze-conflict', unbound };
    }
  }
  return { kind: 'save', sequence: kept };
}

function sampleFraming(sequence: Cinematography, cameraId: string, shotId: string | undefined, timeMs: number, targets: TargetLookup) {
  const camera = sequence.cameras.find(item => item.id === cameraId)!;
  const ranges = shotRanges(sequence.shots);
  const range = ranges.find(item => item.shot.id === shotId) ?? ranges.find(item =>
    item.shot.cameraId === cameraId && item.start <= timeMs && timeMs <= item.end);
  if (range) return sampleRange(range, ranges, camera.view, timeMs, targets, camera.aspect);
  const pending = camera.pending?.find(key => key.time === Math.round(timeMs));
  return constrainCamera(pendingView(camera, pending), camera, timeMs, targets);
}

function editShotFraming(sequence: Cinematography, ranges: ShotRange[], camera: ShootingCamera, range: ShotRange,
  timeMs: number, view: CameraView, targets: TargetLookup, detach: boolean): Cinematography | undefined {
  const { shot } = range;
  if (shot.sourceLocked || shot.transition || shot.gapFill) return;
  const at = (timeMs - range.start) / shot.durationMs;
  let edited = range;
  let editedRanges = ranges;
  if (detach) {
    // Keep the existing evaluated poses and authored key times when automatic framing is removed.
    const baked = bakeShot(range, ranges, camera.view, targets, camera.aspect);
    const authored = shot.keys.filter(key => !key.generated);
    const keys = new Map(baked.keys.map(key => [key.at, {
      ...key, view: stationLocalView(shot, key.view, range.start + key.at * shot.durationMs, targets)
    }]));
    for (const key of authored) {
      const keyTime = range.start + key.at * shot.durationMs;
      const sampled = sampleRange(range, ranges, camera.view, keyTime, targets, camera.aspect);
      keys.set(key.at, { ...key, view: stationLocalView(shot, sampled, keyTime, targets) });
    }
    edited = { ...range, shot: { ...baked, ...freeGaze, follow: shot.follow, pathMode: stationPathMode(shot),
      view: stationLocalView(shot, baked.view ?? camera.view, range.start, targets),
      keys: [...keys.values()].sort((a, b) => a.at - b.at) } };
    editedRanges = ranges.map(item => item === range ? edited : item);
  }
  const byId = new Map(recordShotPositions(editedRanges, edited, at, view, camera, targets, true).map(item => [item.id, item]));
  return { ...sequence, shots: sequence.shots.map(item => byId.get(item.id) ?? item) };
}

function editPendingFraming(sequence: Cinematography, ranges: ShotRange[], camera: ShootingCamera,
  time: number, view: CameraView, targets: TargetLookup, makeShotId: () => string): Cinematography | undefined {
  const timeMs = Math.round(time);
  if (ranges.some(item => item.shot.cameraId === camera.id && item.start <= timeMs && timeMs <= item.end)) return;
  const pending = camera.pending?.find(key => key.time === timeMs);
  const local = stationLocalView(camera, view, timeMs, targets);
  const pose = pendingView(camera, pending);
  const rotation = { yaw: local.yaw, pitch: local.pitch, up: local.up,
    gazeOffset: gazeOffsetForView(view, camera, timeMs, targets) };
  const motion = withEye({ ...pose, ...rotation }, eye(local));
  const motionFields = pendingFields('position', pending?.parameters);
  const recorded = pending
    ? { camera: editPending(camera, timeMs, 'motion', motion, pending.parameters ? motionFields : undefined) }
    : recordPending(camera, ranges, timeMs, 'motion', motion, makeShotId(), 'position');
  if (recorded.shot) {
    const start = recorded.shot.startMs!;
    const end = start + recorded.shot.durationMs;
    const updated = recordShotPosition({ shot: recorded.shot, start, end }, timeMs === start ? 0 : 1,
      view, camera, targets, { recordRotation: true, preserveGazeFraming: true });
    return { ...sequence, cameras: sequence.cameras.map(item => item.id === camera.id ? recorded.camera : item),
      shots: [...ranges.map(item => ({ ...item.shot, startMs: item.start })), updated] };
  }
  const framing = withEye({ ...(pending?.framing ?? pose), ...rotation }, eye(motion));
  const next = pending && !pending.parameters ? recorded.camera
    : editPending(recorded.camera, timeMs, 'framing', framing, pendingFields('angle', pending?.parameters));
  return { ...sequence, cameras: sequence.cameras.map(item => item.id === camera.id ? next : item) };
}

function pendingFields(field: InspectorParameter, previous: InspectorParameter[] = []) {
  return [...new Set([field, ...previous.filter(item => inspectorLane(item) === inspectorLane(field))])];
}
