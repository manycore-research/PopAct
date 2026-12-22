export interface ToolbarAnchor { left: number; top: number; right: number; bottom: number; centerX?: number }

export function positionViewportToolbar(toolbar: HTMLDivElement | null, canvas: HTMLCanvasElement,
  anchor?: ToolbarAnchor, offset?: { x: number; y: number }) {
  if (!toolbar) return;
  const editor = toolbar.offsetParent;
  if (!anchor || !(editor instanceof HTMLElement)) { toolbar.style.visibility = 'hidden'; return; }
  const width = toolbar.offsetWidth, height = toolbar.offsetHeight;
  const maxX = canvas.clientWidth - width - 4, maxY = canvas.clientHeight - height - 4;
  if (maxX < 4 || maxY < 4) { toolbar.style.visibility = 'hidden'; return; }
  let x = (anchor.centerX ?? (anchor.left + anchor.right) / 2) - width / 2, y = anchor.bottom + 12;
  if (y > maxY) {
    if (anchor.right + 12 <= maxX || anchor.left - width - 12 >= 4) {
      x = anchor.right + 12 <= maxX ? anchor.right + 12 : anchor.left - width - 12;
      y = (anchor.top + anchor.bottom - height) / 2;
    } else y = anchor.top - height - 12;
  }
  const clampX = (n: number) => Math.max(4, Math.min(maxX, n));
  const clampY = (n: number) => Math.max(4, Math.min(maxY, n));
  x = clampX(x); y = clampY(y);
  const offsetX = clampX(x + (offset?.x ?? 0)) - x;
  const offsetY = clampY(y + (offset?.y ?? 0)) - y;
  if (offset) { offset.x = offsetX; offset.y = offsetY; }
  const viewport = canvas.getBoundingClientRect(), parent = editor.getBoundingClientRect();
  toolbar.style.left = Math.round(viewport.left - parent.left + x + offsetX) + 'px';
  toolbar.style.top = Math.round(viewport.top - parent.top + y + offsetY) + 'px';
  toolbar.style.visibility = 'visible';
}

export function positionCameraToolbar(bar: HTMLDivElement | null, canvas: HTMLCanvasElement, anchor?: ToolbarAnchor) {
  if (!bar || !anchor) return positionViewportToolbar(bar, canvas, anchor);
  const key = [anchor.left, anchor.right, anchor.top, anchor.bottom, canvas.clientWidth, canvas.clientHeight].map(Math.round).join(',');
  const size = canvas.clientWidth + ',' + canvas.clientHeight;
  if (bar.dataset.size === size && bar.style.visibility === 'visible' && (bar.matches(':hover, :focus-within') || (bar.dataset.manual && bar.dataset.anchor === key))) return;
  bar.dataset.size = size;
  bar.dataset.anchor = key;
  delete bar.dataset.manual;
  positionViewportToolbar(bar, canvas, anchor);
  const parent = bar.offsetParent;
  if (!(parent instanceof HTMLElement) || bar.style.visibility !== 'visible') return;
  const bounds = canvas.getBoundingClientRect(), rect = bar.getBoundingClientRect();
  const obstacles = [...parent.querySelectorAll('.camera-name-label, .model-name-label, [data-station-label], [data-extension] button, .segment-duration, .gaze-toolbar, .station-path-mode')]
    .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden').map(el => el.getBoundingClientRect());
  const overlaps = (left: number, top: number) => obstacles.some(o => left < o.right + 4 && left + rect.width > o.left - 4 &&
    top < o.bottom + 4 && top + rect.height > o.top - 4);
  if (!overlaps(rect.left, rect.top)) return;
  const origin = parent.getBoundingClientRect();
  for (const [x, y] of [[rect.left, bounds.top + anchor.top - rect.height - 12],
    [bounds.left + anchor.right + 12, rect.top], [bounds.left + anchor.left - rect.width - 12, rect.top],
    ...obstacles.flatMap(o => [[rect.left, o.bottom + 5], [rect.left, o.top - rect.height - 5]])]) {
    if (x < bounds.left + 4 || x + rect.width > bounds.right - 4 || y < bounds.top + 4 || y + rect.height > bounds.bottom - 4 || overlaps(x, y)) continue;
    bar.style.left = (x - origin.left) + 'px';
    bar.style.top = (y - origin.top) + 'px';
    break;
  }
}
