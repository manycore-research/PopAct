import { lightValues, setLightKey } from '../../shared/light-animation';
import { Quat, Vec3, type Entity } from 'playcanvas';
import type { TargetLookup } from '../../shared/camera-targets';
import type { Vector3 } from '../../shared/project';
import { setSoftboxKey, softboxAuthoredPosition, softboxPosition, softboxTarget, softboxAimAngles, type Softbox } from '../../shared/softbox-motion';
import type { TransformOperation } from '../viewport-controls/transform-gizmos';

export function transformedLight(box: Softbox, panel: Entity, operation: TransformOperation,
  time: number, targets?: TargetLookup): Softbox {
  const position = panel.getPosition();
  if (operation === 'move') {
    const authored = softboxAuthoredPosition(box, time, [position.x, position.y, position.z], targets);
    return box.positionKeys?.length ? setSoftboxKey(box, time, authored) : { ...box, position: authored };
  }
  if (operation === 'scale') {
    const factor = panel.getLocalScale().x;
    if (box.type === 'point') return { ...box, radius: (box.radius ?? 0) * factor };
    const values = lightValues(box, time);
    if (box.type === 'disk') {
      const radius = values.radius * factor;
      return box.animation?.radius?.length ? setLightKey(box, 'radius', time, radius) : { ...box, diskRadius: radius };
    }
    const width = values.width * factor, height = values.height * factor;
    let next: Softbox = { ...box, size: [...box.size] };
    if (box.animation?.width?.length) next = setLightKey(next, 'width', time, width);
    else next.size[0] = width;
    if (box.animation?.height?.length) next = setLightKey(next, 'height', time, height);
    else next.size[1] = height;
    return next;
  }
  if (box.rotation || box.animation?.rotation?.length) {
    const authored = softboxPosition(box, time, targets);
    const target = softboxTarget(box, time, targets);
    const [pitch, yaw, roll] = softboxAimAngles(box, authored, target);
    const base = new Quat().setFromEulerAngles(pitch, yaw, 0).mul(new Quat().setFromEulerAngles(0, 0, roll));
    const q = base.invert().mul(panel.getRotation()).mul(new Quat().setFromEulerAngles(-90, 0, 0));
    const { x, y, z } = q.getEulerAngles();
    const rotation: Vector3 = [x, y, z];
    return box.animation?.rotation?.length ? setLightKey(box, 'rotation', time, rotation) : { ...box, rotation };
  }
  // The fixture emits along local -Y. Recover the aim point and roll used by studioSoftboxes.
  const direction = panel.up.clone().mulScalar(-1);
  const previousTarget = new Vec3(...box.target);
  const distance = position.distance(previousTarget) || new Vec3(...box.position).distance(previousTarget);
  const aim = position.clone().addScaled(direction, distance);
  const target: Vector3 = [aim.x, aim.y, aim.z];
  const vertical = aim.x === position.x && aim.z === position.z;
  const right = new Vec3().cross(direction, vertical ? Vec3.BACK : Vec3.UP).normalize();
  const up = new Vec3().cross(right, direction);
  const roll = Math.atan2(panel.right.dot(up), panel.right.dot(right)) * 180 / Math.PI;
  return { ...box, target, roll };
}
