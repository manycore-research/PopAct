import chinese from './dict/zh-CN';
import { readPreference, savePreference } from '../lib/preferences';

export const languages = { 'zh-CN': '简体中文', en: 'English', ja: '日本語', ko: '한국어', es: 'Español' } as const;
export type Language = keyof typeof languages;
export type Message = keyof typeof chinese;
export type Dictionary = Partial<Record<Message, string>>;

const loaders = {
  en: () => import('./dict/en'),
  ja: () => import('./dict/ja'),
  ko: () => import('./dict/ko'),
  es: () => import('./dict/es')
};
const dictionaries: Partial<Record<Language, Dictionary>> = {};
const pending = new Map<Language, Promise<void>>();
const listeners = new Set<() => void>();
const preference = 'studio.language';

function isLanguage(value: string | null): value is Language {
  return value !== null && Object.hasOwn(languages, value);
}

function initialLanguage(systemLanguages: readonly string[]): Language {
  const saved = readPreference(preference);
  if (isLanguage(saved)) return saved;
  const preferred = systemLanguages.length ? systemLanguages : navigator.languages;
  for (const tag of preferred.length ? preferred : [navigator.language]) {
    const base = tag.toLowerCase().split(/[-_]/, 1)[0];
    if (base === 'zh') return 'zh-CN';
    if (isLanguage(base)) return base;
  }
  return 'en';
}

let current: Language = 'en';

function languageSnapshot() {
  const dictionary = dictionaries[current];
  const fallback = current === 'zh-CN' ? undefined : dictionaries.en;
  function t(key: Message, params?: Record<string, string | number>): string {
    const text = dictionary?.[key] ?? fallback?.[key] ?? chinese[key];
    return params ? text.replace(/\{(\w+)\}/g, (token, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : token) : text;
  }
  return { language: current, t, setLanguage };
}

let snapshot = languageSnapshot();
export const getLanguageSnapshot = () => snapshot;

export function subscribeLanguage(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

function publish() {
  snapshot = languageSnapshot();
  for (const notify of listeners) notify();
}

function loadDictionary(language: Exclude<Language, 'zh-CN'>): Promise<void> {
  if (dictionaries[language]) return Promise.resolve();
  const existing = pending.get(language);
  if (existing) return existing;
  const loading = loaders[language]().then(module => {
    dictionaries[language] = module.default;
    if (current === language || (language === 'en' && current !== 'zh-CN')) publish();
  }).catch(() => {
    // Keep rendering fallback text. A later switch can retry this chunk.
  }).finally(() => { pending.delete(language); });
  pending.set(language, loading);
  return loading;
}

function loadLanguage(language: Language) {
  if (language === 'zh-CN') return Promise.resolve();
  if (language === 'en') return loadDictionary('en');
  return Promise.all([loadDictionary(language), loadDictionary('en')]);
}

export function initializeLanguage(systemLanguages: readonly string[] = []) {
  current = initialLanguage(systemLanguages);
  document.documentElement.lang = current;
  publish();
  return loadLanguage(current);
}

function setLanguage(next: Language) {
  current = next;
  savePreference(preference, next);
  document.documentElement.lang = next;
  publish();
  void loadLanguage(next);
}

export function prefetchLanguages() {
  for (const language of Object.keys(loaders) as (keyof typeof loaders)[]) {
    void loadDictionary(language);
  }
}
