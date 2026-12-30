import { useLanguage } from '../i18n/language';
import { TimelineMarkerIcon } from './timeline-icons';
import { TimelineItemButton } from './timeline-item-button';
import { useTimelineKeyDrag } from './use-timeline-key-drag';

export function TimelineMotionKey({ label, owner, className, offset = 0, timeMs, selected, scale, startMs = 0, endMs, locked, snapTime, projectTime, select, move, remove, preview }: {
  offset?: number; label: string; owner?: string; className?: string; startMs?: number; timeMs: number; selected: boolean; scale: number; endMs: number; locked: boolean;
  projectTime?(ms: number): number; preview?(ms: number | null): void; snapTime(ms: number): number; select(): void; move(ms: number): void; remove(): void;
}) {
  const { t } = useLanguage();
  const { draft, cancel, handlers } = useTimelineKeyDrag({ timeMs, startMs, endMs, scale, locked, snapTime, projectTime, select, move, preview, remove });
  const shown = draft ?? timeMs;
  return <TimelineItemButton className={className ?? "timeline-key"} data-ref-kind={owner ? 'object' : undefined} data-ref-id={owner}
    locked={locked} remove={remove} selectForMenu={() => { cancel(); select(); }} deleteLabel={t('timeline.removeKeyframe')}
    style={{ left: shown * scale / 1000 + offset }} disabled={locked} aria-pressed={selected}
    tooltip={label + ' · ' + t('timeline.seconds', { seconds: shown / 1000 })}
    onClick={event => { if (!event.detail) select(); }} {...handlers}><TimelineMarkerIcon /></TimelineItemButton>;
}
