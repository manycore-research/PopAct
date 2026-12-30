import { ObjectPreviewContext } from '../preview/object-preview';
import type { CameraPort } from '../preview/shot-preview';
import { useId, useLayoutEffect, useState, type ReactElement } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../components/ui/button';
import type { Message } from '../i18n/locale';
import { InspectorLockReason } from './inspector-disabled-hint';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function ParameterPanel({ children, lockReason, inspectObject }: {
  children: ReactElement | null; lockReason?: Message; inspectObject?: CameraPort['inspectObject'];
}) {
  const { t } = useLanguage();
  const empty = children === null;
  const [collapsed, setCollapsed] = useState(empty);
  useLayoutEffect(() => setCollapsed(empty), [empty]);
  const contentId = useId();
  const toggleLabel = collapsed ? t('inspector.expand') : t('inspector.collapse');

  return <div className="parameter-panel" data-collapsed={collapsed || undefined}>
    <ViewportTooltip label={toggleLabel}>
      <Button className="parameter-panel-toggle" variant="ghost" size="icon-xs"
        aria-controls={contentId} aria-expanded={!collapsed}
        aria-label={toggleLabel} onClick={() => setCollapsed(value => !value)}>
        {collapsed ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </Button>
    </ViewportTooltip>
    <div className="parameter-panel-content" id={contentId} inert={collapsed}>
      <InspectorLockReason.Provider value={lockReason}>
        <ObjectPreviewContext.Provider value={collapsed ? undefined : inspectObject}>
          {children ?? <aside className="camera-inspector" aria-label={t('inspector.panel')}>
            <header>{t('inspector.panel')}</header>
            <p className="text-sm text-muted-foreground">{t('inspector.selectObjectHint')}</p>
          </aside>}
        </ObjectPreviewContext.Provider>
      </InspectorLockReason.Provider>
    </div>
  </div>;
}
