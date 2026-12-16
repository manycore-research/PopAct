import { aspectRatio } from '../shared/shot-aspect';
import { sampleShootingCamera } from '../shared/shooting-sample';
import { softboxTimeRange } from '../shared/softbox-motion';
import { objectFrames } from '../shared/object-animation';
import { sceneTargets } from '../shared/camera-targets';
import { shotAt, shotRanges, visibleShotRanges } from '../shared/cinematography';
import type { StudioProject } from '../shared/project';
import { exportFrameCount, exportFrameTime, outputTimeRange, type VideoExportRequest, type VideoFrameRequest } from '../shared/video-export';
import { StudioError } from './workspace-edit';

export function planStill(scene: StudioProject, timeMs: number, cameraId?: string) {
  const sequence = scene.cinematography;
  if (!sequence) throw new StudioError('invalid_input', 'Add a shooting camera before exporting a still.');
  const all = shotRanges(sequence.shots);
  const cameras = cameraId ? sequence.cameras.filter(camera => camera.id === cameraId)
    : sequence.cameras.filter(camera => !camera.hidden);
  if (!cameras.length) throw new StudioError('invalid_input', 'No matching shooting camera.');
  const ranges = cameraId ? all.filter(range => range.shot.cameraId === cameraId) : visibleShotRanges(all, cameras);
  const clip = shotAt(ranges, timeMs, cameras);
  const camera = cameras.find(item => item.id === clip?.shot.cameraId) ?? cameras[0];
  const aspect = scene.projectAspect ? aspectRatio(scene.projectAspect) : clip?.shot.aspect ?? camera.aspect;
  const frame: VideoFrameRequest = {
    view: sampleShootingCamera(camera, clip, ranges, timeMs, sceneTargets(scene)),
    objects: objectFrames(sequence.objects, timeMs, scene.modeling?.objects),
    sceneTimeMs: timeMs, resolution: 1080,
    aspect, shotAspect: aspect
  };
  return { frame, cameraId: camera.id, timeMs };
}

export function planFrames(scene: StudioProject | null, request: VideoExportRequest) {
  if (!scene || scene.projectId !== request.projectId || scene.revision !== request.revision)
    throw new StudioError('revision_conflict', 'Reopen the current timeline before exporting.');
  const sequence = scene.cinematography;
  if (!sequence) throw new StudioError('invalid_input', 'Add a camera and a shot or character action before exporting.');
  const ranges = visibleShotRanges(shotRanges(sequence.shots), sequence.cameras);
  const lightRange = softboxTimeRange(scene.modeling?.softboxes, sequence.objects);
  const output = outputTimeRange(sequence, ranges, lightRange);
  const fixedCamera = sequence.cameras.find(camera => !camera.hidden);
  if (!fixedCamera || !output.endMs) throw new StudioError('invalid_input', 'Enable a camera and add a shot or a character action before exporting.');
  const duration = output.endMs;
  const { startMs = output.startMs, endMs = duration, fps } = request;
  if (startMs >= endMs || endMs > duration)
    throw new StudioError('invalid_input', 'Choose a nonempty range within the timeline.');
  const range = { startMs, endMs };
  const cameraOrder = sequence.cameras;
  const cameras = new Map(cameraOrder.map(camera => [camera.id, camera]));
  const targets = sceneTargets(scene);
  const hasParticles = scene.modeling?.objects.some(model => model.smokeEmitter || model.particleField);
  const first = shotAt(ranges, startMs, cameraOrder);
  const projectAspect = scene.projectAspect && aspectRatio(scene.projectAspect);
  const openingAspect = first ? first.shot.aspect ?? cameras.get(first.shot.cameraId)?.aspect : fixedCamera.aspect;
  return {
    // Both the island and the outdoor modeling viewport run animated sky/water shaders.
    staticEnvironment: !lightRange && !hasParticles && !scene.island && (!scene.modeling || scene.modeling.lighting === 'studio'),
    range, outputStartMs: output.startMs,
    aspect: projectAspect ?? openingAspect,
    total: exportFrameCount(range, fps),
    frameAt(index: number) {
      const time = exportFrameTime(range, fps, index);
      const clip = shotAt(ranges, time, cameraOrder);
      const camera = clip ? cameras.get(clip.shot.cameraId)! : fixedCamera;
      const view = sampleShootingCamera(camera, clip, ranges, time, targets);
      const frame = {
        ...((hasParticles || lightRange) && { sceneTimeMs: time }),
        showExterior: request.showExterior,
        ...(sequence.objects?.length && { objects: objectFrames(sequence.objects, time, scene.modeling?.objects) }),
        view,
        shotAspect: projectAspect ?? clip?.shot.aspect ?? camera.aspect
      };
      return { time, cameraId: camera.id, shotId: clip?.shot.id, frame };
    }
  };
}
