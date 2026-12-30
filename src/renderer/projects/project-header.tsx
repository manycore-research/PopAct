import { useEffect, type ReactNode } from 'react';
import type { DisplayedProject } from '../../shared/project';
import { Button } from '../components/ui/button';
import { ProjectTypeLabel } from './project-type-label';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { ShortcutPanel } from '../components/shortcut-panel';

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

export function ProjectHeader({ project, projectMenu, hidden, locked, inert, restore, agentControl, children }: {
  project: DisplayedProject; projectMenu: ReactNode; hidden?: boolean; locked: boolean; inert: boolean;
  restore(action: HistoryAction): void; agentControl: ReactNode; children: ReactNode;
}) {
  const { t } = useLanguage();
  const canUndo = !locked && !!project.history?.canUndo;
  const canRedo = !locked && !!project.history?.canRedo;
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const action = historyShortcut(event);
      if (!action) return;
      event.preventDefault();
      if (action === 'undo' ? canUndo : canRedo) restore(action);
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [canUndo, canRedo, restore]);

  return <header hidden={hidden} className="flex shrink-0 items-center border-b border-border bg-card p-[8px] text-card-foreground">
    <div className="contents" inert={inert}>
      {projectMenu}
      <span className="ml-1.5 min-w-0"><ProjectTypeLabel project={project} /></span>
      <span aria-hidden="true" className="vertical-divider mx-3" />
    </div>
    <div className="flex min-w-0 items-center gap-2">
      {agentControl}
      <span aria-hidden="true" className="vertical-divider shrink-0" />
      <div className="flex shrink-0 items-center gap-0.5" inert={inert}>
        {(['undo', 'redo'] as const).map(action => {
          const undo = action === 'undo';
          const label = t(undo ? 'history.undo' : 'history.redo');
          return <ViewportTooltip key={action} label={shortcuts[action] + ' · ' + label} delayMs={0}>
            <span className="inline-flex">
              <Button type="button" variant="ghost" size="icon-sm" className="rounded-[999px] disabled:opacity-40"
                aria-label={label} aria-keyshortcuts={undo ? modifier + '+Z' : modifier + '+Shift+Z' + (mac ? '' : ' Control+Y')}
                disabled={undo ? !canUndo : !canRedo} onClick={() => restore(action)}>
                <svg aria-hidden="true" className={undo ? 'size-4' : 'size-4 -scale-x-100'} viewBox="0 0 16 16"
                  fill="none" stroke="currentColor" strokeWidth="1.333" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4.667 3.333 2 6l2.667 2.667M2 6h9a3 3 0 0 1 0 6H8" />
                </svg>
              </Button>
            </span>
          </ViewportTooltip>;
        })}
      </div>
    </div>
    <div className="ml-auto flex min-w-0 shrink-0 items-center gap-2 pl-3" inert={inert}>
      <ShortcutPanel />
      {children}
    </div>
  </header>;
}
