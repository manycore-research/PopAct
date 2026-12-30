import type { CameraPort } from '../preview/shot-preview';

// Match LuxReal's View3D rotation per full viewport width or height.
const degreesPerViewport = 180 * 2.5;
const pitchLimit = 89.9999;

export function bindViewportDrag(canvas: HTMLCanvasElement, move: (dx: number, dy: number) => void,
  signal: AbortSignal, acceptsPointer = (_event: PointerEvent) => true) {
  const listen = { signal };
  let drag: { id: number; x: number; y: number; moved: boolean } | undefined;

  canvas.addEventListener('pointerdown', event => {
    if (drag || event.defaultPrevented || !event.isPrimary || event.button !== 0 || !acceptsPointer(event)) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  }, listen);
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.moved = true;
    move(dx, dy);
  }, listen);
  function finish(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = undefined;
  }
  canvas.addEventListener('pointerup', finish, listen);
  canvas.addEventListener('pointercancel', finish, listen);
  canvas.addEventListener('lostpointercapture', finish, listen);
}

export function bindOrbitDrag(canvas: HTMLCanvasElement, port: Pick<CameraPort, 'read' | 'apply'>,
  signal: AbortSignal, acceptsPointer = (_event: PointerEvent) => true) {
  bindViewportDrag(canvas, (dx, dy) => {
    const view = port.read();
    const yaw = view.yaw - dx * degreesPerViewport / Math.max(1, canvas.clientWidth);
    const pitch = view.pitch + dy * degreesPerViewport / Math.max(1, canvas.clientHeight);
    port.apply({ ...view, yaw, pitch: Math.max(-pitchLimit, Math.min(pitchLimit, pitch)), up: undefined });
  }, signal, acceptsPointer);
}
