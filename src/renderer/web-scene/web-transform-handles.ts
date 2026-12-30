export type CanvasOperation = 'move' | 'rotate' | 'scale';
export type CanvasRect = { left: number; top: number; width: number; height: number };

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
    update(rect?: CanvasRect, canRotate = true) {
      if (rotationGrip) rotationGrip.hidden = !canRotate;
      box.hidden = !rect;
      if (rect) Object.assign(box.style, { left: canvas.offsetLeft + rect.left + 'px', top: canvas.offsetTop + rect.top + 'px',
        width: rect.width + 'px', height: rect.height + 'px' });
    },
    destroy() { box.remove(); }
  };
}
