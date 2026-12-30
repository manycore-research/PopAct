import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Menu } from '@base-ui/react/menu';
import { editableGap } from '../../shared/clip-edit';
import { isTemplateShot, type ShotRange } from '../../shared/cinematography';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function TimelineGap({ start, end, detaches = false, scale, fill }: { start: number; end: number; detaches?: boolean; scale: number; fill(): void }) {
  const { t } = useLanguage();
  const region = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [pointer, setPointer] = useState<number>();
  const [anchor, setAnchor] = useState<{ getBoundingClientRect(): DOMRect }>();
  const width = (end - start) * scale / 1000;
  const center = width < 24 ? width / 2 : Math.max(12, Math.min(width - 12, pointer ?? width / 2));
  useEffect(() => {
    if (!anchor) return;
    const cancel = () => setAnchor(undefined);
    const scroll = region.current?.closest('.timeline-scroll');
    scroll?.addEventListener('scroll', cancel);
    window.addEventListener('blur', cancel);
    return () => { scroll?.removeEventListener('scroll', cancel); window.removeEventListener('blur', cancel); };
  }, [anchor]);
  return <div ref={region} className="timeline-gap-region" style={{ left: start * scale / 1000, width }}
    onPointerMove={e => setPointer(e.clientX - e.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setPointer(undefined)}
    onContextMenu={e => {
      e.preventDefault();
      e.stopPropagation();
      const point = DOMRect.fromRect({ x: e.clientX, y: e.clientY });
      setAnchor(point.x || point.y ? { getBoundingClientRect: () => point } : button.current ?? undefined);
    }}>
    <ViewportTooltip label={t('timeline.fillGap')}>
      <Button ref={button} size="icon-xs" variant="secondary" className="timeline-gap rounded-full border border-border shadow-sm"
        type="button" style={{ left: center }} aria-haspopup="menu" aria-label={t('timeline.fillGap')} onClick={fill}><span aria-hidden="true">＋</span></Button>
    </ViewportTooltip>
    {anchor && <Menu.Root defaultOpen modal={false} onOpenChange={open => { if (!open) setAnchor(undefined); }}>
      <Menu.Portal><Menu.Positioner anchor={anchor} align="start" className="z-50">
        <Menu.Popup finalFocus={button} className="camera-edit-menu max-w-60" aria-label={t('timeline.fillGap')}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setAnchor(undefined); }}>
          <Menu.Item onClick={fill}><span>{t('timeline.fillGap')}
            {detaches && <small className="block text-muted-foreground">{t('timeline.gapDetachHint')}</small>}
          </span></Menu.Item>
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.Root>}
  </div>;
}

export function TimelineGapLane({ track, scale, locked, fill, children, ...events }: ComponentProps<'div'> & {
  track: ShotRange[]; scale: number; locked: boolean; fill(left: ShotRange, right: ShotRange): void;
}) {
  return <div {...events} className="timeline-drop-lane">{children}
    {!locked && track.map((left, i) => {
      const right = track[i + 1];
      return editableGap(left, right) && <TimelineGap key={JSON.stringify([left.shot.id, right.shot.id])}
        start={left.end} end={right.start} detaches={isTemplateShot(left.shot) || isTemplateShot(right.shot)} scale={scale} fill={() => fill(left, right)}/>;
    })}
  </div>;
}
