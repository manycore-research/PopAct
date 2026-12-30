import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { useLanguage } from '../i18n/language';

function WorkBuddyAuthorizationLink() {
  const { t } = useLanguage();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<'home.agentConfigFailed' | 'home.agentOpenFailed'>();
  async function openAuthorization() {
    setOpening(true);
    setError(undefined);
    try {
      if (await window.studio.openWorkBuddyAuthorization() === 'configFailed') setError('home.agentConfigFailed');
    } catch {
      setError('home.agentOpenFailed');
    } finally {
      setOpening(false);
    }
  }
  return <div>
    <Button variant="link" className="px-0 underline" onClick={openAuthorization} disabled={opening}>
      {t('home.workBuddyAuthorize')}<ExternalLink aria-hidden="true" />
    </Button>
    {error && <p role="alert">{t(error, { agent: 'WorkBuddy', file: 'mcp.json' })}</p>}
  </div>;
}

export function WorkBuddyLaunchDialog({ open, onOpenChange, onConfirm }: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onConfirm(): void;
}) {
  const { t } = useLanguage();
  const label = t('home.openNamedAgent', { agent: 'WorkBuddy' });
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogTitle>{label}</DialogTitle>
      <DialogDescription>{t('home.workBuddyTrustHint')}</DialogDescription>
      <WorkBuddyAuthorizationLink />
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>{t('common.cancel')}</DialogClose>
        <DialogClose render={<Button onClick={onConfirm} />}>{label}</DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
