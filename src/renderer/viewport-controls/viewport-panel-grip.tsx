import { useRef } from 'react';
import { useLanguage } from '../i18n/language';
import { startViewportPanelDrag } from './viewport-panel-position';
import { ViewportTooltip } from './viewport-tooltip';

export function ViewportPanelGrip() {
  const { t } = useLanguage();
  const drag = useRef<{ id: number; move: NonNullable<ReturnType<typeof startViewportPanelDrag>> }>(undefined);
  return <ViewportTooltip label={t('viewport.dragMenu')}>
    <span className="object-toolbar-grip grid w-4 shrink-0 place-items-center self-stretch rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const panel = event.currentTarget.closest<HTMLElement>('[data-draggable-viewport-panel]');
        const move = panel && startViewportPanelDrag(panel, { x: event.clientX, y: event.clientY });
        if (!move) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, move };
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active?.id === event.pointerId) active.move({ x: event.clientX, y: event.clientY });
      }}
      onLostPointerCapture={event => {
        if (drag.current?.id === event.pointerId) drag.current = undefined;
      }}>
      <i className="camera-shot-grip" aria-hidden="true"/>
    </span>
  </ViewportTooltip>;
}
