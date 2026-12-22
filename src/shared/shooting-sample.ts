import { shootingView } from './camera-focus';
import { constrainCamera, sampleRange } from './camera-sequence';
import type { TargetLookup } from './camera-targets';
import type { ShootingCamera, ShotRange } from './cinematography';
import { pendingView } from './pending-camera-keys';

export function sampleShootingCamera(camera: ShootingCamera, clip: ShotRange | undefined,
  ranges: ShotRange[], time: number, targets: TargetLookup) {
  const view = clip ? sampleRange(clip, ranges, camera.view, time, targets, camera.aspect)
    : constrainCamera(pendingView(camera, camera.pending?.find(k => k.time === time)), camera, time, targets);
  return shootingView(view, camera.depthOfField, clip, time);
}
