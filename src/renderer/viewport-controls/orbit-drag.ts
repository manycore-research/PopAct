import { Quat, Vec3 } from 'playcanvas';
import type { CameraView, Vector3 } from '../../shared/project';
import type { CameraPort } from '../preview/shot-preview';

// Match LuxReal's View3D rotation per full viewport width or height.
const degreesPerViewport = 180 * 2.5;
const pitchLimit = 89.9999;

export function orbitView(view: CameraView, dx: number, dy: number, width: number, height: number, pivot?: Vector3): CameraView {
  const yaw = view.yaw - dx * degreesPerViewport / Math.max(1, width);
  const pitch = Math.max(-pitchLimit, Math.min(pitchLimit, view.pitch + dy * degreesPerViewport / Math.max(1, height)));
  if (!pivot) return { ...view, yaw, pitch, up: undefined };

  return orbitPose(view, pivot, yaw, pitch, 1);
}

// Orbit the eye and its target together so an off-centre subject stays at the same pixel.
export function orbitPose(view: CameraView, pivot: Vector3, yaw: number, pitch: number, scale: number): CameraView {
  const before = new Quat().setFromEulerAngles(-view.pitch, view.yaw, 0);
  const delta = new Quat().setFromEulerAngles(-pitch, yaw, 0).mul(before.invert());
  const center = new Vec3(...pivot);
  const offset = new Vec3(...view.target).sub(center);
  const target = delta.transformVector(offset).mulScalar(scale).add(center);
  const up = view.up && delta.transformVector(new Vec3(...view.up));
  return { ...view, yaw, pitch, distance: view.distance * scale,
    target: [target.x, target.y, target.z], up: up && [up.x, up.y, up.z] };
}

export function entryOrbit(view: CameraView, pivot: Vector3, progress: number, subtle = false): CameraView {
  if (progress <= 0 || progress >= 1) return view;
  // The pull leads the turn and the lift lingers on the way back.
  const ease = (t: number) => t * t * (3 - 2 * t);
  const arc = (peak: number) => ease(progress < peak ? progress / peak : (1 - progress) / (1 - peak));
  if (subtle) {
    const lift = Math.max(0, Math.min(1.5, pitchLimit - view.pitch));
    return orbitPose(view, pivot, view.yaw + 5 * arc(.5), view.pitch + lift * arc(.58), 1 + .04 * arc(.29));
  }
  const yaw = view.yaw + 12 * arc(.52);
  const pitch = view.pitch + Math.max(0, Math.min(7, 89 - view.pitch)) * arc(.62);
  return orbitPose(view, pivot, yaw, pitch, 1 + .18 * arc(.4));
}

export function bindViewportDrag(canvas: HTMLCanvasElement, move: (dx: number, dy: number, pivot?: Vector3) => void,
  signal: AbortSignal, acceptsPointer = (_event: PointerEvent) => true, orbitPivot?: (x: number, y: number) => Vector3) {
  const listen = { signal };
  let drag: { id: number; x: number; y: number; moved: boolean; pivot?: Vector3 } | undefined;

  canvas.addEventListener('pointerdown', event => {
    if (drag || event.defaultPrevented || !event.isPrimary || event.button !== 0 || !acceptsPointer(event)) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  }, listen);
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved && orbitPivot) {
      const rect = canvas.getBoundingClientRect();
      drag.pivot = orbitPivot(drag.x - rect.left, drag.y - rect.top);
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.moved = true;
    move(dx, dy, drag.pivot);
  }, listen);
  function finish(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = undefined;
  }
  canvas.addEventListener('pointerup', finish, listen);
  canvas.addEventListener('pointercancel', finish, listen);
  canvas.addEventListener('lostpointercapture', finish, listen);
}

export function bindOrbitDrag(canvas: HTMLCanvasElement, port: Pick<CameraPort, 'read' | 'apply'> & { orbitPivot?(x: number, y: number): Vector3 },
  signal: AbortSignal, acceptsPointer = (_event: PointerEvent) => true) {
  bindViewportDrag(canvas, (dx, dy, pivot) => {
    port.apply(orbitView(port.read(), dx, dy, canvas.clientWidth, canvas.clientHeight, pivot));
  }, signal, acceptsPointer, port.orbitPivot);
}
