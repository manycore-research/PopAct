import { formatTimelineTime } from '../../shared/timeline-time';
import { Plus } from 'lucide-react';
import { useRef, useState, type RefObject } from 'react';
import type { ExtensionDirection, SelectedStation } from '../../shared/station-timing';
import { useLanguage } from '../i18n/language';
import { ViewportPanelGrip } from './viewport-panel-grip';
import { positionViewportPanel } from './viewport-panel-position';
import { ViewportTooltip } from './viewport-tooltip';

type Point = { x: number; y: number };
type Rect = { left: number; top: number; width: number; height: number };

export function positionPointControl(element: HTMLElement | null, canvas: HTMLCanvasElement, point: Point | undefined, dy: number) {
  if (!element) return;
  const parent = element.offsetParent;
  if (!(parent instanceof HTMLElement) || !point || point.x < 0 || point.x > canvas.clientWidth || point.y < 0 || point.y > canvas.clientHeight) {
    element.style.visibility = 'hidden';
    return;
  }
  const rect = canvas.getBoundingClientRect(), origin = parent.getBoundingClientRect();
  element.style.left = (rect.left - origin.left + Math.max(0, Math.min(canvas.clientWidth - element.offsetWidth, point.x - element.offsetWidth / 2))) + 'px';
  element.style.top = (rect.top - origin.top + Math.max(0, Math.min(canvas.clientHeight - element.offsetHeight, point.y + dy - element.offsetHeight / 2))) + 'px';
  element.style.visibility = 'visible';
}

export function layoutExtension(origin: Point, toward: Point | undefined, direction: ExtensionDirection,
  width: number, height: number, obstacles: Rect[]) {
  const angle = toward ? Math.atan2(origin.y - toward.y, origin.x - toward.x) : direction === 'prepend' ? Math.PI : 0;
  for (const turn of [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180]) {
    const theta = angle + turn * Math.PI / 180;
    for (const distance of [72, 58, 44]) {
      const x = origin.x + distance * Math.cos(theta), y = origin.y + distance * Math.sin(theta);
      if (x < 17 || x > width - 17 || y < 17 || y > height - 17) continue;
      if (!obstacles.some(r => x + 16 > r.left && x - 16 < r.left + r.width &&
        y + 16 > r.top && y - 16 < r.top + r.height)) return { x, y };
    }
  }
}

// Projection runs with the viewport frame; moving the editor camera must not remount the duration input.
export function positionStationTools(root: HTMLDivElement | null, canvas: HTMLCanvasElement, point?: Point,
  model?: Rect, toward?: Point, obstacles: Rect[] = []) {
  if (!root) return;
  const parent = root.offsetParent;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!(parent instanceof HTMLElement) || !point || point.x < 0 || point.x > width || point.y < 0 || point.y > height) {
    root.style.visibility = 'hidden';
    return;
  }
  const canvasRect = canvas.getBoundingClientRect(), container = parent.getBoundingClientRect();
  root.style.left = (canvasRect.left - container.left + point.x) + 'px';
  root.style.top = (canvasRect.top - container.top + point.y) + 'px';
  root.style.visibility = 'visible';
  const label = root.querySelector<HTMLElement>('[data-station-label]')!;
  const labelPosition = positionViewportPanel(label, canvas, {
    x: point.x - label.offsetWidth / 2,
    y: (model?.top ?? point.y - 14) - label.offsetHeight - 8
  });
  if (labelPosition) obstacles.push({
    left: labelPosition.x, top: labelPosition.y, width: label.offsetWidth, height: label.offsetHeight
  });
  if (model) obstacles.push(model);
  for (const handle of root.querySelectorAll<HTMLElement>('[data-extension]')) {
    const hit = layoutExtension(point, toward, handle.dataset.extension as ExtensionDirection, width, height, obstacles);
    handle.hidden = !hit;
    if (!hit) continue;
    const x = hit.x - point.x, y = hit.y - point.y;
    handle.style.left = x + 'px';
    handle.style.top = y + 'px';
    const line = handle.querySelector<HTMLElement>('i')!;
    const dx = Math.abs(x), dy = Math.abs(y), length = Math.hypot(x, y);
    const edge = model ? Math.min(dx ? Math.abs((x > 0 ? model.left + model.width : model.left) - point.x) / dx : Infinity,
      dy ? Math.abs((y > 0 ? model.top + model.height : model.top) - point.y) / dy : Infinity) * length : 14;
    line.style.width = Math.max(0, length - edge - 12) + 'px';
    line.style.transform = 'rotate(' + Math.atan2(-y, -x) + 'rad) translateX(12px)';
    obstacles.push({ left: hit.x - 16, top: hit.y - 16, width: 32, height: 32 });
  }
}

export function DurationControl({ value, min, max, label, title, disabled, commit, warn }: {
  value: number; min: number; max: number; label: string; title: string; disabled: boolean;
  commit(ms: number): void; warn?(): void;
}) {
  const { t } = useLanguage();
  const [text, setText] = useState<string>();
  const editing = useRef(false);
  function finish(save: boolean) {
    if (!editing.current) return;
    editing.current = false;
    const ms = Math.round(Number(text) * 1000);
    setText(undefined);
    if (save && text?.trim() && Number.isSafeInteger(ms) && ms >= min && ms <= max) commit(ms);
  }
  if (text !== undefined) return <label className="inline-flex h-6 items-center gap-1 rounded-full border border-transparent bg-input/50 px-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
    <input className="w-16 min-w-0 bg-transparent tabular-nums outline-none" type="number" min={min / 1000} max={max / 1000} step="0.1" autoFocus
    aria-label={title} value={text} onFocus={e => e.target.select()} onChange={e => setText(e.target.value)}
    onBlur={() => finish(true)} onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); finish(e.key === 'Enter'); }
    }}/><span className="text-muted-foreground">{t('timeline.seconds', { seconds: '' }).trim()}</span></label>;
  return <ViewportTooltip label={title}><button type="button"
    className="h-6 cursor-pointer rounded-full px-2 font-medium tabular-nums transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 aria-disabled:cursor-default aria-disabled:opacity-50"
    disabled={disabled && !warn} aria-disabled={disabled} onClick={() => {
    if (disabled) return warn?.();
    editing.current = true;
    setText(String(value / 1000));
  }}>{label}</button></ViewportTooltip>;
}

export function StationTools({ menu, station, durationKey, disabled, extensionReason, maxHoldMs, color, extend, setDuration, warnBinding }: {
  menu: RefObject<HTMLDivElement | null>; station: SelectedStation; disabled: boolean; extensionReason?: string;
  durationKey?: string;
  warnBinding?(): void; maxHoldMs: number; color: string; extend(direction: ExtensionDirection): void; setDuration(value: number): void;
}) {
  const { t } = useLanguage();
  const holdMs = station.hold?.shot.durationMs ?? 0;
  const warning = station.bound ? warnBinding : undefined;
  return <div className="station-tools" ref={menu} style={{ color }} onPointerDown={e => e.stopPropagation()}
    onClick={e => e.stopPropagation()}>
    <div data-station-label data-draggable-viewport-panel className="station-timing-label">
      <ViewportPanelGrip />
      <span>{t('camera.station')} {station.number}</span>
      <DurationControl key={durationKey} value={holdMs} min={0} max={maxHoldMs} disabled={disabled}
        title={t(station.bound ? 'camera.bindingWarning' : 'camera.holdDuration')}
        label={t('camera.stationHold') + ' ' + formatTimelineTime(holdMs)}
        commit={setDuration} warn={warning}/>
    </div>
    {(['prepend', 'append'] as const).filter(dir => dir === 'prepend' ? station.first : station.last).map(dir => {
      const label = t(dir === 'prepend' ? 'camera.prependShot' : 'camera.appendShot');
      return <div key={dir} data-extension={dir} className="station-extension">
        <i aria-hidden="true"/>
        <ViewportTooltip label={extensionReason ?? label}>
          <button type="button" aria-label={label} aria-disabled={!!extensionReason}
            className="pointer-events-auto grid size-6 -translate-1/2 cursor-pointer place-items-center rounded-full border border-dashed border-current bg-card shadow-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 aria-disabled:cursor-help aria-disabled:opacity-75"
            onClick={() => extend(dir)}><Plus className="size-3.5 text-card-foreground" aria-hidden="true"/></button>
        </ViewportTooltip>
      </div>;
    })}
  </div>;
}
