import type { ShootingCamera } from './cinematography';

export type TimelineNameTarget = { kind: 'camera' | 'shot'; id: string };

const maxTimelineNameLength = 20;
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function limitTimelineName(value: string) {
  let count = 0;
  for (const { index } of characters.segment(value)) {
    if (count++ === maxTimelineNameLength) return value.slice(0, index);
  }
  return value;
}

export function cameraNameTaken(cameras: ShootingCamera[], id: string, name: string) {
  const key = cameraNameKey(name);
  return cameras.some(camera => camera.id !== id && cameraNameKey(camera.name) === key);
}

function cameraNameKey(name: string) {
  return name.trim().toLowerCase().normalize();
}
