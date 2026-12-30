import { Select } from '../components/ui/select';
import { languages, useLanguage, type Language } from './language';

const items = (Object.keys(languages) as Language[]).map(value => ({ value, label: languages[value] }));

export function LanguageSelect({ id, className }: { id?: string; className?: string }) {
  const { language, setLanguage, t } = useLanguage();
  return <Select id={id} label={t('settings.language')} value={language} items={items}
    onChange={setLanguage} className={className} />;
}
