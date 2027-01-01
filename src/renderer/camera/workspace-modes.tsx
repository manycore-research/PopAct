import { LogOut, LogIn } from 'lucide-react';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';

export type WorkspaceMode = 'film' | 'edit';

export function WorkspaceModeButton({ value, disabled, change }: {
  value: WorkspaceMode;
  disabled: boolean;
  change(mode: WorkspaceMode): void;
}) {
  const { t } = useLanguage();
  const editing = value === 'edit';
  const Icon = editing ? LogOut : LogIn;
  return <Button data-viewport-switch="" type="button" variant="outline" size="sm" disabled={disabled}
    onClick={() => change(editing ? 'film' : 'edit')}>
    <Icon aria-hidden="true"/>{t(editing ? 'preview.exitPro' : 'preview.enterPro')}
  </Button>;
}
