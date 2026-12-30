import { useContext, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { dragSpan, type TimelineSpan } from '../../shared/timeline-span';
import { useLanguage } from '../i18n/language';
import { TimelineClipGroup } from './timeline-clip-group';
import { handleTimelineDelete, TimelineItemButton } from './timeline-item-button';
import { useTimelineDrag, type TimelineDragPoint } from './timeline-pointer-drag';
import { useTimelineEdit } from './timeline-position';

type Props = Omit<ComponentProps<typeof TimelineItemButton>, 'onClick' | 'onPointerDown' | 'remove' | 'selectForMenu' | 'style'> & {
  clipKey: string; keySelected?: boolean; contentFraction?: number; showSelection: boolean; span: TimelineSpan; scale: number; selected: boolean;
  select(): void;
};

export function TimelineSpanButton({ clipKey, keySelected, contentFraction = 1, showSelection, span, scale, selected, locked, select, children, ...button }: Props) {
  const group = useContext(TimelineClipGroup);
  const { t } = useLanguage();
  const [hint, setHint] = useState<{ x: number; y: number; text: string }>();
  const shown = group?.shown.get(clipKey) ?? span;
  const pressed = showSelection && !keySelected && (group ? group.selection.has(clipKey) : selected);
  const choose = (additive: boolean) => { if (!group?.choose(clipKey, additive)) select(); };
  const erase = () => group?.gesture(clipKey)?.commit();
  const drag = useTimelineDrag(locked);
  useTimelineEdit(shown !== span);
  return <><TimelineItemButton {...button} locked={locked} disabled={locked} remove={erase}
    selectForMenu={() => { if (!pressed) choose(false); }} aria-pressed={pressed}
    style={{ left: shown.startMs * scale / 1000, width: shown.durationMs * contentFraction * scale / 1000 }}
    onClick={event => { if (!event.detail) choose(event.shiftKey || event.metaKey || event.ctrlKey); }}
    onKeyDown={event => handleTimelineDelete(event, locked, erase)}
    onPointerDown={event => {
      if (locked || event.button !== 0) return;
      event.currentTarget.focus({ preventScroll: true });
      const handle = (event.target as HTMLElement).dataset.edge;
      const edge = handle === 'left' || handle === 'right' ? handle : undefined;
      const gesture = group?.gesture(clipKey, edge);
      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      const update = (point: TimelineDragPoint, commit: boolean) => {
        if (!gesture) return;
        const delta = Math.round(point.dx * 1000 / scale / (edge === 'right' ? contentFraction : 1));
        const next = gesture.timing(delta, !point.alt);
        if (commit) {
          gesture.preview();
          setHint(undefined);
          if (next.startMs !== span.startMs || next.durationMs !== span.durationMs) gesture.commit(next);
          return;
        }
        gesture.preview(next);
        if (edge) {
          const bounded = dragSpan(span, delta, edge, gesture.bounds, gesture.bounds.minDuration);
          const raw = span.durationMs + delta * (edge === 'left' ? -1 : 1);
          setHint(bounded.durationMs === raw ? undefined : { x: point.x, y: point.y,
            text: t(bounded.durationMs > raw ? 'timeline.trimMin' : 'timeline.trimMax') });
        }
      };
      drag(event, { scroll: 'horizontal', cancelOnDelete: true, move: point => update(point, false),
        end: point => { if (point.moved) update(point, true); else choose(additive); },
        cancel: () => { setHint(undefined); gesture?.preview(); }
      });
    }}>
    <i data-edge="left"/><span>{children}</span><i data-edge="right"/>
  </TimelineItemButton>
    {hint && createPortal(<span role="status" className="timeline-trim-hint" style={{ left: hint.x, top: hint.y }}>{hint.text}</span>, document.body)}
  </>;
}
