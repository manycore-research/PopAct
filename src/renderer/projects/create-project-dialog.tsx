import { useLanguage } from '../i18n/language';
import { useRef, useState, type FormEvent, type ReactElement } from 'react';
import { Alert, AlertDescription } from '../components/ui/alert';
import { Label } from '../components/ui/label';
import { Button } from '../components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { maxProjectNameLength } from '../../shared/project';

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: ReactElement;
  draftTabKey?: string;
}

export function CreateProjectDialog({ open, onOpenChange, trigger, draftTabKey }: CreateProjectDialogProps) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const projectName = name.trim();
    if (!projectName || pending.current) return;
    pending.current = true;
    setCreating(true);
    setFailed(false);
    try {
      await window.studio.createProject(projectName, undefined, draftTabKey);
      onOpenChange(false);
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setCreating(false);
    }
  }

  return <Dialog open={open} disablePointerDismissal onOpenChange={(nextOpen, details) => {
    if (creating) {
      details.cancel();
      return;
    }
    if (!nextOpen) {
      setName('');
      setFailed(false);
    }
    onOpenChange(nextOpen);
  }}>
    {trigger && <DialogTrigger render={trigger} />}
    <DialogContent className="font-sans sm:max-w-sm" showCloseButton={false} initialFocus={input}>
      <DialogTitle>{t('projects.new')}</DialogTitle>
      <form className="grid gap-5" onSubmit={create}>
        <div className="grid gap-2">
          <Label htmlFor="project-name">{t('projects.name')}</Label>
          <Input ref={input} id="project-name" required maxLength={maxProjectNameLength} value={name}
            onChange={event => setName(event.target.value)} />
        </div>
        {failed && <Alert variant="destructive"><AlertDescription>{t('projects.saveFailed')}</AlertDescription></Alert>}
        <DialogFooter>
          <DialogClose disabled={creating} render={<Button type="button" variant="outline" />}>{t('common.cancel')}</DialogClose>
          <Button type="submit" disabled={!name.trim() || creating}>{t(creating ? 'projects.creating' : 'projects.create')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
