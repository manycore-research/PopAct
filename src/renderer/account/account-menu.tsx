import { useRef, useState, type ReactNode } from 'react';
import {
  CodeXmlIcon, DownloadIcon, GlobeIcon,
  FolderOpenIcon, InfoIcon, SettingsIcon
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { Label } from '../components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { SidebarMenuButton } from '../components/ui/sidebar';
import { cn } from '../lib/utils';
import { useLanguage } from '../i18n/language';
import { LanguageSelect } from '../i18n/language-select';

import { ClientUpdatePanel, useClientUpdate } from './client-update-panel';
import { VideoDirectorySettings } from '../export/video-directory-settings';

type Panel = 'settings.videoDirectory' | 'updates.versionInfo' | 'updates.check';

const sourceLabels = {
  source: 'updates.sourceRun', 'self-built': 'updates.selfBuilt', official: 'updates.official', unknown: 'updates.unknownSource'
} as const;

function VersionInfo({ details }: { details: string }) {
  const { t } = useLanguage();
  const [copyStatus, setCopyStatus] = useState<'copied' | 'failed'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(details);
      setCopyStatus('copied');
    } catch { setCopyStatus('failed'); }
  }
  return <>
    <DialogDescription className="select-text break-all">{details}</DialogDescription>
    <DialogFooter>
      {copyStatus === 'failed' && <p role="alert">{t('home.copyFailed')}</p>}
      <Button variant="outline" onClick={copy}>{t(copyStatus === 'copied' ? 'assets.copied' : 'updates.copyVersion')}</Button>
    </DialogFooter>
  </>;
}

export function AccountMenu({ collapsed, sceneOpen, aboveAvatar }: {
  collapsed: boolean; sceneOpen?: boolean; aboveAvatar: ReactNode;
}) {
  const { t } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [githubFailed, setGitHubFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { releaseSource = 'unknown', releaseVersion } = window.studio;
  const official = releaseSource === 'official';
  const update = useClientUpdate(official);
  const sourceLabel = t(sourceLabels[releaseSource]);
  const shortVersion = releaseVersion.split('-')[0];
  const targetVersion = update.state.phase === 'ready' ? update.state.version : undefined;
  const targetLabel = targetVersion?.split('-')[0];
  const avatarAlignment = collapsed ? 'justify-center px-0' : 'justify-start px-3';
  const avatarSize = sceneOpen ? 'size-8' : 'size-7';

  function openPanel(next: Panel) {
    setGitHubFailed(false);
    setMenuOpen(false);
    setPanel(next);
  }

  async function openGitHub() {
    setGitHubFailed(false);
    try {
      await window.studio.openGitHub();
      setMenuOpen(false);
    } catch {
      setGitHubFailed(true);
    }
  }

  return <div className="relative">
    <div className={cn('pointer-events-none absolute inset-x-0 -top-2 flex', avatarAlignment)}>
      <div className={cn('relative', avatarSize)}>{aboveAvatar}</div>
    </div>
    <Popover open={menuOpen} onOpenChange={open => { setMenuOpen(open); if (open) setGitHubFailed(false); }}>
      <PopoverTrigger ref={trigger} render={<SidebarMenuButton />} aria-label={t('navigation.settings')}
        title={t('navigation.settings')} className={cn('h-auto py-2', avatarAlignment)}>
        <SettingsIcon aria-hidden="true" className={avatarSize} />
        {!collapsed && <strong>{t('navigation.settings')}</strong>}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} finalFocus={panel ? false : trigger}
        aria-label={t('navigation.settings')}
        className="max-h-(--available-height) w-max max-w-(--available-width) gap-0 overflow-y-auto rounded-2xl p-2">
        <div className="flex min-h-9 items-center gap-2 px-3">
          <GlobeIcon aria-hidden="true" className="size-4 shrink-0" />
          <Label htmlFor="studio-language" className="flex-1 font-normal">{t('settings.language')}</Label>
          <LanguageSelect id="studio-language" className="h-8 font-normal" />
        </div>
        <SidebarMenuButton onClick={() => openPanel('settings.videoDirectory')}><FolderOpenIcon />{t('settings.videoDirectory')}</SidebarMenuButton>
        <SidebarMenuButton className="h-auto min-h-9" onClick={() => openPanel('updates.versionInfo')}>
          <InfoIcon />{t('updates.versionInfo')}
          <small className="ml-auto text-xs wrap-anywhere text-muted-foreground">{shortVersion} · {sourceLabel}</small>
        </SidebarMenuButton>
        {official && <SidebarMenuButton onClick={() => { openPanel('updates.check'); void update.check(); }}>
          <DownloadIcon />{targetVersion && targetLabel
            ? t('updates.updateTo', { version: targetLabel === shortVersion ? targetVersion : targetLabel }) : t('updates.check')}
        </SidebarMenuButton>}
        <SidebarMenuButton onClick={openGitHub}><CodeXmlIcon />{t('settings.openGitHub')}</SidebarMenuButton>
        {githubFailed && <p role="alert" className="px-3 text-xs text-destructive">{t('settings.gitHubOpenFailed')}</p>}
      </PopoverContent>
    </Popover>
    {panel && <Dialog open onOpenChange={open => { if (!open) setPanel(null); }}>
      <DialogContent closeLabel={t('common.close')} className="max-h-[90dvh] overflow-auto sm:max-w-sm" finalFocus={trigger}>
        <DialogTitle>{t(panel)}</DialogTitle>
        {panel === 'settings.videoDirectory' ? <VideoDirectorySettings />
          : panel === 'updates.versionInfo' ? <VersionInfo details={`PopAct ${releaseVersion} · ${sourceLabel}`} />
          : <ClientUpdatePanel {...update} />}
      </DialogContent>
    </Dialog>}
  </div>;
}
