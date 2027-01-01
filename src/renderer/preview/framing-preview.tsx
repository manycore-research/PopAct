import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Camera, Hand, Orbit, Pause, Rotate3d, RotateCcw, Scan, X } from 'lucide-react';
import { readPreference, savePreference } from '../lib/preferences';
import { resetEditorView } from '../../shared/editor-framing';
import { panScene, picturePoint, pictureRect } from './shot-note';
import { cameraRoll, eye, withCameraRoll, withEye } from '../../shared/camera-geometry';
import { constrainCamera, gazeOffsetForView } from '../../shared/camera-sequence';
import { shootingView } from '../../shared/camera-focus';
import type { CameraBindings, ShotRange, ShootingCamera } from '../../shared/cinematography';
import type { TargetLookup } from '../../shared/camera-targets';
import type { CameraView, Vector3 } from '../../shared/project';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import type { CameraPort } from './shot-preview';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { entryOrbit, orbitPose, orbitView } from '../viewport-controls/orbit-drag';
import { bindGroundPan } from '../viewport-controls/ground-pan';
import { bindViewportNavigation } from '../viewport-controls/keyboard-navigation';

type FramingDraft = { revision: number; timeMs: number; shotId?: string; view: CameraView };
type GazeConflict = FramingDraft & { unbind(): void };
const wheelIdleMs = 150;
const dragModeKey = 'popact.preview.dragMode';

const transitionMs = 460;
function transitionPose(from: CameraView, view: CameraView, progress: number): CameraView {
  if (progress <= 0) return from;
  if (progress >= 1) return view;
  const t = progress * progress * (3 - 2 * progress);
  const mix = (a: number, b: number) => a + (b - a) * t;
  const turn = (a: number, b: number) => a + (((b - a) % 360 + 540) % 360 - 180) * t;
  return withCameraRoll({
    ...from, target: from.target.map((v, i) => mix(v, view.target[i])) as Vector3,
    yaw: turn(from.yaw, view.yaw), pitch: mix(from.pitch, view.pitch),
    distance: mix(from.distance, view.distance), fov: mix(from.fov ?? 45, view.fov ?? 45)
  }, turn(cameraRoll(from), cameraRoll(view)));
}

export function FramingPreview({ camera, title = camera.name, range, view, noFrame, timeMs, revision, targets, aspect, port, editable, playing, busy,
  apply, exit, resetFraming, inline, pause, exitButton, discardChanges, restoreView, reference, annotations, explore, onExploringChange, drawing, staged = false, stagedView, embedded = false, selection }: {
  explore?: ReturnType<typeof import('./shot-note-editor').useShotNote>['explore'];
  selection?: ReturnType<typeof import('./shot-note-editor').useShotNote>['filmSelection'];
  embedded?: boolean;
  staged?: boolean;
  stagedView?: CameraView;
  title?: string; camera: ShootingCamera; range?: ShotRange; view: CameraView; noFrame?: boolean; timeMs: number; revision: number;
  targets: TargetLookup; aspect: number; port: CameraPort; editable: boolean; playing: boolean; busy: boolean;
  annotations?: ReactNode; drawing?: boolean;
  inline?: boolean;
  onExploringChange?(active: boolean): void;
  pause?(): void;
  exitButton?: ReactNode;
  discardChanges?(previous: CameraView, original: CameraView): void;
  restoreView?: { view: CameraView };
  reference?(view?: CameraView, previous?: CameraView): void;
  resetFraming?(): { unbind(): void } | undefined;
  apply(view: CameraView): { unbind(): void } | undefined; exit(): void;
}) {
  const { t } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [dragMode, setDragMode] = useState<'orbit' | 'pan'>(() => readPreference(dragModeKey) === 'pan' ? 'pan' : 'orbit');
  const [resetOpen, setResetOpen] = useState(false);
  const orbitPoseRef = useRef<CameraView>(view);
  const [orbit, setOrbit] = useState<{ from: CameraView; pivot: Vector3; approach?: CameraView }>();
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
  const adjusted = playing ? undefined : isCurrent(draft) ? draft.view : stagedView;
  const binding: CameraBindings = range?.shot ?? camera;
  const gaze = { gaze: binding.gaze, lookAt: binding.lookAt, lookAtPart: binding.lookAtPart };
  const gazeLocked = !!gaze.lookAt || gaze.gaze?.mode === 'world';
  // The exploration camera belongs to the session, not the sampled shot or playhead.
  const [explorationView, setExplorationView] = useState(stagedView ?? view);
  const current = inline ? adjusted ?? view : staged ? explorationView : adjusted ?? view;
  // This temporary orbit is presentation only. Only user input may stage a change.
  const [exploring, setExploring] = useState(false);
  useLayoutEffect(() => {
    if (!exploring || !onExploringChange) return;
    onExploringChange(true);
    return () => onExploringChange(false);
  }, [exploring, onExploringChange]);
  const freeView = !inline || !port.noteSurface || !!port.noteSurface.freeView;
  const expanded = freeView && (!inline || exploring);
  const canNavigate = canAdjust && expanded;
  const entered = useRef(false);
  useLayoutEffect(() => {
    if (playing) setExploring(false);
  }, [playing]);
  const flight = useRef<CameraView>(undefined);
  const flightPivot = useRef<Vector3>(undefined);
  const stopFlight = useRef(() => {});

  function preview(next: CameraView) {
    if (!canNavigate || (inline && drawing && !orbit)) return;
    stagePreview(next);
  }

  function locateView(next: CameraView) {
    if (!freeView || !canAdjust || drawing || playing) return;
    setExploring(true);
    canvas.current?.focus({ preventScroll: true });
    const approach = matchMedia('(prefers-reduced-motion: reduce)').matches ? undefined : currentView.current;
    stagePreview(next);
    flight.current = approach;
    startOrbit(next, next.target, approach);
  }

  function startOrbit(from: CameraView, pivot: Vector3, approach?: CameraView) {
    orbitPoseRef.current = approach ?? from;
    setOrbit({ from, pivot, approach });
  }

  function stagePreview(next: CameraView) {
    if (inline && playing) pause?.();
    stopFlight.current();
    setOrbit(undefined);
    entered.current = true;
    currentView.current = next;
    pending.current = { revision, timeMs, shotId, view: next };
    if (!inline) {
      if (staged) setExplorationView(next);
      else {
        setAdjusting(true);
        setDraft(pending.current);
      }
    }
    reference?.(next, current);
  }

  function cancel() {
    if (!staged && adjusted) reference?.();
    exit();
  }

  function commit() {
    const next = pending.current ?? (adjusted ? { revision, timeMs, shotId, view: adjusted } : undefined);
    pending.current = undefined;
    if (!canAdjust || !isCurrent(next)) return;
    const result = apply(next.view);
    if (result) setConflict({ ...next, ...result });
    else {
      setDraft(undefined);
      if (staged) exit();
    }
  }

  function resolveConflict(unbind: boolean) {
    setConflict(undefined);
    setDraft(undefined);
    if (unbind && editable) {
      choice?.unbind();
      if (staged) exit();
    }
  }

  const currentView = useRef(current);
  const moveCamera = useRef(preview);
  const commitCamera = useRef(commit);
  const [navigation] = useState(() => ({
    read: () => currentView.current,
    apply: (next: CameraView) => moveCamera.current(next)
  }));
  const drag = useRef<{ pointerId: number; x: number; y: number; moved: boolean; pivot?: Vector3; guide?: CameraView }>(undefined);
  const finishAdjustment = useRef(() => {});
  useLayoutEffect(() => {
    currentView.current = flight.current ?? current;
    moveCamera.current = preview;
    commitCamera.current = staged ? () => {} : commit;
  });
  useLayoutEffect(() => {
    if (conflict && !choice) {
      setConflict(undefined);
      setDraft(undefined);
    }
  }, [conflict, choice]);
  useLayoutEffect(() => {
    // Saving makes the workspace inert. Restore focus once the frame is editable again.
    if (canAdjust && !inline) canvas.current?.focus({ preventScroll: true });
    if (!choice) { pending.current = undefined; setDraft(undefined); }
  }, [canAdjust, choice, revision, shotId, timeMs]);
  useLayoutEffect(() => {
    const surface = canvas.current;
    if (!surface || !canNavigate) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pan = bindGroundPan(surface, navigation, () => finishAdjustment.current());
    finishAdjustment.current = () => {
      if (timer !== undefined || drag.current || pan.isPanning()) return;
      setAdjusting(false);
      commitCamera.current();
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
      setAdjusting(false);
      surface.removeEventListener('wheel', zoom);
      surface.removeEventListener('pointerleave', finishZoom);
      pending.current = undefined;
      const active = drag.current;
      drag.current = undefined;
      if (active && surface.hasPointerCapture(active.pointerId)) surface.releasePointerCapture(active.pointerId);
      pan.unbind();
      unbindKeys();
    };
  }, [canNavigate, revision, inline ? undefined : shotId, inline ? undefined : timeMs, inline ? undefined : playing]);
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
    renderFrame.current = () => {
      const renderView = shootingView(flight.current ?? current, camera.depthOfField, range, timeMs);
      port.preview([{ canvas: surface, view: renderView, binding, aspect, cameraId: camera.id, cover: true }]);
    };
    renderFrame.current();
  });

  useLayoutEffect(() => {
    const surface = canvas.current;
    if ((inline && !exploring) || entered.current || !surface || !staged || embedded || typeof requestAnimationFrame === 'undefined') return;
    if (!canAdjust || playing || drawing || busy || noFrame) { entered.current = true; return; }
    const instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // In film review the visual centre is independent of object selection.
    const pivot = port.shotPivot?.(current, aspect, { x: .5, y: .5 }, inline) ?? current.target;
    flightPivot.current = pivot;
    flight.current = current;
    let start: number | undefined;
    let frame: number;
    function stop() {
      cancelAnimationFrame(frame);
      flight.current = undefined;
      flightPivot.current = undefined;
      surface?.removeAttribute('data-flying');
      stopFlight.current = () => {};
    }
    function tick(now: number) {
      if (stopFlight.current !== stop) return;
      entered.current = true;
      start ??= now;
      const t = instant ? 1 : Math.min(1, (now - start) / (inline ? 700 : 1300));
      currentView.current = flight.current = entryOrbit(current, pivot, t, inline);
      if (t === 1) {
        stop();
        currentView.current = current;
        renderFrame.current();
        return;
      }
      frame = requestAnimationFrame(tick);
      renderFrame.current();
    }
    surface.setAttribute('data-flying', '');
    stopFlight.current = stop;
    frame = requestAnimationFrame(tick);
    return () => {
      if (stopFlight.current !== stop) return;
      stop();
      currentView.current = current;
    };
  }, [inline, exploring, staged, embedded, canAdjust, playing, drawing, busy, noFrame, revision, shotId, timeMs]);

  useLayoutEffect(() => {
    if (!restoreView || !staged) return;
    stopFlight.current();
    setOrbit(undefined);
    entered.current = true;
    currentView.current = restoreView.view;
    setExplorationView(restoreView.view);
  }, [restoreView, staged]);

  function endDrag(pointerId: number) {
    if (pointerId !== drag.current?.pointerId) return;
    if (!drag.current.moved && drag.current.guide) {
      currentView.current = current;
      renderFrame.current();
    }
    drag.current = undefined;
    finishAdjustment.current();
  }
  const showControls = freeView && staged && !embedded && canAdjust && !busy && !playing && !drawing;
  const temporaryView = !!stagedView || !!orbit;
  function enterExploration() {
    entered.current = false;
    setExploring(true);
    canvas.current?.focus({ preventScroll: true });
  }
  const returning = useRef(false);
  useLayoutEffect(() => () => {
    if (returning.current) stopFlight.current();
  }, [revision, shotId, timeMs, playing, drawing, busy, canAdjust, noFrame]);
  function leaveExploration() {
    if (returning.current) return;
    const from = currentView.current;
    const surface = canvas.current;
    stopFlight.current();
    setOrbit(undefined);
    entered.current = true;
    surface?.focus({ preventScroll: true });
    function finish() {
      pending.current = undefined;
      currentView.current = view;
      setExploring(false);
      if (stagedView) exit();
    }
    if (!surface || from === view || typeof requestAnimationFrame === 'undefined' ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();

    // Render a temporary flight without writing intermediate poses to the note or undo history.
    returning.current = true;
    flight.current = from;
    surface.setAttribute('data-flying', '');
    let start: number | undefined;
    let frame: number;
    function stop() {
      cancelAnimationFrame(frame);
      returning.current = false;
      flight.current = undefined;
      surface?.removeAttribute('data-flying');
      stopFlight.current = () => {};
    }
    function tick(now: number) {
      if (stopFlight.current !== stop) return;
      start ??= now;
      const progress = Math.min(1, (now - start) / transitionMs);
      if (progress === 1) {
        stop();
        finish();
        return;
      }
      currentView.current = flight.current = transitionPose(from, view, progress);
      renderFrame.current();
      frame = requestAnimationFrame(tick);
    }
    stopFlight.current = stop;
    frame = requestAnimationFrame(tick);
  }
  function chooseMode(mode: typeof dragMode) {
    if (inline && orbit) preview(currentView.current);
    setDragMode(mode);
    savePreference(dragModeKey, mode);
    canvas.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!orbit) return;
    if (!showControls) {
      if (inline && drawing && !playing) moveCamera.current(orbitPoseRef.current);
      if (!inline) setExplorationView(orbitPoseRef.current);
      setOrbit(undefined);
      return;
    }
    let request: number;
    let start: number | undefined;
    const { from, pivot, approach } = orbit;
    function tick(now: number) {
      if (stopFlight.current !== stop) return;
      start ??= now;
      const elapsed = now - start;
      const orbitTime = elapsed - (approach ? transitionMs : 0);
      orbitPoseRef.current = currentView.current = flight.current = approach && orbitTime <= 0
        ? transitionPose(approach, from, elapsed / transitionMs)
        : orbitPose(from, pivot, from.yaw + orbitTime * .022, from.pitch, 1);
      renderFrame.current();
      request = requestAnimationFrame(tick);
    }
    const surface = canvas.current;
    surface?.setAttribute('data-flying', '');
    flightPivot.current = pivot;
    function stop() {
      cancelAnimationFrame(request);
      surface?.removeAttribute('data-flying');
      flight.current = flightPivot.current = undefined;
      stopFlight.current = () => {};
    }
    stopFlight.current = stop;
    request = requestAnimationFrame(tick);
    return () => {
      if (stopFlight.current === stop) stop();
    };
  }, [orbit, showControls]);

  function preset(kind: 'originalView' | 'autoOrbit' | 'topView' | 'fitAll') {
    const surface = canvas.current;
    if (!surface) return;
    surface.focus({ preventScroll: true });
    const from = currentView.current;
    if (kind === 'originalView') return preview(view);
    if (kind === 'autoOrbit') {
      if (orbit) return preview(from);
      stopFlight.current();
      entered.current = true;
      const pivot = port.shotPivot?.(from, aspect, { x: .5, y: .5 }) ?? from.target;
      startOrbit(from, pivot);
      return;
    }
    if (kind === 'topView') {
      // The orbit pivot prefers the selection, then the surface at screen centre.
      const target = port.shotPivot?.(from, aspect, { x: .5, y: .5 }) ?? from.target;
      const origin = eye(from);
      const distance = Math.hypot(...target.map((v, i) => v - origin[i])) || from.distance;
      preview({ ...from, target, distance, pitch: 89.9999, up: undefined });
    } else {
      const size = pictureRect(surface.clientWidth, surface.clientHeight, aspect);
      const all = resetEditorView(from, port.contentPoints('objects'), size);
      if (all) preview(all);
    }
  }

  return <section onKeyDown={e => {
    if (e.defaultPrevented || (e.target as Element | undefined)?.closest('[data-slot="popover-content"]')) return;
    if (staged && !busy && !choice && e.key === 'Escape') {
      if (inline) {
        if (drawing) return;
        if (orbit) preview(currentView.current);
        else if (expanded) leaveExploration();
        return;
      }
      return cancel();
    }
    if (!expanded || !showControls || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ||
        e.nativeEvent.isComposing || (e.target as Element).closest('input,textarea,[contenteditable]')) return;
    if (e.code === 'KeyV' || e.code === 'KeyH') {
      e.preventDefault();
      chooseMode(e.code === 'KeyV' ? 'orbit' : 'pan');
    } }}
    className="framing-preview" data-drag-mode={expanded && showControls ? dragMode : undefined} data-enter-world={staged && !embedded || undefined} aria-label={t(inline ? 'note.film' : 'preview.adjustFraming')}>
    <canvas ref={canvas} data-note-time={Math.round(timeMs)} data-note-revision={revision} data-camera={inline ? camera.id : undefined} tabIndex={0} aria-label={title} data-editable={canNavigate || undefined}
      onPointerDown={event => {
        if ((!canAdjust && !selection) || !event.isPrimary || event.button !== 0) return;
        if (inline && playing) pause?.();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        let pivot = flightPivot.current;
        if (inline && canNavigate && !pivot) {
          const bounds = event.currentTarget.getBoundingClientRect();
          const point = picturePoint(pictureRect(bounds.width, bounds.height, aspect), event.clientX - bounds.left, event.clientY - bounds.top);
          const from = currentView.current;
          const hit = !port.noteSurface && point ? port.pickShot?.(from, aspect, point) : undefined;
          pivot = port.noteSurface ? from.target : (hit && port.objectPoints?.(hit.id)?.at(-1)) ?? port.shotPivot?.(from, aspect, { x: .5, y: .5 }, true) ?? from.target;
        }
        // A click must not commit the guide. Preserve its pose only for a real drag.
        const guide = inline && !orbit && !returning.current ? flight.current : undefined;
        if (guide) stopFlight.current();
        else if (flight.current) preview(flight.current);
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false, pivot, guide };
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        const dx = event.clientX - active.x, dy = event.clientY - active.y;
        if (!dx && !dy) return;
        if (selection && !active.moved && Math.hypot(dx, dy) < 4) return;
        active.moved = true;
        if (!canNavigate) return;
        active.x = event.clientX;
        active.y = event.clientY;
        const from = active.guide ?? currentView.current;
        active.guide = undefined;
        if (showControls && dragMode === 'pan') {
          const rect = pictureRect(event.currentTarget.clientWidth, event.currentTarget.clientHeight, aspect);
          preview(panScene(from, dx / rect.width, dy / rect.height, aspect));
          return;
        }
        if (showControls) active.pivot ??= port.shotPivot?.(from, aspect, { x: .5, y: .5 }) ?? from.target;
        if (active.pivot) {
          preview(orbitView(from, dx, dy, event.currentTarget.clientWidth, event.currentTarget.clientHeight, active.pivot));
          return;
        }
        const rotated = { ...from, yaw: from.yaw - dx * 0.2,
          pitch: Math.max(-89.5, Math.min(89.5, from.pitch + dy * 0.2)) };
        const next = withCameraRoll(gazeLocked ? rotated : withEye(rotated, eye(from)), cameraRoll(from));
        preview(gazeLocked ? constrainCamera({ ...next, gazeOffset: gazeOffsetForView(from, gaze, timeMs, targets) },
          gaze, timeMs, targets) : next);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) selection?.clear();
      }}
      onPointerUp={event => {
        const active = drag.current;
        if (active?.pointerId === event.pointerId && !active.moved &&
            Math.hypot(event.clientX - active.x, event.clientY - active.y) < 4) {
          selection?.click(event.currentTarget, event);
        }
        endDrag(event.pointerId);
      }}
      onPointerCancel={event => endDrag(event.pointerId)}
      onLostPointerCapture={event => endDrag(event.pointerId)} />
    {explore && canAdjust && !playing && <div className="free-view-controls absolute inset-0">
      {explore(current, preview, expanded ? dragMode : 'locked', locateView, inline && orbit ? () => preview(currentView.current) : undefined)}
    </div>}
    {showControls && !expanded && <Button type="button" variant="ghost" size="sm" className="exploration-entry" onClick={enterExploration}>
      <span className="free-view-icon" aria-hidden="true"><i/><i/><i/></span>{t('preview.enterFreeView')}
    </Button>}
    {staged && !embedded && expanded && (!inline || showControls) && <>
      <div aria-hidden="true" className="exploration-corners"
        style={{ width: 'min(100cqw, ' + 100 * aspect + 'cqh)', aspectRatio: aspect }}>
        <i/><i/><i/><i/>
      </div>
      <div className="exploration-top" data-split={inline || undefined}>
        {inline && <div className="exploration-back">
          <Button type="button" variant="ghost" size="sm" className="exploration-reset" onClick={leaveExploration}>
            <ArrowLeft size={16}/>{t('preview.leaveExploration')}
          </Button>
          <ViewportTooltip label={t('preview.backToFilm')} side="bottom">
            <Button type="button" variant="ghost" size="sm" className="exploration-reset" aria-label={t('preview.backToFilm')}
              disabled={!temporaryView} onClick={() => preset('originalView')}>
              <RotateCcw size={16} aria-hidden="true"/>
            </Button>
          </ViewportTooltip>
        </div>}
        {showControls && <div className="exploration-modes" role="group" aria-label={t('shortcuts.view')}>
          {(['orbit', 'pan'] as const).map(mode => {
            const key = mode === 'orbit' ? 'V' : 'H';
            const Icon = mode === 'orbit' ? Orbit : Hand;
            const label = t(mode === 'orbit' ? (inline ? 'viewport.rotate' : 'preview.orbit') : 'shortcuts.pan');
            return <ViewportTooltip key={mode} label={<>{label} <kbd>{key}</kbd></>} side="bottom">
              <Button type="button" variant="ghost" size="sm" aria-label={label} aria-keyshortcuts={key} aria-pressed={mode === dragMode}
                onClick={() => chooseMode(mode)}><Icon size={16} aria-hidden="true"/>{!inline && label}</Button>
            </ViewportTooltip>;
          })}
        </div>}
        {!inline && showControls && <div className="exploration-presets" role="group" aria-label={t('preview.quickViews')}>
          {(['autoOrbit', 'topView', 'fitAll'] as const).map(kind => {
            const label = t(kind === 'autoOrbit' && orbit ? 'preview.stopOrbit' : `preview.${kind}`);
            return <ViewportTooltip key={kind} label={label} side="bottom">
              <Button type="button" variant="ghost" size="sm" aria-label={label} aria-pressed={kind === 'autoOrbit' ? !!orbit : undefined} onClick={() => preset(kind)}>
                {kind === 'autoOrbit' ? (orbit ? <Pause size={16}/> : <Rotate3d size={16}/>) : kind === 'fitAll' ? <Scan size={16}/> :
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 2v7m-3-3 3 3 3-3M3 17v3h18v-3"/>
                    <path d="M3 17l3-5h12l3 5z" fill="currentColor" fillOpacity=".18"/>
                  </svg>}
              </Button>
            </ViewportTooltip>;
          })}
        </div>}
        {!inline && showControls && <Popover open={resetOpen} onOpenChange={setResetOpen}>
          <PopoverTrigger render={<Button type="button" variant="ghost" size="sm" className="exploration-reset"/>}>
            <RotateCcw size={16}/>{t('preview.reset')}
          </PopoverTrigger>
          <PopoverContent sideOffset={9} className="pointer-events-auto w-max gap-0.5 rounded-xl p-1" aria-label={t('preview.reset')}>
            <Button size="sm" variant="ghost" className="justify-start" onClick={() => {
              setResetOpen(false);
              preview(view);
            }}><Camera/>{t('preview.originalView')}</Button>
            <Button size="sm" variant="ghost" disabled={!discardChanges} className="justify-start text-destructive hover:text-destructive"
              onClick={() => {
                setResetOpen(false);
                discardChanges?.(current, view);
              }}><RotateCcw/>{t('preview.discardChanges')}</Button>
          </PopoverContent>
        </Popover>}
        {!inline && exitButton}
      </div>
    </>}
    {!inline && !adjusted && selection?.overlay}
    {annotations && <div className={'absolute inset-0 ' + (drawing ? 'pointer-events-auto' : 'pointer-events-none')}>{annotations}</div>}
    {noFrame && <div className="preview-no-frame pointer-events-none" role="status">{t('timeline.noFrame')}</div>}
    {!embedded && !staged && !adjusting && <div className="framing-preview-actions">
      <div className="framing-pill exploration-back pointer-events-auto shrink-0">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={exit}>
          <X size={14} aria-hidden="true"/>{t('preview.exitFraming')}
        </Button>
        <ViewportTooltip label={t('preview.resetFraming')} side="bottom">
          <Button type="button" variant="ghost" size="sm" aria-label={t('preview.resetFraming')} disabled={!canAdjust || busy || playing || !resetFraming}
            onClick={() => {
              const result = resetFraming?.();
              if (result) setConflict({ revision, timeMs, shotId, view, ...result });
            }}>
            <RotateCcw size={14} aria-hidden="true"/>
          </Button>
        </ViewportTooltip>
      </div>
    </div>}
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
