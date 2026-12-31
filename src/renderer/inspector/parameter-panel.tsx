import { ObjectPreviewContext } from '../preview/object-preview';
import type { CameraPort } from '../preview/shot-preview';
import { useId, useState, type ReactElement } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../components/ui/button';
import type { Message } from '../i18n/locale';
import { InspectorLockReason } from './inspector-disabled-hint';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function ParameterPanel({ children, objects, generating, lockReason, inspectObject }: {
  objects(active: boolean): ReactElement; generating: boolean;
  children: ReactElement | null; lockReason?: Message; inspectObject?: CameraPort['inspectObject'];
}) {
  const { t } = useLanguage();
  const [collapsed, setCollapsed] = useState(false);
  const [preferredTab, setTab] = useState<'objects' | 'properties'>('objects');
  const tab = generating ? 'objects' : preferredTab;
  const contentId = useId();
  const toggleLabel = collapsed ? t('inspector.expand') : t('inspector.collapse');

  return <div className="parameter-panel" data-generating={generating || undefined} data-collapsed={collapsed || undefined}>
    <ViewportTooltip label={toggleLabel}>
      <Button className="parameter-panel-toggle" variant="ghost" size="icon-xs"
        aria-controls={contentId} aria-expanded={!collapsed}
        aria-label={toggleLabel} onClick={() => setCollapsed(value => !value)}>
        {collapsed ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </Button>
    </ViewportTooltip>
    <div className="parameter-panel-content" id={contentId} inert={collapsed}>
      <nav className="scene-panel-tabs" aria-label={t('inspector.panel')}>
        <Button variant="ghost" size="sm" aria-pressed={tab === 'objects'} onClick={() => setTab('objects')}>{t('objectList.tab')}</Button>
        <Button variant="ghost" size="sm" disabled={generating} aria-pressed={tab === 'properties'} onClick={() => setTab('properties')}>{t('objectList.properties')}</Button>
      </nav>
      <div hidden={tab !== 'objects'} className="scene-panel-body">{objects(!collapsed && tab === 'objects')}</div>
      {tab === 'properties' && <div className="scene-panel-body"><InspectorLockReason.Provider value={lockReason}>
        <ObjectPreviewContext.Provider value={collapsed ? undefined : inspectObject}>
          {children ?? <aside className="camera-inspector" aria-label={t('inspector.panel')}>
            <header>{t('inspector.panel')}</header>
            <p className="text-sm text-muted-foreground">{t('inspector.selectObjectHint')}</p>
          </aside>}
        </ObjectPreviewContext.Provider>
      </InspectorLockReason.Provider></div>}
    </div>
  </div>;
}
