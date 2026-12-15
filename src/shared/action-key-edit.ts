import type { ModelAction, ModelPart } from './modeling';
import { actionSourceTime, objectPose, type ActionClip, type ObjectPose } from './object-animation';

// Source keys use integer milliseconds. Convert snapped timeline times to a writable source key
// before displaying the preview, including when the clip holds its final pose.
export function actionKeyDragTime(clip: ActionClip, duration: number, markers: ReturnType<typeof actionKeyTimes>) {
  const start = actionSourceTime(clip, Infinity, clip.startMs);
  const end = actionSourceTime(clip, duration, clip.startMs + clip.durationMs);
  const first = Math.ceil(start - 1e-7), last = Math.floor(end + 1e-7);
  const rate = clip.playbackRate ?? 1;
  const occupied = new Set(markers.map(marker => marker.sourceMs));
  let lastFree = last;
  while (lastFree >= first && occupied.has(lastFree)) lastFree--;
  const holdsTail = actionSourceTime(clip, Infinity, clip.startMs + clip.durationMs) > duration;
  return (from: number, time: number) => {
    let sourceMs = Math.max(first, Math.min(last, Math.round(actionSourceTime(clip, duration, time))));
    if (holdsTail && sourceMs === last) sourceMs = Math.max(from, lastFree);
    return clip.startMs + Math.max(0, Math.min(clip.durationMs, (sourceMs - start) / rate));
  };
}

export function actionKeyTimes(clip: ActionClip, source: ModelAction) {
  const channels = clip.channels ?? source.channels;
  const start = actionSourceTime(clip, Infinity, clip.startMs);
  const rate = clip.playbackRate ?? 1;
  const times = new Set(channels.flatMap(channel => channel.keys.map(key => key.time)));
  return [...times].sort((a, b) => a - b).flatMap(sourceMs => {
    const local = (sourceMs - start) / rate;
    return local >= -1e-7 && local <= clip.durationMs + 1e-7
      ? [{ sourceMs, time: clip.startMs + Math.max(0, Math.min(clip.durationMs, local)) }] : [];
  });
}

// Store edited channels on this occurrence. Other occurrences keep following the shared action.
export function editActionKey(clip: ActionClip, source: ModelAction, from: number | undefined, to?: number,
  parts: readonly ModelPart[] = []): ActionClip {
  const channels = clip.channels ?? source.channels;
  const destination = to === undefined ? undefined : Math.round(actionSourceTime(clip, source.durationMs, to));
  if (from === destination || (to !== undefined && (to < clip.startMs || to > clip.startMs + clip.durationMs ||
    actionSourceTime(clip, Infinity, to) > source.durationMs + 0.5))) return clip;
  if (destination !== undefined && channels.some(channel => channel.keys.some(key => key.time === destination))) return clip;
  if (from === undefined && destination !== undefined) {
    if (channels.some(channel => channel.keys.length >= 2048)) return clip;
    const existing = new Map(channels.map(channel => [channel.part, channel]));
    const recorded = source.channels.map(binding => {
      const channel = existing.get(binding.part);
      const part = parts.find(p => p.key === binding.part);
      const pose: ObjectPose = (channel && objectPose(channel, destination)) ??
        { position: part?.offset ?? [0, 0, 0], rotation: part?.rotation ?? [0, 0, 0] };
      const keys = [...(channel?.keys ?? []), { position: pose.position, rotation: pose.rotation, time: destination }];
      return { ...binding, keys: keys.sort((a, b) => a.time - b.time) };
    });
    return { ...clip, channels: recorded };
  }
  if (!channels.some(channel => channel.keys.some(key => key.time === from))) return clip;
  const edited = channels.flatMap(channel => {
    const key = channel.keys.find(key => key.time === from);
    if (!key) return [channel];
    const keys = channel.keys.filter(key => key.time !== from);
    if (destination !== undefined) keys.push({ ...key, time: destination });
    return keys.length ? [{ ...channel, keys: keys.sort((a, b) => a.time - b.time) }] : [];
  });
  return { ...clip, channels: edited };
}
