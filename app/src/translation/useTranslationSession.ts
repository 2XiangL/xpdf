import { useSyncExternalStore } from 'react';
import { platform } from '@/platform';
import { selectActiveProfile, useSettingsStore } from '@/settings/store';
import {
  createTranslationSession,
  type TranslationSessionSnapshot,
} from './session';
import type { WindowSize } from './windowGeometry';

/** The app window in viewport pixels; the session and the window share it. */
export function viewportSize(): WindowSize {
  return { width: window.innerWidth, height: window.innerHeight };
}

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
  getViewport: viewportSize,
});

// The session publishes every delta and every drag/resize intent; the window
// paints at most once per animation frame so provider bursts stay smooth and
// status changes still reach the DOM within the frame they happened in.
let visibleSnapshot = translationSession.getSnapshot();
let pendingSnapshot: TranslationSessionSnapshot | null = null;
let frame: number | null = null;
const listeners = new Set<() => void>();

function flush(): void {
  frame = null;
  if (!pendingSnapshot) return;
  visibleSnapshot = pendingSnapshot;
  pendingSnapshot = null;
  for (const listener of listeners) listener();
}

function schedule(): void {
  if (frame !== null) return;
  frame = requestAnimationFrame(flush);
}

translationSession.subscribe((snapshot) => {
  pendingSnapshot = snapshot;
  schedule();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): TranslationSessionSnapshot {
  return visibleSnapshot;
}

export function useTranslationSession(): TranslationSessionSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot);
}
