import { shootingView } from './camera-focus';
import { constrainCamera, sampleRange } from './camera-sequence';
import { sceneTargets, type TargetLookup } from './camera-targets';
import type { StudioProject } from './project';
import { shotAt, shotRanges, visibleShotRanges, type ShootingCamera, type ShotRange } from './cinematography';
import { pendingView } from './pending-camera-keys';

export function sampleShootingCamera(camera: ShootingCamera, clip: ShotRange | undefined,
  ranges: ShotRange[], time: number, targets: TargetLookup) {
  const view = clip ? sampleRange(clip, ranges, camera.view, time, targets, camera.aspect)
    : constrainCamera(pendingView(camera, camera.pending?.find(k => k.time === time)), camera, time, targets);
  return shootingView(view, camera.depthOfField, clip, time);
}

// An explicit camera selects its own track, including hidden cameras. Otherwise use the visible cut.
export function shootingSampleAt(project: StudioProject, time: number, cameraId?: string) {
  const sequence = project.cinematography;
  if (!sequence) return;
  const cameras = sequence.cameras.filter(camera => cameraId ? camera.id === cameraId : !camera.hidden);
  if (!cameras.length) return;
  const all = shotRanges(sequence.shots);
  const ranges = cameraId ? all.filter(range => range.shot.cameraId === cameraId) : visibleShotRanges(all, sequence.cameras);
  const clip = shotAt(ranges, time, cameras);
  const camera = cameras.find(item => item.id === clip?.shot.cameraId) ?? cameras[0];
  const view = sampleShootingCamera(camera, clip, ranges, time, sceneTargets(project));
  return { camera, clip, view };
}
