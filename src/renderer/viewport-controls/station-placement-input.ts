import type { Vector3 } from '../../shared/project';

export interface StationPlacement {
  points: Vector3[];
  previewPoints?: Vector3[];
  previewTimes?: number[];
  linear?: boolean;
  previewPoint?(point: Vector3): void;
  invalidPoint?(): void;
  place(point: Vector3): void;
  finish(selectLast?: boolean): void;
}

export function bindStationPlacementInput(canvas: HTMLCanvasElement, active: () => StationPlacement | undefined,
  resolve: (height: number, x: number, y: number) => Vector3 | undefined, invalidate: () => void, signal: AbortSignal,
  pressStation?: (event: PointerEvent) => boolean) {
  let cursor: { x: number; y: number } | undefined;
  let rightPress: { id: number; x: number; y: number } | undefined;
  let ownedPointer: number | undefined;
  const capture = { capture: true, signal };
  const modified = (e: PointerEvent) => e.altKey || e.ctrlKey || e.metaKey || e.shiftKey;
  function reset() {
    rightPress = cursor = undefined;
    canvas.style.cursor = '';
    invalidate();
  }
  function preview(placement: StationPlacement) {
    if (!cursor) return;
    const point = resolve(placement.points.at(-1)![1], cursor.x, cursor.y);
    canvas.style.cursor = point ? 'crosshair' : 'not-allowed';
    return point;
  }
  canvas.addEventListener('pointerdown', e => {
    const placement = active();
    if (!placement || !e.isPrimary || modified(e)) return;
    if (e.button === 2) rightPress = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (e.button !== 0 || e.buttons !== 1) return;
    if (pressStation?.(e)) return;
    ownedPointer = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopImmediatePropagation();
    canvas.focus({ preventScroll: true });
    cursor = { x: e.offsetX, y: e.offsetY };
    const point = preview(placement);
    if (point) placement.place(point);
    else placement.invalidPoint?.();
    invalidate();
  }, capture);
  canvas.addEventListener('pointermove', e => {
    if (!active()) return;
    if (rightPress && Math.hypot(e.clientX - rightPress.x, e.clientY - rightPress.y) >= 4) rightPress = undefined;
    cursor = e.buttons || modified(e) ? undefined : { x: e.offsetX, y: e.offsetY };
    if (!e.buttons) e.preventDefault();
    if (!cursor) canvas.style.cursor = '';
    invalidate();
  }, capture);
  canvas.addEventListener('pointerup', e => {
    if (ownedPointer === e.pointerId && e.button === 0) {
      ownedPointer = undefined;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const start = rightPress;
    rightPress = undefined;
    if (start?.id === e.pointerId && e.button === 2 && !modified(e) &&
        Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) active()?.finish();
  }, capture);
  canvas.addEventListener('contextmenu', e => { if (active()) e.preventDefault(); }, capture);
  canvas.addEventListener('pointerleave', () => { if (active()) reset(); }, capture);
  canvas.addEventListener('pointercancel', () => { ownedPointer = undefined; if (active()) reset(); }, capture);
  canvas.addEventListener('keydown', e => {
    const placement = active();
    if (!placement || e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    placement.finish();
  }, capture);
  const surface = canvas.ownerDocument.defaultView;
  surface?.addEventListener('pointerdown', e => {
    if (e.isPrimary && e.target !== canvas) active()?.finish();
  }, capture);
  surface?.addEventListener('blur', () => {
    ownedPointer = undefined;
    const placement = active();
    if (placement) { reset(); placement.finish(); }
  }, { signal });
  return { preview, reset };
}
