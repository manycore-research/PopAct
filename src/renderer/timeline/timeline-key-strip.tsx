import { TimelineMarkerIcon } from './timeline-icons';
import { formatTimelineTime } from '../../shared/timeline-time';
import { TimelineScroll } from './timeline-position';
import { useContext, useState } from 'react';
import { useTimelineKeyDrag } from './use-timeline-key-drag';
import type { KeyLane, ShotRange } from '../../shared/cinematography';
import { isShotEndpoint, type trackMarkers } from '../../shared/camera-track-presentation';
import { canDeleteFramingShotKey } from '../../shared/framing-key-edit';
import { useLanguage } from '../i18n/language';
import { handleTimelineDelete, TimelineButton, TimelineItemButton } from './timeline-item-button';

function markerLabel(t: ReturnType<typeof useLanguage>['t'], lane: KeyLane, ms: number) {
  return t('timeline.labelAtTime', { label: t(lane === 'motion' ? 'timeline.motionKeyframe' : 'timeline.framingKeyframe'), time: formatTimelineTime(ms) });
}

export function PreviewKeyMarker({ lane, time, left, pressed, locked = false, select, remove, onProtectedDelete }: {
  lane: KeyLane; time: number; left: number; pressed?: boolean; locked?: boolean;
  select(): void; remove?(): void; onProtectedDelete?(): void;
}) {
  const { t } = useLanguage();
  const button = {
    className: 'timeline-key', tooltip: markerLabel(t, lane, time), style: { left },
    'aria-pressed': pressed, onClick: select, children: <TimelineMarkerIcon />
  };
  return remove ? <TimelineItemButton {...button} locked={locked} selectForMenu={select}
    deleteLabel={t('timeline.removeKeyframe')} remove={remove} onKeyDown={event => handleTimelineDelete(event, locked, remove)}/>
    : <TimelineButton {...button} onKeyDown={event => {
      if (onProtectedDelete) handleTimelineDelete(event, locked, onProtectedDelete);
      else if (event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation();
    }}/>;
}

export function KeyMarker({ lane, pressed, offset = 0, preview, summary, at, start, duration, displayDuration = duration, scale, locked, select, move, remove, snapTime }: {
  lane: KeyLane; pressed?: boolean; offset?: number; summary?: string; preview?(at: number | null): void; at: number; start: number; duration: number; displayDuration?: number; snapTime(ms:number):number; scale: number; locked: boolean; select(): void; move(at: number): void; remove(): void;
}) {
  const { t } = useLanguage();
  const timeMs = start + at * duration;
  const { draft, cancel, handlers } = useTimelineKeyDrag({
    timeMs, startMs: start, endMs: start + duration, scale, locked, snapTime, select, remove,
    move: ms => move((ms - start) / duration),
    preview: ms => preview?.(ms === null ? null : (ms - start) / duration)
  });
  const label = markerLabel(t, lane, draft ?? timeMs);
  return <TimelineItemButton locked={locked} selectForMenu={() => { cancel(); select(); }} remove={remove} deleteLabel={t('timeline.removeKeyframe')}
    className="timeline-key" style={{ left: (draft === null ? at * displayDuration : draft - start) * scale / 1000 + offset }}
    tooltip={[label, summary].filter(Boolean).join(' · ')}
    aria-pressed={pressed} aria-label={label} disabled={locked} onClick={e => { if (!e.detail) select(); }}
    {...handlers}><TimelineMarkerIcon /></TimelineItemButton>;
}

type StripProps = {
  range: ShotRange; lane: KeyLane; markers: ReturnType<typeof trackMarkers>; summary?: string;
  startPx: number; shownDuration?: number; scale: number; leftGap: number; rightGap: number;
  previewOnly?: boolean; previewKeysLocked?: boolean;
  selectedTime?: number; selected: boolean; locked: boolean; snapTime(ms: number): number;
  selectClip(): void; select(at: number): void; remove(at: number): void; move(at: number, to: number): void;
};

export function ShotKeyStrip({ range, lane, markers, summary, startPx, shownDuration, scale, leftGap, rightGap,
  selectedTime, selected, locked, previewOnly, previewKeysLocked, snapTime, selectClip, select, remove, move }: StripProps) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState<{ from: number; to: number } | null>(null);
  const duration = range.shot.durationMs;
  const width = (shownDuration ?? duration) * scale / 1000;
  // Two shots can have separate endpoints at exactly the same timeline time.
  const inset = (gap: number, space: number) => Math.min(space / 2, Math.max(0, (18 - gap) / 2));
  const points = markers.map(({ at, editable }, i) => {
    const offset = at === 0 ? inset(leftGap, (markers[i + 1]?.at ?? 1) * width)
      : at === 1 ? -inset(rightGap, (1 - (markers[i - 1]?.at ?? 0)) * width) : 0;
    return { at, editable, offset, x: (draft?.from === at ? draft.to : at) * width + offset };
  });
  const sorted = points.map(p => p.x).sort((a, b) => a - b);
  const segmentStart = sorted[0], segmentEnd = sorted[sorted.length - 1];
  return <div className="timeline-key-strip" style={{ left: startPx, width }} data-selected={selected}>
    {segmentEnd > segmentStart && <i className="timeline-key-line" style={{ left: segmentStart, width: segmentEnd - segmentStart }}/>}
    {summary && <KeySummary sorted={sorted} startPx={startPx} summary={summary} locked={locked} select={selectClip}/>}
    {points.map(({ at, offset, x, editable }) => {
      const time = range.start + at * duration;
      const pressed = selectedTime !== undefined && Math.abs(time - selectedTime) < 1e-6;
      if (previewOnly) return <PreviewKeyMarker key={at} lane={lane} time={time} left={x} pressed={pressed} select={() => select(at)}
        locked={previewKeysLocked} remove={editable && canDeleteFramingShotKey(range.shot, at) ? () => remove(at) : undefined}
        onProtectedDelete={isShotEndpoint(at) ? () => remove(at) : undefined}/>;
      if (!editable) {
        const label = [markerLabel(t, lane, time), summary].filter(Boolean).join(' · ');
        return <TimelineButton key={at} className="timeline-key" style={{ left: x }}
          disabled={locked} tooltip={label} aria-pressed={pressed} onClick={() => select(at)}
          onKeyDown={event => {
            if (isShotEndpoint(at)) handleTimelineDelete(event, locked, () => remove(at));
            else if (event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation();
          }}><TimelineMarkerIcon /></TimelineButton>;
      }
      return <KeyMarker key={at} pressed={pressed} at={at} start={range.start} duration={duration} displayDuration={shownDuration} scale={scale}
        offset={offset} lane={lane} summary={summary} locked={locked} snapTime={snapTime} select={() => select(at)}
        preview={to => setDraft(to === null ? null : { from: at, to })}
        remove={() => remove(at)} move={to => move(at, to)}/>;
    })}
  </div>;
}

function KeySummary({ sorted, startPx, summary, locked, select }: {
  sorted: number[]; startPx: number; summary: string; locked: boolean; select(): void;
}) {
  const scroll = useContext(TimelineScroll);
  const segmentStart = sorted[0], segmentEnd = sorted[sorted.length - 1];
  const visibleStart = Math.max(segmentStart, scroll - startPx);
  const labelStart = visibleStart + 9;
  const labelEnd = (sorted.find(x => x > visibleStart) ?? segmentEnd) - 9;
  return labelEnd - labelStart >= 16 && <TimelineButton className="timeline-key-summary" disabled={locked} onClick={select}
    style={{ left: labelStart, maxWidth: labelEnd - labelStart }} tooltip={summary}>{summary}</TimelineButton>;
}
