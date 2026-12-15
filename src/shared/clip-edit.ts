import { parameterKeys, changeParameterTime } from './camera-parameters';
import { refreshBakedKeyframes } from './camera-samples';
import type { Cinematography, PendingKey, Shot, ShotRange } from './cinematography';

export type TransitionKind = NonNullable<Shot['transition']>['kind'];
export function validSeam(ranges: ShotRange[], left: ShotRange, right: ShotRange | undefined, aspect = 16 / 9) {
  return (
    !!right &&
    left.end === right.start &&
    Math.abs((left.shot.aspect ?? aspect) - (right.shot.aspect ?? aspect)) <= 1e-6 &&
    !left.shot.sourceLocked &&
    !right.shot.sourceLocked &&
    left.shot.cameraId === right.shot.cameraId &&
    !left.shot.groupId &&
    !right.shot.groupId &&
    !left.shot.transition &&
    !right.shot.transition &&
    (left.shot.gapFill || right.shot.gapFill
      ? !!gapConnection(ranges, left, right)
      : ranges.length < 256 &&
        !ranges.some((r) => r.shot.cameraId === left.shot.cameraId && r.start >= right.start && r.shot.sourceLocked))
  );
}

export function insertTransition(
  ranges: ShotRange[],
  left: ShotRange,
  right: ShotRange,
  kind: TransitionKind,
  id: string,
  aspect = 16 / 9
) {
  if (!validSeam(ranges, left, right, aspect)) return;
  const connection = gapConnection(ranges, left, right);
  if (connection) {
    const { fill, from, to } = connection;
    return ranges.map((r) =>
      r === fill
        ? {
            ...r.shot,
            startMs: r.start,
            gapFill: undefined,
            source: undefined,
            bakedAspect: undefined,
            parameterKeys: undefined,
            framingKeys: undefined,
            keys: [],
            motion: 'hold' as const,
            rate: 1,
            transition: { kind, from, to }
          }
        : { ...r.shot, startMs: r.start }
    );
  }
  const durationMs = transitionTemplates[kind].recommendedDurationMs;
  const shots = ranges.map((r) => ({
    ...r.shot,
    startMs: r.start + (r.shot.cameraId === left.shot.cameraId && r.start >= right.start ? durationMs : 0)
  }));
  const transition = { kind, from: left.shot.id, to: right.shot.id };
  const clip: Shot = {
    id,
    cameraId: left.shot.cameraId,
    startMs: right.start,
    ...(left.shot.aspect !== undefined && { aspect: left.shot.aspect }),
    durationMs,
    motion: 'hold',
    keys: [],
    transition
  };
  return [...shots, clip];
}

export function linkedSelection(ranges: ShotRange[], ids: ReadonlySet<string>) {
  const linked = new Set(ids);
  const seams = ranges.filter((r) => r.shot.transition);
  let count: number;
  do {
    count = linked.size;
    for (const { shot } of seams) {
      const members = [shot.id, shot.transition!.from, shot.transition!.to];
      if (members.some((id) => linked.has(id))) members.forEach((id) => linked.add(id));
    }
  } while (count !== linked.size);
  return linked;
}

export function dragOffset(
  ranges: ShotRange[],
  selected: ReadonlySet<string>,
  requested: number,
  snapMs: number,
  cursor: number,
  grid: readonly number[] = []
) {
  let min = -Infinity,
    max = Infinity,
    closest = snapMs;
  let delta = requested;
  const fixed = ranges.filter((r) => !selected.has(r.shot.id));
  const edges = [0, cursor, ...grid, ...fixed.flatMap((r) => [r.start, r.end])];
  for (const r of ranges.filter((item) => selected.has(item.shot.id))) {
    min = Math.max(min, -r.start);
    for (const other of fixed) {
      if (other.shot.cameraId !== r.shot.cameraId) continue;
      if (other.end <= r.start) min = Math.max(min, other.end - r.start);
      if (other.start >= r.end) max = Math.min(max, other.start - r.end);
    }
    for (const edge of edges)
      for (const from of [r.start, r.end]) {
        const distance = Math.abs(edge - from - requested);
        if (distance < closest) {
          closest = distance;
          delta = edge - from;
        }
      }
  }
  return Math.round(Math.max(min, Math.min(max, delta))) || 0;
}

// Inspector edits ripple only when the next clip touches the original endpoint.
export function retime(ranges: ShotRange[], durations: Map<string, number>, rate?: number): Shot[] {
  const shifts = new Map<string, number>();
  for (const item of ranges) {
    const duration = durations.get(item.shot.id);
    if (
      duration === undefined ||
      duration === item.shot.durationMs ||
      item.shot.groupId ||
      item.shot.gapFill?.followEndpoints
    )
      continue;
    const following = ranges.filter((r) => r.shot.cameraId === item.shot.cameraId && r.start >= item.end);
    if (following[0]?.start !== item.end) continue;
    for (const other of following) {
      if (other.shot.groupId) break;
      if (!other.shot.gapFill?.followEndpoints)
        shifts.set(other.shot.id, (shifts.get(other.shot.id) ?? 0) + duration - item.shot.durationMs);
    }
  }
  return ranges.map(({ shot, start }) => {
    const durationMs = durations.get(shot.id) ?? shot.durationMs;
    return {
      ...shot,
      startMs: start + (shifts.get(shot.id) ?? 0),
      durationMs,
      ...(durations.has(shot.id) &&
        !shot.transition &&
        (rate !== undefined || shot.motion !== 'hold') && {
          rate: rate ?? ((shot.rate ?? 1) * shot.durationMs) / durationMs
        })
    };
  });
}

export function removeEmptyCamera(sequence: Cinematography, id: string): Cinematography | undefined {
  const camera = sequence.cameras.find(camera => camera.id === id);
  if (!camera || camera.pending?.length || sequence.shots.some(shot => shot.cameraId === id)) return;
  return { ...sequence, cameras: sequence.cameras.filter(camera => camera.id !== id) };
}

export function removeClips(ranges: ShotRange[], ids: ReadonlySet<string>) {
  const offsets = new Map<string, number>();
  return ranges.flatMap(({ shot, start }) => {
    if (shot.groupId) offsets.delete(shot.cameraId);
    const offset = offsets.get(shot.cameraId) ?? 0;
    if (shot.transition) {
      const neighborRemoved = ids.has(shot.transition.from) || ids.has(shot.transition.to);
      if (neighborRemoved) return [];
      if (ids.has(shot.id)) {
        offsets.set(shot.cameraId, offset + shot.durationMs);
        return [];
      }
    }
    return ids.has(shot.id) ? [] : [{ ...shot, startMs: start - offset }];
  });
}

export function removeKeyframe(shots: Shot[], shotId: string, lane: 'motion' | 'framing', at: number) {
  const target = shots.find((shot) => shot.id === shotId);
  if (!target || target.sourceLocked) return;
  const field = lane === 'motion' ? 'keys' : 'framingKeys';
  if (!target[field]?.some((key) => key.at === at) && !parameterKeys(target, lane).some((k) => k.at === at)) return;
  const edited = {
    ...target,
    [field]: target[field]?.filter(key => key.at !== at),
    parameterKeys: target.parameterKeys && changeParameterTime(target.parameterKeys, lane, at)
  };
  const removedPose = lane === 'motion' && target.keys.some(key => key.at === at && !key.generated);
  const next = removedPose ? refreshBakedKeyframes(edited, at, at, { position: true, rotation: true }) : edited;
  return shots.map(shot => shot === target ? next : shot);
}

export const transitionTemplates = {
  continuous: { recommendedDurationMs: 1000 },
  whip: { recommendedDurationMs: 1000 }
} as const;

export function switchTransition(ranges: ShotRange[], item: ShotRange, kind: TransitionKind) {
  const current = item.shot.transition;
  if (
    !current ||
    current.kind === kind ||
    item.shot.sourceLocked ||
    ranges.some((r) => r.shot.cameraId === item.shot.cameraId && r.start >= item.end && r.shot.sourceLocked)
  )
    return;
  const durationMs = transitionTemplates[kind].recommendedDurationMs;
  return ranges.map(({ shot, start }) =>
    shot.id === item.shot.id
      ? { ...shot, startMs: start, durationMs, transition: { ...current, kind } }
      : {
          ...shot,
          startMs:
            start + (shot.cameraId === item.shot.cameraId && start >= item.end ? durationMs - item.shot.durationMs : 0)
        }
  );
}

function gapConnection(ranges: ShotRange[], left: ShotRange, right: ShotRange) {
  const fill = left.shot.gapFill ? left : right.shot.gapFill ? right : undefined;
  if (!fill) return;
  const { from, to } = fill.shot.gapFill!;
  const before = ranges.find(
    (r) => r.shot.id === from && r.shot.cameraId === fill.shot.cameraId && r.end === fill.start
  );
  const after = ranges.find((r) => r.shot.id === to && r.shot.cameraId === fill.shot.cameraId && r.start === fill.end);
  if (
    before &&
    after &&
    !before.shot.sourceLocked &&
    !after.shot.sourceLocked &&
    !before.shot.groupId &&
    !after.shot.groupId &&
    !before.shot.transition &&
    !after.shot.transition
  )
    return { fill, from, to };
}

export function editableGap(left: ShotRange, right?: ShotRange) {
  return (
    !!right &&
    left.shot.cameraId === right.shot.cameraId &&
    left.end < right.start &&
    ![left.shot, right.shot].some(
      (s) =>
        s.sourceLocked ||
        s.transition ||
        s.gapFill ||
        ((left.shot.groupId || right.shot.groupId) && (s.follow || s.lookAt))
    ) &&
    left.shot.aspect === right.shot.aspect &&
    !!left.shot.view?.rectified === !!right.shot.view?.rectified
  );
}

export function restoreSource(ranges: ShotRange[], item: ShotRange) {
  const source = item.shot.source;
  if (!source) return;
  const durationMs = source.durationMs ?? item.shot.durationMs;
  let startMs = item.start,
    rippleAt = item.end,
    delta = durationMs - item.shot.durationMs;
  if (source.transition) {
    const a = ranges.find((r) => r.shot.id === source.transition!.from),
      b = ranges.find((r) => r.shot.id === source.transition!.to);
    if (
      !a ||
      !b ||
      a.shot.cameraId !== item.shot.cameraId ||
      b.shot.cameraId !== item.shot.cameraId ||
      a.shot.transition ||
      b.shot.transition ||
      a.end > item.start ||
      b.start < item.end ||
      ranges.some(
        (r) =>
          r !== item &&
          r !== a &&
          r !== b &&
          r.shot.cameraId === item.shot.cameraId &&
          r.start < b.start &&
          r.end > a.end
      )
    )
      return;
    startMs = a.end;
    rippleAt = b.start;
    delta = a.end + durationMs - b.start;
  }
  return ranges.map((r) =>
    r === item
      ? {
          ...r.shot,
          path: undefined,
          follow: undefined,
          framingTemplate: undefined,
          preserveComposition: undefined,
          lensEasing: undefined,
          gaze: undefined,
          lookAt: undefined,
          lookAtPart: undefined,
          framingKeys: undefined,
          ...source,
          parameterKeys: undefined,
          bakedAspect: undefined,
          source: undefined,
          keys: [],
          startMs,
          durationMs,
          rate: source.rate ?? 1
        }
      : { ...r.shot, startMs: r.start + (r.shot.cameraId === item.shot.cameraId && r.start >= rippleAt ? delta : 0) }
  );
}

export function stretchLimits(ranges: ShotRange[], item: ShotRange, edge: 'left' | 'right', pending: PendingKey[] = []) {
  const track = ranges.filter((r) => r.shot.cameraId === item.shot.cameraId);
  const group = linkedSelection(track, new Set([item.shot.id]));
  if (item.shot.groupId) track.filter((r) => r.shot.groupId === item.shot.groupId).forEach((r) => group.add(r.shot.id));
  const direction = edge === 'left' ? -1 : 1;
  let index = track.findIndex(r => r.shot.id === item.shot.id),
    current = item,
    neighbor = track[index + direction];
  const shift = new Set<string>();
  while (
    neighbor &&
    !neighbor.shot.sourceLocked && !neighbor.shot.gapFill?.followEndpoints &&
    (direction > 0 || group.has(neighbor.shot.id)) &&
    (direction < 0 ? neighbor.end === current.start : neighbor.start === current.end)
  ) {
    shift.add(neighbor.shot.id);
    current = neighbor;
    index += direction;
    neighbor = track[index + direction];
  }
  const gap = neighbor?.shot.gapFill;
  const follows = gap?.followEndpoints && (direction < 0 ? gap.to : gap.from) === current.shot.id;
  let space =
    direction < 0
      ? current.start - (follows ? neighbor.start + 1 : (neighbor?.end ?? 0))
      : (follows ? neighbor.end - 1 : (neighbor?.start ?? Infinity)) - current.end;
  for (const key of pending) {
    if (direction > 0 && key.time > current.end) space = Math.min(space, key.time - current.end - 1);
    if (direction < 0 && key.time < current.start) space = Math.min(space, current.start - key.time - 1);
  }
  return { shift, space };
}

// Resizing changes the time occupied by the authored motion. Only the speed control edits rate.
export function resizeClip(ranges: ShotRange[], item: ShotRange, start: number, end: number, pending?: PendingKey[]) {
  const durationMs = end - start;
  if (item.shot.sourceLocked || item.shot.gapFill?.followEndpoints || !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) || durationMs < 1 || durationMs > 600000) return;
  const left = start !== item.start;
  if (left && end !== item.end) return;
  const delta = left ? start - item.start : end - item.end;
  const { shift, space } = stretchLimits(ranges, item, left ? 'left' : 'right', pending);
  if (!delta || (left ? -delta : delta) > space) return;
  return ranges.map(r => r.shot.id === item.shot.id ? { ...r.shot, startMs: start, durationMs }
    : { ...r.shot, startMs: shift.has(r.shot.id) ? r.start + delta : r.start });
}
