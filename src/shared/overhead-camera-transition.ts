import { cameraRoll, eye, rad, withCameraRoll } from './camera-geometry';
import { constrainCamera, sampleRange } from './camera-sequence';
import { canPaceCameraShot } from './camera-pacing';
import { sceneTargets, type TargetLookup } from './camera-targets';
import { sampleShot, shotRanges, visibleShotRanges, type ShootingCamera, type Shot, type ShotKey, type ShotRange } from './cinematography';
import { isSpatialObject, sceneObjects, type CameraView, type StudioProject, type Vector3 } from './project';
import { Vec3 } from './spatial-math';
import { framingClearance } from './transition-framing';

const angleDelta = (from: number, to: number) => ((to - from + 180) % 360 + 360) % 360 - 180;
const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const distance = (a: Vector3, b: Vector3) => new Vec3(...a).distance(new Vec3(...b));

function eligible(shot: Shot) {
  return shot.durationMs >= 800 && shot.keys.length <= 128 && shot.easePositionEnds !== false && !shot.follow &&
    !shot.source && !shot.lookAtPart && !shot.framingTemplate && !shot.preserveComposition &&
    !shot.focusPull && !shot.reversePath && canPaceCameraShot(shot);
}

function orbitStations(shot: Shot, owner: ShootingCamera) {
  if (eligible(shot)) return shot.keys;
  const legacyOrbit = shot.motion === 'orbit-left' || shot.motion === 'orbit-right';
  if (!legacyOrbit || shot.keys.length || shot.path || !eligible({
    ...shot, motion: 'keyframes', keys: [{ at: 0, view: owner.view }, { at: 1, view: owner.view }]
  })) return;
  return Array.from({ length: 7 }, (_, i) => {
    const at = i / 6;
    return { at, view: sampleShot(shot, owner.view, at) };
  });
}

function isOrbit(views: CameraView[]) {
  if (views.length < 3) return false;
  const turns = views.slice(1).map((view, i) => angleDelta(views[i].yaw, view.yaw));
  const sweep = turns.reduce((sum, turn) => sum + turn, 0);
  const pitches = views.map(view => view.pitch);
  const distances = views.map(view => view.distance);
  return Math.abs(sweep) >= 40 && turns.every(turn => Math.abs(turn) < 2 || (Math.abs(turn) <= 100 && Math.sign(turn) === Math.sign(sweep))) &&
    Math.max(...pitches) <= 65 && Math.max(...pitches) - Math.min(...pitches) <= 10 &&
    Math.max(...distances) <= Math.min(...distances) * 1.3;
}

function fixedView(shot: Shot, owner: ShootingCamera, key: ShotKey, start: number, targets: TargetLookup) {
  const view = sampleShot(shot, owner.view, key.at);
  return constrainCamera(view, shot, start + shot.durationMs * key.at, targets);
}

function overheadStations(opening: CameraView, ending: CameraView) {
  // Just off the vertical pole, world up still defines a heading even without a saved roll.
  const pitch = Math.min(ending.pitch, 89.9);
  const targetDrop = Math.max(0, opening.target[1] - ending.target[1]);
  const end = {
    ...ending, pitch,
    distance: Math.max(ending.distance, opening.distance + targetDrop / Math.sin(pitch * rad))
  };
  const yaw = angleDelta(opening.yaw, end.yaw);
  const roll = cameraRoll(opening);
  const turn = angleDelta(roll, cameraRoll(end));
  // Keep neighbouring orientations close as yaw and pitch change together.
  const at = Array.from({ length: 19 }, (_, index) => index / 20).concat(1);
  return at.map(t => {
    if (t === 0) return { at: t, view: opening };
    const lift = smooth(Math.min(1, t / 0.9));
    const heading = smooth(Math.min(1, t / 0.78));
    const pose: CameraView = {
      ...opening,
      target: [
        mix(opening.target[0], end.target[0], lift),
        mix(opening.target[1], end.target[1], lift),
        mix(opening.target[2], end.target[2], lift)
      ],
      yaw: opening.yaw + yaw * heading,
      pitch: mix(opening.pitch, end.pitch, lift),
      distance: mix(opening.distance, end.distance, lift),
      fov: mix(opening.fov ?? 45, end.fov ?? 45, lift),
      near: mix(opening.near ?? 0.01, end.near ?? 0.01, lift),
      far: mix(opening.far ?? 1000, end.far ?? 1000, lift)
    };
    return { at: t, view: withCameraRoll(pose, roll + turn * heading) };
  });
}

function subjectCorners(project: StudioProject, target: Vector3, subjectId: string | undefined,
  targets: TargetLookup, time: number, orbitDistance: number) {
  if (subjectId) return targets.bounds?.(subjectId, time)?.corners ?? [];
  const candidates = sceneObjects(project).filter(isSpatialObject).filter(object =>
    (!('role' in object) || object.role !== 'surroundings') && distance(object.position, target) < orbitDistance
  );
  const bounds = candidates.flatMap(object => {
    if (!object.objectId) return [];
    const box = targets.bounds?.(object.objectId, time);
    if (!box || !Number.isFinite(box.center.x + box.center.y + box.center.z)) return [];
    return [{ box, distance: box.center.distance(new Vec3(...target)) }];
  }).sort((a, b) => a.distance - b.distance);
  const closest = bounds[0];
  if (!closest || closest.distance > orbitDistance / 3) return [];
  // Several pieces can share a subject's pivot, such as an exploded product.
  return bounds.filter(item => item.distance <= closest.distance + orbitDistance * 0.04)
    .flatMap(item => item.box.corners);
}

function framePair(shots: [Shot, Shot], corners: Vec3[], targets: TargetLookup, aspect: number): [Shot, Shot] {
  if (!corners.length) return shots;
  // Keep the orbit's entry pose. Ease back during the orbit, then carry the same clearance through the lift.
  let adjusted = shots;
  for (let pass = 0; pass < 3; pass++) {
    let pullback = 0;
    let farRoom = Infinity;
    for (const range of shotRanges(adjusted)) {
      const initial = range.shot.keys[0].view;
      const samples = Math.min(240, Math.max(60, Math.ceil(range.shot.durationMs * 30 / 1000)));
      const from = range.shot === adjusted[0] ? Math.ceil(samples * 0.75) : 0;
      for (let frame = from; frame <= samples; frame++) {
        const time = range.start + range.shot.durationMs * frame / samples;
        const view = sampleRange(range, [range], initial, time, targets, aspect);
        const clearance = framingClearance(view, eye(view), corners, aspect, 0.04);
        pullback = Math.max(pullback, clearance.pullback);
        farRoom = Math.min(farRoom, clearance.farRoom);
      }
    }
    const extendFar = Math.max(0, pullback * 1.01 - farRoom);
    if (!Number.isFinite(pullback + extendFar) || (pullback <= 1e-5 && extendFar <= 1e-5)) break;
    const widen = (shot: Shot, ramp: boolean): Shot => {
      const keys = shot.keys.map(key => {
        const weight = ramp ? smooth(Math.min(1, key.at / 0.75)) : 1;
        return {
          ...key,
          view: {
            ...key.view,
            distance: key.view.distance + pullback * weight,
            far: (key.view.far ?? 1000) + extendFar * weight
          }
        };
      });
      return { ...shot, keys, view: keys[0].view };
    };
    adjusted = [widen(adjusted[0], true), widen(adjusted[1], false)];
  }
  return adjusted;
}

function connectPair(project: StudioProject, orbit: ShotRange, top: ShotRange, outgoingCamera: ShootingCamera,
  incomingCamera: ShootingCamera, targets: TargetLookup, aspect: number): [Shot, Shot] | undefined {
  const a = orbit.shot;
  const b = top.shot;
  if (a.lookAt !== b.lookAt || !eligible(b)) return;
  const tracks = project.cinematography?.objects ?? [];
  if (a.lookAt && tracks.some(track => track.id === a.lookAt && (track.keys.length || track.clips?.length || track.segments?.length))) return;
  const stations = orbitStations(a, outgoingCamera);
  if (!stations) return;
  const orbitViews = stations.map(key => fixedView(a, outgoingCamera, key, orbit.start, targets));
  const topViews = b.keys.map(key => fixedView(b, incomingCamera, key, top.start, targets));
  const opening = orbitViews.at(-1)!;
  const ending = topViews.at(-1)!;
  // A cut that opens overhead already has its intended pose. Only connect a visible climb.
  if (topViews[0].pitch > 70 || ending.pitch < 80 || ending.pitch - opening.pitch < 18) return;
  if (!isOrbit(orbitViews) || orbitViews.some(view => view.rectified ||
    distance(view.target, opening.target) > opening.distance * 0.01)) return;
  if (topViews.some(view => view.rectified || distance(view.target, opening.target) > opening.distance * 0.2)) return;

  const orbitKeys = stations.map((key, index) => {
    const view = orbitViews[index];
    const resolved: CameraView = {
      ...view, up: view.up ?? [0, 1, 0], fov: view.fov ?? 45,
      near: view.near ?? 0.01, far: view.far ?? 1000, clippingEnabled: view.clippingEnabled ?? true, rectified: false
    };
    return { at: key.at, view: resolved };
  });
  const fixedTarget = distance(ending.target, opening.target) < 1e-8;
  if (a.lookAt && !fixedTarget) return;
  const gaze = a.lookAt ? a.gaze : { mode: 'world' as const, point: opening.target };
  const topGaze = fixedTarget ? (b.lookAt ? b.gaze : gaze) : { mode: 'free' as const };
  const topKeys = overheadStations(orbitKeys.at(-1)!.view, ending);
  const pair: [Shot, Shot] = [
    { ...a, motion: 'keyframes', keys: orbitKeys, view: orbitKeys[0].view, pathMode: 'curve',
      gaze, easePositionEnds: true, lensEasing: 'continuous' },
    { ...b, keys: topKeys, view: topKeys[0].view, pathMode: 'curve',
      gaze: topGaze, easePositionEnds: true, lensEasing: 'continuous' }
  ];
  const corners = subjectCorners(project, opening.target, a.lookAt, targets, top.start, opening.distance);
  return framePair(pair, corners, targets, aspect);
}

export function connectNewOverheadShots(project: StudioProject, previous: StudioProject['cinematography'], aspect: number) {
  const sequence = project.cinematography;
  if (!sequence || sequence.shots.length < 2) return sequence;
  const existing = new Set(previous?.shots.map(shot => shot.id));
  const alreadyConnected = new Set(sequence.shots.flatMap(shot => shot.transition ? [shot.transition.from, shot.transition.to] : []));
  const ranges = visibleShotRanges(shotRanges(sequence.shots), sequence.cameras);
  const owners = new Map(sequence.cameras.map(camera => [camera.id, camera]));
  const replacements = new Map<string, Shot>();
  const targets = sceneTargets(project);
  for (let i = 1; i < ranges.length; i++) {
    const orbit = ranges[i - 1];
    const top = ranges[i];
    if (orbit.shot.cameraInterpolation === 'blender' || top.shot.cameraInterpolation === 'blender') continue;
    if (existing.has(top.shot.id) || top.start !== orbit.end || replacements.has(orbit.shot.id)) continue;
    if (alreadyConnected.has(orbit.shot.id) || alreadyConnected.has(top.shot.id)) continue;
    if (ranges.some((range, index) => index !== i && index !== i - 1 &&
      range.start < top.end && range.end > orbit.start)) continue;
    const outgoing = owners.get(orbit.shot.cameraId);
    const incoming = owners.get(top.shot.cameraId);
    if (!outgoing || !incoming) continue;
    const pair = connectPair(project, orbit, top, outgoing, incoming, targets, aspect);
    if (!pair) continue;
    for (const shot of pair) replacements.set(shot.id, shot);
  }
  if (!replacements.size) return sequence;
  return { ...sequence, shots: sequence.shots.map(shot => replacements.get(shot.id) ?? shot) };
}
