import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CameraView } from '../../shared/project';
import type { ShotAdjustment } from '../../shared/shot-notes';
import { adjustmentHistory } from './adjustment-history';

const framing = ({ target, yaw, pitch, distance, fov, up }: CameraView) => ({ target, yaw, pitch, distance, fov, up });

// Exploration never writes into the shooting camera or the project's undo stack.
export function useFilmAdjustments(projectId: string, revision: number, reviewing: boolean,
  playing: boolean, cameraId: string | undefined, original: CameraView | undefined, timeMs: number) {
  const [pose, setPose] = useState<CameraView>();
  const [reviewView, setReviewView] = useState<CameraView>();
  const history = useMemo(() => adjustmentHistory(), [projectId]);
  useSyncExternalStore(history.subscribe, history.snapshot);
  useLayoutEffect(() => reviewing ? history.listen(window) : undefined, [history, reviewing]);
  function reset() {
    setReviewView(undefined);
    setPose(undefined);
  }
  useLayoutEffect(() => {
    history.invalidateFrame();
    reset();
  }, [history, revision]);
  useLayoutEffect(() => { if (playing || !reviewing) reset(); }, [playing, reviewing]);
  const candidate = !playing && reviewing ? pose ?? reviewView : undefined;
  const view = candidate && original && JSON.stringify(framing(candidate)) !== JSON.stringify(framing(original))
    ? candidate : undefined;
  const pending: ShotAdjustment[] = pose && view && original && cameraId ? [{
    kind: 'framing', timeMs: Math.round(timeMs), cameraId, from: framing(original), to: framing(view)
  }] : [];
  function stageView(next?: CameraView) {
    const changed = next && original && JSON.stringify(framing(next)) !== JSON.stringify(framing(original)) ? next : undefined;
    setReviewView(undefined);
    if (!view && !changed) return;
    const restore = (next?: CameraView) => { setReviewView(undefined); setPose(next); };
    history.record({ time: Math.round(timeMs), kind: 'camera', label: 'history.camera', location: cameraId ? { cameraId } : undefined,
      undo: () => restore(view), redo: () => restore(changed) });
    setPose(changed);
  }
  function clearDraft() {
    setPose(undefined);
    setReviewView(undefined);
    return (undo: boolean) => {
      setPose(undo ? pose : undefined);
      setReviewView(undo ? reviewView : undefined);
    };
  }
  return { pending, view, restoreView() { setPose(pose); setReviewView(reviewView); }, review(next?: CameraView) { setPose(undefined); setReviewView(next); }, stageView, history, reset, saved: reset, clearDraft };
}
export type FilmAdjustments = ReturnType<typeof useFilmAdjustments>;
