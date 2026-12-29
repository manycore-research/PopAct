import { objectPose } from '../shared/object-animation';
import { sampleCanvasObject } from '../shared/web-canvas';
import type { poseHistory } from '../shared/web-pose-history';

export function createPoseSampler(history: ReturnType<typeof poseHistory>) {
  const objects = new Map(history.objects.map(object => [object.id, object]));
  const tracks = new Map(history.tracks?.map(track => [track.id, track]));
  const canvasTracks = new Map(history.canvasTracks?.map(track => [track.id, track.keys]));
  return (id: string, timeMs: number) => {
    if (!Number.isFinite(timeMs) || timeMs < 0) throw new RangeError('Expected non-negative time in milliseconds.');
    const object = objects.get(id);
    if (!object) return;
    const track = tracks.get(id);
    if (object.canvas) {
      const canvas = sampleCanvasObject(object.canvas, track?.hidden ? undefined : canvasTracks.get(id), timeMs);
      return { canvas: { ...canvas, position: [...canvas.position], scale: [...canvas.scale], size: [...canvas.size] } };
    }
    const pose = track && objectPose(track, timeMs);
    return { position: [...(pose?.position ?? object.position)], rotation: [...(pose?.rotation ?? object.rotation)],
      scale: [...(pose?.scale ?? object.scale)] };
  };
}
