import { editLightMotion, sampleLightMotion } from './light-motion-keys';
import { activeLightChannels } from './light-animation';
import type { TargetLookup } from './camera-targets';
import { objectTimelineEnd, type ObjectTrack } from './object-animation';
import type { ModelScene } from './modeling';
import type { Vector3 } from './project';

export type Softbox = NonNullable<ModelScene['softboxes']>[number];

export function setSoftboxKey(box: Softbox, time: number, position?: Vector3): Softbox {
  const original = box.positionKeys ?? [];
  const stop = original.findIndex(key => key.time > time);
  const index = (stop < 0 ? original.length : stop) - 1;
  const first = original[index], last = original[index + 1];
  if (first && last && !last.breakBefore && (last.motionKeys || !Number.isInteger(time)) && (position || time !== first.time)) {
    return editLightMotion(box, first.time, time, position ? time : undefined, position);
  }
  if (position && first?.time === time && first.motionKeys && index > 0 && (!last || last.breakBefore)) {
    return editLightMotion(box, original[index - 1].time, time, time, position);
  }
  const stationTime = Math.round(time);
  const existing = original.find(key => key.time === stationTime);
  const keys = original.filter(key => key.time !== stationTime);
  if (position) keys.push({ ...existing, time: stationTime, position });
  else if (existing?.breakBefore) {
    const next = keys.findIndex(key => key.time > stationTime);
    if (next >= 0) keys[next] = { ...keys[next], breakBefore: true };
  }
  return { ...box, positionKeys: keys.sort((a, b) => a.time - b.time) };
}

export function moveSoftboxKey(box: Softbox, fromMs: number, toMs: number): Softbox {
  const keys = box.positionKeys;
  if (!keys?.some(key => key.time === fromMs) || keys.some(key => key.time === toMs)) return box;
  return { ...box, positionKeys: keys.map(key => key.time === fromMs ? { ...key, time: toMs } : key)
    .sort((a, b) => a.time - b.time) };
}

function keyedPosition(box: Softbox, time: number): Vector3 {
  const keys = box.positionKeys;
  if (box.animationMuted || !keys?.length) return box.position;
  if (time <= keys[0].time) return keys[0].position;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.position;
  let left = 0, right = keys.length - 1;
  while (right - left > 1) {
    const mid = (left + right) >>> 1;
    if (keys[mid].time <= time) left = mid;
    else right = mid;
  }
  const a = keys[left], b = keys[right];
  if (b.breakBefore) return a.position;
  const u = (time - a.time) / (b.time - a.time);
  if (b.motionKeys) return sampleLightMotion(b.motionKeys, u, a.position);
  return a.position.map((v, i) => v + (b.position[i] - v) * u) as Vector3;
}

function translate(point: Vector3, from: Vector3, to: Vector3): Vector3 {
  return point.map((n, i) => n + (to[i] - from[i])) as Vector3;
}

export function softboxPosition(box: Softbox, time: number, targets?: TargetLookup): Vector3 {
  return lightWorldPosition(box, time, keyedPosition(box, time), targets);
}

export function lightWorldPosition(box: Softbox, time: number, position: Vector3, targets?: TargetLookup): Vector3 {
  const target = box.follow && targets?.(box.follow.id, time);
  return box.follow && target ? translate(position, box.follow.origin, target) : position;
}

// Convert a world-space edit back into the coordinates stored on the light.
export function softboxAuthoredPosition(box: Softbox, time: number, world: Vector3, targets?: TargetLookup): Vector3 {
  const target = box.follow && targets?.(box.follow.id, time);
  return box.follow && target ? translate(world, target, box.follow.origin) : world;
}

export function changeSoftboxFollow(box: Softbox, id: string, time: number, targets: TargetLookup): Softbox {
  const followOrigin = id ? targets(id, time) : undefined;
  const previous = box.follow && targets(box.follow.id, time);
  const rebase = (point: Vector3) => previous && box.follow ? translate(point, box.follow.origin, previous) : point;
  return { ...box, follow: followOrigin ? { id, origin: followOrigin } : undefined, position: rebase(box.position),
    positionKeys: box.positionKeys?.map(key => ({ ...key, position: rebase(key.position), motionKeys: key.motionKeys?.map(p => ({ ...p, position: rebase(p.position) })) })) };
}

export function softboxTarget(box: Softbox, time: number, targets?: TargetLookup): Vector3 {
  return (box.lookAt && targets?.(box.lookAt, time)) || box.target;
}

// At a coincident aim point, preserve the direction of the authored fixture.
export function softboxAimPosition(box: Softbox, position: Vector3, target = box.target): Vector3 {
  return position.every((v, i) => v === target[i]) ? translate(target, box.target, box.position) : position;
}

// Local -Z emits light. Compose yaw, pitch and roll in that order before any authored rotation offset.
export function softboxAimAngles(box: Softbox, position: Vector3, target: Vector3): Vector3 {
  const aim = softboxAimPosition(box, position, target);
  const [x, y, z] = aim.map((v, i) => v - target[i]);
  const horizontal = Math.hypot(x, z);
  const yaw = horizontal ? Math.atan2(x, z) * 180 / Math.PI : -Math.sign(y) * 90;
  return [-Math.atan2(y, horizontal) * 180 / Math.PI, yaw, box.roll ?? 0];
}

// Freeze scene-bound targets at the chosen time so the preset works in another project.
export function lightPreset(box: Softbox, time: number, targets: TargetLookup) {
  const { objectId, follow, lookAt, ...preset } = changeSoftboxFollow(box, '', time, targets);
  preset.target = softboxTarget(box, time, targets);
  preset.position = softboxAimPosition(box, preset.position, preset.target);
  return preset;
}

export type SoftboxPath = 'straight' | 's-curve' | 'semicircle';

export function appendSoftboxPath(box: Softbox, path: SoftboxPath, time: number, targets: TargetLookup): Softbox {
  const keys = box.positionKeys ?? [];
  const start = Math.max(Math.round(time), keys.at(-1)?.time ?? 0);
  const base = keyedPosition(box, start);
  const world = softboxPosition(box, start, targets);
  const target = softboxTarget(box, start, targets);
  const dx = world[0] - target[0], dz = world[2] - target[2];
  const distance = Math.hypot(dx, dz);
  const radius = Math.max(0.5, distance);
  const x = distance ? dx / distance : 1, z = distance ? dz / distance : 0;
  const steps = path === 'straight' ? 1 : 8;
  const next = [...keys];
  if (next.at(-1)?.time !== start) next.push({ time: start, position: base });
  for (let i = 1; i <= steps; i++) {
    const u = i / steps;
    const along = path === 'semicircle' ? Math.sin(Math.PI * u) : 2 * u;
    const across = path === 'semicircle' ? Math.cos(Math.PI * u) - 1 : path === 's-curve' ? Math.sin(2 * Math.PI * u) / 2 : 0;
    next.push({ time: start + 3000 * u, position: [
      base[0] + radius * (across * x - along * z), base[1], base[2] + radius * (across * z + along * x)
    ] });
  }
  return { ...box, positionKeys: next };
}

export function softboxTimeRange(boxes: ModelScene['softboxes'], tracks: readonly ObjectTrack[] = []) {
  let startMs = Infinity, endMs = 0;
  for (const box of boxes ?? []) {
    for (const channel of activeLightChannels(box)) {
      const track = box.animation?.[channel];
      if (box.animationMuted || !track?.length) continue;
      startMs = Math.min(startMs, track[0].time);
      endMs = Math.max(endMs, track[track.length - 1].time);
    }
    const keys = box.animationMuted || box.type === 'mesh' ? undefined : box.positionKeys;
    if (keys?.length) {
      startMs = Math.min(startMs, keys[0].time);
      endMs = Math.max(endMs, keys[keys.length - 1].time);
    }
    for (const track of tracks) {
      if (track.hidden || track.part) continue;
      const bound = box.type === 'mesh' ? track.id === box.meshBinding?.objectId : track.id === box.follow?.id || track.id === box.lookAt;
      if (!bound) continue;
      startMs = Math.min(startMs, track.keys[0]?.time ?? Infinity,
        track.segments?.[0]?.startMs ?? Infinity, track.clips?.[0]?.startMs ?? Infinity);
      endMs = Math.max(endMs, objectTimelineEnd([track]));
    }
  }
  return Number.isFinite(startMs) ? { startMs, endMs } : undefined;
}
