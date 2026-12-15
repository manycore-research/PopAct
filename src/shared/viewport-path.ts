import { bakeShot, eye, sampleRange } from './camera-sequence';
import { removeClips } from './clip-edit';
import { isStationHold } from './station-edit';
import type { Shot, ShotRange, ShootingCamera } from './cinematography';
import type { TargetLookup } from './camera-targets';

// Find the midpoint by distance travelled, so a slow half of the motion receives the same weight.
export function insertViewportStation(range: ShotRange, ranges: ShotRange[], camera: ShootingCamera, targets: TargetLookup) {
  const { shot } = range;
  if (shot.durationMs < 2 || isStationHold(shot) || shot.gapFill || shot.transition) return;
  const neighbors = shot.groupId ? ranges.filter(r => r.shot.id !== shot.id &&
    r.shot.cameraId === camera.id && r.shot.groupId === shot.groupId) : [];
  if ([range, ...neighbors].some(({ shot: member }) => member.sourceLocked || member.follow || member.lookAt ||
    member.framingTemplate || (member.gaze && member.gaze.mode !== 'free'))) return;
  const baked = bakeShot(range, ranges, camera.view, targets, camera.aspect);
  // Keep original edit handles, including those between two compiler samples.
  const samples = new Map(baked.keys.map(key => [key.at, key]));
  const markers = new Map(shot.keys.filter(key => !key.generated).map(key => [key.at, key.positionKey !== false]));
  for (const key of shot.parameterKeys ?? []) {
    if (key.x !== undefined || key.y !== undefined || key.z !== undefined) markers.set(key.at, true);
  }
  for (const [at, positionKey] of markers) {
    const view = samples.get(at)?.view ?? sampleRange(range, ranges, camera.view, range.start + at * shot.durationMs, targets, camera.aspect);
    samples.set(at, { at, view, positionKey, generated: false });
  }
  const pathKeys = [...samples.values()].sort((a, b) => a.at - b.at);
  const lengths = [0];
  let previous = eye(pathKeys[0].view);
  for (const key of pathKeys.slice(1)) {
    const position = eye(key.view);
    lengths.push(lengths[lengths.length - 1] + Math.hypot(...position.map((n, i) => n - previous[i])));
    previous = position;
  }
  const half = lengths[lengths.length - 1] / 2;
  if (half < 1e-6) return;
  const i = lengths.findIndex(length => length >= half);
  const before = pathKeys[i - 1].at, after = pathKeys[i].at;
  const t = before + (after - before) * (half - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
  const offset = Math.max(1, Math.min(shot.durationMs - 1, Math.round(t * shot.durationMs)));
  const time = range.start + offset, at = offset / shot.durationMs;
  const middle = { at, view: sampleRange(range, ranges, camera.view, time, targets, camera.aspect), positionKey: true };
  // Lens automation on a shot uses its original duration. Keep that time domain intact.
  if (shot.focusPull || shot.openingAperture !== undefined) {
    const keys = [...pathKeys.filter(key => key.at !== at), middle].sort((a, b) => a.at - b.at);
    return { shots: [{ ...baked, keys }], time };
  }
  const groupId = shot.groupId ?? crypto.randomUUID();
  function segment(from: number, to: number, id: string, startMs: number, durationMs: number): Shot {
    const keys = pathKeys.filter(key => key.at > from && key.at < to);
    keys.unshift(from === 0 ? pathKeys[0] : middle);
    keys.push(to === 1 ? pathKeys[pathKeys.length - 1] : middle);
    return { ...baked, pathMode: shot.pathMode, source: undefined, id, groupId, startMs, durationMs, view: keys[0].view,
      keys: keys.map(key => ({ ...key, at: (key.at - from) / (to - from) })) };
  }
  return { shots: [segment(0, at, shot.id, range.start, offset),
    segment(at, 1, crypto.randomUUID(), time, shot.durationMs - offset)], time };
}

// After deleting a station or segment, each surviving stretch is a separate selectable path.
export function deleteViewportClips(ranges: ShotRange[], ids: ReadonlySet<string>) {
  const affected = new Set(ranges.filter(r => ids.has(r.shot.id)).map(r => r.shot.groupId));
  const groups = new Map<string, { id: string; end: number }>();
  return removeClips(ranges, ids).map(shot => {
    if (!shot.groupId || !affected.has(shot.groupId)) return shot;
    const key = JSON.stringify([shot.cameraId, shot.groupId]);
    const previous = groups.get(key);
    const id = previous && previous.end !== shot.startMs ? crypto.randomUUID() : previous?.id ?? shot.groupId;
    groups.set(key, { id, end: shot.startMs + shot.durationMs });
    return { ...shot, groupId: id };
  });
}
