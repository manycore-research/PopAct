import type { CameraView, StudioProject } from './project';
import { shootingSampleAt } from './shooting-sample';

export const defaultWebView: CameraView = { yaw: 0, pitch: 0, target: [0, 0, 0], distance: 5, fov: 45 };

export function webCamera(project: StudioProject, time: number, cameraId?: string) {
  const sample = shootingSampleAt(project, time, cameraId);
  return { view: sample?.view ?? defaultWebView, binding: sample?.clip?.shot ?? sample?.camera };
}
