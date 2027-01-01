import { formatTimelineTime, parseTimelineTimeMs } from '../../shared/timeline-time';
import './video-export-controls.css';
import { useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { StudioProject } from '../../shared/project';
import { useFrameCapture } from '../preview/frame-capture';
import { useWebDelivery } from '../web-scene/web-delivery';
import { ProjectExportMenu } from './project-export-menu';
import { minSelectionMs, studioVideoFps, videoFormats, videoResolutions, type VideoFormat, type ExportRange, type VideoResolution, type VideoExportStatus } from '../../shared/video-export';
import { Button, buttonVariants } from '../components/ui/button';
import { cn } from '../lib/utils';
import { Input } from '../components/ui/input';
import { Popover, PopoverContent, PopoverTitle } from '../components/ui/popover';
import { useLanguage } from '../i18n/language';

export function VideoExportControls({ capture: captureProps, format, project, selectedModelId, selecting, submitting, disabled, job, begin, confirm, cancel, children }: {
  format: VideoFormat; project: Pick<StudioProject, 'projectId' | 'revision'>;
  capture: Parameters<typeof useFrameCapture>[0];
  selectedModelId?: string;
  selecting: boolean; submitting: boolean; disabled: boolean; job: VideoExportStatus | null; begin(): void; confirm(): void;
  cancel(): void; children: ReactNode;
}) {
  const { t } = useLanguage();
  const [error, setError] = useState('');
  const web = useWebDelivery();
  const capture = useFrameCapture(captureProps);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const rendering = job?.state === 'rendering';
  const blocksSettings = rendering;
  const locked = disabled || blocksSettings;
  const failure = job?.state === 'failed' && <p className="text-xs break-words text-destructive" role="alert">
    {t('video.failure', { error: job.error ?? '' })}
  </p>;
  function openSettings() {
    setError('');
    begin();
  }

  return <>
    {rendering && error && <span role="alert">{error}</span>}
    <ProjectExportMenu capture={capture} trigger={menuTrigger} project={project} selectedModelId={selectedModelId}
      videoDisabled={disabled} beginVideo={openSettings} cancelVideo={rendering ? () => {
        setError('');
        void window.studio.cancelVideoExport(job.id).catch(err => setError(String(err)));
      } : undefined} />
    <Popover open={selecting && !blocksSettings} onOpenChange={(open, details) => {
      if (open) return;
      // The timeline is part of the range picker even though it lives outside the popover.
      if (locked || details.reason === 'focus-out' || (details.reason === 'outside-press'
        && details.event.target instanceof Element && details.event.target.closest('.camera-timeline'))) {
        details.cancel();
        return;
      }
      cancel();
    }}>
      <PopoverContent anchor={menuTrigger} finalFocus={menuTrigger} side="bottom" align="end" sideOffset={4}
        className="video-export-panel gap-5 overflow-y-auto rounded-3xl border border-border p-5">
        <header className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <PopoverTitle className="text-lg font-semibold">{t('video.export')}</PopoverTitle>
          </div>
          <Button size="icon-xs" variant="ghost" disabled={locked} aria-label={t('common.close')} onClick={cancel}><X className="size-4" /></Button>
        </header>
        <fieldset className="min-w-0" disabled={locked}>{children}</fieldset>
        {failure}
        <footer className="flex justify-end gap-2.5 border-t border-border pt-5">
          <Button variant="secondary" disabled={locked} onClick={cancel}>{t('common.cancel')}</Button>
          <Button disabled={locked || submitting} onClick={() => web ? web.review(format, confirm) : confirm()} aria-busy={submitting}>
            {t('video.confirm')}
          </Button>
        </footer>
      </PopoverContent>
    </Popover>
    {!selecting && failure}
    {!selecting && job?.state === 'cancelled' && <span role="status" className="text-xs">{t('video.cancelled')}</span>}
  </>;
}

function TimeField({ label, ms, min, max, change }: {
  label: string; ms: number; min: number; max: number; change(ms: number): void;
}) {
  const [draft, setDraft] = useState<string>();
  const formatted = formatTimelineTime(ms);
  return <Input className="video-export-time h-10 min-w-0 flex-1 bg-secondary px-2.5 text-sm tabular-nums"
    aria-label={label} value={draft ?? formatted} onChange={e => setDraft(e.target.value)}
    onKeyDown={e => {
      if (e.key === 'Escape') {
        e.currentTarget.value = formatted;
        e.currentTarget.blur();
      } else if (e.key === 'Enter') e.currentTarget.blur();
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const value = draft === undefined ? ms : parseTimelineTimeMs(draft) ?? ms;
        setDraft(String(Math.max(min, Math.min(max, value + (e.key === 'ArrowUp' ? 1 : -1))) / 1000));
      }
    }}
    onBlur={e => {
      setDraft(undefined);
      if (draft === undefined || e.currentTarget.value === formatted) return;
      const next = parseTimelineTimeMs(e.currentTarget.value);
      if (next !== undefined && next >= min && next <= max && next !== ms) change(next);
    }}/>;
}

function FixedOptionRow({ label, value }: { label: string; value: string }) {
  return <div className="video-export-row">
    <span>{label}</span>
    <div className="grid grid-cols-2 gap-2.5">
      <span className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'pointer-events-none h-7.5 min-w-0 px-1')}>
        {value}
      </span>
    </div>
  </div>;
}

function OptionRow<T extends number | string>({ label, detail, options, selected, display, choose }: {
  label: string; detail?: string; options: readonly T[]; selected: T; display(value: T): string; choose(value: T): void;
}) {
  return <div className="video-export-row" role="group" aria-label={label}>
    <span className="flex flex-wrap items-baseline gap-x-2">
      {label}{detail && <small className="text-xs tabular-nums text-muted-foreground">{detail}</small>}
    </span>
    <div className="video-export-options">
      {options.map(value => <Button key={value} size="sm" variant={selected === value ? 'secondary' : 'outline'}
        className="h-7.5 min-w-0 flex-1 px-1" aria-pressed={selected === value}
        onClick={() => choose(value)}>{display(value)}</Button>)}
    </div>
  </div>;
}

export function VideoExportSettings({ fps, setFps, range, bounds, format, resolution, error,
  change, setFormat, setResolution }: {
  fps: 24 | 30; setFps?(fps: 24 | 30): void;
  range: ExportRange; bounds: ExportRange; resolution: VideoResolution;
  format: VideoFormat; setFormat(format: VideoFormat): void; error: string;
  change(range: ExportRange, handle: 'start' | 'end'): void; setResolution(tier: VideoResolution): void;
}) {
  const { t } = useLanguage();
  return <div className="grid gap-4">
    <p className="text-sm text-muted-foreground">{t('timeline.timingHint')}</p>
    <div className="grid gap-3.5">
      <div className="video-export-row" role="group" aria-label={t('timeline.timeRange')}>
        <span>{t('timeline.timeRange')}</span>
        <div className="video-export-range-fields">
          <TimeField label={t('video.startSeconds')} ms={range.startMs} min={bounds.startMs} max={range.endMs - minSelectionMs}
            change={startMs => change({ ...range, startMs }, 'start')} />
          <span aria-hidden="true">–</span>
          <TimeField label={t('video.endSeconds')} ms={range.endMs} min={range.startMs + minSelectionMs} max={bounds.endMs}
            change={endMs => change({ ...range, endMs }, 'end')} />
        </div>
      </div>
      <div className="video-export-row">
        <span className="flex flex-wrap items-baseline gap-x-2">{t('timeline.duration')}</span>
        <TimeField label={t('timeline.durationSeconds')} ms={range.endMs - range.startMs} min={minSelectionMs} max={bounds.endMs - range.startMs}
          change={duration => change({ ...range, endMs: range.startMs + duration }, 'end')} />
      </div>
    </div>
    <div className="mt-1 grid gap-3.5 border-t border-border pt-5">
      <OptionRow label={t('assets.format')} options={videoFormats} selected={format} display={value => '.' + value} choose={setFormat} />
      <OptionRow label={t('video.resolution')} options={videoResolutions} selected={resolution}
        display={value => value + 'P'} choose={setResolution} />
      {setFps ? <OptionRow label={t('metrics.frameRate')} options={[24, 30] as const} selected={fps}
        display={fps => t('video.frameRateValue', { fps })} choose={setFps} />
        : <FixedOptionRow label={t('metrics.frameRate')} value={t('video.frameRateValue', { fps: studioVideoFps })} />}
    </div>
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
  </div>;
}
