import { lightMotionMarkers } from '../../shared/light-motion-keys';
import { orientation, rad } from '../../shared/camera-geometry';
import { sceneTargets } from '../../shared/camera-targets';
import { emptySequence, shotAt, shotRanges, timelineDuration, visibleShotRanges } from '../../shared/cinematography';
import { activeObjectTracks, clipAction, actionSourceTime, objectFrames, objectPose, objectTimelineEnd, type ObjectTrack } from '../../shared/object-animation';
import { partTip } from '../../shared/model-geometry';
import { movementTrack } from '../../shared/skeletal-trajectory';
import { sampleShootingCamera } from '../../shared/shooting-sample';
import { softboxAimPosition, softboxPosition, softboxTarget, softboxTimeRange } from '../../shared/softbox-motion';
import { Quat } from '../../shared/spatial-math';
import { lightSource } from '../../shared/studio-light';
import { exportFrameCount, exportFrameTime } from '../../shared/video-export';
import { sceneObjects, type StudioProject, type Vector3 } from '../../shared/project';
import type { ShootingView } from '../../shared/camera-focus';
import { cameraTransform, vector } from '../../runtime/scene-coordinates';

const fps = 30;

function movementTimes(track: ObjectTrack) {
  const times = track.keys.map(k => k.time);
  for (const segment of track.segments ?? []) {
    times.push(segment.startMs, segment.startMs + segment.durationMs);
    for (const key of segment.keys) times.push(key.time);
    for (const key of segment.rotationKeys ?? []) times.push(key.time);
  }
  return times;
}

function frameAt(timeMs: number) {
  // Studio records editor frame times in integer milliseconds (e.g. 33, 67).
  // Preserve genuinely off-grid authoring as a Blender subframe.
  const nearest = Math.round(timeMs * fps / 1000);
  return 1 + (Math.round(nearest * 1000 / fps) === timeMs ? nearest : timeMs * fps / 1000);
}

function optics(view: ShootingView, aspect: number, defaultFov: number) {
  const transform = cameraTransform(view);
  const tanHalf = Math.tan((view.fov ?? defaultFov) * rad / 2);
  let shift = (view.projectionOffset?.[1] ?? 0) / 2;
  if (view.rectified && Math.abs(view.pitch) < 89.9) {
    // Match the viewport's level camera. Blender's vertical sensor shift is half
    // the projection matrix offset; leave the eye at its original world position.
    const q = orientation({ ...view, pitch: 0, up: undefined });
    transform.rotationQuaternion = [q.w, q.x, q.y, q.z];
    shift = -Math.tan(view.pitch * rad) / (2 * tanHalf);
  }
  return { ...transform, lens: 12 / tanHalf, shift, shiftX: (view.projectionOffset?.[0] ?? 0) * aspect / 2, aspect,
    near: view.clippingEnabled === false ? Math.min(0.01, (view.far ?? 1600) / 2) : view.near ?? 0.08,
    far: view.far ?? Math.max(1600, view.distance * 2), dof: !!view.depthOfField,
    aperture: view.depthOfField?.aperture ?? 2.8, focus: view.depthOfField?.focusDistance ?? view.distance };
}

// Each track is consumed separately by the Blender process. No full-project
// per-frame buffer is retained by either the Electron process or this worker.
export function* blenderTimeline(scene: StudioProject) {
  const timeline = scene.cinematography ?? emptySequence;
  const source = scene.webScene && scene.webScene.camera !== 'studio'
    ? { ...timeline, cameras: [], shots: [] } : timeline;
  const ids = new Set(sceneObjects(scene).map(object => object.objectId));
  const missing = new Set(source.objects?.filter(track => !ids.has(track.id)).map(track => track.id));
  const sequence = missing.size ? { ...source, objects: source.objects?.filter(track => !missing.has(track.id)) } : source;
  const cameras = sequence.cameras;
  const all = shotRanges(sequence.shots);
  const visible = visibleShotRanges(all, cameras);
  const targets = sceneTargets(missing.size ? { ...scene, cinematography: sequence } : scene);
  const movements = new Map<string, { track: ObjectTrack; times: number[] }>();
  for (const track of sequence.objects ?? []) {
    if (track.part || track.hidden) continue;
    const motion = movementTrack(track, scene.modeling?.objects.find(o => o.objectId === track.id));
    if (motion.keys.length || motion.segments?.length)
      movements.set(track.id, { track: motion, times: movementTimes(motion) });
  }
  function targetTimes(targetIds: (string | undefined)[]) {
    return [...new Set(targetIds)].flatMap(id => id ? movements.get(id)?.times ?? [] : []);
  }
  const studio = scene.modeling?.lighting === 'studio';
  const lights = scene.modeling?.softboxes ?? [];
  const lightEnd = softboxTimeRange(lights, sequence.objects)?.endMs ?? 0;
  const keyEnd = Math.max(lightEnd, objectTimelineEnd(sequence.objects),
    ...cameras.map(camera => camera.pending?.at(-1)?.time ?? 0));
  const endMs = Math.max(timelineDuration(all), keyEnd);
  const range = { startMs: 0, endMs };
  const count = Math.max(1, exportFrameCount(range, fps));
  // Blender's RNA scene frame limit. Reject an unrepresentable timeline before sampling.
  if (count + 1 > 1_048_574) throw new Error('Timeline exceeds Blender’s frame range');
  const first = shotAt(visible, 0, cameras);
  const firstCamera = cameras.find(c => c.id === first?.shot.cameraId) ?? cameras.find(c => !c.hidden);
  const aspect = first?.shot.aspect ?? firstCamera?.aspect ?? 16 / 9;
  const defaultFov = scene.modeling || scene.island ? 50 : 38;
  // Shots end exclusively; an isolated light or object key at the end is playable.
  yield { kind: 'scene', name: scene.name, fps, end: Math.max(count, Math.ceil(frameAt(keyEnd))),
    aspect, studio, active: firstCamera?.id, skippedObjectTracks: [...missing] };

  // Evaluate cut ownership only where a shot starts/ends; an overlap can also
  // reveal a previously covered camera at its end.
  const boundaryFrames = new Set([1]);
  for (const { start, end } of visible) {
    for (const ms of [start, end]) {
      let index = Math.floor(ms * fps / 1000);
      if (exportFrameTime(range, fps, index) < ms) index++;
      if (index < count) boundaryFrames.add(1 + index);
    }
  }
  let lastShot: string | undefined;
  for (const frame of [...boundaryFrames].sort((a, b) => a - b)) {
    const clip = shotAt(visible, exportFrameTime(range, fps, frame - 1), cameras);
    if (clip && clip.shot.id !== lastShot) {
      yield { kind: 'cut', frame, camera: clip.shot.cameraId, name: clip.shot.name ?? clip.shot.id };
      lastShot = clip.shot.id;
    }
  }

  // Include the final authored pose as an editable key at the exclusive playback end.
  function* times(animated: boolean, authored: readonly number[] = []) {
    // Retimed action keys can land on the same frame as an integer-ms key.
    // Keep one sample per frame so Blender never receives duplicate key times.
    const keyedTimes = new Map(authored.map(time => [frameAt(time), time]));
    const keys = [...keyedTimes].sort(([a], [b]) => a - b);
    const length = animated && endMs ? count + 1 : 1;
    let key = 0;
    for (let index = 0; index < length; index++) {
      const frame = index === count ? frameAt(endMs) : 1 + index;
      while (key < keys.length && keys[key][0] < frame) {
        const [frame, time] = keys[key++];
        yield { frame, time };
      }
      const time = key < keys.length && keys[key][0] === frame ? keys[key++][1]
        : Math.min(endMs, exportFrameTime(range, fps, index));
      yield { frame, time };
    }
  }
  for (const camera of cameras) {
    yield { kind: 'camera', id: camera.id, name: camera.name };
    const track = all.filter(r => r.shot.cameraId === camera.id);
    let previous: string | undefined;
    const keys = targetTimes([camera.follow?.id, camera.lookAt, ...track.flatMap(r => [r.shot.follow?.id, r.shot.lookAt])]);
    for (const k of camera.pending ?? []) keys.push(k.time);
    for (const { frame, time } of times(!!(track.length || camera.follow || camera.lookAt || keys.length), keys)) {
      const clip = shotAt(track, time);
      const view = sampleShootingCamera(camera, clip, camera.hidden ? all : visible, time, targets);
      yield { frame, values: optics(view, clip?.shot.aspect ?? camera.aspect ?? aspect, defaultFov),
        cut: previous !== undefined && previous !== clip?.shot.id };
      previous = clip?.shot.id;
    }
  }

  for (const box of lights) {
    yield { kind: 'light', name: box.name, id: box.objectId, source: lightSource(box),
      color: box.color, intensity: box.intensity, exposure: box.exposure ?? 0, roll: box.roll ?? 0, range: box.range };
    const owner = box.type === 'mesh' ? box.meshBinding?.objectId : undefined;
    const keys = targetTimes([box.follow?.id, box.lookAt, owner]);
    if (!box.animationMuted) {
      for (const k of box.positionKeys ?? []) keys.push(k.time);
      for (const marker of lightMotionMarkers(box)) keys.push(marker.time);
    }
    for (const { frame, time } of times(!!(keys.length || box.follow || box.lookAt), keys)) {
      const position = (owner && targets(owner, time)) || softboxPosition(box, time, targets);
      const target = softboxTarget(box, time, targets);
      const from = softboxAimPosition(box, position, target);
      const back = from.map((n, i) => n - target[i]) as Vector3;
      yield { frame, values: { location: vector(position, 'save'), back: vector(back, 'save') } };
    }
  }

  // A moving subject must still be beneath its tracked camera or light in Blender.
  for (const [id, movement] of movements) {
    if (scene.webScene && !scene.webScene.objects.some(o => o.objectId === id && o.visible && o.assetId)) continue;
    yield { kind: 'object', id };
    for (const { frame, time } of times(true, movement.times)) {
      const pose = objectPose(movement.track, time);
      if (!pose) continue;
      const q = new Quat().setFromEulerAngles(...pose.rotation);
      yield { frame, values: { location: vector(pose.position, 'save'), rotationQuaternion: [q.w, q.x, -q.z, q.y] } };
    }
  }

  const activeTracks = activeObjectTracks(sequence.objects);
  for (const model of scene.modeling?.objects ?? []) {
    const tracks = activeTracks.filter(track => track.id === model.objectId);
    const animated = new Set<string>();
    const keys: number[] = [];
    const cuts = new Set<number>();
    for (const track of tracks) {
      if (track.part && (track.keys.length || track.segments?.length)) {
        animated.add(track.part);
        keys.push(...movementTimes(track));
      }
      for (const [index, clip] of (track.clips ?? []).entries()) {
        const action = clipAction(model, clip);
        if (!action) continue;
        keys.push(clip.startMs, clip.startMs + clip.durationMs);
        if (index) {
          cuts.add(frameAt(clip.startMs));
          // Preserve the outgoing pose through the last millisecond before a
          // cut; otherwise constant interpolation freezes the previous frame.
          keys.push(clip.startMs - 1);
        }
        const start = actionSourceTime(clip, action.durationMs, clip.startMs);
        for (const channel of action.channels) {
          animated.add(channel.part);
          for (const key of channel.keys) {
            const time = clip.startMs + (key.time - start) / (clip.playbackRate ?? 1);
            if (time >= clip.startMs && time <= clip.startMs + clip.durationMs) keys.push(time);
          }
        }
      }
    }
    const tips = new Map(model.parts.map(part => [part.key, partTip(part.geometry)]));
    for (const part of model.parts) {
      if (!animated.has(part.key)) continue;
      yield { kind: 'part', id: model.objectId, part: part.key };
      const tip = (part.attachTo && tips.get(part.attachTo)) || [0, 0, 0];
      for (const { frame, time } of times(true, keys)) {
        // Reuse viewport sampling for retiming, held poses, hip extraction and
        // manual joint overrides. Channels absent from the next action reset.
        const pose = objectFrames(tracks, time, [model]).find(value => value.part === part.key);
        const position = pose?.position ?? part.offset ?? [0, 0, 0];
        const rotation = pose?.rotation ?? part.rotation ?? [0, 0, 0];
        // The GLB folds the parent's separate tip anchor into this local offset.
        const offset = position.map((value, axis) => value + tip[axis]) as Vector3;
        const q = new Quat().setFromEulerAngles(...rotation);
        yield { frame, cut: cuts.has(frame), values: {
          location: vector(offset, 'save'), rotationQuaternion: [q.w, q.x, -q.z, q.y]
        } };
      }
    }
  }
}
