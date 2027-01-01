import { formatTimelineTime } from '../../shared/timeline-time';
import { createPortal } from 'react-dom';
import { useLanguage } from '../i18n/language';
import { TimelineMarkerIcon } from './timeline-icons';
import { TimelineButton, TimelineItemButton } from './timeline-item-button';
import { useTimelineKeyDrag } from './use-timeline-key-drag';

export function TimelineMotionKey({ label, inactive, deleteDisabled, deleteLabel, owner, className, offset = 0, timeMs, selected, scale, startMs = 0, endMs, locked, snapTime, projectTime, select, move, remove, preview }: {
  inactive?: boolean; deleteDisabled?: boolean; deleteLabel?: string; offset?: number; label: string; owner?: string; className?: string; startMs?: number; timeMs: number; selected: boolean; scale: number; endMs: number; locked: boolean;
  projectTime?(ms: number): number; preview?(ms: number | null): void; snapTime(ms: number): number; select(): void; move(ms: number): void; remove(): void;
}) {
  const { t } = useLanguage();
  const { draft, limit, cancel, handlers } = useTimelineKeyDrag({ timeMs, startMs, endMs, scale, locked, snapTime, projectTime, select, move, preview, remove });
  const shown = draft ?? timeMs;
  const tooltip = label + ' · ' + formatTimelineTime(shown);
  const style = { left: shown * scale / 1000 + offset };
  if (inactive) return <TimelineButton className="timeline-key opacity-50" tooltip={tooltip}
    data-ref-kind={owner ? 'object' : undefined} data-ref-id={owner} style={style} disabled={locked}
    aria-pressed={selected} onClick={select}><TimelineMarkerIcon /></TimelineButton>;
  return <TimelineItemButton className={className ?? "timeline-key"} data-ref-kind={owner ? 'object' : undefined} data-ref-id={owner}
    locked={locked || !!deleteDisabled} remove={remove} selectForMenu={() => { cancel(); select(); }} deleteLabel={deleteLabel ?? t('timeline.removeKeyframe')}
    style={style} disabled={locked} aria-pressed={selected}
    tooltip={tooltip}
    onClick={event => { if (!event.detail) select(); }} {...handlers}><TimelineMarkerIcon />
    {limit && draft !== null && <LimitHint {...limit} time={draft}/>}
  </TimelineItemButton>;
}

function LimitHint({ x, y, min, time }: { x: number; y: number; min: boolean; time: number }) {
  const { t } = useLanguage();
  return createPortal(<span role="status" className="timeline-trim-hint" style={{ left: x, top: y }}>
    {t(min ? 'prop.timeMin' : 'prop.timeMax', { field: t('prop.keyTime'), time: formatTimelineTime(time) })}
  </span>, document.body);
}
