import { ObjectPreviewContext } from '../preview/object-preview';
import type { CameraPort } from '../preview/shot-preview';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { PanelRightClose, PanelRightOpen, Pin } from 'lucide-react';
import { Button } from '../components/ui/button';
import { ScrollArea } from '../components/ui/scroll-area';
import type { Message } from '../i18n/locale';
import { InspectorLockReason } from './inspector-disabled-hint';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { parameterPanelOpen } from './parameter-panel-state';

type PanelChrome = {
  pinned: boolean;
  setPinned(value: boolean): void;
  open: boolean;
  panelId: string;
  togglePanel(): void;
};
const PanelChromeContext = createContext<PanelChrome | null>(null);

function PanelPinButton() {
  const panel = useContext(PanelChromeContext);
  const { t } = useLanguage();
  if (!panel) return null;
  const label = t(panel.pinned ? 'inspector.unpin' : 'inspector.pin');
  return <ViewportTooltip label={label}>
    <Button type="button" variant="ghost" size="icon-xs" className="size-7"
      aria-label={label} aria-pressed={panel.pinned} onClick={() => panel.setPinned(!panel.pinned)}>
      <Pin aria-hidden="true" fill={panel.pinned ? 'currentColor' : 'none'}/>
    </Button>
  </ViewportTooltip>;
}

function PanelToggleButton({ floating = false }: { floating?: boolean }) {
  const panel = useContext(PanelChromeContext);
  const { t } = useLanguage();
  if (!panel) return null;
  const label = t(panel.open ? 'inspector.collapse' : 'inspector.expand');
  const Icon = panel.open ? PanelRightClose : PanelRightOpen;
  return <ViewportTooltip label={label}>
    <Button type="button" variant="ghost" size="icon-xs"
      className={floating
        ? 'size-7 rounded-full'
        : 'size-7 aria-expanded:bg-transparent aria-expanded:hover:bg-muted dark:aria-expanded:hover:bg-muted/50'}
      aria-label={label} aria-controls={panel.panelId} aria-expanded={panel.open} onClick={panel.togglePanel}>
      <Icon aria-hidden="true"/>
    </Button>
  </ViewportTooltip>;
}

function PanelActions() {
  return <span className="flex shrink-0 items-center gap-0.5">
    <PanelPinButton/>
    <PanelToggleButton/>
  </span>;
}

export function ParameterPanel({ children, objects, generating, lockReason, inspectObject, selectionKey = '',
  pinned, setPinned, manualOpen, setManualOpen }: {
  objects(active: boolean): ReactElement; generating: boolean;
  children: ReactElement | null; lockReason?: Message; inspectObject?: CameraPort['inspectObject'];
  selectionKey?: string; pinned: boolean; setPinned(value: boolean): void;
  manualOpen: boolean | null; setManualOpen(value: boolean | null): void;
}) {
  const { t } = useLanguage();
  const [preferredTab, setTab] = useState<'objects' | 'properties'>('objects');
  const tab = generating ? 'objects' : preferredTab;
  const open = parameterPanelOpen(manualOpen, pinned, selectionKey);
  const panelId = useId();
  const previousSelection = useRef(selectionKey);
  const wasGenerating = useRef(generating);
  useEffect(() => {
    if (previousSelection.current === selectionKey) return;
    previousSelection.current = selectionKey;
    setManualOpen(null);
  }, [selectionKey, setManualOpen]);
  useEffect(() => {
    if (generating && !wasGenerating.current) {
      setPinned(true);
      setManualOpen(null);
    }
    wasGenerating.current = generating;
  }, [generating, setPinned, setManualOpen]);
  function togglePanel() {
    if (open) {
      setManualOpen(false);
      setPinned(false);
      return;
    }
    setManualOpen(true);
    if (!generating) setTab(tab);
  }

  return <PanelChromeContext.Provider value={{ pinned, setPinned, open, panelId, togglePanel }}>
    <div
      className="parameter-panel bg-card text-card-foreground shadow-md ring-1 ring-border scheme-light dark:scheme-dark"
      data-generating={generating || undefined} data-collapsed={!open || undefined}>
      {!open && <PanelToggleButton floating/>}
      <div id={panelId} className="parameter-panel-content" hidden={!open} inert={!open}>
        <nav className="scene-panel-tabs" aria-label={t('inspector.panel')}>
          <Button className="flex-1 text-xs" variant="ghost" size="sm" aria-pressed={tab === 'objects'} onClick={() => setTab('objects')}>{t('objectList.tab')}</Button>
          <Button className="flex-1 text-xs" variant="ghost" size="sm" disabled={generating} aria-pressed={tab === 'properties'} onClick={() => setTab('properties')}>{t('objectList.properties')}</Button>
          <PanelActions/>
        </nav>
        <div hidden={tab !== 'objects'} className="scene-panel-body">{objects(open && tab === 'objects')}</div>
        {tab === 'properties' && <ScrollArea className="scene-panel-body"><InspectorLockReason.Provider value={lockReason}>
          <ObjectPreviewContext.Provider value={open ? inspectObject : undefined}>
            {children ?? <aside className="camera-inspector" aria-label={t('inspector.panel')}>
              <header>{t('inspector.panel')}</header>
              <p className="text-sm text-muted-foreground">{t('inspector.selectObjectHint')}</p>
            </aside>}
          </ObjectPreviewContext.Provider>
        </InspectorLockReason.Provider></ScrollArea>}
      </div>
    </div>
  </PanelChromeContext.Provider>;
}
