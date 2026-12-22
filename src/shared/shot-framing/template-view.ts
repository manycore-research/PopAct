import type { CameraView, Vector3 } from '../project';
import type { FramingTemplate, Shot, ShotKey } from '../cinematography';
import type { TargetLookup } from '../camera-targets';
import { aimed, eye } from '../camera-geometry';
import { hfov } from './geometry';
import { openingFramingSequence } from './framingSequence';
import type { CameraPose, Vector } from './types';

const closeUp = {
  subjectAreaRatio: 0.4,
  subjectTopOffsetRatio: 0.1,
  subjectCenterXRatio: 0.5,
  startHfov: 32,
  endHfov: 32
};
const medium = { subjectAreaRatio: 0.18, subjectTopOffsetRatio: 0.1, subjectCenterXRatio: 0.5 };
export const characterFraming = (part?: string) => (part ? closeUp : medium);

export function framingFor(shot: Shot, targets: TargetLookup) {
  if (!shot.lookAt || !targets.snapshot) return;
  if (shot.framingTemplate) return shot.framingTemplate;
  if (
    shot.preserveComposition &&
    (shot.motion === 'hold' || shot.motion === 'push') &&
    targets.isCharacter?.(shot.lookAt)
  )
    return characterFraming(shot.lookAtPart);
}
const toFraming = ([x, y, z]: Vector3): Vector => ({ x, y: -z, z: y });
const toStudio = (p: Vector): Vector3 => [p.x, p.z, -p.y];

interface Entry {
  base: CameraView;
  targets: TargetLookup;
  aspect: number;
  start: number;
  keys: ShotKey[];
  sample: (ms: number) => CameraPose;
}
const cache = new WeakMap<Shot, Entry>();

export function templateView(
  shot: Shot,
  config: FramingTemplate,
  base: CameraView,
  targets: TargetLookup,
  aspect: number,
  start: number,
  keys: ShotKey[],
  time: number,
  path: (ms: number) => CameraView
) {
  let entry = cache.get(shot);
  if (
    !entry ||
    entry.base !== base ||
    entry.targets !== targets ||
    entry.aspect !== aspect ||
    entry.start !== start ||
    entry.keys !== keys
  ) {
    const bones = config.boneNames ?? (shot.lookAtPart ? [shot.lookAtPart] : []);
    const first = targets.snapshot!(shot.lookAt!, start, bones);
    if (!first) return;
    const opening = path(start);
    const fov = opening.fov ?? base.fov ?? 45;
    const startHfov = config.startHfov ?? hfov(fov, aspect);
    const endHfov = config.endHfov ?? hfov(path(start + shot.durationMs).fov ?? fov, aspect);
    const snapshots = new Map([[start, { target: first, fit: true }]]);
    const sample = openingFramingSequence({
      startMs: start,
      durationMs: shot.durationMs,
      positionAt: (ms) => toFraming(eye(path(ms))),
      targetAt: (ms, fit = true) => {
        const saved = snapshots.get(ms);
        if (saved && (saved.fit || !fit)) return saved.target;
        const target = targets.snapshot!(shot.lookAt!, ms, fit ? bones : []) ?? first;
        snapshots.set(ms, { target, fit });
        return target;
      },
      recipe: {
        aspect,
        targetObjectId: shot.lookAt!,
        template: {
          id: shot.id,
          rules: {
            composition: { definition: { subjectCenterXRatio: config.subjectCenterXRatio } },
            shotScale: { definition: { ...config, boneNames: bones } },
            focalLength: { definition: { startHfov, endHfov, mode: startHfov === endHfov ? 'FIXED' : 'ZOOM' } }
          }
        }
      },
      fallback: {
        position: toFraming(eye(opening)),
        lookAt: toFraming(opening.target),
        up: toFraming(opening.up ?? [0, 1, 0]),
        near: opening.near ?? 0.01,
        far: opening.far ?? 1000,
        fov
      }
    });
    cache.set(shot, (entry = { base, targets, aspect, start, keys, sample }));
  }
  const result = entry.sample(time);
  return {
    ...aimed(path(time), toStudio(result.position), toStudio(result.lookAt)),
    up: toStudio(result.up),
    fov: result.fov,
    near: result.near,
    far: result.far
  };
}
