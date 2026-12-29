import { webCamera } from './web-camera';
import type { CameraBindings } from './cinematography';
import { actionSourceTime, activeObjectTracks, objectFrames, type ObjectFrame } from './object-animation';
import type { CameraView, StudioProject } from './project';
import type { WebFrame } from './web-scene-protocol';

export function webFrame(project: StudioProject, timeMs: number, cameraId?: string): WebFrame {
  const frame = webObjectFrame(project, timeMs);
  if (frame.camera === 'page') return frame;
  const { view, binding } = webCamera(project, timeMs, cameraId);
  return withWebCamera(frame, view, binding);
}

// The editor already evaluated the tracks, including unsaved poses. Exports use the same sampler.
export function webObjectFrame(project: StudioProject, timeMs: number,
  frames: ObjectFrame[] = objectFrames(project.cinematography?.objects, timeMs)): WebFrame {
  const scene = project.webScene!;
  const poses = new Map(frames.filter(frame => !frame.part).map(frame => [frame.id, frame]));
  const tracks = new Map(activeObjectTracks(project.cinematography?.objects).map(track => [track.id, track]));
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
    const pose = poses.get(object.objectId);
    return pose ? { ...object, position: pose.position, rotation: pose.rotation, scale: pose.scale ?? object.scale } : object;
  });
  return { revision: project.revision, timeMs, objects, actions, camera: scene.camera };
}

// The view and its bindings come from the same shot, including the selected side of a cut.
export function withWebCamera(frame: WebFrame, view: CameraView, binding?: CameraBindings): WebFrame {
  if (frame.camera === 'page') return frame;
  const id = binding?.follow?.id;
  const target = id && frame.objects.find(object => object.objectId === id);
  return { ...frame, view, lookAt: binding?.lookAt,
    follow: target ? { id: target.objectId, position: target.position } : undefined };
}
