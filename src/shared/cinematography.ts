import type { DepthOfField, FocusPull } from './camera-focus';
import { tuple } from './spatial-math';
import { aimed, eye, withEye } from './camera-geometry';
import { sampleBlenderKeys, sampleLens, sampleKeyPosition, sampleKeys, upperKeyIndex } from './camera-samples';
import type { CameraView, StudioProject, Vector3 } from './project';

export const motions = ['hold', 'push', 'pull', 'orbit-left', 'orbit-right', 'keyframes'] as const;
export type LensEasing = 'linear' | 'smooth' | 'continuous';
export type Motion = typeof motions[number];
export type KeyLane = 'motion' | 'framing';
export interface PendingKey { parameters?:import('./inspector-keys').InspectorParameter[]; time: number; motion?: CameraView; framing?: CameraView }
export type Gaze = { mode: 'free' | 'legacy' } | { mode: 'world' | 'local'; point: Vector3 };
export type CameraBindings = Pick<Shot, 'follow' | 'lookAt' | 'lookAtPart' | 'gaze'>;
export interface ShootingCamera extends CameraBindings { depthOfField?: DepthOfField; colorSlot?: number; id: string; name: string; view: CameraView; hidden?: boolean; aspect?: number; pending?: PendingKey[] }
export interface ShotKey { at: number; view: CameraView; incoming?: Vector3; outgoing?: Vector3; positionKey?: boolean; generated?: boolean } // Fraction of the shot duration.
export interface FramingTemplate {
  subjectAreaRatio: number; subjectTopOffsetRatio: number; subjectCenterXRatio: number;
  boneNames?: string[]; startHfov?: number; endHfov?: number;
}
export interface Shot {
  name?: string;
  openingAperture?: number;
  focusPull?: FocusPull;
  framingTemplate?: FramingTemplate;
  id: string;
  cameraId: string;
  startMs?: number; // Omitted in projects with consecutive shots.
  durationMs: number;
  sourceLocked?: boolean;
  reversePath?: boolean;
  view?: CameraView;
  rate?: number;
  cameraInterpolation?: 'blender'; aspect?: number; bakedAspect?:number; groupId?:string;
  gapFill?: { from: string; to: string; followEndpoints: boolean };
  source?: { reversePath?: boolean; framingTemplate?: FramingTemplate; preserveComposition?: boolean; lensEasing?: LensEasing; durationMs?:number; rate?:number; motion: 'hold' | 'push'; view?: CameraView; transition?: Shot['transition']; follow?:Shot['follow']; lookAt?:string; lookAtPart?:string; gaze?: Gaze; path?:Shot['path']; framingKeys?:Shot['framingKeys'] };

  lensEasing?: LensEasing;
  easePositionEnds?: boolean;
  preserveComposition?: boolean;
  pathMode?: 'linear' | 'curve';
  path?: 'straight' | 's-curve' | 'semicircle';
  follow?: { id: string; origin: Vector3 };
  lookAt?: string; lookAtPart?: string; gaze?: Gaze;
  transition?: { kind: 'continuous' | 'whip'; from: string; to: string };
  parameterKeys?:import('./camera-parameters').ParameterKey[];
  framingKeys?: { at: number; distance?: number; fov?: number; near?: number; far?: number; clippingEnabled?: boolean }[];
  motion: Motion;
  keys: ShotKey[];
}
export function isTemplateShot(shot?: Shot) {
  return !!shot && !shot.groupId && !shot.gapFill && !shot.source && !shot.transition &&
    (shot.motion === 'hold' || shot.motion === 'push');
}

export interface Cinematography { canvas?: import('./web-canvas').CanvasTimeline; objectOrder?: string[]; objects?:import('./object-animation').ObjectTrack[]; cameras: ShootingCamera[]; shots: Shot[] }

export const defaultCameraId = 'camera-1';

type CameraSource = Pick<StudioProject, 'cinematography' | 'webScene'>;

export function usesDefaultCamera(project: CameraSource) {
  return !project.cinematography && (!project.webScene || (project.webScene.camera === 'studio' && project.webScene.cameraSpace !== '2d'));
}

export function hasSceneCamera(project: CameraSource, id: string) {
  return project.cinematography?.cameras.some(camera => camera.id === id) ??
    (id === defaultCameraId && usesDefaultCamera(project));
}

export const emptySequence: Cinematography = { cameras: [], shots: [] };
export const maxEditorCameras = 8;

export function nextCameraNumber(cameras: ShootingCamera[]) {
  return cameras.reduce((highest, camera) => {
    const suffix = Number(camera.name.match(/\d+$/)?.[0]);
    return Number.isSafeInteger(suffix) ? Math.max(highest, suffix) : highest;
  }, cameras.length) + 1;
}

export function shotRanges(shots: Shot[]) {
  let end = 0;
  return shots.map(shot => {
    const start = shot.startMs ?? end;
    end = start + shot.durationMs;
    return { shot, start, end };
  }).sort((a, b) => a.start - b.start);
}

export type ShotRange = ReturnType<typeof shotRanges>[number];

export function visibleShotRanges(ranges: ShotRange[], cameras: ShootingCamera[]) {
  const hidden = new Set(cameras.filter(c => c.hidden).map(c => c.id));
  return ranges.filter(r => !hidden.has(r.shot.cameraId));
}

export function timelineDuration(ranges: readonly ShotRange[]) {
  return ranges.reduce((end, range) => Math.max(end, range.end), 0);
}

// Preview intervals are half-open so the incoming shot owns the cut.
// The final endpoint of a track still shows that shot; a later gap stays empty.
export function activePreviewShot(range: ShotRange | undefined, time: number, track: readonly ShotRange[] = []) {
  if (!range || time < range.start || time > range.end) return;
  if (time < range.end || track.length > 0 && time === timelineDuration(track)) return range;
}

// Place a new shot at the playhead, or in the next gap that can hold it on this track.
export function nextShotStart(ranges: ShotRange[], cameraId: string, cursor: number, duration: number) {
  let start = Math.max(0, Math.round(cursor));
  for (const range of ranges) {
    if (range.shot.cameraId === cameraId && start < range.end && start + duration > range.start) start = range.end;
  }
  return start;
}

function interpolate(a: CameraView, b: CameraView, fraction: number): CameraView {
  const t = fraction * fraction * (3 - 2 * fraction);
  const mix = (from: number, to: number) => from + (to - from) * t;
  const turn = (((b.yaw - a.yaw + 180) % 360 + 360) % 360) - 180;
  return {
    ...a,
    ...(a.fov !== undefined && b.fov !== undefined && { fov: mix(a.fov, b.fov) }),
    target: a.target.map((v, i) => mix(v, b.target[i])) as Vector3,
    yaw: a.yaw + turn * t, pitch: mix(a.pitch, b.pitch), distance: mix(a.distance, b.distance)
  };
}

// Matching world-space targets on adjacent pose keys describe a fixed point of interest.
export function commonGaze(a: CameraView, b: CameraView): Vector3 | undefined {
  return a.target.every((v, i) => Math.abs(v - b.target[i]) <= 1e-8) ? a.target : undefined;
}

const openingKeys = new WeakMap<ShotKey[], { camera: CameraView; override?: CameraView; keys: ShotKey[] }>();

// Legacy clips can start with a destination key. Include their implicit opening
// station in the same angle sequence, including when scrubbing past that key.
function keysFromStart(keys: ShotKey[], camera: CameraView, override?: CameraView) {
  if (!keys.length || keys[0].at <= 0) return keys;
  const cached = openingKeys.get(keys);
  if (cached?.camera === camera && cached.override === override) return cached.keys;
  const result = [{ at: 0, view: override ? { ...camera, ...override } : camera }, ...keys];
  openingKeys.set(keys, { camera, override, keys: result });
  return result;
}

// Older files inferred fixation per segment. Mark them once at the file boundary;
// newly authored free shots never change mode when their coordinates are edited.
export function migrateShotGaze(shot: Shot, camera?: CameraView): Shot {
  if (shot.motion !== 'keyframes' || shot.gaze || shot.bakedAspect || !shot.keys.length) return shot;
  const implicit = shot.keys[0].at > 0;
  const views = shot.keys.map(k => k.view);
  if (implicit) {
    const opening = shot.view ?? camera;
    if (!opening) return shot;
    views.unshift(opening);
  }
  if (!views.slice(1).some((v, i) => commonGaze(views[i], v))) return shot;
  const hasAngleKeys = shot.parameterKeys?.some(k =>
    k.yaw !== undefined || k.pitch !== undefined || k.rx !== undefined || k.ry !== undefined || k.rz !== undefined);
  const easedOpening = implicit && !shot.path && !shot.pathMode && !shot.groupId;
  if (!shot.follow && !shot.lookAt && !hasAngleKeys && !easedOpening && views.every(v => commonGaze(views[0], v))) {
    return { ...shot, gaze: { mode: 'world', point: [...views[0].target] } };
  }
  // A mixed legacy sequence, or one with a special opening/rotation override,
  // needs its original segment behavior until the author explicitly selects a mode.
  return { ...shot, gaze: { mode: 'legacy' } };
}

function sampleMotion(shot: Shot, base: CameraView, fraction: number, keys: ShotKey[], spatialKeys: ShotKey[], aspect: number): CameraView {
  const t = Math.min(1, Math.max(0, fraction));
  switch (shot.motion) {
    case 'hold': return base;
    case 'push': return { ...base, distance: base.distance * (1 - 0.4 * t) };
    case 'pull': return { ...base, distance: base.distance * (1 + 0.6 * t) };
    case 'orbit-left': return { ...base, yaw: base.yaw - 90 * t };
    case 'orbit-right': return { ...base, yaw: base.yaw + 90 * t };
    case 'keyframes': {
      if (shot.cameraInterpolation === 'blender' && shot.keys.length) return sampleBlenderKeys(shot.keys,t);
      if(shot.bakedAspect && shot.keys.length)return sampleKeys(shot.keys,t,shot.bakedAspect);
      if (!keys.length) return base;
      const index = upperKeyIndex(keys, t);
      const previous = keys[index - 1], key = keys[index];
      if (previous.at === t || !key) return previous.view;
      const linear = shot.pathMode === 'linear' || (!shot.pathMode && shot.path === 'straight');
      const gaze = shot.gaze?.mode === 'legacy' && commonGaze(previous.view, key.view);
      if (!gaze) {
        const position = sampleKeyPosition(spatialKeys, t, linear, true, shot.easePositionEnds);
        const rotation = shot.pathMode === 'curve' && shot.gaze?.mode !== 'legacy' ? 'horizon'
          : !shot.gaze || shot.gaze.mode === 'free' ? 'smooth' : 'linear';
        return sampleKeys(keys, t, aspect, position, base, shot.lensEasing, rotation);
      }
      const u = (t - previous.at) / (key.at - previous.at);
      const view = { ...interpolate(previous.view, key.view, u),
        up: sampleKeys(keys, t, aspect, sampleKeyPosition(spatialKeys, t, linear, true, shot.easePositionEnds), base).up };
      if (!shot.pathMode && !shot.groupId && !shot.path && shot.keys[0].at > 0) return view;
      return aimed(view, tuple(sampleKeyPosition(spatialKeys, t, linear, true, shot.easePositionEnds)), gaze);
    }
  }
}

export function sampleShot(shot: Shot, base: CameraView, fraction: number, spatialKeys = shot.keys, aspect = shot.aspect ?? 16 / 9): CameraView {
  const origin = shot.view ? { ...base, ...shot.view } : base;
  const at = Math.min(1, Math.max(0, fraction));
  const poseKeys = keysFromStart(shot.keys, base, shot.view);
  const positions = spatialKeys === shot.keys ? poseKeys : keysFromStart(spatialKeys, base, shot.view);
  const pathTime = shot.reversePath && isTemplateShot(shot) ? 1 - at : at;
  let pose = sampleMotion(shot, origin, pathTime, poseKeys, positions, aspect);
  pose = { ...origin, ...pose };
  if (shot.path && shot.motion !== 'keyframes') {
    const angle = origin.yaw * Math.PI / 180;
    const lateral = shot.path === 'semicircle' ? Math.sin(pathTime * Math.PI) / 2
      : shot.path === 's-curve' ? Math.sin(pathTime * Math.PI * 2) / 4 : 0;
    const forward = shot.path === 'semicircle' ? (1 - Math.cos(pathTime * Math.PI)) / 2 : pathTime;
    const x = origin.distance * (lateral * Math.cos(angle) - forward * Math.sin(angle));
    const z = origin.distance * (-lateral * Math.sin(angle) - forward * Math.cos(angle));
    pose = { ...pose, target: [pose.target[0] + x, pose.target[1], pose.target[2] + z] };
  }
  for (const channel of ['distance', 'fov', 'near', 'far'] as const) {
    const keys = shot.framingKeys?.filter(key => key[channel] !== undefined);
    if (!keys?.length) continue;
    // Scalar channels hold their opening key before its time, as in Studio.
    let from = keys[0][channel]!;
    let start = keys[0].at;
    for (const [index, key] of keys.entries()) {
      const value = key[channel]!;
      if (at < key.at) {
        if (at <= start) break;
        const t = (at - start) / (key.at - start);
        if (channel === 'fov') {
          const h = sampleLens(keys, index - 1, t, k => Math.atan(Math.tan(k.fov! * Math.PI / 360) * aspect), shot.lensEasing);
          from = Math.atan(Math.tan(h) / aspect) * 360 / Math.PI;
        } else from += (value - from) * t;
        break;
      }
      from = value;
      start = key.at;
    }
    pose = channel === 'distance' ? withEye({ ...pose, distance: from }, eye(pose)) : { ...pose, [channel]: from };
  }
  const switches = shot.framingKeys?.filter(key => key.clippingEnabled !== undefined);
  const clipSwitch = switches?.filter(key => key.at <= at).at(-1) ?? switches?.[0];
  if (clipSwitch) pose = { ...pose, clippingEnabled: clipSwitch.clippingEnabled };
  if (shot.view?.rectified !== undefined) pose = { ...pose, rectified: shot.view.rectified };
  return pose;
}

// The top camera track owns an overlap. Hold the nearest preceding endpoint in gaps.
export function shotAt(ranges: ShotRange[], timeMs: number, cameras: ShootingCamera[] = []): ShotRange | undefined {
  // Before the first cut, use its opening pose and track priority.
  const time = Math.max(timeMs, ranges[0]?.start ?? 0);
  let active: ShotRange | undefined;
  let previous: ShotRange | undefined;
  const priority = (range: ShotRange) => cameras.findIndex(camera => camera.id === range.shot.cameraId);
  for (const range of ranges) {
    if (range.start > time) break;
    if (time < range.end) {
      if (!active || priority(range) < priority(active)) active = range;
    } else if (!previous || range.end > previous.end || range.end === previous.end && priority(range) < priority(previous)) {
      previous = range;
    }
  }
  return active ?? previous;
}
