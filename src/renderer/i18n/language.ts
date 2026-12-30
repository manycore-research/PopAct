import { useSyncExternalStore } from 'react';
import { getLanguageSnapshot, subscribeLanguage } from './locale';

export { languages, type Language } from './locale';

export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, getLanguageSnapshot);
}
