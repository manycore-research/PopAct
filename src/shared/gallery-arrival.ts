export const galleryArrivalHoldMs = 280;
export const galleryArrivalFlyMs = 720;

export interface GalleryArrivalRect {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

export function galleryArrivalStart(viewport: { width: number; height: number }, aspect: number): GalleryArrivalRect {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const maxWidth = viewport.width * 0.86;
  const maxHeight = viewport.height * 0.78;
  let width = maxWidth;
  let height = width / safeAspect;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * safeAspect;
  }
  return {
    left: (viewport.width - width) / 2,
    top: (viewport.height - height) / 2,
    width,
    height,
    radius: 20,
  };
}

export function galleryArrivalEnd(target: Pick<GalleryArrivalRect, 'left' | 'top' | 'width' | 'height'>): GalleryArrivalRect {
  return { ...target, radius: Math.min(target.width, target.height) / 2 };
}

function arrivalEase(progress: number) {
  const t = Math.min(1, Math.max(0, progress));
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

/** Hold the full card, then ease it into the gallery button. The bow is perpendicular to the path and ends on the button. */
export function galleryArrivalPose(start: GalleryArrivalRect, end: GalleryArrivalRect, elapsedMs: number) {
  if (elapsedMs <= galleryArrivalHoldMs) return { rect: start, backdrop: 0.45 };
  const t = arrivalEase(Math.min(1, (elapsedMs - galleryArrivalHoldMs) / galleryArrivalFlyMs));
  const dx = end.left + end.width / 2 - (start.left + start.width / 2);
  const dy = end.top + end.height / 2 - (start.top + start.height / 2);
  const length = Math.hypot(dx, dy) || 1;
  const bow = t >= 1 ? 0 : Math.sin(Math.PI * t) * Math.min(36, length * 0.12);
  const width = start.width + (end.width - start.width) * t;
  const height = start.height + (end.height - start.height) * t;
  const centerX = start.left + start.width / 2 + dx * t + (-dy / length) * bow;
  const centerY = start.top + start.height / 2 + dy * t + (dx / length) * bow;
  const backdrop = t >= 1 ? 0 : 0.45 * (1 - Math.min(1, t / 0.35));
  return {
    rect: {
      left: centerX - width / 2,
      top: centerY - height / 2,
      width,
      height,
      radius: start.radius + (end.radius - start.radius) * t,
    },
    backdrop,
  };
}
