import { sampleLens } from './camera-samples';
import { inspectorLane, type InspectorParameter } from './inspector-keys';
import { eye, inspectorAngles, withInspectorAngles } from './camera-geometry';
import type { CameraView, Vector3 } from './project';
import type { Shot } from './cinematography';
export type PoseParameter = 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'rx' | 'ry' | 'rz';
export type ParameterKey = { at: number; parameters?: InspectorParameter[] } & Partial<Record<PoseParameter, number>>;
const positionFields = ['x', 'y', 'z'] as const;
export function parameterKeys(shot: Shot, lane: 'motion' | 'framing') {
  const fields = lane === 'motion' ? positionFields : (['yaw', 'pitch', 'rx', 'ry', 'rz'] as const);
  return shot.parameterKeys?.filter((k) => fields.some((f) => k[f] !== undefined)) ?? [];
}
export function mergeParameter(shot: Shot, at: number, field: PoseParameter, value: number) {
  const previous = shot.parameterKeys ?? [];
  const key = previous.find((k) => Math.abs(k.at - at) < 1e-9);
  return [...previous.filter((k) => k !== key), { ...key, at: key?.at ?? at, [field]: value }].sort(
    (a, b) => a.at - b.at
  );
}
export function applyParameters(shot: Shot, view: CameraView, at: number): CameraView {
  if (!shot.parameterKeys?.length) return view;
  function value(field: PoseParameter, base: number) {
    const keys = shot.parameterKeys!.filter((k) => k[field] !== undefined);
    if (!keys.length) return base;
    const right = keys.findIndex((k) => k.at >= at);
    if (right < 0) return keys.at(-1)![field]!;
    if (right === 0) return keys[0][field]!;
    const a = keys[right - 1], b = keys[right];
    const u = (at - a.at) / (b.at - a.at);
    if (field === 'x' || field === 'y' || field === 'z') return a[field]! + (b[field]! - a[field]!) * u;
    let previous = keys[0][field]!;
    const angles = keys.map(key => {
      const delta = (key[field]! - previous) * Math.PI / 180;
      return (previous += Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI);
    });
    return sampleLens(keys, right - 1, u, (_, i) => angles[i], keys.length > 2 ? 'continuous' : 'linear');
  }
  const original = eye(view),
    position = positionFields.map((f, i) => value(f, original[i])) as Vector3;
  const axes = ['rx', 'ry', 'rz'] as const;
  const oriented = shot.parameterKeys.some((k) => axes.some((axis) => k[axis] !== undefined))
    ? withInspectorAngles(view, inspectorAngles(view).map((n, i) => value(axes[i], n)) as Vector3)
    : view;
  const next = { ...oriented, yaw: value('yaw', oriented.yaw), pitch: value('pitch', oriented.pitch) };
  const moved = eye(next);
  next.target = next.target.map((v, i) => v + position[i] - moved[i]) as Vector3;
  return next;
}
export function changeParameterTime(keys: ParameterKey[], lane: 'motion' | 'framing', from: number, to?: number) {
  const fields = lane === 'motion' ? positionFields : (['yaw', 'pitch', 'rx', 'ry', 'rz'] as const);
  const result = keys.map((k) => ({ ...k }));
  const old = result.find((k) => k.at === from);
  if (!old) return keys;
  const target = to === undefined ? undefined : (result.find((k) => k.at === to) ?? ({ at: to } as ParameterKey));
  for (const field of fields) {
    if (target && old[field] !== undefined) target[field] = old[field];
    delete old[field];
  }
  if (old.parameters) {
    const moved = old.parameters.filter((p) => inspectorLane(p) === lane);
    if (target) target.parameters = [...new Set([...(target.parameters ?? []), ...moved])];
    old.parameters = old.parameters.filter((p) => inspectorLane(p) !== lane);
  }
  if (target && !result.includes(target)) result.push(target);
  return result.filter((k) => Object.keys(k).some((f) => f !== 'at' && f !== 'parameters')).sort((a, b) => a.at - b.at);
}
