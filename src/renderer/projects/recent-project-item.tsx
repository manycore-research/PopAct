import { useRef, useState } from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { Tooltip } from '@base-ui/react/tooltip';
import { Trash2Icon } from 'lucide-react';
import { projectNameLabel, type ProjectSummary } from '../../shared/project';
import { DeleteProjectDialog } from './delete-project-dialog';
import { SidebarMenuButton, SidebarMenuItem } from '../components/ui/sidebar';
import { useLanguage } from '../i18n/language';
import { projectDisplayName } from './project-display';

interface RecentProjectItemProps {
  project: ProjectSummary;
  active: boolean;
  onOpen: (project: ProjectSummary) => void;
  onDelete: (id: string) => Promise<void>;
}

export function RecentProjectItem({ project, active, onOpen, onDelete }: RecentProjectItemProps) {
  const { t } = useLanguage();
  const name = projectDisplayName(project, t);
  const visibleName = projectNameLabel(name);
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = useRef<HTMLSpanElement>(null);

  return <SidebarMenuItem>
    <ContextMenu.Root>
      <Tooltip.Root onOpenChange={(open, details) => {
        const text = label.current;
        if (open && visibleName === name && text && text.scrollWidth <= text.clientWidth) details.cancel();
      }}>
        <ContextMenu.Trigger render={<Tooltip.Trigger delay={0} render={
          <SidebarMenuButton ref={trigger} isActive={active}
            className="text-[13px] text-sidebar-foreground/75 data-active:text-sidebar-foreground/90"
            aria-haspopup="menu" onClick={() => onOpen(project)} />
        } />}>
          <span ref={label}>{visibleName}</span>
        </ContextMenu.Trigger>
        <Tooltip.Portal>
          <Tooltip.Positioner side="right" align="center" sideOffset={5} className="z-50">
            <Tooltip.Popup className="max-w-[min(24rem,calc(100vw-1rem))] rounded-md bg-foreground px-3 py-2 text-xs wrap-anywhere text-background">{name}</Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50">
          <ContextMenu.Popup className="min-w-36 rounded-xl border bg-popover p-1 shadow-md outline-none"
            finalFocus={confirming ? false : trigger}>
            <ContextMenu.Item className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-destructive outline-none data-highlighted:bg-destructive/10"
              onClick={() => setConfirming(true)}>
              <Trash2Icon aria-hidden="true" className="size-4" />{t('projects.delete')}
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
    {confirming && <DeleteProjectDialog projects={[project]} trigger={trigger.current}
      onClose={() => setConfirming(false)} onDelete={onDelete} />}
  </SidebarMenuItem>;
}
