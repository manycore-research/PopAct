import { z } from 'zod';

const coordinate = z.number().min(0).max(1);
const point = z.strictObject({ x: coordinate, y: coordinate });
const segment = { from: point, to: point };
const mark = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pin'), from: point }),
  z.strictObject({ kind: z.literal('box'), ...segment }),
  z.strictObject({ kind: z.literal('line'), ...segment }),
  z.strictObject({ kind: z.literal('ellipse'), ...segment }),
  z.strictObject({ kind: z.literal('text'), from: point, fontSize: z.number().min(10).max(96).optional(), text: z.string().trim().min(1).max(256) }),
  z.strictObject({ kind: z.literal('arrow'), ...segment }),
  z.strictObject({ kind: z.literal('brush'), from: point, strokes: z.array(z.array(point).min(2).max(128)).min(1).max(64) }),
  z.strictObject({ kind: z.literal('path'), ...segment, points: z.array(point).min(2).max(128) })
]);
const id = z.string().min(1).max(1024);
const time = z.number().nonnegative();
const reference = z.strictObject({
  kind: z.enum(['object', 'part', 'node', 'camera', 'clip', 'shot', 'segment']),
  id, name: z.string(), ownerId: id.optional(), parts: z.array(z.string()).readonly().optional(),
  hasChildren: z.boolean().optional()
});

const vector = z.tuple([z.number(), z.number(), z.number()]);
const guide = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['top', 'side']), center: vector, height: z.number().positive() }),
  z.strictObject({
    kind: z.literal('scene'), aspect: z.number().positive().optional(),
    view: z.strictObject({
      up: vector.optional(), rectified: z.boolean().optional(), clippingEnabled: z.boolean().optional(),
      projectionOffset: z.tuple([z.number(), z.number()]).optional(),
      fov: z.number().positive().optional(), near: z.number().nonnegative().optional(), far: z.number().positive().optional(),
      target: vector, distance: z.number().positive(), yaw: z.number(), pitch: z.number()
    })
  })
]);

const drawing = z.strictObject({ mark, guide: guide.optional() });
export type ShotDrawing = z.infer<typeof drawing>;

// Inline indices are zero-based. A single mark or reference occupies index 0.
const contentPart = z.union([
  z.string().max(4000),
  z.strictObject({ drawing: z.number().int().nonnegative() }),
  z.strictObject({ reference: z.number().int().nonnegative() })
]);

// Preview gestures describe the requested result, never a committed scene edit.
const framing = z.strictObject({
  target: vector, yaw: z.number(), pitch: z.number(), distance: z.number().positive(),
  fov: z.number().positive().optional(), up: vector.optional()
});
const adjustment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('framing'), cameraId: id, timeMs: time, from: framing, to: framing }),
  z.strictObject({
    kind: z.enum(['position', 'rotation', 'scale']), objectId: id, name: z.string(),
    timeMs: time, from: vector, to: vector
  })
]);
export type ShotAdjustment = z.infer<typeof adjustment>;

const note = z.strictObject({
  // Temporary translation of the picture, in fractions of its width and height.
  canvasPan: z.strictObject({ x: z.number(), y: z.number() }).optional(),
  number: z.number().int().positive().optional(),
  completed: z.boolean().optional(),
  adjustments: z.array(adjustment).min(1).max(256).optional(),
  id, revision: z.number().int().nonnegative(), timeMs: time, cameraId: id, cameraName: z.string(),
  aspect: z.number().positive(), shot: z.strictObject({ id, name: z.string().optional(), start: time, end: time }).optional(),
  content: z.array(contentPart).optional(),
  annotations: z.array(drawing).min(2).optional(),
  references: z.array(reference).min(2).max(256).optional(),
  guide: guide.optional(), mark: mark.optional(), reference: reference.optional(), comment: z.string().trim().max(4000),
  startMs: time.optional(), endMs: time.optional()
}).refine(item => item.annotations ? !item.mark && !item.guide : !!item.adjustments || !!item.comment || !!item.mark || !!(item.content && item.reference))
  .refine(item => {
    if (!item.content) return true;
    const drawings = item.annotations?.length ?? Number(!!item.mark);
    const refs = item.references?.length ?? Number(!!item.reference);
    const seen = new Set<string>();
    let text = '';
    for (const part of item.content) {
      if (typeof part === 'string') { text += part; continue; }
      const key = 'drawing' in part ? 'd' + part.drawing : 'r' + part.reference;
      if (seen.has(key) || ('drawing' in part ? part.drawing >= drawings : part.reference >= refs)) return false;
      seen.add(key);
    }
    return seen.size === drawings + refs && text.length <= 4000 && text.trim() === item.comment;
  })
  // New notes use timeMs only. Accept complete legacy ranges when opening existing projects.
  .refine(({ shot, startMs, endMs }) => (startMs === undefined && endMs === undefined)
    || (!!shot && startMs !== undefined && endMs !== undefined
      && shot.start <= startMs && startMs < endMs && endMs <= shot.end));

export const shotNotesSchema = z.strictObject({
  version: z.number().int().nonnegative(), items: z.array(note).max(500),
  lastNumber: z.number().int().nonnegative().optional()
}).refine(({ items, lastNumber }) => {
  const numbers = items.map((item, i) => item.number ?? i + 1);
  return new Set(items.map(item => item.id)).size === items.length &&
    new Set(numbers).size === items.length && (lastNumber === undefined || numbers.every(n => n <= lastNumber));
});

export interface NoteImage { noteId: string; data: string }
export type ShotNotes = z.infer<typeof shotNotesSchema>;
export type ShotNote = z.infer<typeof note>;
export type ShotMark = z.infer<typeof mark>;
export type ShotGuide = z.infer<typeof guide>;

// Older projects stored notes in creation order. Assign their numbers before any deletion.
export function nextShotNotes(previous: ShotNotes | undefined, input: unknown, recover?: (item: ShotNote) => number | undefined): ShotNotes {
  const version = (previous?.version ?? 0) + 1;
  const items = z.array(note).max(500).parse(input);
  const existing = new Map(previous?.items.map((item, i) => [item.id, item.number ?? i + 1]));
  let lastNumber = Math.max(previous?.lastNumber ?? 0, ...existing.values());
  // Only the workspace assigns numbers. Even clearing every note preserves the counter.
  for (const item of items) item.number = existing.get(item.id) ?? recover?.(item) ?? ++lastNumber;
  return shotNotesSchema.parse({ version, items, lastNumber });
}

// Single drawings retain the original on-disk format. Each additional drawing needs its own view.
export function noteDrawings(note: ShotNote): ShotDrawing[] {
  return note.annotations ?? (note.mark ? [{ mark: note.mark, guide: note.guide }] : []);
}

export function drawingFields(drawings: ShotDrawing[], view?: ShotGuide): Pick<ShotNote, 'annotations' | 'mark' | 'guide'> {
  if (drawings.length > 1) return { annotations: drawings };
  return drawings[0] ?? { guide: view };
}

export function noteReferences(note: ShotNote) {
  return note.references ?? (note.reference ? [note.reference] : []);
}

// Only the fixed top/side views have a defined drawing plane.
export function guideOffsets({ guide, mark, aspect }: Pick<ShotNote, 'guide' | 'mark' | 'aspect'>) {
  if (!guide || guide.kind === 'scene' || !mark || (mark.kind !== 'arrow' && mark.kind !== 'path')) return;
  const points = mark.kind === 'path' ? mark.points : [mark.from, mark.to];
  return points.map(p => {
    const right = (p.x - mark.from.x) * guide.height * aspect;
    const down = (p.y - mark.from.y) * guide.height;
    return (guide.kind === 'top' ? [right, 0, down] : [0, -down, -right]).map(v => Number(v.toFixed(6)));
  });
}
