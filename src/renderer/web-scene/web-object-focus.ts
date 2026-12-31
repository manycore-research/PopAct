import type { Entity } from 'playcanvas';
import type { WebReply } from '../../shared/web-scene-protocol';
import type { CameraView, Vector3 } from '../../shared/project';
import { fitObjectFront } from '../../shared/editor-framing';
import { contentCorners } from '../viewport-controls/subject-bounds';
import { worldFront } from '../viewport/editor-visibility';

export function fitWebObjectFront(reply: WebReply, ids: string[], localFront: Vector3 | undefined,
  anchor: (id: string) => Entity | undefined, editor: CameraView, canvas: HTMLCanvasElement, pageAspect: number,
  direction: 'front' | 'current' = 'front') {
  const points: Vector3[] = [];
  if (reply.focusWorldBounds) {
    const [lo, hi] = reply.focusWorldBounds;
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) points.push([x, y, z]);
  }
  const fallback = new Set(reply.focusAnchorIds ?? (reply.focusWorldBounds ? [] : ids));
  for (const id of ids) {
    if (!fallback.has(id)) continue;
    const entity = anchor(id);
    if (entity) points.push(...contentCorners([entity]));
  }
  const front = direction === 'front' ? reply.focusFront ?? (localFront && worldFront(anchor(ids[0]), localFront)) : undefined;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  // The page fills the editing surface and crops its excess height on wide viewports.
  const visibleHeight = height / Math.max(height, width / pageAspect);
  const fov = Math.atan(Math.tan((editor.fov ?? 45) * Math.PI / 360) * visibleHeight) * 360 / Math.PI;
  const fitted = fitObjectFront({ ...editor, fov }, points, { width, height }, front);
  return fitted && { ...fitted, fov: editor.fov };
}
