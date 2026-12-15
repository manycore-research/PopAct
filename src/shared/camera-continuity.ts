import { orientation, rad } from './camera-geometry';
import type { CameraView } from './project';
import { FRAMING_POLICY } from './shot-framing/framingPolicy';

export function cameraContinuity(current: CameraView, timeMs: number, shotStartMs: number,
  sampleAt: (timeMs: number) => CameraView) {
  const previousMs = Math.max(shotStartMs, timeMs - 1000 / FRAMING_POLICY.sampleRate);
  if (previousMs >= timeMs) return undefined;
  const previous = sampleAt(previousMs);
  const seconds = (timeMs - previousMs) / 1000;
  const dot = Math.abs(orientation(current).dot(orientation(previous)));
  const angularSpeed = 2 * Math.acos(Math.min(1, dot)) / rad / seconds;
  // Both samples share an aspect, so it cancels in the horizontal lens tangent ratio.
  const lens = (view: CameraView) => Math.tan((view.fov ?? 45) * rad / 2);
  const logLensSpeed = Math.abs(Math.log(lens(current) / lens(previous))) / seconds;
  function measure(actual: number, limit: number) {
    return { actual, limit, exceeded: actual / limit > 1 + 1e-7 };
  }
  return {
    rotation: measure(angularSpeed, FRAMING_POLICY.maxAngularSpeed),
    lens: measure(logLensSpeed, FRAMING_POLICY.maxLogLensSpeed)
  };
}
