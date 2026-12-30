import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

export interface TimelineDragPoint {
  x: number;
  y: number;
  dx: number;
  scrollX: number;
  scrollY: number;
  moved: boolean;
  alt: boolean;
}

interface DragOptions {
  scroll?: 'horizontal' | 'both';
  threshold?: number;
  cancelOnDelete?: boolean;
  move(point: TimelineDragPoint): void;
  end(point: TimelineDragPoint): void;
  cancel(): void;
}

export function edgeSpeed(value: number, min: number, max: number) {
  const edge = Math.min(24, (max - min) / 2);
  if (edge <= 0) return 0;
  if (value < min + edge) return -Math.min(1, (min + edge - value) / edge);
  return Math.min(1, Math.max(0, (value - max + edge) / edge));
}

export function startTimelineDrag(event: ReactPointerEvent<HTMLElement>, options: DragOptions) {
  const target: HTMLElement = event.currentTarget;
  const id = event.pointerId;
  const viewport = target.closest<HTMLElement>('.timeline-scroll')!;
  const bounds = viewport.getBoundingClientRect();
  const ruler = viewport.querySelector('.timeline-axis');
  const left = ruler ? ruler.getBoundingClientRect().left + viewport.scrollLeft : bounds.left;
  const top = viewport.querySelector('.timeline-head')?.getBoundingClientRect().bottom ?? bounds.top;
  const startX = event.clientX, startY = event.clientY;
  const initialLeft = viewport.scrollLeft, initialTop = viewport.scrollTop;
  const listeners = new AbortController();
  const listen = { signal: listeners.signal };
  let x = startX, y = startY, alt = event.altKey, moved = false;
  let frame = 0, previousTime = 0, remainderX = 0, remainderY = 0;

  function point(): TimelineDragPoint {
    const scrollX = viewport.scrollLeft - initialLeft;
    const scrollY = viewport.scrollTop - initialTop;
    const boundedX = options.scroll === 'both' ? Math.max(left, Math.min(bounds.right, x)) : x;
    const boundedY = options.scroll === 'both' ? Math.max(top, Math.min(bounds.bottom, y)) : y;
    return { x: boundedX, y: boundedY, dx: boundedX - startX + scrollX, scrollX, scrollY, moved, alt };
  }
  function scroll(now: number) {
    frame = 0;
    const speedX = edgeSpeed(x, left, bounds.right);
    const speedY = options.scroll === 'both' ? edgeSpeed(y, top, bounds.bottom) : 0;
    if (!speedX && !speedY) {
      previousTime = remainderX = remainderY = 0;
      return;
    }
    const elapsed = previousTime ? Math.min(32, now - previousTime) : 1000 / 60;
    previousTime = now;
    const oldX = viewport.scrollLeft, oldY = viewport.scrollTop;
    const dx = speedX * elapsed * .6 + remainderX, dy = speedY * elapsed * .6 + remainderY;
    viewport.scrollLeft += Math.trunc(dx);
    viewport.scrollTop += Math.trunc(dy);
    remainderX = dx - Math.trunc(dx);
    remainderY = dy - Math.trunc(dy);
    if (oldX !== viewport.scrollLeft || oldY !== viewport.scrollTop) options.move(point());
    if (!listeners.signal.aborted) frame = requestAnimationFrame(scroll);
  }
  function update(e: PointerEvent) {
    x = e.clientX;
    y = e.clientY;
    alt = e.altKey;
    moved ||= Math.hypot(x - startX, options.scroll === 'horizontal' ? 0 : y - startY) >= (options.threshold ?? 3);
  }
  function cleanup() {
    listeners.abort();
    cancelAnimationFrame(frame);
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
  }
  function cancel() {
    if (listeners.signal.aborted) return;
    cleanup();
    options.cancel();
  }
  target.setPointerCapture(id);
  target.addEventListener('pointermove', e => {
    if (e.pointerId !== id) return;
    update(e);
    if (!moved) return;
    options.move(point());
    if (options.scroll && !frame) frame = requestAnimationFrame(scroll);
  }, listen);
  target.addEventListener('pointerup', e => {
    if (e.pointerId !== id) return;
    update(e);
    const last = point();
    cleanup();
    options.end(last);
  }, listen);
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    target.addEventListener(type, e => { if (e.pointerId === id) cancel(); }, listen);
  }
  target.addEventListener('contextmenu', cancel, listen);
  window.addEventListener('blur', cancel, listen);
  window.addEventListener('keydown', e => {
    if (options.cancelOnDelete && (e.key === 'Delete' || e.key === 'Backspace') && !e.repeat && !e.isComposing && !e.altKey && !e.metaKey && !e.shiftKey && !e.ctrlKey) {
      cancel();
      return;
    }
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }, { ...listen, capture: true });
  return cancel;
}

export function useTimelineDrag(disabled = false) {
  const cancel = useRef<() => void>(undefined);
  useLayoutEffect(() => () => cancel.current?.(), [disabled]);
  return (event: ReactPointerEvent<HTMLElement>, options: DragOptions) => {
    if (disabled) return;
    cancel.current?.();
    cancel.current = startTimelineDrag(event, options);
  };
}
