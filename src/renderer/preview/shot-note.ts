import type { CameraView } from '../../shared/project';
import { noteReferences, noteDrawings, type ShotNote, guideOffsets, type ShotDrawing, type ShotGuide, type ShotMark } from '../../shared/shot-notes';
import { serializeDraft, type SceneReference } from '../agents/agent-references';
import type { Message } from '../i18n/locale';

export interface Point { x: number; y: number }
export type Mark = ShotMark;
export interface ShotFrame {
  projectId: string;
  revision: number;
  cameraId: string;
  cameraName: string;
  timeMs: number;
  aspect: number;
  shot?: { id: string; name?: string; start: number; end: number };
}

// Canvas pixels are drawn with object-fit: contain. Exclude the bars from both picking and annotations.
export function pictureRect(width: number, height: number, aspect: number) {
  const w = Math.min(width, height * aspect);
  const h = w / aspect;
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

export function picturePoint(rect: ReturnType<typeof pictureRect>, x: number, y: number, clamp = false) {
  if (rect.width <= 0 || rect.height <= 0) return;
  // Check the rendered edges before normalization can round an edge above 1.
  if (!clamp && (x < rect.left || x > rect.left + rect.width || y < rect.top || y > rect.top + rect.height)) return;
  const u = (x - rect.left) / rect.width;
  const v = (y - rect.top) / rect.height;
  return { x: Math.max(0, Math.min(1, u)), y: Math.max(0, Math.min(1, v)) };
}

export function makeMark(kind: 'box' | 'arrow' | 'line' | 'ellipse', from: Point, to: Point, width: number, height: number): Mark | undefined {
  const dx = Math.abs(to.x - from.x) * width;
  const dy = Math.abs(to.y - from.y) * height;
  if (Math.hypot(dx, dy) < 5) return;
  if (kind === 'arrow' || kind === 'line') return { kind, from, to };
  if (dx < 1 || dy < 1) return;
  return { kind, from: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y) },
    to: { x: Math.max(from.x, to.x), y: Math.max(from.y, to.y) } };
}

// Keep the stroke in drawing order, including closed loops and both endpoints.
export function brushMark(points: Point[], width: number, height: number): Mark | undefined {
  const from = points[0];
  if (!points.some(p => Math.hypot((p.x - from.x) * width, (p.y - from.y) * height) >= 5))
    return;
  const count = Math.min(128, points.length);
  const samples = Array.from({ length: count }, (_, i) => points[Math.round(i * (points.length - 1) / (count - 1))]);
  return { kind: 'brush', from, strokes: [samples] };
}

export function removeStroke(mark: Mark) {
  if (mark.kind !== 'brush' || mark.strokes.length === 1) return;
  return { ...mark, strokes: mark.strokes.slice(0, -1) };
}

export function sameView(a?: ShotGuide, b?: ShotGuide) {
  // Saved guides and the live preview construct the same view in different key orders.
  if (a?.kind === 'scene' && b?.kind === 'scene') {
    const left = a.view;
    const right = b.view;
    return left.fov === right.fov && left.near === right.near && left.far === right.far &&
      left.rectified === right.rectified && left.clippingEnabled === right.clippingEnabled &&
      JSON.stringify(left.up) === JSON.stringify(right.up) &&
      JSON.stringify(left.projectionOffset) === JSON.stringify(right.projectionOffset) &&
      left.distance === right.distance && left.yaw === right.yaw && left.pitch === right.pitch &&
      left.target.every((value, i) => value === right.target[i]);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

// The scene lens has vertical FOV. Resizing the viewport changes horizontal
// coverage, so replay X relative to the optical centre, not the left edge.
export function sceneMark(mark: Mark, original: number, current: number): Mark {
  if (original === current) return mark;
  const map = ({ x, y }: Point) => ({ x: .5 + (x - .5) * original / current, y });
  const from = map(mark.from);
  if (mark.kind === 'brush') return { ...mark, from, strokes: mark.strokes.map(stroke => stroke.map(map)) };
  if (mark.kind === 'path') return { ...mark, from, points: mark.points.map(map) };
  if (mark.kind === 'pin' || mark.kind === 'text') return { ...mark, from };
  return { ...mark, from, to: map(mark.to) };
}

export function appendDrawing(drawings: ShotDrawing[], mark: Mark, guide?: ShotGuide): ShotDrawing[] {
  const last = drawings.at(-1);
  if (mark.kind === 'brush' && last?.mark.kind === 'brush' && sameView(last.guide, guide)
      && (guide?.kind !== 'scene' || (last.guide?.kind === 'scene' && last.guide.aspect === guide.aspect))
      && last.mark.strokes.length + mark.strokes.length <= 64) {
    const strokes = [...last.mark.strokes, ...mark.strokes];
    return [...drawings.slice(0, -1), { mark: { ...last.mark, strokes }, guide }];
  }
  return [...drawings, { mark, guide }];
}

// Keep old review drawings readable in their original perspective.
export function guideView(guide: ShotGuide): CameraView {
  if (guide.kind === 'scene') return guide.view;
  const top = guide.kind === 'top';
  return { target: guide.center, distance: guide.height * 2, fov: Math.atan(.25) * 360 / Math.PI,
    pitch: top ? 90 : 0, yaw: top ? 0 : 90, up: top ? [0, 0, -1] : [0, 1, 0],
    near: guide.height * .01, far: guide.height * 6 };
}

type SceneView = Extract<ShotGuide, { kind: 'scene' }>['view'];

export function panScene(view: SceneView, dx: number, dy: number, aspect: number): SceneView {
  const yaw = view.yaw * Math.PI / 180, pitch = view.pitch * Math.PI / 180;
  const scale = 2 * view.distance * Math.tan((view.fov ?? 45) * Math.PI / 360);
  const right = -dx * aspect * scale, up = dy * scale;
  const [x, y, z] = view.target;
  return { ...view, target: [
    x + right * Math.cos(yaw) - up * Math.sin(pitch) * Math.sin(yaw),
    y + up * Math.cos(pitch),
    z - right * Math.sin(yaw) - up * Math.sin(pitch) * Math.cos(yaw)
  ] };
}

export function markLabel(mark?: Mark): Message {
  switch (mark?.kind) {
    case 'brush': return 'note.brush';
    case 'text': return 'note.text';
    case 'ellipse': return 'note.ellipse';
    case 'line': return 'note.line';
    case 'path': return 'note.path';
    case 'arrow': return 'note.arrow';
    case 'box': return 'note.box';
    default: return 'note.position';
  }
}

export function frameKey(frame: ShotFrame) {
  return JSON.stringify([frame.projectId, frame.revision, frame.cameraId, frame.shot?.id, frame.timeMs, frame.aspect]);
}

export function noteInterval(frame: ShotFrame, start: string, end: string) {
  if (!frame.shot || !start.trim() || !end.trim()) return;
  const a = Math.round(Number(start) * 1000);
  const b = Math.round(Number(end) * 1000);
  if (a >= frame.shot.start && a < b && b <= frame.shot.end) return { startMs: a, endMs: b };
}

export function noteText(t: (key: Message) => string, frame: ShotFrame, drawing: Mark | ShotDrawing[] | undefined,
  reference: SceneReference | SceneReference[] | undefined, interval: ReturnType<typeof noteInterval>, instruction: string, guide?: ShotGuide) {
  const camera: SceneReference = { kind: 'camera', name: frame.cameraName, id: frame.cameraId };
  const coords = (p: Point) => [Number(p.x.toFixed(5)), Number(p.y.toFixed(5))];
  const mark = Array.isArray(drawing) ? undefined : drawing;
  const metadata = {
    projectId: frame.projectId, revision: frame.revision, shotId: frame.shot?.id,
    frameTimeMs: frame.timeMs, ...interval, guide,
    ...(Array.isArray(drawing) && { annotations: drawing, origin: 'top-left', units: 'normalized image xy', aspect: frame.aspect }),
    worldOffsetsXYZ: guideOffsets({ guide, mark, aspect: frame.aspect }),
    ...(mark && { origin: 'top-left', units: 'normalized image xy', aspect: frame.aspect,
      mark: mark.kind, text: mark.kind === 'text' ? mark.text : undefined, from: coords(mark.from), points: mark.kind === 'path' ? mark.points.map(coords) : undefined,
      strokes: mark.kind === 'brush' ? mark.strokes.map(stroke => stroke.map(coords)) : undefined,
      to: 'to' in mark ? coords(mark.to) : undefined })
  };
  const refs = Array.isArray(reference) ? reference : reference ? [reference] : [];
  return [t('note.preserve'), serializeDraft([camera, ...refs.flatMap(ref => [' ', ref])]),
    JSON.stringify(metadata), instruction.trim()].join('\n');
}

// Older projects have only their original creation order. Never number by playhead time.
export function numberedNotes(items: readonly ShotNote[] = []) {
  return items.map((note, i) => ({ note, number: note.number ?? i + 1 }));
}

export function noteCueGroups(items?: readonly ShotNote[], left = 0, right = Infinity) {
  const groups = new Map<number, ReturnType<typeof numberedNotes>>();
  for (const entry of numberedNotes(items)) {
    const time = entry.note.timeMs;
    if (time < left || time > right) continue;
    const group = groups.get(time);
    if (group) group.push(entry);
    else groups.set(time, [entry]);
  }
  return groups;
}

export function noteSummary(item: ShotNote, t: (key: Message) => string) {
  const refs = noteReferences(item);
  const body = item.content?.map(part => typeof part === 'string' ? part :
    'reference' in part ? '@' + refs[part.reference].name : '').join('').trim();
  return body || item.comment.trim() || [
    ...(item.adjustments ?? []).map(a => a.kind === 'framing' ? t('note.framing') : a.name + ' · ' +
      t(a.kind === 'position' ? 'camera.position' : a.kind === 'rotation' ? 'viewport.rotate' : 'scene.scale')),
    ...noteReferences(item).map(ref => '@' + ref.name),
    ...noteDrawings(item).map(d => d.mark.kind === 'text' ? d.mark.text : t(markLabel(d.mark)))
  ].join(' · ') || t('note.frame');
}
