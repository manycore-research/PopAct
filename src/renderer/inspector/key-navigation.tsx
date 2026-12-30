import { useContext } from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { useLanguage } from '../i18n/language';
import { TimelineTime } from '../timeline/timeline-position';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function KeyNavigation({ label, times, seek }: { label: string; times: number[]; seek(ms: number): void }) {
  const { t } = useLanguage();
  const time = useContext(TimelineTime);
  let first = 0, end = times.length;
  while (first < end) {
    const mid = Math.floor((first + end) / 2);
    if (times[mid] < time) first = mid + 1;
    else end = mid;
  }
  const previous = times[first - 1];
  const next = times[times[first] === time ? first + 1 : first];
  return <ContextMenu.Root>
    <ViewportTooltip label={label}>
      <ContextMenu.Trigger render={<span tabIndex={0} className="timeline-lane-name"
        aria-haspopup="menu" aria-keyshortcuts="ArrowLeft ArrowRight" onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const at = event.key === 'ArrowLeft' ? previous : next;
          if (at !== undefined) seek(at);
        }} />}>{label}</ContextMenu.Trigger>
    </ViewportTooltip>
    <ContextMenu.Portal><ContextMenu.Positioner className="z-50">
      <ContextMenu.Popup className="camera-edit-menu" aria-label={label}>
        <ContextMenu.Item disabled={previous === undefined} onClick={() => previous !== undefined && seek(previous)}>
          {t('timeline.previousKeyframe')}
        </ContextMenu.Item>
        <ContextMenu.Item disabled={next === undefined} onClick={() => next !== undefined && seek(next)}>
          {t('timeline.nextKeyframe')}
        </ContextMenu.Item>
      </ContextMenu.Popup>
    </ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>;
}
