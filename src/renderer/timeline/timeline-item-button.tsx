import { useRef, useState, type KeyboardEvent, type ComponentPropsWithRef } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Crosshair, Eye, EyeOff, Trash2 } from 'lucide-react';
import { TimelineDeleteIcon } from './timeline-icons';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function handleTimelineDelete(event: KeyboardEvent, locked: boolean, remove: () => void) {
  if (event.key !== 'Delete' && event.key !== 'Backspace') return;
  event.preventDefault();
  event.stopPropagation();
  if (!locked && !event.repeat && !event.nativeEvent.isComposing && !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) remove();
}

type TimelineButtonProps = Omit<ComponentPropsWithRef<'button'>, 'title'> & { tooltip: string };

export function TimelineButton({ tooltip, type = 'button', 'aria-label': label = tooltip, ...props }: TimelineButtonProps) {
  return <ViewportTooltip label={tooltip}>
    <button {...props} type={type} aria-label={label} />
  </ViewportTooltip>;
}

export function TimelineTrackAction({ action, disabled, onClick }: {
  action: 'focus' | 'delete' | 'hide' | 'show';
  disabled: boolean;
  onClick(): void;
}) {
  const { t } = useLanguage();
  const Icon = { focus: Crosshair, delete: Trash2, hide: EyeOff, show: Eye }[action];
  const tooltip = { focus: 'timeline.focusTrack', delete: 'assets.delete', hide: 'viewport.hideObject', show: 'viewport.showObject' } as const;
  return <TimelineButton className="timeline-row-action" data-track-action={action}
    tooltip={t(tooltip[action])} disabled={disabled} onClick={onClick}>
    <Icon aria-hidden="true" />
  </TimelineButton>;
}

type Props = Omit<TimelineButtonProps, 'ref'> & {
  locked: boolean;
  deleteLabel: string;
  locate?(): void;
  menuItems?(): { label: string; disabled: boolean; run(): void }[];
  selectForMenu(): void;
  remove(): void;
};

export function TimelineItemButton({ locate, locked, deleteLabel, selectForMenu, remove, menuItems, ...button }: Props) {
  const { t } = useLanguage();
  const trigger = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ getBoundingClientRect(): DOMRect }>();

  return <>
    <TimelineButton {...button} ref={trigger} aria-haspopup="menu" data-menu-open={!!anchor}
      onContextMenu={event => {
        event.preventDefault();
        if (locked) return;
        const target = event.currentTarget;
        target.focus({ preventScroll: true });
        selectForMenu();
        const point = DOMRect.fromRect({ x: event.clientX, y: event.clientY });
        setAnchor(point.x || point.y ? { getBoundingClientRect: () => point } : target);
      }} />
    {anchor && <Menu.Root defaultOpen onOpenChange={open => { if (!open) setAnchor(undefined); }}>
      <Menu.Portal>
        <Menu.Positioner anchor={anchor} align="start" className="z-50">
          <Menu.Popup finalFocus={trigger} className="min-w-36 rounded-xl border bg-popover p-1 shadow-md outline-none">
            {locate && <Menu.Item disabled={locked} onClick={locate}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none data-highlighted:bg-accent">
              <Crosshair size={14}/>{t('timeline.locate')}
            </Menu.Item>}
            {menuItems?.().map(item => <Menu.Item key={item.label} disabled={locked || item.disabled} onClick={item.run}
              className="cursor-pointer rounded-lg px-3 py-2 text-sm outline-none data-highlighted:bg-accent data-disabled:opacity-50">
              {item.label}
            </Menu.Item>)}
            <Menu.Item disabled={locked} onClick={remove}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-destructive outline-none data-highlighted:bg-destructive/10 data-disabled:opacity-50">
              <TimelineDeleteIcon />{deleteLabel}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>}
  </>;
}
