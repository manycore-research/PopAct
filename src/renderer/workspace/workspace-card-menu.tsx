import { useRef, useState } from 'react';
import { EllipsisVerticalIcon, type LucideIcon } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

interface CardAction {
  label: string;
  icon: LucideIcon;
  destructive?: boolean;
  onSelect(trigger: HTMLButtonElement): void;
}

export function WorkspaceCardMenu({ name, actions }: { name: string; actions: readonly CardAction[] }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return <Popover open={open} onOpenChange={setOpen}>
    <ViewportTooltip label={t('assets.moreActions')} disabled={open}>
      <PopoverTrigger ref={trigger} openOnHover delay={100} closeDelay={200}
        render={<Button type="button" variant="outline" size="icon" />}
        className="workspace-card-more" aria-label={t('assets.moreActionsFor', { name })}>
        <EllipsisVerticalIcon aria-hidden="true" />
      </PopoverTrigger>
    </ViewportTooltip>
    <PopoverContent side="top" align="end"
      className="w-fit min-w-32 gap-[2px] rounded-lg p-1 [&>[data-slot=button]]:rounded-[calc(var(--radius-lg)-4px)]">
      {actions.map(({ label, icon: Icon, destructive, onSelect }) =>
        <Button key={label} type="button" variant="ghost" size="sm"
          className={'w-full justify-start' + (destructive ? ' text-destructive hover:text-destructive' : '')}
          onClick={() => {
            setOpen(false);
            if (trigger.current) onSelect(trigger.current);
          }}>
          <Icon aria-hidden="true" />{label}
        </Button>)}
    </PopoverContent>
  </Popover>;
}
