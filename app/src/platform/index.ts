import { createBrowserPlatform } from './browser';
import { createElectronPlatform } from './electron';
import type { Platform } from './types';

function createPlatform(): Platform {
  if (typeof window !== 'undefined' && window.xpdfHost) {
    return createElectronPlatform(window.xpdfHost);
  }
  return createBrowserPlatform();
}

export const platform: Platform = createPlatform();
export type {
  AiClient,
  AiProfile,
  ContextMode,
  DemoState,
  OpenedDocument,
  Platform,
  RecentDocument,
  TargetLanguage,
  UiLanguage,
} from './types';
