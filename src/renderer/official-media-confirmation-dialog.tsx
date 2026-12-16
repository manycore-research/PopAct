import { useEffect, useRef, useState } from 'react';
import type { OfficialMediaConfirmation } from '../shared/official-media';
import type { Message } from './i18n/locale';
import { Button } from './components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogIconClose, DialogTitle } from './components/ui/dialog';
import { useLanguage } from './language';

const parameterLabels = new Map<string, Message>([
  ['kind', 'api.mediaKind'],
  ['model_id', 'api.mediaModel'],
  ['aspect_ratio', 'preview.aspect'],
  ['resolution', 'video.resolution'],
  ['quality', 'render.quality'],
  ['duration_seconds', 'timeline.durationSeconds']
]);

export function OfficialMediaConfirmationHost() {
  const [confirmation, setConfirmation] = useState<OfficialMediaConfirmation | null>(null);
  useEffect(() => window.studio.onOfficialMediaConfirmation(setConfirmation), []);
  return confirmation && <OfficialMediaConfirmationDialog key={confirmation.id} confirmation={confirmation} />;
}

function OfficialMediaConfirmationDialog({ confirmation }: { confirmation: OfficialMediaConfirmation }) {
  const { t, language } = useLanguage();
  const cancel = useRef<HTMLButtonElement>(null);
  const [resolving, setResolving] = useState(false);
  const [failed, setFailed] = useState(false);
  const expiry = new Date(confirmation.expiresAt).toLocaleString(language);
  const confirmLabel = t('api.mediaConfirmGenerate');

  async function resolve(approved: boolean) {
    setResolving(true);
    setFailed(false);
    try {
      await window.studio.resolveOfficialMediaConfirmation(confirmation.id, approved);
    } catch {
      setFailed(true);
      setResolving(false);
    }
  }

  return <Dialog open disablePointerDismissal onOpenChange={(open, details) => {
    if (resolving) details.cancel();
    else if (!open) void resolve(false);
  }}>
    <DialogContent showCloseButton={false} initialFocus={cancel}>
      <DialogHeader className="pr-8">
        <DialogTitle>{confirmLabel}</DialogTitle>
        <DialogDescription>{t('api.mediaEstimatedCost', { provider: 'LuxReal', amount: confirmation.amount })}</DialogDescription>
      </DialogHeader>
      <DialogIconClose variant="secondary" />
      <div className="grid max-h-[45vh] gap-3 overflow-auto">
        <div className="grid gap-6 rounded-xl bg-muted p-3">
          <p className="text-base whitespace-pre-wrap wrap-anywhere">{confirmation.prompt}</p>
          {confirmation.parameters.length > 0 && <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-1 wrap-anywhere">
            {confirmation.parameters.map(([name, value]) => {
              const label = parameterLabels.get(name);
              return <div key={name} className="contents">
                <dt className="text-muted-foreground">{label ? t(label) : name}</dt>
                <dd>{value}</dd>
              </div>;
            })}
          </dl>}
        </div>
        <p className="mt-2 text-xs text-muted-foreground/97">{t('api.mediaQuoteExpiry', { expiry })}</p>
      </div>
      {failed && <p role="alert" className="text-destructive">{t('api.mediaConfirmationFailed')}</p>}
      <DialogFooter>
        <DialogClose disabled={resolving} render={<Button ref={cancel} variant="outline" />}>{t('common.cancel')}</DialogClose>
        <Button disabled={resolving} onClick={() => void resolve(true)}>{confirmLabel}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
