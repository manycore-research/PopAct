import { formatTimelineTime, parseTimelineTimeMs } from '../../shared/timeline-time';
import { useRef, useState } from 'react';
import { Equal, Play, SkipBack } from 'lucide-react';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function TimelineTransport({ seek, playing, canPlay, rangeBusy, toggle, returnToStart, time, duration }: {
  seek?(ms: number): void;
  playing: boolean;
  canPlay: boolean;
  rangeBusy?: boolean;
  toggle(): void;
  returnToStart(): void;
  time: number;
  duration: number;
}) {
  const { t } = useLanguage();
  const label = t(playing ? 'timeline.pause' : 'timeline.play');
  const current = formatTimelineTime(time);
  const total = formatTimelineTime(duration);
  return <div className="timeline-transport">
    <ViewportTooltip label={label}>
      <Button type="button" size="icon-xs" variant="default" className="disabled:pointer-events-auto"
        aria-label={label} disabled={!canPlay} onClick={toggle}>
        {playing ? <Equal className="size-[18px] rotate-90" strokeWidth={2} aria-hidden="true" />
          : <Play fill="currentColor" stroke="none" />}
      </Button>
    </ViewportTooltip>
    <ViewportTooltip label={t('timeline.returnToStart')}>
      <Button type="button" size="icon-xs" variant="ghost" className="disabled:pointer-events-auto"
        aria-label={t('timeline.returnToStart')} disabled={rangeBusy} onClick={returnToStart}>
        <SkipBack className="size-[14px]" strokeWidth={2} aria-hidden="true" />
      </Button>
    </ViewportTooltip>
    <output aria-live="off">{seek ? <CurrentTime current={current} duration={duration} seek={seek}
      label={t('timeline.playhead')} disabled={rangeBusy}/> : current}{' / ' + total}</output>
  </div>;
}

function CurrentTime({ current, duration, seek, label, disabled }: {
  current: string; duration: number; seek(ms: number): void; label: string; disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const initial = useRef(current);
  return <input className="review-time" aria-label={label} disabled={disabled} value={draft ?? current}
    style={{ width: Math.max(4, (draft ?? current).length) + 0.5 + 'ch', maxWidth: '11ch' }}
    onFocus={e => { initial.current = current; setDraft(current); e.currentTarget.select(); }}
    onChange={e => setDraft(e.currentTarget.value)}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape') e.currentTarget.value = '';
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.currentTarget.blur();
      }
    }}
    onBlur={e => {
      setDraft(undefined);
      const value = parseTimelineTimeMs(e.currentTarget.value);
      if (value !== undefined && e.currentTarget.value !== initial.current) seek(Math.min(duration, value));
    }}/>;
}
