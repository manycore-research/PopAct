import { studioVideoFps } from '../../shared/video-export';
import { Menu } from '@base-ui/react/menu';
import { Check, ChevronUp, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { noteCueGroups } from './shot-note';
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TimelineTransport } from '../timeline/timeline-transport';
import type { ShotNote } from '../../shared/shot-notes';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { formatTimelineTime } from '../../shared/timeline-time';
import { timelineTickStep } from '../timeline/timeline-position';
import { TimelineNoteCue } from '../timeline/timeline-note-cue';

export function reviewKeyTime(key: string, shift: boolean, time: number, duration: number) {
  if (key === 'Home') return 0;
  if (key === 'End') return duration;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
  const direction = key === 'ArrowLeft' ? -1 : 1;
  const frame = Math.round(time * studioVideoFps / 1000);
  const next = shift ? time + direction * 1000 : Math.round((frame + direction) * 1000 / studioVideoFps);
  return Math.max(0, Math.min(duration, next));
}

export function reviewSnap(time: number, points: number[], threshold: number) {
  let nearest = time;
  for (const point of points) {
    const distance = Math.abs(point - time);
    if (distance <= threshold) {
      nearest = point;
      threshold = distance;
    }
  }
  return nearest;
}

export function ReviewScrubber({ shots, visibleSpan, interval, cuts = [], time, duration, playing, canPlay, rate, changeRate, toggle, seek, notes, jump, activeId, startMs = 0, rangeBusy }: {
  shots?: { start: number; end: number; name: string; transition?: boolean }[];
  visibleSpan?: { current: number };
  interval?: { startMs: number; endMs: number };
  cuts?: number[];
  activeId?: string;
  startMs?: number;
  rangeBusy?: boolean;
  time: number;
  duration: number;
  playing: boolean;
  canPlay: boolean;
  rate: number;
  changeRate(rate: number): void;
  toggle(): void;
  seek(ms: number): void;
  notes?: ShotNote[];
  jump(item: ShotNote): void;
}) {
  const { t } = useLanguage();
  const current = Math.min(duration, Math.max(0, Math.round(time)));
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  useLayoutEffect(() => {
    const host = track.current!;
    // Match the six-pixel thumb inset at either end of the range input.
    const measure = () => setWidth(Math.max(1, host.clientWidth - 12));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const bypass = useRef(false);
  const [scale, setScale] = useState({ span: Infinity, left: 0 });
  const span = Math.min(duration, scale.span);
  useLayoutEffect(() => { if (visibleSpan) visibleSpan.current = span; }, [span, visibleSpan]);
  const left = Math.max(0, Math.min(duration - span, scale.left));
  const right = left + span;
  useLayoutEffect(() => {
    if (current < left || current > right) setScale({ span, left: Math.round(current - span / 2) });
  }, [current, left, right, span]);
  const keyboard = useEffectEvent((event: KeyboardEvent) => {
    bypass.current = event.altKey;
    if (event.type !== 'keydown' || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable ||
      target.closest('textarea, input:not([type="range"]), .review-zoom, select, [role="textbox"], [role="dialog"], [role="listbox"], [role="menu"]'))) return;
    const next = reviewKeyTime(event.key, event.shiftKey, current, duration);
    if (next === undefined || !duration) return;
    event.preventDefault();
    seek(next);
  });
  const maxZoom = Math.max(1, duration / 500);
  const zoom = span ? duration / span : 1;
  const zoomValue = maxZoom > 1 ? Math.round(1000 * Math.log(zoom) / Math.log(maxZoom)) : 0;
  function zoomTo(requestedSpan: number) {
    if (!span) return;
    const next = Math.min(duration, Math.max(500, Math.round(requestedSpan)));
    const fraction = (current - left) / span;
    setScale({ span: next === duration ? Infinity : next, left: Math.round(current - fraction * next) });
  }
  const fit = () => setScale({ span: Infinity, left: 0 });
  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!event.deltaY || !duration) return;
    event.preventDefault();
    zoomTo(span * Math.exp(event.deltaY * .012));
  });
  useLayoutEffect(() => {
    const element = track.current!;
    element.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', keyboard);
    window.addEventListener('keyup', keyboard);
    return () => {
      element.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', keyboard);
      window.removeEventListener('keyup', keyboard);
    };
  }, []);
  const positions = useMemo(() => noteCueGroups(notes, left, right), [notes, left, right]);
  const named = !!shots?.length && span > 0;
  const pxPerMs = span ? width / span : 0;
  const stepMs = Math.max(2000 * timelineTickStep(pxPerMs * 1000), Math.ceil(span / 100));
  const playhead = { left: span ? (current - left) / span * 100 + '%' : '0%' };
  const ticks = [];
  const labelStepMs = Math.ceil(stepMs / 1000) * 1000;
  for (let ms = Math.ceil(left / labelStepMs) * labelStepMs; ms < right; ms += labelStepMs) {
    const x = (ms - left) * pxPerMs;
    if (width - x >= 54) ticks.push(<span className="timeline-tick" key={ms} style={{ left: x }}>
      {t('timeline.seconds', { seconds: ms / 1000 })}
    </span>);
  }
  return <div data-shots={named || undefined} className="review-scrubber flex min-w-0 flex-col bg-card text-xs text-card-foreground tabular-nums">
    <div className="review-controls flex items-center justify-between border-b px-2">
      <TimelineTransport seek={seek} time={current} playing={playing} canPlay={canPlay} rangeBusy={rangeBusy}
        toggle={toggle} returnToStart={() => seek(startMs)} duration={duration}/>
      <div className="flex min-w-0 items-center gap-2">
        <Menu.Root modal={false}>
          <Menu.Trigger aria-label={t('timeline.playbackSpeed') + ' ' + rate + '×'}
            className="inline-flex h-6 min-w-15 items-center justify-center gap-1 rounded-lg bg-muted px-2 font-medium hover:bg-accent aria-expanded:bg-accent">
            {rate + '×'}<ChevronUp aria-hidden="true" className="size-3 text-muted-foreground"/>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="top" sideOffset={7} className="z-50">
              <Menu.Popup aria-label={t('timeline.playbackSpeed')}
                className="max-h-[var(--available-height)] w-28 overflow-y-auto rounded-xl border bg-popover p-1 text-xs text-popover-foreground tabular-nums shadow-lg outline-none">
                <Menu.RadioGroup value={rate} onValueChange={changeRate}>
                  {[.25, .5, .75, 1, 1.25, 1.5, 2].map(speed =>
                    <Menu.RadioItem key={speed} value={speed} closeOnClick
                      className="flex h-8 cursor-pointer items-center justify-between rounded-lg px-2.5 font-medium outline-none data-highlighted:bg-muted data-checked:bg-blue-50 data-checked:text-blue-600 dark:data-checked:bg-blue-950 dark:data-checked:text-blue-300">
                      {speed + '×'}
                      <Menu.RadioItemIndicator><Check size={14} aria-hidden="true"/></Menu.RadioItemIndicator>
                    </Menu.RadioItem>)}
                </Menu.RadioGroup>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <span aria-hidden="true" className="mx-1 h-3 w-px bg-border"/>
        <ZoomOut size={14} aria-hidden="true" className="shrink-0 text-muted-foreground"/>
        <input type="range" className="review-zoom min-w-0 cursor-pointer disabled:cursor-default"
          aria-label={t('timeline.zoom')} aria-valuetext={zoom.toFixed(1) + '×'} disabled={maxZoom <= 1}
          min={0} max={1000} step={1} value={zoomValue}
          style={{ '--zoom-fill': zoomValue / 10 + '%' } as React.CSSProperties}
          onChange={event => zoomTo(duration / maxZoom ** (event.currentTarget.valueAsNumber / 1000))}/>
        <ZoomIn size={14} aria-hidden="true" className="shrink-0 text-muted-foreground"/>
        <ViewportTooltip label={t('timeline.fitContent')}>
          <Button type="button" size="icon-xs" variant="ghost" aria-label={t('timeline.fitContent')} disabled={span >= duration} onClick={fit}>
            <Maximize aria-hidden="true" className="size-3.5"/>
          </Button>
        </ViewportTooltip>
      </div>
    </div>
    <div ref={track} className="review-track relative flex min-w-0 items-center" onDoubleClick={fit}>
      <input type="range" className="w-full cursor-ew-resize" min={left} max={right} step={1} value={current}
        aria-label={t('timeline.playhead')} aria-valuetext={[formatTimelineTime(current), shots?.find(s => s.start <= current && (current < s.end || current === duration && current === s.end))?.name].filter(Boolean).join(' · ')} disabled={!duration}
        onPointerDown={event => { bypass.current = event.altKey; }}
        onPointerMove={event => { bypass.current = event.altKey; }}
        onChange={event => {
          const input = event.currentTarget;
          const raw = input.valueAsNumber;
          const threshold = input.clientWidth ? 6 * span / input.clientWidth : 0;
          seek(bypass.current ? raw : reviewSnap(raw, [...cuts, ...positions.keys()], threshold));
        }}/>
      {span > 0 && <div className="pointer-events-none absolute inset-x-1.5 top-1 z-10 h-3">
        {interval && interval.startMs < right && interval.endMs > left && <span aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 rounded-sm border-x-2 border-blue-500 bg-blue-500/20"
          style={{ left: Math.max(0, (interval.startMs - left) / span * 100) + '%',
            right: Math.max(0, (right - interval.endMs) / span * 100) + '%' }}/>}
        {[...positions].map(([ms, group]) => <TimelineNoteCue key={ms} group={group}
          left={(ms - left) / span * 100 + '%'} disabled={rangeBusy} activeId={activeId} jump={jump}/>)}
      </div>}
      {named ? <div className="review-shot-strip" aria-hidden="true">
        {shots.map(({ start, end, name, transition }) => end > left && start < right && <div
          key={start} className="timeline-clip" data-transition={transition || undefined}
          data-current={start <= current && (current < end || current === end && end === duration) || undefined}
          style={{ left: Math.max(0, (start - left) / span * 100) + '%', right: Math.max(0, (right - end) / span * 100) + '%' }}>
          <span>{name}</span>
        </div>)}
      </div> : span > 0 && <div aria-hidden="true" className="review-cuts" style={{ '--progress': (current - left) / span * 100 + '%' } as React.CSSProperties}>
        {cuts.filter(ms => ms > left && ms < right).map(ms =>
          <i key={ms} style={{ left: (ms - left) / span * 100 + '%' }}/>)}
      </div>}
      {span > 0 && <div className="review-ruler" aria-hidden="true" style={{
        '--tick-width': stepMs * pxPerMs + 'px', '--tick-offset': -(left % stepMs) * pxPerMs + 'px'
      } as React.CSSProperties}>
        {ticks}
        <span className="timeline-time" style={playhead}>
          {formatTimelineTime(current)}
        </span>
        <i className="review-ruler-stem" style={playhead}/>
      </div>}
    </div>
  </div>;
}
