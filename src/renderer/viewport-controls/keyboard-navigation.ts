import { readPreference } from '../lib/preferences';
import { cameraBasis } from '../../shared/editor-framing';
import { tuple, Vec3 } from '../../shared/spatial-math';
import type { CameraPort } from '../preview/shot-preview';

export const cameraHeightLockKey = 'viewport.lockCameraHeight';
const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);

export function bindViewportNavigation(
  surface: HTMLElement, port: Pick<CameraPort, 'read' | 'apply'>,
  overViewport?: (x: number, y: number) => boolean,
  { activateOnFocus = false, horizontalStrafe = false, onTravelEnd }: {
    activateOnFocus?: boolean; horizontalStrafe?: boolean; onTravelEnd?(): void;
  } = {}
) {
  const events = new AbortController();
  const listen = { signal: events.signal };
  const capture = { ...listen, capture: true };
  const held = new Set<string>();
  let active = false;
  let shiftPressed = false;
  let heightLocked = false;
  let frame: number | undefined;
  let lastTime = 0;
  let moved = false;
  const axis = (positive: string, negative: string) => Number(held.has(positive)) - Number(held.has(negative));
  const ownsKeys = (event: KeyboardEvent) => event.target === surface && (active || activateOnFocus);

  function stop(commit = true) {
    held.clear();
    shiftPressed = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    const end = moved;
    moved = false;
    if (end && commit) onTravelEnd?.();
  }

  function move() {
    const now = performance.now();
    const seconds = Math.min(now - lastTime, 100) / 1000;
    lastTime = now;
    if (seconds <= 0) return;
    const view = port.read();
    const { forward, right } = cameraBasis(view);
    if (heightLocked || horizontalStrafe) {
      const yaw = view.yaw * Math.PI / 180;
      if (heightLocked) forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    }
    const travel = forward.mulScalar(axis('KeyW', 'KeyS')).addScaled(right, axis('KeyD', 'KeyA'));
    const lift = axis('KeyQ', 'KeyE');
    const direction = travel.clone();
    direction.y += lift;
    const diagonalScale = Math.max(1, direction.length());
    if (shiftPressed) direction.addScaled(travel, 2); // Triple WASD travel, including its pitch, without boosting lift.
    if (direction.length() < 1e-6) return;
    // Scale the travel speed with the orbit distance so close-ups allow finer adjustments.
    const step = Math.max(0.1, view.distance * 0.6) * seconds;
    const target = new Vec3(...view.target).addScaled(direction, step / diagonalScale);
    port.apply({ ...view, target: tuple(target) });
    moved = true;
  }

  function tick() {
    move();
    frame = requestAnimationFrame(tick);
  }

  function updateShift(event: KeyboardEvent) {
    if (shiftPressed === event.shiftKey) return;
    if (held.size) move();
    shiftPressed = event.shiftKey;
  }

  window.addEventListener('pointerdown', event => {
    active = event.target === surface && (!overViewport || overViewport(event.clientX, event.clientY));
    if (active) surface.focus({ preventScroll: true });
    else stop();
  }, capture);
  window.addEventListener('keydown', event => {
    if (!ownsKeys(event) || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
      stop();
      return;
    }
    updateShift(event);
    if (!movementKeys.has(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || held.has(event.code)) return;
    if (held.size) move();
    else {
      lastTime = performance.now();
      heightLocked = readPreference(cameraHeightLockKey) === 'true';
    }
    held.add(event.code);
    if (frame === undefined) frame = requestAnimationFrame(tick);
  }, capture);
  window.addEventListener('keyup', event => {
    if (ownsKeys(event)) updateShift(event);
    if (!held.has(event.code)) return;
    move();
    held.delete(event.code);
    if (!held.size) stop();
  }, capture);
  const finish = () => stop();
  surface.addEventListener('blur', finish, listen);
  window.addEventListener('blur', finish, listen);
  document.addEventListener('visibilitychange', finish, listen);
  return () => {
    events.abort();
    stop(false);
  };
}
