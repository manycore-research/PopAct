import { useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { stretchLimits } from '../../shared/clip-edit';
import type { PendingKey, ShotRange } from '../../shared/cinematography';
import { useLanguage } from '../i18n/language';
import { TimelineItemButton } from './timeline-item-button';
import { TimelineSnapHint, useTimelineEdit } from './timeline-position';
import { useTimelineDrag, type TimelineDragPoint } from './timeline-pointer-drag';

type Timing = { start: number; end: number };
type Edge = 'left' | 'right';

export function trimTiming(range: ShotRange, ranges: ShotRange[], edge: Edge, raw: number, snapped: number, pending?: PendingKey[]) {
  const left = edge === 'left';
  const space = stretchLimits(ranges, range, edge, pending).space;
  const min = left ? Math.max(range.start - space, range.end - 600000) : range.start + 1;
  const max = left ? range.end - 1 : Math.min(range.end + space, range.start + 600000);
  const value = Math.max(min, Math.min(max, snapped));
  const limit = raw < min ? (left ? 'max' : 'min') : raw > max ? (left ? 'min' : 'max') : undefined;
  return { timing: left ? { start: value, end: range.end } : { start: range.start, end: value }, limit } as const;
}

export function Clip({ range, ranges, pending, scale, selected, locked, label, shown, preview, select, remove, move, change, cancel,
  snapTime, locate, editName }: {
  locate(): void;
  range: ShotRange; ranges: ShotRange[]; pending?: PendingKey[]; scale: number; selected: boolean; locked: boolean; label: string; shown: Timing; preview(timing?: Timing, shifted?: Set<string>, delta?: number): void;
  select(additive?: boolean): void; remove(): void; change(timing: Timing): void;
  snapTime(ms: number, ignore?: string): number; move(delta: number, commit: boolean, snap: boolean): void; cancel(): void;
  editName?(): void;
}) {
  const { t } = useLanguage();
  const startDrag = useTimelineDrag(locked);
  const snapHint = useContext(TimelineSnapHint);
  const [hint, setHint] = useState<{ x: number; y: number; text: string }>();
  const { start, end } = shown;
  useTimelineEdit(start !== range.start || end !== range.end);
  const handles = !range.shot.sourceLocked && !range.shot.transition && !range.shot.gapFill?.followEndpoints;
  function clear() {
    preview();
    snapHint?.();
    setHint(undefined);
  }
  return <><TimelineItemButton locate={locate} locked={locked} selectForMenu={() => { if (!selected) select(); }} remove={remove} deleteLabel={t('timeline.deleteShot')}
    type="button" className="timeline-clip" data-shot={range.shot.id} data-ref-kind="shot" data-ref-id={range.shot.id}
    data-ref-owner={range.shot.cameraId} data-transition={!!range.shot.transition} tooltip={label} aria-label={label} aria-pressed={selected}
    disabled={locked} style={{ left: start * scale / 1000, width: (end - start) * scale / 1000 }}
    onClick={e => { if (e.detail === 0) select(e.shiftKey || e.ctrlKey || e.metaKey); }}
    onDoubleClick={editName ? event => {
      if (!(event.target as HTMLElement).closest('[data-edge]')) editName();
    } : undefined}
    onPointerDown={e => {
      if (e.button !== 0) return;
      e.currentTarget.focus({ preventScroll: true });
      const edge = (e.target as HTMLElement).dataset.edge as Edge | undefined;
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      const shifted = edge && stretchLimits(ranges, range, edge, pending).shift;
      function update(point: TimelineDragPoint, commit: boolean) {
        const delta = Math.round(point.dx * 1000 / scale);
        if (!edge) return move(delta, commit, !point.alt);
        const raw = (edge === 'left' ? range.start : range.end) + delta;
        const snapped = point.alt || !delta ? raw : snapTime(raw, range.shot.id);
        const { timing, limit } = trimTiming(range, ranges, edge, raw, snapped, pending);
        if (point.alt || !delta || snapped !== (edge === 'left' ? timing.start : timing.end)) snapHint?.();
        if (commit) {
          if (timing.start !== range.start || timing.end !== range.end) change(timing);
          return;
        }
        preview(timing, shifted, edge === 'left' ? timing.start - range.start : timing.end - range.end);
        setHint(limit ? { x: point.x, y: point.y, text: t(limit === 'min' ? 'timeline.trimMin' : 'timeline.trimMax') } : undefined);
      }
      startDrag(e, {
        scroll: 'horizontal', cancelOnDelete: true,
        move: point => update(point, false),
        end: point => { if (point.moved) update(point, true); else select(additive); clear(); },
        cancel: () => { clear(); cancel(); }
      });
    }}>
    {handles && <i data-edge="left"/>}<span>{label}</span>{handles && <i data-edge="right"/>}
  </TimelineItemButton>
    {hint && createPortal(<span role="status" className="timeline-trim-hint" style={{ left: hint.x, top: hint.y }}>{hint.text}</span>, document.body)}
  </>;
}
