import { useSyncExternalStore } from 'react';
import { getLanguageSnapshot, subscribeLanguage } from './i18n/locale';

export { languages, type Language } from './i18n/locale';

export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, getLanguageSnapshot);
}
