import type { CameraView } from '../../shared/project';
import type { CameraPort } from '../preview/shot-preview';

export function groundPanView(view: CameraView, dx: number, dy: number, viewportHeight: number, vertical: boolean): CameraView {
  if (vertical) {
    // Scale right-drag height by the distance to the camera target.
    const height = dy * view.distance * 0.001;
    const [x, y, z] = view.target;
    return { ...view, target: [x, y + height, z] };
  }
  const scale = 2 * view.distance * Math.tan((view.fov ?? 45) * Math.PI / 360) / Math.max(1, viewportHeight);
  const yaw = view.yaw * Math.PI / 180;
  const right = -dx * scale, forward = dy * scale;
  return { ...view, target: [
    view.target[0] + right * Math.cos(yaw) - forward * Math.sin(yaw),
    view.target[1],
    view.target[2] - right * Math.sin(yaw) - forward * Math.cos(yaw)
  ] };
}

export function bindGroundPan(canvas: HTMLCanvasElement, port: Pick<CameraPort, 'read' | 'apply'>, onPanEnd?: () => void) {
  const events = new AbortController();
  const listen = { signal: events.signal };
  let drag: { id: number; x: number; y: number; view: CameraView; vertical: boolean; moved: boolean } | undefined;
  canvas.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || event.defaultPrevented || (event.button !== 1 && event.button !== 2)) return;
    const vertical = event.button === 2;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, view: port.read(), vertical, moved: false };
    canvas.setPointerCapture(event.pointerId);
    if (event.button === 1) event.preventDefault();
  }, listen);
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    // Match the click threshold used by model selection and station placement.
    if (!drag.moved && (drag.vertical ? Math.abs(dy) : Math.hypot(dx, dy)) < 4) return;
    drag.moved = true;
    const { view } = drag;
    port.apply(groundPanView(view, dx, dy, canvas.clientHeight, drag.vertical));
  }, listen);
  function finish(event: PointerEvent) {
    if (event.pointerId !== drag?.id) return;
    drag = undefined;
    onPanEnd?.();
  }
  canvas.addEventListener('pointerup', finish, listen);
  canvas.addEventListener('pointercancel', finish, listen);
  canvas.addEventListener('lostpointercapture', finish, listen);
  canvas.addEventListener('contextmenu', event => event.preventDefault(), listen);
  return {
    isPanning: () => !!drag,
    unbind() {
      events.abort();
      if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
      drag = undefined;
    }
  };
}
