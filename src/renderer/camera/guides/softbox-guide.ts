import { editLightMotion, lightMotionMarkers, sampleLightMotion, intervalMotion } from '../../../shared/light-motion-keys';
import { lightIntervals } from '../../../shared/light-timeline-edit';
import type { TargetLookup } from '../../../shared/camera-targets';
import type { ObjectTrack } from '../../../shared/object-animation';
import { lightWorldPosition, setSoftboxKey, softboxAuthoredPosition, softboxPosition, softboxTimeRange, type Softbox } from '../../../shared/softbox-motion';
import type { Vector3 } from '../../../shared/project';
import type { CameraGuide } from './camera-guides';

export function softboxGuide(box: Softbox, options: {
  base: Softbox;
  context: object;
  time?: number; intervalStart?: number;
  targets?: TargetLookup;
  followTrack?: ObjectTrack;
  locked: boolean;
  select(time: number, start?: number): void;
  change(box: Softbox, preview: boolean): void;
  cancel(): void;
}): CameraGuide {
  const keys = box.positionKeys ?? [];
  const id = 'softbox/' + box.objectId;
  const times = new Set(keys.map(key => key.time));
  const track = options.followTrack;
  if (track && !track.hidden) {
    for (const key of track.keys) times.add(key.time);
    for (const segment of track.segments ?? []) for (const key of segment.keys) times.add(key.time);
    const span = softboxTimeRange([box], [track]);
    if (span) for (let i = 0; i <= 64; i++) times.add(span.startMs + (span.endMs - span.startMs) * i / 64);
  }
  const breaks = new Set(keys.filter(key => key.breakBefore).map(key => key.time));
  const paths: Vector3[][] = [[]];
  for (const time of [...times].sort((a, b) => a - b)) {
    if (breaks.has(time) && paths.at(-1)!.length) paths.push([]);
    paths.at(-1)!.push(softboxPosition(box, time, options.targets));
  }
  const owned = options.intervalStart !== undefined || keys.some(key => key.motionKeys);
  const markers = owned ? lightMotionMarkers(box) : keys.map(key => ({ ...key, start: key.time, end: key.time }));
  const intervals = owned && lightIntervals(box);
  const rendered = intervals && intervals.length ? intervals.map(span => {
    const motion = intervalMotion(span.first, span.last);
    const samples = new Set([span.startMs, span.last.time, ...motion.map(p => span.startMs + p.at * span.durationMs)]);
    if (track) for (const time of times) if (time > span.startMs && time < span.last.time) samples.add(time);
    return [...samples].sort((a, b) => a - b).map(time => lightWorldPosition(box, time,
      sampleLightMotion(motion, (time - span.startMs) / span.durationMs, span.first.position), options.targets));
  }) : paths;
  return {
    trajectory: 'light', id, name: box.name, colorSlot: 2,
    paths: rendered, pathIds: rendered.map((_, index) => index ? id + '/' + index : id), pathGroups: rendered.map(() => id), pathActive: rendered.map(() => true),
    active: true, interactive: !options.locked, whole: false, mergeStation: false, showFrustum: false,
    view: { target: box.target, yaw: 0, pitch: 0, distance: 1 }, aspect: 1,
    base: options.base, context: options.context, cancel: options.cancel,
    points: markers.map(marker => {
      const { time, start, end, position } = marker;
      const interval = start !== end ? start : undefined;
      return {
        id: JSON.stringify([id, start, time]), point: lightWorldPosition(box, time, position, options.targets),
        selected: time === options.time && (options.intervalStart === undefined || start === options.intervalStart), label: time / 1000 + ' s',
        activateOnPress: true, select: () => options.select(time, interval),
        change: (next: Vector3, preview: boolean) => {
          const value = softboxAuthoredPosition(box, time, next, options.targets);
          options.change(interval !== undefined ? editLightMotion(options.base, start, time, time, value) :
            setSoftboxKey(options.base, time, value), preview);
        }
      };
    })
  };
}
