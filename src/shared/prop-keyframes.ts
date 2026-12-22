import { movementSegments } from './character-trajectory';
import { objectPose, type MovementSegment, type ObjectKey, type ObjectPose, type ObjectTrack } from './object-animation';

export type PropChannel = 'position' | 'rotation';
type KeyEdit = 'record' | 'write' | 'remove';
const end = (segment: MovementSegment) => segment.startMs + segment.durationMs;
const maxKeys = 2048;

export function propSegmentAt(segments: MovementSegment[], timeMs: number, preferred?: string) {
  const contains = (segment: MovementSegment) => segment.startMs <= timeMs && timeMs <= end(segment);
  return segments.find(segment => segment.id === preferred && contains(segment)) ?? segments.filter(contains).at(-1);
}

export function propChannelKeys(segment: MovementSegment, channel: PropChannel) {
  if (channel === 'position') return segment.keys;
  // Older pose keys stored both channels together, even when rotation was constant.
  return segment.rotationKeys ?? segment.keys.map(({ time, rotation }) => ({ time, rotation }));
}

function updateKeys<T extends { time: number }>(keys: T[], key: T, edit: KeyEdit) {
  const present = keys.some(item => item.time === key.time);
  if (edit === 'record' && present || edit === 'remove' && !present) return keys;
  if (edit === 'remove') return keys.filter(item => item.time !== key.time);
  if (!present && keys.length >= maxKeys) return keys;
  return [...keys.filter(item => item.time !== key.time), key].sort((a, b) => a.time - b.time);
}

function editableSegment(segments: MovementSegment[], timeMs: number, preferred?: string) {
  const current = propSegmentAt(segments, timeMs, preferred);
  if (current) return current;
  // Holding between separately authored clips remains useful. Extend a free path
  // only into the gap next to it, and keep preset paths at their authored bounds.
  const before = segments.filter(segment => end(segment) < timeMs).at(-1);
  const after = segments.find(segment => segment.startMs > timeMs);
  if (before && !before.preset && (!after || after.preset || timeMs - end(before) <= after.startMs - timeMs)) return before;
  return after && !after.preset ? after : undefined;
}

export function editPropKey(root: ObjectTrack, key: ObjectKey, options: {
  edit: KeyEdit;
  channel?: PropChannel;
  preferred?: string;
  newId?: string;
}): { track: ObjectTrack; segmentId?: string } {
  const { time, position, rotation, scale } = key;
  const { edit, channel, preferred, newId } = options;
  const segments = movementSegments(root);
  const pending = root.pendingPositionKeys ?? [];
  const standalone = pending.find(item => item.time === time);
  if (edit === 'remove' && standalone && !preferred && !channel) {
    return { track: { ...root, pendingPositionKeys: pending.filter(item => item !== standalone) } };
  }
  const existing = edit === 'remove' ? propSegmentAt(segments, time, preferred) : editableSegment(segments, time, preferred);
  let segment = existing;
  if (!segment) {
    if (!newId || segments.length >= 256 || edit === 'remove' && !standalone) return { track: root };
    segment = { id: newId, startMs: time, durationMs: 1, keys: [], pathMode: 'linear' };
  }
  let startMs = Math.min(segment.startMs, time);
  let endMs = Math.max(existing ? end(existing) : time, time);
  const fallback = segment.heldPose ?? (existing && objectPose({ keys: [], segments: [existing] }, segment.startMs)) ?? { position, rotation };
  const heldPose: ObjectPose = { position: fallback.position, rotation: fallback.rotation,
    ...(fallback.scale && { scale: fallback.scale }) };
  // Legacy pending keys within the newly covered span become real pose keys.
  const inGap = !existing || time < existing.startMs || time > end(existing);
  const previous = inGap ? segments.filter(item => end(item) < time).at(-1) : undefined;
  const nextSegment = inGap ? segments.find(item => item.startMs > time) : undefined;
  const gapStart = previous ? end(previous) : -Infinity;
  const gapEnd = nextSegment ? nextSegment.startMs : Infinity;
  const covered = inGap && edit !== 'remove'
    ? pending.filter(item => item.time > gapStart && item.time < gapEnd)
    : pending.filter(item => item.time >= startMs && item.time <= endMs);
  for (const item of covered) {
    startMs = Math.min(startMs, item.time);
    endMs = Math.max(endMs, item.time);
  }
  const positionKeys = [...segment.keys, ...covered];
  const rotationKeys = [...propChannelKeys(segment, 'rotation'),
    ...covered.map(item => ({ time: item.time, rotation: item.rotation }))];
  const keyScale = scale ?? positionKeys.find(item => item.time === time)?.scale;
  const keys = channel === 'rotation' ? positionKeys : updateKeys(positionKeys, {
    time, position, rotation: heldPose.rotation, ...(keyScale && { scale: keyScale })
  }, edit);
  const rotations = channel === 'position' || segment.facePath && edit !== 'remove'
    ? rotationKeys : updateKeys(rotationKeys, { time, rotation }, edit);
  if (keys.length > maxKeys || rotations.length > maxKeys) return { track: root };
  if (keys === positionKeys && rotations === rotationKeys && !covered.length) return { track: root, segmentId: existing?.id };
  const next = { ...root, keys: [], pendingPositionKeys: pending.filter(item => !covered.includes(item)) };
  if (!keys.length && !rotations.length) {
    return { track: { ...next, segments: segments.filter(item => item !== existing) } };
  }
  const updated: MovementSegment = {
    ...segment, startMs, durationMs: Math.max(1, endMs - startMs), heldPose,
    keys: keys.map(item => ({ ...item, rotation: heldPose.rotation })).sort((a, b) => a.time - b.time),
    rotationKeys: rotations.sort((a, b) => a.time - b.time)
  };
  return {
    track: { ...next, segments: [...segments.filter(item => item !== existing), updated].sort((a, b) => a.startMs - b.startMs) },
    segmentId: segment.id
  };
}
