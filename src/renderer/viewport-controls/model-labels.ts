import type { Entity } from 'playcanvas';
import type { ProjectedLabel } from './label-visibility';
import './model-labels.css';

export interface ModelLabelActions {
  selected(): Entity | undefined;
  isSelected?(entity: Entity): boolean;
  select(entity: Entity): void;
}

export function modelLabels(canvas: HTMLCanvasElement, actions: ModelLabelActions) {
  const layer = document.createElement('div');
  layer.className = 'model-label-layer';
  canvas.after(layer);
  const buttons = new Map<Entity, HTMLButtonElement>();
  function add(entity: Entity) {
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
    render(visible: Set<ProjectedLabel & { entity: Entity; name: string }>, interactive: boolean) {
      const shown = new Set<Entity>();
      layer.toggleAttribute('inert', !interactive);
      for (const model of visible) {
        shown.add(model.entity);
        const button = buttons.get(model.entity) ?? add(model.entity);
        if (button.textContent !== model.name) button.textContent = model.name;
        button.style.transform = `translate(${model.x - model.width / 2}px, ${model.y - model.height}px)`;
        button.style.width = model.width + 'px';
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
