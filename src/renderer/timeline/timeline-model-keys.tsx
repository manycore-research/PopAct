import { useState, type ComponentProps } from 'react';
import { TimelineMotionKey } from './timeline-motion-key';

export type ModelMarker = Pick<ComponentProps<typeof TimelineMotionKey>,
  'label' | 'timeMs' | 'selected' | 'select' | 'remove' | 'move' | 'projectTime' | 'startMs' | 'endMs'> & {
  id: string; group?: string; highlighted?: boolean;
};

export function TimelineModelKeys({ markers, owner, scale, locked, snapTime, className }: {
  markers: ModelMarker[]; owner?: string; scale: number; locked: boolean; className?: string; snapTime(ms: number): number;
}) {
  const [draft, setDraft] = useState<{ id: string; time: number }>();
  // Leave a standalone key at the cut, between the outgoing and incoming handles.
  const side = (m: ModelMarker) => m.group === undefined ? 0 : m.timeMs === m.endMs ? -1 : m.timeMs === m.startMs ? 1 : 0;
  const sorted = [...markers].sort((a, b) => a.timeMs - b.timeMs || side(a) - side(b) || (a.startMs ?? 0) - (b.startMs ?? 0));
  const groups = new Map<string, { marker: ModelMarker; offset: number; x: number }[]>();
  for (const [i, marker] of sorted.entries()) {
    const prev = sorted[i - 1], next = sorted[i + 1];
    const x = marker.timeMs * scale / 1000;
    const inset = (gap: number, space: number) => Math.min(space / 2, Math.max(0, (18 - gap) / 2));
    let offset = 0;
    if (marker.group !== undefined && marker.timeMs === marker.startMs && prev && prev.group === undefined && prev.timeMs === marker.timeMs) {
      const stop = next?.group === marker.group ? next.timeMs : marker.endMs;
      offset = Math.min(18, (stop - marker.timeMs) * scale / 2000);
    } else if (marker.group !== undefined && marker.timeMs === marker.endMs && next && next.group === undefined && next.timeMs === marker.timeMs) {
      const start = prev?.group === marker.group ? prev.timeMs : marker.startMs ?? 0;
      offset = -Math.min(18, (marker.timeMs - start) * scale / 2000);
    } else if (prev && prev.group !== marker.group && prev.timeMs === prev.endMs && marker.timeMs === marker.startMs) {
      const stop = next && next.group === marker.group ? next.timeMs : marker.endMs;
      offset = inset((marker.timeMs - prev.timeMs) * scale / 1000, (stop - marker.timeMs) * scale / 1000);
    } else if (next && next.group !== marker.group && next.timeMs === next.startMs && marker.timeMs === marker.endMs) {
      const start = prev && prev.group === marker.group ? prev.timeMs : marker.startMs ?? 0;
      offset = -inset((next.timeMs - marker.timeMs) * scale / 1000, (marker.timeMs - start) * scale / 1000);
    }
    const key = JSON.stringify([marker.group, marker.group === undefined ? marker.id : null]);
    const point = { marker, offset, x: (draft?.id === marker.id ? draft.time * scale / 1000 : x) + offset };
    const group = groups.get(key);
    if (group) group.push(point);
    else groups.set(key, [point]);
  }
  return <>{[...groups].map(([key, points]) => {
    let left = points[0].x, right = left;
    for (const { x } of points) { left = Math.min(left, x); right = Math.max(right, x); }
    const width = right - left;
    return <div key={key} className="timeline-key-strip timeline-model-key-strip" data-selected={points.some(p => p.marker.highlighted)}>
      {width > 0 && <i className="timeline-key-line" style={{ left, width }}/>}
      {points.map(({ marker, offset }) => {
        const { id, group, highlighted, ...props } = marker;
        return <TimelineMotionKey key={id} {...props} owner={owner} className={className} offset={offset}
          scale={scale} locked={locked} snapTime={snapTime} preview={ms => setDraft(ms === null ? undefined : { id, time: ms })}/>;
      })}
    </div>;
  })}</>;
}
