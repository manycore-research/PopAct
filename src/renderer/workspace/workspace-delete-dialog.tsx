import { useRef, useState } from 'react';
import type { Message } from '../i18n/locale';
import { Button } from '../components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { useLanguage } from '../i18n/language';

type DeleteItem = { id: string; name: string };

export function WorkspaceDeleteDialog({ items, trigger, onClose, onDelete, title, confirmOne, confirmMany, errorLabel }: {
  items: DeleteItem[];
  trigger: HTMLButtonElement | null;
  onClose: (deleted: boolean) => void;
  onDelete: (id: string) => Promise<void>;
  title: string;
  confirmOne: Message;
  confirmMany: Message;
  errorLabel: string;
}) {
  const { t } = useLanguage();
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState<DeleteItem[] | null>(null);
  const remaining = failed ?? items;
  const cancel = useRef<HTMLButtonElement>(null);

  async function remove() {
    setDeleting(true);
    const failures: DeleteItem[] = [];
    for (const item of remaining) {
      try {
        await onDelete(item.id);
      } catch {
        failures.push(item);
      }
    }
    if (!failures.length) return onClose(true);
    setFailed(failures);
    setDeleting(false);
  }

  return <Dialog open onOpenChange={(open, details) => {
    if (deleting) details.cancel();
    else if (!open) onClose(false);
  }}>
    <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={() => trigger?.isConnected ? trigger : true}>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription className="wrap-anywhere">{remaining.length === 1
        ? t(confirmOne, { name: remaining[0].name })
        : t(confirmMany, { count: remaining.length })}</DialogDescription>
      {remaining.length > 1 && <ul className="max-h-[35vh] list-disc overflow-auto ps-5 text-sm wrap-anywhere">
        {remaining.map(item => <li key={item.id}>{item.name}</li>)}
      </ul>}
      {failed && <p role="alert" className="text-destructive">{errorLabel}</p>}
      <DialogFooter>
        <DialogClose disabled={deleting} render={<Button ref={cancel} variant="outline" />}>{t('common.cancel')}</DialogClose>
        <Button variant="destructive" disabled={deleting} onClick={remove}>{failed ? t('common.retry') : title}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
