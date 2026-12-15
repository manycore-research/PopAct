type Point = { x: number; y: number };

const panels = new WeakMap<HTMLElement, { canvas: HTMLCanvasElement; dragged?: Point }>();

export function positionViewportPanel(panel: HTMLElement, canvas: HTMLCanvasElement, automatic?: Point) {
  let placement = panels.get(panel);
  if (!placement || placement.canvas !== canvas) {
    placement = { canvas };
    panels.set(panel, placement);
  }
  const parent = panel.offsetParent;
  const point = placement.dragged ?? automatic;
  if (!(parent instanceof HTMLElement) || !point) return;
  const x = Math.max(2, Math.min(canvas.clientWidth - panel.offsetWidth - 2, point.x));
  const y = Math.max(2, Math.min(canvas.clientHeight - panel.offsetHeight - 2, point.y));
  const viewport = canvas.getBoundingClientRect();
  const origin = parent.getBoundingClientRect();
  panel.style.left = `${viewport.left - origin.left + x}px`;
  panel.style.top = `${viewport.top - origin.top + y}px`;
  return { x, y };
}

export function startViewportPanelDrag(panel: HTMLElement, pointer: Point) {
  const placement = panels.get(panel);
  if (!placement) return;
  const { canvas } = placement;
  const bounds = panel.getBoundingClientRect();
  const offset = { x: pointer.x - bounds.left, y: pointer.y - bounds.top };
  return (client: Point) => {
    const viewport = canvas.getBoundingClientRect();
    placement.dragged = { x: client.x - viewport.left - offset.x, y: client.y - viewport.top - offset.y };
    positionViewportPanel(panel, canvas);
  };
}
