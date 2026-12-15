import {
  inspectorLane,
  inspectorParameters,
  pendingParameters,
  writeInspectorKey,
  type InspectorParameter
} from './inspector-keys';
import type { CameraView } from './project';
import { sampleShot,type KeyLane, type PendingKey, type Shot, type ShotRange, type ShootingCamera } from './cinematography';
import { applyParameters } from './camera-parameters';

export function pendingAt(camera: ShootingCamera, time: number, lane: KeyLane) {
  return camera.pending?.find((key) => key.time === time && key[lane]);
}

export function pendingView(camera: ShootingCamera, key?: PendingKey): CameraView {
  if (!key?.parameters) return key?.motion ?? key?.framing ?? camera.view;
  let sample: Shot = { id:'pending', cameraId:camera.id, durationMs:1, motion:'hold', keys:[] };
  for (const p of key.parameters) sample = writeInspectorKey(sample,0,p,key[inspectorLane(p)]);
  const pose = applyParameters(sample, sampleShot(sample, camera.view, 0), 0);
  const gazeOffset = key.framing?.gazeOffset ?? key.motion?.gazeOffset;
  return gazeOffset ? { ...pose, gazeOffset } : pose;
}

export function editPending(
  camera: ShootingCamera,
  time: number,
  lane: KeyLane,
  value?: CameraView,
  parameters?: InspectorParameter[]
) {
  const pending = (camera.pending ?? []).filter((key) => key.time !== time);
  const previous = camera.pending?.find((k) => k.time === time);
  const key = { ...previous, time, [lane]: value };
  if (parameters || previous?.parameters) {
    const other = previous ? pendingParameters(previous).filter((p) => inspectorLane(p) !== lane) : [];
    key.parameters = [
      ...other,
      ...(value ? (parameters ?? inspectorParameters.filter((p) => inspectorLane(p) === lane)) : [])
    ];
  }
  if (key.motion || key.framing) pending.push(key);
  return { ...camera, pending: pending.sort((a, b) => a.time - b.time) };
}

export function recordPending(
  camera: ShootingCamera,
  ranges: ShotRange[],
  time: number,
  lane: KeyLane,
  view: CameraView,
  id: string,
  parameter?: InspectorParameter
) {
  const existing = camera.pending?.find((key) => key.time === time);
  const track = ranges.filter((r) => r.shot.cameraId === camera.id);
  const neighbor =
    !existing &&
    camera.pending?.find(
      (key) => !track.some((r) => r.start <= Math.max(key.time, time) && r.end >= Math.min(key.time, time))
    );
  const parameters = parameter
    ? [
        ...new Set([
          ...(existing ? pendingParameters(existing).filter((p) => inspectorLane(p) === lane) : []),
          parameter
        ])
      ]
    : undefined;
  if (!neighbor) return { camera: editPending(camera, time, lane, view, parameters) };
  const pair: PendingKey[] = [neighbor, { time, [lane]: view, parameters }].sort((a, b) => a.time - b.time);
  const motion = pair.flatMap((key, i) => (key.motion && !key.parameters ? [{ at: i, view: key.motion }] : []));
  const framingKeys = pair.flatMap((key, i) =>
    key.framing && !key.parameters
      ? [{ at: i, distance: key.framing.distance, fov: key.framing.fov, near: key.framing.near, far: key.framing.far }]
      : []
  );
  // A channel with just one captured value holds it for the entire new interval.
  if (motion.length === 1) motion[0].at = 0;
  if (framingKeys.length === 1) framingKeys[0].at = 0;
  let shot: Shot = {
    id,
    cameraId: camera.id,
    ...(camera.gaze && { gaze: camera.gaze }),
    ...(camera.follow && { follow: camera.follow }),
    ...(camera.lookAt && { lookAt: camera.lookAt, ...(camera.lookAtPart && { lookAtPart: camera.lookAtPart }) }),
    startMs: pair[0].time,
    durationMs: pair[1].time - pair[0].time,
    motion: 'keyframes',
    view: { ...pendingView(camera,pair[0]), rectified:camera.view.rectified },
    keys: motion,
    framingKeys
  };
  for (const [index, key] of pair.entries()) {
    for (const p of key.parameters ?? []) shot = writeInspectorKey(shot, index, p, key[inspectorLane(p)]);
    const pose = pendingView(camera, key);
    if (pose.gazeOffset && !shot.keys.some(entry => entry.at === index)) {
      shot.keys.push({ at: index, view: pose });
    }
  }
  shot.keys.sort((a, b) => a.at - b.at);
  return { camera: { ...camera, pending: camera.pending!.filter((k) => k !== neighbor) }, shot };
}
