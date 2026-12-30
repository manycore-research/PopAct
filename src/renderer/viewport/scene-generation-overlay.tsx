import { useCallback, useLayoutEffect, useRef, useState, type RefObject, type ReactNode } from 'react';
import { Toast } from '../components/ui/toast';
import { useLanguage } from '../i18n/language';
import type { CameraPort } from '../preview/shot-preview';
import { bindViewportNavigation } from '../viewport-controls/keyboard-navigation';

// The editing surface beneath this layer is inert. Only the unsaved editor camera
// can receive a gesture, including when the pointer starts on top of a model.
function SceneGenerationOverlay({ editor, port }: {
  editor: RefObject<HTMLDivElement | null>; port: CameraPort | null;
}) {
  const { t } = useLanguage();
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; yaw: number; pitch: number; moved: boolean }>(undefined);
  const timer = useRef<number>(undefined);
  const [notice, setNotice] = useState(false);
  function notify() {
    setNotice(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(false), 2000);
  }
  function dismissNotice() {
    window.clearTimeout(timer.current);
    setNotice(false);
  }
  const overEditor = useCallback((x: number, y: number) => {
    const rect = editor.current?.getBoundingClientRect();
    return !!rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  }, [editor]);
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    const el = surface.current!;
    if (document.activeElement === document.body || el.parentElement?.contains(document.activeElement))
      el.focus({ preventScroll: true });
    // Let navigation from a viewport click handle its keys before the editing guard.
    const unbindNavigation = port && bindViewportNavigation(el, port, overEditor);
    function key(event: KeyboardEvent) {
      if (event.target !== document.body && event.target !== el) return;
      if (event.key === 'Tab' || event.key === 'Escape' || ['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      notify();
    }
    function wheel(event: WheelEvent) {
      event.preventDefault();
      if (!port || !overEditor(event.clientX, event.clientY)) { notify(); return; }
      const view = port.read();
      port.apply({ ...view, distance: Math.min(10000, Math.max(.05, view.distance * Math.exp(event.deltaY * .001))) });
    }
    window.addEventListener('keydown', key, true);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      unbindNavigation?.();
      window.removeEventListener('keydown', key, true);
      el.removeEventListener('wheel', wheel);
      drag.current = undefined;
    };
  }, [port, overEditor]);
  const gestureSurface = <div ref={surface} tabIndex={0} aria-label={t('viewport.title')}
    className="absolute inset-0 z-50 touch-none outline-none"
    onPointerDown={event => {
      if (!event.isPrimary) return;
      event.currentTarget.focus({ preventScroll: true });
      if (!port || event.button !== 0 || !overEditor(event.clientX, event.clientY)) { notify(); return; }
      const { yaw, pitch } = port.read();
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw, pitch, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const gesture = drag.current;
      if (!port || gesture?.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
      gesture.moved = true;
      port.apply({ ...port.read(), yaw: gesture.yaw - dx * .3, pitch: Math.min(89, Math.max(-89, gesture.pitch + dy * .25)) });
    }}
    onPointerUp={event => {
      if (drag.current?.id !== event.pointerId) return;
      if (!drag.current.moved) notify();
      drag.current = undefined;
    }}
    onLostPointerCapture={() => { drag.current = undefined; }}
    onPointerCancel={() => { drag.current = undefined; }}
    onClick={event => { if (event.detail === 0) notify(); }}
    onContextMenu={event => { event.preventDefault(); notify(); }}
    onDragOver={event => event.preventDefault()}
    onDrop={event => { event.preventDefault(); notify(); }} />;
  return <>
    {gestureSurface}
    {notice && <div className="pointer-events-none absolute inset-x-4 top-4 z-50 flex justify-center">
      <Toast onClose={dismissNotice}>{t('scene.generating')}</Toast>
    </div>}
  </>;
}

export function SceneGenerationGuard({ active, savingInspector, editor, port, children }: {
  active: boolean; savingInspector: boolean; editor: RefObject<HTMLDivElement | null>; port: CameraPort | null; children: ReactNode;
}) {
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div className="contents" inert={active || savingInspector} aria-busy={savingInspector || undefined}>{children}</div>
    {active && <SceneGenerationOverlay editor={editor} port={port} />}
  </div>;
}
