import { bakeShot, eye, sampleRange } from './camera-sequence';
import { shotRanges, type Cinematography, type Shot } from './cinematography';
import type { TargetLookup } from './camera-targets';

// Endpoint edits leave the transition's previously compiled motion available for
// independent editing. Its source keeps the two IDs so it can be restored.
export function detachEditedTransitions(before: Cinematography, next: Cinematography, targets: TargetLookup) {
  if (before.shots === next.shots || !before.shots.some((s) => s.transition)) return next;
  const oldRanges = shotRanges(before.shots),
    ranges = shotRanges(next.shots);
  const previous = new Map(oldRanges.map((r) => [r.shot.id, r]));
  const updated = new Map(ranges.map((r) => [r.shot.id, r]));
  const replacements = new Map<string, Shot>();
  for (const range of oldRanges) {
    const link = range.shot.transition;
    const candidate = updated.get(range.shot.id);
    if (
      !link ||
      !candidate ||
      candidate.shot.transition?.kind !== link.kind ||
      candidate.shot.transition.from !== link.from ||
      candidate.shot.transition.to !== link.to
    )
      continue;
    const camera = before.cameras.find((c) => c.id === range.shot.cameraId);
    if (!camera) continue;
    const moved = (
      [
        ['from', 'end'],
        ['to', 'start']
      ] as const
    ).some(([side, edge]) => {
      const a = previous.get(link[side]),
        b = updated.get(link[side]);
      if (!a || !b || a.shot === b.shot || a.start !== b.start || a.end !== b.end) return false;
      const fields = (s: Shot) => [s.keys, s.parameterKeys, s.path, s.pathMode, s.view];
      if (JSON.stringify(fields(a.shot)) === JSON.stringify(fields(b.shot))) return false;
      const at = edge === 'end' ? 1 : 0;
      const oldKey = a.shot.keys.find((k) => k.at === at),
        newKey = b.shot.keys.find((k) => k.at === at);
      if (
        oldKey &&
        newKey &&
        JSON.stringify([oldKey.view, oldKey.incoming, oldKey.outgoing]) !==
          JSON.stringify([newKey.view, newKey.incoming, newKey.outgoing])
      )
        return true;
      const first = eye(sampleRange(a, oldRanges, camera.view, a[edge], targets, camera.aspect));
      const last = eye(sampleRange(b, ranges, camera.view, b[edge], targets, camera.aspect));
      return first.some((v, i) => Math.abs(v - last[i]) > 1e-8);
    });
    if (!moved) continue;
    if (range.shot.sourceLocked) throw new Error('Related clip is locked.');
    replacements.set(range.shot.id, {
      ...bakeShot(range, oldRanges, camera.view, targets, camera.aspect),
      startMs: candidate.shot.startMs,
      durationMs: candidate.shot.durationMs
    });
  }
  return replacements.size ? { ...next, shots: next.shots.map((s) => replacements.get(s.id) ?? s) } : next;
}
