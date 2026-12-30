import { FixedShotIcon, MotionShotIcon } from './camera-shot-icons';
import { useRef, type RefObject } from 'react';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from './viewport-tooltip';

export function CameraShotToolbar({ menu, disabled, addFixed, addMotion }: {
  menu: RefObject<HTMLDivElement | null>; disabled: boolean; addFixed(): void; addMotion(): void;
}) {
  const { t } = useLanguage();
  const drag = useRef<{ x: number; y: number; left: number; top: number }>(undefined);
  return <div ref={menu} className="object-toolbar camera-shot-toolbar rounded-full border border-border bg-card py-0.5 pr-[7px] text-card-foreground shadow-sm"
    role="toolbar" aria-label={t('timeline.cameras')}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <ViewportTooltip label={t('viewport.dragMenu')}>
      <span className="object-toolbar-grip grid w-[11px] place-items-center self-stretch rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" onPointerDown={event => {
        const bar = menu.current;
        if (!bar || !event.isPrimary || event.button !== 0) return;
        drag.current = { x: event.clientX, y: event.clientY, left: bar.offsetLeft, top: bar.offsetTop };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }} onPointerMove={event => {
        const bar = menu.current, from = drag.current;
        const canvas = bar?.offsetParent?.querySelector('canvas');
        if (!bar || !from || !canvas || !(bar.offsetParent instanceof HTMLElement)) return;
        const bounds = canvas.getBoundingClientRect(), parent = bar.offsetParent.getBoundingClientRect();
        const x = bounds.left - parent.left, y = bounds.top - parent.top;
        bar.style.left = Math.max(x + 4, Math.min(x + bounds.width - bar.offsetWidth - 4, from.left + event.clientX - from.x)) + 'px';
        bar.style.top = Math.max(y + 4, Math.min(y + bounds.height - bar.offsetHeight - 4, from.top + event.clientY - from.y)) + 'px';
        bar.dataset.manual = 'true';
      }} onLostPointerCapture={() => { drag.current = undefined; }}><i className="camera-shot-grip" aria-hidden="true"/></span>
    </ViewportTooltip>
    <ViewportTooltip label={t('camera.addFixedShot')} side="bottom">
      <Button type="button" variant="ghost" size="icon-sm" className="mx-[3px] size-[34px]"
        aria-label={t('camera.addFixedShot')} disabled={disabled} onClick={addFixed}>
        <FixedShotIcon/>
      </Button>
    </ViewportTooltip>
    <ViewportTooltip label={t('camera.addMotionShot')} side="bottom">
      <Button type="button" variant="ghost" size="icon-sm" className="mx-[3px] size-[34px]"
        aria-label={t('camera.addMotionShot')} disabled={disabled} onClick={addMotion}>
        <MotionShotIcon/>
      </Button>
    </ViewportTooltip>
  </div>;
}
