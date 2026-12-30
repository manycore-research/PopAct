import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { PlusIcon, XIcon } from 'lucide-react';
import { useLanguage } from '../i18n/language';
import { projectDisplayName } from '../projects/project-display';
import { navigation } from './sidebar';
import { pageLabels, type StudioPage } from '../../shared/navigation';
import { projectNameLabel } from '../../shared/project';
import type { WorkspaceTab } from '../../shared/workspace-tabs';

interface Props {
  page: StudioPage;
  tabs: WorkspaceTab[];
  active: string | null;
  onSelect: (tab?: WorkspaceTab) => void;
  onClose: (tab: WorkspaceTab) => void;
  onNew: () => void;
}

export function WindowTabs({ page, tabs, active, onSelect, onClose, onNew }: Props) {
  const { t } = useLanguage();
  const strip = useRef<HTMLDivElement>(null);
  const Icon = navigation.find(item => item.page === page)!.icon;
  useLayoutEffect(() => {
    strip.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  return createPortal(<nav className="window-tab-bar" aria-label={t('tabs.title')}>
    <button type="button" className="window-tab-icon pinned-tab" aria-label={t(pageLabels[page])} title={t(pageLabels[page])}
      aria-current={active === null ? 'page' : undefined} onClick={() => onSelect()}><Icon size={16} /></button>
    <div className="window-project-tabs" ref={strip} onWheel={event => {
      if (!event.deltaX && !event.shiftKey && !event.ctrlKey) event.currentTarget.scrollLeft += event.deltaY;
    }}>
      {tabs.map(tab => {
        const name = tab.project ? projectDisplayName(tab.project, t) : t('tabs.newProject');
        return <div className="window-project-tab" key={tab.key} data-active={active === tab.key || undefined}
          onAuxClick={event => { if (event.button === 1) { event.preventDefault(); onClose(tab); } }}>
          <button type="button" className="window-tab-name" title={name}
            aria-current={active === tab.key ? 'page' : undefined} onClick={() => onSelect(tab)}>
            {projectNameLabel(name)}
          </button>
          <button type="button" className="window-tab-close" aria-label={t('tabs.closeNamed', { name })}
            onClick={() => onClose(tab)}><XIcon size={12} /></button>
        </div>;
      })}
    </div>
    <button type="button" className="window-tab-icon" aria-label={t('tabs.new')} title={t('tabs.new')}
      onClick={onNew}><PlusIcon size={16} /></button>
  </nav>, document.getElementById('window-tabs')!);
}
