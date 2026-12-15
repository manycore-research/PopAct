import type { ReactNode, RefObject } from 'react';
import { InfoIcon, XIcon, type LucideIcon } from 'lucide-react';
import type { ConfigurableGenerationProvider } from '../shared/generation-profiles';
import { Button } from './components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './components/ui/dialog';
import { useLanguage } from './language';
import type { Message } from './i18n/locale';
import { ApiServiceIcon } from './api-service-icon';
import './api-config-dialog.css';

export type ApiSource = ConfigurableGenerationProvider | 'official';

interface ApiConfigDialogProps<S extends string> {
  open: boolean;
  finalFocus: RefObject<HTMLButtonElement | null>;
  title: Message;
  icon: LucideIcon;
  officialSourceLabel?: Message;
  providers: readonly S[];
  enabledSources: ReadonlySet<S | 'official'>;
  source: S | 'official';
  onSourceChange: (source: S | 'official') => void;
  onClose: () => void;
  saving: boolean;
  formId: string;
  note?: Message;
  error: Message | null;
  children: ReactNode;
}

export function ApiConfigDialog<S extends string>({ open, finalFocus, title, icon, officialSourceLabel, providers, enabledSources, source, onSourceChange,
  onClose, saving, formId, note, error, children }: ApiConfigDialogProps<S>) {
  const { t } = useLanguage();
  function sourceButton(value: S | 'official') {
    let label: string = value;
    if (value === 'official' && officialSourceLabel) label = t(officialSourceLabel);
    if (value === '火山方舟') label = t('api.volcanoArk');
    return <button key={value} type="button" className="api-source" aria-current={source === value}
      onClick={() => onSourceChange(value)}>
      <span>{label}</span>
      {enabledSources.has(value) && <span className="api-source-badge">{t('api.skillsEnabled')}</span>}
    </button>;
  }
  return <Dialog open={open} onOpenChange={next => { if (!next && !saving) onClose(); }}>
    <DialogContent className="api-config-dialog" showCloseButton={false} finalFocus={finalFocus}>
      <header className="api-config-header">
        <ApiServiceIcon icon={icon} />
        <DialogTitle>{t(title)}</DialogTitle>
        <DialogClose disabled={saving} aria-label={t('common.close')} render={<Button variant="ghost" size="icon-sm" className="api-close" />}><XIcon /></DialogClose>
      </header>
      <div className="api-config-body" inert={saving}>
        <aside className="api-sidebar">
          <nav aria-label={t('api.provider')}>
            {officialSourceLabel && <><h3>{t('api.officialService')}</h3>{sourceButton('official')}</>}
            {providers.length > 0 && <>
              <h3>{t('api.thirdPartyProviders')}</h3>
              {providers.map(sourceButton)}
            </>}
          </nav>
        </aside>
        <div className="api-config-main" key={source}>{children}</div>
      </div>
      <footer className="api-config-footer">
        <div className="api-footer-message">
          {error ? <p role="alert" className="text-destructive">{t(error)}</p>
            : note && <p><InfoIcon aria-hidden="true" />{t(note)}</p>}
        </div>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" form={formId} variant="default" disabled={saving} className="px-5">{t('settings.save')}</Button>
      </footer>
    </DialogContent>
  </Dialog>;
}
