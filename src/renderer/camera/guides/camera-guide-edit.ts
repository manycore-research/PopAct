import { Entity, Gizmo, TransformGizmo, Vec3, type AppBase } from 'playcanvas';
import { dragReadout, isolateDraggedHandle, transformDelta, transformGizmos } from '../../viewport-controls/transform-gizmos';
import { aimed, eye, withEye } from '../../../shared/camera-geometry';
import type { CameraView, Vector3 } from '../../../shared/project';

export interface GuidePoint {
  id: string;
  point: Vector3;
  connect?: Vector3;
  snapToScene?: boolean;
  station?: number;
  selected?: boolean;
  active?: boolean;
  label?: string;
  hoverLabel?: string;
  dragLabel?(point: Vector3, hitObjectId?: string): string | undefined;
  insert?: boolean;
  clipId?: string;
  blockedDrag?(): void;
  selectOnDrag?: boolean;
  activateOnPress?: boolean;
  select(): void;
  doubleSelect?(): void;
  change?(point: Vector3, preview: boolean, hitObjectId?: string): void;
}
export function isTrajectoryDot(point: GuidePoint) {
  return !point.insert && !point.snapToScene && !(point.station && (point.active || point.selected));
}

export interface GuideTransform {
  id: string;
  mode: 'move' | 'rotate' | 'station';
  context: object;
  view: CameraView;
  change(view: CameraView, preview: boolean): void;
  cancel(): void;
}
const tuple = (v: Vec3): Vector3 => [v.x, v.y, v.z];

export function cameraGuideTransform(app: AppBase, editor: Entity) {
  const layer = Gizmo.createLayer(app);
  const { move, rotate } = transformGizmos(editor.camera!, layer);
  for (const control of [move, rotate]) {
    control.on(Gizmo.EVENT_RENDERUPDATE, () => { app.renderNextFrame = true; });
    control.mouseButtons.splice(0, 3, true, false, false);
  }
  isolateDraggedHandle([move, rotate]);
  const readout = dragReadout(app.graphicsDevice.canvas as HTMLCanvasElement);
  const pivot = new Entity('Camera transform', app);
  app.root.addChild(pivot);
  let current: GuideTransform | undefined, active: GuideTransform | undefined;
  function attach() {
    if (current?.mode !== 'rotate') move.attach([pivot]);
    if (current?.mode !== 'move') rotate.attach([pivot]);
  }
  function position(view: CameraView) {
    pivot.setPosition(...eye(view));
    pivot.lookAt(new Vec3(...view.target), new Vec3(...(view.up ?? [0, 1, 0])));
  }
  function readPose(initial: GuideTransform, translating: boolean) {
    const position = pivot.getPosition();
    if (translating) return withEye(initial.view, tuple(position));
    const target = pivot.forward.clone().mulScalar(initial.view.distance).add(position);
    return { ...aimed(initial.view, tuple(position), tuple(target)), up: tuple(pivot.up) };
  }
  function update(next?: GuideTransform) {
    const same = next && next.id === current?.id && next.mode === current.mode && next.context === current.context;
    if (!same) {
      active?.cancel();
      active = undefined;
      move.detach();
      rotate.detach();
    }
    current = next;
    if (!next || active) return;
    position(next.view);
    if (!same) attach();
  }
  for (const gizmo of [move, rotate]) {
    let delta = '';
    gizmo.on(TransformGizmo.EVENT_TRANSFORMREADOUT, (axis: string, _plane: boolean, value: Vec3 | number) => {
      delta = transformDelta(axis, value);
    });
    const startRotation = pivot.getRotation().clone();
    gizmo.on(TransformGizmo.EVENT_TRANSFORMSTART, (_point: Vec3, x: number, y: number) => {
      startRotation.copy(pivot.getRotation());
      active = current;
      if (active) readout.show(delta, x, y);
    });
    gizmo.on(TransformGizmo.EVENT_TRANSFORMMOVE, (_point: Vec3, x: number, y: number) => {
      if (active) {
        active.change(readPose(active, gizmo === move), true);
        readout.show(delta, x, y);
      }
      app.renderNextFrame = true;
    });
    gizmo.on(TransformGizmo.EVENT_TRANSFORMEND, () => {
      readout.hide();
      const initial = active;
      active = undefined;
      if (!initial || initial.id !== current?.id) return;
      const moved = new Vec3(...eye(initial.view)).distance(pivot.getPosition()) > 1e-6;
      const rotated = !startRotation.equalsApprox(pivot.getRotation(), 1e-7);
      if (gizmo === move ? moved : rotated) initial.change(readPose(initial, gizmo === move), false);
      else initial.cancel();
    });
  }
  function cancel() {
    if (!active) return;
    active.cancel();
    active = undefined;
    move.detach();
    rotate.detach();
    if (current) {
      position(current.view);
      attach();
    }
    app.renderNextFrame = true;
  }
  return {
    update,
    gizmos: [move, rotate],
    cancel,
    get moving() {
      return active ? pivot : undefined;
    },
    clean<T>(read: () => T) {
      const visible = [move.root.enabled, rotate.root.enabled];
      move.root.enabled = rotate.root.enabled = false;
      try {
        return read();
      } finally {
        move.root.enabled = visible[0];
        rotate.root.enabled = visible[1];
      }
    },
    destroy() {
      active = undefined;
      move.destroy();
      rotate.destroy();
      readout.destroy();
      pivot.destroy();
      app.scene.layers.remove(layer);
    }
  };
}
