import type { CanvasObject } from '../../shared/web-canvas';

export type CanvasOperation = 'move' | 'rotate' | 'scale';
export type CanvasRect = { left: number; top: number; width: number; height: number };

type OrientedBox = { width: number; height: number; rotation: number };

export function canvasHandleBox(pose: CanvasObject, rect: CanvasRect): OrientedBox | undefined {
  const width = pose.size[0] * pose.scale[0], height = pose.size[1] * pose.scale[1];
  const angle = pose.rotation * Math.PI / 180;
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const scale = rect.width / (width * cos + height * sin);
  // Custom page bounds can describe different geometry. Keep the page's box in that case.
  if (Math.abs((height * cos + width * sin) * scale - rect.height) > 1) return;
  return { width: width * scale, height: height * scale, rotation: pose.rotation };
}

export function webTransformHandles(canvas: HTMLCanvasElement, names: Record<CanvasOperation, string>,
  press: (event: PointerEvent, operation: CanvasOperation) => void) {
  const box = document.createElement('div');
  box.className = 'web-transform-handles';
  box.hidden = true;
  const glyphs = { move: '✥', rotate: '↻', scale: '⤢' };
  let rotationGrip: HTMLSpanElement | undefined;
  for (const operation of ['move', 'rotate', 'scale'] as const) {
    const grip = document.createElement('span');
    grip.dataset.operation = operation;
    grip.title = names[operation];
    grip.textContent = glyphs[operation];
    grip.onpointerdown = event => press(event, operation);
    box.append(grip);
    if (operation === 'rotate') rotationGrip = grip;
  }
  canvas.after(box);
  return {
    update(rect?: CanvasRect, canRotate = true, oriented?: OrientedBox) {
      if (rotationGrip) rotationGrip.hidden = !canRotate;
      box.hidden = !rect;
      if (!rect) return;
      const { width, height, rotation } = oriented ?? { ...rect, rotation: 0 };
      Object.assign(box.style, {
        left: canvas.offsetLeft + rect.left + (rect.width - width) / 2 + 'px',
        top: canvas.offsetTop + rect.top + (rect.height - height) / 2 + 'px',
        width: width + 'px', height: height + 'px', transform: `rotate(${rotation}deg)`
      });
    },
    destroy() { box.remove(); }
  };
}
