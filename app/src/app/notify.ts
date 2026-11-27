import { translate } from '@/i18n';
import { useSettingsStore } from '@/settings/store';
import { useAppStore, type ToastKind } from './store';

export function notify(
  key: string,
  vars?: Record<string, string | number>,
  kind: ToastKind = 'info',
): void {
  const language = useSettingsStore.getState().uiLanguage;
  useAppStore.getState().toast(translate(language, key, vars), kind);
}
