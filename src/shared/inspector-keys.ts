import { eye, inspectorAngles } from './camera-geometry';
import type { ParameterKey, PoseParameter } from './camera-parameters';
import type { KeyLane, PendingKey, Shot } from './cinematography';
import type { CameraView } from './project';

export const inspectorParameters = ['position', 'height', 'angle', 'pitch', 'fov', 'clipping'] as const;
export type InspectorParameter = (typeof inspectorParameters)[number];
const fields = {
  position: ['x', 'y', 'z'],
  height: ['y'],
  angle: ['rx', 'ry', 'rz', 'yaw', 'pitch'],
  pitch: ['pitch', 'rx', 'ry', 'rz'],
  fov: ['fov'],
  clipping: ['near', 'clippingEnabled']
} as const;

export function inspectorLane(parameter: InspectorParameter): KeyLane {
  return parameter === 'position' || parameter === 'height' ? 'motion' : 'framing';
}

export function pendingParameters(key: PendingKey) {
  return key.parameters ?? inspectorParameters.filter((p) => key[inspectorLane(p)]);
}

function isLens(p: InspectorParameter) {
  return p === 'fov' || p === 'clipping';
}
function poseParameters(key: ParameterKey) {
  return (
    key.parameters ??
    inspectorParameters.filter(
      (p) => !isLens(p) && fields[p].some((f) => key[f as PoseParameter] !== undefined)
    )
  );
}
export function inspectorKeyTimes(shot: Shot, p: InspectorParameter): number[] {
  if (isLens(p))
    return (shot.framingKeys ?? [])
      .filter((k) =>
        p === 'fov' ? k.fov !== undefined : k.near !== undefined || k.clippingEnabled !== undefined
      )
      .map((k) => k.at);
  const times = (shot.parameterKeys ?? []).filter((k) => poseParameters(k).includes(p)).map((k) => k.at);
  if (p === 'position' && shot.motion === 'keyframes')
    times.push(...shot.keys.filter((k) => !k.generated).map((k) => k.at));
  return times;
}

export function writeInspectorKey(
  shot: Shot,
  at: number,
  p: InspectorParameter,
  view?: CameraView,
  positionAxis?: 0 | 1 | 2
): Shot {
  if (isLens(p)) {
    const keys = shot.framingKeys ?? [];
    const old = keys.find((k) => Math.abs(k.at - at) < 1e-9);
    const next = { ...old, at: old?.at ?? at };
    if (p === 'fov') {
      if (view) next.fov = view.fov ?? 45;
      else delete next.fov;
    } else if (view) {
      next.near = view.near ?? 0.01;
      next.clippingEnabled = view.clippingEnabled !== false;
    } else {
      delete next.near;
      delete next.clippingEnabled;
    }
    const keep = keys.filter((k) => k !== old);
    if (Object.keys(next).length > 1) keep.push(next);
    return { ...shot, framingKeys: keep.sort((a, b) => a.at - b.at) };
  }
  if (
    p === 'position' &&
    shot.motion === 'keyframes' &&
    shot.keys.length &&
    !shot.parameterKeys?.some((k) => poseParameters(k).includes('position'))
  ) {
    const old = shot.keys.find((k) => Math.abs(k.at - at) < 1e-9);
    const keys = shot.keys.filter((k) => k !== old);
    if (view) keys.push({ ...old, at: old?.at ?? at, view, generated: false, ...(shot.bakedAspect && { positionKey: true }) });
    return { ...shot, keys: keys.sort((a, b) => a.at - b.at) };
  }
  const keys = shot.parameterKeys ?? [];
  const old = keys.find((k) => Math.abs(k.at - at) < 1e-9);
  const parameters = new Set(old ? poseParameters(old) : []);
  const next: ParameterKey = { ...old, at: old?.at ?? at };
  if (view) {
    parameters.add(p);
    const [x, y, z] = eye(view);
    if (p === 'position') {
      if (positionAxis === undefined) Object.assign(next, { x, y, z });
      else next[(['x', 'y', 'z'] as const)[positionAxis]] = [x, y, z][positionAxis];
    }
    if (p === 'height') next.y = y;
    if (p === 'pitch' || p === 'angle') {
      [next.rx, next.ry, next.rz] = inspectorAngles(view);
      if (shot.parameterKeys?.some((k) => k.pitch !== undefined)) next.pitch = view.pitch;
      if (shot.parameterKeys?.some((k) => k.yaw !== undefined)) next.yaw = view.yaw;
    }
  } else {
    parameters.delete(p);
    for (const field of fields[p]) {
      if (![...parameters].some((other) => (fields[other] as readonly string[]).includes(field)))
        delete next[field as PoseParameter];
    }
  }
  const keep = keys.filter((k) => k !== old);
  next.parameters = [...parameters];
  if (Object.keys(next).some((k) => k !== 'at' && k !== 'parameters')) keep.push(next);
  return { ...shot, parameterKeys: keep.sort((a, b) => a.at - b.at) };
}
