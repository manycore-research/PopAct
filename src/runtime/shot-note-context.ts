import { hasSceneCamera } from '../shared/cinematography';
import { eye } from '../shared/camera-geometry';
import { sceneTargets } from '../shared/camera-targets';
import { activeObjectTracks, objectFrames, objectPose, type ObjectTrack } from '../shared/object-animation';
import { isSpatialObject, sceneObjects, type StudioProject, type Vector3 } from '../shared/project';
import { guideOffsets, noteDrawings, noteReferences, type ShotNote } from '../shared/shot-notes';
import { movementTrack } from '../shared/skeletal-trajectory';
import { tuple } from '../shared/spatial-math';
import { arrowEvidence, boxFit, boxRect, project, projection, round, rounded, type Anchor, type Projection, type Rect } from './shot-note-projection';
import { webCamera } from '../shared/web-camera';
import { motionWindow } from './motion-inspection';
import { planStill } from './video-frame-plan';

type Ref = ReturnType<typeof noteReferences>[number];
const zero: Vector3 = [0, 0, 0];

function motion(track: ObjectTrack | undefined, time: number) {
  if (!track) return;
  const times = track.segments?.length ? track.segments.flatMap(s => [s.startMs, s.startMs + s.durationMs,
    ...s.keys.map(k => k.time), ...(s.rotationKeys ?? []).map(k => k.time)]) : track.keys.map(k => k.time);
  const keys = [...new Set(times)].sort((a, b) => a - b);
  const clips = track.clips?.filter(c => c.startMs <= time && time < c.startMs + c.durationMs).map(c => c.id);
  const pose = (t: number) => {
    const p = objectPose(track, t);
    return p && rounded([...p.position, ...p.rotation, ...(p.scale ?? [1, 1, 1])]);
  };
  const now = pose(time);
  if (!now) return clips?.length ? { activeClips: clips } : undefined;
  const current = now;
  // Skip repeated samples during a hold. Inspect the midpoint as well for curved segments.
  function boundary(dir: number) {
    let edge = time;
    const next = keys.findIndex(t => t >= time);
    let i = next < 0 ? keys.length : next;
    if (dir < 0) i--;
    else if (keys[i] === time) i++;
    for (; i >= 0 && i < keys.length; i += dir) {
      const t = keys[i];
      const value = pose(t);
      if (!value || [value, pose((t + edge) / 2)].some(p => !p || p.some((v, k) => v !== current[k]))) {
        return { edgeMs: edge, adjacentMs: t, adjacentXYZ: value?.slice(0, 3), adjacentRotation: value?.slice(3, 6),
          adjacentScale: value?.slice(6).some((v, k) => v !== current[k + 6]) ? value.slice(6) : undefined };
      }
      edge = t;
    }
  }
  const before = boundary(-1), after = boundary(1);
  const changing = before?.edgeMs === time || after?.edgeMs === time;
  return { state: changing ? 'changing_or_key' : before || after ? 'hold' : 'constant', before, after,
    activeClips: clips?.length ? clips : undefined };
}

export function noteView(scene: StudioProject, note: ShotNote) {
  const web = scene.webScene;
  if (web) {
    if (hasSceneCamera(scene, note.cameraId) && web.camera === 'studio' && web.cameraSpace !== '2d' && web.mode !== 'preview' && note.timeMs <= web.durationMs)
      return webCamera(scene, note.timeMs, note.cameraId).view;
    return;
  }
  if (!scene.cinematography?.cameras.some(c => c.id === note.cameraId)) return;
  return planStill(scene, note.timeMs, note.cameraId).frame.view;
}

function windowSummary(value: ReturnType<typeof motion>) {
  if (!value || !('state' in value)) return value;
  const { state, before, after, activeClips } = value;
  if (state === 'hold') return { state, holdFromMs: before?.edgeMs, holdUntilMs: after?.edgeMs, activeClips };
  return { state, prevKeyMs: before?.adjacentMs, nextKeyMs: after?.adjacentMs, activeClips };
}

function contextAt(scene: StudioProject, note: ShotNote, detail: boolean) {
  const time = note.timeMs;
  const tracks = activeObjectTracks(scene.cinematography?.objects);
  const frames = objectFrames(tracks, time, scene.modeling?.objects);
  const poses = new Map(frames.filter(f => !f.part).map(f => [f.id, f]));
  const objects = sceneObjects(scene);
  const byId = new Map(objects.map(o => [o.objectId, o]));
  const anchors: Anchor[] = objects.filter(isSpatialObject).flatMap(o => o.objectId ? [{
    id: o.objectId, name: o.name, position: poses.get(o.objectId)?.position ?? o.position
  }] : []);
  const lookup = sceneTargets(scene);
  const view = noteView(scene, note);
  const output = projection(view, note.aspect);
  function reference(ref: Ref) {
    if (ref.kind === 'camera' || ref.kind === 'shot') return;
    const id = ref.ownerId ?? ref.id;
    const object = byId.get(id);
    if (!object) return { unavailable: 'unknown_object_or_light' };
    if (!isSpatialObject(object)) return { unavailable: 'non_spatial_object' };
    const model = 'parts' in object ? object : undefined;
    const pose = poses.get(id);
    const position = pose?.position ?? object.position;
    const rotation = pose?.rotation ?? object.rotation ?? zero;
    const scale = pose?.scale ?? ('size' in object ? object.size : object.scale) ?? [1, 1, 1];
    const track = tracks.find(t => t.id === id && !t.part);
    const uv = output && project(output, position);
    const part = model?.parts.find(p => p.key === ref.id && (ref.kind === 'part' || ref.kind === 'node'));
    const local = part && frames.find(f => f.id === id && f.part === part.key);
    const movement = track && motion(movementTrack(track, model), time);
    return {
      position, rotation, scale, shotPivotUV: uv && rounded(uv),
      motion: detail ? movement : windowSummary(movement),
      partLocal: part && { parent: part.attachTo, offset: rounded(local?.position ?? part.offset ?? zero),
        rotation: rounded(local?.rotation ?? part.rotation ?? zero),
        motion: motion(tracks.find(t => t.id === id && t.part === ref.id), time) }
    };
  }
  function fit(p: Projection, rect: Rect, refs: Ref[]) {
    const targets = refs.filter(r => r.kind === 'object' || r.kind === 'node' || r.kind === 'part');
    const matches = anchors.flatMap(a => {
      const ref = targets.find(r => (r.ownerId ?? r.id) === a.id);
      if (targets.length && !ref) return [];
      const part = ref?.kind === 'part' && scene.modeling?.objects.some(o => o.objectId === a.id && o.parts.some(s => s.key === ref.id))
        ? ref.id : undefined;
      const corners = lookup.bounds?.(a.id, time, part)?.corners;
      if (!corners) return [];
      const projected = corners.map(v => project(p, tuple(v)));
      if (projected.some(pt => !pt)) return [];
      const x = projected.map(pt => pt![0]), y = projected.map(pt => pt![1]);
      const bounds: Rect = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
      const result = boxFit(bounds, rect);
      if (!ref && !result.overlapArea) return [];
      return [{ id: a.id, name: a.name, part, ...result }];
    }).sort((a, b) => b.overlapArea - a.overlapArea);
    const limit = detail ? 5 : 2;
    const visible = matches.slice(0, limit);
    return {
      approximateBounds: detail ? visible : visible.map(({ id, name, part, bounds, width, outsideFrame, centerDeltaToBox }) =>
        ({ id, name, part, bounds, width, outsideFrame, centerDeltaToBox })),
      omitted: matches.length > limit ? matches.length - limit : undefined
    };
  }
  return { anchors, view, reference, fit };
}

export function inlineNote(scene: StudioProject, note: ShotNote, format: 'inline' | 'context' | 'summary') {
  const drawings = noteDrawings(note);
  const refs = noteReferences(note);
  // Screen-space marks already carry normalized coordinates. There is no
  // world-space projection to infer for a planar or page-controlled frame.
  const web = scene.webScene;
  const screenOnly = web && (web.cameraSpace === '2d' || web.camera !== 'studio');
  const ctx = format === 'inline' || screenOnly ? undefined : contextAt(scene, note, format === 'context');
  const parts = note.content ?? [...drawings.map((_, drawing) => ({ drawing })),
    ...refs.map((_, reference) => ({ reference })), note.comment];
  let previous: string | undefined;
  const inline = parts.map(part => {
    if (typeof part === 'string') return part;
    if ('reference' in part) {
      const ref = refs[part.reference];
      previous = ref.kind === 'object' ? ref.id : ref.ownerId;
      return { ref, ownerWorld: ctx?.reference(ref) };
    }
    const { mark, guide } = drawings[part.drawing];
    const p = ctx && projection(ctx.view, note.aspect, guide);
    const base = { drawing: part.drawing, mark, guide, worldOffsetsXYZ: guideOffsets({ mark, guide, aspect: note.aspect }) };
    const anchor = previous;
    previous = undefined;
    if (!ctx) return base;
    if (!p) return { ...base, unavailable: 'missing_camera' };
    if (mark.kind === 'arrow') return { ...base, candidates: arrowEvidence(p, mark, ctx.anchors, anchor) };
    if (mark.kind === 'box') {
      const box = boxRect(mark);
      return { ...base, width: round(box[2] - box[0]), ...ctx.fit(p, box, refs) };
    }
    return base;
  });
  const { id, revision, timeMs, startMs, endMs, shot, cameraName, cameraId, aspect } = note;
  return { id, revision, timeMs, startMs, endMs, shot, cameraName, cameraId, aspect, completed: !!note.completed,
    ...(note.canvasPan && { canvasPan: note.canvasPan, canvasPanSpace: 'Picture translation in UV, right/down. Subtract from marks to recover original film UV.' }),
    ...(note.adjustments && { adjustments: note.adjustments, adjustmentSpace: 'Preview intent, world Y up, metres, degrees, absolute scale. Not applied.' }),
    activeWindow: ctx && motionWindow(scene, timeMs),
    stale: revision !== scene.revision || undefined, guide: !drawings.length ? note.guide : undefined,
    cameraEye: ctx?.view && rounded(eye(ctx.view)), inline, comment: !refs.length && note.comment ? note.comment : undefined };
}
