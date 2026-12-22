import type { CameraView } from './project';
import { shotAt, shotRanges, visibleShotRanges, type Cinematography, type Shot, type ShotRange } from './cinematography';

export const projectAspectPresets = ['21:9', '16:9', '4:3', '1:1', '4:5', '3:4', '9:16'] as const;
export type ProjectAspect = typeof projectAspectPresets[number];
export const defaultProjectAspect: ProjectAspect = '16:9';

export function aspectRatio(preset: ProjectAspect) {
  const [width, height] = preset.split(':').map(Number);
  return width / height;
}

export function legacyProjectAspect(sequence?: Cinematography): ProjectAspect {
  if (!sequence) return defaultProjectAspect;
  const ranges = visibleShotRanges(shotRanges(sequence.shots), sequence.cameras);
  const firstShot = shotAt(ranges, 0, sequence.cameras)?.shot;
  const camera = sequence.cameras.find(camera => camera.id === firstShot?.cameraId)
    ?? sequence.cameras.find(camera => !camera.hidden) ?? sequence.cameras[0];
  const ratio = firstShot?.aspect ?? camera?.aspect;
  if (ratio === undefined) return defaultProjectAspect;
  // Compare proportional differences so portrait and landscape ratios are treated alike.
  const distance = (preset: ProjectAspect) => Math.abs(Math.log(aspectRatio(preset) / ratio));
  return projectAspectPresets.reduce((best, preset) => distance(preset) < distance(best) ? preset : best);
}

function inheritShotAspect(shot: Shot, aspect: number) {
  // Standalone shot sampling falls back to 16:9 when the camera is unavailable.
  const changeAspect = (shot.aspect ?? 16 / 9) !== aspect;
  const changeBaked = shot.bakedAspect !== undefined && shot.bakedAspect !== aspect;
  if (!changeAspect && !changeBaked) return shot;
  return { ...shot, ...(changeAspect && { aspect }), ...(changeBaked && { bakedAspect: aspect }) };
}

// Camera and shot aspect fields are derived values for preview, sampling and export.
export function inheritProjectAspect(sequence: Cinematography, aspect: number): Cinematography {
  return {
    ...sequence,
    cameras: sequence.cameras.map(camera => camera.aspect === aspect ? camera : { ...camera, aspect }),
    shots: sequence.shots.map(shot => inheritShotAspect(shot, aspect))
  };
}

const rad = Math.PI / 180;
const convert = (vfov: number, from: number, to: number) =>
  (2 * Math.atan((Math.tan((vfov * rad) / 2) * from) / to)) / rad;
export function aspectView(view: CameraView, from: number, to: number) {
  return { ...view, fov: convert(view.fov ?? 45, from, to) };
}
export function aspectShot(shot: Shot, base: CameraView, from: number, to: number): Shot {
  const adjust = (v: CameraView) => aspectView(v, from, to);
  const lenses = (keys: Shot['framingKeys']) =>
    keys?.map((k) => (k.fov === undefined ? k : { ...k, fov: convert(k.fov, from, to) }));
  return {
    ...shot,
    aspect: to,
    view: adjust(shot.view ?? base),
    keys: shot.keys.map((k) => ({ ...k, view: adjust(k.view) })),
    bakedAspect: shot.bakedAspect ? to : undefined,
    framingKeys: lenses(shot.framingKeys),
    source: shot.source && {
      ...shot.source,
      view: adjust(shot.source.view ?? base),
      framingKeys: lenses(shot.source.framingKeys)
    }
  };
}

export function aspectSequence(sequence: Cinematography, aspect: number): Cinematography {
  const owners = new Map(sequence.cameras.map(camera => [camera.id, camera]));
  const cameras = sequence.cameras.map(camera => {
    if (camera.aspect === aspect) return camera;
    const from = camera.aspect ?? 16 / 9;
    if (from === aspect) return { ...camera, aspect };
    return {
      ...camera,
      aspect,
      view: aspectView(camera.view, from, aspect),
      pending: camera.pending?.map(key => ({
        ...key,
        motion: key.motion && aspectView(key.motion, from, aspect),
        framing: key.framing && aspectView(key.framing, from, aspect)
      }))
    };
  });
  const shots = sequence.shots.map(shot => {
    const owner = owners.get(shot.cameraId);
    if (!owner) return shot;
    const from = shot.aspect ?? owner.aspect ?? 16 / 9;
    if (from === aspect && (owner.aspect ?? 16 / 9) === aspect) return inheritShotAspect(shot, aspect);
    // Resolve inherited poses against the original camera before changing its aspect.
    return aspectShot(shot, owner.view, from, aspect);
  });
  return { ...sequence, cameras, shots };
}

export function connectedAspects(track: ShotRange[], id: string) {
  const members = new Set([id]);
  let previous: number;
  do {
    previous = members.size;
    for (const { shot } of track) {
      const group = shot.groupId && track.filter((r) => r.shot.groupId === shot.groupId).map((r) => r.shot.id);
      const seam = shot.transition ?? shot.gapFill;
      for (const link of [group, seam && [shot.id, seam.from, seam.to]])
        if (link && link.some((v) => members.has(v))) link.forEach((v) => members.add(v));
    }
  } while (previous !== members.size);
  return members;
}
