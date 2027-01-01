import { useRef, useState } from 'react';
import { formatTimelineTime, parseTimelineTimeMs } from '../../shared/timeline-time';

export const noteTimeLabel = 'shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground tabular-nums';

export function NoteTimeField({ ms, min, max, disabled, commit, 'aria-label': label }: {
  ms: number; min: number; max: number; disabled: boolean; commit(ms: number): void; 'aria-label': string;
}) {
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ x: number; ms: number; id: number }>(undefined);
  const clamp = (value: number) => Math.max(min, Math.min(max, value));
  if (editing) return <input autoFocus aria-label={label} className={noteTimeLabel + ' w-20 text-center'} defaultValue={formatTimelineTime(ms)}
    onFocus={e => e.currentTarget.select()}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape') {
        e.currentTarget.value = formatTimelineTime(ms);
        e.currentTarget.blur();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.currentTarget.blur();
      }
    }}
    onBlur={e => {
      setEditing(false);
      if (e.currentTarget.value === formatTimelineTime(ms)) return;
      const value = parseTimelineTimeMs(e.currentTarget.value);
      if (value !== undefined && clamp(value) !== ms) commit(clamp(value));
    }}/>;
  return <button type="button" aria-label={label} disabled={disabled}
    className={noteTimeLabel + ' cursor-ew-resize touch-none select-none hover:bg-zinc-200 dark:hover:bg-zinc-700'}
    onDoubleClick={() => setEditing(true)}
    onKeyDown={e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        setEditing(true);
      }
    }}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, ms, id: e.pointerId };
    }}
    onPointerMove={e => {
      const start = drag.current;
      if (start?.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      setPreview(Math.abs(dx) < 2 ? undefined : clamp(start.ms + Math.round(dx * 10)));
    }}
    onPointerUp={e => {
      if (drag.current?.id !== e.pointerId) return;
      drag.current = undefined;
      setPreview(undefined);
      if (preview !== undefined && preview !== ms) commit(preview);
    }}
    onLostPointerCapture={() => { drag.current = undefined; setPreview(undefined); }}>
    {formatTimelineTime(preview ?? ms)}
  </button>;
}
