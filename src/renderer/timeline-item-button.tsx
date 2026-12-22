import { useRef, useState, type KeyboardEvent, type ComponentPropsWithRef } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Crosshair, Trash2 } from 'lucide-react';
import { TimelineDeleteIcon } from './timeline-icons';
import { useLanguage } from './language';
import { ViewportTooltip } from './viewport-controls/viewport-tooltip';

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
  action: 'focus' | 'delete';
  disabled: boolean;
  onClick(): void;
}) {
  const { t } = useLanguage();
  const deleting = action === 'delete';
  const Icon = deleting ? Trash2 : Crosshair;
  return <TimelineButton className="timeline-row-action" data-track-action={action}
    tooltip={t(deleting ? 'assets.delete' : 'timeline.focusTrack')} disabled={disabled} onClick={onClick}>
    <Icon aria-hidden="true" />
  </TimelineButton>;
}

type Props = Omit<TimelineButtonProps, 'ref'> & {
  locked: boolean;
  deleteLabel: string;
  selectForMenu(): void;
  remove(): void;
};

export function TimelineItemButton({ locked, deleteLabel, selectForMenu, remove, ...button }: Props) {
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
