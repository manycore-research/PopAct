import type { Entity } from 'playcanvas';
import { modelLabels, type ModelLabelActions } from '../../viewport-controls/model-labels';
import { getVisibleLabels } from '../../viewport-controls/label-visibility';
import { cameraPalette } from '../../../shared/camera-palette';
import type { CameraGuide } from './camera-guides';
import type { GuidePoint } from './camera-guide-edit';
import { motionGuideColors } from './motion-guide-colors';

type Position = { x: number; y: number };
type Rect = { left: number; top: number; width: number; height: number };

export function cameraGuideLabels(canvas: HTMLCanvasElement, pressCamera: (id: string, event: PointerEvent) => void,
  actions?: ModelLabelActions<Entity | string>) {
  const overlay = document.createElement('canvas');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  canvas.after(overlay);
  const names = actions && modelLabels(canvas, actions);
  const cameraLayer = document.createElement('div');
  cameraLayer.className = 'camera-name-layer';
  overlay.after(cameraLayer);
  const cameraButtons = new Map<string, HTMLButtonElement>();
  const modelWidths = new Map<Entity | string, { name: string; width: number }>();
  const visibleModels = new Set<Entity | string>();
  const visibleCameras = new Set<string>();
  let menu: HTMLDivElement | undefined;
  let dismiss: AbortController | undefined;
  function closeMenu() {
    dismiss?.abort();
    menu?.remove();
    menu = undefined;
  }
  const ctx = overlay.getContext('2d')!;
  const icon = new Path2D(
    'M7 1.5a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M7 4.2a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6 M16 1.5a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M16 4.2a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6 M21 12.5l7-3v12l-7-3z'
  );
  icon.roundRect(2, 9, 19, 13, 2.5);
  function label(text: string, x: number, bottom: number, background: string, color: string, border?: string) {
    ctx.font = '600 12px system-ui';
    const width = ctx.measureText(text).width + 14;
    ctx.fillStyle = background;
    ctx.beginPath();
    ctx.roundRect(x - width / 2, bottom - 23, width, 23, border ? 11.5 : 5);
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, bottom - 11);
  }
  function readTheme() {
    const style = getComputedStyle(canvas);
    return {
      card: style.getPropertyValue('--card'), text: style.getPropertyValue('--card-foreground'),
      muted: style.getPropertyValue('--muted'),
      border: style.getPropertyValue('--border'), ring: style.getPropertyValue('--ring'),
      tooltip: style.getPropertyValue('--foreground'), tooltipText: style.getPropertyValue('--background')
    };
  }
  let palette: ReturnType<typeof readTheme> | undefined;
  let dark: boolean | undefined;
  function theme() { return palette ??= readTheme(); }
  let previousRatio = 0;
  return {
    containsModelLabel: (target: Element) => names?.contains(target) ?? false,
    begin(redraw: boolean) {
      visibleCameras.clear();
      const isDark = !!canvas.closest('.dark');
      if (isDark !== dark) {
        dark = isDark;
        palette = undefined;
        redraw = true;
      }
      const ratio = Math.min(devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (overlay.width !== width || overlay.height !== height) {
        redraw = true;
        overlay.width = width;
        overlay.height = height;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      redraw ||= previousRatio !== ratio;
      previousRatio = ratio;
      if (redraw) ctx.clearRect(0, 0, width / ratio, height / ratio);
      return redraw;
    },
    clearNames() {
      visibleModels.clear();
      modelWidths.clear();
      names?.clear();
      cameraLayer.replaceChildren();
      cameraButtons.clear();
    },
    models(models: (Position & { entity: Entity | string; name: string; selected: boolean })[], interactive: boolean) {
      ctx.font = '600 12px system-ui';
      if (modelWidths.size > 2 * models.length) modelWidths.clear();
      const candidates = models.map(model => {
        let measured = modelWidths.get(model.entity);
        if (measured?.name !== model.name) {
          measured = { name: model.name, width: ctx.measureText(model.name).width + 14 };
          modelWidths.set(model.entity, measured);
        }
        return { ...model, previouslyVisible: visibleModels.has(model.entity), y: model.y - 4, width: measured.width, height: 23 };
      });
      const visible = getVisibleLabels(candidates, { x: canvas.clientWidth, y: canvas.clientHeight });
      visibleModels.clear();
      for (const model of visible) visibleModels.add(model.entity);
      if (names) return names.render(visible, interactive);
      for (const model of visible)
        label(model.name, model.x, model.y, '#171b20e6', '#ffe3a0');
    },
    camera(guide: CameraGuide, rect: Rect) {
      if (guide.stationLabel) {
        if (!guide.stationAnchor) {
          const colors = theme();
          label(guide.stationLabel, rect.left + rect.width / 2, rect.top - 8,
            colors.card, colors.text, colors.border);
        }
        return;
      }
      visibleCameras.add(guide.id);
      let button = cameraButtons.get(guide.id);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'camera-name-label';
        const id = guide.id;
        button.dataset.refKind = 'camera';
        button.dataset.refId = id;
        button.onpointerdown = event => pressCamera(id, event);
        cameraLayer.append(button);
        cameraButtons.set(guide.id, button);
      }
      const colors = cameraPalette[guide.colorSlot];
      if (button.textContent !== guide.name) button.textContent = guide.name;
      button.style.setProperty('--camera-color', colors.color);
      button.style.transform = `translate(${rect.left + rect.width / 2}px, ${rect.top - 34}px) translateX(-50%)`;
      button.setAttribute('aria-pressed', String(guide.whole));
      button.disabled = !guide.interactive || !guide.selectCamera;
      button.toggleAttribute('data-draggable', guide.interactive && guide.whole && !!guide.body?.change);
      button.onclick = event => { if (event.detail === 0) guide.selectCamera?.(); };
    },
    end() {
      for (const [id, button] of cameraButtons) {
        if (visibleCameras.has(id)) continue;
        button.remove();
        cameraButtons.delete(id);
      }
    },
    point(g: CameraGuide, marker: GuidePoint, p: Position, connection?: Position, hovered = false) {
      const colors = cameraPalette[g.colorSlot];
      const active = marker.active || marker.selected;
      if (connection) {
        ctx.setLineDash(marker.snapToScene ? [6, 4] : []);
        ctx.strokeStyle = colors.color + '8c';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(connection.x, connection.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (marker.insert) {
        this.insert(p, hovered);
      } else if (marker.station && active) {
        ctx.save();
        ctx.translate(p.x - 15, p.y - 12);
        ctx.lineWidth = hovered ? 3 : 1.5;
        ctx.strokeStyle = hovered ? theme().ring : motionGuideColors.active;
        ctx.stroke(icon);
        ctx.fillStyle = motionGuideColors.active;
        ctx.fill(icon, 'evenodd');
        ctx.font = 'bold 9px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = motionGuideColors.stationText;
        ctx.fillText(String(marker.station), 11.5, 16);
        ctx.restore();
      } else if (marker.snapToScene) {
        ctx.save();
        const station = !!g.stationLabel;
        ctx.globalAlpha = hovered ? 1 : station ? 0.85 : 0.55;
        ctx.fillStyle = station ? colors.color : theme().card;
        ctx.strokeStyle = colors.color;
        ctx.lineWidth = hovered ? 2 : 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, station ? 4.5 : 5.5, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
        const radius = marker.station ? (hovered ? 6 : 5) : (marker.selected ? 9 : 8);
        ctx.fillStyle = active ? motionGuideColors.active : motionGuideColors.inactive;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
      const hoverLabel = marker.hoverLabel ?? marker.label;
      if (hovered && hoverLabel && !(marker.selected && marker.station)) {
        const colors = theme();
        label(hoverLabel, p.x, p.y + (marker.insert ? 40 : -17), colors.tooltip, colors.tooltipText);
      }
    },
    placementPath(points: (Position | undefined)[]) {
      ctx.save();
      ctx.strokeStyle = motionGuideColors.active;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const [i, p] of points.entries()) {
        if (!p) continue;
        if (points[i - 1]) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    },
    groundDrop(a: Position, b: Position, color: string) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = color + '8c';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    },
    closeMenu,
    choose(choices: { label: string; select(): void }[], x: number, y: number) {
      closeMenu();
      const element = document.createElement('div');
      menu = element;
      element.className = 'camera-key-choices camera-edit-menu';
      element.setAttribute('role', 'menu');
      for (const choice of choices) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'menuitem');
        button.textContent = choice.label;
        button.onclick = () => { closeMenu(); choice.select(); canvas.focus({preventScroll: true}); };
        element.append(button);
      }
      document.body.append(element);
      element.style.left = Math.max(0, Math.min(x, innerWidth - element.offsetWidth)) + 'px';
      element.style.top = Math.max(0, Math.min(y, innerHeight - element.offsetHeight)) + 'px';
      dismiss = new AbortController();
      window.addEventListener('pointerdown', e => {
        if (!element.contains(e.target as Node)) closeMenu();
      }, { capture: true, signal: dismiss.signal });
      element.querySelector('button')?.focus();
    },
    insert(p: Position, hovered: boolean) {
      const colors = theme();
      ctx.fillStyle = hovered ? colors.muted : colors.card;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = hovered ? colors.ring : colors.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = colors.text;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 4, p.y); ctx.lineTo(p.x + 4, p.y);
      ctx.moveTo(p.x, p.y - 4); ctx.lineTo(p.x, p.y + 4);
      ctx.stroke();
    },
    pointerHint(text: string, x: number, y: number) {
      if (x < 0 || y < 0 || x > canvas.clientWidth || y > canvas.clientHeight) return;
      const colors = theme();
      ctx.font = '600 12px system-ui';
      const halfWidth = (ctx.measureText(text).width + 14) / 2;
      const center = Math.max(halfWidth, Math.min(x, canvas.clientWidth - halfWidth));
      label(text, center, y >= 35 ? y - 12 : y + 35, colors.tooltip, colors.tooltipText);
    },
    delta(lines: string[], x: number, y: number) {
      const colors = theme();
      ctx.fillStyle = colors.card;
      ctx.font = '12px system-ui';
      const width = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 14;
      ctx.beginPath();
      ctx.roundRect(x + 12, y + 14, width, 57, 5);
      ctx.fill();
      ctx.strokeStyle = colors.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = colors.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      lines.forEach((s, i) => ctx.fillText(s, x + 19, y + 25 + i * 17));
    },
    destroy() {
      closeMenu();
      names?.destroy();
      cameraLayer.remove();
      cameraButtons.clear();
      overlay.remove();
    }
  };
}
