import { movementTrack } from '../../../shared/skeletal-trajectory';
import { eye, withEye } from '../../../shared/camera-geometry';
import type { CharacterClipRef } from '../../../shared/character-clip-timing';
import { endsAtCharacterCut } from '../../../shared/character-motion-edit';
import { trajectoryLine, pathMidpoint, movementSegments } from '../../../shared/character-trajectory';
import { replaceMovement, type ObjectTrack } from '../../../shared/object-animation';
import type { SceneObject, Vector3 } from '../../../shared/project';
import type { CameraGuide } from './camera-guides';

export interface TrajectorySelection extends CharacterClipRef { part?: string; actionKey?: boolean; time?: number; whole?: boolean; channel?: 'position' | 'rotation'; members?: CharacterClipRef[] }

interface Options {
  models: SceneObject[];
  tracks: ObjectTrack[];
  selected?: TrajectorySelection;
  locked: boolean;
  context: object;
  base: object;
  select(target?: TrajectorySelection): void;
  change(track: ObjectTrack, preview: boolean): void;
  cancel(): void;
}

export function characterTrajectoryGuides(options: Options): CameraGuide[] {
  const { models, tracks, locked, selected, context, base, select, change, cancel } = options;
  const subjects = new Map(models.map(model => [model.objectId, model]));
  return tracks.flatMap(root => {
    const subject = subjects.get(root.id);
    if (!subject || root.part || root.hidden) return [];
    if ('transform' in subject && (!subject.transform || !subject.visible)) return [];
    const model = 'parts' in subject ? subject : undefined;
    const evaluated = movementTrack(root, model);
    const pendingGuides = (root.pendingPositionKeys ?? []).map((key): CameraGuide => {
      const id = JSON.stringify(['pending-position', root.id, key.time]);
      const active = selected?.id === root.id && !selected.part && !selected.segmentId && !selected.clipId && selected.time === key.time;
      const view = withEye({ target: [0, 0, 0], yaw: 0, pitch: 0, distance: 1 }, key.position);
      const move = (position: Vector3, preview: boolean) => change({ ...root,
        pendingPositionKeys: root.pendingPositionKeys?.map(point => point.time === key.time ? { ...point, position } : point)
      }, preview);
      return {
        trajectory: 'character', id, name: subject.name, colorSlot: 2, paths: [], pathIds: [], pathGroups: [], pathActive: [],
        active, view, showFrustum: false, mergeStation: false, whole: false, aspect: 1, interactive: !locked, base, context, cancel,
        points: [{ id, point: key.position, label: key.time / 1000 + ' s', selected: active, selectOnDrag: true,
          select: () => select({ id: root.id, time: key.time }), change: move }],
        transform: active && !locked ? { id, mode: 'move', context, view, cancel,
          change: (next, preview) => move(eye(next), preview) } : undefined
      };
    });
    const spans = movementSegments(evaluated);
    const paths = (evaluated.segments?.length ? evaluated.segments : [undefined]).flatMap<CameraGuide>(segment => {
      const track = segment ? { ...segment, id:root.id } : root;
      if (!track.keys.length || !(segment || track.pathMode || !model || model.actions?.length)) return [];
      const id = 'trajectory/' + track.id + (segment ? '/' + segment.id : '');
      const focused = selected?.id === track.id && !selected.actionKey && selected.channel !== 'rotation' && (selected.members?.length ?? 0) <= 1 && (selected.clipId ?? selected.segmentId) === (segment?.id ?? 'original');
      const path = trajectoryLine(segment ?? root);
      const span = segment ?? spans[0];
      const points = track.keys.filter(k => !endsAtCharacterCut(span, k.time, spans, root.clips));
      const key = focused && !selected.whole && !selected.clipId ? points.find(k => k.time === selected.time) : undefined;
      const active = focused && (selected.whole || !!selected.clipId || selected.time === undefined || !!key);
      const center = key?.position ?? (active ? pathMidpoint(path) : path[0]);
      const view = withEye({ target: [0, 0, 0], yaw: 0, pitch: 0, distance: 1 }, center);
      function handle(point: Vector3, time?: number) {
        return {
          id: time === undefined ? id : id + '/' + time, point, selected: active && key?.time === time,
          label: time === undefined ? undefined : (time / 1000) + ' s',
          selectOnDrag: true,
          select: () => select({ id: track.id, segmentId:segment?.id ?? 'original', time }),
          change: (to: Vector3, preview: boolean) => {
            const keys = track.keys.map(k => time === undefined
              ? { ...k, position: k.position.map((v, j) => v + to[j] - point[j]) as Vector3 }
              : k.time === time ? { ...k, position: to } : k);
            change(segment ? replaceMovement(root, { ...segment, keys }) : { ...root, keys }, preview);
          }
        };
      }
      return [{
        trajectory: 'character' as const, id, name: subject.name, colorSlot: 2, paths: [path], pathIds: [id],
        pathGroups: [id], pathActive: [active], active, view, showFrustum: false, mergeStation: false,
        whole: active && !key, aspect: 1, points: points.map(k => handle(k.position, k.time)),
        interactive: !locked, base, context, cancel,
        transform: active && !locked ? {
          id: id + '/' + (key?.time ?? 'path'), mode: 'move' as const, context, view, cancel,
          change: (next, preview) => handle(center, key?.time).change(eye(next), preview)
        } : undefined,
        pathTarget: (_index, point) => handle(point)
      }];
    });
    return [...paths, ...pendingGuides];
  });
}

export function selectedCharacterClips(target: TrajectorySelection | undefined, parents: CharacterClipRef[]): CharacterClipRef[] {
  if (target?.members) return target.members;
  if (!target || target.part || !(target.clipId || target.segmentId)) return [];
  const matches = parents.filter(parent => parent.id === target.id);
  // A coupled trajectory shares the action clip's button. Independent paths have their own.
  const parent = target.clipId ? matches.find(p => p.clipId === target.clipId) :
    matches.find(p => p.segmentId === target.segmentId) ?? matches.find(p => p.clipId === target.segmentId);
  return parent ? [parent] : [];
}
