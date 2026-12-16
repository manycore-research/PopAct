import { useRef, useState, type ReactNode } from 'react';
import {
  CircleDollarSignIcon, CodeXmlIcon, DownloadIcon, GlobeIcon,
  CircleUserRoundIcon, FolderOpenIcon, LogOutIcon, SettingsIcon
} from 'lucide-react';
import { Button } from './components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from './components/ui/dialog';
import { Label } from './components/ui/label';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from './components/ui/popover';
import { SidebarMenuButton } from './components/ui/sidebar';
import { cn } from './lib/utils';
import { useLanguage } from './language';
import { LanguageSelect } from './language-select';

import { ClientUpdatePanel } from './client-update-panel';
import { VideoDirectorySettings } from './video-directory-settings';
import { useSession } from './session';

function AccountAvatar({ src, className }: { src: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) return <img src={src} alt="" referrerPolicy="no-referrer"
    onError={() => setFailed(true)} className={cn('shrink-0 object-cover', className)} />;
  return <span aria-hidden="true" className={cn('grid shrink-0 place-items-center border bg-muted text-muted-foreground', className)}>
    <CircleUserRoundIcon className="size-1/2" />
  </span>;
}

type Panel = 'account.viewCredits' | 'settings.videoDirectory' | 'updates.title';

export function AccountMenu({ collapsed, sceneOpen, aboveAvatar }: {
  collapsed: boolean; sceneOpen?: boolean; aboveAvatar: ReactNode;
}) {
  const { t, language } = useLanguage();
  const { account, changeSession } = useSession();
  const name = account ? account.name || 'LuxReal' : t('session.signedOut');
  const avatar = account?.avatar ?? null;
  const credit = account?.availableCredit;
  const balance = credit == null ? t('account.creditUnavailable') : t('account.availableCredits', { amount: credit.toLocaleString(language) });
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [githubFailed, setGitHubFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const avatarAlignment = collapsed ? 'justify-center px-0' : 'justify-start px-3';
  const avatarSize = sceneOpen ? 'size-8' : 'size-7';

  function openPanel(next: Panel) {
    setGitHubFailed(false);
    setMenuOpen(false);
    setPanel(next);
  }

  function selectSession(next: boolean) {
    setMenuOpen(false);
    changeSession(next);
    requestAnimationFrame(() => trigger.current?.focus());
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
      <PopoverTrigger ref={trigger} render={<SidebarMenuButton />} aria-label={t('navigation.accountSettings')}
        title={t('navigation.accountSettings')} className={cn('h-auto py-2', avatarAlignment)}>
        <AccountAvatar key={avatar} src={avatar} className={cn(avatarSize, sceneOpen ? 'rounded-full' : 'rounded-lg')} />
        {!collapsed && <>
          <span className="grid min-w-0 flex-1 leading-tight">
            <strong className="truncate font-semibold">{name}</strong>
            {account && <small className="truncate text-xs text-sidebar-foreground/70">{balance}</small>}
          </span>
          <SettingsIcon aria-hidden="true" className="text-sidebar-foreground/70" />
        </>}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} finalFocus={panel ? false : trigger}
        aria-label={account ? undefined : t('navigation.accountSettings')}
        className="max-h-(--available-height) w-max max-w-(--available-width) gap-0 overflow-y-auto rounded-2xl p-2">
        {account && <>
          <div className="mb-1 grid justify-items-center gap-1 rounded-xl bg-muted p-3 text-center">
            <AccountAvatar key={avatar} src={avatar} className="size-10 rounded-xl" />
            <PopoverTitle className="max-w-full truncate">{name}</PopoverTitle>
            <span className="text-xs wrap-anywhere text-muted-foreground">{balance}</span>
          </div>
          <SidebarMenuButton onClick={() => openPanel('account.viewCredits')}><CircleDollarSignIcon />{t('account.viewCredits')}</SidebarMenuButton>
        </>}
        <div className="flex min-h-9 items-center gap-2 px-3">
          <GlobeIcon aria-hidden="true" className="size-4 shrink-0" />
          <Label htmlFor="studio-language" className="flex-1 font-normal">{t('settings.language')}</Label>
          <LanguageSelect id="studio-language" className="h-8 font-normal" />
        </div>
        <SidebarMenuButton onClick={() => openPanel('settings.videoDirectory')}><FolderOpenIcon />{t('settings.videoDirectory')}</SidebarMenuButton>
        <SidebarMenuButton className="h-auto min-h-9" onClick={() => openPanel('updates.title')}>
          <DownloadIcon />{t('updates.title')}
          <small className="ml-auto text-xs wrap-anywhere text-muted-foreground">
            {t('updates.installedVersion', { version: window.studio.releaseVersion })}
          </small>
        </SidebarMenuButton>
        <SidebarMenuButton onClick={openGitHub}><CodeXmlIcon />{t('settings.openGitHub')}</SidebarMenuButton>
        {githubFailed && <p role="alert" className="px-3 text-xs text-destructive">{t('settings.gitHubOpenFailed')}</p>}
        <hr className="my-[8px] border-sidebar-border" />
        {account ? <SidebarMenuButton onClick={() => selectSession(false)}><LogOutIcon />{t('session.signOut')}</SidebarMenuButton>
          : <Button type="button" variant="default" className="w-full" onClick={() => selectSession(true)}>
            <CircleUserRoundIcon aria-hidden="true" />{t('session.signIn')}
          </Button>}
      </PopoverContent>
    </Popover>
    {panel && <Dialog open onOpenChange={open => { if (!open) setPanel(null); }}>
      <DialogContent closeLabel={t('common.close')} className="max-h-[90dvh] overflow-auto sm:max-w-sm" finalFocus={trigger}>
        <DialogTitle>{t(panel)}</DialogTitle>
        {panel === 'settings.videoDirectory' ? <VideoDirectorySettings />
          : panel === 'updates.title' ? <ClientUpdatePanel />
          : <>
            <DialogDescription className="rounded-xl bg-muted p-4 text-center text-base font-semibold text-foreground">
              {balance}
            </DialogDescription>
            <DialogFooter><DialogClose render={<Button />}>{t('common.gotIt')}</DialogClose></DialogFooter>
          </>}
      </DialogContent>
    </Dialog>}
  </div>;
}
