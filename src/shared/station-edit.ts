import { bakeShot, gazeOffsetForView, sampleRange } from './camera-sequence';
import { aimWithRoll, eye, orientation, withEye } from './camera-geometry';
import { refreshBakedKeyframes } from './camera-samples';
import type { TargetLookup } from './camera-targets';
import { mergeParameter, parameterKeys } from './camera-parameters';
import { sampleShot, type Shot, type ShotKey, type ShotRange, type ShootingCamera } from './cinematography';
import { writeInspectorKey } from './inspector-keys';
import type { CameraView, Vector3 } from './project';
import { stationPathMode } from './station-curve';

export function translateView(view: CameraView, from: Vector3, to: Vector3): CameraView {
  return { ...view, target: view.target.map((v, i) => v + to[i] - from[i]) as Vector3 };
}
export function setStation(
  shot: Shot,
  at: number,
  view: CameraView,
  delta: Partial<Pick<ShotKey, 'incoming' | 'outgoing' | 'positionKey'>> = {}
) {
  const previous = shot.keys.find((k) => k.at === at);
  const key = { ...previous, at, view, generated: false, ...(shot.bakedAspect && { positionKey: true }), ...delta };
  return {
    ...shot,
    motion: 'keyframes' as const,
    keys: [...shot.keys.filter((k) => k.at !== at), key].sort((a, b) => a.at - b.at)
  };
}

export function stationGaze(view: CameraView, target: Vector3) {
  return aimWithRoll(view, target);
}

export function translateShot(shot: Shot, base: CameraView, from: Vector3, to: Vector3): Shot {
  const move = (v: CameraView) => translateView(v, from, to);
  const fields = ['x', 'y', 'z'] as const;
  return {
    ...shot,
    view: move(shot.view ?? base),
    keys: shot.keys.map((k) => ({ ...k, view: move(k.view) })),
    source: shot.source && { ...shot.source, view: move(shot.source.view ?? base) },
    parameterKeys: shot.parameterKeys?.map((k) => {
      const result = { ...k };
      fields.forEach((f, i) => {
        if (k[f] !== undefined) result[f] = k[f]! + to[i] - from[i];
      });
      return result;
    })
  };
}

// Freeze the outgoing follow displacement into the authored path at the edit time.
export function changeFollow<T extends Shot | ShootingCamera>(owner: T, base: CameraView, id: string | undefined,
  time: number, targets: TargetLookup): T {
  if (owner.follow?.id === id) return owner;
  const origin = owner.follow?.origin ?? [0, 0, 0];
  const current = owner.follow && targets(owner.follow.id, time) || origin;
  const follow = id ? { id, origin: targets(id, time) ?? [0,0,0] as Vector3 } : undefined;
  if ('keys' in owner) return { ...translateShot(owner, base, origin, current), follow } as T;
  const move = (v: CameraView) => translateView(v, origin, current);
  return { ...owner, view: move(owner.view), follow, pending: owner.pending?.map(key => ({ ...key,
    ...(key.motion && {motion:move(key.motion)}), ...(key.framing && {framing:move(key.framing)}) })) };
}

export function isStationHold(shot: Shot) {
  if (shot.path || shot.transition || shot.gapFill) return false;
  if (shot.motion === 'hold') return true;
  return shot.motion === 'keyframes' && shot.keys.length === 1 && shot.keys[0].at === 0 &&
    !shot.parameterKeys?.some(key => key.x !== undefined || key.y !== undefined || key.z !== undefined);
}

// A hold and the adjoining move endpoints describe one physical station.
export function stationMembers(ranges: ShotRange[], item: ShotRange, at: number) {
  const ms = item.start + at * item.shot.durationMs;
  const group = item.shot.groupId;
  const members = new Map([[item.shot.id, at]]);
  if (!group || (at !== 0 && at !== 1 && !isStationHold(item.shot))) return members;
  const track = ranges.filter((r) => r.shot.cameraId === item.shot.cameraId && r.shot.groupId === group);
  const times = new Set([ms]);
  for (const r of track) {
    if (isStationHold(r.shot) && r.start <= ms && ms <= r.end) {
      times.add(r.start);
      times.add(r.end);
    }
  }
  for (const r of track) {
    if (times.has(r.start)) members.set(r.shot.id, 0);
    else if (times.has(r.end)) members.set(r.shot.id, 1);
  }
  return members;
}

export function stationLocalView(shot: Pick<Shot, 'follow'>, view: CameraView, ms: number, targets: TargetLookup) {
  const offset = shot.follow && targets(shot.follow.id, ms);
  return offset && shot.follow ? translateView(view, offset, shot.follow.origin) : view;
}

export function recordShotPosition(range: ShotRange, at: number, view: CameraView, owner: ShootingCamera,
  targets: TargetLookup, { recordRotation = false, preserveGazeFraming = false } = {}) {
  const { shot } = range;
  const timeMs = range.start + at * shot.durationMs;
  const local = stationLocalView(shot, view, timeMs, targets);
  const position = eye(local);
  let editable = shot;
  if (shot.motion !== 'keyframes') {
    if (isStationHold(shot)) {
      editable = { ...shot, keys: [{ at: 0, view: sampleShot(shot, owner.view, 0) }] };
    } else {
      // Bake the procedural motion in its authored space and keep the live camera bindings.
      const unbound = { ...range, shot: { ...shot, follow: undefined, lookAt: undefined, lookAtPart: undefined,
        gaze: undefined, preserveComposition: undefined } };
      const baked = bakeShot(unbound, [unbound], owner.view, targets, owner.aspect);
      const bindings = { follow: shot.follow, lookAt: shot.lookAt, lookAtPart: shot.lookAtPart,
        gaze: shot.gaze, preserveComposition: shot.preserveComposition, framingTemplate: shot.framingTemplate };
      editable = { ...baked, ...bindings,
        source: shot.source ?? (baked.source && { ...baked.source, ...bindings }) };
    }
  }
  const existing = editable.keys.find(key => Math.abs(key.at - at) < 1e-9);
  const keyTime = existing?.at ?? at;
  const original = existing?.view ?? sampleShot(editable, owner.view, keyTime);
  const automaticFraming = preserveGazeFraming && (shot.preserveComposition || shot.framingTemplate);
  const pose = { ...original, ...(recordRotation && { yaw: local.yaw, pitch: local.pitch, up: local.up }),
    ...(preserveGazeFraming && { gazeOffset: automaticFraming ? undefined : gazeOffsetForView(view, shot, timeMs, targets) }) };
  let result: Shot = setStation({ ...editable, pathMode: stationPathMode(shot) }, keyTime,
    withEye(pose, position), { positionKey: true });
  if (recordRotation && parameterKeys(editable, 'framing').length) {
    result = writeInspectorKey(result, keyTime, 'angle', local);
  }
  if (parameterKeys(editable, 'motion').length) {
    for (const [axis, field] of (['x', 'y', 'z'] as const).entries()) {
      result = { ...result, parameterKeys: mergeParameter(result, keyTime, field, position[axis]) };
    }
  }
  if (automaticFraming) {
    const editedRange = { ...range, shot: result };
    const reference = sampleRange(editedRange, [editedRange], owner.view, timeMs, targets, owner.aspect);
    result = setStation(result, keyTime, { ...withEye(pose, position),
      gazeOffset: gazeOffsetForView(view, shot, timeMs, targets, reference) });
  }
  return refreshBakedKeyframes(result, keyTime, keyTime, {
    position: eye(original).some((value, axis) => Math.abs(value - position[axis]) > 1e-8),
    rotation: recordRotation && Math.abs(orientation(original).dot(orientation(local))) < 1 - 1e-12
  });
}

export function recordShotPositions(ranges: ShotRange[], item: ShotRange, at: number, view: CameraView,
  owner: ShootingCamera, targets: TargetLookup, preserveGazeFraming = false) {
  const time = item.start + at * item.shot.durationMs;
  const shared = (at === 0 || at === 1) && item.shot.groupId;
  return ranges.map(range => {
    if (range === item) return recordShotPosition(range, at, view, owner, targets, { recordRotation: true, preserveGazeFraming });
    const { shot } = range;
    if (!shared || shot.groupId !== shared || shot.cameraId !== owner.id ||
      shot.sourceLocked || shot.transition || shot.gapFill || (at === 0 ? range.end !== time : range.start !== time)) return shot;
    const opening = sampleRange(item, ranges, owner.view, time, targets, owner.aspect);
    const adjacent = sampleRange(range, ranges, owner.view, time, targets, owner.aspect);
    const sameRotation = Math.abs(orientation(opening).dot(orientation(adjacent))) > 1 - 1e-9;
    return recordShotPosition(range, 1 - at, view, owner, targets, {
      recordRotation: sameRotation, preserveGazeFraming: sameRotation && preserveGazeFraming
    });
  });
}

export function editStationPose(
  ranges: ShotRange[],
  item: ShotRange,
  at: number,
  next: CameraView,
  owner: ShootingCamera,
  targets: TargetLookup
) {
  const members = stationMembers(ranges, item, at);
  return ranges.map((r) => {
    const endpoint = members.get(r.shot.id);
    if (endpoint === undefined) return r.shot;
    const ms = r.start + endpoint * r.shot.durationMs;
    const original = sampleRange(r, ranges, owner.view, ms, targets, owner.aspect);
    // A procedural motion needs its sampled curve when it first acquires an editable station.
    const procedural = r.shot.motion !== 'keyframes' && !isStationHold(r.shot);
    let shot = procedural ? bakeShot(r, ranges, owner.view, targets, owner.aspect) : r.shot;
    if (procedural && (r.shot.lookAt || r.shot.gaze?.mode === 'world')) {
      // Keep the live target after baking the procedural path for a position edit.
      const { gaze, lookAt, lookAtPart, preserveComposition } = r.shot;
      shot = { ...shot, gaze, lookAt, lookAtPart, preserveComposition };
    }
    const local = stationLocalView(shot, next, ms, targets);
    if (shot.motion === 'hold' && !shot.parameterKeys?.length) return { ...shot, view: local };
    if (isStationHold(shot) && shot.motion === 'keyframes')
      return { ...shot, view: local, keys: shot.keys.map(key => ({ ...key, view: local })) };
    let result = setStation(shot, endpoint, local);
    if (shot.parameterKeys?.length) {
      const position = eye(local);
      for (const [i, f] of (['x', 'y', 'z'] as const).entries()) {
        if (shot.parameterKeys.some((k) => k[f] !== undefined))
          result.parameterKeys = mergeParameter(result, endpoint, f, position[i]);
      }
    }
    const position = eye(next);
    return refreshBakedKeyframes(result, endpoint, endpoint, {
      position: eye(original).some((value, axis) => Math.abs(value - position[axis]) > 1e-8),
      rotation: Math.abs(orientation(original).dot(orientation(next))) < 1 - 1e-12
    });
  });
}
