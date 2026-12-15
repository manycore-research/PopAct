import type { ShotRange } from './cinematography';
import { eye } from './camera-geometry';
import type { CameraView, Vector3 } from './project';

export interface DepthOfField {
  enabled: boolean;
  aperture: number; // f-number
  focusDistance: number; // Metres along the optical axis.
  focusPoint?: Vector3;
}

export interface FocusPull {
  from: Vector3;
  to: Vector3;
  start: number; // Fraction of shot duration.
  end: number;
}

export type ShootingView = CameraView & { depthOfField?: Pick<DepthOfField, 'aperture' | 'focusDistance'> };

function opticalAxis(view: CameraView): Vector3 {
  const yaw = view.yaw * Math.PI / 180;
  const pitch = view.rectified && Math.abs(view.pitch) < 89.9 ? 0 : view.pitch * Math.PI / 180;
  return [-Math.cos(pitch) * Math.sin(yaw), -Math.sin(pitch), -Math.cos(pitch) * Math.cos(yaw)];
}

export function focusPointAt(view: CameraView, distance: number): Vector3 {
  const origin = eye(view);
  const axis = opticalAxis(view);
  return [origin[0] + axis[0] * distance, origin[1] + axis[1] * distance, origin[2] + axis[2] * distance];
}

export function pointDepth(view: CameraView, point: Vector3): number {
  const origin = eye(view);
  const axis = opticalAxis(view);
  return Math.max(.001, point.reduce((depth, value, i) => depth + (value - origin[i]) * axis[i], 0));
}

function ease(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

export function focusDistanceAt(view: CameraView, lens: DepthOfField, pull?: FocusPull, at = 0): number {
  if (!pull) return lens.focusPoint ? pointDepth(view, lens.focusPoint) : lens.focusDistance;
  const weight = ease((at - pull.start) / (pull.end - pull.start));
  const point = pull.from.map((n, i) => n + (pull.to[i] - n) * weight) as Vector3;
  return pointDepth(view, point);
}

export function shootingView(view: CameraView, lens?: DepthOfField, range?: ShotRange, timeMs = 0): ShootingView {
  if (!lens?.enabled) return view;
  const at = range ? (timeMs - range.start) / range.shot.durationMs : 0;
  const opening = range?.shot.openingAperture;
  const aperture = opening === undefined ? lens.aperture : opening * (lens.aperture / opening) ** ease(at);
  return { ...view, depthOfField: { aperture, focusDistance: focusDistanceAt(view, lens, range?.shot.focusPull, at) } };
}
