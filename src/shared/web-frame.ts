import { sampleCanvasObject, sampleCanvasView } from './web-canvas';
import { webCamera } from './web-camera';
import type { CameraBindings } from './cinematography';
import { actionSourceTime, activeObjectTracks, objectFrames, type ObjectFrame } from './object-animation';
import type { CameraView, StudioProject } from './project';
import type { WebFrame } from './web-scene-protocol';

export function webFrame(project: StudioProject, timeMs: number, cameraId?: string): WebFrame {
  const frame = webObjectFrame(project, timeMs);
  if (frame.cameraSpace === '2d' || frame.camera === 'page') return frame;
  const { view, binding } = webCamera(project, timeMs, cameraId);
  return withWebCamera(frame, view, binding);
}

// The editor already evaluated the tracks, including unsaved poses. Exports use the same sampler.
export function webObjectFrame(project: StudioProject, timeMs: number,
  frames: ObjectFrame[] = objectFrames(project.cinematography?.objects, timeMs)): WebFrame {
  const scene = project.webScene!;
  const poses = new Map(frames.filter(frame => !frame.part).map(frame => [frame.id, frame]));
  const tracks = new Map(activeObjectTracks(project.cinematography?.objects).map(track => [track.id, track]));
  const canvas = project.cinematography?.canvas;
  const muted = new Set(project.cinematography?.objects?.filter(t => t.hidden && !t.part).map(t => t.id));
  const canvasTracks = new Map(canvas?.objects?.map(t => [t.id, t.keys]));
  const actions: WebFrame['actions'] = [];
  const objects = scene.objects.map(object => {
    const track = tracks.get(object.objectId);
    for (const clip of track?.clips ?? []) {
      if (timeMs < clip.startMs || timeMs >= clip.startMs + clip.durationMs) continue;
      const action = object.actions.find(a => a.id === clip.actionId)!;
      const { start, end } = clip.sourceWindow ?? { start: 0, end: 1 };
      const rate = clip.playbackRate ?? (end - start) * action.durationMs / clip.durationMs;
      const localMs = actionSourceTime({ ...clip, playbackRate: rate }, action.durationMs, timeMs);
      actions.push({ objectId: object.objectId, actionId: action.id, localMs, progress: localMs / action.durationMs });
    }
    if (object.canvas) {
      const keys = muted.has(object.objectId)
        ? undefined : canvasTracks.get(object.objectId);
      return keys?.length ? { ...object, canvas: sampleCanvasObject(object.canvas, keys, timeMs) } : object;
    }
    const pose = poses.get(object.objectId);
    return pose ? { ...object, position: pose.position, rotation: pose.rotation, scale: pose.scale ?? object.scale } : object;
  });
  return { revision: project.revision, timeMs, objects, actions, camera: scene.camera,
    ...(scene.cameraSpace && { cameraSpace: scene.cameraSpace }),
    ...(scene.cameraSpace === '2d' && scene.camera !== 'page' && { canvasView: sampleCanvasView(scene, canvas?.camera, timeMs) }) };
}

export function panCanvasFrame(frame: WebFrame, size: { width: number; height: number }, pan?: { x: number; y: number }): WebFrame {
  if (!pan || !frame.canvasView) return frame;
  const { center, zoom } = frame.canvasView;
  return { ...frame, canvasView: { zoom, center: [
    center[0] - pan.x * size.width / zoom, center[1] - pan.y * size.height / zoom
  ] } };
}

// The view and its bindings come from the same shot, including the selected side of a cut.
export function withWebCamera(frame: WebFrame, view: CameraView, binding?: CameraBindings): WebFrame {
  if (frame.cameraSpace === '2d' || frame.camera === 'page') return frame;
  const id = binding?.follow?.id;
  const target = id && frame.objects.find(object => object.objectId === id);
  return { ...frame, view, lookAt: binding?.lookAt,
    follow: target && !target.canvas ? { id: target.objectId, position: target.position } : undefined };
}
