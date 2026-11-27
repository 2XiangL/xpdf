import { useCallback } from 'react';
import { useSettingsStore } from '@/settings/store';
import { en, zhCN, type Messages } from './messages';
import type { UiLanguage } from '@/platform/types';

export function catalogFor(language: UiLanguage): Messages {
  return language === 'en' ? en : zhCN;
}

export function formatMessage(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

export function translate(
  language: UiLanguage,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const catalog = catalogFor(language);
  const template = catalog[key] ?? zhCN[key] ?? key;
  return formatMessage(template, vars);
}

export type TFunction = (key: string, vars?: Record<string, string | number>) => string;

export function useT(): TFunction {
  const language = useSettingsStore((state) => state.uiLanguage);
  return useCallback<TFunction>(
    (key, vars) => translate(language, key, vars),
    [language],
  );
}
