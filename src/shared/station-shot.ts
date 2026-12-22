import type { Shot } from './cinematography';
import type { CameraView } from './project';

export const stationShotDurationMs = 3000;

export function stationShot(cameraId: string, groupId: string, startMs: number, view: CameraView, aspect?: number, end?: CameraView): Shot {
  return {
    id: crypto.randomUUID(), cameraId, groupId, startMs, durationMs: stationShotDurationMs, view, aspect,
    pathMode: 'curve', motion: end ? 'keyframes' : 'hold',
    keys: end ? [{ at: 0, view }, { at: 1, view: end }] : [],
  };
}
