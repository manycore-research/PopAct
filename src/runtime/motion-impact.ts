import { eye } from '../shared/camera-geometry';
import { isSpatialObject, sceneObjects, type StudioProject } from '../shared/project';
import { type VideoFrameRequest } from '../shared/video-export';
import { motionFrame, motionWindow, type MotionQuery } from './motion-inspection';
import { round, rounded } from './shot-note-projection';
import { planFrames, planStill } from './video-frame-plan';

const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

function channels(scene: StudioProject, objectIds: string[]) {
  const objects = sceneObjects(scene).filter(isSpatialObject);
  const bases = objectIds.map(id => objects.find(o => o.objectId === id)?.position);
  return (timeMs: number, frame: Pick<VideoFrameRequest, 'objects' | 'view' | 'webCameraId'>) => {
    const { view, roots } = motionFrame(scene, timeMs, frame);
    return [
      view && [...eye(view), ...view.target], view && [view.yaw, view.pitch, view.fov ?? 45, ...(view.up ?? [])],
      ...objectIds.map((id, i) => roots.get(id) ?? bases[i])
    ];
  };
}

type MotionChannel =
  | { kind: 'camera'; id: 'cameraEyeTarget' | 'cameraAnglesFovUp' }
  | { kind: 'object'; id: string };

function metric(channel: MotionChannel, referenceMs: number, referenceDelta: number[] | undefined, fps: number) {
  let peak = 0;
  let nearest = Infinity;
  let nearestError: number | undefined;
  let nearFrames = 0;
  let nearMatches = 0;
  let firstMs: number | undefined;
  let lastMs: number | undefined;
  let maxStep = 0;
  let jumpMs: number | undefined;
  let prev: number[] | undefined;
  let prevShot: string | undefined;
  let count = 0;
  let gap = false;
  const shots = new Set<string>();
  function push(time: number, shot: string | undefined, a?: number[], b?: number[]) {
    if (!a || !b || a.length !== b.length) {
      gap = true;
      prev = undefined;
      return;
    }
    const delta = b.map((x, i) => x - a[i]);
    const norm = Math.hypot(...delta);
    if (referenceDelta) {
      const gap = Math.abs(time - referenceMs);
      const error = distance(referenceDelta, delta) / Math.hypot(...referenceDelta);
      if (gap < nearest) {
        nearest = gap;
        nearestError = error;
      }
      if (gap <= 1500 / fps + 0.01) {
        nearFrames++;
        if (error <= 0.1) nearMatches++;
      }
    }
    if (norm > 1e-5) {
      firstMs ??= time;
      lastMs = time;
      if (shot) shots.add(shot);
      count++;
      peak = Math.max(norm, peak);
    }
    if (prev && prevShot === shot) {
      const step = distance(delta, prev);
      if (step > maxStep) {
        maxStep = step;
        jumpMs = time;
      }
    }
    prev = delta;
    prevShot = shot;
  }
  function result() {
    if (!count && !gap && !referenceDelta) return;
    return { ...channel, changedFrames: count, incomplete: gap || undefined,
      firstMs: firstMs === undefined ? undefined : round(firstMs),
      lastMs: lastMs === undefined ? undefined : round(lastMs),
      nearestRelativeError: nearestError === undefined ? undefined : round(nearestError),
      nearMatches: referenceDelta ? [nearMatches, nearFrames] : undefined,
      shotIds: [...shots], peak: round(peak), maxStep: round(maxStep),
      abruptAtMs: peak && maxStep > peak / 2 && jumpMs !== undefined ? round(jumpMs) : undefined };
  }
  return { push, result };
}

// Diff the correction, not the authored motion. A deliberate cut resets the
// step detector. This checks sampled pivots and camera channels, not meshes.
export function motionImpact(before: StudioProject, after: StudioProject, query: MotionQuery) {
  const { timeMs, objectIds = [] } = query;
  const ids = [...new Set(objectIds)];
  const left = channels(before, ids);
  const right = channels(after, ids);
  const targetA = left(timeMs, planStill(before, timeMs).frame);
  const targetB = right(timeMs, planStill(after, timeMs).frame);
  const monitored: MotionChannel[] = [
    { kind: 'camera', id: 'cameraEyeTarget' }, { kind: 'camera', id: 'cameraAnglesFovUp' },
    ...ids.map(id => ({ kind: 'object' as const, id }))
  ];
  const shot = motionWindow(after, timeMs);
  const reference = monitored.map((channel, i) => {
    const a = targetA[i], b = targetB[i];
    if (!a || !b || a.length !== b.length) return { ...channel, delta: null };
    if (distance(a, b) > 1e-5) return { ...channel, delta: rounded(b.map((v, j) => v - a[j])) };
  });
  const at = reference.filter(row => row !== undefined);
  function scan(fps: 24 | 30) {
    const plan = (s: StudioProject) => planFrames(s, { projectId: s.projectId, revision: s.revision, fps });
    const a = plan(before), b = plan(after);
    if (a.range.startMs !== b.range.startMs || a.range.endMs !== b.range.endMs) {
      return { fps, unavailable: 'export_range_changed' };
    }
    const sampleSize = (scene: StudioProject) => Math.max(scene.cinematography?.objects?.length ?? 0, scene.webScene?.objects.length ?? 0);
    if (a.total > 5400 || a.total * Math.max(sampleSize(before), sampleSize(after)) > 500000) {
      return { fps, unavailable: 'frame_budget_exceeded' };
    }
    const metrics = monitored.map((channel, i) => metric(channel, timeMs, reference[i]?.delta ?? undefined, fps));
    let cutsChanged = false;
    for (let i = 0; i < a.total; i++) {
      const old = a.frameAt(i), next = b.frameAt(i);
      const oldShot = before.webScene ? motionWindow(before, old.time)?.shotId : old.shotId;
      const newShot = after.webScene ? motionWindow(after, next.time)?.shotId : next.shotId;
      if (oldShot !== newShot) cutsChanged = true;
      const x = left(old.time, old.frame), y = right(next.time, next.frame);
      metrics.forEach((m, j) => m.push(next.time, newShot, x[j], y[j]));
    }
    const results = metrics.map(m => m.result());
    const changes = results.filter(row => row !== undefined);
    const missedChannels = monitored.filter((_, i) => reference[i]?.delta && !results[i]?.changedFrames);
    return { fps, frames: a.total, changes, cutsChanged,
      outsideShot: shot && changes.some(c => c.shotIds.some(id => id !== shot.shotId)),
      missed: missedChannels.map(channel => channel.id), missedChannels };
  }
  return { timeMs, at, monitoredPivots: ids, shotId: shot?.shotId,
    basis: 'After minus before, world pivots and camera. abruptAtMs flags a same-shot step over half peak correction. nearMatches counts nearby frames within 10% of the reference correction, not a visual grade.',
    exports: [scan(24), scan(30)] };
}
