import type { PointerEvent as ReactPointerEvent } from 'react';

interface ScrubOptions {
  value: number;
  precision: number;
  min?: number;
  max?: number;
  step: number;
  preview?(value?: number): void;
  change(value: number): void;
}

export function startAxisScrub(event: ReactPointerEvent<HTMLSpanElement>, options: ScrubOptions) {
  const { pointerId, clientX } = event;
  const handle: HTMLSpanElement = event.currentTarget;
  const input = handle.parentElement?.querySelector('input');
  if (!input || input.disabled || event.button !== 0 || !event.isPrimary) return;
  event.preventDefault();
  event.stopPropagation();
  const { value, step, precision, min, max, preview, change } = options;
  const active = handle.ownerDocument.activeElement;
  if (active instanceof HTMLInputElement) {
    const dirty = active.value !== active.defaultValue;
    active.blur();
    if (dirty) return;
  }
  const initial = input.value;
  const events = new AbortController();
  const listen = { signal: events.signal };
  let x = clientX;
  let raw = value;
  let next = value;
  let moved = false;
  handle.setPointerCapture(pointerId);
  handle.dataset.scrubbing = 'true';

  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId || (!moved && Math.abs(e.clientX - clientX) < 2)) return;
    moved = true;
    const delta = (e.clientX - x) * step * (e.shiftKey ? 0.1 : 1);
    x = e.clientX;
    const lower = min === Number.MIN_VALUE ? 10 ** -precision : min ?? -Infinity;
    raw = Math.max(lower, Math.min(max ?? Infinity, raw + delta));
    const rounded = Math.max(lower, Math.min(max ?? Infinity, Number(raw.toFixed(precision))));
    const result = rounded === Number(initial) ? value : rounded;
    if (result === next) return;
    next = result;
    input.value = next === value ? initial : String(next);
    preview?.(next);
  };
  const finish = (commit: boolean) => {
    if (events.signal.aborted) return;
    events.abort();
    delete handle.dataset.scrubbing;
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    if (!moved) return;
    input.value = initial;
    preview?.();
    if (commit && next !== value && !input.disabled) change(next);
  };
  const cancel = () => finish(false);
  handle.addEventListener('pointermove', move, listen);
  handle.addEventListener('pointerup', e => {
    if (e.pointerId !== pointerId) return;
    move(e);
    finish(true);
  }, listen);
  handle.addEventListener('lostpointercapture', cancel, listen);
  handle.addEventListener('pointercancel', cancel, listen);
  window.addEventListener('blur', cancel, listen);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
  }, { ...listen, capture: true });
  return cancel;
}
