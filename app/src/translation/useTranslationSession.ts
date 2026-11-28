import { useSyncExternalStore } from 'react';
import { platform } from '@/platform';
import { selectActiveProfile, useSettingsStore } from '@/settings/store';
import {
  createTranslationSession,
  type TranslationSessionSnapshot,
} from './session';

/**
 * The app-wide translation session: the single source of truth for the
 * translation lifecycle. Components render its snapshot and dispatch intents.
 */
export const translationSession = createTranslationSession({
  ai: platform.ai,
  getContext: () => {
    const settings = useSettingsStore.getState();
    return {
      profile: selectActiveProfile(settings),
      targetLanguage: settings.targetLanguage,
      contextMode: settings.contextMode,
    };
  },
  getViewport: () => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }),
});

export function useTranslationSession(): TranslationSessionSnapshot {
  return useSyncExternalStore(
    translationSession.subscribe,
    translationSession.getSnapshot,
  );
}
