import type { Vector3 } from '../../shared/project';
import type { WebFrame, WebReply } from '../../shared/web-scene-protocol';
import { initialPreviewPose, type ObjectPreviewPose } from '../preview/object-preview-pose';
import { objectPreviewView } from '../preview/object-preview-render';

function corners([min, max]: [Vector3, Vector3]) {
  const points: Vector3[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) {
    for (const z of [min[2], max[2]]) points.push([x, y, z]);
  }
  return points;
}

// Keep all bindings and action inputs available to author scripts, including hidden dependencies.
export function webObjectPreview(id: string, aspect: number) {
  let canFrame = false;
  let offsets: WebReply['previewBox'];
  let previous: { revision: number; timeMs: number } | undefined;

  function frame(source: WebFrame, pose: ObjectPreviewPose = initialPreviewPose): WebFrame | undefined {
    const target = source.objects.find(o => o.objectId === id);
    if (!target) return;
    const parents = new Map(source.objects.map(o => [o.objectId, o.parentId]));
    const ancestors = new Set<string>();
    for (let parent = target.parentId; parent; parent = parents.get(parent)) ancestors.add(parent);
    const subtree = new Set([id]);
    const objects = source.objects.map(object => {
      if (object.parentId && subtree.has(object.parentId)) subtree.add(object.objectId);
      const visible = object.objectId === id || ancestors.has(object.objectId) ||
        (subtree.has(object.objectId) && object.visible);
      return object.visible === visible ? object : { ...object, visible };
    });
    const base = { ...source, objects, previewObjectId: id, selectedId: undefined };
    if (target.canvas || source.cameraSpace === '2d') return base;
    if (source.camera !== 'studio' && !canFrame) {
      if (!target.transform || pose === initialPreviewPose) return base;
      const [x, y, z] = target.rotation;
      const rotation: Vector3 = [x + initialPreviewPose.pitch - pose.pitch, y + initialPreviewPose.yaw - pose.yaw, z];
      return { ...base, objects: objects.map(o => o.objectId === id ? { ...o, rotation } : o) };
    }
    const box = [-1, 1].map((sign, side) => target.position.map((v, axis) =>
      v + (offsets?.[side][axis] ?? sign * target.size[axis] * target.scale[axis] / 2)) as Vector3);
    const view = objectPreviewView(corners([box[0], box[1]]), aspect, pose);
    return { ...base, camera: 'studio', view, follow: undefined, lookAt: undefined };
  }

  function measure(rendered: WebFrame, reply: WebReply) {
    const target = rendered.objects.find(object => object.objectId === id);
    if (!target || target.canvas || rendered.cameraSpace === '2d') return false;
    const switchCamera = rendered.camera !== 'studio' && !!reply.previewCamera;
    if (switchCamera) canFrame = true;
    if (!reply.previewBox || (rendered.camera !== 'studio' && !canFrame)) return switchCamera;
    const relative = (point: Vector3) => point.map((v, axis) => v - target.position[axis]) as Vector3;
    offsets = [relative(reply.previewBox[0]), relative(reply.previewBox[1])];
    // Animated geometry can change its local bounds across a seek. Refit once using the
    // evaluated pose, without doubling the cost of every ordinary playback frame.
    const { revision, timeMs } = rendered;
    const last = previous;
    previous = { revision, timeMs };
    if (!last || last.revision !== revision) return true;
    if (last.timeMs === timeMs) return false;
    if (Math.abs(last.timeMs - timeMs) > 100) return true;
    return reply.bounds?.some(value => value < 0.02 || value > 0.98) ?? false;
  }

  return { frame, measure };
}
