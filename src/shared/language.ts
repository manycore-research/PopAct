export const languages = { 'zh-CN': '简体中文', en: 'English', ja: '日本語', ko: '한국어', es: 'Español' } as const;
export type Language = keyof typeof languages;

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languages, value);
}
