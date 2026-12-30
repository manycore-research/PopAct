import type { WebFrame, WebGuideDepth } from '../shared/web-scene-protocol';

// Injected into the page with the SDK. Pick IDs supply the visible silhouette;
// legacy adapters expose object dimensions but no per-fragment surface depth.
export function sampleGuideDepth(frame: WebFrame, pageWidth: number, pageHeight: number,
  bounds: (id: string) => number[] | undefined, pick: (x: number, y: number) => string | null | undefined): WebGuideDepth | undefined {
  const view = frame.view;
  if (!view || !pageWidth || !pageHeight) return;
  // A page pick can perform a full scene raycast. Bound the number of calls per editor frame.
  const scale = Math.min(1, 64 / Math.max(pageWidth, pageHeight), Math.sqrt(1024 / (pageWidth * pageHeight)));
  const width = Math.max(1, Math.floor(pageWidth * scale)), height = Math.max(1, Math.floor(pageHeight * scale));
  const rad = Math.PI / 180, yaw = view.yaw * rad, pitch = view.pitch * rad;
  const sx = Math.sin(yaw), cx = Math.cos(yaw), sy = Math.sin(pitch), cy = Math.cos(pitch);
  const forward = [-sx * cy, -sy, -cx * cy];
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
  ];
  const side = cross(forward, view.up ?? [0, 1, 0]);
  const length = Math.hypot(...side);
  const right = length > 1e-8 ? side.map(v => v / length) : [cx, 0, -sx];
  const up = cross(right, forward);
  const eye = view.target.map((v, i) => v - forward[i] * view.distance);
  const tan = Math.tan((view.fov ?? 45) * rad / 2);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let samples: WebGuideDepth['samples'] | undefined;
  const depths = new Map<string, (u: number, v: number) => number>();
  const regions: number[][] = [];
  for (const object of frame.objects) {
    if (object.canvas || !object.visible || object.content) continue;
    const rect = bounds(object.objectId);
    if (!rect || !rect.every(Number.isFinite)) continue;
    const x0 = Math.max(0, Math.floor(rect[0] * width)), x1 = Math.min(width, Math.ceil(rect[2] * width));
    const y0 = Math.max(0, Math.floor(rect[1] * height)), y1 = Math.min(height, Math.ceil(rect[3] * height));
    if (x0 >= x1 || y0 >= y1) continue;
    const [a, b, c] = object.rotation.map(v => v * rad);
    const cosX = Math.cos(a), cosY = Math.cos(b), cosZ = Math.cos(c);
    const sinX = Math.sin(a), sinY = Math.sin(b), sinZ = Math.sin(c);
    // Local box axes after the registered XYZ Euler rotation.
    const axes = [
      [cosY * cosZ, cosY * sinZ, -sinY],
      [sinX * sinY * cosZ - cosX * sinZ, sinX * sinY * sinZ + cosX * cosZ, sinX * cosY],
      [cosX * sinY * cosZ + sinX * sinZ, cosX * sinY * sinZ - sinX * cosZ, cosX * cosY]
    ];
    const delta = eye.map((value, i) => value - object.position[i]);
    const half = object.size.map((v, i) => Math.abs(v * object.scale[i]) / 2);
    const origin = axes.map(axis => dot(delta, axis));
    const axial = axes.map(axis => dot(forward, axis));
    const dx = axes.map(axis => dot(right, axis) * tan * pageWidth / pageHeight);
    const dy = axes.map(axis => dot(up, axis) * tan);
    const pivotDepth = -dot(delta, forward);
    regions.push([x0, y0, x1, y1]);
    depths.set(object.objectId, (u, v) => {
      let entry = 0, exit = Infinity;
      for (let i = 0; i < 3; i++) {
        const direction = axial[i] + dx[i] * (2 * u - 1) + dy[i] * (1 - 2 * v);
        if (Math.abs(direction) < 1e-9) {
          if (Math.abs(origin[i]) > half[i]) return pivotDepth;
          continue;
        }
        const p = (-half[i] - origin[i]) / direction, q = (half[i] - origin[i]) / direction;
        entry = Math.max(entry, Math.min(p, q));
        exit = Math.min(exit, Math.max(p, q));
      }
      // A registered pivot can lie below the visible mesh. A picked pixel
      // outside the declared box still has the object's approximate depth.
      return entry > 0 && entry <= exit ? entry : pivotDepth;
    });
  }
  if (!regions.length) return;
  // Union projected row spans before picking, even if many objects cover the same pixels.
  const stride = width + 1, spans = new Int16Array(stride * height);
  let top = height, bottom = 0, left = width, rightEdge = 0;
  for (const [x0, y0, x1, y1] of regions) {
    left = Math.min(left, x0); rightEdge = Math.max(rightEdge, x1);
    top = Math.min(top, y0); bottom = Math.max(bottom, y1);
    for (let y = y0; y < y1; y++) {
      spans[y * stride + x0]++;
      spans[y * stride + x1]--;
    }
  }
  for (let y = top; y < bottom; y++) {
    const v = (y + 0.5) / height;
    let covering = 0;
    for (let x = left; x < rightEdge; x++) {
      covering += spans[y * stride + x];
      if (!covering) continue;
      const u = (x + 0.5) / width;
      const id = pick(u, v);
      const depth = id && depths.get(id)?.(u, v);
      if (typeof depth !== 'number' || depth <= 0) continue;
      samples ??= new Float32Array(width * height);
      samples[y * width + x] = 1 / depth;
    }
  }
  return samples && { width, height, samples };
}
