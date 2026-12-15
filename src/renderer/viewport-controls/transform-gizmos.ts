import { Color, Gizmo, Layer, Mesh, RotateGizmo, TransformGizmo, TranslateGizmo, type CameraComponent,
  type RenderComponent, type ScaleGizmo, Vec3 } from 'playcanvas';
import { rotationArrow, rotationDial } from './rotation-arrow';

export type TransformOperation = 'move' | 'rotate' | 'scale';
const axes = ['x', 'y', 'z'] as const;
// Project coordinates are Z-up. PlayCanvas +Y is project +Z, and -Z is project +Y.
function axisColors(alpha: number) {
  return {
    x: new Color(0xff / 255, 0x3b / 255, 0x0a / 255, alpha),
    y: new Color(0x1a / 255, 0x7a / 255, 0xfb / 255, alpha),
    z: new Color(0x16 / 255, 0xd9 / 255, 0xa8 / 255, alpha)
  };
}
const colors = axisColors(1);
const idleColors = axisColors(0.4);

function changedViewOctant(control: TransformGizmo, direction: Vec3, sides: Vec3) {
  const x = direction.dot(control.root.right) > 0 ? 1 : -1;
  const y = direction.dot(control.root.up) >= 0 ? 1 : -1;
  const z = direction.dot(control.root.forward) > 0 ? -1 : 1;
  if (sides.x === x && sides.y === y && sides.z === z) return false;
  sides.set(x, y, z);
  return true;
}

class TranslationArrows extends TranslateGizmo {
  private readonly sides = new Vec3();

  constructor(camera: CameraComponent, layer: Layer) {
    super(camera, layer);
    this.on(TransformGizmo.EVENT_TRANSFORMSTART, () => {
      const axis = this._selectedAxis;
      if (axis === 'x' || axis === 'y' || axis === 'z') this._shapes[axis].hover(true);
    });
  }

  override prerender() {
    // Luxreal draws just the selected arrow during translation. The native pass adds viewport-wide guides.
    if (!this.enabled || this._dragging || !changedViewOctant(this, this.facingDir, this.sides)) return;
    const { x, y, z } = this.sides;
    this._shapes.x.entity.setLocalEulerAngles(0, 0, -90 * x);
    this._shapes.y.entity.setLocalEulerAngles(0, 0, y > 0 ? 0 : 180);
    this._shapes.z.entity.setLocalEulerAngles(90 * z, 0, 0);
  }
}

function quadrantTurn(first: number, second: number) {
  if (first > 0) return second > 0 ? 0 : 90;
  return second > 0 ? -90 : 180;
}

class RotationArrows extends RotateGizmo {
  private readonly dial = rotationDial();
  private readonly sides = new Vec3();
  private lastAngle?: number;
  private continuousAngle = 0;

  constructor(camera: CameraComponent, layer: Layer) {
    // Native rotation also draws a filled angle sector. Only our arrows and dial belong in the editor layer.
    super(camera, new Layer({ name: 'Native rotation guides' }));
    this.xyzRingRadius = 0.7;
    this.xyzTubeRadius = 0.016;
    const mesh = Mesh.fromGeometry(camera.system.app.graphicsDevice, rotationArrow(this.xyzRingRadius));
    const hit = rotationArrow(this.xyzRingRadius, 0.027);
    for (const axis of axes) {
      const arc = this._shapes[axis];
      arc.entity.render!.layers = [layer.id];
      arc.show('sector');
      const ring = arc.meshInstances[1];
      ring.material = this.dial;
      ring.setParameter('axisColor', colors[axis].toArray().slice(0, 3));
      const instance = arc.meshInstances[0];
      const previous = instance.mesh;
      instance.mesh = mesh;
      if (previous && !previous.refCount) previous.destroy();
      arc.triData[0].fromGeometry(hit);
    }
    for (const key of ['f', 'xyz'] as const) {
      this.setShapeEnabled(key, false);
      this._shapes[key].entity.enabled = false;
    }
    this.dragMode = 'hide';
    this.on(TransformGizmo.EVENT_TRANSFORMREADOUT, (axis: string, _plane: boolean, degrees: number) => {
      // In the XZ mesh plane, increasing polar angles rotate about local -Y.
      this.dial.setParameter('turnAngle', degrees * Math.PI / 180 * (axis === 'y' ? -1 : 1));
    });
    this.on(TransformGizmo.EVENT_TRANSFORMEND, () => { this.lastAngle = undefined; });
  }

  protected override _calculateArcAngle(point: Vec3, x: number, y: number) {
    const angle = super._calculateArcAngle(point, x, y);
    if (this.rotationMode !== 'orbit') return angle;
    // atan2 wraps at 180 degrees. Keep a continuous readout when the handle changes quadrant.
    if (this.lastAngle === undefined) this.continuousAngle = angle;
    else {
      const step = (angle - this.lastAngle) * Math.PI / 180;
      this.continuousAngle += Math.atan2(Math.sin(step), Math.cos(step)) * 180 / Math.PI;
    }
    this.lastAngle = angle;
    return this.continuousAngle;
  }

  override destroy() {
    super.destroy();
    this.dial.destroy();
  }

  protected override _screenToPoint(x: number, y: number) {
    // An edge-on ring projects to a line. Use screen displacement when the ray cannot resolve an orbit.
    const normal = this._selectedAxis === 'x' ? this.root.right : this._selectedAxis === 'y' ? this.root.up : this.root.forward;
    this.rotationMode = Math.abs(normal.dot(this.facingDir)) < 0.08 ? 'absolute' : 'orbit';
    return super._screenToPoint(x, y);
  }

  override prerender() {
    if (!this.enabled || this._dragging || !changedViewOctant(this, this.facingDir, this.sides)) return;
    const { x, y, z } = this.sides;
    // Orient the mesh and its hit geometry together. Local rotations keep each arc in its axis plane.
    const arcs = this._shapes;
    arcs.x.entity.setLocalEulerAngles(0, 0, 90);
    arcs.x.entity.rotateLocal(0, quadrantTurn(y, z), 0);
    arcs.y.entity.setLocalEulerAngles(0, quadrantTurn(x, z), 0);
    arcs.z.entity.setLocalEulerAngles(-90, 0, 0);
    arcs.z.entity.rotateLocal(0, quadrantTurn(x, y), 0);
  }
}

export function transformGizmos(camera: CameraComponent, layer: Layer) {
  const move = new TranslationArrows(camera, layer);
  const rotate = new RotationArrows(camera, layer);
  move.axisGap = 0.49;
  move.axisLineLength = 0.25;
  move.axisLineThickness = 0.034;
  move.axisArrowLength = 0.14;
  move.axisArrowThickness = 0.12;
  move.dragMode = 'selected';
  for (const key of ['xyz', 'xy', 'yz', 'xz'] as const) {
    move.setShapeEnabled(key, false);
    move._shapes[key].entity.enabled = false;
    move._shapes[key].entity.render!.enabled = false;
  }
  for (const control of [move, rotate]) {
    control.size = 1.3;
    control.setTheme({ shapeBase: idleColors, shapeHover: colors, guideBase: colors });
    control.readout = false;
    control.on(TransformGizmo.EVENT_TRANSFORMEND, () => {
      // The captured handle may have moved away from the pointer. Clear the native hover set on release.
      control.fire(Gizmo.EVENT_POINTERMOVE);
      control.setTheme({});
    });
  }
  return { move, rotate };
}

export function configureScaleHandles(scale: ScaleGizmo, uniform: boolean, proportional: boolean) {
  for (const axis of ['x', 'y', 'z', 'xy', 'yz', 'xz'] as const) {
    const enabled = !uniform && (!proportional || axis.length === 1);
    if (scale.isShapeEnabled(axis) === enabled) continue;
    scale.setShapeEnabled(axis, enabled);
    for (const render of scale._shapes[axis].entity.findComponents('render') as RenderComponent[]) render.enabled = enabled;
  }
}

export function isolateDraggedHandle(controls: TransformGizmo[]) {
  for (const control of controls) {
    let hidden: TransformGizmo[] = [];
    control.on(TransformGizmo.EVENT_TRANSFORMSTART, () => {
      hidden = controls.filter(peer => peer !== control && peer.enabled);
      for (const peer of hidden) peer.enabled = false;
    });
    control.on(TransformGizmo.EVENT_TRANSFORMEND, () => {
      for (const peer of hidden) if (peer.nodes.length) peer.enabled = true;
      hidden = [];
    });
  }
}

export function transformDelta(axis: string, value: Vec3 | number) {
  const sign = axis === 'z' ? -1 : 1;
  if (typeof value === 'number') return (sign * value).toFixed(1) + '°';
  if (axis === 'x' || axis === 'y' || axis === 'z') return Math.round(sign * value[axis] * 1000) + ' mm';
  return Math.round(value.length() * 1000) + ' mm';
}

export function dragReadout(canvas: HTMLCanvasElement) {
  const output = document.createElement('output');
  output.className = 'object-drag-readout';
  output.hidden = true;
  canvas.after(output);
  return {
    show(text: string, x: number, y: number) {
      output.value = text;
      output.style.left = (canvas.offsetLeft + x + 12) + 'px';
      output.style.top = (canvas.offsetTop + y + 12) + 'px';
      output.hidden = false;
    },
    hide() { output.hidden = true; },
    destroy() { output.remove(); }
  };
}
