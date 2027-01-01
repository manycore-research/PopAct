import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { handleTimelineDelete } from './timeline-item-button';
import { TimelineSnapHint, useTimelineEdit } from './timeline-position';

export function useTimelineKeyDrag({ timeMs, startMs, endMs, scale, locked, snapTime, projectTime, preview, select, move, remove }: {
  timeMs: number; startMs: number; endMs: number; scale: number; locked: boolean;
  projectTime?(ms: number): number; snapTime(ms: number): number; preview?(ms: number | null): void; select(): void; move(ms: number): void; remove(): void;
}) {
  const hint = useContext(TimelineSnapHint);
  const origin = useRef<{ pointerId: number; x: number; dragged: boolean; cleanup(): void } | null>(null);
  const [limit, setLimit] = useState<{ x: number; y: number; min: boolean }>();
  const [draft, setDraft] = useState<number | null>(null);
  useTimelineEdit(draft !== null);
  function show(ms: number | null) {
    if (ms === null) setLimit(undefined);
    setDraft(ms);
    preview?.(ms);
  }
  function destination(event: PointerEvent<HTMLButtonElement>, dx: number) {
    if (event.altKey) hint?.();
    const ms = timeMs + dx * 1000 / scale;
    const snapped = event.altKey ? Math.round(ms) : snapTime(ms);
    const bounded = Math.max(startMs, Math.min(endMs, snapped));
    setLimit(bounded === snapped ? undefined : { x: event.clientX, y: event.clientY, min: snapped < bounded });
    const writable = projectTime ? projectTime(bounded) : bounded;
    if (writable !== snapped) hint?.();
    return writable;
  }
  function cancel() {
    const drag = origin.current;
    if (!drag) return false;
    origin.current = null;
    drag.cleanup();
    hint?.();
    show(null);
    return true;
  }
  useLayoutEffect(() => () => { cancel(); }, [locked, timeMs, startMs, endMs, scale]);
  return { draft, limit, cancel, handlers: {
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key === 'Escape' && cancel()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      handleTimelineDelete(event, locked, () => {
        cancel();
        remove();
      });
    },
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (locked || event.button !== 0 || origin.current) return;
      const target = event.currentTarget;
      const id = event.pointerId;
      const view = target.ownerDocument?.defaultView;
      target.focus({ preventScroll: true });
      target.setPointerCapture(id);
      view?.addEventListener('blur', cancel);
      origin.current = { pointerId: id, x: event.clientX, dragged: false, cleanup() {
        view?.removeEventListener('blur', cancel);
        if (target.hasPointerCapture?.(id)) target.releasePointerCapture(id);
      } };
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      if (locked || origin.current?.pointerId !== event.pointerId) return;
      const dx = event.clientX - origin.current.x;
      if (Math.abs(dx) > 2) {
        origin.current.dragged = true;
        show(destination(event, dx));
      } else if (origin.current.dragged) {
        hint?.();
        show(null);
      }
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      if (origin.current?.pointerId !== event.pointerId) return;
      const dx = event.clientX - origin.current.x;
      const click = !origin.current.dragged && Math.abs(dx) <= 2;
      const target = !locked && Math.abs(dx) > 2 ? destination(event, dx) : undefined;
      cancel();
      if (locked) return;
      if (click) select();
      else if (target !== undefined && target !== timeMs) move(target);
    },
    onPointerCancel(event: PointerEvent<HTMLButtonElement>) {
      if (origin.current?.pointerId === event.pointerId) cancel();
    },
    onLostPointerCapture(event: PointerEvent<HTMLButtonElement>) {
      if (origin.current?.pointerId === event.pointerId) cancel();
    }
  } };
}
