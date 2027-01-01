import type { Entity } from 'playcanvas';
import type { ProjectedLabel } from './label-visibility';
import './model-labels.css';

export interface ModelLabelActions<T = Entity> {
  selected(): T | undefined;
  isHovered?(entity: T): boolean;
  isSelected?(entity: T): boolean;
  select(entity: T): void;
}

export function modelLabels<T>(canvas: HTMLCanvasElement, actions: ModelLabelActions<T>) {
  const layer = document.createElement('div');
  layer.className = 'model-label-layer';
  canvas.after(layer);
  const buttons = new Map<T, HTMLButtonElement>();
  function add(entity: T) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'model-name-label';
    button.onclick = event => {
      event.stopPropagation();
      actions.select(entity);
    };
    layer.append(button);
    buttons.set(entity, button);
    return button;
  }

  return {
    contains(target: Element) {
      return layer.contains(target) && !target.closest('[inert]');
    },
    render(visible: Set<ProjectedLabel & { entity: T; name: string }>, interactive: boolean) {
      const shown = new Set<T>();
      layer.toggleAttribute('inert', !interactive);
      for (const model of visible) {
        shown.add(model.entity);
        const button = buttons.get(model.entity) ?? add(model.entity);
        if (button.textContent !== model.name) button.textContent = model.name;
        button.style.transform = `translate(${model.x - model.width / 2}px, ${model.y - model.height}px)`;
        button.style.width = model.width + 'px';
        button.dataset.hovered = String(!!actions.isHovered?.(model.entity));
        button.setAttribute('aria-pressed', String(actions.isSelected?.(model.entity) || model.selected));
      }
      for (const [entity, button] of buttons) {
        if (shown.has(entity)) continue;
        button.remove();
        buttons.delete(entity);
      }
    },
    clear() {
      layer.replaceChildren();
      buttons.clear();
    },
    destroy() {
      layer.remove();
      buttons.clear();
    }
  };
}
