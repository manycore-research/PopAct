import { TimelineModelKeys } from '../timeline/timeline-model-keys';
import { editCanvasKey } from '../../shared/web-canvas';

export function WebCanvasKeys<T extends { timeMs: number }>({ keys, write, select, time, endMs, label, owner, scale, locked, snapTime }: {
  keys: T[]; write(next: T[]): void; select(time: number): void; time: number; endMs: number;
  label: string; owner?: string; scale: number; locked: boolean; snapTime(ms: number): number;
}) {
  return <TimelineModelKeys owner={owner} scale={scale} locked={locked} snapTime={snapTime}
    markers={keys.map(key => ({
      id: String(key.timeMs), label, timeMs: key.timeMs, endMs, selected: time === key.timeMs,
      select: () => select(key.timeMs),
      remove: () => write(editCanvasKey(keys, key.timeMs)),
      move: ms => {
        if (keys.some(k => k.timeMs === ms)) return;
        write(editCanvasKey(keys, key.timeMs, { ...key, timeMs: ms }));
      }
    }))}/>;
}
