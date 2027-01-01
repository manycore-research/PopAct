import { formatTimelineTime } from '../../shared/timeline-time';
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { dragExportRange, type ExportRange, type RangeHandle } from '../../shared/video-export';
import { useLanguage } from '../i18n/language';
import { TimelineButton } from './timeline-item-button';

export function TimelineExportRange({ range, bounds, scale, disabled, change }: {
  range: ExportRange; bounds: ExportRange; scale: number; disabled: boolean;
  change(range: ExportRange, handle: RangeHandle): void;
}) {
  const { t } = useLanguage();
  const lane = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; origin: number; range: ExportRange; handle: RangeHandle } | null>(null);
  const position = (x: number) => (x - lane.current!.getBoundingClientRect().left) / scale * 1000;
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (disabled || e.button !== 0 || drag.current) return;
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle as RangeHandle;
    drag.current = { pointer: e.pointerId, origin: position(e.clientX), range, handle: handle ?? 'move' };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function update(e: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (disabled || !gesture || gesture.pointer !== e.pointerId) return;
    const next = dragExportRange(gesture.range, bounds, gesture.handle, position(e.clientX) - gesture.origin);
    if (next.startMs !== range.startMs || next.endMs !== range.endMs) change(next, gesture.handle);
  }
  function key(e: KeyboardEvent, handle: RangeHandle) {
    const delta = { ArrowLeft: e.shiftKey ? -1000 : -1000/30, ArrowRight: e.shiftKey ? 1000 : 1000/30,
      Home: -Infinity, End: Infinity }[e.key];
    if (delta === undefined || disabled) return;
    e.preventDefault();
    change(dragExportRange(range, bounds, handle, delta), handle);
  }
  const width = (range.endMs - range.startMs) * scale / 1000;
  const length = formatTimelineTime(range.endMs - range.startMs);
  return <div className="export-range-lane" ref={lane}>
    <div className="export-range" data-narrow={width < 24} aria-label={t('video.exportRange')} role="group"
      style={{ left: range.startMs * scale / 1000, width }} onPointerDown={begin} onPointerMove={update}
      onPointerUp={e => {
        if (drag.current?.pointer !== e.pointerId) return;
        update(e);
        drag.current = null;
      }} onLostPointerCapture={e => {
        const gesture = drag.current;
        if (!gesture || e.target !== e.currentTarget || gesture.pointer !== e.pointerId) return;
        drag.current = null;
        if (!disabled) change(gesture.range, gesture.handle);
      }}>
      <span className="export-range-length">{length}</span>
      {(['start', 'end'] as const).map(handle => {
        const start = handle === 'start';
        const label = t(start ? 'video.startSeconds' : 'video.endSeconds');
        return <TimelineButton role="slider" key={handle} data-handle={handle} disabled={disabled}
          tooltip={label} aria-valuetext={formatTimelineTime(start ? range.startMs : range.endMs)} aria-valuemin={(start ? bounds.startMs : range.startMs + 500) / 1000}
          aria-valuemax={(start ? range.endMs - 500 : bounds.endMs) / 1000}
          aria-valuenow={(start ? range.startMs : range.endMs) / 1000} onKeyDown={e => key(e, handle)} />;
      })}
    </div>
  </div>;
}
