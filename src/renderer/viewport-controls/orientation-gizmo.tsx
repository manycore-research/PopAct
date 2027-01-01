import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Vec3 } from 'playcanvas';
import { orientation } from '../../shared/camera-geometry';
import { axisAngles, turnEditorView } from '../../shared/editor-framing';
import type { CameraView } from '../../shared/project';
import { useLanguage } from '../i18n/language';
import type { CameraPort } from '../preview/shot-preview';

type Axis = keyof typeof axisAngles;
const axes = Object.keys(axisAngles) as Axis[];
const axisClasses = ['text-red-400', 'text-emerald-400', 'text-blue-400'];
function projectedAxes(view: CameraView) {
  const inverse = orientation(view).invert();
  return axes.map(axis => {
    const index = 'XYZ'.indexOf(axis[1]);
    const positive = axis[0] === '+';
    const p = inverse.transformVector([Vec3.RIGHT, Vec3.UP, Vec3.BACK][index]).mulScalar(positive ? 1 : -1);
    const dx = 30 * p.x, dy = -30 * p.y;
    const length = Math.hypot(dx, dy);
    const shaft = length > 6.5 ? (length - 6.5) / length : 0;
    return { axis, positive, className: positive ? axisClasses[index] : 'text-muted-foreground',
      x: 45 + dx, y: 45 + dy, endX: 45 + shaft * dx, endY: 45 + shaft * dy, depth: p.z };
  }).sort((a, b) => a.depth - b.depth);
}

export function OrientationGizmo({ port, disabled }: { port: Pick<CameraPort, 'read' | 'apply' | 'onOrientationChange'>; disabled: boolean }) {
  const { t } = useLanguage();
  const [points, setPoints] = useState(() => projectedAxes(port.read()));
  const press = useRef<{ id: number; x: number; y: number; view: CameraView; axis?: Axis; moved: boolean }>(undefined);
  const frame = useRef<number>(undefined);
  function cancel() {
    press.current = undefined;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }
  useLayoutEffect(() => {
    const update = () => setPoints(projectedAxes(port.read()));
    update();
    return port.onOrientationChange(update);
  }, [port]);
  useEffect(() => {
    window.addEventListener('blur', cancel);
    window.addEventListener('pointerdown', cancel, true);
    return () => {
      cancel();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pointerdown', cancel, true);
    };
  }, [port, disabled]);

  function turn(axis: Axis) {
    if (disabled) return;
    cancel();
    const start = port.read();
    const [yaw, pitch] = axisAngles[axis];
    const delta = ((yaw - start.yaw) % 360 + 540) % 360 - 180;
    const started = performance.now();
    function step(now: number) {
      const progress = Math.min(1, (now - started) / 200);
      const t = progress * progress * (3 - 2 * progress);
      port.apply(turnEditorView(start, start.yaw + delta * t, start.pitch + (pitch - start.pitch) * t));
      frame.current = progress < 1 ? requestAnimationFrame(step) : undefined;
    }
    frame.current = requestAnimationFrame(step);
  }
  function move(event: PointerEvent) {
    const drag = press.current;
    if (!drag || drag.id !== event.pointerId || disabled) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) <= 4) return;
    drag.moved = true;
    port.apply(turnEditorView(drag.view, drag.view.yaw - dx,
      Math.max(-89.999, Math.min(89.999, drag.view.pitch + dy))));
  }
  return <div className="view-orientation" role="group" aria-disabled={disabled} aria-label={t('viewport.orientation')}
    onPointerDown={e => {
      if (disabled || e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      const axis = (e.target as Element).closest<HTMLButtonElement>('[data-view-axis]')?.dataset.viewAxis as Axis | undefined;
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view: port.read(), axis, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }} onPointerMove={move} onPointerUp={e => {
      const drag = press.current;
      if (drag?.id !== e.pointerId) return;
      move(e);
      press.current = undefined;
      if (!drag.moved && drag.axis) turn(drag.axis);
    }} onLostPointerCapture={() => { press.current = undefined; }}>
    <svg width="90" height="90" viewBox="0 0 90 90" aria-hidden="true">
      <circle cx="45" cy="45" r="44" fill="var(--card)" fillOpacity=".9" stroke="var(--border)" />
      {points.map(p => <g key={p.axis} className={p.className} opacity={p.depth < -.05 ? .65 : 1}>
        <line x1="45" y1="45" x2={p.endX} y2={p.endY} stroke="currentColor" />
        <circle cx={p.x} cy={p.y} r="6.5" fill={p.positive ? 'currentColor' : 'var(--muted)'} fillOpacity={p.positive ? 1 : .4} stroke="currentColor" />
        {p.positive && <text className="fill-zinc-950" x={p.x} y={p.y} dy=".35em" textAnchor="middle">{p.axis[1]}</text>}
      </g>)}
    </svg>
    {points.map(p => <button type="button" key={p.axis} data-view-axis={p.axis}
      aria-label={t('viewport.lookToward', { axis: p.axis })}
      disabled={disabled} style={{ left: p.x, top: p.y }}
      onClick={e => { if (e.detail === 0) turn(p.axis); }} />)}
  </div>;
}
