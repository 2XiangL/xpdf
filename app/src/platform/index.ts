import { createBrowserPlatform } from './browser';
import type { Platform } from './types';

function createPlatform(): Platform {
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
