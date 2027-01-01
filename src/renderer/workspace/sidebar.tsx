import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { pageLabels, sidebarPages, type StudioPage } from '../../shared/navigation';
import { RecentProjectItem } from '../projects/recent-project-item';
import { BuildTaskMenu } from './build-task-menu';
import { AccountMenu } from '../account/account-menu';
import { useLanguage } from '../i18n/language';
import { readPreference, savePreference } from '../lib/preferences';
import { cn } from '../lib/utils';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { BoxesIcon, PanelLeftCloseIcon, FolderOpenIcon, HouseIcon, PinIcon, PlugIcon, PuzzleIcon } from 'lucide-react';
import type { ProjectSummary } from '../../shared/project';
import type { TabProject } from '../../shared/workspace-tabs';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem
} from '../components/ui/sidebar';

const pageIcons = {
  home: HouseIcon, plugins: PuzzleIcon, api: PlugIcon, assets: BoxesIcon, projects: FolderOpenIcon
} satisfies Record<StudioPage, typeof HouseIcon>;
export const navigation = sidebarPages.map(page => ({ page, label: pageLabels[page], icon: pageIcons[page] }));

const minWidth = 56;
const maxWidth = 360;
const minLabelWidth = 144;
const layoutKey = 'studio.sidebar.layout';
const narrowWindow = window.matchMedia('(max-width: 820px)');

interface SidebarLayout {
  width: number;
  expandedWidth: number;
}

function isWidth(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maxWidth;
}

function clampWidth(next: number) {
  return Math.max(minWidth, Math.min(maxWidth, Math.round(next)));
}

function readSidebarLayout(): SidebarLayout | undefined {
  const saved = readPreference(layoutKey);
  if (!saved) return;
  try {
    const layout = JSON.parse(saved);
    if (isWidth(layout?.width, minWidth) && isWidth(layout.expandedWidth, minLabelWidth)) {
      return {
        width: layout.width < minLabelWidth ? layout.expandedWidth : layout.width,
        expandedWidth: layout.expandedWidth
      };
    }
  } catch {
    // An invalid preference falls back to the responsive default.
  }
}

function subscribeWindowSize(notify: () => void) {
  narrowWindow.addEventListener('change', notify);
  return () => narrowWindow.removeEventListener('change', notify);
}

function defaultSidebarWidth() {
  return narrowWindow.matches ? 184 : 216;
}

interface StudioSidebarProps {
  recent: ProjectSummary[];
  current: StudioPage | TabProject;
  onNavigate: (page: StudioPage) => void;
  onOpen: (project: ProjectSummary) => void;
  onDelete: (id: string) => Promise<void>;
}

export function StudioSidebar({ recent, current, onNavigate, onOpen, onDelete }: StudioSidebarProps) {
  const { t } = useLanguage();
  const defaultWidth = useSyncExternalStore(subscribeWindowSize, defaultSidebarWidth);
  const [layout, setLayout] = useState(readSidebarLayout);
  const [dragWidth, setDragWidth] = useState<number>();
  const [editorSidebarExpanded, setEditorSidebarExpanded] = useState(false);
  const sceneOpen = typeof current !== 'string';
  const expandedWidth = layout?.expandedWidth ?? defaultWidth;
  const width = sceneOpen ? (editorSidebarExpanded ? expandedWidth : minWidth) : dragWidth ?? layout?.width ?? defaultWidth;
  const compact = width < minLabelWidth;
  const [preview, setPreview] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const floating = compact && preview && dragWidth === undefined;
  const collapsed = compact && !floating;

  function endPreview() {
    window.clearTimeout(hoverTimer.current);
    setPreview(false);
  }

  useLayoutEffect(() => {
    setPreview(false);
    return () => window.clearTimeout(hoverTimer.current);
  }, [compact, sceneOpen ? current.projectId : current]);
  const logoSize = sceneOpen ? 24 : 28;
  useLayoutEffect(() => {
    if (!sceneOpen) setEditorSidebarExpanded(false);
  }, [sceneOpen]);
  useLayoutEffect(() => {
    const tabs = document.getElementById('window-tabs');
    tabs?.style.setProperty('--studio-sidebar-width', width + 'px');
    return () => { tabs?.style.removeProperty('--studio-sidebar-width'); };
  }, [width]);
  const drag = useRef<{ pointerId: number; offset: number; width: number } | null>(null);
  const toggleLabel = t(compact ? 'navigation.expandSidebar' : 'navigation.collapseSidebar');
  const resizeLabel = t('navigation.resizeSidebar');

  function saveWidth(next: number) {
    const updated = { width: next, expandedWidth: next >= minLabelWidth ? next : expandedWidth };
    setLayout(updated);
    savePreference(layoutKey, JSON.stringify(updated));
  }

  function toggleSidebar() {
    endPreview();
    if (sceneOpen) setEditorSidebarExpanded(compact);
    else saveWidth(compact ? expandedWidth : minWidth);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = width - 16; break;
      case 'ArrowRight': next = width + 16; break;
      case 'Home': next = minWidth; break;
      case 'End': next = maxWidth; break;
      default: return;
    }
    event.preventDefault();
    saveWidth(clampWidth(next));
  }

  const ToggleIcon = floating ? PinIcon : PanelLeftCloseIcon;
  return <div className="relative min-h-0" style={{ width }}>
    <Sidebar id="studio-sidebar" data-collapsed={compact || undefined}
      className={cn('relative', compact && dragWidth === undefined && 'z-30 motion-safe:transition-[width,box-shadow] motion-safe:duration-150',
        floating && 'shadow-xl')}
      style={{ width: floating ? expandedWidth : width }}
      onPointerEnter={event => {
        if (!compact || event.pointerType === 'touch' || event.buttons || drag.current) return;
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = window.setTimeout(() => setPreview(true), 180);
      }}
      onPointerLeave={() => {
        window.clearTimeout(hoverTimer.current);
        if (floating) hoverTimer.current = window.setTimeout(() => setPreview(false), 160);
      }}>
      <SidebarHeader className={sceneOpen ? 'h-13 shrink-0 justify-center px-2 py-0' : 'px-2 py-3'}>
        <ViewportTooltip label={toggleLabel}>
          <SidebarMenuButton aria-label={toggleLabel} aria-expanded={!collapsed} aria-controls="studio-navigation"
            onClick={toggleSidebar} className={cn(sceneOpen ? 'h-11' : 'h-12', collapsed && 'justify-center px-0')}>
            <img src="./brand/popact-logo.png" width={logoSize} height={logoSize} alt="" className="shrink-0 rounded-[8px]" />
            {!collapsed && <>
              <span className="grid min-w-0 flex-1 leading-tight">
                <strong className="truncate font-heading font-semibold">PopAct</strong>
                <small className="truncate text-xs text-sidebar-foreground/70">{t('projects.byLuxReal')}</small>
              </span>
              <ToggleIcon aria-hidden="true" className="text-sidebar-foreground/70" />
            </>}
          </SidebarMenuButton>
        </ViewportTooltip>
      </SidebarHeader>
      <SidebarContent id="studio-navigation" className="gap-2 px-2 py-1">
        <nav aria-label={t('navigation.main')}>
          <SidebarMenu className={sceneOpen ? 'gap-1.5' : undefined}>
            {navigation.map(({ page, label, icon: Icon }) => <SidebarMenuItem key={page}>
              <SidebarMenuButton className={cn('h-11', collapsed && 'justify-center px-0')}
                aria-label={t(label)} title={collapsed ? t(label) : undefined}
                isActive={current === page} onClick={() => onNavigate(page)}>
                <Icon aria-hidden="true" />{!collapsed && <span>{t(label)}</span>}
              </SidebarMenuButton>
            </SidebarMenuItem>)}
          </SidebarMenu>
        </nav>
        {!collapsed && recent.length > 0 && <nav className="pl-6" aria-labelledby="recent-projects">
          <h2 id="recent-projects" className="px-3 py-2 text-[11px] font-medium text-muted-foreground">{t('navigation.recentProjects')}</h2>
          <SidebarMenu>
            {recent.map(project => <RecentProjectItem key={project.projectId} project={project}
              active={typeof current !== 'string' && current.projectId === project.projectId}
              onOpen={onOpen} onDelete={onDelete} />)}
          </SidebarMenu>
        </nav>}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border p-2">
        <AccountMenu collapsed={collapsed} sceneOpen={sceneOpen}
          aboveAvatar={<BuildTaskMenu currentProjectId={sceneOpen ? current.projectId : undefined} />} />
      </SidebarFooter>
      {!sceneOpen && <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={resizeLabel}
        aria-controls="studio-sidebar" aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width}
        title={resizeLabel} className="sidebar-resizer" onKeyDown={resizeWithKeyboard}
        onPointerDown={event => {
          if (drag.current || !event.isPrimary || event.button !== 0) return;
          endPreview();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, offset: event.clientX - (floating ? expandedWidth : width), width };
        }}
        onPointerMove={event => {
          const active = drag.current;
          if (active?.pointerId !== event.pointerId) return;
          active.width = clampWidth(event.clientX - active.offset);
          setDragWidth(active.width);
        }}
        onLostPointerCapture={event => {
          const active = drag.current;
          if (active?.pointerId !== event.pointerId) return;
          if (active.width !== (layout?.width ?? defaultWidth)) saveWidth(active.width);
          drag.current = null;
          setDragWidth(undefined);
        }}
      />}
    </Sidebar>
  </div>;
}
