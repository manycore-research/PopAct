export interface ObjectPreviewPose {
  yaw: number;
  pitch: number;
  zoom: number;
  // Offset in fractions of the tile, preserved as the object moves and the camera refits.
  x: number;
  y: number;
}

export const initialPreviewPose: ObjectPreviewPose = { yaw: 24, pitch: 14, zoom: 1, x: 0, y: 0 };

export function wheelPixels(event: WheelEvent, viewportHeight: number) {
  const { deltaMode, deltaY } = event;
  return deltaY * (deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
    : deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewportHeight : 1);
}

export function wheelZoom(current: number, pixels: number) {
  return Math.max(0.25, Math.min(8, current * Math.exp(-pixels * 0.002)));
}

export function zoomPreview(pose: ObjectPreviewPose, pixels: number): ObjectPreviewPose {
  const zoom = wheelZoom(pose.zoom, pixels);
  return zoom === pose.zoom ? pose : { ...pose, zoom };
}

export function dragPreview(pose: ObjectPreviewPose, pan: boolean, dx: number, dy: number): ObjectPreviewPose {
  const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
  if (pan) return { ...pose, x: clamp(pose.x + dx, 0.48), y: clamp(pose.y + dy, 0.48) };
  return { ...pose, yaw: (pose.yaw - dx * 240) % 360, pitch: clamp(pose.pitch + dy * 160, 89) };
}
