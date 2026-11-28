import type { Language } from '../types';
import { translations, type TranslationKey } from './translations';

export { translations, type TranslationKey };
export type { Language };

/**
 * Pure translation helper supporting `{placeholder}` interpolation.
 * Works identically in React Native and Node Vitest tests.
 */
export function translate(
  language: Language,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = translations[language] ?? translations.en;
  let template: string = dict[key] ?? translations.en[key] ?? key;

  if (params) {
    for (const [paramKey, value] of Object.entries(params)) {
      template = template.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(value));
    }
  }

  return template;
}

export function getNextLanguage(current: Language): Language {
  return current === 'hi' ? 'en' : 'hi';
}

export function formatRupees(amount: number): string {
  const rounded = Number.isFinite(amount) ? amount : 0;
  const fixed = Math.abs(rounded - Math.round(rounded)) < 0.005
    ? String(Math.round(rounded))
    : rounded.toFixed(2);
  return `₹${fixed}`;
}
