import { z } from 'zod';
import { fixedArray } from './fixed-array';

const point = fixedArray(z.number(), 2);
const positivePair = fixedArray(z.number().positive(), 2);
const timeMs = z.int().nonnegative();

// Logical pixels in the authored viewport. Origin at top left, +Y down, clockwise degrees.
const canvasPose = z.strictObject({
  position: point, rotation: z.number(), scale: positivePair
});
export const canvasObject = canvasPose.extend({ size: positivePair, layer: z.int() });
export const canvasView = z.strictObject({ center: point, zoom: z.number().positive() });
function ordered(keys: { timeMs: number }[]) {
  return keys.every((key, index) => !index || key.timeMs > keys[index - 1].timeMs);
}
const poseKeys = z.array(canvasPose.extend({ timeMs })).max(2048).refine(ordered, 'Canvas key times must increase.');
const viewKeys = z.array(canvasView.extend({ timeMs })).max(2048).refine(ordered, 'Canvas key times must increase.');
export const canvasTimeline = z.strictObject({
  camera: viewKeys.optional(),
  objects: z.array(z.strictObject({ id: z.string().min(1).max(128), keys: poseKeys }))
    .max(512).refine(tracks => new Set(tracks.map(t => t.id)).size === tracks.length).optional()
});
export type CanvasTimeline = z.infer<typeof canvasTimeline>;
export type CanvasObject = z.infer<typeof canvasObject>;
export type CanvasView = z.infer<typeof canvasView>;
type Pair = [number, number];

function sample<T extends { timeMs: number }, P>(keys: T[] | undefined, time: number, interpolate: (a: T, b: T, u: number) => P) {
  if (!keys?.length) return;
  let low = 0, high = keys.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (keys[mid].timeMs <= time) low = mid + 1;
    else high = mid;
  }
  const a = keys[Math.max(0, low - 1)], b = keys[Math.min(low, keys.length - 1)];
  return interpolate(a, b, a === b ? 0 : (time - a.timeMs) / (b.timeMs - a.timeMs));
}
function mix(a: number, b: number, u: number) { return a + (b - a) * u; }
function pair(a: Pair, b: Pair, u: number): Pair { return [mix(a[0], b[0], u), mix(a[1], b[1], u)]; }

export function sampleCanvasView(scene: { width: number; height: number }, keys: CanvasTimeline['camera'], time: number): CanvasView {
  return sample(keys, time, (a, b, u) => ({ center: pair(a.center, b.center, u), zoom: mix(a.zoom, b.zoom, u) }))
    ?? { center: [scene.width / 2, scene.height / 2], zoom: 1 };
}

export function sampleCanvasObject(base: CanvasObject, keys: NonNullable<CanvasTimeline['objects']>[number]['keys'] | undefined, time: number) {
  return sample(keys, time, (a, b, u) => ({
    ...base, position: pair(a.position, b.position, u), rotation: mix(a.rotation, b.rotation, u), scale: pair(a.scale, b.scale, u)
  })) ?? base;
}

export function editCanvasKey<T extends { timeMs: number }>(keys: T[], at: number, key?: T) {
  const next = keys.filter(k => k.timeMs !== at);
  if (key) next.push(key);
  return next.sort((a, b) => a.timeMs - b.timeMs);
}

export function writeCanvasObjectKey(timeline: CanvasTimeline, id: string, timeMs: number, pose?: CanvasObject): CanvasTimeline {
  const tracks = timeline.objects ?? [];
  const key = pose && { timeMs, position: pose.position, rotation: pose.rotation, scale: pose.scale };
  const keys = editCanvasKey(tracks.find(track => track.id === id)?.keys ?? [], timeMs, key);
  const objects = tracks.filter(track => track.id !== id);
  if (keys.length) objects.push({ id, keys });
  return { ...timeline, objects };
}
