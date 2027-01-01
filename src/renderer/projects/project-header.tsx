import { Menu, Redo2, Undo2 } from 'lucide-react';
import { InlineProjectName } from './inline-project-name';
import { Popover, PopoverTrigger, PopoverContent } from '../components/ui/popover';
import { useEffect, type ReactNode } from 'react';
import type { DisplayedProject } from '../../shared/project';
import { Button } from '../components/ui/button';
import type { Message } from '../i18n/locale';
import { ProjectTypeLabel } from './project-type-label';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

type HistoryAction = 'undo' | 'redo';
const mac = navigator.platform.startsWith('Mac');
const modifier = mac ? 'Meta' : 'Control';
const shortcuts = mac ? { undo: '⌘Z', redo: '⇧⌘Z' } : { undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z / Ctrl+Y' };

function historyShortcut(event: KeyboardEvent): HistoryAction | undefined {
  if (event.defaultPrevented || event.isComposing || event.altKey ||
      (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return;
  if (event.target instanceof Element && event.target.closest(
    'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="dialog"],[role="menu"],[aria-modal="true"]'
  )) return;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (!mac && key === 'y' && !event.shiftKey) return 'redo';
}

export function ProjectHeader({ project, projectMenu, hidden, locked, inert, restore: restoreProject, localHistory, shortcutsControl, aspect, tools, children }: {
  project: DisplayedProject; projectMenu: ReactNode; hidden?: boolean; locked: boolean; inert: boolean;
  localHistory?: { undo?: Message; redo?: Message; canUndo: boolean; canRedo: boolean; restore(action: HistoryAction): void };
  restore(action: HistoryAction): void; shortcutsControl?: ReactNode; aspect: ReactNode; tools?: ReactNode; children: ReactNode;
}) {
  const { t } = useLanguage();
  const file = t('project.fileMenu');
  const restore = localHistory?.restore ?? restoreProject;
  const canUndo = localHistory?.canUndo ?? (!locked && !!project.history?.canUndo);
  const canRedo = localHistory?.canRedo ?? (!locked && !!project.history?.canRedo);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const action = historyShortcut(event);
      if (!action || inert || hidden) return;
      event.preventDefault();
      if (action === 'undo' ? canUndo : canRedo) restore(action);
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [canUndo, canRedo, restore, inert, hidden]);

  return <header hidden={hidden} className="workspace-header grid shrink-0 items-center gap-y-1 border-b border-border bg-card p-[8px] text-card-foreground">
    <div className="flex min-w-0 items-center">
    <div className="contents" inert={inert}>
      <Popover>
        <ViewportTooltip label={file}>
          <PopoverTrigger render={<Button size="icon-sm" variant="ghost" disabled={inert} aria-label={file}/>}>
            <Menu/>
          </PopoverTrigger>
        </ViewportTooltip>
        <PopoverContent align="start" className="w-60 max-w-[calc(100vw-1rem)] gap-1 rounded-xl p-1.5">
          {projectMenu}
        </PopoverContent>
      </Popover>
      <h1 className="mx-1 min-w-0 max-w-56">
        <InlineProjectName project={project} disabled={locked} placement="header"/>
      </h1>
      <div className="workspace-header-group">{aspect}</div>
      <span className="ml-1.5 min-w-0"><ProjectTypeLabel project={project} hint /></span>
    </div>
    <div inert={inert && !localHistory} className="workspace-header-group pr-1 before:mr-1">
      {(['undo', 'redo'] as const).map(action => {
        const undo = action === 'undo';
        const Icon = undo ? Undo2 : Redo2;
        const label = t(undo ? 'history.undo' : 'history.redo') + ' · ' +
          t(localHistory ? localHistory[action] ?? 'preview.filmPreview' : 'preview.sceneEdit');
        return <ViewportTooltip key={action} label={label + ' · ' + shortcuts[action]} delayMs={0}>
          <span className="inline-flex">
            <Button type="button" variant="ghost" size="icon-sm" className="disabled:opacity-40"
              aria-label={label} aria-keyshortcuts={undo ? modifier + '+Z' : modifier + '+Shift+Z' + (mac ? '' : ' Control+Y')}
              disabled={undo ? !canUndo : !canRedo} onClick={() => restore(action)}>
              <Icon aria-hidden="true"/>
            </Button>
          </span>
        </ViewportTooltip>;
      })}
      {shortcutsControl}
    </div>
    </div>
    <div className="justify-self-center empty:hidden">{tools}</div>
    <div className="ml-auto flex min-w-0 shrink-0 items-center gap-2 pl-3" inert={inert}>
      {children}
    </div>
  </header>;
}
