import type { StudioProject } from './project';

export type WebPoseSource = Pick<StudioProject, 'revision' | 'webScene' | 'cinematography'>;

export function samePoseSource(a?: WebPoseSource, b?: WebPoseSource) {
  return a?.revision === b?.revision && a?.webScene?.objects === b?.webScene?.objects &&
    a?.cinematography?.objects === b?.cinematography?.objects &&
    a?.cinematography?.canvas?.objects === b?.cinematography?.canvas?.objects;
}

export function poseHistory(source: WebPoseSource) {
  const objects = source.webScene!.objects.map(object => object.canvas
    ? { id: object.objectId, canvas: object.canvas }
    : { id: object.objectId, position: object.position, rotation: object.rotation, scale: object.scale });
  const tracks = source.cinematography?.objects?.filter(track => !track.part).map(({ id, keys, segments, pathMode, facePath, rotationMode, hidden }) =>
    ({ id, keys, segments, pathMode, facePath, rotationMode, hidden }));
  return { objects, tracks, canvasTracks: source.cinematography?.canvas?.objects };
}
