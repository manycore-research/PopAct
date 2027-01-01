import { Menu } from '@base-ui/react/menu';
import { Check } from 'lucide-react';
import type { ShotNote } from '../../shared/shot-notes';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { noteSummary, type numberedNotes } from '../preview/shot-note';
import { formatTimelineTime } from '../../shared/timeline-time';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function TimelineNoteCue({ group, left, activeId, jump, disabled }: {
  group: ReturnType<typeof numberedNotes>; left: string | number; activeId?: string; jump?(note: ShotNote): void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const time = formatTimelineTime(group[0].note.timeMs);
  const summaries = group.map(({ note }) => noteSummary(note, t));
  const label = time + ' · ' + (group.length === 1 ? '#' + group[0].number + ' ' + summaries[0] : t('note.list', { count: group.length }));
  const dot = <Button variant="ghost" size="icon-xs"
    className="review-cue cursor-pointer" style={{ left }} disabled={disabled}
    aria-label={label} aria-pressed={group.some(({ note }) => note.id === activeId)}
    onClick={group.length === 1 ? () => jump?.(group[0].note) : undefined}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current"/>
  </Button>;
  const hint = <span className="flex min-w-28 flex-col gap-1.5">
    <span className="flex items-center justify-between gap-4">
      {group.length === 1 ? <span className="note-number">{'#' + group[0].number}</span>
        : <span className="font-medium">{t('note.list', { count: group.length })}</span>}
      <span className="text-[11px] text-muted-foreground tabular-nums">{formatTimelineTime(group[0].note.timeMs)}</span>
    </span>
    {group.length === 1 && <span className="line-clamp-3 leading-5 whitespace-pre-wrap wrap-anywhere">{summaries[0]}</span>}
  </span>;
  if (group.length === 1) return <ViewportTooltip preview delayMs={120} label={hint}>{dot}</ViewportTooltip>;
  return <Menu.Root modal={false}>
    <ViewportTooltip preview delayMs={120} label={hint}>
      <Menu.Trigger disabled={disabled} render={dot}/>
    </ViewportTooltip>
    <Menu.Portal>
      <Menu.Positioner side="top" sideOffset={6} className="z-50">
        <Menu.Popup aria-label={label} onPointerMove={event => event.stopPropagation()}
          className="max-h-[min(280px,var(--available-height))] w-64 overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-lg outline-none">
          <div className="px-2 py-1.5 font-medium text-muted-foreground tabular-nums">{label}</div>
          {group.map(({ note, number }, i) => <Menu.Item key={note.id} onClick={() => jump?.(note)}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 outline-none data-highlighted:bg-muted">
            <span className="note-number">{'#' + number}</span>
            <span className="line-clamp-2 flex-1 wrap-anywhere" title={summaries[i]}>{summaries[i]}</span>
            {note.id === activeId && <Check className="size-4 text-blue-600"/>}
          </Menu.Item>)}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
}
