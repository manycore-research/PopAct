import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cameraRoll, eye, withCameraRoll, withEye } from '../../shared/camera-geometry';
import { constrainCamera, gazeOffsetForView } from '../../shared/camera-sequence';
import { shootingView } from '../../shared/camera-focus';
import type { CameraBindings, ShotRange, ShootingCamera } from '../../shared/cinematography';
import type { TargetLookup } from '../../shared/camera-targets';
import type { CameraView } from '../../shared/project';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import type { CameraPort } from './shot-preview';
import { Toast } from '../components/ui/toast';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { bindGroundPan } from '../viewport-controls/ground-pan';
import { bindViewportNavigation } from '../viewport-controls/keyboard-navigation';

type FramingDraft = { revision: number; timeMs: number; shotId?: string; view: CameraView };
type GazeConflict = FramingDraft & { unbind(): void };
const wheelIdleMs = 150;

export function FramingPreview({ camera, range, view, noFrame, timeMs, revision, targets, aspect, port, editable, playing, busy,
  apply, exit }: {
  camera: ShootingCamera; range?: ShotRange; view: CameraView; noFrame?: boolean; timeMs: number; revision: number;
  targets: TargetLookup; aspect: number; port: CameraPort; editable: boolean; playing: boolean; busy: boolean;
  apply(view: CameraView): { unbind(): void } | undefined; exit(): void;
}) {
  const { t } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [showHelp, setShowHelp] = useState(true);
  const [draft, setDraft] = useState<FramingDraft>();
  const [conflict, setConflict] = useState<GazeConflict>();
  const keepBinding = useRef<HTMLButtonElement>(null);
  const pending = useRef<FramingDraft>(undefined);
  const shotId = range?.shot.id;
  function isCurrent(next?: FramingDraft): next is FramingDraft {
    return next?.revision === revision && next.timeMs === timeMs && next.shotId === shotId;
  }
  const choice = !playing && isCurrent(conflict) ? conflict : undefined;
  const canAdjust = editable && !choice;
  const adjusted = !playing && isCurrent(draft) ? draft.view : undefined;
  const binding: CameraBindings = range?.shot ?? camera;
  const gaze = { gaze: binding.gaze, lookAt: binding.lookAt, lookAtPart: binding.lookAtPart };
  const gazeLocked = !!gaze.lookAt || gaze.gaze?.mode === 'world';
  const current = adjusted ?? view;

  function preview(next: CameraView) {
    if (!canAdjust) return;
    currentView.current = next;
    pending.current = { revision, timeMs, shotId, view: next };
    setDraft(pending.current);
  }

  function commit() {
    const next = pending.current;
    pending.current = undefined;
    if (!canAdjust || !isCurrent(next)) return;
    const result = apply(next.view);
    if (result) setConflict({ ...next, ...result });
    else setDraft(undefined);
  }

  function resolveConflict(unbind: boolean) {
    setConflict(undefined);
    setDraft(undefined);
    if (unbind && editable) choice?.unbind();
  }

  const currentView = useRef(current);
  const moveCamera = useRef(preview);
  const commitCamera = useRef(commit);
  const drag = useRef<{ pointerId: number; x: number; y: number }>(undefined);
  const finishAdjustment = useRef(() => {});
  useLayoutEffect(() => {
    currentView.current = current;
    moveCamera.current = preview;
    commitCamera.current = commit;
  });
  useLayoutEffect(() => {
    if (conflict && !choice) {
      setConflict(undefined);
      setDraft(undefined);
    }
  }, [conflict, choice]);
  useLayoutEffect(() => {
    // Saving makes the workspace inert. Restore focus once the frame is editable again.
    if (canAdjust) canvas.current?.focus({ preventScroll: true });
    if (!choice) setDraft(undefined);
  }, [canAdjust, choice, revision, shotId, timeMs]);
  useLayoutEffect(() => {
    const surface = canvas.current;
    if (!surface || !canAdjust) return;
    const navigation = {
      read: () => currentView.current,
      apply: (next: CameraView) => moveCamera.current(next)
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pan = bindGroundPan(surface, navigation, () => finishAdjustment.current());
    finishAdjustment.current = () => {
      if (timer === undefined && !drag.current && !pan.isPanning()) commitCamera.current();
    };
    const unbindKeys = bindViewportNavigation(surface, navigation, undefined, {
      activateOnFocus: true, horizontalStrafe: true, onTravelEnd: () => finishAdjustment.current()
    });
    function finishZoom() {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      finishAdjustment.current();
    }
    const zoom = (event: WheelEvent) => {
      event.preventDefault();
      if (drag.current || pan.isPanning()) return;
      const { deltaMode, deltaY } = event;
      if (!deltaY) return;
      const pixels = deltaY * (deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : deltaMode === WheelEvent.DOM_DELTA_PAGE ? surface.clientHeight : 1);
      const from = currentView.current;
      const closest = Math.min(0.01, from.distance), farthest = Math.max(10000, from.distance);
      const distance = Math.min(farthest, Math.max(closest, from.distance * Math.exp(pixels * 0.001)));
      if (distance === from.distance) return;
      moveCamera.current({ ...from, distance });
      clearTimeout(timer);
      timer = setTimeout(finishZoom, wheelIdleMs);
    };
    surface.addEventListener('wheel', zoom, { passive: false });
    surface.addEventListener('pointerleave', finishZoom);
    return () => {
      clearTimeout(timer);
      surface.removeEventListener('wheel', zoom);
      surface.removeEventListener('pointerleave', finishZoom);
      pending.current = undefined;
      const active = drag.current;
      drag.current = undefined;
      if (active && surface.hasPointerCapture(active.pointerId)) surface.releasePointerCapture(active.pointerId);
      pan.unbind();
      unbindKeys();
    };
  }, [canAdjust, revision, shotId, timeMs]);
  useLayoutEffect(() => {
    const surface = canvas.current;
    if (!surface || noFrame) return;
    const observer = new ResizeObserver(() => renderFrame.current());
    observer.observe(surface);
    return () => { observer.disconnect(); port.preview([]); };
  }, [port, noFrame]);
  const renderFrame = useRef(() => {});
  useLayoutEffect(() => {
    const surface = canvas.current;
    if (!surface || noFrame) return;
    const renderView = shootingView(current, camera.depthOfField, range, timeMs);
    renderFrame.current = () => port.preview([{ canvas: surface, view: renderView, binding, aspect, cameraId: camera.id, cover: true }]);
    renderFrame.current();
  }, [port, current, camera.id, camera.depthOfField, binding, range, timeMs, aspect, noFrame]);

  function endDrag(pointerId: number) {
    if (pointerId !== drag.current?.pointerId) return;
    drag.current = undefined;
    finishAdjustment.current();
  }
  return <section className="framing-preview" aria-label={t('preview.adjustFraming')}>
    <canvas ref={canvas} tabIndex={0} aria-label={camera.name} data-editable={canAdjust || undefined}
      onPointerDown={event => {
        if (!canAdjust || !event.isPrimary || event.button !== 0) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (!canAdjust || active?.pointerId !== event.pointerId) return;
        const dx = event.clientX - active.x, dy = event.clientY - active.y;
        if (!dx && !dy) return;
        active.x = event.clientX;
        active.y = event.clientY;
        const from = currentView.current;
        const rotated = { ...from, yaw: from.yaw - dx * 0.2,
          pitch: Math.max(-89.5, Math.min(89.5, from.pitch + dy * 0.2)) };
        const next = withCameraRoll(gazeLocked ? rotated : withEye(rotated, eye(from)), cameraRoll(from));
        preview(gazeLocked ? constrainCamera({ ...next, gazeOffset: gazeOffsetForView(from, gaze, timeMs, targets) },
          gaze, timeMs, targets) : next);
      }}
      onPointerUp={event => endDrag(event.pointerId)}
      onPointerCancel={event => endDrag(event.pointerId)}
      onLostPointerCapture={event => endDrag(event.pointerId)} />
    {noFrame && <div className="preview-no-frame pointer-events-none" role="status">{t('timeline.noFrame')}</div>}
    {showHelp && <div className="framing-preview-help">
      <Toast onClose={() => {
        setShowHelp(false);
        if (canAdjust) canvas.current?.focus({ preventScroll: true });
      }}>{t('preview.framingHelp')}</Toast>
    </div>}
    <div className="framing-preview-actions">
      <Badge variant="secondary" className="pointer-events-auto min-w-0 shrink" title={camera.name}>
        <span className="min-w-0 truncate">{camera.name}</span>
      </Badge>
      <Button type="button" size="xs" variant="secondary" className="pointer-events-auto shrink-0" disabled={busy} onClick={exit}>
        <X aria-hidden="true"/>{t('preview.exitFraming')}
      </Button>
    </div>
    {choice && <Dialog open onOpenChange={open => { if (!open) resolveConflict(false); }}>
      <DialogContent initialFocus={keepBinding} showCloseButton={false}>
        <DialogTitle>{t('preview.gazeConflictTitle')}</DialogTitle>
        <DialogDescription>{t('preview.gazeConflictDescription')}</DialogDescription>
        <DialogFooter>
          <Button ref={keepBinding} type="button" variant="outline" onClick={() => resolveConflict(false)}>{t('preview.keepGaze')}</Button>
          <Button type="button" disabled={!editable} onClick={() => resolveConflict(true)}>{t('preview.detachGaze')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </section>;
}
