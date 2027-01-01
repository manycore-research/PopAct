import { constrainCamera, sampleRange } from '../../shared/camera-sequence';
import type { TargetLookup } from '../../shared/camera-targets';
import { shotRanges, type Cinematography } from '../../shared/cinematography';
import { pendingView } from '../../shared/pending-camera-keys';

// Project edits replace the sequence. Keep the immutable entry track for sampling at any later time.
export function beginFraming(sequence: Cinematography, cameraId: string, targets: TargetLookup, revision: number) {
  const camera = sequence.cameras.find(item => item.id === cameraId)!;
  const track = shotRanges(sequence.shots).filter(range => range.shot.cameraId === cameraId);
  const changes = new Set<string>();
  let expectedRevision: number | undefined = revision;

  function point(shotId: string | undefined, time: number) {
    // Two pending poses may have become a new shot since entry.
    const range = track.find(item => item.shot.id === shotId);
    const key = JSON.stringify([range?.shot.id, Math.round(time)]);
    return {
      changed: changes.has(key),
      committed(previousRevision: number, reset = false) {
        // Never replace a track wholesale after an unrelated edit (e.g. timeline key deletion).
        expectedRevision = previousRevision === expectedRevision ? previousRevision + 1 : undefined;
        if (reset) changes.delete(key);
        else changes.add(key);
      },
      reset(current: Cinematography, currentRevision: number) {
        if (!changes.has(key)) return;
        // Revert the exact authored track when no other adjustments need to survive.
        // This removes temporary keys and restores procedural motion and gaze bindings.
        if (currentRevision === expectedRevision && changes.size === 1) {
          const originals = new Map(track.map(item => [item.shot.id, item.shot]));
          const shots = current.shots.flatMap(shot => shot.cameraId !== cameraId ? [shot] : originals.get(shot.id) ?? []);
          const cameras = current.cameras.map(item => item.id === cameraId ? camera : item);
          return { sequence: { ...current, cameras, shots } };
        }
        // An edit elsewhere can change the interpolated pose here. Anchor the original
        // pose at this time without removing any other authored or newly added key.
        const pending = camera.pending?.find(item => item.time === Math.round(time));
        const view = range ? sampleRange(range, track, camera.view, time, targets, camera.aspect)
          : constrainCamera(pendingView(camera, pending), camera, time, targets);
        return { view };
      }
    };
  }
  return { cameraId, point };
}
